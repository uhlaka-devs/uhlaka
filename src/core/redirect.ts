/**
 * Old addresses that lead to new ones (ADR 0009, 0036), brought in bulk, by
 * pattern, for a while, to another site, or said to be gone (ADR 0142).
 *
 * A site that moves here had addresses other sites and search engines still
 * point at. Each one that changed is kept as a small page that sends the
 * visitor on, so the export stays plain files and needs nothing from the host;
 * what a small page cannot say (a pattern, an address gone) is answered by the
 * site's own server and written in the lists hosts read.
 */
import { documentNameOf, documentPath } from './documents.ts';
import { isObject, str } from './util.ts';

export interface Redirect {
  /** The old address: a path that ends in `/` or in `.html`; or a section, a path that ends in `/*` (ADR 0142 d2). */
  from: string;
  /** A path on this site, or an address on another site (`https://…`, ADR 0142 d4); after a section, it may end in `*` to carry the rest. Empty when the address is gone. */
  to: string;
  /** 302: for a while (ADR 0142 d3). 410: gone, with nowhere to lead. Left out: 301, moved for good. */
  code?: 302 | 410;
}

export const MAX_REDIRECTS = 5000;

const PATH = /^(\/[A-Za-z0-9._~%-]+)*\/?$/;
const EXTERNAL = /^https?:\/\//i;

/** A path a file can be written at, or ''. Nothing that climbs (`..`), no query, no hidden files. */
function cleanPath(value: unknown): string {
  const path = str(value, 300);
  if (!path.startsWith('/') || !PATH.test(path) || path.split('/').some((part) => part.startsWith('.'))) return '';
  return path.endsWith('/') || /\.html?$/.test(path) ? path : `${path}/`;
}

/** An address on another site, with http or https and no name and password in it, or ''. */
function cleanExternal(value: string): string {
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname.includes('.')) return '';
    return url.href.length <= 400 ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * A path with each part written only in what a kept address may hold
 * (`[A-Za-z0-9._~%-]`): a space, brackets or an accent percent-encoded. An
 * old file's address (`/download/minutes (May).pdf`) is kept so, and a
 * browser's ask is read so too when it is not found as it came (ADR 0169 d11).
 */
export function strictPath(path: string): string {
  return path
    .split('/')
    .map((part) => {
      let plain = part;
      try {
        plain = decodeURIComponent(part);
      } catch {
        plain = part;
      }
      return encodeURIComponent(plain).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    })
    .join('/');
}

/** A redirect from a section (ADR 0142 d2): its old address ends in `/*`. */
export const isPattern = (r: { from: string }): boolean => r.from.endsWith('*');

/** Whether a redirect leads to another site (ADR 0142 d4). */
export const isExternal = (r: { to: string }): boolean => EXTERNAL.test(r.to);

/** What a code means for the owner: `301`, `302` or `410`. */
export const codeOf = (r: { code?: 302 | 410 }): 301 | 302 | 410 => r.code ?? 301;

function cleanCode(value: unknown): 301 | 302 | 410 {
  const said = String(value ?? '').trim().toLowerCase();
  if (said === '302' || said === '307' || said === 'temporary') return 302;
  if (said === '410' || said === 'gone') return 410;
  return 301;
}

/** The old address as kept: a path, or a section ending in `/*`. A whole address (`https://old.example/a/`) gives its path. */
function cleanFrom(value: unknown): string {
  let raw = str(value, 400).trim();
  if (EXTERNAL.test(raw)) {
    try {
      const url = new URL(raw.replace(/\*$/, ''));
      raw = url.pathname + (raw.endsWith('*') ? '*' : '');
    } catch {
      return '';
    }
  }
  if (raw.endsWith('*')) {
    const prefix = raw.slice(0, -1);
    if (!prefix.endsWith('/')) return '';
    const path = cleanPath(prefix);
    // The whole site would never say "not found" again: its 404 page and the list of addresses not found would be lost.
    return path && path !== '/' ? `${path}*` : '';
  }
  return cleanPath(raw);
}

