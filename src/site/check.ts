/**
 * What a site would get wrong once it is published (ADR 0029), read from the
 * files an export writes: a link to an address on the site that nothing
 * answers, and a picture with no words for those who cannot see it.
 *
 * It reads the output, not the pages, so every link counts: one typed in a
 * text, a button, the menu, the footer. A link is to the site when it starts
 * with one `/`; one elsewhere is not followed.
 */

export interface SiteCheck {
  /** An address nothing answers, and the pages that link to it. Publishing stops on these. */
  broken: { href: string; from: string[] }[];
  /** A picture with no description, and the pages that show it. Said, not stopped. */
  unnamed: { src: string; on: string[] }[];
  /** A translation that still shows words of the main language (ADR 0032 d6): its address, and how many. Said, not stopped. */
  untranslated?: { slug: string; language: string; missing: number }[];
  /** A redirect that loops, leads to another old address, leads nowhere, or is hidden by a page (ADR 0036). Said, not stopped. */
  redirects?: RedirectProblem[];
  /**
   * What only the site's own server does, which an export to a static host
   * would lose (ADR 0044): said, so the owner knows before choosing one.
   */
  server?: ServerOnly[];
  /** What would hurt the site in search engines (ADR 0050 d5): said, not stopped. */
  seo?: SeoProblem[];
  /** What makes a page harder to use without seeing it or without a mouse, from what the owner wrote (ADR 0132 d4): said, not stopped. */
  access?: AccessProblem[];
  /** The owners who sign in with a password alone (ADR 0106 d6), by name: said, not stopped. Only on a served admin. */
  secondFactor?: string[];
  /** The site is closed to visitors (ADR 0139 d8): said first, so it is not shared by mistake. */
  closed?: 'soon' | 'maintenance';
}

/** A title too long, a title another page has too, a home page hidden from search engines, or a robots.txt that shuts every page (ADR 0058 d5). */
export interface SeoProblem {
  problem: 'long' | 'duplicate' | 'hidden' | 'blocked';
  /** The pages, by address. */
  pages: string[];
  /** The title, for the first two. */
  title?: string;
}

/**
 * What the owner wrote that makes a page harder to use (ADR 0132 d4): a
 * heading level skipped, a link that says only
 * "here" or "more", a link with no words at all, a block whose colours read
 * under 4.5 : 1. The program's own markup is held to WCAG 2.1 AA by its
 * tests; these are the owner's to fix, and nothing is stopped for them.
 */
export interface AccessProblem {
  problem: 'skipped' | 'vague' | 'empty' | 'contrast';
  /** The pages, by address. */
  pages: string[];
  /** The link's words, the levels skipped ("h2 → h4"), or the ratio of the colours ("2.9"). */
  text?: string;
}

export type ServerOnly = 'forms' | 'comments' | 'search' | 'locked' | 'members' | 'who' | 'extensions' | 'stats' | 'language' | 'closed' | 'redirects';

/**
 * What the built site uses that only its own server answers. A Uhlaka form
 * service elsewhere answers forms and comments; an outside form service
 * (ADR 0086 d6) answers forms only, so comments are still said.
 */
export function serverOnly(files: Map<string, string | Uint8Array>, options: { formsElsewhere?: boolean; commentsElsewhere?: boolean; routes?: boolean; stats?: boolean; visitorLanguage?: boolean } = {}): ServerOnly[] {
  const pages = [...files.values()].filter((f): f is string => typeof f === 'string');
  const uses = (text: string): boolean => pages.some((page) => page.includes(text));
  const found: ServerOnly[] = [];
  if (!options.formsElsewhere && uses('action="/_/send"')) found.push('forms');
  // A topic is started on the site's own server only (ADR 0120 d2): no service elsewhere answers it.
  if ((!(options.commentsElsewhere ?? options.formsElsewhere) && uses('action="/_/comment"')) || uses('action="/_/topic"')) found.push('comments');
  if (uses('action="/_/search"')) found.push('search');
  if (uses('<meta name="uhlaka-locked"')) found.push('locked');
  if (uses('<meta name="uhlaka-members"')) found.push('members');
  // A block for some visitors (ADR 0107 d6): a static host knows nobody, so it is left out there.
  if (pages.some((page) => /<!--uhlaka:who \S+ (?!-)/.test(page))) found.push('who');
  if (options.routes) found.push('extensions');
  // Statistics are counted by the server (ADR 0053 d5): said once the site has some.
  if (options.stats) found.push('stats');
  // The home page opened in the visitor's language needs a server to read the browser (ADR 0071 d5).
  if (options.visitorLanguage) found.push('language');
  // A closed site (ADR 0139 d7): a static host gets the closed page alone, and nobody gets in with the link.
  if (files.has('_closed.html')) found.push('closed');
  // A section moved or an address gone (ADR 0142 d5) is only in the lists Cloudflare, Netlify and Apache read: no small page says it.
  const listed = files.get('.htaccess');
  if (typeof listed === 'string' && /^(RedirectMatch|Redirect gone)/m.test(listed)) found.push('redirects');
  return found;
}

