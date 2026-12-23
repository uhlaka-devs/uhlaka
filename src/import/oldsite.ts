/**
 * An old site read by its address, as a plan (ADR 0161): the same plan a
 * WordPress export gives (ADR 0009), so `run.ts` carries it out the same way.
 *
 * Making the plan touches nothing: no database, no network.
 */
import {
  type Block,
  blogPath,
  embedOf,
  isDate,
  MAX_SEO_TITLE,
  type LinkValue,
  type MenuNode,
  type MenuTarget,
  newId,
  pagePath,
  POSTS_TYPE,
  postPath,
  RESERVED_SLUGS,
  BLOG_SLUG,
  type RichNode,
  slugify,
} from '../core/index.ts';
import { type ContentContext, LOST, treeToBlocks } from './content.ts';
import { type OldSite, pathKey } from './crawl.ts';
import { type HtmlElement, type HtmlNode, isElement, parseHtml, plainText } from './html.ts';
import { findAll, type OldLink, type OldPage, type Platform } from './oldpage.ts';
import type { ImportPlan, PlannedPage, PlannedPost, PlannedTranslation } from './wxr.ts';

const NAMES: Record<Platform, string> = { wix: 'Wix', squarespace: 'Squarespace', shopify: 'Shopify', '': '' };
/** Addresses the service lends: they stay with it, so nothing at them can lead here. */
const LENT = /(?:^|\.)(wixsite\.com|editorx\.io|wixstudio\.(?:io|com)|squarespace\.com|myshopify\.com)$/i;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const list = (titles: Iterable<string>): string => {
  const all = [...new Set(titles)];
  const shown = all.slice(0, 5).map((t) => `"${t}"`).join(', ');
  return all.length > 5 ? `${shown} and ${all.length - 5} more` : shown;
};
const base = (language: string): string => language.split('-')[0] ?? '';
const parse = (href: string, from: string): URL | null => {
  try {
    return new URL(href, from);
  } catch {
    return null;
  }
};
const readable = (path: string): string => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** The picture at an address, in the size worth keeping: these services give a page a small or cropped copy. */
export function fullPicture(url: URL): string {
  const to = new URL(url.href);
  if (to.hostname === 'static.wixstatic.com') {
    const file = /^\/media\/([^/]+)/.exec(to.pathname)?.[1];
    if (!file) return to.href;
    const ext = /\.(jpe?g|png|webp)$/i.exec(file)?.[1]?.toLowerCase();
    to.pathname = ext ? `/media/${file}/v1/fit/w_2560,h_2560/file.${ext}` : `/media/${file}`;
    to.search = '';
  } else if (/(?:^|\.)squarespace(?:-cdn)?\.com$/.test(to.hostname)) to.searchParams.set('format', '2500w');
  else if (to.hostname === 'cdn.shopify.com' || to.pathname.startsWith('/cdn/shop/')) {
    for (const name of ['height', 'crop']) to.searchParams.delete(name);
    to.searchParams.set('width', '2048');
    to.pathname = to.pathname.replace(/_(?:\d+x\d*|x\d+|pico|icon|thumb|small|compact|medium|large|grande)(?:_crop_\w+)?(?:@\dx)?(\.[a-z]+)$/i, '$1');
  }
  return to.href;
}

const TEXT_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'figure', 'blockquote', 'pre']);
const INLINE_TAGS = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'del', 'em', 'font', 'i', 'img', 'ins', 'kbd', 'label', 'mark', 'q', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'u', 'var']);
const isImage = (el: HtmlElement): boolean => el.tag === 'img';
const isBlock = (el: HtmlElement): boolean => !INLINE_TAGS.has(el.tag);
const holdsBlock = (el: HtmlElement): boolean => findAll(el.children, isBlock).length > 0;
const isButton = (el: HtmlElement): boolean => el.tag === 'a' && !!el.attrs.href && (/btn|button/i.test(el.attrs.class ?? '') || el.attrs.role === 'button') && !holdsImage(el);
/** A list used to lay out cards: its items hold headings, pictures or buttons, not words. */
const isLayout = (el: HtmlElement): boolean => (el.tag === 'ul' || el.tag === 'ol') && findAll(el.children, (e) => isImage(e) || /^h[1-6]$/.test(e.tag) || isButton(e)).length > 0;
const holdsImage = (el: HtmlElement): boolean => findAll(el.children, isImage).length > 0;

