/**
 * A proposal at one link (ADR 0166 d4): the whole site as it would be once
 * accepted, for the owner and for whoever is given the link, with or without
 * an account. The link is a preview link (ADR 0098 d3) that opens a proposal
 * instead of one page: signed, for 7 days, kept by no cache, listed by no
 * search engine.
 *
 * Only the page asked for is drawn, from what is published with the proposal
 * laid over it. The links between the site's pages stay inside the preview;
 * an entry or a file opens on the site itself, which a proposal does not
 * change.
 */
import { blocksForEveryone, contentTypes, entriesIn, fillDocuments, fillSections, fontFacesCss, languageOf, listed, listPath, type MenuList, pagePath, type Site, siteStyleCss, slugsIn, typeIn, withAreas } from '../core/index.ts';
import type { EntryLists } from '../blocks/editing.ts';
import { wordsFor } from '../blocks/words.ts';
import { shopGate } from '../parts/shop/gate.ts';
import { pageSetting, renderPage, STYLESHEET } from './document.ts';
import { PREVIEW_PATH } from './preview.ts';
import { proposedStore } from './proposals.ts';
import { BASE_CSS, SHIPPED_FACES } from './shipped.ts';
import type { Store } from './store.ts';

/** What a preview token opens when it opens a proposal: no content type has this name. */
export const PROPOSAL_KIND = '~proposal';

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page drawn; an address of the site to go to instead; or null when there is nothing to show. */
export type ProposalShown = { html: string; status: number } | { to: string } | null;

/** One page of the site as the proposal would leave it. `path` is what follows the token in the address. */
export async function proposalPage(store: Store, id: string, token: string, path: string): Promise<ProposalShown> {
  const proposal = await store.proposal(id);
  if (!proposal) return null;
  const slug = path.replace(/^\/+|\/+$/g, '');
  // Once accepted, the site itself is what it shows.
  if (proposal.state === 'accepted') return { to: pagePath(slug) };
  const over = proposedStore(store, id);
  const siteStyle = await over.siteStyle();
  if (!siteStyle) return null;
  const pages = await over.published();
  const live = await store.published();
  const changes = (await store.proposalChanges(id)).filter((c) => c.what.startsWith('page:'));
  const changed = new Set(changes.map((c) => c.what.slice(5)));
  const page = pages.find((p) => p.slug === slug) ?? (slug === '' ? pages[0] : undefined);
  // A translation is changed with its page; a page only in another language is its own.
  const own = page && changed.has(page.translated ? page.of : page.slug);
  if (page && !own) {
    // A page behind a password or for some visitors is asked for on the site, which knows who may read it.
    const [locked, audiences] = await Promise.all([store.lockedPages(), store.audiences()]);
    if (locked.includes(page.of) || audiences.pages[page.of]) return { to: pagePath(page.slug) };
  }

  const language = page?.language ?? languageOf(await over.site(), slug);
  const words = wordsFor(language);
  const accounts = ((await store.visitorSettings()) as { on?: unknown } | null)?.on === true;
  const shop = await shopGate(store).shown();
  const site: Site = {
    ...(await over.site()),
    faces: await store.siteFaces(),
    formDefs: await store.formsByName(),
    extensionBlocks: await store.extensionBlocks(),
    accounts,
    ...(shop ? { shop } : {}),
    served: true,
    pictures: { sizes: await store.mediaSizes(), widths: siteStyle.tokens.width },
  };
  // What a page that lists entries lists: what is published, in its language, as the site shows it (ADR 0054).
  const locks = new Set(await store.lockedEntries());
  const published = Object.fromEntries(
    await Promise.all(contentTypes(site).map(async (type) => [type.id, (await store.publishedEntries(type.id)).map((post) => (locks.has(`${type.id}/${post.slug}`) ? { ...post, locked: true as const } : post))] as const)),
  );
  const slugs = Object.fromEntries(site.languages.map((one) => [one, slugsIn(one, published)]));
  const typesIn = (one: string) =>
    contentTypes(site)
      .map((type) => ({ type: typeIn(site, type, one), entries: listed(typeIn(site, type, one), entriesIn(site, type, published[type.id] ?? [], one, slugs[one] ?? {})) }))
      .filter((t) => t.entries.length > 0);
  const lists: EntryLists = Object.fromEntries(typesIn(language).map((t) => [t.type.id, t]));
  const menuLists = (one: string): MenuList[] => typesIn(one).map(({ type }) => ({ id: type.id, title: type.name, href: listPath(type) }));
  const sections = await store.publishedSections();
  const setting = pageSetting(site, page?.slug ?? slug, pages, menuLists(site.language), menuLists);
  const shown = page
    ? { ...page, blocks: fillDocuments(fillSections(own ? page.blocks : blocksForEveryone(page.blocks), sections, language), { documents: await store.libraryDocuments(), categories: await store.documentCategories() }) }
    : { slug: slug || '_', title: words.notFound, description: '', inMenu: false, blocks: [] };
  const html = renderPage(withAreas(setting.site, sections, language), siteStyle, shown, setting.menu, lists, setting.alternates);

  // Every page's address, those taken away too, so a link to one says what became of it.
  const known = new Set([...pages, ...live].map((p) => pagePath(p.slug)));
  const base = `${PREVIEW_PATH}${token}`;
  const inside = (href: string): string => `${base}${href}`;
  const linked = html.replace(/(<a\b[^>]*?\shref=")(\/[^"#?]*)/g, (whole, before: string, href: string) => (known.has(href) ? `${before}${inside(href)}` : whole));

  const places = new Map(pages.map((p) => [p.slug, p.title]));
  const was = new Map(live.map((p) => [p.slug, p.title]));
  const said = changes.map(({ what, doc }) => {
    const at = what.slice(5);
    const title = escape(places.get(at) ?? was.get(at) ?? at);
    if (doc === 'null') return `<s>${title}</s>`;
    return `<a href="${escape(inside(pagePath(at)))}">${title}</a>${was.has(at) ? '' : ` (${escape(words.proposalNew)})`}`;
  });
  const band = `<div class="proposal-note" role="status"><b>${escape(proposal.title)}</b> · ${escape(words.proposalNote)}${said.length ? ` <span>${escape(words.proposalPages)} ${said.join(', ')}</span>` : ''}</div>`;
  const css = `${fontFacesCss([...SHIPPED_FACES, ...(site.faces ?? [])])}${BASE_CSS}${siteStyleCss(siteStyle)}`;
  const whole = linked
    // The site's own stylesheet holds the style visitors see: this page carries the proposal's.
    .replace(`<link rel="stylesheet" href="${STYLESHEET}">`, () => `<style>${css}</style>`)
    .replace(/<link rel="canonical"[^>]*>\n?/, '')
    .replace('</head>', () => `<meta name="robots" content="noindex, nofollow">\n<style>.proposal-note{margin:0;padding:.5rem 1rem;text-align:center;font:14px/1.5 system-ui,sans-serif;background:#fff4c2;color:#3d3200}.proposal-note a{color:inherit;text-decoration:underline}.proposal-note span{display:block}</style>\n</head>`)
    .replace(/<body([^>]*)>/, (_whole, attrs: string) => `<body${attrs}>${band}`);
  return { html: whole, status: page ? 200 : 404 };
}
