import { type ExtensionBlockDef, parseExtension, missingTypes, isObject, withTraits, type ExtensionManifest, extensionWord } from '../core/index.ts';
import { type InstalledExtension, type ExtensionRow, type ExtensionWorkOp, type ExtensionStopped, type ExtensionFile, uniqueValue } from './store-base.ts';
import { StorePeople } from './store-people.ts';

/** When the last file an extension made was kept, so that the next one sorts after it (saveExtensionFile). */
let lastFileTime = 0;

/** Extensions: installed, their rows, files, work and claims. */
export abstract class StoreExtensions extends StorePeople {
  /** An installed extension's package as it was kept, its bytes unread: what its signature is checked on at each start (ADR 0117 d8). */
  async extensionPackageText(name: string): Promise<string | null> {
    const [row] = await this.rows<{ package: string }>('SELECT package FROM extensions WHERE name = ?', [name]);
    return row ? String(row.package) : null;
  }

  /** The blocks the extensions that are on add to the public site (ADR 0062 d6), by `<extension>/<block>`. */
  async extensionBlocks(): Promise<Record<string, ExtensionBlockDef>> {
    const on = (await this.extensions()).filter((e) => e.enabled);
    // The box for text messages (ADR 0153 d2) is drawn only while an extension that sends them is on.
    const texting = on.some((e) => e.manifest.answers.some((a) => a.question === 'sms.send'));
    return Object.fromEntries(
      on.flatMap((e) =>
        e.manifest.blocks.map((block) => [
          `${e.manifest.name}/${block.name}`,
          { extension: e.manifest.name, block: texting ? block : { ...block, fields: block.fields.filter((f) => f.kind !== 'texts') }, messages: e.manifest.messages },
        ]),
      ),
    );
  }

  /**
   * Installs a package, or a new version of one. Its rows stay; a collection
   * the new version no longer declares keeps its rows until it is uninstalled.
   */
  async installExtension(raw: unknown, sha256: string, at = new Date()): Promise<InstalledExtension> {
    const { pkg, problems } = parseExtension(raw);
    if (!pkg) throw new Error(problems.join('; '));
    const before = await this.extension(pkg.manifest.name);
    // One that brings types the site lacks starts off: they are named first, when it is turned on (ADR 0089 d1).
    const unnamed = !before && missingTypes(pkg.manifest, (await this.site()).types).length > 0;
    await this.run(this.dialect.upsert('extensions', ['name', 'version', 'sha256', 'package', 'enabled', 'installed_at'], ['name'], ['version', 'sha256', 'package', 'installed_at']), [
      pkg.manifest.name,
      pkg.manifest.version,
      sha256,
      JSON.stringify(raw),
      before ? (before.switchedOn ? 1 : 0) : unnamed ? 0 : 1,
      at.toISOString(),
    ]);
    // The pages draw the blocks it adds (ADR 0062 d6): they are built again.
    if (pkg.manifest.blocks.length || before?.manifest.blocks.length) await this.touch();
    const installed = (await this.extension(pkg.manifest.name)) as InstalledExtension;
    if (installed.enabled) await this.applyTraits(installed.manifest);
    return installed;
  }

  async enableExtension(name: string, enabled: boolean): Promise<void> {
    if (!(await this.changed('UPDATE extensions SET enabled = ? WHERE name = ?', [enabled ? 1 : 0, name]))) throw new Error(`no extension "${name}" is installed`);
    const installed = await this.extension(name);
    if (enabled && installed) await this.applyTraits(installed.manifest);
    if (installed?.manifest.blocks.length) await this.touch();
  }

  /** What the extensions on add to the site's types, put back after the owner saved them (ADR 0089 step 4): a field of theirs stays while they are on. */
  async keepTraits(): Promise<void> {
    for (const installed of await this.extensions()) if (installed.enabled) await this.applyTraits(installed.manifest);
  }