/** One redirect, cleaned, or null when it cannot work. */
function cleanRedirect(raw: Record<string, unknown>): Redirect | null {
  const from = cleanFrom(raw.from);
  if (!from || from === '/') return null;
  const code = cleanCode(raw.code);
  if (code === 410) return { from, to: '', code };
  const pattern = from.endsWith('*');
  let given = str(raw.to, 400).trim();
  const carries = pattern && given.endsWith('*');
  if (carries) given = given.slice(0, -1);
  let to: string;
  if (EXTERNAL.test(given)) {
    to = cleanExternal(given);
    if (!to) return null;
  } else {
    const [path = '', hash = ''] = given.split('#');
    // A document's fixed address (ADR 0169 d3) is a file's, kept as it is: an old download leads there (d11).
    const document = documentNameOf(path);
    const clean = document && path === documentPath(document) ? path : cleanPath(path);
    if (!clean) return null;
    to = hash && !carries && /^[A-Za-z0-9._~%-]+$/.test(hash) ? `${clean}#${hash}` : clean;
    // A section led into itself would grow at every hop (`/a/x` → `/a/b/x` → `/a/b/b/x`).
    if (pattern && to.startsWith(from.slice(0, -1))) return null;
    if (!pattern && to === from) return null;
  }
  if (carries) to = `${to}*`;
  return { from, to, ...(code === 302 ? { code } : {}) };
}

/** Untrusted input as a clean list: one entry for each old address, none that leads to itself. */
export function normalizeRedirects(input: unknown): Redirect[] {
  const out = new Map<string, Redirect>();
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.size >= MAX_REDIRECTS) continue;
    const clean = cleanRedirect(raw);
    if (clean && !out.has(clean.from)) out.set(clean.from, clean);
  }
  return [...out.values()];
}

/** The file an old address is served from: `/old/` is `old/index.html`. */
export const redirectFile = (from: string): string => (from.endsWith('/') ? `${from.slice(1)}index.html` : from.slice(1));

/** Whether a redirect is written as a small page at its old address: one address, not gone (ADR 0142 d5). */
export const writtenAsPage = (r: Redirect): boolean => !isPattern(r) && codeOf(r) !== 410;

/**
 * The list with one more old address leading to a new one (ADR 0036): what
 * led to the old address now leads straight to the new one, so no visitor
 * goes through two hops, and nothing leads away from an address that is
 * answered again.
 */
export function addRedirect(list: readonly Redirect[], from: string, to: string): Redirect[] {
  const target = (r: Redirect): string => r.to.split('#')[0] as string;
  const moved = list.filter((r) => r.from !== to && r.from !== from).map((r) => (!isPattern(r) && target(r) === from ? { ...r, to: to + r.to.slice(from.length) } : r));
  return normalizeRedirects([...moved, { from, to }]);
}

/** Where a visitor asking for an address is sent, and how (ADR 0142 d2–d4); `location` is empty when it is gone. */
export interface RedirectAnswer {
  status: 301 | 302 | 410;
  location: string;
}

/**
 * Finds the redirect for an address the site does not answer: one written
 * for that address first, else the longest section that holds it.
 */
export function redirectMatcher(list: readonly Redirect[]): (path: string) => RedirectAnswer | null {
  const exact = new Map(list.filter((r) => !isPattern(r)).map((r) => [r.from, r]));
  const sections = list.filter(isPattern).sort((a, b) => b.from.length - a.from.length);
  const answer = (r: Redirect, rest: string): RedirectAnswer => ({ status: codeOf(r), location: r.to.endsWith('*') ? r.to.slice(0, -1) + rest : r.to });
  return (path) => {
    const one = (p: string): Redirect | undefined => exact.get(p) ?? (p.endsWith('/') || /\.html?$/.test(p) ? undefined : exact.get(`${p}/`));
    const own = one(path) ?? (exact.size && strictPath(path) !== path ? one(strictPath(path)) : undefined);
    if (own) return answer(own, '');
    for (const r of sections) {
      const prefix = r.from.slice(0, -1);
      if (path.startsWith(prefix)) return answer(r, path.slice(prefix.length));
      if (`${path}/` === prefix) return answer(r, '');
    }
    return null;
  };
}

