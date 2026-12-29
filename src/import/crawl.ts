/**
 * An old site read by its address (ADR 0161): its home page, the addresses in
 * its sitemap, then the links on the pages read, on its own host only. It
 * says who it is, keeps to `robots.txt`, waits when asked to, and stops at a
 * limit it names.
 */
import { MEDIA_MAX_BYTES } from '../core/index.ts';
import { publicFetch } from '../site/public-address.ts';
import { decodeHtml } from './html.ts';
import { type OldPage, type Platform, readPage } from './oldpage.ts';
import type { FetchImage } from './run.ts';

/** One request, no redirect followed. */
export type SiteFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface OldSite {
  /** Where the site starts, with a slash at its end: `https://old.example/`, or `https://me.wixsite.com/shop/`. */
  root: string;
  platform: Platform;
  /** The home page first. */
  pages: OldPage[];
  /** Addresses that led to a page read under another address. */
  aliases: { from: string; to: string }[];
  /** Pages of products seen and not read (ADR 0161 d6). */
  products: number;
  /** Addresses `robots.txt` keeps closed. */
  closed: number;
  /** Addresses that did not answer with a page, each with why. */
  failed: { url: string; reason: string }[];
  /** More was there than is read at once. */
  cut: boolean;
}

export const SITE_PAGES_MAX = 500;
const PAGE_MAX_BYTES = 5 * 1024 * 1024;
const SITEMAPS_MAX = 50;
const TIMEOUT_MS = 30_000;
const WHOLE_MS = 15 * 60_000;
const WAIT_MAX_MS = 30_000;
const REDIRECTS_MAX = 5;
const AGENT = 'Uhlaka site import';

const hostOf = (url: URL): string => url.host.toLowerCase().replace(/^www\./, '');
/** One spelling for an address on the site: its path, without a slash at the end. */
export const pathKey = (url: URL): string => url.pathname.replace(/\/+$/, '') || '/';

/** The address as the owner typed it, as the address the site starts at. Throws, in words, when it is not one. */
export function siteRoot(typed: string): string {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error('write the old site\'s address, such as https://www.example.com');
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname.includes('.')) throw new Error('write the old site\'s address, such as https://www.example.com');
  // A free Wix site lives in a folder of its owner's address; any other site is read from its start.
  const folder = /\.wixsite\.com$/i.test(url.hostname) ? url.pathname.split('/').filter(Boolean)[0] : undefined;
  return `${url.origin}/${folder ? `${folder}/` : ''}`;
}

/** The body, given up on as soon as it is larger than `max`. */
async function bodyOf(response: Response, max: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get('content-length') ?? 0) > max) {
    await response.body?.cancel();
    return null;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > max) return null;
    parts.push(part);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function textOfBody(bytes: Uint8Array, type: string): string {
  const said = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 2048)))?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(said).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Asks for an address, following redirects one by one, so that each one is checked to be public. */
async function ask(fetch: SiteFetch, address: string, accept: string, signal?: AbortSignal): Promise<{ response: Response; url: string }> {
  let url = address;
  for (let hop = 0; hop <= REDIRECTS_MAX; hop++) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(url, { redirect: 'manual', headers: { 'user-agent': AGENT, accept }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    const to = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!to) return { response, url };
    await response.body?.cancel();
    const next = new URL(to, url);
    if (!/^https?:$/.test(next.protocol)) throw new Error('it leads to an address that is not a web page');
    url = next.href;
  }
  throw new Error('it leads from one address to another without end');
}

/** Pictures of the old site, wherever its service keeps them: public addresses only, at every redirect. */
export const siteImages = (fetch: SiteFetch = publicFetch({ who: 'the import' })): FetchImage => async (address, most = MEDIA_MAX_BYTES) => {
  const { response } = await ask(fetch, address, most === MEDIA_MAX_BYTES ? 'image/*' : '*/*');
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`the old site answered ${response.status}`);
  }
  const bytes = await bodyOf(response, most);
  if (!bytes) throw new Error(`larger than ${Math.round(most / 1024 / 1024)} MB`);
  return bytes;
};