/**
 * The same list, said where each is chosen in the admin of a static site
 * (ADR 0086 d7): the blocks a static host cannot answer, by type, and the
 * other places (a page's password, members only, Statistics, a type's
 * comments, the header's search). One list, so the editor, the check before
 * uploading and the export never disagree.
 */
export const SERVER_BLOCKS: Readonly<Record<string, ServerOnly>> = { form: 'forms', search: 'search', community: 'comments' };

/** What a block of this type needs a server for, on a static site; null when a static host shows it whole. A form service elsewhere answers forms. */
export function serverBlock(type: string, options: { formsElsewhere?: boolean } = {}): ServerOnly | null {
  const need = Object.hasOwn(SERVER_BLOCKS, type) ? (SERVER_BLOCKS[type] ?? null) : null;
  return need === 'forms' && options.formsElsewhere ? null : need;
}

import { DOCUMENTS_PREFIX, LONG_TITLE, type Redirect, type RedirectProblem, redirectProblems } from '../core/index.ts';

const LINK = /<a\b[^>]*?\shref="([^"]*)"/g;
const IMAGE = /<img\b[^>]*>/g;
const ATTRIBUTE = (name: string) => new RegExp(`\\s${name}="([^"]*)"`);

const unescape = (text: string): string => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The address a file is served at: `about/index.html` is `/about/`. */
export const addressOf = (file: string): string => `/${file.replace(/(^|\/)index\.html$/, '$1')}`;