/** The picture an element shows, whichever way the old service loads it late, with words for it that are not a file's name. */
function picture(el: HtmlElement): HtmlElement {
  const { src, srcset, alt } = el.attrs;
  const late = el.attrs['data-src'] || el.attrs['data-image'] || el.attrs['data-lazy-src'];
  const widest = (srcset || el.attrs['data-srcset'] || '')
    .split(/,\s+/)
    .map((one) => one.trim().split(/\s+/))
    .sort((a, b) => Number.parseFloat(b[1] ?? '0') - Number.parseFloat(a[1] ?? '0'))[0]?.[0];
  const said = (alt ?? '').trim();
  return { ...el, attrs: { src: (src || late || widest || '').replace(/\{width\}/g, '2048'), alt: /^[\w\s().-]+\.(jpe?g|png|gif|webp|avif|heic)$/i.test(said) ? '' : said } };
}
/** A dot a service counts its visitors with. */
const isPixel = (el: HtmlElement): boolean => isImage(el) && (Number(el.attrs.width || 99) <= 2 || Number(el.attrs.height || 99) <= 2);

/** Pictures ready to be read, and a link around whole blocks (a card) put on its heading, or its words. */
function prepare(nodes: HtmlNode[]): HtmlNode[] {
  return nodes.flatMap((node): HtmlNode[] => {
    if (!isElement(node)) return [node];
    if (isPixel(node)) return [];
    if (isImage(node)) return [picture(node)];
    const el = { ...node, children: prepare(node.children) };
    if (el.tag === 'a' && holdsBlock(el)) {
      const titled = findAll(el.children, (e) => /^h[1-6]$/.test(e.tag))[0] ?? findAll(el.children, (e) => e.tag === 'p' && plainText(e.children) !== '')[0];
      if (!titled) return plainText(el.children) ? [{ ...el, children: [plainText(el.children)] }, ...findAll(el.children, isImage)] : [{ tag: 'div', attrs: {}, children: el.children }];
      titled.children = [{ tag: 'a', attrs: el.attrs, children: titled.children }];
      return [{ tag: 'div', attrs: {}, children: el.children }];
    }
    return [el];
  });
}

/** A form visitors write to the owner with, rather than one that searches or asks only for an address. */
function isContactForm(el: HtmlElement): boolean {
  const fields = findAll(el.children, (e) => (e.tag === 'input' && !/^(hidden|submit|button|checkbox|radio|search|image)$/i.test(e.attrs.type ?? 'text')) || e.tag === 'textarea');
  return fields.some((f) => f.tag === 'textarea') || fields.length > 2;
}

