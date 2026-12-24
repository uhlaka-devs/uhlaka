/**
 * One action of an extension, one transaction (ADR 0110 d3). What an action
 * writes to its own collections, queues for later and keeps as files is held
 * here while it runs, and read back as if written; when the action answers,
 * it is written all together in one transaction of the database. An action
 * that fails, stops, uses too much memory or does not answer in time leaves
 * nothing behind.
 *
 * The transaction is opened only once the action has answered: nothing an
 * extension does, and no wait for its process, happens while it is open, so
 * it is as short as the writes themselves on all three databases.
 *
 * A name the action claims (d6) is the one thing kept at once: it is how two
 * actions running at the same time do something once.
 *
 * What goes outside the extension's own data (mail, a member's level, an
 * order's state, a call over the network) happens when it is asked for, as
 * before: those belong to other parts of the site, and are not undone.
 */
import type { ExtensionRow, ExtensionWorkOp, Store } from './store.ts';

/** The longest an action waits for a name another holds (ADR 0110 d6), and at most half of its own time: waiting never makes it late. */
export const CLAIM_WAIT_MS = 20_000;
/** How long a claim outlives the time its action has, for one whose program stopped before giving it back. */
const CLAIM_SPARE_MS = 60_000;
const CLAIM_NAME_MAX = 120;

/** A row as this action sees it: written by it, taken away by it (null), or as the database has it (undefined). */
type Seen = ExtensionRow | null | undefined;

export class ExtensionWork {
  readonly ops: ExtensionWorkOp[] = [];
  private seen = new Map<string, ExtensionRow | null>();
  private removedFiles = new Set<string>();
  private laterCount = 0;
  private closed = false;
  private claimed: { name: string; holder: string; held: Promise<void> } | null = null;

  constructor(
    private readonly store: Store,
    readonly extension: string,
  ) {}

  private key = (collection: string, id: string): string => `${collection}\n${id}`;

  /** Refuses anything asked once the action has answered: a promise it left running writes nothing. */
  private open(): void {
    if (this.closed) throw new Error('that action has ended');
  }

  private held(collection: string, id: string): Seen {
    const k = this.key(collection, id);
    return this.seen.has(k) ? (this.seen.get(k) as ExtensionRow | null) : undefined;
  }

  /** One row, as this action sees it. */
  async row(collection: string, id: string): Promise<ExtensionRow | null> {
    const held = this.held(collection, id);
    if (held !== undefined) return held ? { ...held } : null;
    return this.store.extensionRow(this.extension, collection, id);
  }