  /** What an extension's traits add to the site's types that carry them (ADR 0089 step 4): saved only when something changed. */
  protected async applyTraits(manifest: ExtensionManifest): Promise<void> {
    if (!manifest.types.length) return;
    const site = await this.site();
    const types = withTraits(manifest, site.types, (word) => extensionWord(manifest, site.language, word));
    if (JSON.stringify(types) !== JSON.stringify(site.types)) await this.setSite({ ...site, types });
  }

  /** Removes an extension and everything it kept. */
  async uninstallExtension(name: string): Promise<void> {
    const blocks = (await this.extension(name))?.manifest.blocks.length ?? 0;
    await this.sql.begin(async (tx) => {
      await tx.unsafe(this.dialect.params('DELETE FROM extension_rows WHERE extension = ?'), [name]);
      await tx.unsafe(this.dialect.params('DELETE FROM extensions WHERE name = ?'), [name]);
      await tx.unsafe(this.dialect.params('DELETE FROM extension_jobs WHERE extension = ?'), [name]);
      // What the fourth format keeps goes with it too (ADR 0076 d4): its unique values, its queued work and its files.
      for (const table of ['extension_unique', 'extension_later', 'extension_files', 'extension_claims']) await tx.unsafe(this.dialect.params(`DELETE FROM ${table} WHERE extension = ?`), [name]);
    });
    if (blocks) await this.touch();
  }

  /**
   * Claims one run of an extension's job (ADR 0041): true when it is due, and
   * this process is the one that marked it run. Two clocks on one database
   * never both run it: the row says which one changed it.
   */
  async claimJob(extension: string, action: string, everyMinutes: number, now = new Date()): Promise<boolean> {
    const at = now.toISOString();
    const last = await this.row<{ last_at: string }>('SELECT last_at FROM extension_jobs WHERE extension = ? AND action = ?', [extension, action]);
    if (!last) return (await this.changed(this.dialect.insertNew('extension_jobs', ['extension', 'action', 'last_at']), [extension, action, at])) === 1;
    if (now.getTime() - Date.parse(last.last_at) < everyMinutes * 60_000) return false;
    return (await this.changed('UPDATE extension_jobs SET last_at = ? WHERE extension = ? AND action = ? AND last_at = ?', [at, extension, action, last.last_at])) === 1;
  }

  /**
   * The rows of one of an extension's collections, oldest first. With
   * `holding`, only rows whose kept text holds each of those pieces: a search
   * narrows what is read before it reads it (`findPieces`).
   */
  async extensionRows(extension: string, collection: string, holding: readonly string[] = []): Promise<ExtensionRow[]> {
    const narrowed = holding.map(() => ` AND ${this.dialect.contains('data')}`).join('');
    const rows = await this.rows<{ id: string; data: string; updated_at: string }>(`SELECT id, data, updated_at FROM extension_rows WHERE extension = ? AND collection = ?${narrowed} ORDER BY id`, [extension, collection, ...holding]);
    return rows.map((row) => ({ ...(JSON.parse(row.data) as Record<string, unknown>), id: row.id }));
  }

