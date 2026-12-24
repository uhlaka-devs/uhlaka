/**
 * Proposals (ADR 0166): changes to several pages, the menu, the header, the
 * footer and the style, made by a colleague or an AI agent and taken or
 * refused by the owner at once.
 *
 * A proposal is kept apart, in tables of its own: until it is accepted,
 * neither what visitors see nor anyone's draft has changed. Someone working in
 * one uses the same admin and the same calls as always, over a store that
 * reads the site with the proposal laid over it ({@link proposing}) and that
 * writes nothing but the proposal and the media library.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { exampleWordsIn, normalizePage, normalizeSite, type Page, parseSiteStyle, placePages, reservedSlugs, type Site, type SiteStyle, slugProblem, str } from '../core/index.ts';
import { patternExamples } from './languages.ts';
import { readyExamples, readySites } from './ready-sites.ts';
import type { Shared } from './shared.ts';
import { type PageRow, PROPOSAL_DAYS, type ProposalChangeRow, type ProposalRow, PUBLISHED_STYLE_KEY, type Store, STYLE_KEY, type TrashItem } from './store.ts';

export type ProposalState = 'open' | 'sent' | 'accepted' | 'refused' | 'back';

/** The settings a proposal may change (ADR 0166 d2): what frames every page. The rest of Settings is the owner's own. */
export const PROPOSED_SETTINGS = ['menu', 'logo', 'logoDark', 'logoSize', 'background', 'action', 'header', 'footer', 'footerSection', 'footerLinks', 'backToTop', 'translations'] as const satisfies readonly (keyof Site)[];

/** How many proposals may be open or waiting at once, and how many pages one may change: an agent in a loop stops here. */
export const PROPOSALS_MAX = 50;
export const PROPOSAL_PAGES_MAX = 200;

/** States in which what a proposal changes may still be changed. */
const WORKED_ON: ProposalState[] = ['open', 'sent', 'refused'];

/** Who asks: a person, and the key when a program or an agent acts for them. A key that sends for review reaches only the proposals made with it. */
export interface Proposer {
  userId: string;
  via?: string;
  review?: boolean;
}

export interface Proposal {
  id: string;
  title: string;
  note: string;
  state: ProposalState;
  userId: string;
  via: string;
  answer: string;
  madeAt: string;
  updatedAt: string;
  decidedBy: string;
  decidedAt: string;
}

/** One thing a proposal changes, as a list names it. */
export interface ProposedChange {
  what: string;
  kind: 'page' | 'setting' | 'style';
  /** A page's address, or a setting's name. */
  name: string;
  /** A page's title; empty for the rest. */
  title: string;
  how: 'new' | 'changed' | 'removed';
}

/** Something that is no longer as the proposal found it: `moved` when visitors see something else since, `draft` when unpublished work would be replaced. */
export interface ProposalClash {
  what: string;
  title: string;
  why: 'moved' | 'draft';
}

/** A refusal, with the status a call answers with, and what stands in the way. */
export class ProposalProblem extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly more: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** What taking an accepted proposal back writes, and what it left, to tell whether anything changed since. */
interface Undo {
  pages: { slug: string; before: PageRow | null; after: string; trash?: string }[];
  settings: Record<string, { before: unknown; after: string }>;
  style?: { draft: unknown; published: unknown; after: string };
}

const hash = (value: unknown): string => new Bun.CryptoHasher('sha256').update(JSON.stringify(value ?? null)).digest('base64url').slice(0, 43);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const pageOf = (json: string): Page => normalizePage(JSON.parse(json)).page;

/** What visitors see of a page; its draft, while it was never published. */
const seen = (row: Pick<PageRow, 'draft' | 'published'> | null | undefined): Page | null => (row ? pageOf(row.published ?? row.draft) : null);
const seenStyle = async (store: Store): Promise<SiteStyle | null> => (await store.publishedSiteStyle()) ?? (await store.siteStyle());

const shown = (row: ProposalRow): Proposal => ({
  id: row.id,
  title: row.title,
  note: row.note,
  state: row.state as ProposalState,
  userId: row.user_id,
  via: row.via,
  answer: row.answer,
  madeAt: row.made_at,
  updatedAt: row.updated_at,
  decidedBy: row.decided_by,
  decidedAt: row.decided_at,
});

