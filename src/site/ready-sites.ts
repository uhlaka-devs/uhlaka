/**
 * Ready-made sites (ADR 0123): those the program carries (`sites/`) and those
 * an installed extension brings, listed and applied. Applying one copies it:
 * its pages come as drafts, nothing follows it afterwards.
 *
 * - `new`: a site with nothing of its own yet (the sample pages untouched, or
 *   an empty home page) takes the ready-made site whole: its settings beside
 *   the site's own name and language, its style published, its pages.
 * - `style`: only its style, as a draft of the site's style (q3).
 * - `pages`: its style as a draft and its pages added beside the site's own;
 *   a page whose address is taken comes under another, the menu is left as
 *   it is. A backup is made first (q3).
 */
import { cleanReadyHead, isObject, moveLinks, PATTERN_WORDS, type ReadySiteHead, readyWordsFor, readyWordsIn, roomFor, samplePages, tellReady, withoutIds } from '../core/index.ts';
import { readContentFile, runContentImport } from '../import/uhlaka.ts';
import type { ImportReport } from '../import/run.ts';
import { sampleWords } from './start.ts';
import { SHIPPED_SITES } from './shipped.ts';
import type { Store } from './store.ts';
import type { ContentFile } from './transfer.ts';

export interface ReadySite {
  head: ReadySiteHead;
  file: ContentFile;
  /** The extension that brought it, or '' for the program's own. */
  extension: string;
}

/** A content file with a `ready` part, read and checked; null when it is not one. */
export function readReadySite(text: string, extension = ''): ReadySite | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const head = isObject(raw) ? cleanReadyHead(raw.ready) : null;
  if (!head) return null;
  try {
    return { head, file: readContentFile(text), extension };
  } catch {
    return null;
  }
}

let shipped: ReadySite[] | null = null;
/** The program's own, in the order they are offered. */
export function shippedReadySites(): ReadySite[] {
  shipped ??= Object.values(SHIPPED_SITES).flatMap((raw) => {
    const site = readReadySite(JSON.stringify(raw));
    return site ? [site] : [];
  });
  return shipped;
}

/** Shorter than this, a word of a ready-made site ("Menu", "Book a table") is as likely the owner's own: only sentences stop publishing. */
export const EXAMPLE_LENGTH = 40;
const examplesOf = new WeakMap<ReadySite, string[]>();
/**
 * The example sentences of ready-made sites' pages, in English and in every
 * language each carries, for the check before publishing (ADR 0123 p2): a
 * page that still holds one is not published, as with the ready-made parts'
 * words (ADR 0107 d1). Names, addresses and short labels are left out, but
 * for the footer's line, which "Ready to publish" (ADR 0162) also reads.
 */
export function readyExamples(sites: readonly ReadySite[]): string[] {
  return sites.flatMap((site) => {
    let found = examplesOf.get(site);
    if (!found) {
      // The footer names a business that is not the owner's ("Clay & Ash · 8 Garden Lane"), however short it is.
      const footer = typeof site.file.settings?.footer === 'string' && site.file.settings.footer.trim() ? [site.file.settings.footer.trim()] : [];
      const english = [...readyWordsIn(site.file.pages ?? []).filter((w) => w.trim().length >= EXAMPLE_LENGTH), ...footer];
      found = [...english, ...Object.values(site.head.words).flatMap((told) => english.map((w) => told[w] ?? '').filter((w) => w.trim().length >= EXAMPLE_LENGTH))];
      examplesOf.set(site, found);
    }
    return found;
  });
}

/** Every ready-made site this site may use: the program's, then those of its extensions that are on. */
export async function readySites(store: Store): Promise<ReadySite[]> {
  const brought: ReadySite[] = [];
  for (const extension of await store.extensions()) {
    if (!extension.enabled) continue;
    // Checked again as a content file: a site that is not one is left out, never applied half.
    for (const raw of extension.manifest.sites ?? []) {
      const site = readReadySite(JSON.stringify(raw), extension.manifest.name);
      if (site && !brought.some((s) => s.head.id === site.head.id)) brought.push(site);
    }
  }
  return [...shippedReadySites(), ...brought.filter((b) => !shippedReadySites().some((s) => s.head.id === b.head.id))];
}