/** Whether one of the files answers an address. */
export function answers(files: Map<string, unknown>, href: string): boolean {
  let path = href.split(/[?#]/)[0] ?? href;
  try {
    path = decodeURI(path);
  } catch {
    return false;
  }
  if (path.endsWith('/')) return files.has(`${path.slice(1)}index.html`);
  return files.has(path.slice(1)) || files.has(`${path.slice(1)}/index.html`);
}

function add<T extends string>(map: Map<string, Set<string>>, key: T, where: string): void {
  const at = map.get(key) ?? new Set<string>();
  at.add(where);
  map.set(key, at);
}

export function checkSite(files: Map<string, string | Uint8Array>): SiteCheck {
  const broken = new Map<string, Set<string>>();
  const unnamed = new Map<string, Set<string>>();
  for (const [file, contents] of files) {
    if (!file.endsWith('.html') || typeof contents !== 'string') continue;
    const page = addressOf(file);
    for (const [, raw = ''] of contents.matchAll(LINK)) {
      const href = unescape(raw);
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      // The same address with another part after it is the same address.
      if (!answers(files, href)) add(broken, href.split(/[?#]/)[0] ?? href, page);
    }
    for (const [tag] of contents.matchAll(IMAGE)) {
      const alt = tag.match(ATTRIBUTE('alt'))?.[1] ?? '';
      // A picture beside words that already say the same (a card's cover, a face beside a name) is marked as decoration.
      if (alt.trim() || tag.match(ATTRIBUTE('role'))?.[1] === 'presentation') continue;
      add(unnamed, unescape(tag.match(ATTRIBUTE('src'))?.[1] ?? ''), page);
    }
  }
  const sorted = (map: Map<string, Set<string>>) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, at]) => [key, [...at].sort()] as const);
  return {
    broken: sorted(broken).map(([href, from]) => ({ href, from })),
    unnamed: sorted(unnamed).map(([src, on]) => ({ src, on })),
  };
}

/** Words a link should never say alone: they tell a screen reader's list of links nothing. English first, then the other interface languages. */
const VAGUE = new Set(['here', 'click here', 'click', 'more', 'read more', 'learn more', 'this', 'link', 'this link', 'aici', 'click aici', 'apasă aici', 'mai mult', 'citește mai mult', 'află mai mult', 'ici', 'cliquez ici', 'en savoir plus', 'aquí', 'haz clic aquí', 'leer más', 'más', 'aqui', 'clique aqui', 'saiba mais', 'leia mais', 'qui', 'clicca qui', 'scopri di più', 'leggi di più']);
/** Whether a link's words say nothing of where it leads. */
export const isVague = (said: string): boolean => VAGUE.has(said.toLowerCase().replace(/[.…:!»›→]+$/u, '').trim());
const MAIN = /<main[^>]*>([\s\S]*?)<\/main>/;
const HEADING = /<h([1-6])\b/g;
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/g;
const words = (html: string): string => unescape(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/**
 * What the owner wrote that makes a page harder to use (ADR 0132 d4), read
 * from the `<main>` of each page as an export writes it: headings, and the
 * words of links. Old addresses and the later pages of a list are left out.
 */
export function checkAccess(files: Map<string, string | Uint8Array>): AccessProblem[] {
  const found = new Map<string, Set<string>>();
  for (const [file, contents] of files) {
    if (!file.endsWith('.html') || typeof contents !== 'string' || contents.includes('http-equiv="refresh"')) continue;
    const page = addressOf(file);
    if (/\/page\/\d+\/$/.test(page)) continue;
    const main = MAIN.exec(contents)?.[1] ?? '';
    if (!main.trim()) continue;
    const levels = [...main.matchAll(HEADING)].map((m) => Number(m[1]));
    let last = 1;
    for (const level of levels) {
      if (level > last + 1) add(found, `skipped\nh${last} → h${level}`, page);
      last = level;
    }
    for (const [, attributes = '', inside = ''] of main.matchAll(ANCHOR)) {
      if (/\saria-(label|labelledby)="[^"]+"/.test(attributes) || /\saria-hidden="true"/.test(attributes)) continue;
      const said = words(inside);
      const alt = [...inside.matchAll(/<img\b[^>]*\salt="([^"]+)"/g)].map((m) => m[1]).join(' ').trim();
      if (!said && !alt) add(found, 'empty\n', page);
      else if (isVague(said)) add(found, `vague\n${said}`, page);
    }
  }
  return [...found]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, at]) => {
      const [problem, text] = key.split('\n') as [AccessProblem['problem'], string];
      return { problem, pages: [...at].sort(), ...(text ? { text } : {}) };
    });
}

const TITLE = /<title>([^<]*)<\/title>/;
const LANG = /<html lang="([^"]*)"/;

/**
 * The pages' titles as search engines read them (ADR 0050 d5). Old addresses,
 * pages behind a password and the later pages of a list are not counted:
 * those are never results of their own.
 */
export function checkSeo(files: Map<string, string | Uint8Array>): SeoProblem[] {
  const titles = new Map<string, string[]>();
  const found: SeoProblem[] = [];
  for (const [file, contents] of files) {
    if (!file.endsWith('index.html') || typeof contents !== 'string' || contents.includes('http-equiv="refresh"') || contents.includes('<meta name="uhlaka-locked"') || contents.includes('<meta name="uhlaka-members"')) continue;
    const page = addressOf(file);
    if (contents.includes('<meta name="robots" content="noindex">')) {
      if (page === '/') found.push({ problem: 'hidden', pages: [page] });
      continue;
    }
    if (/\/page\/\d+\/$/.test(page)) continue;
    const title = unescape(TITLE.exec(contents)?.[1] ?? '');
    // The same title in two languages is two titles: each language's home is named after the site.
    const key = `${LANG.exec(contents)?.[1] ?? ''}\n${title}`;
    if (title) titles.set(key, [...(titles.get(key) ?? []), page]);
  }
  // The owner's lines in robots.txt that shut the whole site to every search engine, or to Google's or Bing's.
  if (robotsShutsAll(files.get('robots.txt'))) found.push({ problem: 'blocked', pages: ['/robots.txt'] });
  for (const [key, pages] of [...titles].sort(([a], [b]) => a.localeCompare(b))) {
    const title = key.slice(key.indexOf('\n') + 1);
    if (title.length > LONG_TITLE) found.push({ problem: 'long', pages: pages.sort(), title });
    if (pages.length > 1) found.push({ problem: 'duplicate', pages: pages.sort(), title });
  }
  return found;
}

