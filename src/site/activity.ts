/**
 * The activity log (ADR 0106 d2): what a change made through the admin's
 * calls is written down as. Every write that succeeds is one line: what part
 * of the site (`area`), what was done to it (`verb`), and what it was done to
 * (`target`: an address, a name), read from the call itself. The admin says
 * each area and verb in the person's language; an area it has no word for
 * is shown as it is.
 *
 * Signing in and out, and the account changes the server makes itself
 * (two-factor, passkeys, sessions), are written by `accounts.ts` with their
 * own actions, listed in `ACCOUNT_ACTIONS`; so is a key paused or resumed
 * (ADR 0108 d3), by the server's keys calls.
 */

/** What the account side writes, beside `area.verb`. */
export const ACCOUNT_ACTIONS = [
  'signed-in',
  'sign-in-failed',
  'signed-out',
  'two-factor.on',
  'two-factor.off',
  'two-factor.codes',
  'passkey.added',
  'passkey.removed',
  'sessions.ended',
  'second-factor.required',
  'second-factor.optional',
  'key.paused',
  'key.resumed',
] as const;

/** Calls that change nothing worth a line: a heartbeat, a preview, a test, a plan. */
const QUIET = new Set(['/api/editing', '/api/render', '/api/check', '/api/import/plan', '/api/import/site', '/api/upload/test', '/api/upload/storage-test', '/api/preview', '/api/mail/test', '/api/locks', '/api/columns', '/api/lists', '/api/state', '/api/site-draft', '/api/site-draft/page', '/api/proposals/link']);
/** Calls written by `accounts.ts` itself, with more to say than the call does. */
const WRITTEN_ELSEWHERE = ['/api/me/two-factor', '/api/me/passkeys', '/api/me/sessions', '/api/users/two-factor', '/api/users/sign-out', '/api/users/second-factor', '/api/keys/pause'];

/**
 * The areas the admin has words for; anything else is shown by its address.
 * `search-console` names only lines written before it became an extension (ADR 0129).
 */
export const AREAS = ['page', 'entry', 'section', 'template', 'media', 'settings', 'style', 'theme', 'fonts', 'forms', 'redirects', 'seo', 'search-console', 'messages', 'comments', 'schedule', 'translation', 'review', 'notes', 'shop', 'visitors', 'audiences', 'mail', 'performance', 'upload', 'backups', 'import', 'export', 'extensions', 'keys', 'webhooks', 'people', 'profile', 'proposal'] as const;
export const VERBS = ['saved', 'published', 'removed', 'done'] as const;

const AREA_OF: [string, string][] = [
  ['/api/fonts', 'fonts'],
  ['/api/style', 'style'],
  // Before ADR 0121: the old address, and the lines it left in the log, say `theme`.
  ['/api/theme', 'style'],
  ['/api/site', 'settings'],
  ['/api/forms', 'forms'],
  ['/api/redirects', 'redirects'],
  ['/api/not-found', 'redirects'],
  ['/api/seo', 'seo'],
  ['/api/proposals', 'proposal'],
  ['/api/messages', 'messages'],
  ['/api/comments', 'comments'],
  ['/api/trash', 'trash'],
  ['/api/conversations', 'comments'],
  ['/api/schedule', 'schedule'],
  ['/api/translate', 'translation'],
  ['/api/split', 'translation'],
  ['/api/review', 'review'],
  ['/api/notes', 'notes'],
  ['/api/shop', 'shop'],
  ['/api/visitors', 'visitors'],
  ['/api/audiences', 'audiences'],
  ['/api/mail', 'mail'],
  ['/api/performance', 'performance'],
  ['/api/upload', 'upload'],
  ['/api/backups', 'backups'],
  ['/api/import', 'import'],
  ['/api/site-draft', 'import'],
  ['/api/export', 'export'],
  ['/api/extensions', 'extensions'],
  ['/api/stats/install', 'extensions'],
  ['/api/keys', 'keys'],
  ['/api/webhooks', 'webhooks'],
  ['/api/users', 'people'],
  ['/api/me', 'profile'],
  ['/api/media', 'media'],
  ['/api/move', 'page'],
];

