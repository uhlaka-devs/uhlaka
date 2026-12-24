/**
 * "Ready to publish" (ADR 0162): the checks the program already makes, of the
 * links, the pictures, accessibility, search engines, languages and security
 * (ADR 0029, 0032, 0036, 0050, 0132, 0133), as one list of findings, each with
 * the pages it is on and what fixes it. The site is read as it would be with
 * every draft published, so a new site is checked before anyone sees it.
 *
 * As the security screen's report, this gives values and tags, never
 * sentences: the admin says them in its own language.
 */
import {
  type Block,
  blockContrast,
  contentTypes,
  describeIn,
  entryPath,
  exampleWordsIn,
  isObject,
  mediaNameOf,
  pagePath,
  placePages,
  type PlacedPage,
  prefixOf,
  readableIn,
  type Redirect,
  type RedirectProblem,
  relinkIn,
  richTextPlain,
  type RichText,
  safeHref,
  type Site,
  str,
  typeIn,
} from '../core/index.ts';
import { answers, isVague, type ServerOnly } from './check.ts';
import { fullCheck, publishedSite } from './export.ts';
import type { SecurityReport } from './security.ts';
import { seoRows, setSeo } from './seo-table.ts';
import type { Store } from './store.ts';

/** `do`: visitors meet something broken. `look`: worth a look, and published as it is. */
export type FindingState = 'do' | 'look';
export const FINDING_GROUPS = ['visitors', 'links', 'pictures', 'access', 'search', 'languages', 'security'] as const;
export type FindingGroup = (typeof FINDING_GROUPS)[number];

/** Somewhere on the site: a page or an entry the editor opens, or an address the site makes itself (a list, "not found"). */
export interface FindingPlace {
  path: string;
  title: string;
  /** What the editor opens it as: `page`, or a content type's id. Absent for what has no editor of its own. */
  kind?: string;
  slug?: string;
  /** Not published yet, or changed since: visitors do not see what was read here. */
  draft?: true;
  /** Written in the site's main language, or an entry's own: its title for search engines is set from here. */
  main?: true;
  /** The block it is about, when it is known. */
  block?: string;
}

export type FindingId = 'closed' | 'home' | 'examples' | 'footer' | 'unpublished' | 'broken' | 'redirect' | 'unnamed' | 'skipped' | 'vague' | 'empty' | 'contrast' | 'long' | 'duplicate' | 'hidden' | 'blocked' | 'untranslated';

/** What the server changes when asked, from the list itself (d4); the rest are fixed on the screen the finding opens. */
export type FixId = 'publish' | 'link' | 'redirect' | 'describe' | 'colours' | 'title' | 'show';

export interface Finding {
  id: FindingId;
  group: FindingGroup;
  state: FindingState;
  /** Where it is, the first few; `count` says how many in all. */
  places: FindingPlace[];
  count: number;
  /** The address, the title, the words or the ratio it is about. */
  text?: string;
  /** A redirect's other end. */
  to?: string;
  redirect?: RedirectProblem['problem'];
  /** How it is closed. */
  closed?: 'soon' | 'maintenance';
  /** A translation's language, and how many words are missing. */
  language?: string;
  missing?: number;
  fix?: FixId;
  /** What the fix publishes, when it is not the place itself. */
  target?: { kind: string; slug: string };
  /** What the field for the fix starts with: the words the library has for the picture, or where a redirect's hops end. */
  suggest?: string;
}

/** What is written and not published: a page, an entry, a section, a type's page, the style. */
export interface Waiting {
  kind: string;
  slug: string;
  title: string;
  /** Visitors see an earlier version. */
  changed: boolean;
}

export interface Readiness {
  at: string;
  findings: Finding[];
  /** How many there are in all, beyond those listed. */
  more: number;
  waiting: Waiting[];
  waitingCount: number;
  /** The security checks that are not good (ADR 0133), for the owner of a served site only. */
  security: SecurityReport['checks'];
  needs: number;
  looks: number;
  /** What a static host would not do (ADR 0044). */
  server: ServerOnly[];
}

/** How many places a finding names, how many findings of one kind are listed, and how much of what waits. */
const PLACES = 5;
const EACH = 50;
const WAITING = 50;

interface Known extends FindingPlace {
  live: boolean;
  blocks: Block[];
}