/** What is wrong with a list of redirects, for the check before publishing (ADR 0036). */
export interface RedirectProblem {
  from: string;
  to: string;
  /** `loop`: following it comes back to where it started. `chain`: it leads to another old address. `missing`: it leads nowhere on the site. `shadowed`: a page lives at the old address, so it is never followed. */
  problem: 'loop' | 'chain' | 'missing' | 'shadowed';
}

/** Each redirect that loops, chains, leads nowhere or is hidden by a page, given the addresses the site answers. */
export function redirectProblems(list: readonly Redirect[], answered: ReadonlySet<string>): RedirectProblem[] {
  // Only a path on this site can be followed further; another site's address, a section's and one gone cannot (ADR 0142).
  const followed = (r: Redirect): boolean => !isPattern(r) && !isExternal(r) && codeOf(r) !== 410;
  const next = new Map(list.filter(followed).map((r) => [r.from, r.to.split('#')[0] as string]));
  const out: RedirectProblem[] = [];
  for (const r of list) {
    const { from, to } = r;
    if (!isPattern(r) && answered.has(from)) {
      out.push({ from, to, problem: 'shadowed' });
      continue;
    }
    if (isExternal(r) || codeOf(r) === 410 || to.endsWith('*')) continue;
    const target = to.split('#')[0] as string;
    if (isPattern(r)) {
      if (!answered.has(target)) out.push({ from, to, problem: next.has(target) ? 'chain' : 'missing' });
      continue;
    }
    const seen = new Set([from]);
    let at = target;
    while (next.has(at) && !seen.has(at) && !answered.has(at)) {
      seen.add(at);
      at = next.get(at) as string;
    }
    if (seen.has(at)) out.push({ from, to, problem: 'loop' });
    else if (next.has(target) && !answered.has(target)) out.push({ from, to, problem: 'chain' });
    else if (!answered.has(target)) out.push({ from, to, problem: 'missing' });
  }
  return out;
}

/**
 * The redirects as Cloudflare Pages and Netlify read them: one `from to code`
 * a line, a section as `/old/* /new/:splat`. Neither answers 410 from this
 * list, so an address gone is left out: there it is "not found".
 */
export const redirectsFile = (list: readonly Redirect[]): string => {
  const lines = list.filter((r) => codeOf(r) !== 410).map((r) => `${r.from} ${r.to.endsWith('*') ? `${r.to.slice(0, -1)}:splat` : r.to} ${codeOf(r)}`);
  return lines.join('\n') + (lines.length ? '\n' : '');
};

const regex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The same for Apache: `Redirect` for one address, `RedirectMatch` for a section, `gone` for 410. */
export const htaccessFile = (list: readonly Redirect[]): string => {
  const lines = list.map((r) => {
    const how = codeOf(r) === 410 ? 'gone' : String(codeOf(r));
    if (!isPattern(r)) return codeOf(r) === 410 ? `Redirect gone ${r.from}` : `Redirect ${how} ${r.from} ${r.to}`;
    const prefix = `^${regex(r.from.slice(0, -1))}`;
    if (codeOf(r) === 410) return `RedirectMatch gone ${prefix}`;
    return r.to.endsWith('*') ? `RedirectMatch ${how} ${prefix}(.*)$ ${r.to.slice(0, -1)}$1` : `RedirectMatch ${how} ${prefix} ${r.to}`;
  });
  return lines.join('\n') + (lines.length ? '\n' : '');
};