  /** Every row of a collection, as this action sees them, oldest first. */
  /** The rows the action sees; with `holding`, those of the database narrowed to rows whose text holds each piece (its own writes are all there). */
  async rows(collection: string, holding: readonly string[] = []): Promise<ExtensionRow[]> {
    const kept = await this.store.extensionRows(this.extension, collection, holding);
    const prefix = `${collection}\n`;
    const mine = [...this.seen].filter(([k]) => k.startsWith(prefix));
    if (!mine.length) return kept;
    const byId = new Map(kept.map((row) => [row.id, row]));
    for (const [k, row] of mine) {
      const id = k.slice(prefix.length);
      if (row) byId.set(id, { ...row });
      else byId.delete(id);
    }
    return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** The row whose unique field holds this value, as this action sees it. */
  async rowBy(collection: string, field: string, value: unknown): Promise<ExtensionRow | null> {
    for (const [k, row] of this.seen) if (k.startsWith(`${collection}\n`) && row && sameValue(row[field], value)) return { ...row };
    const found = await this.store.extensionRowBy(this.extension, collection, field, value);
    if (!found) return null;
    // Written over or taken away by this action: the database's copy is no longer the one it sees.
    const held = this.held(collection, found.id);
    return held === undefined ? found : held && sameValue(held[field], value) ? { ...held } : null;
  }

  /** Keeps a row, already cleaned; a new one (id null) gets its id now. Unique fields are checked against what the action sees. */
  async save(collection: string, row: Record<string, unknown>, id: string | null, unique: readonly string[]): Promise<ExtensionRow> {
    this.open();
    if (id !== null && !(await this.row(collection, id))) throw new Error('no such row');
    const key = id ?? this.store.newExtensionRowId();
    const { id: _ignored, ...rest } = row;
    for (const field of unique) {
      const value = rest[field];
      if (value === null || value === undefined || value === '') continue;
      const other = await this.rowBy(collection, field, value);
      if (other && other.id !== key) throw new Error(`another row already has ${field} "${String(value).slice(0, 80)}"`);
    }
    this.open();
    const kept = { ...rest, id: key };
    this.seen.set(this.key(collection, key), kept);
    this.ops.push({ k: 'save', collection, id: key, data: rest, unique: [...unique], fresh: id === null });
    return { ...kept };
  }

  async remove(collection: string, id: string): Promise<void> {
    this.open();
    this.seen.set(this.key(collection, id), null);
    this.ops.push({ k: 'delete', collection, id });
  }

  /** Adds to numbers (ADR 0062 d5): seen at once, added again to what the database holds when written, so two at once both count. */
  async add(collection: string, id: string, fresh: Record<string, unknown>, by: Record<string, number>): Promise<ExtensionRow> {
    this.open();
    const before = await this.row(collection, id);
    const next: Record<string, unknown> = { ...(before ?? fresh) };
    delete next.id;
    for (const [field, value] of Object.entries(by)) next[field] = (Number(next[field]) || 0) + value;
    this.open();
    this.seen.set(this.key(collection, id), { ...next, id });
    this.ops.push({ k: 'add', collection, id, fresh, by });
    return { ...next, id };
  }

  /** Takes from numbers only while enough is left (ADR 0076 d4.6): checked now, and again when written. */
  async take(collection: string, id: string, by: Record<string, number>): Promise<ExtensionRow> {
    this.open();
    const before = await this.row(collection, id);
    if (!before) throw new Error('no such row');
    const next: Record<string, unknown> = { ...before };
    delete next.id;
    for (const [field, value] of Object.entries(by)) {
      const left = (Number(next[field]) || 0) - value;
      if (left < 0) throw new Error(`not enough ${field} left`);
      next[field] = left;
    }
    this.open();
    this.seen.set(this.key(collection, id), { ...next, id });
    this.ops.push({ k: 'take', collection, id, by });
    return { ...next, id };
  }

  /** How many jobs this action queued, not yet written. */
  get queued(): number {
    return this.laterCount;
  }

  later(action: string, input: unknown, due: Date): string {
    this.open();
    const id = this.store.newLaterId();
    this.laterCount++;
    this.ops.push({ k: 'later', id, action, input, due: due.toISOString() });
    return id;
  }

  filePut(file: { order: string; name: string; type: string; buyer: boolean; bytes: Uint8Array }): string {
    this.open();
    const id = this.store.newExtensionFileId();
    this.ops.push({ k: 'file.put', id, ...file });
    return id;
  }

  async fileRemove(id: string): Promise<boolean> {
    this.open();
    if (this.removedFiles.has(id)) return false;
    const put = this.ops.findIndex((op) => op.k === 'file.put' && op.id === id);
    const exists = put >= 0 || (await this.store.extensionFileOf(this.extension, id));
    if (!exists) return false;
    this.open();
    this.removedFiles.add(id);
    this.ops.push({ k: 'file.remove', id });
    return true;
  }

  /**
   * Holds a name until this action ends (ADR 0110 d6). Unlike what it writes,
   * the claim is kept at once, so an action that asks for the same name, here
   * or in another process on the same database, waits until `end`: what this
   * one wrote is kept by then, and the other reads it. An action holds one
   * name, so two never wait for each other.
   */
  claim(name: string, timeoutSeconds: number): Promise<void> {
    this.open();
    if (!name || name.length > CLAIM_NAME_MAX || /[\u0000-\u001f]/.test(name)) throw new Error(`a name claimed is 1 to ${CLAIM_NAME_MAX} characters`);
    if (this.claimed && this.claimed.name !== name) throw new Error(`this action holds "${this.claimed.name}" already: an action claims one name`);
    if (!this.claimed) {
      const holder = crypto.randomUUID();
      const held = this.wait(name, holder, timeoutSeconds * 1000);
      this.claimed = { name, holder, held };
      // Refused, it may be asked for again.
      held.catch(() => (this.claimed = null));
    }
    return this.claimed.held;
  }

  private async wait(name: string, holder: string, time: number): Promise<void> {
    const last = Date.now() + Math.min(CLAIM_WAIT_MS, time / 2);
    for (let pause = 25; ; pause = Math.min(pause * 2, 200)) {
      if (await this.store.claimForExtension(this.extension, name, holder, new Date(Date.now() + time + CLAIM_SPARE_MS))) return;
      if (Date.now() + pause > last) throw new Error(`"${name}" is being done by another of its actions: try again shortly`);
      await new Promise((resolve) => setTimeout(resolve, pause));
      this.open();
    }
  }

  /** The action has ended, and what it wrote is kept or dropped: the name it held, or was still asking for, is given back. */
  async end(): Promise<void> {
    this.closed = true;
    const mine = this.claimed;
    if (!mine) return;
    const got = await mine.held.then(
      () => true,
      () => false,
    );
    if (got) await this.store.endExtensionClaim(this.extension, mine.name, mine.holder);
  }

  /** The action answered: everything it wrote, in one transaction, or none of it. */
  async commit(): Promise<void> {
    this.closed = true;
    if (this.ops.length) await this.store.commitExtensionWork(this.extension, this.ops);
  }

  /** The action failed, stopped or did not answer: nothing it wrote is kept. */
  drop(): void {
    this.closed = true;
    this.ops.length = 0;
    this.seen.clear();
  }
}

/** Two values of a unique field the same, as the store keeps them: a number as its text, at most 255 characters. */
const kept = (value: unknown): string | null =>
  value === null || value === undefined || value === '' ? null : typeof value === 'number' ? String(value) : typeof value === 'string' ? value.slice(0, 255) : null;
const sameValue = (a: unknown, b: unknown): boolean => kept(a) !== null && kept(a) === kept(b);