/**
 * The store as it would read with every draft published. Only what a build
 * reads is answered otherwise, nothing is written. A site with no home page
 * is given an empty one, so the rest of it is still read.
 */
function asIfPublished(store: Store, drafts: boolean): Store {
  const withHome = (pages: PlacedPage[], site: Site): PlacedPage[] => (pages.some((p) => p.slug === '') ? pages : [...placePages(site, [{ slug: '', title: site.name, description: '', inMenu: false, blocks: [] }]), ...pages]);
  const published = async (): Promise<PlacedPage[]> => {
    const site = await store.site();
    return withHome(drafts ? placePages(site, await store.draftPages()) : await store.published(), site);
  };
  const reads: Partial<Record<keyof Store, unknown>> = {
    published,
    ...(drafts
      ? {
          publishedSiteStyle: async () => (await store.siteStyle()) ?? (await store.publishedSiteStyle()),
          publishedEntries: (type: string) => store.draftEntries(type),
          publishedTemplate: (type: string) => store.template(type),
          categoryTemplates: (type: string) => store.categoryTemplates(type),
          templateWords: (id: string) => store.templateWords(id),
          publishedSections: () => store.draftSections(),
          publishedSitePage: (id: Parameters<Store['sitePage']>[0]) => store.sitePage(id),
          untranslated: () => untranslatedDrafts(store),
        }
      : {}),
  };
  return new Proxy(store, {
    get(target, key) {
      const own = reads[key as keyof Store];
      if (own) return own;
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** What each translation still shows in the main language, as it is being written; the store says the same of what is published. */
async function untranslatedDrafts(store: Store): Promise<{ slug: string; language: string; missing: number }[]> {
  const site = await store.site();
  const out = (await store.pages()).filter((p) => p.translated && p.missing > 0).map((p) => ({ slug: p.slug, language: p.language, missing: p.missing }));
  for (const type of contentTypes(site)) {
    for (const entry of await store.entries(type.id)) {
      for (const t of entry.translations ?? []) if (t.missing && site.languages.includes(t.language)) out.push({ slug: entryPath(typeIn(site, type, t.language), t.slug.slice(prefixOf(t.language).length + 1)).slice(1, -1), language: t.language, missing: t.missing });
    }
  }
  return out;
}

/** Every page and entry by its address on the site, as it is being written. */
async function placesOf(store: Store, site: Site): Promise<Map<string, Known>> {
  const out = new Map<string, Known>();
  const drafts = new Map(placePages(site, await store.draftPages()).map((p) => [p.slug, p]));
  for (const p of await store.pages()) {
    out.set(pagePath(p.slug), { path: pagePath(p.slug), title: p.title, kind: 'page', slug: p.slug, ...(p.language === site.language ? { main: true as const } : {}), ...(p.published && !p.changed ? {} : { draft: true as const }), live: p.published, blocks: drafts.get(p.slug)?.blocks ?? [] });
  }
  for (const type of contentTypes(site)) {
    const written = new Map((await store.draftEntries(type.id)).map((post) => [post.slug, post]));
    for (const entry of await store.entries(type.id)) {
      const add = (path: string, slug: string): void => {
        if (!out.has(path)) out.set(path, { path, title: entry.title, kind: type.id, slug, ...(slug === entry.slug ? { main: true as const } : {}), ...(entry.published && !entry.changed ? {} : { draft: true as const }), live: entry.published, blocks: written.get(entry.slug)?.blocks ?? [] });
      };
      add(entryPath(entry.only ? typeIn(site, type, entry.only) : type, entry.slug), entry.slug);
      for (const t of entry.translations ?? []) if (site.languages.includes(t.language)) add(entryPath(typeIn(site, type, t.language), t.slug.slice(prefixOf(t.language).length + 1)), t.slug);
    }
  }
  return out;
}

/** The first block, from the top, that `found` holds for; a block inside another is named itself. */
function blockWith(blocks: readonly Block[], found: (block: Block) => boolean): string | undefined {
  for (const block of blocks) {
    const inside = blockWith(block.children ?? [], found);
    if (inside) return inside;
    if (found(block)) return block.id;
  }
  return undefined;
}

/** Whether a block's own words hold a link that `bad` says of: a button's label, or the linked words of a text. */
function linksWith(value: unknown, bad: (words: string) => boolean): boolean {
  if (Array.isArray(value)) return value.some((v) => linksWith(v, bad));
  if (!isObject(value)) return false;
  if (typeof value.href === 'string' && value.href) {
    const said = typeof value.label === 'string' ? value.label : typeof value.text === 'string' ? value.text : null;
    if (said !== null && bad(said.trim())) return true;
  }
  return Object.values(value).some((v) => linksWith(v, bad));
}

/** The first heading in a rich text that skips a level, whatever is above the block: where to look first. */
function skipsIn(value: unknown): boolean {
  if (!Array.isArray(value)) return isObject(value) && Object.values(value).some(skipsIn);
  let last = 0;
  for (const node of value) {
    if (!isObject(node) || node.type !== 'heading' || typeof node.level !== 'number' || !richTextPlain([node] as unknown as RichText).trim()) continue;
    if (last ? node.level > last + 1 : node.level > 3) return true;
    last = node.level;
  }
  return value.some((v) => isObject(v) && skipsIn(v));
}

export interface ReadinessDeps {
  store: Store;
  /** The example sentences a page is not published with (ADR 0107 d1, ADR 0123 p2). */
  examples: () => Promise<Iterable<string>>;
  /** The security report, for the owner of a served site; null for an editor, or on one's own computer. */
  security: (() => Promise<SecurityReport>) | null;
  now?: Date;
}

export async function readiness(deps: ReadinessDeps): Promise<Readiness> {
  const { store } = deps;
  const site = await store.site();
  const [places, waiting, style, shown] = await Promise.all([placesOf(store, site), waitingOf(store, site), store.siteStyle(), store.publishedSiteStyle()]);
  const siteStyle = style ?? shown;
  const files = await publishedSite(asIfPublished(store, true));
  const check = await fullCheck(asIfPublished(store, true), files);
  const live = [...places.values()].some((p) => p.live && p.kind === 'page');
  // What visitors see now is read apart only when it is not the same: a link to a page still a draft shows there alone.
  const now = live && waiting.length && shown ? await fullCheck(asIfPublished(store, false), await publishedSite(asIfPublished(store, false))) : null;

  const found: Finding[] = [];
  const at = (path: string, block?: (known: Known) => string | undefined): FindingPlace => {
    const known = places.get(path);
    if (!known) return { path, title: '' };
    const { live: _live, blocks: _blocks, ...place } = known;
    const id = block?.(known);
    return { ...place, ...(id ? { block: id } : {}) };
  };
  const add = (finding: Omit<Finding, 'places' | 'count'>, paths: readonly string[] = [], block?: (known: Known) => string | undefined): void => {
    // Those the editor opens first: a list or "not found" repeats what a page says.
    const ordered = [...paths].sort((a, b) => Number(places.has(b)) - Number(places.has(a)));
    found.push({ ...finding, places: ordered.slice(0, PLACES).map((path) => at(path, block)), count: paths.length });
  };

  if (check.closed) add({ id: 'closed', group: 'visitors', state: 'look', closed: check.closed });
  const home = places.get('/');
  if (!home?.live) add({ id: 'home', group: 'visitors', state: 'do', ...(home ? { fix: 'publish' as const, target: { kind: 'page', slug: '' } } : {}) }, home ? ['/'] : []);
  const examples = [...(await deps.examples())];
  for (const page of await store.draftPages()) {
    const left = exampleWordsIn(page.blocks, examples);
    if (left.length) add({ id: 'examples', group: 'visitors', state: 'do', text: left[0] as string }, [pagePath(page.slug)], (known) => blockWith(known.blocks, (b) => exampleWordsIn([{ ...b, children: [] }], examples).length > 0));
  }
  // The footer, on every page, as the ready-made site wrote it: a business that is not the owner's.
  for (const [language, footer] of [[site.language, site.footer], ...Object.entries(site.translations ?? {}).map(([l, t]) => [l, t.footer] as const)] as const) {
    const left = footer.trim() && examples.find((e) => footer.includes(e));
    if (left) add({ id: 'footer', group: 'visitors', state: 'do', text: footer.trim(), ...(language !== site.language ? { language } : {}) });
  }
  // A page visitors are led to that is still a draft: answered once it is published, nowhere until then.
  for (const { href, from } of now?.broken ?? []) {
    const target = places.get(href.endsWith('/') ? href : `${href}/`);
    if (target && !target.live && answers(files, href)) add({ id: 'unpublished', group: 'links', state: 'do', text: href, to: target.title, fix: 'publish', target: { kind: target.kind as string, slug: target.slug as string } }, from);
  }
  for (const { href, from } of check.broken) add({ id: 'broken', group: 'links', state: 'do', text: href, fix: 'link' }, from);
  const redirects = await store.redirects();
  for (const r of check.redirects ?? []) add({ id: 'redirect', group: 'links', state: r.problem === 'loop' || r.problem === 'missing' ? 'do' : 'look', text: r.from, to: r.to, redirect: r.problem, fix: 'redirect', ...(r.problem === 'chain' ? { suggest: endOf(r.to, redirects) } : {}) });
  if (check.unnamed.length) {
    const words = new Map((await store.media()).map((m) => [m.name, m.alt ?? '']));
    for (const { src, on } of check.unnamed) add({ id: 'unnamed', group: 'pictures', state: 'look', text: src, fix: 'describe', suggest: words.get(mediaNameOf(src) ?? '') ?? '' }, on);
  }
  for (const a of check.access ?? []) {
    const block = (known: Known): string | undefined => {
      if (a.problem === 'contrast') return siteStyle ? blockWith(known.blocks, (b) => blockContrast(b.style, siteStyle) !== null) : undefined;
      if (a.problem === 'skipped') return blockWith(known.blocks, (b) => skipsIn(b.content));
      return blockWith(known.blocks, (b) => linksWith(b.content, (said) => (a.problem === 'empty' ? !said : isVague(said))));
    };
    add({ id: a.problem, group: 'access', state: 'look', ...(a.text ? { text: a.text } : {}), ...(a.problem === 'contrast' ? { fix: 'colours' as const } : {}) }, a.pages, block);
  }
  for (const s of check.seo ?? []) {
    const whole = s.problem === 'hidden' || s.problem === 'blocked';
    add({ id: s.problem, group: 'search', state: whole ? 'do' : 'look', ...(s.title ? { text: s.title } : {}), ...(s.problem === 'blocked' ? {} : { fix: s.problem === 'hidden' ? ('show' as const) : ('title' as const) }) }, s.problem === 'blocked' ? [] : s.pages);
  }
  for (const u of check.untranslated ?? []) add({ id: 'untranslated', group: 'languages', state: 'look', language: u.language, missing: u.missing }, [`/${u.slug}/`]);

  const security = deps.security ? (await deps.security()).checks.filter((c) => c.state !== 'good') : [];
  // What needs doing first, then in the order of the groups; of each kind, the first fifty.
  found.sort((a, b) => Number(a.state === 'look') - Number(b.state === 'look') || FINDING_GROUPS.indexOf(a.group) - FINDING_GROUPS.indexOf(b.group));
  const seen = new Map<string, number>();
  const findings = found.filter((f) => {
    const n = (seen.get(f.id) ?? 0) + 1;
    seen.set(f.id, n);
    return n <= EACH;
  });
  const count = (state: FindingState): number => found.filter((f) => f.state === state).length + security.filter((c) => c.state === state).length;
  return {
    at: (deps.now ?? new Date()).toISOString(),
    findings,
    more: found.length - findings.length,
    waiting: waiting.slice(0, WAITING),
    waitingCount: waiting.length,
    security,
    needs: count('do'),
    looks: count('look'),
    server: check.server ?? [],
  };
}

/** What is written and not published, the pages first; what is set to publish by itself is left out. */
async function waitingOf(store: Store, site: Site): Promise<Waiting[]> {
  const out: Waiting[] = [];
  const set = new Set((await store.scheduled()).map((s) => `${s.kind}/${s.slug}`));
  const add = (kind: string, one: { slug: string; title: string; published: boolean; changed: boolean }): void => {
    if ((!one.published || one.changed) && !set.has(`${kind}/${one.slug}`)) out.push({ kind, slug: one.slug, title: one.title, changed: one.published });
  };
  if (await store.siteStyleChanged()) out.push({ kind: 'style', slug: '', title: '', changed: (await store.publishedSiteStyle()) !== null });
  // A translation is published with its page.
  for (const page of await store.pages()) if (!page.translated) add('page', page);
  for (const section of await store.sections()) add('section', section);
  for (const type of contentTypes(site)) {
    if (await store.templateChanged(type.id)) out.push({ kind: 'template', slug: type.id, title: type.name, changed: true });
    for (const entry of await store.entries(type.id)) add(type.id, entry);
  }
  return out;
}

export class FixRefused extends Error {}

/**
 * One finding fixed from the list (d4). A change is made in the draft and in
 * what visitors see alike, so nothing else that waits is published with it.
 * `owner`: only the owner changes the settings and the redirects. Returns how
 * many places changed; none is an error said, never a silent success.
 */
export async function applyFix(store: Store, input: Record<string, unknown>, owner: boolean): Promise<{ places: number }> {
  const must = (ok: unknown, why: string): void => {
    if (!ok) throw new FixRefused(why);
  };
  let places = 0;
  switch (input.fix) {
    case 'link': {
      const from = str(input.from, 2000);
      const to = safeHref(input.to);
      must(from.startsWith('/') && to && to !== from, 'say where the link leads: an address on the site, or one that starts with https://');
      places = await store.changeKept((value) => relinkIn(value, from, to), { settings: owner });
      break;
    }
    case 'describe': {
      const src = str(input.src, 2000);
      const alt = str(input.alt, 300).trim();
      must(src && alt, 'say what the picture shows');
      places = await store.changeKept((value) => describeIn(value, src, alt), { settings: owner });
      // Kept in the library too when it has no words there, for the next page that shows it.
      const name = mediaNameOf(src);
      const kept = name ? (await store.media()).find((m) => m.name === name) : undefined;
      if (kept && !kept.alt) await store.setMediaTexts(kept.name, { alt });
      break;
    }
    case 'colours':
    case 'show': {
      const page = (await store.pages()).find((p) => p.slug === str(input.slug, 300));
      must(page, 'there is no page at that address');
      const siteStyle = (await store.siteStyle()) ?? (await store.publishedSiteStyle());
      const change = input.fix === 'show' ? showIn : (value: unknown) => (siteStyle ? readableIn(value, siteStyle) : { value, count: 0 });
      places = await store.changeKept(change, { page: page && page.translated ? page.of : (page?.slug ?? '') });
      break;
    }
    case 'title': {
      const [type, slug] = [str(input.kind, 80) === 'page' ? '' : str(input.kind, 80), str(input.slug, 300)];
      const title = str(input.title, 120).trim();
      must(title, 'write a title');
      const row = (await seoRows(store)).find((r) => r.type === type && r.slug === slug);
      must(row, 'there is no page at that address');
      if (row) await setSeo(store, { type, slug, seoTitle: title, description: row.description });
      places = 1;
      break;
    }
    case 'redirect': {
      must(owner, 'only the owner changes the redirects');
      const from = str(input.from, 400);
      const list = await store.redirects();
      const one = list.find((r) => r.from === from);
      must(one, 'there is no such redirect');
      const to = str(input.to, 400).trim();
      const next = to ? list.map((r) => (r.from === from ? { ...r, to } : r)) : list.filter((r) => r.from !== from);
      const kept = await store.setRedirects(next);
      // An address that cannot be led to is dropped by the cleaning: the old one is put back, and it is said.
      if (to && !kept.some((r) => r.from === from)) {
        await store.setRedirects(list);
        throw new FixRefused('a redirect leads to a path on the site, or to an address that starts with https://');
      }
      places = 1;
      break;
    }
    default:
      throw new FixRefused('no such fix');
  }
  must(places > 0, 'nothing was changed here: open the page and change it there');
  return { places };
}

/** Where a redirect that leads to another old address ends, following each in turn. */
function endOf(to: string, list: readonly Redirect[]): string {
  let at = to;
  for (let hop = 0; hop <= list.length; hop++) {
    const next = list.find((r) => r.from === at.split('#')[0]);
    if (!next?.to) return at;
    at = next.to;
  }
  return to;
}

/** A page shown to search engines again. */
function showIn(value: unknown): { value: unknown; count: number } {
  if (!isObject(value) || value.noindex !== true) return { value, count: 0 };
  const { noindex: _hidden, ...page } = value;
  return { value: page, count: 1 };
}