  async extensionRow(extension: string, collection: string, id: string): Promise<ExtensionRow | null> {
    const row = await this.row<{ data: string }>('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
    return row ? { ...(JSON.parse(row.data) as Record<string, unknown>), id } : null;
  }

  /**
   * Keeps a row, already cleaned by its collection's fields. A new one gets an
   * id that sorts after the ones before it. The fields named `unique` (ADR 0076
   * d4.5) are kept in the same step: a value another row has refuses the row.
   */
  async saveExtensionRow(extension: string, collection: string, data: Record<string, unknown>, id: string | null = null, at = new Date(), unique: readonly string[] = []): Promise<ExtensionRow> {
    const key = id ?? `${at.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
    if (id !== null && !(await this.extensionRow(extension, collection, id))) throw new Error('no such row');
    const { id: _ignored, ...rest } = data;
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[]) => tx.unsafe(this.dialect.params(query), params);
      await run(this.dialect.upsert('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at'], ['extension', 'collection', 'id'], ['data', 'updated_at']), [extension, collection, key, JSON.stringify(rest), at.toISOString()]);
      if (!unique.length) return;
      await run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, key]);
      for (const field of unique) {
        const value = uniqueValue(rest[field]);
        if (value === null) continue;
        if (await this.uniqueTaken(extension, collection, field, value, key)) throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
        const kept = Number(((await run(this.dialect.insertNew('extension_unique', ['extension', 'collection', 'field', 'value', 'id']), [extension, collection, field, value, key])) as { count?: number }).count ?? 0);
        if (kept !== 1) throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
      }
    });
    return { ...rest, id: key };
  }

  /** The row whose unique field has this value (ADR 0076 d4.5), or null. */
  async extensionRowBy(extension: string, collection: string, field: string, value: unknown): Promise<ExtensionRow | null> {
    const asKept = uniqueValue(value);
    if (asKept === null) return null;
    const found = await this.row<{ id: string }>('SELECT id FROM extension_unique WHERE extension = ? AND collection = ? AND field = ? AND value = ?', [extension, collection, field, asKept]);
    return found ? this.extensionRow(extension, collection, found.id) : null;
  }

  /**
   * Takes from the number fields of a row (ADR 0076 d4.6), only if each stays
   * at zero or above: in one step, so two buyers never take the last seat both.
   * Like `addToExtensionRow`, each try writes only over the row as it was read.
   */
  async takeFromExtensionRow(extension: string, collection: string, id: string, by: Record<string, number>, at = new Date()): Promise<ExtensionRow> {
    for (let tries = 0; tries < 50; tries++) {
      const row = await this.row<{ data: string }>('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
      if (!row) throw new Error('no such row');
      const next = JSON.parse(row.data) as Record<string, unknown>;
      for (const [key, value] of Object.entries(by)) {
        const left = (Number(next[key]) || 0) - value;
        if (left < 0) throw new Error(`not enough ${key} left`);
        next[key] = left;
      }
      const kept = await this.changed('UPDATE extension_rows SET data = ?, updated_at = ? WHERE extension = ? AND collection = ? AND id = ? AND data = ?', [JSON.stringify(next), at.toISOString(), extension, collection, id, row.data]);
      if (kept === 1) return { ...next, id };
    }
    throw new Error('the row is changed by too many at once; try again');
  }

  /** Queues an action of an extension to run once, when `due` (ADR 0076 d4.3). */
  async queueLater(extension: string, action: string, input: unknown, due: Date, now = new Date()): Promise<string> {
    const id = `${now.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await this.run('INSERT INTO extension_later (id, extension, action, input, due_at, tries, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, extension, action, JSON.stringify(input ?? null), due.toISOString(), 0, now.toISOString()]);
    return id;
  }

  /** How many of an extension's actions wait to run once. */
  async laterCount(extension: string): Promise<number> {
    const row = await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM extension_later WHERE extension = ?', [extension]);
    return Number(row?.n ?? 0);
  }

  /** The work queued once that is due, oldest first. */
  async laterDue(now = new Date(), limit = 20): Promise<{ id: string; extension: string; action: string; input: unknown; dueAt: string; tries: number }[]> {
    const rows = await this.rows<{ id: string; extension: string; action: string; input: string; due_at: string; tries: number | string }>(`SELECT id, extension, action, input, due_at, tries FROM extension_later WHERE due_at <= ? ORDER BY due_at, id LIMIT ${Math.max(1, Math.floor(limit))}`, [now.toISOString()]);
    return rows.map((r) => ({ id: r.id, extension: r.extension, action: r.action, input: JSON.parse(r.input) as unknown, dueAt: r.due_at, tries: Number(r.tries) }));
  }

  /**
   * Claims one run of work queued once: true when this process moved it from
   * when it was due to `until`, so another clock does not run it meanwhile.
   */
  async claimLater(id: string, dueAt: string, until: Date): Promise<boolean> {
    return (await this.changed('UPDATE extension_later SET due_at = ? WHERE id = ? AND due_at = ?', [until.toISOString(), id, dueAt])) === 1;
  }

  /** Work queued once that ran: gone. That failed: tried again at `due`, or gone when `due` is null. */
  async laterRan(id: string, retry: { tries: number; due: Date } | null): Promise<void> {
    if (retry) await this.run('UPDATE extension_later SET tries = ?, due_at = ? WHERE id = ?', [retry.tries, retry.due.toISOString(), id]);
    else await this.run('DELETE FROM extension_later WHERE id = ?', [id]);
  }

  /**
   * Claims a name for one run of an extension's action (ADR 0110 d6), kept at
   * once: true when nobody holds it, or who did let it run out. The row says
   * which of two that ask at the same moment has it, on every database.
   */
  async claimForExtension(extension: string, name: string, holder: string, until: Date, now = new Date()): Promise<boolean> {
    if ((await this.changed(this.dialect.insertNew('extension_claims', ['extension', 'name', 'holder', 'until']), [extension, name, holder, until.toISOString()])) === 1) return true;
    return (await this.changed('UPDATE extension_claims SET holder = ?, until = ? WHERE extension = ? AND name = ? AND until <= ?', [holder, until.toISOString(), extension, name, now.toISOString()])) === 1;
  }

  /** Gives a claimed name back; one that ran out and another holds since is left to them. */
  async endExtensionClaim(extension: string, name: string, holder: string): Promise<void> {
    await this.run('DELETE FROM extension_claims WHERE extension = ? AND name = ? AND holder = ?', [extension, name, holder]);
  }

  /** Keeps a file an extension made for an order (ADR 0076 d4.4); its id. */
  async saveExtensionFile(file: { extension: string; order: string; name: string; type: string; buyer: boolean; bytes: Uint8Array }, at = new Date()): Promise<string> {
    // The id sorts as the files were made: two made in the same millisecond take the next one, so "oldest first" holds.
    lastFileTime = Math.max(at.getTime(), lastFileTime + 1);
    const id = `${lastFileTime.toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await this.run('INSERT INTO extension_files (id, extension, order_id, name, type, buyer, size, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      file.extension,
      file.order,
      file.name,
      file.type,
      file.buyer ? 1 : 0,
      file.bytes.length,
      file.bytes,
      at.toISOString(),
    ]);
    return id;
  }

  /** The files kept for an order, without their bytes, oldest first. */
  async orderFiles(order: string): Promise<ExtensionFile[]> {
    const rows = await this.rows<{ id: string; extension: string; order_id: string; name: string; type: string; buyer: number | string; size: number | string; created_at: string }>(
      'SELECT id, extension, order_id, name, type, buyer, size, created_at FROM extension_files WHERE order_id = ? ORDER BY id',
      [order],
    );
    return rows.map((r) => ({ id: r.id, extension: r.extension, order: r.order_id, name: r.name, type: r.type, buyer: Number(r.buyer) === 1, size: Number(r.size), createdAt: r.created_at }));
  }

  /** One file an extension kept, with its bytes. */
  async extensionFile(id: string): Promise<(ExtensionFile & { bytes: Uint8Array }) | null> {
    const r = await this.row<{ id: string; extension: string; order_id: string; name: string; type: string; buyer: number | string; size: number | string; created_at: string; bytes: Uint8Array }>('SELECT * FROM extension_files WHERE id = ?', [id]);
    return r ? { id: r.id, extension: r.extension, order: r.order_id, name: r.name, type: r.type, buyer: Number(r.buyer) === 1, size: Number(r.size), createdAt: r.created_at, bytes: new Uint8Array(r.bytes) } : null;
  }

  /** Removes one of an extension's files; another's is left. */
  async deleteExtensionFile(extension: string, id: string): Promise<boolean> {
    return (await this.changed('DELETE FROM extension_files WHERE extension = ? AND id = ?', [extension, id])) === 1;
  }

  /**
   * Adds to the number fields of a row (ADR 0062 d5), making it from `fresh`
   * when there is none. Each try writes only over the row as it was read, so
   * two processes adding at once both count: the one that lost reads again.
   */
  async addToExtensionRow(extension: string, collection: string, id: string, fresh: Record<string, unknown>, by: Record<string, number>, at = new Date()): Promise<ExtensionRow> {
    const sum = (base: Record<string, unknown>): Record<string, unknown> => {
      const next = { ...base };
      for (const [key, value] of Object.entries(by)) next[key] = (Number(next[key]) || 0) + value;
      return next;
    };
    for (let tries = 0; tries < 50; tries++) {
      const row = await this.row<{ data: string }>('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
      if (!row) {
        const made = sum(fresh);
        const kept = await this.changed(this.dialect.insertNew('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at']), [extension, collection, id, JSON.stringify(made), at.toISOString()]);
        if (kept === 1) return { ...made, id };
        continue;
      }
      const next = sum(JSON.parse(row.data) as Record<string, unknown>);
      const kept = await this.changed('UPDATE extension_rows SET data = ?, updated_at = ? WHERE extension = ? AND collection = ? AND id = ? AND data = ?', [JSON.stringify(next), at.toISOString(), extension, collection, id, row.data]);
      if (kept === 1) return { ...next, id };
    }
    throw new Error('the row is changed by too many at once; try again');
  }

  async deleteExtensionRow(extension: string, collection: string, id: string): Promise<void> {
    await this.run('DELETE FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
    await this.run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
  }

  /** An id for a new row of an extension: it sorts after the ones made before it. */
  newExtensionRowId(at = new Date()): string {
    return `${at.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
  }

  newLaterId(at = new Date()): string {
    return `${at.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }

  newExtensionFileId(at = new Date()): string {
    lastFileTime = Math.max(at.getTime(), lastFileTime + 1);
    return `${lastFileTime.toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }

  /** Whether one of an extension's files is kept, without reading its bytes. */
  async extensionFileOf(extension: string, id: string): Promise<boolean> {
    return (await this.row('SELECT id FROM extension_files WHERE extension = ? AND id = ?', [extension, id])) !== null;
  }

  /**
   * Writes what one action of an extension did (ADR 0110 d3), in one
   * transaction: all of it, or, when one write cannot be made (a number taken
   * below zero, a unique value another took meanwhile), none. The numbers are
   * added to and taken from the row as the database holds it now, read under
   * a lock where the database has one.
   */
  async commitExtensionWork(extension: string, ops: readonly ExtensionWorkOp[], at = new Date()): Promise<void> {
    const when = at.toISOString();
    const lock = this.kind === 'sqlite' ? '' : ' FOR UPDATE';
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[] = []) => tx.unsafe(this.dialect.params(query), params);
      const count = (result: unknown): number => Number((result as { count?: number }).count ?? 0);
      const read = async (collection: string, id: string): Promise<Record<string, unknown> | null> => {
        const found = [...((await run(`SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?${lock}`, [extension, collection, id])) as { data: string }[])][0];
        return found ? (JSON.parse(found.data) as Record<string, unknown>) : null;
      };
      const write = (collection: string, id: string, data: Record<string, unknown>) =>
        run(this.dialect.upsert('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at'], ['extension', 'collection', 'id'], ['data', 'updated_at']), [extension, collection, id, JSON.stringify(data), when]);
      for (const op of ops) {
        switch (op.k) {
          case 'save': {
            if (!op.fresh && !(await read(op.collection, op.id))) throw new Error('no such row: another took it away meanwhile');
            await write(op.collection, op.id, op.data);
            if (!op.unique.length) break;
            await run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, op.collection, op.id]);
            for (const field of op.unique) {
              const value = uniqueValue(op.data[field]);
              if (value === null) continue;
              if (await this.uniqueTaken(extension, op.collection, field, value, op.id)) throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
              if (count(await run(this.dialect.insertNew('extension_unique', ['extension', 'collection', 'field', 'value', 'id']), [extension, op.collection, field, value, op.id])) !== 1)
                throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
            }
            break;
          }
          case 'delete':
            await run('DELETE FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, op.collection, op.id]);
            await run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, op.collection, op.id]);
            break;
          case 'add': {
            const sum = (base: Record<string, unknown>): Record<string, unknown> => {
              const next = { ...base };
              delete next.id;
              for (const [field, value] of Object.entries(op.by)) next[field] = (Number(next[field]) || 0) + value;
              return next;
            };
            let done = false;
            for (let tries = 0; tries < 5 && !done; tries++) {
              const before = await read(op.collection, op.id);
              if (before) {
                await write(op.collection, op.id, sum(before));
                done = true;
              } else {
                // Made by another at the same moment: read again, under the lock, and add to theirs.
                done = count(await run(this.dialect.insertNew('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at']), [extension, op.collection, op.id, JSON.stringify(sum(op.fresh)), when])) === 1;
              }
            }
            if (!done) throw new Error('the row is changed by too many at once; try again');
            break;
          }
          case 'take': {
            const before = await read(op.collection, op.id);
            if (!before) throw new Error('no such row');
            const next = { ...before };
            for (const [field, value] of Object.entries(op.by)) {
              const left = (Number(next[field]) || 0) - value;
              if (left < 0) throw new Error(`not enough ${field} left`);
              next[field] = left;
            }
            await write(op.collection, op.id, next);
            break;
          }
          case 'later':
            await run('INSERT INTO extension_later (id, extension, action, input, due_at, tries, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [op.id, extension, op.action, JSON.stringify(op.input ?? null), op.due, 0, when]);
            break;
          case 'file.put':
            await run('INSERT INTO extension_files (id, extension, order_id, name, type, buyer, size, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
              op.id,
              extension,
              op.order,
              op.name,
              op.type,
              op.buyer ? 1 : 0,
              op.bytes.length,
              op.bytes,
              when,
            ]);
            break;
          case 'file.remove':
            await run('DELETE FROM extension_files WHERE extension = ? AND id = ?', [extension, op.id]);
            break;
        }
      }
    });
  }

  /** Why the program turned an extension off by itself (ADR 0110 d2), or null. */
  async extensionStopped(name: string): Promise<ExtensionStopped | null> {
    const found = await this.getMeta(`extension-stopped:${name}`);
    if (!isObject(found) || typeof found.reason !== 'string') return null;
    return { reason: found.reason, at: String(found.at ?? ''), crashes: Number(found.crashes) || 0 };
  }

  async setExtensionStopped(name: string, stopped: ExtensionStopped | null): Promise<void> {
    if (stopped) await this.setMeta(`extension-stopped:${name}`, stopped);
    else await this.run(`DELETE FROM meta WHERE ${this.dialect.key} = ?`, [`extension-stopped:${name}`]);
  }

  /** The work waiting in the database (ADR 0110 d4): jobs queued once, mail not yet sent, webhooks to send again. */
  async waitingWork(): Promise<{ later: number; mail: number; webhooks: number }> {
    const n = async (query: string): Promise<number> => Number((await this.row<{ n: number | string }>(query))?.n ?? 0);
    return {
      later: await n('SELECT COUNT(*) AS n FROM extension_later'),
      // The mail queue's table is made the first time a part of the site needs it.
      mail: (await this.hasTable('mail_queue')) ? await n('SELECT COUNT(*) AS n FROM mail_queue WHERE failed_at IS NULL') : 0,
      webhooks: await n("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE state = 'waiting'"),
    };
  }

  /** Whether the database answers, and how fast (ADR 0110 d5). */
  async ping(): Promise<number> {
    const began = performance.now();
    await this.rows('SELECT 1 AS one');
    return Math.round((performance.now() - began) * 10) / 10;
  }

  async rawForTests(query: string, params: unknown[] = []): Promise<void> {
    await this.run(query, params);
  }

  /**
   * Which build of the published site is current (ADR 0044): it changes with
   * anything visitors would see differently. The server builds the site again
   * only when it has changed, whichever process changed it.
   */
  async siteVersion(): Promise<string> {
    return String((await this.getMeta('published:version')) ?? '');
  }

  /** Hears, in this process, each change to what visitors see: the upload to a static host waits on it (ADR 0086 d4). */
  onTouch(listener: () => void): () => void {
    this.touched.add(listener);
    return () => this.touched.delete(listener);
  }
}