/** What a page holds, in order, as blocks. */
function blocksOf(main: HtmlNode[], ctx: ContentContext): Block[] {
  const out: Block[] = [];
  let run: HtmlNode[] = [];
  let formed = false;
  const flush = (): void => {
    if (run.length) out.push(...treeToBlocks(run, ctx));
    run = [];
  };
  const push = (type: Block['type'], content: Record<string, unknown>): void => {
    flush();
    out.push({ id: newId(), type, content });
  };
  /** Joins the block before when it is of the same kind: buttons in a row, questions in a list. */
  const item = (type: 'buttons' | 'faq', max: number, one: Record<string, unknown>): void => {
    flush();
    const last = out[out.length - 1];
    if (last?.type === type && (last.content.items as unknown[]).length < max) (last.content.items as unknown[]).push(one);
    else push(type, type === 'faq' ? { title: '', intro: '', items: [one] } : { items: [one] });
  };
  const button = (el: HtmlElement): void => {
    const label = plainText(el.children).slice(0, 80);
    if (label) item('buttons', 6, { action: { label, href: ctx.link((el.attrs.href as string).trim()) } satisfies LinkValue });
  };
  const player = (src: string): boolean => {
    const url = src.startsWith('//') ? `https:${src}` : src;
    if (!embedOf(url)) return false;
    push('embed', { url, title: '', caption: '' });
    return true;
  };
  const walk = (nodes: HtmlNode[]): void => {
    let line: HtmlNode[] = [];
    // Words side by side are one paragraph; those of the next element are another.
    const endLine = (): void => {
      if (line.some((n) => isElement(n) || n.trim())) run.push({ tag: 'div', attrs: {}, children: line });
      line = [];
    };
    for (const node of nodes) {
      if (!isElement(node)) {
        line.push(node);
        continue;
      }
      if (isButton(node) && !holdsBlock(node)) {
        endLine();
        button(node);
        continue;
      }
      if (INLINE_TAGS.has(node.tag) && !holdsBlock(node)) {
        line.push(node);
        continue;
      }
      endLine();
      const late = /<iframe[^>]+src=["']([^"']+)/i.exec(node.attrs['data-html'] ?? '')?.[1];
      if (late && player(late)) continue;
      if (node.tag === 'iframe') {
        const src = node.attrs.src || node.attrs['data-src'] || '';
        if (!player(src)) run.push({ ...node, attrs: { ...node.attrs, src } });
      } else if (node.tag === 'form') {
        if (!isContactForm(node)) ctx.lost(LOST.form);
        else if (!formed) {
          formed = true;
          ctx.lost(CONTACT);
          push('form', { form: 'contact', title: '', intro: '' });
        }
      } else if (node.tag === 'details') {
        const summary = node.children.find((c): c is HtmlElement => isElement(c) && c.tag === 'summary');
        const question = plainText(summary?.children ?? []).slice(0, 300);
        const rest = node.children.filter((c) => c !== summary);
        const answer = findAll(rest, (e) => ['p', 'li'].includes(e.tag)).map((e) => plainText(e.children)).filter(Boolean).join('\n\n') || plainText(rest);
        if (question && answer) item('faq', 40, { question, answer: answer.slice(0, 3000) });
        else walk(rest);
      } else if (TEXT_TAGS.has(node.tag) && !isLayout(node)) {
        const only = node.tag === 'p' ? node.children.filter((c) => isElement(c) || c.trim()) : [];
        if (only.length === 1 && isElement(only[0] as HtmlNode) && isButton(only[0] as HtmlElement)) button(only[0] as HtmlElement);
        else run.push(node);
      } else if (isGallery(node)) {
        run.push({ tag: 'figure', attrs: { class: 'wp-block-gallery' }, children: findAll(node.children, isImage).map((img) => ({ tag: 'figure', attrs: {}, children: [img] })) });
      } else walk(node.children);
    }
    endLine();
  };
  walk(main);
  flush();
  return gathered(out);
}
/** Pictures one after another as a gallery, and a picture written twice (one for phones, one for wide screens) once. */
function gathered(blocks: Block[]): Block[] {
  const out: Block[] = [];
  let row: Block[] = [];
  const end = (): void => {
    if (row.length < 3) out.push(...row);
    else {
      for (let i = 0; i < row.length; i += 48) {
        out.push({ id: newId(), type: 'gallery', content: { title: '', intro: '', images: row.slice(i, i + 48).map((b) => ({ image: b.content.image, caption: b.content.caption })) } });
      }
    }
    row = [];
  };
  for (const block of blocks) {
    if (block.type !== 'image') {
      end();
      out.push(block);
    } else if (!row.some((b) => (b.content.image as { src: string }).src === (block.content.image as { src: string }).src)) row.push(block);
  }
  end();
  return out;
}
/** A short name for what an element says and shows, the same for the same words, pictures and players. */
function markOf(nodes: HtmlNode[], seen: (el: HtmlElement, mark: string) => void): string {
  let hash = 0x811c9dc5;
  const add = (text: string): void => {
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  };
  let size = 0;
  for (const node of nodes) {
    if (!isElement(node)) {
      const text = node.replace(/\s+/g, ' ').trim();
      add(text);
      size += text.length;
      continue;
    }
    const shown = isImage(node) || node.tag === 'iframe' ? node.attrs.src || node.attrs['data-src'] || node.attrs.srcset || '' : '';
    const inside = markOf(node.children, seen);
    const long = Number(inside.split(':')[1]) + (shown ? REPEATED_MIN : 0);
    add(`${node.tag}${shown}${inside}`);
    size += long;
    seen(node, `${node.tag}${shown}${inside}`);
  }
  return `${hash.toString(36)}:${size}`;
}
/** Fewer characters than these are not worth calling a part: "Read more". */
const REPEATED_MIN = 40;

/**
 * Leaves out of all but one page what most pages of a kind repeat inside their
 * content (a sidebar, a call at the end): the first page that shows it keeps
 * it. Returns whether anything was left out.
 */
function withoutRepeated(pages: OldPage[]): boolean {
  if (pages.length < 4) return false;
  const marks = new Map<HtmlElement, string>();
  const pagesOf = new Map<string, number>();
  for (const page of pages) {
    const here = new Set<string>();
    markOf(page.main, (el, mark) => {
      if (Number(mark.split(':').pop()) + (isImage(el) || el.tag === 'iframe' ? REPEATED_MIN : 0) < REPEATED_MIN) return;
      marks.set(el, mark);
      here.add(mark);
    });
    for (const mark of here) pagesOf.set(mark, (pagesOf.get(mark) ?? 0) + 1);
  }
  const kept = new Set<string>();
  let any = false;
  const clean = (nodes: HtmlNode[], first: Set<string>): HtmlNode[] =>
    nodes.flatMap((node): HtmlNode[] => {
      if (!isElement(node)) return [node];
      const mark = marks.get(node);
      if (mark && (pagesOf.get(mark) as number) > pages.length / 2) {
        if (kept.has(mark)) return (any = true), [];
        // Kept whole here, with everything in it.
        markOf([node], (_, inside) => void first.add(inside));
        return [node];
      }
      return [{ ...node, children: clean(node.children, first) }];
    });
  for (const page of pages) {
    const first = new Set<string>();
    page.main = clean(page.main, first);
    for (const mark of first) kept.add(mark);
  }
  return any;
}
const CONTACT = 'contact forms: the site\'s own contact form stands in their place, so check what it asks and who receives it';

/** Pictures shown together with next to no words: a gallery, however the old service builds it. */
function isGallery(el: HtmlElement): boolean {
  const images = findAll(el.children, isImage).length;
  if (images < 3 || plainText(el.children).length > images * 10) return false;
  return findAll(el.children, (e) => /^(h[1-6]|iframe|form|details)$/.test(e.tag) || isButton(e)).length === 0;
}

/** The first screen of a page as its hero: its main heading, with the words, the picture and the buttons right after it. */
function withHero(title: string, blocks: Block[]): Block[] {
  const content: Record<string, unknown> = { title: title.slice(0, 200) };
  const rest = [...blocks];
  while (rest.length) {
    const next = rest[0] as Block;
    if (next.type === 'image' && !content.image && !next.content.caption) content.image = next.content.image;
    else if (next.type === 'buttons' && !content.action && (next.content.items as unknown[]).length <= 2) {
      const [one, two] = next.content.items as { action: LinkValue }[];
      content.action = one?.action;
      if (two) content.secondaryAction = two.action;
    } else if (next.type === 'text' && !content.subtitle) {
      const body = next.content.body as RichNode[];
      const lead = body[0];
      if (lead?.type !== 'paragraph' || lead.children.some((s) => s.href)) break;
      const text = lead.children.map((s) => s.text).join('');
      if (text.length > 300) break;
      content.subtitle = text;
      if (body.length > 1) {
        rest[0] = { ...next, content: { body: body.slice(1) } };
        break;
      }
    } else break;
    rest.shift();
  }
  return [{ id: newId(), type: 'hero', content }, ...rest];
}

/** A post's words without the line that says its date, which is drawn from the post itself here. */
const undatedWords = (nodes: HtmlNode[]): HtmlNode[] => nodes.flatMap((n): HtmlNode[] => (!isElement(n) ? [n] : n.tag === 'time' ? [] : [{ ...n, children: undatedWords(n.children) }]));

/** The site's name: as it says it, else what its home page's title and address say. */
function nameOf(home: OldPage): string {
  const parts = home.title.split(/\s+[|–—·-]\s+/).map((p) => p.trim()).filter(Boolean);
  return (home.siteName || parts[parts.length > 1 ? parts.length - 1 : 0] || new URL(home.url).hostname.replace(/^www\./, '')).slice(0, 120);
}

/** The plan for the site read. */
export function planOldSite(site: OldSite, today: string): ImportPlan {
  const home = site.pages[0] as OldPage;
  const root = new URL(site.root);
  const under = root.pathname;
  const lent = LENT.test(root.hostname);
  const name = nameOf(home);
  const siteHost = root.host.replace(/^www\./, '');
  const onSite = (url: URL): boolean => url.host.replace(/^www\./, '') === siteHost && `${url.pathname}/`.startsWith(under);
  /** A page's address on its own site, without the folder a lent address puts before it. */
  const localOf = (url: URL): string => `/${pathKey(url).slice(under.length)}`;
  const keyOf = (page: OldPage): string => localOf(new URL(page.url));
  const notes: string[] = [];

  const byKey = new Map<string, OldPage>();
  for (const page of site.pages) byKey.set(page === home ? '/' : keyOf(page), page);
  const pageAt = (href: string, from: string): OldPage | undefined => {
    const url = parse(href, from);
    return url && onSite(url) ? byKey.get(localOf(url)) : undefined;
  };

  // Which pages are the same page: one that names another as the real one, and one in another language.
  const main = base(home.language);
  const same = new Map<OldPage, OldPage>();
  const translationOf = new Map<OldPage, { of: OldPage; language: string }>();
  for (const page of site.pages) {
    if (page === home) continue;
    const real = page.canonical ? pageAt(page.canonical, page.url) : undefined;
    // Some old themes name the home page on every page: that says nothing.
    if (real && real !== page && (real !== home || page.heading === home.heading) && pageAt(real.canonical || real.url, real.url) === real) {
      same.set(page, real);
      continue;
    }
    if (!main) continue;
    const own = Object.entries(page.alternates).find(([code, href]) => code !== 'x-default' && pageAt(href, page.url) === page)?.[0] ?? page.language;
    const original = Object.entries(page.alternates).find(([code, href]) => base(code) === main && ![undefined, page].includes(pageAt(href, page.url)));
    if (!original || !own) continue;
    const of = pageAt(original[1], page.url) as OldPage;
    if (base(own) !== main) translationOf.set(page, { of, language: base(own) });
    // The same language for another country: the same page under another address.
    else if (base(of.language) === main && site.pages.indexOf(of) < site.pages.indexOf(page)) same.set(page, of);
  }
  // A translation of a page that is itself another's is left where the chain ends.
  for (const [page, { of }] of translationOf) if (translationOf.has(of) || same.has(of)) translationOf.delete(page);

  const whole = (page: OldPage): string => {
    const cut = page.title.replace(/\s+/g, ' ').trim();
    for (const mark of [' | ', ' – ', ' — ', ' - ', ' · ']) {
      const at = cut.lastIndexOf(mark);
      if (at > 0 && [name, home.siteName].some((n) => n && cut.slice(at + mark.length).toLowerCase() === n.toLowerCase())) return cut.slice(0, at).trim();
    }
    const last = readable(keyOf(page).split('/').pop() ?? '').replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
    return (cut && cut.toLowerCase() !== name.toLowerCase() ? cut : page.heading || last.replace(/^./, (c) => c.toUpperCase()) || cut || 'Untitled').slice(0, 200);
  };
  /** Its name: what comes before a `|`, where old titles go on with words for search engines. */
  const title = (page: OldPage): string => whole(page).split(' | ')[0]?.trim() || whole(page);
  /** Those words, kept for the search engines they were written for. */
  const seo = (page: OldPage): { seoTitle?: string } => (whole(page) !== title(page) ? { seoTitle: whole(page).slice(0, MAX_SEO_TITLE) } : {});
  const isPost = (page: OldPage): boolean =>
    page !== home && ((site.platform === 'wix' && /\/post\/[^/]+$/.test(keyOf(page))) || (site.platform === 'shopify' && /\/blogs\/[^/]+\/[^/]+$/.test(keyOf(page))) || !!(page.article && page.date));

  // Where each one is here.
  const taken = new Set<string>([...RESERVED_SLUGS, BLOG_SLUG]);
  const takenPosts = new Set<string>();
  const unique = (wanted: string, among: Set<string>): string => {
    let slug = wanted;
    for (let n = 2; among.has(slug); n++) slug = `${wanted.slice(0, 76)}-${n}`;
    among.add(slug);
    return slug;
  };
  const slugFrom = (page: OldPage): string => slugify(readable(keyOf(page).split('/').pop() ?? '').replace(/\.(html?|php|aspx?|jsp)$/i, '')) || slugify(title(page)) || 'page';
  const paths = new Map<OldPage, string>();
  const slugs = new Map<OldPage, string>();
  const originals = site.pages.filter((p) => !same.has(p) && !translationOf.has(p));
  const posts = originals.filter(isPost);
  // The page that lists the posts: the blog has an address of its own here.
  // Squarespace puts the day between the two (`/blog/2026/12/20/a-post`), so any address above a post may be it.
  const lists = new Set(posts.flatMap((p) => keyOf(p).split('/').map((_, i, parts) => parts.slice(0, i).join('/'))).filter(Boolean));
  if (posts.length && site.platform === 'wix') lists.add('/blog');
  const isList = (page: OldPage): boolean => page !== home && !isPost(page) && lists.has(keyOf(page));
  // A blog whose home page is its list of posts: the list is drawn here, not copied.
  const homeLists = [...same].some(([page, real]) => real === home && lists.has(keyOf(page))) || (!!home.canonical && lists.has(keyOf({ ...home, url: parse(home.canonical, home.url)?.href ?? home.url })));
  for (const page of originals) {
    if (page === home) {
      slugs.set(page, '');
      paths.set(page, '/');
    } else if (isPost(page)) {
      const slug = slugFrom(page);
      slugs.set(page, unique(/^\d+$/.test(slug) || slug === 'author' ? `post-${slug}` : slug, takenPosts));
      paths.set(page, postPath(slugs.get(page) as string));
    } else if (isList(page)) paths.set(page, blogPath());
    else {
      // Two pages called the same in two places (`/ecommerce/website`, `/restaurant/website`): the second takes its place's name too.
      const short = slugFrom(page);
      const slug = taken.has(short) && slugs.size > 1 && ![...RESERVED_SLUGS, BLOG_SLUG].includes(short) ? slugify(readable(keyOf(page).split('/').slice(-2).join(' ')).replace(/\.\w+$/, '')) || short : short;
      slugs.set(page, unique(taken.has(slug) && [...RESERVED_SLUGS, BLOG_SLUG].includes(slug) ? `${slug}-page` : slug, taken));
      paths.set(page, pagePath(slugs.get(page) as string));
    }
  }
  const translated = new Map<OldPage, string>();
  for (const [page, { of, language }] of translationOf) {
    if (!slugs.has(of)) {
      paths.set(page, `/${language}${paths.get(of) ?? '/'}`);
      continue;
    }
    const slug = of === home ? '' : slugFrom(page);
    translated.set(page, slug === slugs.get(of) ? '' : slug);
    const at = slug || (slugs.get(of) as string);
    paths.set(page, `/${language}${isPost(of) ? postPath(at) : pagePath(at)}`);
  }
  for (const [page, real] of same) paths.set(page, paths.get(real) ?? '/');
  const alias = new Map<string, OldPage>();
  for (const { from, to } of site.aliases) {
    const page = pageAt(to, to);
    if (page) alias.set(localOf(new URL(from)), page);
  }
  const pathOf = (url: URL): string | undefined => {
    const page = byKey.get(localOf(url)) ?? alias.get(localOf(url));
    return page && paths.get(page);
  };

  // What most pages repeat beside their own words.
  const ordinary = originals.filter((p) => !isPost(p) && !isList(p));
  const repeated = [withoutRepeated(ordinary), withoutRepeated(posts)].some(Boolean);

  // What the pages hold, with their links and pictures pointed at this site.
  const images = new Set<string>();
  const lost = new Map<string, Set<string>>();
  const strays = new Set<string>();
  const contextFor = (page: OldPage): ContentContext => {
    const called = page === home ? name : title(page);
    const lose = (what: string): void => void lost.set(what, (lost.get(what) ?? new Set()).add(called));
    return {
      lost: lose,
      attachment: () => null,
      link(href) {
        if (/^(#|mailto:|tel:)/i.test(href)) return href;
        const url = parse(href, page.url);
        if (!url || !/^https?:$/.test(url.protocol)) return '';
        if (!onSite(url)) return url.href;
        const path = pathOf(url);
        if (path !== undefined) return `${path}${url.hash}`;
        strays.add(called);
        return url.href;
      },
      image(src) {
        const url = parse(src, page.url);
        if (!url || !/^https?:$/.test(url.protocol)) return '';
        if (/\.svg$/i.test(url.pathname)) return lose('drawings in SVG, which the library does not take'), '';
        const full = fullPicture(url);
        images.add(full);
        return full;
      },
    };
  };
  const bare: string[] = [];
  const read = (page: OldPage): Block[] => {
    const blocks = blocksOf(prepare(page.main), contextFor(page));
    if (!blocks.length) bare.push(page === home ? name : title(page));
    return blocks;
  };
  const described = (page: OldPage): string => page.description.replace(/\s+/g, ' ').trim().slice(0, 300);
  const asPage = (page: OldPage): Block[] =>
    page === home && homeLists
      ? [
          { id: newId(), type: 'hero', content: { title: name, ...(described(home) ? { subtitle: described(home) } : {}) } },
          { id: newId(), type: 'entries', content: { title: '', source: POSTS_TYPE, count: 12, more: '' } },
        ]
      : withHero(page.heading || (page === home ? name : title(page)), read(page));
  const undated = new Set<string>();
  const blogs = new Set(posts.map((p) => /\/blogs\/([^/]+)\//.exec(keyOf(p))?.[1]).filter(Boolean));
  const asPost = (page: OldPage): Omit<PlannedPost, 'slug'> => {
    const ctx = contextFor(page);
    // The picture every page is shared with is the site's, not this post's.
    page.main = undatedWords(page.main);
    const cover = page.picture && page.picture !== home.picture ? ctx.image(page.picture) : '';
    const blocks = read(page);
    if (cover && blocks[0]?.type === 'image' && (blocks[0].content.image as { src: string }).src === cover) blocks.shift();
    if (!isDate(page.date)) undated.add(title(page));
    const blog = blogs.size > 1 ? /\/blogs\/([^/]+)\//.exec(keyOf(page))?.[1] : undefined;
    return {
      title: page.heading || title(page),
      description: described(page),
      date: isDate(page.date) ? page.date : today,
      excerpt: described(page),
      cover: cover ? { src: cover, alt: '' } : null,
      categories: [...(blog ? [readable(blog).replace(/-+/g, ' ').replace(/^./, (c) => c.toUpperCase())] : []), ...(page.article?.categories ?? [])],
      tags: page.article?.tags ?? [],
      blocks,
      publish: true,
    };
  };

  // The menu, before the pages: without one, the pages at the top of the site make it.
  let menuLeft = 0;
  const target = (href: string): MenuTarget | null => {
    if (!href || href === '#') return { kind: 'none' };
    const url = parse(href, home.url);
    if (!url) return null;
    if (/^(mailto|tel):$/.test(url.protocol)) return { kind: 'url', href: url.href };
    if (!/^https?:$/.test(url.protocol)) return null;
    if (!onSite(url)) return { kind: 'url', href: url.href };
    const page = byKey.get(localOf(url)) ?? alias.get(localOf(url));
    const real = page && (same.get(page) ?? page);
    if (!real) return null;
    if (url.hash) return { kind: 'url', href: `${paths.get(real)}${url.hash}` };
    if (isList(real)) return { kind: 'type', id: POSTS_TYPE };
    return isPost(real) || translationOf.has(real) ? { kind: 'url', href: paths.get(real) as string } : { kind: 'page', slug: slugs.get(real) as string };
  };
  const asMenu = (items: OldLink[]): MenuNode[] =>
    items.flatMap((item): MenuNode[] => {
      const children = asMenu(item.children);
      const to = target(item.href);
      if (!to) menuLeft++;
      const kept = to && (to.kind !== 'none' || children.length) ? to : children.length ? { kind: 'none' as const } : null;
      return kept ? [{ id: newId(), label: item.label, target: kept, children }] : [];
    });
  const menu = asMenu(home.menu);

  const pages: PlannedPage[] = [];
  const plannedPosts: PlannedPost[] = [];
  const beside = new Map<OldPage, Record<string, PlannedTranslation>>();
  const counted = new Map<string, number>();
  for (const [page, { of, language }] of translationOf) {
    if (!translated.has(page)) continue;
    const slug = translated.get(page) as string;
    const post = isPost(of);
    const own: PlannedTranslation = { slug, title: (post && page.heading) || title(page), description: described(page), excerpt: post ? described(page) : '', fields: {}, values: {}, blocks: post ? read(page) : asPage(page) };
    beside.set(of, { ...beside.get(of), [language]: own });
    counted.set(language, (counted.get(language) ?? 0) + 1);
  }
  for (const page of originals) {
    if (!slugs.has(page)) continue;
    const slug = slugs.get(page) as string;
    const translations = beside.has(page) ? { translations: beside.get(page) as Record<string, PlannedTranslation> } : {};
    if (isPost(page)) plannedPosts.push({ slug, ...asPost(page), ...seo(page), ...(page.noindex ? { noindex: true as const } : {}), ...translations });
    else {
      pages.push({
        slug,
        title: page === home ? name : title(page),
        description: described(page),
        ...(page === home ? {} : seo(page)),
        ...(page.noindex ? { noindex: true as const } : {}),
        inMenu: menu.length > 0 || keyOf(page).split('/').length === 2,
        blocks: asPage(page),
        publish: true,
        ...translations,
      });
    }
  }

  // Old addresses that moved, unless they stay with the old service.
  const redirects: { from: string; to: string }[] = [];
  const moved = (from: string, to: string | undefined): void => {
    const old = /\.\w+$/.test(from) || from.endsWith('/') ? from : `${from}/`;
    if (to && old !== to && old !== '/' && !redirects.some((r) => r.from === old)) redirects.push({ from: old, to });
  };
  if (!lent) {
    for (const page of site.pages) if (page !== home) moved(pathKey(new URL(page.url)), paths.get(page));
    for (const [from, page] of alias) moved(from, paths.get(page));
  }

  const languages = [...counted.keys()].sort();
  notes.push('The pages come with their words, pictures and links, not with their look: colours, fonts and layout are this site\'s style. Columns come one under another. Look through each page in the editor.');
  if (site.cut) notes.push(`The old site has more pages than are read at once, so some were not reached. ${count(site.pages.length, 'page')} came; add the others by hand.`);
  if (counted.size) notes.push(`Translations came over beside what they translate: ${[...counted].map(([language, n]) => `${n} in ${language}`).join(', ')}. Each keeps its own blocks.`);
  if (repeated) notes.push('Parts repeated on most pages (a sidebar, a call at the end) were kept only on the first page that has them. To show one everywhere, make it a section and add it to a layout.');
  if (homeLists) notes.push('The old home page lists the posts, so the home page here lists them too, by itself.');
  if (bare.length) notes.push(`No words could be read on these pages, probably because scripts draw them. Only their title came: ${list(bare)}.`);
  if (site.products) notes.push(`${count(site.products, 'product page')} left out: a price or a stock read off a page could be wrong. ${site.platform ? `Export the products from ${NAMES[site.platform]} as a CSV file and bring that file in here too.` : 'Export the products from the old shop as a CSV file and bring that file in here too.'}`);
  if (menuLeft) notes.push(`${count(menuLeft, 'item')} of the old menu left out, because what ${menuLeft === 1 ? 'it leads to' : 'they lead to'} did not come (a shop's list, a page not read).`);
  for (const [what, titles] of lost) notes.push(`Changed or left out: ${what}. In: ${list(titles)}.`);
  if (undated.size) notes.push(`These posts did not say when they were written, so they carry today's date: ${list(undated)}.`);
  if (strays.size) notes.push(`Some links lead to addresses on the old site that did not come. They were left as they were. In: ${list(strays)}.`);
  if (site.closed) notes.push(`${count(site.closed, 'address', 'addresses')} not read, because the old site's robots.txt asks programs not to.`);
  if (site.failed.length) notes.push(`${count(site.failed.length, 'address', 'addresses')} could not be read:\n${site.failed.slice(0, 20).map((f) => `    ${f.url} (${f.reason})`).join('\n')}${site.failed.length > 20 ? `\n    and ${site.failed.length - 20} more` : ''}`);
  if (lent) notes.push(`${root.hostname} stays with ${NAMES[site.platform] || 'the old service'}, so its addresses cannot lead here. Tell your visitors the new address.`);
  else if (redirects.length) notes.push('The old addresses lead to the new ones once the old site\'s domain points to this site.');

  return {
    site: { name, language: main, url: lent ? '' : root.origin, ...(languages.length ? { languages } : {}) },
    pages,
    posts: plannedPosts,
    types: [],
    entries: {},
    menu: menu.length ? menu : null,
    images: [...images],
    redirects,
    others: [],
    categories: [],
    authors: [],
    notes,
  };
}