/** What `robots.txt` lets a visitor like this one read, and the sitemaps it names (RFC 9309). */
export function readRobots(text: string): { allows: (path: string) => boolean; sitemaps: string[] } {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  const sitemaps: string[] = [];
  let naming = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(raw.replace(/#.*$/, ''));
    if (!m) continue;
    const [key, value] = [(m[1] as string).toLowerCase(), m[2] as string];
    if (key === 'sitemap') sitemaps.push(value);
    else if (key === 'user-agent') {
      if (!naming) groups.push({ agents: [], rules: [] });
      groups[groups.length - 1]?.agents.push(value.toLowerCase());
      naming = true;
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      if (value) groups[groups.length - 1]?.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const named = groups.filter((g) => g.agents.includes('uhlaka'));
  const rules = (named.length ? named : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  /** `*` stands for anything, `$` at the end for the end. Matched piece by piece, never as a regular expression made from the file. */
  const matches = (rule: string, path: string): boolean => {
    const ends = rule.endsWith('$');
    const parts = (ends ? rule.slice(0, -1) : rule).split('*');
    if (!path.startsWith(parts[0] as string)) return false;
    let at = (parts[0] as string).length;
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i] as string;
      const found = ends && i === parts.length - 1 ? Math.max(at, path.length - part.length) : path.indexOf(part, at);
      if (found < 0 || !path.startsWith(part, found)) return false;
      at = found + part.length;
    }
    return !ends || at === path.length;
  };
  return {
    sitemaps,
    allows(path) {
      // The longest rule that fits decides; between two as long, the one that allows.
      let best = { allow: true, length: -1 };
      for (const { allow, path: rule } of rules) if (matches(rule, path) && (rule.length > best.length || (rule.length === best.length && allow))) best = { allow, length: rule.length };
      return best.allow;
    },
  };
}

const LOCALE = '^\\/(?:[a-z]{2}(?:-[a-z]{2})?\\/)?';
const PRODUCT: Record<Platform, RegExp | null> = {
  wix: new RegExp(`${LOCALE}product-page\\/[^/]+$`, 'i'),
  shopify: new RegExp(`${LOCALE}(?:collections\\/[^/]+\\/)?products\\/[^/]+$`, 'i'),
  squarespace: /\/p\/[^/]+$/i,
  '': null,
};
/** Lists the site makes here by itself, the shop's own pages, and what is not a page. */
const NOT_READ = new RegExp(
  `${LOCALE}(?:cart|checkouts?|account|orders|search|cdn|_api|_partials|_files|api|config|admin|members-area|cdn-cgi)(?:\\/|$)|\\/(?:tagged|hashtags|categories|category|tags|tag)\\/[^/]+(?:\\/|$)|\\/page\\/\\d+$|\\.(?!(?:html?|php|aspx?|jsp)$)[a-z0-9]{2,5}$`,
  'i',
);
const SHOP_LISTS = new RegExp(`${LOCALE}(?:collections|products)(?:\\/|$)`, 'i');
const notRead = (platform: Platform, path: string): boolean => NOT_READ.test(path) || (platform === 'shopify' && SHOP_LISTS.test(path));

// Each part of the expression starts with a character no other part starts with, so a sitemap never closing a tag is read in one pass.
export const locations = (xml: string): string[] =>
  [...xml.matchAll(/<loc>((?:<!\[CDATA\[[^\]]*\]\]>|[^<])*)<\/loc>/g)].flatMap((m) => {
    const address = (m[1] as string).replace(/<!\[CDATA\[([^\]]*)\]\]>/g, '$1').trim();
    return address ? [decodeHtml(address)] : [];
  });

export interface CrawlOptions {
  fetch?: SiteFetch;
  /** Called as each page is read. */
  onPage?: (done: number, total: number) => void;
  signal?: AbortSignal;
  /** How many pages at most; fewer in the tests. */
  most?: number;
  /** Waits; the tests do not. */
  sleep?: (ms: number) => Promise<unknown>;
}