function robotsShutsAll(robots: string | Uint8Array | undefined): boolean {
  if (typeof robots !== 'string') return false;
  let agents: string[] = [];
  let reading = false;
  for (const line of robots.split('\n')) {
    const [name = '', ...rest] = line.split(':');
    const key = name.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (key === 'user-agent') {
      // A run of user-agent lines names one group.
      agents = reading ? [value.toLowerCase()] : [...agents, value.toLowerCase()];
      reading = false;
    } else if (key === 'disallow' || key === 'allow') {
      reading = true;
      if (key === 'disallow' && value === '/' && agents.some((a) => a === '*' || a.startsWith('googlebot') || a.startsWith('bingbot'))) return true;
    }
  }
  return false;
}

/** What is wrong with the redirects, against the pages the export wrote (its own redirect pages are not pages). */
export function checkRedirects(files: Map<string, string | Uint8Array>, redirects: readonly Redirect[]): RedirectProblem[] {
  const answered = new Set<string>();
  for (const [file, contents] of files) {
    if (file.endsWith('.html') && typeof contents === 'string' && !contents.includes('http-equiv="refresh"')) answered.add(addressOf(file));
    // A document's fixed address is answered by the server; the build keeps its mark there (ADR 0169 d3, d11).
    else if (file.startsWith(DOCUMENTS_PREFIX.slice(1))) answered.add(`/${file}`);
  }
  return redirectProblems(redirects, answered);
}

const STATIC: Record<ServerOnly, string> = {
  forms: 'the contact forms have nowhere to send (choose where messages go in Settings → Forms)',
  comments: 'comments cannot be sent (they need a Uhlaka form service, set in Settings → Forms)',
  search: 'the search field finds nothing',
  locked: 'the pages behind a password cannot be opened',
  members: 'the pages for members cannot be opened',
  who: 'the blocks for visitors signed in, or for members, are left out, and dates are decided when the site is exported',
  extensions: 'the addresses extensions answer at, under /_/x/, do not exist',
  stats: 'visits are no longer counted in Statistics',
  language: 'the home page opens in the main language for everyone, whatever the browser asks for',
  closed: 'the site is closed: the export holds only the closed page, nobody gets in with the link, and it does not open by itself',
  redirects: 'the redirects of whole sections and the addresses gone work only on a host that reads _redirects (Cloudflare, Netlify) or .htaccess (Apache)',
};

const SAID: Record<RedirectProblem['problem'], string> = {
  loop: 'comes back to itself',
  chain: 'leads to another old address; point it straight at the new one',
  missing: 'leads to an address the site does not have',
  shadowed: 'is never followed: a page lives at the old address',
};

const ACCESS: Record<AccessProblem['problem'], string> = {
  skipped: 'skips a heading level ({text}); go one level down at a time',
  vague: 'has a link that says only "{text}"; say where it leads',
  empty: 'has a link with no words, and no picture that says where it leads',
  contrast: 'has a block whose own colours read at {text} : 1; text needs 4.5 : 1',
};

const SEO: Record<SeoProblem['problem'], string> = {
  long: `the title "{title}" is longer than ${LONG_TITLE} letters; search engines cut it`,
  duplicate: 'share the title "{title}"; give each its own',
  hidden: 'the home page is hidden from search engines',
  blocked: 'the lines added in Settings shut the whole site to search engines (Disallow: /)',
};

/** The findings in plain lines, for the command line. */
export function describeCheck(check: SiteCheck): { problems: string[]; warnings: string[] } {
  const pages = (list: readonly string[]): string => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', '));
  return {
    problems: check.broken.map((b) => `${b.href} does not exist; linked from ${pages(b.from)}`),
    warnings: [
      ...check.unnamed.map((u) => `${u.src} has no description, on ${pages(u.on)}`),
      ...(check.redirects ?? []).map((r) => `the redirect from ${r.from} to ${r.to} ${SAID[r.problem]}`),
      ...(check.server ?? []).map((what) => `on a static host, ${STATIC[what]}`),
      ...(check.seo ?? []).map((s) => `${pages(s.pages)}: ${SEO[s.problem].replace('{title}', () => s.title ?? '')}`),
      ...(check.access ?? []).map((a) => `${pages(a.pages)} ${ACCESS[a.problem].replace('{text}', () => a.text ?? '')}`),
      ...(check.untranslated ?? []).map((u) => `/${u.slug}/ shows ${u.missing === 1 ? '1 text' : `${u.missing} texts`} in the main language, not translated into ${u.language}`),
    ],
  };
}
