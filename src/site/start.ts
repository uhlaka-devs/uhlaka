/**
 * How a new site starts (ADR 0107, added with David on 2026-12-04): with the
 * sample pages, made from the ready-made pages (d1), or empty, as SvelteKit's
 * `sv create` offers a demo or a minimal project. Either way the pages are
 * drafts: their example words are not published, as the check before
 * publishing asks of every page. `demo` is the furniture workshop the
 * program's own tests are written against.
 */
import { PATTERN_WORDS, samplePages, withoutIds } from '../core/index.ts';
import { DEMO_PAGES, DEMO_SITE } from './demo.ts';
import { packFor } from './languages.ts';
import { DEFAULT_STYLE, SHIPPED_SITES } from './shipped.ts';
import type { Store } from './store.ts';

export const STARTS = ['sample', 'empty'] as const;
/** `sample`, `empty`, `demo`, or the name of one of the program's ready-made sites (ADR 0123), such as `restaurant`. */
export type Start = (typeof STARTS)[number] | 'demo' | `ready:${string}`;

/** The start a command was given, or the default: the sample pages. */
export function startOf(given: string): Start {
  if (!given) return 'sample';
  if (given === 'sample' || given === 'empty' || given === 'demo') return given;
  if (Object.keys(SHIPPED_SITES).includes(`${given}.uhlaka.json`)) return `ready:${given}`;
  throw new Error(`--start is sample, empty or a ready-made site: ${Object.keys(SHIPPED_SITES).map((f) => f.replace('.uhlaka.json', '')).join(', ')}`);
}

/** The example words of the ready-made parts in a language's pack; English for what it leaves out. */
export function sampleWords(language: string): Record<string, string> {
  const messages = packFor(language)?.messages ?? {};
  const prefix = 'admin.patterns.words.';
  return Object.fromEntries(Object.keys(PATTERN_WORDS).flatMap((key) => (typeof messages[prefix + key] === 'string' && messages[prefix + key] ? [[key, messages[prefix + key] as string]] : [])));
}

/** The empty start: one page, the home page, with nothing on it. */
const emptyHome = (words: Record<string, string> = {}) => ({ slug: '', title: words.homePage || PATTERN_WORDS.homePage, inMenu: true, blocks: [] });

/**
 * Writes a new site's pages as the start says, in the site's language. The
 * site's settings are the store's defaults: the first page names it.
 */
export async function writeStart(store: Store, start: Start): Promise<number> {
  if (start === 'demo') {
    await store.setSite(DEMO_SITE);
    for (const page of DEMO_PAGES) await store.publish((await store.savePage(page)).slug);
    return DEMO_PAGES.length;
  }
  const site = await store.site();
  await store.setSite(site);
  const words = sampleWords(site.language);
  const pages = start === 'empty' ? [emptyHome(words)] : samplePages(words);
  for (const page of pages) await store.savePage(page);
  if (start.startsWith('ready:')) {
    await startAs(store, start.slice('ready:'.length));
    return (await store.pages()).length;
  }
  return pages.length;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * When the first page sets the site's language (ADR 0048 d4), the sample
 * pages written before, in English, are written again in it. Only a page
 * still exactly as it was made, and never published, is: anything someone
 * changed stays as they left it.
 */
export async function retellStart(store: Store, language: string): Promise<void> {
  if (!language || language === 'en') return;
  const words = sampleWords(language);
  if (!Object.keys(words).length) return;
  const english = samplePages();
  const told = samplePages(words);
  const listed = new Map((await store.pages()).map((p) => [p.slug, p]));
  for (const [index, sample] of english.entries()) {
    const page = await store.draft(sample.slug);
    if (!page || listed.get(sample.slug)?.published) continue;
    const empty = sample.slug === '' && page.title === PATTERN_WORDS.homePage && !page.blocks.length;
    if (empty) await store.savePage({ ...page, title: emptyHome(words).title });
    else if (page.title === sample.title && same(withoutIds(page.blocks), withoutIds(sample.blocks))) await store.savePage({ ...page, title: told[index]!.title, blocks: told[index]!.blocks });
  }
}

/**
 * Fills a new site as its start says (ADR 0107, 2026-12-04): the sample pages
 * or an empty home page, as drafts, and no content type (ADR 0093). Null when
 * it already holds one: then nothing is written; else the number of pages.
 * Its kind (ADR 0087 d5): static when made on one's own computer, dynamic when served; a script may say which.
 */
export async function fill(store: Store, mode: 'served' | 'files' = 'served', start: Start = 'sample'): Promise<number | null> {
  if (!(await store.isEmpty())) return null;
  // Upload's defaults, written here: the upload module (and what it loads) stays out of a process that never uploads.
  await store.setUploadSettings({ reach: mode, host: null, auto: true, storage: null });
  await store.setSiteStyle(DEFAULT_STYLE);
  await store.publishSiteStyle();
  return writeStart(store, start);
}

/**
 * What the first page chose the site is for (ADR 0123 q2), on a site that
 * has nothing of its own yet: `sample` (as it is), `empty` (an empty home
 * page), `describe` (the same, until the draft written from the owner's
 * description takes its place, ADR 0157 d1), or a ready-made site, taken whole without what needs an extension
 * that is not on (the admin offers it afterwards).
 */
export async function startAs(store: Store, choice: string): Promise<void> {
  if (!choice || choice === 'sample') return;
  const { applyReadySite, hasNothingOwn } = await import('./ready-sites.ts');
  if (!(await hasNothingOwn(store))) return;
  if (choice === 'empty' || choice === 'describe') {
    for (const page of await store.pages()) if (page.slug !== '') await store.deletePage(page.slug);
    const home = await store.draft('');
    await store.savePage({ ...(home ?? {}), ...emptyHome(sampleWords((await store.site()).language)) });
    return;
  }
  await applyReadySite(store, choice, 'new', { without: true });
}