/** Reads the site. Throws, in words the owner can act on, when its home page cannot be read. */
export async function readOldSite(address: string, options: CrawlOptions = {}): Promise<OldSite> {
  const fetch = options.fetch ?? publicFetch({ who: 'the import' });
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const most = options.most ?? SITE_PAGES_MAX;
  const until = Date.now() + WHOLE_MS;

  /** An address's text, tried again when the old site asks for patience. */
  const get = async (url: string, accept: string): Promise<{ status: number; url: string; type: string; text: string }> => {
    for (let tries = 0; ; tries++) {
      options.signal?.throwIfAborted();
      const { response, url: at } = await ask(fetch, url, accept, options.signal);
      if ((response.status === 429 || response.status === 503) && tries < 3) {
        await response.body?.cancel();
        const asked = Number(response.headers.get('retry-after'));
        await sleep(Math.min(WAIT_MAX_MS, asked > 0 ? asked * 1000 : 2000 * 2 ** tries));
        continue;
      }
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok) {
        await response.body?.cancel();
        return { status: response.status, url: at, type, text: '' };
      }
      const bytes = await bodyOf(response, PAGE_MAX_BYTES);
      if (!bytes) throw new Error('larger than 5 MB');
      return { status: response.status, url: at, type, text: textOfBody(bytes, type) };
    }
  };
  const HTML = 'text/html,application/xhtml+xml';
  const isHtml = (type: string): boolean => /html/i.test(type) || !type;

  const typed = siteRoot(address);
  let home: Awaited<ReturnType<typeof get>>;
  try {
    home = await get(typed, HTML);
  } catch (error) {
    options.signal?.throwIfAborted();
    throw new Error(`the old site could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const homeUrl = new URL(home.url);
  if (home.status === 401 || /^\/password\/?$/.test(homeUrl.pathname)) throw new Error('the old site is closed with a password. Open it to visitors, move it, then close it again');
  if (home.status === 403 || home.status === 429) throw new Error(`the old site did not let the import in (it answered ${home.status}). Try again later, or bring its pages by hand`);
  if (home.status !== 200) throw new Error(`the old site answered ${home.status}`);
  if (!isHtml(home.type)) throw new Error('that address is not a web page');

  // The site is where its home page answered: `example.com` that leads to `www.example.com` is one site.
  const base = new URL(typed).pathname;
  const root = `${homeUrl.origin}${base}`;
  const siteHost = hostOf(homeUrl);
  const robotsFile = await get(`${homeUrl.origin}/robots.txt`, 'text/plain').catch(() => null);
  const robots = readRobots(robotsFile?.status === 200 && !/html/i.test(robotsFile.type) ? robotsFile.text : '');
  if (!robots.allows(homeUrl.pathname)) throw new Error('the old site\'s robots.txt asks programs not to read it. On most services this is the setting that hides the site from search engines: turn it off while you move');

  const first = readPage(home.text, home.url);
  const site: OldSite = { root, platform: first.platform, pages: [first], aliases: [], products: 0, closed: 0, failed: [], cut: false };
  const homeKeys = new Set([pathKey(new URL(root)), pathKey(homeUrl)]);
  const queue: string[] = [];
  const seen = new Set<string>(homeKeys);
  const add = (href: string, from: string): void => {
    if (seen.size > 20_000) return;
    let url: URL;
    try {
      url = new URL(href, from);
    } catch {
      return;
    }
    if (!/^https?:$/.test(url.protocol) || hostOf(url) !== siteHost || !`${url.pathname}/`.startsWith(base)) return;
    const key = pathKey(url);
    if (seen.has(key)) return;
    seen.add(key);
    const local = `/${key.slice(base.length)}`;
    if (PRODUCT[site.platform]?.test(local)) site.products++;
    else if (notRead(site.platform, local)) return;
    else if (!robots.allows(url.pathname)) site.closed++;
    // Its query is left out: a page is the same page whoever sent the visitor.
    else queue.push(`${homeUrl.origin}${url.pathname}`);
  };

  // The sitemap: what the old site itself says it holds.
  const maps = [...new Set([...robots.sitemaps, `${root}sitemap.xml`])];
  for (let i = 0; i < maps.length && i < SITEMAPS_MAX; i++) {
    let at: URL;
    try {
      at = new URL(maps[i] as string, root);
    } catch {
      continue;
    }
    if (hostOf(at) !== siteHost) continue;
    const map = await get(at.href, 'application/xml,text/xml').catch(() => null);
    options.signal?.throwIfAborted();
    if (map?.status !== 200) continue;
    const found = locations(map.text);
    if (/<sitemapindex[\s>]/.test(map.text)) for (const one of found) maps.includes(one) || maps.push(one);
    else for (const one of found) add(one, root);
  }
  // Its translations too: the old site may name them only here.
  for (const link of [...first.links, ...Object.values(first.alternates)]) add(link, home.url);

  const read = new Set<string>(homeKeys);
  options.onPage?.(1, Math.min(most, queue.length + 1));
  let next = 0;
  let tried = 1;
  let working = 0;
  const one = async (url: string): Promise<void> => {
    try {
      const got = await get(url, HTML);
      const at = new URL(got.url);
      if (got.status !== 200) return void site.failed.push({ url, reason: `answered ${got.status}` });
      if (hostOf(at) !== siteHost || !isHtml(got.type)) return;
      const key = pathKey(at);
      if (key !== pathKey(new URL(url))) site.aliases.push({ from: url, to: got.url });
      if (read.has(key)) return;
      read.add(key);
      seen.add(key);
      // Led somewhere that is not read: the shop's front, a sign-in.
      if (!robots.allows(at.pathname) || notRead(site.platform, `/${key.slice(base.length)}`)) return;
      const page = readPage(got.text, got.url);
      if (page.product) return void site.products++;
      site.pages.push(page);
      for (const link of [...page.links, ...Object.values(page.alternates)]) add(link, got.url);
      page.links = [];
    } catch (error) {
      options.signal?.throwIfAborted();
      site.failed.push({ url, reason: error instanceof Error ? error.message : String(error) });
    } finally {
      options.onPage?.(++tried, Math.min(most, queue.length + 1));
    }
  };
  // Two at a time; one that waits for work goes on when the other finds some.
  const worker = async (): Promise<void> => {
    for (;;) {
      options.signal?.throwIfAborted();
      if (next >= queue.length) {
        if (!working) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
        continue;
      }
      if (next + 1 >= most || Date.now() > until) return void (site.cut = true);
      const url = queue[next++] as string;
      working++;
      await one(url).finally(() => working--);
    }
  };
  await Promise.all([worker(), worker()]);
  first.links = [];
  return site;
}