const kindArea = (kind: unknown): string => {
  if (kind === undefined || kind === '' || kind === 'page') return 'page';
  if (kind === 'section' || kind === 'sections') return 'section';
  if (typeof kind === 'string' && kind.startsWith('template')) return 'template';
  return 'entry';
};

const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, 200) : '');

/**
 * What a call is written down as, or null when it is not: a read, a quiet
 * call, or one `accounts.ts` writes itself. `path` is the admin's own (under
 * `/api/`), or the public API's (`/api/v1/…`).
 */
export function describe(method: string, url: URL, body: Record<string, unknown> | null): { action: string; target: string } | null {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  const path = url.pathname;
  if (QUIET.has(path) || WRITTEN_ELSEWHERE.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  const query = url.searchParams;
  const kind = body?.kind ?? query.get('kind') ?? undefined;
  const publishing = path.endsWith('/publish');
  const verb = publishing ? 'published' : method === 'PUT' ? 'saved' : method === 'DELETE' ? 'removed' : 'done';
  let area = '';
  const inner = (key: string): string => {
    const value = body?.[key];
    return value && typeof value === 'object' ? text((value as Record<string, unknown>).slug) : '';
  };
  let target = text(body?.slug) || inner('page') || inner('entry') || text(query.get('slug'));
  const typed = /^\/api\/v1\/types\/([^/]+)\/entry/.exec(path);
  // A proposal accepted is on the site at once (ADR 0166); the rest of what is done with one changes nothing there.
  if (path === '/api/proposals/accept') return { action: 'proposal.published', target: text(body?.id) };
  if (path.startsWith('/api/v1/proposals')) return { action: 'proposal.done', target: text(body?.title) || text(path.split('/')[4]) };
  if (path.startsWith('/api/v1/page') || (path === '/api/move')) area = 'page';
  else if (typed) area = 'entry', (target = target ? `${decodeURIComponent(typed[1] as string)}/${target}` : decodeURIComponent(typed[1] as string));
  else if (path === '/api/notes' || path === '/api/v1/notes') area = 'notes';
  else if (path.startsWith('/api/v1/media')) area = 'media', (target = text(query.get('label')));
  // Fixed from "Ready to publish" (ADR 0162 d4): said as what it changed.
  else if (path === '/api/check/fix') {
    area = body?.fix === 'redirect' ? 'redirects' : body?.fix === 'describe' ? 'media' : body?.fix === 'title' ? 'seo' : 'page';
    if (!target) target = text(body?.from) || text(body?.src);
  } else if (path === '/api/page' || path === '/api/publish') {
    area = kindArea(kind);
    if (area === 'entry' && typeof kind === 'string' && target) target = `${kind}/${target}`;
  } else area = AREA_OF.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1] ?? path.replace(/^\/api\//, '').split('/')[0] ?? '';
  if (!area) return null;
  // A note is told by the page it is on, never by its id, which says nothing.
  if (!target && area !== 'notes') target = text(body?.name) || text(body?.email) || text(body?.code) || text(query.get('name')) || text(query.get('id')) || text(query.get('code')) || text(body?.id);
  if (area === 'extensions' && !target) target = path.split('/')[3] ?? '';
  return { action: `${area}.${verb}`, target };
}

/** A browser's user-agent said in a few words: "Firefox on Windows". Nothing more is kept of it. */
export function agentName(agent: string): string {
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : /curl\//.test(agent) ? 'curl' : '';
  const system = /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS X|Macintosh/.test(agent) ? 'macOS' : /CrOS/.test(agent) ? 'ChromeOS' : /Linux/.test(agent) ? 'Linux' : '';
  if (browser && system) return `${browser} · ${system}`;
  return browser || system || agent.slice(0, 60);
}