/** A ready-made site as a card shows it: its name and sentence in a language, and what it needs, and whether that is on here. */
export async function readyCards(store: Store, language: string) {
  const on = new Map((await store.extensions()).map((e) => [e.manifest.name, { on: e.enabled, name: e.manifest.displayName }]));
  return (await readySites(store)).map(({ head, extension: from }) => {
    const extension = from ? (on.get(from)?.name ?? from) : '';
    const words = readyWordsFor(head, language);
    return {
      id: head.id,
      name: words[head.name] ?? head.name,
      line: words[head.line] ?? head.line,
      extension,
      needs: head.needs.map((need) => ({ name: need, on: on.get(need)?.on === true, installed: on.has(need), displayName: on.get(need)?.name ?? need.charAt(0).toUpperCase() + need.slice(1) })),
    };
  });
}

/** The picture of a ready-made site's card: its bytes and type, or null. */
export async function readyPicture(store: Store, id: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const site = (await readySites(store)).find((s) => s.head.id === id);
  const media = site?.file.media.find((m) => m.name === site.head.picture);
  if (!media) return null;
  const ext = media.name.split('.').pop() ?? '';
  return { bytes: new Uint8Array(Buffer.from(media.data, 'base64')), type: ext === 'webp' ? 'image/webp' : ext === 'png' ? 'image/png' : 'image/jpeg' };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether the site has nothing of its own yet: no page published, and every
 * page a sample page as it was made (in English or the site's language), or
 * the empty home page (ADR 0107, 2026-12-04). Such a site may take a
 * ready-made site whole.
 */
export async function hasNothingOwn(store: Store): Promise<boolean> {
  const site = await store.site();
  const listed = await store.pages();
  if (listed.some((p) => p.published || p.translated)) return false;
  const samples = [...samplePages(), ...samplePages(sampleWords(site.language))];
  for (const { slug } of listed) {
    const page = await store.draft(slug);
    if (!page) continue;
    if (slug === '' && !page.blocks.length) continue;
    if (!samples.some((s) => s.slug === slug && s.title === page.title && same(withoutIds(s.blocks), withoutIds(page.blocks)))) return false;
  }
  return true;
}

export type ApplyHow = 'new' | 'style' | 'pages';

export interface ApplyOptions {
  /** Its words in this language, when it has them; else English. Default: the site's language. */
  language?: string;
  /** Leave out what needs an extension that is not on here (q6), rather than refuse. */
  without?: boolean;
  /** A backup made before anything changes; its name, or null when there is no backup here. */
  backup?: () => Promise<string | null>;
}

export class NeedsExtension extends Error {
  constructor(readonly needs: string[]) {
    super(`this ready-made site uses ${needs.join(', ')}, which ${needs.length === 1 ? 'is' : 'are'} not on here`);
  }
}

/** What a ready-made site says when it is copied: the import's report, and what was left out for want of an extension. */
export interface ApplyReport extends ImportReport {
  backup: string | null;
  left: string[];
}

/** The file without what needs an extension that is not on: that extension's types and blocks. */
function withoutExtensions(file: ContentFile, missing: readonly string[]): ContentFile {
  if (!missing.length) return file;
  const needs = (name: unknown): boolean => typeof name === 'string' && missing.some((m) => name.startsWith(`${m}/`));
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.filter((b) => !(isObject(b) && b.type === 'extension' && isObject(b.content) && needs(b.content.block))).map(strip);
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, strip(v)]));
    return value;
  };
  return { ...(strip(file) as ContentFile), types: file.types.filter((t) => !needs(t.type.trait)).map((t) => strip(t) as ContentFile['types'][number]) };
}

/** Its pages as drafts only: example words are never published by coming in (p2). */
const asDrafts = (file: ContentFile): ContentFile => ({
  ...file,
  pages: (file.pages ?? []).map((p) => ({ ...p, published: null })),
  types: file.types.map((t) => ({ ...t, entries: t.entries.map((e) => ({ ...e, published: null })) })),
});