const cell = (value: string): string => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The list as a CSV file (ADR 0142 d1): `from,to,code`, one redirect a line. */
export const redirectsCsv = (list: readonly Redirect[]): string => ['from,to,code', ...list.map((r) => [r.from, r.to, String(codeOf(r))].map(cell).join(','))].join('\n') + '\n';

/** One line of a CSV, with quotes, split by the separator it uses. */
function cellsOf(line: string): string[] {
  const separator = [',', ';', '\t'].find((s) => line.replace(/"[^"]*"/g, '').includes(s));
  if (!separator) return line.trim().split(/\s+/);
  const cells: string[] = [];
  let at = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        at += '"';
        i++;
      } else if (c === '"') quoted = false;
      else at += c;
    } else if (c === '"') quoted = true;
    else if (c === separator) {
      cells.push(at.trim());
      at = '';
    } else at += c;
  }
  cells.push(at.trim());
  return cells;
}

/** A line of a list brought in that was not kept, by its number in the file, and why. */
export interface RedirectRefused {
  line: number;
  text: string;
  /** `address`: an address that cannot be used, or one leading to itself. `limit`: beyond {@link MAX_REDIRECTS}. */
  why: 'address' | 'limit';
}

/**
 * A list brought in (ADR 0142 d1): CSV with commas, semicolons or tabs, a
 * header or none, or a host's `_redirects` (`from to code`, `:splat`). Each
 * address given again replaces the one kept; every line not kept is named.
 */
export function importRedirects(list: readonly Redirect[], text: string): { redirects: Redirect[]; added: number; replaced: number; refused: RedirectRefused[] } {
  const kept = new Map(list.map((r) => [r.from, r]));
  const refused: RedirectRefused[] = [];
  let added = 0;
  let replaced = 0;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const [from = '', to = '', code = ''] = cellsOf(trimmed);
    // A header names its columns: its first cell is no address.
    if (i === lines.findIndex((l) => l.trim() && !l.trim().startsWith('#')) && !from.startsWith('/') && !EXTERNAL.test(from)) return;
    const gone = cleanCode(code) === 410 || (!to && /^(410|gone)$/i.test(code));
    const clean = cleanRedirect({ from, to: to.replace(/:splat$/, '*'), code: gone ? 410 : code });
    if (!clean) return void refused.push({ line: i + 1, text: trimmed.slice(0, 200), why: 'address' });
    if (!kept.has(clean.from) && kept.size >= MAX_REDIRECTS) return void refused.push({ line: i + 1, text: trimmed.slice(0, 200), why: 'limit' });
    if (kept.has(clean.from)) replaced++;
    else added++;
    kept.set(clean.from, clean);
  });
  return { redirects: [...kept.values()], added, replaced, refused };
}

/**
 * The page a visitor most likely meant by an address not found (ADR 0142 d6):
 * one whose last part is the same, else the closest by letters, if close
 * enough to be a misspelling. Null when nothing is.
 */
export function likelyPage(path: string, answered: Iterable<string>): string | null {
  const last = (p: string): string => p.replace(/\/$|\.html?$/g, '').split('/').pop()?.toLowerCase() ?? '';
  const wanted = path.toLowerCase().replace(/\/+$/, '/');
  const want = last(path);
  let best: string | null = null;
  let score = Infinity;
  for (const page of answered) {
    if (page === '/' || page === path) continue;
    const same = want && last(page) === want;
    const distance = same ? 0 : letters(wanted, page.toLowerCase());
    const allowed = Math.max(2, Math.floor(wanted.length / 4));
    if ((same || distance <= allowed) && distance < score) {
      score = distance;
      best = page;
    }
  }
  return best;
}

/** Levenshtein's distance, stopping early beyond 40 letters. */
function letters(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 40) return Infinity;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min((row[j] as number) + 1, (next[j - 1] as number) + 1, (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length] as number;
}