/** The site's settings with a proposal's laid over them. */
function withSettings(site: Site, changes: ProposalChangeRow[]): Site {
  const raw: Record<string, unknown> = { ...site };
  for (const { what, doc } of changes) {
    if (!what.startsWith('site:')) continue;
    const value = JSON.parse(doc) as unknown;
    if (value === null) delete raw[what.slice(5)];
    else raw[what.slice(5)] = value;
  }
  return normalizeSite(raw);
}

/** Tables a write made inside a proposal may reach: a picture added while working in one goes to the library, which visitors do not see. Everything else it asks is a read. */
const READS = /^\s*(?:SELECT|WITH)\b/i;
const LIBRARY = /^\s*(?:INSERT (?:OR IGNORE |IGNORE )?INTO|UPDATE|DELETE FROM)\s+media(?:_\w+)?\b/i;

/**
 * The site with a proposal laid over it, for the length of one request. Reads
 * give the published site changed by the proposal; saves are kept in the
 * proposal. Any other write is refused where it would be made, so a call this
 * module does not know of cannot reach the site either.
 */
export function proposedStore(store: Store, id: string): Store {
  let kept: Promise<ProposalChangeRow[]> | null = null;
  const changes = (): Promise<ProposalChangeRow[]> => (kept ??= store.proposalChanges(id));
  const change = async (what: string, doc: unknown, base: unknown, same: boolean): Promise<void> => {
    const row = await store.proposal(id);
    if (!row || !WORKED_ON.includes(row.state as ProposalState)) throw new ProposalProblem('this proposal was decided; start another');
    const before = (await changes()).find((c) => c.what === what);
    if (!before && same) return;
    if (!before && !same && what.startsWith('page:') && (await changes()).filter((c) => c.what.startsWith('page:')).length >= PROPOSAL_PAGES_MAX) throw new ProposalProblem(`a proposal changes at most ${PROPOSAL_PAGES_MAX} pages`);
    await store.setProposalChange(id, what, same ? null : { doc: JSON.stringify(doc ?? null), base: before?.base ?? hash(base) });
    kept = null;
  };
  const over = Object.create(store) as Store;
  const live = async (slug: string): Promise<PageRow | undefined> => (await store.pageRows()).find((row) => row.slug === slug);
  const remove = async (slug: string): Promise<Page> => {
    if (slug === '') throw new Error('the home page cannot be deleted');
    const page = await over.draft(slug);
    if (!page) throw new Error(`no page "${slug}"`);
    const row = await live(slug);
    // A page the proposal itself added is only taken out of it.
    await change(`page:${slug}`, null, seen(row), !row);
    return page;
  };

  const mine: Partial<Store> = {
    site: async () => withSettings(await store.site(), await changes()),
    setSite: async (input: unknown) => {
      const now = await store.site();
      const asked = normalizeSite(input);
      for (const key of PROPOSED_SETTINGS) await change(`site:${key}`, asked[key], now[key], same(asked[key], now[key]));
      return over.site();
    },
    siteStyle: async () => {
      const own = (await changes()).find((c) => c.what === 'style');
      return own ? (JSON.parse(own.doc) as SiteStyle) : seenStyle(store);
    },
    publishedSiteStyle: () => over.siteStyle(),
    setSiteStyle: async (input: unknown) => {
      const { siteStyle, issues } = parseSiteStyle(input);
      if (!siteStyle) throw new Error(`not a valid style: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
      const now = await seenStyle(store);
      await change('style', siteStyle, now, same(siteStyle, now));
      return siteStyle;
    },
    siteStyleChanged: async () => (await changes()).some((c) => c.what === 'style'),
    pageRows: async () => {
      const own = new Map((await changes()).filter((c) => c.what.startsWith('page:')).map((c) => [c.what.slice(5), c]));
      const rows: PageRow[] = [];
      for (const row of await store.pageRows()) {
        const proposed = own.get(row.slug);
        own.delete(row.slug);
        if (!proposed) rows.push({ ...row, draft: row.published ?? row.draft });
        else if (proposed.doc !== 'null') rows.push({ ...row, draft: proposed.doc, updated_at: proposed.at });
      }
      let position = Math.max(0, ...rows.map((row) => Number(row.position)));
      for (const [slug, { doc, at }] of [...own].sort(([, a], [, b]) => a.at.localeCompare(b.at))) if (doc !== 'null') rows.push({ slug, position: ++position, draft: doc, published: null, published_at: null, updated_at: at });
      return rows;
    },
    draftPages: async () => (await over.pageRows()).map((row) => pageOf(row.draft)),
    draft: async (slug: string) => (await over.draftPages()).find((page) => page.slug === slug) ?? null,
    // As it will be once accepted: what is published, and what the proposal changes or adds.
    published: async () => {
      const proposed = new Set((await changes()).map((c) => c.what));
      const rows = (await over.pageRows()).filter((row) => row.published !== null || proposed.has(`page:${row.slug}`));
      return placePages(await over.site(), rows.map((row) => pageOf(row.draft)));
    },
    savePage: async (input: unknown) => {
      const page = await over.pageToKeep(input);
      const base = seen(await live(page.slug));
      await change(`page:${page.slug}`, page, base, base !== null && same(page, base));
      return page;
    },
    deletePage: async (at: string) => {
      const found = await over.locate(at);
      if (found?.translated) await over.deleteTranslation(found.of, found.language);
      else await remove(at);
    },
    putInTrash: async (kind: string, slug: string, userId = '', now = new Date()): Promise<TrashItem> => {
      if (kind !== 'page') throw new ProposalProblem('only pages are part of a proposal');
      const page = await remove(slug);
      return { id: '', kind, slug, title: page.title, published: false, userId, at: now.toISOString() };
    },
    revision: async (kind: string, slug: string) => (kind === 'page' ? ((await over.pageRows()).find((row) => row.slug === slug)?.updated_at ?? null) : store.revision(kind, slug)),
    savedBy: async () => null,
    setSavedBy: async () => {},
    keepDraft: async () => {},
    keepAside: async () => {},
    keepTraits: async () => {},
    seeEditing: async () => [],
    leaveEditing: async () => {},
    touch: async () => {},
  };
  // The one connection every read and write goes through, transactions too.
  type Sql = { unsafe: (query: string, params?: unknown[]) => Promise<unknown>; begin: (work: (tx: Sql) => Promise<unknown>) => Promise<unknown> };
  const guarded = (sql: Sql): Sql =>
    new Proxy(sql, {
      get(target, name) {
        if (name === 'unsafe')
          return (query: string, params: unknown[] = []) => (READS.test(query) || LIBRARY.test(query) ? target.unsafe(query, params) : Promise.reject(new ProposalProblem('this is not part of a proposal: leave the proposal to change it')));
        if (name === 'begin') return (work: (tx: Sql) => Promise<unknown>) => target.begin((tx) => work(guarded(tx)));
        const value = Reflect.get(target, name) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  Object.assign(over, mine, { sql: guarded((store as unknown as { sql: Sql }).sql) });
  return over;
}

const within = new AsyncLocalStorage<{ store: Store; proposal: Proposal }>();

/** The proposal the running request works in, or null. */
export const proposalNow = (): Proposal | null => within.getStore()?.proposal ?? null;
/** Runs a request inside a proposal: every read and save it makes through {@link proposing}'s store is the proposal's. */
export const inProposal = <T>(store: Store, proposal: Proposal, run: () => Promise<T>): Promise<T> => within.run({ store: proposedStore(store, proposal.id), proposal }, run);
/** Runs work that outlives the request on the site itself. */
export const outsideProposal = <T>(run: () => T): T => within.exit(run);

/** The site's store, or the proposal's while a request works in one. */
export const proposing = (store: Store): Store => new Proxy(store, { get: (target, name) => Reflect.get(within.getStore()?.store ?? target, name) as unknown });

/**
 * Whether a call of the admin may be made inside a proposal (ADR 0166 d3):
 * every read, and the saves a proposal keeps. The store refuses the rest too;
 * this says so before anything is done.
 */
export function partOfProposal(method: string, path: string, kind: string): boolean {
  if (method === 'GET') return true;
  const route = `${method} ${path}`;
  if (['PUT /api/page', 'DELETE /api/page', 'POST /api/translate', 'POST /api/split'].includes(route)) return kind === 'page';
  return ['POST /api/render', 'POST /api/editing', 'DELETE /api/editing', 'PUT /api/site', 'PUT /api/style', 'PUT /api/theme', 'POST /api/media', 'POST /api/media/edit'].includes(route);
}

export type Proposals = ReturnType<typeof proposals>;

/** What is done with proposals: made, read, sent, accepted, refused and taken back. */
export function proposals(store: Store, shared: Pick<Shared, 'claim' | 'del'>) {
  const mayReach = (row: ProposalRow, who: Proposer): boolean => !who.review || (row.user_id === who.userId && row.via !== '' && row.via === who.via);

  async function rowOf(id: string, who: Proposer) {
    const row = await store.proposal(id);
    if (!row || !mayReach(row, who)) throw new ProposalProblem('no such proposal', 404);
    return row;
  }

  /** What it changes, each thing named; one accepted is told as it was when it was: a page it added is still a new one. */
  async function changesOf({ id, state }: Pick<ProposalRow, 'id' | 'state'>): Promise<ProposedChange[]> {
    const rows = new Map<string, Pick<PageRow, 'draft' | 'published'> | null>((await store.pageRows()).map((row) => [row.slug, row]));
    const undo = state === 'accepted' ? (await store.proposal(id))?.put_back : '';
    if (undo) for (const { slug, before } of (JSON.parse(undo) as Undo).pages) rows.set(slug, before);
    return (await store.proposalChanges(id)).map(({ what, doc }) => {
      if (!what.startsWith('page:')) return { what, kind: what === 'style' ? 'style' : 'setting', name: what === 'style' ? '' : what.slice(5), title: '', how: 'changed' };
      const slug = what.slice(5);
      const row = rows.get(slug);
      const removed = doc === 'null';
      return { what, kind: 'page', name: slug, title: removed ? (seen(row)?.title ?? slug) : pageOf(doc).title, how: removed ? 'removed' : row ? 'changed' : 'new' };
    });
  }

  async function read(id: string, who: Proposer): Promise<Proposal & { changes: ProposedChange[] }> {
    const row = await rowOf(id, who);
    return { ...shown(row), changes: await changesOf(row) };
  }

  async function list(who: Proposer): Promise<(Proposal & { changes: ProposedChange[] })[]> {
    const rows = (await store.proposals()).filter((row) => mayReach(row, who));
    return Promise.all(rows.map(async (row) => ({ ...shown(row), changes: await changesOf(row) })));
  }

  async function start(input: { title?: unknown; note?: unknown }, who: Proposer, now = new Date()): Promise<Proposal> {
    const title = str(input.title, 200).trim();
    if (!title) throw new ProposalProblem('give the proposal a name', 400);
    if (!(await seenStyle(store))) throw new ProposalProblem('this site has no style yet: make the site first');
    if ((await store.proposals()).filter((row) => row.state === 'open' || row.state === 'sent').length >= PROPOSALS_MAX) throw new ProposalProblem(`there are already ${PROPOSALS_MAX} proposals; decide or delete some first`);
    const at = now.toISOString();
    const row: ProposalRow = { id: crypto.randomUUID(), title, note: str(input.note, 2000).trim(), state: 'open', user_id: who.userId, via: who.via ?? '', answer: '', made_at: at, updated_at: at, decided_by: '', decided_at: '' };
    await store.makeProposal(row);
    return shown(row);
  }

  /** The proposal, when it may still be worked on. */
  async function working(id: string, who: Proposer): Promise<Proposal> {
    const row = await rowOf(id, who);
    if (!WORKED_ON.includes(row.state as ProposalState)) throw new ProposalProblem('this proposal was decided; start another');
    return shown(row);
  }

  /** Its name and what it is for. */
  async function describe(id: string, input: { title?: unknown; note?: unknown }, who: Proposer, now = new Date()): Promise<Proposal> {
    const row = await rowOf(id, who);
    const title = input.title === undefined ? row.title : str(input.title, 200).trim();
    if (!title) throw new ProposalProblem('give the proposal a name', 400);
    const set = { title, note: input.note === undefined ? row.note : str(input.note, 2000).trim(), updated_at: now.toISOString() };
    if (!(await store.setProposal(id, set, WORKED_ON))) throw new ProposalProblem('this proposal was decided; start another');
    return shown({ ...row, ...set });
  }

  /** Sent to the owner. A refused one, worked on again, is sent again. */
  async function send(id: string, input: { note?: unknown }, who: Proposer, now = new Date()): Promise<Proposal> {
    const row = await rowOf(id, who);
    if (!(await store.proposalChanges(id)).length) throw new ProposalProblem('this proposal changes nothing yet');
    const set = { state: 'sent', answer: '', note: input.note === undefined ? row.note : str(input.note, 2000).trim(), updated_at: now.toISOString(), decided_by: '', decided_at: '' };
    if (!(await store.setProposal(id, set, WORKED_ON))) throw new ProposalProblem('this proposal was decided; start another');
    return shown({ ...row, ...set });
  }

  /** Deleted by whoever made it, or by the owner. An accepted one stays: it is what taking it back needs. */
  async function drop(id: string, who: Proposer & { owner: boolean }): Promise<void> {
    const row = await rowOf(id, who);
    if (!who.owner && row.user_id !== who.userId) throw new ProposalProblem('only whoever made a proposal, or the owner, deletes it', 403);
    if (row.state === 'accepted') throw new ProposalProblem(`an accepted proposal is kept ${PROPOSAL_DAYS} days, so it can be taken back`);
    await store.deleteProposal(id);
  }

  async function refuse(id: string, input: { note?: unknown }, by: string, now = new Date()): Promise<Proposal> {
    const row = await rowOf(id, { userId: by });
    const at = now.toISOString();
    const set = { state: 'refused', answer: str(input.note, 2000).trim(), decided_by: by, decided_at: at, updated_at: at };
    if (!(await store.setProposal(id, set, ['open', 'sent']))) throw new ProposalProblem('this proposal was already decided');
    return shown({ ...row, ...set });
  }

  /** One at a time, whichever process is asked: two accepted together could each write over what the other checked. */
  async function alone<T>(run: () => Promise<T>): Promise<T> {
    if (!(await shared.claim('proposals:deciding', 60_000))) throw new ProposalProblem('another proposal is being accepted; try again in a moment');
    try {
      return await run();
    } finally {
      await shared.del('proposals:deciding');
    }
  }

  /** What changed on the site under a proposal since it was written. */
  async function clashesOf(changes: ProposalChangeRow[], rows: Map<string, PageRow>, site: Site): Promise<ProposalClash[]> {
    const out: ProposalClash[] = [];
    for (const { what, doc, base } of changes) {
      if (what.startsWith('page:')) {
        const row = rows.get(what.slice(5));
        const now = seen(row);
        const title = now?.title ?? (doc === 'null' ? what.slice(5) : pageOf(doc).title);
        if (!same(now, JSON.parse(doc)) && hash(now) !== base) out.push({ what, title, why: 'moved' });
        else if (row?.published && row.published !== row.draft && row.draft !== doc) out.push({ what, title, why: 'draft' });
      } else if (what === 'style') {
        const [draft, published] = [await store.siteStyle(), await seenStyle(store)];
        if (!same(published, JSON.parse(doc)) && hash(published) !== base) out.push({ what, title: '', why: 'moved' });
        else if (!same(draft, published) && !same(draft, JSON.parse(doc))) out.push({ what, title: '', why: 'draft' });
      } else {
        const now = site[what.slice(5) as keyof Site];
        if (!same(now, JSON.parse(doc)) && hash(now) !== base) out.push({ what, title: '', why: 'moved' });
      }
    }
    return out;
  }

  /** What stops a proposal whatever the owner says: example words, or an address that cannot be a page's or is another's. */
  async function checkPages(changes: ProposalChangeRow[], site: Site): Promise<void> {
    const own = changes.filter((c) => c.what.startsWith('page:'));
    const pages = own.filter((c) => c.doc !== 'null').map((c) => pageOf(c.doc));
    const examples = pages.length ? [...patternExamples(), ...readyExamples(await readySites(store))] : [];
    const slugs = new Set(own.map((c) => c.what.slice(5)));
    const others = (await store.draftPages()).filter((page) => !slugs.has(page.slug));
    const taken = new Map<string, string>();
    for (const page of others) for (const placed of placePages(site, [page])) taken.set(placed.slug, page.title);
    for (const page of pages) {
      const left = exampleWordsIn(page.blocks, examples);
      if (left.length) throw new ProposalProblem(`"${page.title}" still holds example words: replace or delete "${left.slice(0, 3).join('", "')}"${left.length > 3 ? ` and ${left.length - 3} more` : ''}`);
      const problem = slugProblem(site, page.slug, reservedSlugs(site));
      if (problem) throw new ProposalProblem(problem);
      for (const placed of placePages(site, [page])) {
        const other = taken.get(placed.slug);
        if (other !== undefined) throw new ProposalProblem(`"/${placed.slug}/" is already the address of "${other}"`);
        taken.set(placed.slug, page.title);
      }
    }
  }

  /**
   * Accepted: every change is on the site at once, published. `seen` is the
   * proposal's `updatedAt` as the owner looked at it, so nothing written after
   * is taken unseen; `anyway` takes it over what changed on the site since.
   */
  async function accept(id: string, input: { seen?: unknown; anyway?: unknown }, by: string, now = new Date()): Promise<Proposal> {
    return alone(async () => {
      const row = await rowOf(id, { userId: by });
      if (row.state !== 'open' && row.state !== 'sent') throw new ProposalProblem('this proposal was already decided');
      if (typeof input.seen === 'string' && input.seen !== row.updated_at) throw new ProposalProblem('the proposal changed after you opened it: look at it again', 409, { changed: true });
      const changes = await store.proposalChanges(id);
      if (!changes.length) throw new ProposalProblem('this proposal changes nothing yet');
      const site = await store.site();
      const rows = new Map((await store.pageRows()).map((one) => [one.slug, one]));
      await checkPages(changes, site);
      const clashes = await clashesOf(changes, rows, site);
      if (clashes.length && input.anyway !== true) throw new ProposalProblem('the site changed under this proposal since it was written', 409, { clashes });

      const at = now.toISOString();
      const undo: Undo = { pages: [], settings: {} };
      const pages: { slug: string; row: Omit<PageRow, 'slug'>; version: boolean }[] = [];
      const meta: Record<string, unknown> = {};
      const removed: string[] = [];
      let position = Math.max(0, ...[...rows.values()].map((one) => Number(one.position)));
      for (const { what, doc } of changes) {
        if (!what.startsWith('page:')) continue;
        const slug = what.slice(5);
        const before = rows.get(slug) ?? null;
        if (doc === 'null') {
          if (before) removed.push(slug);
          continue;
        }
        pages.push({ slug, version: true, row: { position: before?.position ?? ++position, draft: doc, published: doc, published_at: at, updated_at: at } });
        undo.pages.push({ slug, before, after: hash([doc, doc]) });
        // Unpublished work the proposal replaces is not lost: it is among the page's versions, and comes back if the proposal is taken back.
        if (before && before.published !== null && before.draft !== before.published) await store.keepDraft('page', slug);
      }
      const next = withSettings(site, changes);
      for (const { what } of changes) {
        if (!what.startsWith('site:')) continue;
        const key = what.slice(5) as keyof Site;
        undo.settings[key] = { before: site[key] ?? null, after: hash(next[key]) };
        meta.site = next;
      }
      const style = changes.find((c) => c.what === 'style');
      if (style) {
        const proposed = JSON.parse(style.doc) as SiteStyle;
        undo.style = { draft: await store.siteStyle(), published: await store.publishedSiteStyle(), after: hash([proposed, proposed]) };
        meta[STYLE_KEY] = proposed;
        meta[PUBLISHED_STYLE_KEY] = proposed;
      }
      // Pages taken away go to the trash first, where they keep their versions and password; if the rest cannot be written they come back.
      const trashed: string[] = [];
      const set = { state: 'accepted', decided_by: by, decided_at: at, updated_at: at };
      try {
        for (const slug of removed) {
          const item = await store.putInTrash('page', slug, by, now);
          trashed.push(item.id);
          undo.pages.push({ slug, before: rows.get(slug) ?? null, after: hash(null), trash: item.id });
        }
        await store.changeAtOnce({
          pages,
          meta,
          also: [['UPDATE proposals SET state = ?, decided_by = ?, decided_at = ?, updated_at = ?, put_back = ? WHERE id = ?', [set.state, by, at, at, JSON.stringify(undo), id]]],
        });
      } catch (error) {
        for (const trash of trashed) await store.putBack(trash).catch(() => {});
        throw error;
      }
      return shown({ ...row, ...set });
    });
  }

  /** Taken back (ADR 0166 d5): the site is as it was before it was accepted. What changed since is named, and replaced only when the owner says so. */
  async function takeBack(id: string, input: { anyway?: unknown }, by: string, now = new Date()): Promise<Proposal> {
    return alone(async () => {
      const row = await rowOf(id, { userId: by });
      if (row.state !== 'accepted') throw new ProposalProblem('only an accepted proposal is taken back');
      if (Date.parse(row.decided_at) < now.getTime() - PROPOSAL_DAYS * 86_400_000) throw new ProposalProblem(`a proposal is taken back within ${PROPOSAL_DAYS} days`);
      const undo = JSON.parse(row.put_back) as Undo;
      const site = await store.site();
      const rows = new Map((await store.pageRows()).map((one) => [one.slug, one]));
      const clashes: ProposalClash[] = [];
      for (const { slug, before, after, trash } of undo.pages) {
        const current = rows.get(slug);
        // Another page was made where a removed one was: it is not written over, even when asked.
        if (trash && current) throw new ProposalProblem(`another page is at "/${slug}/" now; give that one another address first`);
        if (!trash && hash(current ? [current.draft, current.published] : null) !== after) clashes.push({ what: `page:${slug}`, title: seen(current)?.title ?? seen(before ?? undefined)?.title ?? slug, why: 'moved' });
      }
      for (const [key, { after }] of Object.entries(undo.settings)) if (hash(site[key as keyof Site]) !== after) clashes.push({ what: `site:${key}`, title: '', why: 'moved' });
      if (undo.style && hash([await store.siteStyle(), await store.publishedSiteStyle()]) !== undo.style.after) clashes.push({ what: 'style', title: '', why: 'moved' });
      if (clashes.length && input.anyway !== true) throw new ProposalProblem('the site changed since this proposal was accepted', 409, { clashes });

      const at = now.toISOString();
      const kept = new Set((await store.trash()).map((item) => item.id));
      const pages: { slug: string; row: Omit<PageRow, 'slug'> }[] = [];
      for (const { slug, before, trash } of undo.pages) {
        if (trash && kept.has(trash)) await store.putBack(trash);
        // The trash was emptied since: the page itself comes back from here, without its earlier versions; deleted for good, it does not (ADR 0155 d3).
        else if (before) {
          if (rows.has(slug)) await store.keepDraft('page', slug);
          pages.push({ slug, row: { position: before.position, draft: before.draft, published: before.published, published_at: before.published_at, updated_at: at } });
        } else if (rows.has(slug)) await store.putInTrash('page', slug, by, now);
      }
      const meta: Record<string, unknown> = {};
      if (Object.keys(undo.settings).length) {
        const raw: Record<string, unknown> = { ...site };
        for (const [key, { before }] of Object.entries(undo.settings)) {
          if (before === null) delete raw[key];
          else raw[key] = before;
        }
        meta.site = normalizeSite(raw);
      }
      if (undo.style) {
        meta[STYLE_KEY] = undo.style.draft;
        meta[PUBLISHED_STYLE_KEY] = undo.style.published;
      }
      const set = { state: 'back', decided_by: by, decided_at: at, updated_at: at };
      await store.changeAtOnce({
        pages,
        meta,
        also: [["UPDATE proposals SET state = ?, decided_by = ?, decided_at = ?, updated_at = ?, put_back = '' WHERE id = ?", [set.state, by, at, at, id]]],
      });
      return shown({ ...row, ...set });
    });
  }

  return { list, read, start, describe, working, send, drop, refuse, accept, takeBack };
}