/** Copies a ready-made site into the site, as `how` says. */
export async function applyReadySite(store: Store, id: string, how: ApplyHow, options: ApplyOptions = {}): Promise<ApplyReport> {
  const site = (await readySites(store)).find((s) => s.head.id === id);
  if (!site) throw new Error('there is no ready-made site of that name');
  const here = await store.site();
  const on = new Set((await store.extensions()).filter((e) => e.enabled).map((e) => e.manifest.name));
  const missing = site.head.needs.filter((n) => !on.has(n));
  if (missing.length && !options.without && how !== 'style') throw new NeedsExtension(missing);
  const words = readyWordsFor(site.head, options.language ?? here.language);
  return copySite(store, withoutExtensions(tellReady(site.file, words), missing), how, { ...(options.backup ? { backup: options.backup } : {}), left: [...missing] });
}

/**
 * Copies a whole site's content file into the site, as `how` says: a
 * ready-made one's, or one drafted from a description (ADR 0157 d3).
 */
export async function copySite(store: Store, given: ContentFile, how: ApplyHow, options: Pick<ApplyOptions, 'backup'> & { left?: string[] } = {}): Promise<ApplyReport> {
  const here = await store.site();
  if (how === 'new' && !(await hasNothingOwn(store))) throw new Error('this site already has pages of its own: add the ready-made site\'s pages beside them, or use only its style');
  let file = asDrafts(given);
  const left = options.left ?? [];
  const backup = how === 'new' ? null : ((await options.backup?.()) ?? null);
  const style = file.style?.published ?? file.style?.draft ?? null;

  if (how === 'style') {
    if (style) await store.setSiteStyle(style);
    return { pages: 0, posts: 0, entries: 0, updated: 0, drafts: 0, images: 0, redirects: 0, menu: false, notes: [], backup, left: [] };
  }

  if (how === 'new') {
    // The sample pages go; the home page, which a site always has, takes the ready-made site's.
    for (const page of await store.pages()) if (page.slug !== '') await store.deletePage(page.slug);
    const home = (file.pages ?? []).find((p) => p.slug === '');
    if (home) await store.savePage({ ...(home.draft as object), slug: '' });
    else await store.savePage({ slug: '', title: PATTERN_WORDS.homePage, inMenu: true, blocks: [] });
    file = {
      ...file,
      pages: (file.pages ?? []).filter((p) => p.slug !== ''),
      // The site keeps its own name, languages and address; the rest is the ready-made site's.
      ...(file.settings ? { settings: { ...file.settings, name: here.name, language: here.language, languages: here.languages, url: here.url, ...(here.adminLanguage ? { adminLanguage: here.adminLanguage } : {}) } } : {}),
      style: style ? { draft: null, published: style } : file.style,
    };
    const report = await runContentImport(store, file, { fresh: true });
    return { ...report, pages: report.pages + (home ? 1 : 0), drafts: report.drafts + (home ? 1 : 0), notes: report.notes.filter((n) => !n.startsWith('The site already had its settings')), backup, left };
  }

  // Beside the site's own pages: an address taken gives the page another, and links follow it.
  const taken = new Set((await store.pages()).map((p) => p.slug));
  const moves = roomFor((file.pages ?? []).map((p) => p.slug), taken);
  file = moveLinks({ ...file, pages: (file.pages ?? []).map((p) => ({ ...p, slug: moves.get(p.slug) ?? p.slug })) }, moves);
  if (style) await store.setSiteStyle(style);
  const report = await runContentImport(store, { ...file, settings: undefined }, { fresh: false });
  const notes = [...report.notes];
  if (moves.size) notes.push(`${moves.size === 1 ? 'One page came' : `${moves.size} pages came`} under another address, because this site already has a page at ${[...moves.keys()].map((s) => `"/${s}"`).join(', ')}: ${[...moves.values()].map((s) => `"/${s}/"`).join(', ')}.`);
  notes.push('The menu was left as it was: add the new pages to it in Design → Menu when they are ready.');
  if (style) notes.push('Its style is a draft of the site\'s style: publish it in Design → Style when you like it.');
  return { ...report, notes, backup, left };
}
