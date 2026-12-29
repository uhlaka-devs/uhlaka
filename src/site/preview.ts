/**
 * A link to preview a draft (ADR 0098 d3): for someone without an account, a
 * page or an entry as it is being written, in the site's own frame. The link
 * carries what it opens and until when, signed with a key the site keeps;
 * nothing is stored for it. It opens for 7 days; a new key ("Stop every
 * preview link") closes all of them at once. The page asks search engines not
 * to list it, and no cache keeps it.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { contentTypes, fillDocuments, fillSections, languageOf, prefixOf, siteIn, siteStyleCss, typeIn, type Page, type Post, type Site, type SiteStyle } from '../core/index.ts';
import type { EntryLists } from '../blocks/editing.ts';
import { wordsFor } from '../blocks/words.ts';
import './languages.ts';
import { renderParts, renderPostParts } from './document.ts';
import type { Store } from './store.ts';

/** How long a link opens for. */
export const PREVIEW_DAYS = 7;
export const PREVIEW_PATH = '/_/preview/';

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mac = (secret: string, payload: string): string => createHmac('sha256', secret).update(`uhlaka.preview/1\n${payload}`).digest('base64url');

/** What a link opens: a page (`page`) or an entry of a type, at its address, until when. */
export interface Previewed {
  kind: string;
  slug: string;
  until: Date;
}

/** The link's last part: what it opens and until when, then its signature. */
export function previewToken(secret: string, kind: string, slug: string, now = new Date()): { token: string; until: Date } {
  const until = new Date(now.getTime() + PREVIEW_DAYS * 86_400_000);
  const payload = Buffer.from(JSON.stringify([kind, slug, until.getTime()])).toString('base64url');
  return { token: `${payload}.${mac(secret, payload)}`, until };
}

/** What a link opens, or null when its signature does not hold or its time has passed. */
export function readPreviewToken(secret: string, token: string, now = new Date()): Previewed | null {
  const [payload = '', signature = '', more] = token.split('.');
  if (!payload || !signature || more !== undefined) return null;
  const expected = Buffer.from(mac(secret, payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const [kind, slug, until] = JSON.parse(Buffer.from(payload, 'base64url').toString()) as unknown[];
    if (typeof kind !== 'string' || typeof slug !== 'string' || typeof until !== 'number' || until <= now.getTime()) return null;
    return { kind, slug, until: new Date(until) };
  } catch {
    return null;
  }
}

/**
 * The draft a link opens, drawn as visitors would see it once published:
 * its blocks in `frame`, the site's page for a missing address in the draft's
 * language, under the published style. Null when it is no longer there.
 * Under the published style; on a site with nothing published, alone.
 */
export async function previewPage(store: Store, opened: Previewed, frameFor: (language: string) => string | null, siteStyle: SiteStyle): Promise<string | null> {
  const site: Site = { ...(await store.site()), formDefs: await store.formsByName(), extensionBlocks: await store.extensionBlocks() };
  // Blocks that list entries show what is published, as they will.
  const lists: EntryLists = {};
  for (const type of contentTypes(site)) lists[type.id] = { type, entries: await store.publishedEntries(type.id) };
  const sections = await store.draftSections();
  // A category's documents, as they will be listed (ADR 0169 d9).
  const library = { documents: await store.libraryDocuments(), categories: await store.documentCategories() };
  let drawn: { body: string; css: string; title: string; language: string } | null = null;
  if (opened.kind === 'page') {
    const found = await store.locate(opened.slug);
    if (!found) return null;
    const language = found.language;
    const page: Page = found;
    const blocks = fillDocuments(fillSections(page.blocks, sections, language), library);
    drawn = { ...renderParts(siteIn(site, language), siteStyle, { ...page, blocks }, [], false, lists), title: page.title, language };
  } else {
    const type = contentTypes(site).find((t) => t.id === opened.kind);
    if (!type) return null;
    const found = (await store.entryDraft(type.id, opened.slug)) ? { post: (await store.entryDraft(type.id, opened.slug)) as Post, language: site.language } : await store.locateEntry(type.id, opened.slug);
    if (!found) return null;
    const language = languageOf(site, opened.slug) === site.language ? found.language : languageOf(site, opened.slug);
    const local = language === site.language ? type : typeIn(site, type, language);
    // Drawn in its category's page when it has one (ADR 0152 d4).
    const template = await store.entryTemplate(type.id, ((await store.entryDraft(type.id, 'of' in found ? found.of : found.post.slug)) ?? found.post).categories, false, language === site.language ? '' : language);
    const post = { ...found.post, blocks: fillDocuments(fillSections(found.post.blocks, sections, language), library) };
    drawn = { ...renderPostParts(siteIn(site, language), siteStyle, post, [], false, local, lists, template && fillDocuments(fillSections(template, sections, language), library)), title: post.title, language };
  }
  // A site with nothing published yet has no frame: the page is drawn alone, in the style.
  const frame =
    frameFor(drawn.language === site.language ? '' : prefixOf(drawn.language)) ??
    frameFor('') ??
    `<!doctype html>\n<html lang="${escape(drawn.language)}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title></title>\n<style>${siteStyleCss(siteStyle)}</style>\n</head>\n<body>\n<main></main>\n</body>\n</html>\n`;
  const main = /<main[^>]*>([\s\S]*)<\/main>/.exec(drawn.body)?.[1] ?? '';
  const note = `<p class="preview-note" role="status">${escape(wordsFor(drawn.language).previewNote)}</p>`;
  return frame
    .replace(/<title>[^<]*?(( · [^<]*)?)<\/title>/, (_whole, rest: string) => `<title>${escape(drawn.title)}${rest}</title>`)
    .replace(/<meta property="og:title" content="[^"]*">/, () => `<meta property="og:title" content="${escape(drawn.title)}">`)
    .replace('</head>', () => `<meta name="robots" content="noindex, nofollow">\n<style>.preview-note{margin:0;padding:.5rem 1rem;text-align:center;font:14px/1.4 system-ui,sans-serif;background:#fff4c2;color:#3d3200}${drawn.css}</style>\n</head>`)
    .replace(/<body([^>]*)>/, (_whole, attrs: string) => `<body${attrs}>${note}`)
    .replace(/<main([^>]*)>[\s\S]*?<\/main>/, (_whole, attrs: string) => `<main${attrs}>${main}</main>`);
}
