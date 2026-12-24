/**
 * The public API, version 1 (ADR 0101).
 *
 * `/api/v1/` is what another program may rely on: a site's front end of its
 * own, a script, an app, an AI agent. The admin's own calls under `/api/`
 * change with the admin and promise nothing; these keep their shape for as
 * long as `v1` is in the address.
 *
 * What is published is read by anyone, as the site shows it to anyone: a
 * page behind a password or kept for some visitors is left out. Everything
 * else asks for a key (`Authorization: Bearer uhk_…`), which acts as the
 * person who made it, with no more than their role and no more than the key
 * was given (d2, d3). A write goes through the admin's own calls, so it is
 * cleaned and checked exactly as the builder's is (d5). A session cookie is
 * never read here: a page of another site cannot act as someone signed in.
 */
import { type Block, blocksForEveryone, cleanListWhere, type ContentType, keepWords, POSTS_TYPE, type Post, withoutRightAnswers, type Words } from '../core/index.ts';
import { API_KEY_PREFIX, type ApiKey, ENDED, keyEnded, type Scope } from './api-keys.ts';
import { ADDRESS_LIMIT, type Counted, KEY_LIMIT, type LimitedBy, tooMany, WRITE_LIMIT } from './api-limits.ts';
import { PROPOSED_SETTINGS, proposalNow, ProposalProblem, type Proposals, type Proposer } from './proposals.ts';
import type { Store, User } from './store.ts';

export const API_V1 = '/api/v1';

/** How many entries a list gives at once, unless asked for fewer; and the most it gives. */
const LIST_DEFAULT = 50;
/** The most lines of the activity log one call gives (ADR 0108 d2). */
const ACTIVITY_MAX = 200;
const LIST_MAX = 200;

interface Param {
  name: string;
  in: 'query' | 'path';
  required?: boolean;
  description: string;
  type?: 'string' | 'integer' | 'boolean';
}

/** One call of the API: what the description says of it, and what it needs. */
interface Route {
  method: 'GET' | 'PUT' | 'POST';
  /** As OpenAPI writes it, `{type}` for a part of the address. */
  path: string;
  summary: string;
  description?: string;
  tag: 'Site' | 'Pages' | 'Proposals' | 'Entries' | 'Media' | 'Notes' | 'Keys' | 'Activity';
  /** What the key must be allowed; `open` for what anyone reads, `key` for any key at all. */
  needs: 'open' | 'key' | Scope;
  params?: Param[];
  /** The body it takes, described. */
  body?: { description: string; example: unknown; binary?: true };
  /** The answer, described. */
  answer: { description: string; example: unknown };
}

const PREVIEW: Param = { name: 'preview', in: 'query', description: 'A preview token, as the admin\'s preview link carries it (`{token}` in the front end\'s preview address): the draft of that one page or entry, without a key, for 7 days.' };
const DRAFT: Param = { name: 'draft', in: 'query', type: 'boolean', description: 'The draft, as it is being written, with its `revision`: needs a key that may `read`.' };
const TYPE: Param = { name: 'type', in: 'path', required: true, description: 'The content type\'s id, as `GET /types` lists it.' };
const SLUG = (what: string): Param => ({ name: 'slug', in: 'query', required: true, description: `The ${what}'s address without its slashes: \`about\`, \`ro/despre\`; the home page is the empty one.` });

const PROPOSAL: Param = { name: 'proposal', in: 'query', description: 'A proposal\'s id (ADR 0166): the pages as that proposal has them. Needs a key that may `read`.' };
const PROPOSAL_ID: Param = { name: 'id', in: 'path', required: true, description: 'The proposal\'s id, as `GET /proposals` lists it.' };

const PAGE_EXAMPLE = { slug: 'about', title: 'About us', description: 'Who we are.', inMenu: true, blocks: [{ type: 'hero', content: { title: 'About us' } }] };
const ENTRY_EXAMPLE = { slug: 'first-post', title: 'First post', date: '2026-12-02', description: '', excerpt: '', cover: null, categories: [], tags: [], fields: {}, blocks: [] };

const PROPOSAL_EXAMPLE = { id: '5f0c…', title: 'A clearer menu', note: 'Services in one page, a shorter menu.', state: 'open', answer: '', updatedAt: '2026-12-23T10:00:00.000Z', changes: [{ what: 'page:services', kind: 'page', name: 'services', title: 'Services', how: 'new' }, { what: 'site:menu', kind: 'setting', name: 'menu', title: '', how: 'changed' }], preview: 'https://example.com/_/preview/…/', previewUntil: '2026-12-30T10:00:00.000Z' };
const NOTE_EXAMPLE = {
  id: '5f0c…', kind: 'page', slug: 'about', block: 'b7Kq2', language: '', by: { id: 'u1', name: 'Ana' }, for: { id: 'u2', name: 'Mihai' }, text: 'Is this price still right?', at: '2026-12-22T10:00:00.000Z',
  edited: false, mine: false, removable: false, done: null, settles: true, waits: true, answers: [],
};

/** Every call, in the order the description lists them. The handler below answers these and no other. */
export const ROUTES: readonly Route[] = [
  { method: 'GET', path: '/site', tag: 'Site', needs: 'open', summary: 'The site: its name, address, languages and content types', answer: { description: 'The site.', example: { name: 'Example', url: 'https://example.com', language: 'en', languages: [], types: [{ id: 'posts', name: 'Posts', singular: 'Post', path: 'blog' }], version: '0.1.0' } } },
  { method: 'GET', path: '/me', tag: 'Keys', needs: 'key', summary: 'Who the key acts as, and what it may do', answer: { description: 'The key and its person.', example: { name: 'Ana', role: 'editor', key: { id: 'k3Yq…', name: 'My front end', scopes: ['read'], review: false } } } },
  { method: 'GET', path: '/pages', tag: 'Pages', needs: 'open', summary: 'Every published page, in menu order', params: [DRAFT, PROPOSAL], answer: { description: 'The pages, without their blocks.', example: { pages: [{ slug: 'about', title: 'About us', description: 'Who we are.', language: 'en', of: 'about', inMenu: true }] } } },
  { method: 'GET', path: '/page', tag: 'Pages', needs: 'open', summary: 'One page, as published', params: [SLUG('page'), DRAFT, PROPOSAL, PREVIEW], answer: { description: 'The page, with its blocks (`docs/content-schema.json`, `$defs/page`).', example: { page: PAGE_EXAMPLE } } },
  {
    method: 'PUT',
    path: '/page',
    tag: 'Pages',
    needs: 'write',
    summary: 'Write a page\'s draft; a new address makes a new page',
    description:
      'Cleaned as the builder\'s save is. Send the `revision` you read to be told (409) when someone saved after you; send it with `keepTheirs: true` to save over theirs, which is kept among the page\'s versions first. Send `create: true` to be told (409) when the address is taken, instead of writing over that page. A page in another language is written at its own address, and its words are kept with the page it is of; `translation: { of, language }` names it when its own address is being changed. Publishing is a call of its own.',
    body: { description: 'The page, the revision it was read at, and the choices above.', example: { page: PAGE_EXAMPLE, revision: '2026-12-02T10:00:00.000Z' } },
    answer: { description: 'The draft as kept, what was cleaned away, and its new revision.', example: { page: PAGE_EXAMPLE, issues: [], revision: '2026-12-02T10:01:00.000Z' } },
  },
  { method: 'POST', path: '/page/publish', tag: 'Pages', needs: 'publish', summary: 'Publish a page\'s draft', body: { description: 'The page\'s address.', example: { slug: 'about' } }, answer: { description: 'Done.', example: { published: true } } },
  { method: 'GET', path: '/proposals', tag: 'Proposals', needs: 'read', summary: 'The proposals, newest first, each with what it changes', description: 'A proposal (ADR 0166) holds changes to several pages, the menu, the header, the footer and the style, kept apart from the site until the owner accepts them all at once. Only a key of the owner or of an editor may use them; a key that sends for review sees the ones it made.', answer: { description: 'The proposals.', example: { proposals: [{ id: PROPOSAL_EXAMPLE.id, title: PROPOSAL_EXAMPLE.title, state: 'sent', changes: PROPOSAL_EXAMPLE.changes }] } } },
  { method: 'POST', path: '/proposals', tag: 'Proposals', needs: 'write', summary: 'Start a proposal', description: 'Nothing on the site changes, not even a draft, until the owner accepts it in the admin. A key that sends for review may start one too.', body: { description: 'Its name, and what it is for.', example: { title: PROPOSAL_EXAMPLE.title, note: PROPOSAL_EXAMPLE.note } }, answer: { description: 'The proposal, with the address that previews it.', example: { proposal: PROPOSAL_EXAMPLE } } },
  { method: 'GET', path: '/proposals/{id}', tag: 'Proposals', needs: 'read', summary: 'One proposal: what it changes, and the menu, the header, the footer and the style as it has them', params: [PROPOSAL_ID], answer: { description: 'The proposal; `preview` opens the whole site as it would be, for 7 days, without an account.', example: { proposal: PROPOSAL_EXAMPLE, settings: { menu: null, footer: '© Example' }, style: { name: 'Clear' } } } },
  { method: 'PUT', path: '/proposals/{id}', tag: 'Proposals', needs: 'write', summary: 'Propose the menu, the header, the footer or the style; or name the proposal', description: `\`settings\` takes only what is given, among ${PROPOSED_SETTINGS.map((name) => `\`${name}\``).join(', ')}; \`style\` is a whole style document. Pages are written with \`PUT /proposals/{id}/page\`.`, params: [PROPOSAL_ID], body: { description: 'What to change of `title`, `note`, `settings` and `style`.', example: { settings: { footer: '© Example' } } }, answer: { description: 'The proposal as `GET` gives it.', example: { proposal: PROPOSAL_EXAMPLE } } },
  { method: 'PUT', path: '/proposals/{id}/page', tag: 'Proposals', needs: 'write', summary: 'Propose a page: changed, new, or taken away', description: 'Taken as `PUT /page` takes it, with the same `revision`, `keepTheirs`, `create` and `translation`; read it first with `GET /page?proposal=`. With `remove: true`, the page at `slug` is proposed to be taken away.', params: [PROPOSAL_ID], body: { description: 'The page, and the revision it was read at.', example: { page: PAGE_EXAMPLE, revision: '2026-12-02T10:00:00.000Z' } }, answer: { description: 'The page as the proposal keeps it, what was cleaned away, and its new revision.', example: { page: PAGE_EXAMPLE, issues: [], revision: '2026-12-02T10:01:00.000Z' } } },
  { method: 'POST', path: '/proposals/{id}/send', tag: 'Proposals', needs: 'write', summary: 'Send a proposal to the owner', description: 'The owner sees it in the admin and accepts or refuses it there; no call of this API does. A refused one says why in `answer`; change it and send it again.', params: [PROPOSAL_ID], body: { description: 'What the owner is told, when it is not what the proposal already says.', example: { note: PROPOSAL_EXAMPLE.note } }, answer: { description: 'The proposal, sent.', example: { proposal: { ...PROPOSAL_EXAMPLE, state: 'sent' } } } },
  { method: 'GET', path: '/types/{type}/entries', tag: 'Entries', needs: 'open', summary: 'A type\'s published entries, in the order its list shows them', description: 'Kept by `where` and ordered by `order` (ADR 0109 d3), answered from the table of field values: `where=price:from:10;kind:is:Talk` (a field, then `is`, `not`, `from`, `to`, `set` or `empty`, then a value; at most three, all must hold), `order=start` or `order=-price` (largest, latest or last first). Text and choices are compared without minding case or accents; a day is written `YYYY-MM-DD`, yes or no as `yes` and `no`, a linked entry by its address.', params: [TYPE, { name: 'where', in: 'query', type: 'string', description: 'Conditions, `field:op:value`, separated by `;`.' }, { name: 'order', in: 'query', type: 'string', description: 'The field to order by; `-` before it for the other way.' }, { name: 'limit', in: 'query', type: 'integer', description: `How many, at most ${LIST_MAX}; ${LIST_DEFAULT} unless said.` }, { name: 'offset', in: 'query', type: 'integer', description: 'How many to skip.' }, DRAFT], answer: { description: 'The entries, with how many there are in all.', example: { entries: [ENTRY_EXAMPLE], total: 1 } } },
  { method: 'GET', path: '/types/{type}/entry', tag: 'Entries', needs: 'open', summary: 'One entry, as published', params: [TYPE, SLUG('entry'), DRAFT, PREVIEW], answer: { description: 'The entry.', example: { entry: ENTRY_EXAMPLE } } },
  {
    method: 'PUT',
    path: '/types/{type}/entry',
    tag: 'Entries',
    needs: 'write',
    summary: 'Write an entry\'s draft; a new address makes a new entry',
    description:
      'Cleaned as the builder\'s save is. A key that sends for review sends the entry for review after each write. As for a page: `revision` (409 when someone saved after you), `keepTheirs: true`, `create: true`, and an entry in another language written at its own address (`translation: { of, language }` names it outright).',
    params: [TYPE],
    body: { description: 'The entry, and the revision it was read at.', example: { entry: ENTRY_EXAMPLE, revision: '2026-12-02T10:00:00.000Z' } },
    answer: { description: 'The draft as kept, what was cleaned away, its new revision, and whether it waits for review.', example: { entry: ENTRY_EXAMPLE, issues: [], revision: '2026-12-02T10:01:00.000Z', review: false } },
  },
  { method: 'POST', path: '/types/{type}/entry/publish', tag: 'Entries', needs: 'publish', summary: 'Publish an entry\'s draft', params: [TYPE], body: { description: 'The entry\'s address.', example: { slug: 'first-post' } }, answer: { description: 'Done.', example: { published: true } } },
  {
    method: 'GET',
    path: '/notes',
    tag: 'Notes',
    needs: 'read',
    summary: 'The notes colleagues left on pages and entries',
    description:
      'What the people of the admin say to each other about a draft (ADR 0160); visitors never see it. With `kind` and `slug`, every conversation on that page or entry, done ones too; without them, every open one. `block` is the id of the block a note is about, as the draft gives it. `waits` says it waits for the key\'s person.',
    params: [
      { name: 'kind', in: 'query', description: '`page`, or a content type\'s id.' },
      { name: 'slug', in: 'query', description: 'The page\'s or entry\'s address without its slashes; the home page is the empty one.' },
    ],
    answer: { description: 'The conversations, oldest first, each with its answers, and how many wait for the key\'s person.', example: { notes: [NOTE_EXAMPLE], waiting: 1 } },
  },
  {
    method: 'POST',
    path: '/notes',
    tag: 'Notes',
    needs: 'write',
    summary: 'Leave a note, or answer one',
    description: 'A note is on a page or an entry (`kind`, `slug`), on one of its blocks with `block`, and for one person with `for` (their id). With `parent`, the `id` of a note, it answers that one, and opens it again when it was done. It is shown with the key\'s name beside the person\'s.',
    body: { description: 'The note.', example: { kind: 'page', slug: 'about', block: 'b7Kq2', text: 'Is this price still right?' } },
    answer: { description: 'The conversations on that page as they are now, and the new note\'s `id`.', example: { id: '5f0c…', notes: [NOTE_EXAMPLE], waiting: 0 } },
  },
  {
    method: 'PUT',
    path: '/notes',
    tag: 'Notes',
    needs: 'write',
    summary: 'Mark a note done, open it again, or change its words',
    description: '`done` for the note that starts a conversation; `text` only for a note the key\'s person wrote.',
    body: { description: 'The note\'s `id`, and `done` or `text`.', example: { id: '5f0c…', done: true } },
    answer: { description: 'The conversations on that page as they are now.', example: { notes: [], waiting: 0 } },
  },
  {
    method: 'GET',
    path: '/activity',
    tag: 'Activity',
    needs: 'activity',
    summary: 'The activity log: who did what, newest first',
    description:
      'Every change made in the admin or through this API, and every sign-in, a page at a time (ADR 0108 d2). Only a key of the site\'s owner may read it; a key that sends for review may too, as it only reads. The address each person came from is not given.',
    params: [
      { name: 'limit', in: 'query', type: 'integer', description: `How many, at most ${ACTIVITY_MAX}; ${LIST_DEFAULT} unless said.` },
      { name: 'before', in: 'query', description: 'A line\'s `id`: the lines before it, for the next page (`next` in the answer).' },
      { name: 'user', in: 'query', description: 'One person\'s lines, by their id (`userId` in a line).' },
      { name: 'key', in: 'query', description: 'The lines written with one key, by its name (`via` in a line).' },
    ],
    answer: {
      description: 'The lines, and the `before` of the next page when there may be more.',
      example: { activity: [{ id: '2026-12-04T10:00:00.000Z-000000001-a1b2c3', at: '2026-12-04T10:00:00.000Z', userId: 'u1', who: 'Ana', action: 'page.published', target: 'about', via: 'Claude Code' }], next: '2026-12-04T10:00:00.000Z-000000001-a1b2c3' },
    },
  },
  { method: 'GET', path: '/media', tag: 'Media', needs: 'read', summary: 'The media library', answer: { description: 'Every file, newest first.', example: { media: [{ name: '3f2e….webp', label: 'Team', src: '/media/3f2e….webp', size: 48211 }] } } },
  {
    method: 'POST',
    path: '/media',
    tag: 'Media',
    needs: 'media',
    summary: 'Add a file to the media library',
    description: 'The body is the file itself; what it is, is read from its bytes. A picture is given its sizes by the server.',
    params: [{ name: 'label', in: 'query', description: 'What the library calls it.' }],
    body: { description: 'The file.', example: null, binary: true },
    answer: { description: 'The file as kept: put its `src` in a page.', example: { item: { name: '3f2e….webp', label: 'Team', src: '/media/3f2e….webp', size: 48211 } } },
  },
  {
    method: 'POST',
    path: '/media/edit',
    tag: 'Media',
    needs: 'media',
    summary: 'Edit a picture: crop, turn, flip, light and colour, an exact width',
    description:
      'The server draws the picture again (ADR 0149 d6) and keeps the result as a new picture beside it; the original is never changed. Everything is in the picture\'s own pixels as the library lists its `width` and `height`: `turns` (quarter turns clockwise, 0–3), `flipX`, `flipY`, `crop` (`x`, `y`, `width`, `height`, in the picture as turned), `tone` (`brightness`, `contrast`, `saturation`, `warmth` from -100 to 100, `filter` one of none, mono, sepia, vivid, warm, cool, fade, noir) and `width` (the result\'s width; its height follows; never larger). A PNG stays a PNG, the rest become WebP. An edit that changes nothing, a GIF, or a file that is not a picture is answered 400.',
    body: { description: 'The picture, by its name in the library, and what is done to it.', example: { name: '3f2e….jpg', edit: { turns: 1, crop: { x: 0, y: 0, width: 800, height: 800 }, width: 400, tone: { brightness: 10, contrast: 0, saturation: 0, warmth: 0, filter: 'none' } }, label: 'Team, square' } },
    answer: { description: 'The new picture: put its `src` in a page, or put it in the old one\'s place with `POST /media/replace`.', example: { item: { name: '9a1c….webp', label: 'Team, square', src: '/media/9a1c….webp', width: 400, height: 400 } } },
  },
  {
    method: 'POST',
    path: '/media/replace',
    tag: 'Media',
    needs: 'media',
    summary: 'Put one file in another\'s place everywhere it is used',
    description: 'Every page, entry, section, kept part and setting that shows or links to `name` shows `to` instead, drafts and what is published, at once (ADR 0144 d1). A picture is replaced by a picture, a file by one of its kind. Only a key of the owner or an editor may; the old file stays in the library.',
    body: { description: 'The file replaced, and the one put in its place, by their names in the library.', example: { name: '3f2e….jpg', to: '9a1c….webp' } },
    answer: { description: 'The places changed.', example: { places: ['Home', 'About us'] } },
  },
];

/** What the API needs from the server it is part of. */
export interface V1Options {
  store: Store;
  version: string;
  /** The admin's calls, made as a person: the same cleaning and the same checks as the builder's. */
  admin: (request: Request, url: URL, me: User, key?: ApiKey) => Promise<Response>;
  /** Whether people have accounts here, and so keys: only on a served admin (ADR 0022). */
  accounts: boolean;
  /** What a preview token opens (ADR 0098 d3), or null when it is not one or ran out. */
  previewed?: (token: string) => Promise<{ kind: string; slug: string } | null>;
  /** The admin's read of a draft, for a preview token: no person, only the one draft the token names. */
  draft?: (request: Request, url: URL) => Promise<Response>;
  /** Counts a call (ADR 0140): by its key, or by its address without one; null for what is not counted. */
  limit?: (call: { keyId?: string; address: string; write: boolean }) => Promise<Counted | null>;
  /** The proposals (ADR 0166): what is done with them, the link that shows one, and running a call inside one. */
  proposals?: {
    of: Proposals;
    /** The address that shows a proposal, and until when. */
    link: (id: string) => Promise<{ url: string; until: string }>;
    /** Written in the activity log once done, as every change is (ADR 0106 d2). */
    record: (request: Request, url: URL, me: User, key: ApiKey, run: () => Promise<Response>) => Promise<Response>;
    inside: (id: string, me: User, who: Omit<Proposer, 'userId'>, run: () => Promise<Response>) => Promise<Response>;
  };
  /** A call refused for being over its count, for the operator's numbers (ADR 0140 d5). */
  limited?: (by: LimitedBy) => void;
}

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
/** What a paused key is told (ADR 0108 d3), by the API and by MCP. */
export const PAUSED = 'this key is paused: a person of the site resumes it under Me → AI agents';

const answer = (data: unknown, status = 200, more: Record<string, string> = {}): Response => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, 'cache-control': 'no-store', ...more } });
const refused = (error: string, status: number): Response => answer({ error }, status);

/** The answers of the API, given the server's own calls. */
export function apiV1(options: V1Options) {
  const { store } = options;

  /** Who the request's key acts as; null for no key; a refusal for a key that is not one. */
  async function keyed(request: Request): Promise<{ user: User; key: ApiKey } | null | Response> {
    const given = request.headers.get('authorization') ?? '';
    if (!given) return null;
    const token = /^Bearer\s+(\S+)$/i.exec(given)?.[1] ?? '';
    if (!options.accounts) return refused('keys are for a site served with accounts (uhlaka serve --public)', 404);
    const found = token.startsWith(API_KEY_PREFIX) ? await store.apiKeyUser(token) : null;
    if (found?.key.pausedAt) return refused(PAUSED, 403);
    if (found && keyEnded(found.key)) return refused(ENDED, 401);
    return found ?? refused('this key is not one of the site\'s, or it was removed', 401);
  }

  /** Who the key acts as when it writes: a key that sends for review is a contributor, whatever its person (d3). */
  // In a proposal everything it writes waits for the owner anyway, so it writes as its person (ADR 0166 d6).
  const actingAs = (found: { user: User; key: ApiKey }): User => (found.key.review && found.user.role !== 'contributor' && !proposalNow() ? { ...found.user, role: 'contributor' } : found.user);

  /** One of the admin's calls, as the key's person, answered as JSON. */
  async function admin(found: { user: User; key: ApiKey }, method: string, path: string, body?: unknown, raw?: { bytes: ArrayBuffer; length: string }): Promise<{ status: number; data: Record<string, unknown> }> {
    const url = new URL(`http://api.local${path}`);
    const headers: Record<string, string> = raw ? { 'content-length': raw.length } : body === undefined ? {} : { 'content-type': 'application/json' };
    const request = new Request(url, { method, headers, body: raw ? raw.bytes : body === undefined ? undefined : JSON.stringify(body) });
    const response = await options.admin(request, url, actingAs(found), found.key);
    return { status: response.status, data: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  }

  /** What anyone may read, as the site shows it: nothing behind a password or kept for some visitors. */
  async function hidden(): Promise<{ page: (of: string) => boolean; entry: (type: string, slug: string) => boolean }> {
    const [locked, lockedEntries, audiences] = await Promise.all([store.lockedPages(), store.lockedEntries(), store.audiences()]);
    const locks = new Set(locked);
    const entryLocks = new Set(lockedEntries);
    return {
      page: (of) => locks.has(of) || Boolean(audiences.pages[of]),
      entry: (type, slug) => entryLocks.has(`${type}/${slug}`) || Boolean(audiences.types[type] || audiences.entries[`${type}/${slug}`]),
    };
  }

  async function typeOf(id: string): Promise<ContentType | null> {
    return (await store.site()).types.find((type) => type.id === id) ?? (id === 'post' ? ((await store.site()).types.find((type) => type.id === POSTS_TYPE) ?? null) : null);
  }

  /** A read that anyone may make, answered so a browser or a CDN can ask again cheaply. */
  function open(request: Request, data: unknown): Response {
    const body = JSON.stringify(data);
    const tag = `"${new Bun.CryptoHasher('sha256').update(body).digest('base64url').slice(0, 27)}"`;
    const headers = { ...HEADERS, 'cache-control': 'no-cache', etag: tag };
    if (request.headers.get('if-none-match') === tag) return new Response(null, { status: 304, headers });
    return new Response(body, { headers });
  }

  const entryOut = (post: Post): Omit<Post, 'author' | 'comments'> => {
    const { author: _a, comments: _c, ...kept } = post;
    // A product's files reach only those who paid (ADR 0126 d4): anyone is told their names and sizes, never where they are kept.
    if (kept.product?.files?.length) return { ...kept, product: { ...kept.product, files: kept.product.files.map(({ id: _id, ...file }) => file) as typeof kept.product.files } };
    return kept;
  };

  /**
   * A published page or entry as anyone may read it: without the blocks only
   * some visitors see (ADR 0107 d6), their words in each translation, or a
   * quiz's right answers, as the site's public data gives them (export.ts).
   */
  function forEveryone<T extends { blocks: Block[]; translations?: Record<string, { fields: Record<string, Words>; blocks: Block[] | null }> }>(doc: T): T {
    const open = (blocks: Block[]): Block[] => blocksForEveryone(withoutRightAnswers(blocks));
    const blocks = open(doc.blocks);
    if (!doc.translations) return { ...doc, blocks };
    const translations = Object.fromEntries(
      Object.entries(doc.translations).map(([language, t]) => {
        const own = t.blocks ? open(t.blocks) : null;
        return [language, { ...t, fields: keepWords(own ?? blocks, t.fields), blocks: own }];
      }),
    );
    return { ...doc, blocks, translations };
  }

  /**
   * One call of the API. `as` is a caller already known, instead of a key:
   * `uhlaka mcp` on the computer that holds the site acts as its owner, as
   * `uhlaka edit` does (ADR 0103 d3).
   */
  async function handle(request: Request, url: URL, as?: { user: User; key: ApiKey }, address = ''): Promise<Response> {
    if (url.pathname === `${API_V1}/openapi.json` && request.method === 'GET') return open(request, openApi(options.version, url.origin));
    const found = as ?? (await keyed(request));
    // Counted before anything is done (ADR 0140): a key that is not one counts against the address it came from.
    const counted = options.limit ? await options.limit({ keyId: found && !(found instanceof Response) ? found.key.id : undefined, address, write: request.method === 'PUT' || request.method === 'POST' }) : null;
    if (counted?.refused) {
      options.limited?.(counted.refused.by);
      return answer(tooMany(counted.refused), 429, { ...counted.headers, 'retry-after': String(counted.refused.retryAfter) });
    }
    const response = await (url.searchParams.get('proposal') ? inside(request, url, found) : call(request, url, found));
    if (counted) for (const [name, value] of Object.entries(counted.headers)) response.headers.set(name, value);
    return response;
  }

  /** Who asks, as a proposal knows them: the key's name too, unless it is the admin's own page. */
  const proposer = (found: { user: User; key: ApiKey }): Proposer => ({ userId: found.user.id, ...(found.key.id === 'session' ? {} : { via: found.key.name }), review: found.key.review });

  /** The pages read as a proposal has them (ADR 0166 d6): `?proposal=` with its id. */
  async function inside(request: Request, url: URL, found: { user: User; key: ApiKey } | null | Response): Promise<Response> {
    const route = `${request.method} ${url.pathname.slice(API_V1.length)}`;
    if (!['GET /pages', 'GET /page'].includes(route)) return refused('only GET /pages and GET /page take a proposal; write its pages with PUT /proposals/{id}/page', 400);
    if (!options.proposals) return refused('no such call', 404);
    if (found instanceof Response) return found;
    if (!found) return refused('this call needs a key: Authorization: Bearer uhk_…', 401);
    const { userId: _own, ...who } = proposer(found);
    // What a proposal holds is a draft: it is read as one.
    url.searchParams.set('draft', 'true');
    return options.proposals.inside(url.searchParams.get('proposal') ?? '', found.user, who, () => call(request, url, found));
  }

  /** The calls on proposals themselves (ADR 0166 d6). Accepting one is not among them. */
  async function proposalCall(request: Request, url: URL, found: { user: User; key: ApiKey }, route: string, id: string): Promise<Response> {
    const with_ = options.proposals;
    if (!with_) return refused('no such call', 404);
    if (found.user.role !== 'owner' && found.user.role !== 'editor') return refused('only a key of the owner or of an editor works with proposals', 403);
    const who = proposer(found);
    const body = request.method === 'GET' ? {} : ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>);
    const out = async (at: string): Promise<Record<string, unknown>> => {
      const { userId: _user, decidedBy: _by, ...proposal } = await with_.of.read(at, who);
      const link = proposal.state === 'accepted' || proposal.state === 'back' ? null : await with_.link(at);
      return { ...proposal, ...(link ? { preview: link.url, previewUntil: link.until } : {}) };
    };
    /** Read inside the proposal: the settings it may change and the style, as it has them. */
    const look = (): Promise<Response> =>
      with_.inside(id, found.user, who, async () => {
        const site = await store.site();
        return answer({ proposal: await out(id), settings: Object.fromEntries(PROPOSED_SETTINGS.map((name) => [name, site[name] ?? null])), style: await store.siteStyle() });
      });
    try {
      switch (route) {
        case 'GET /proposals':
          return answer({ proposals: (await with_.of.list(who)).map(({ userId: _user, decidedBy: _by, ...one }) => one) });
        case 'POST /proposals':
          return await with_.record(request, url, found.user, found.key, async () => answer({ proposal: await out((await with_.of.start(body, who)).id) }, 201));
        case 'GET /proposals/{id}': {
          const read = await out(id);
          // A decided one is only told: what it held is on the site, or was refused for good.
          return read.state === 'accepted' || read.state === 'back' ? answer({ proposal: read }) : await look();
        }
        case 'PUT /proposals/{id}': {
          const settings = body.settings;
          if (settings !== undefined && (typeof settings !== 'object' || settings === null || Array.isArray(settings))) return refused('`settings` is an object', 400);
          const unknown = Object.keys(settings ?? {}).find((name) => !(PROPOSED_SETTINGS as readonly string[]).includes(name));
          if (unknown) return refused(`"${unknown}" is not part of a proposal; it takes ${PROPOSED_SETTINGS.join(', ')}`, 400);
          if (body.title !== undefined || body.note !== undefined) await with_.of.describe(id, body, who);
          for (const [path, said] of [settings ? ['/api/site', { site: settings }] : null, body.style ? ['/api/style', { style: body.style }] : null].filter((one) => one !== null) as [string, Record<string, unknown>][]) {
            const done = await with_.inside(id, found.user, who, async () => {
              const sent = said.site ? { site: { ...(await store.site()), ...(said.site as Record<string, unknown>) } } : said;
              const written = await admin(found, 'PUT', path, sent);
              return answer(written.status === 200 ? {} : written.data, written.status);
            });
            if (!done.ok) return done;
          }
          return await look();
        }
        case 'PUT /proposals/{id}/page':
          return await with_.inside(id, found.user, who, async () => {
            // Taking a page away is proposed, never done by a key: a person deletes in the admin.
            if (body.remove !== true) return call(request, new URL(`${url.origin}${API_V1}/page`), found);
            const at = String((body.page as { slug?: unknown } | undefined)?.slug ?? '').replace(/^\/+|\/+$/g, '');
            const done = await admin(found, 'DELETE', `/api/page?kind=page&slug=${encodeURIComponent(at)}`);
            return done.status === 200 ? answer({ removed: at }) : answer(done.data, done.status);
          });
        case 'POST /proposals/{id}/send':
          return await with_.record(request, url, found.user, found.key, async () => {
            await with_.of.send(id, body, who);
            return answer({ proposal: await out(id) });
          });
      }
    } catch (error) {
      if (error instanceof ProposalProblem) return answer({ error: error.message, ...error.more }, error.status);
      throw error;
    }
    return refused('no such call', 404);
  }

  async function call(request: Request, url: URL, found: { user: User; key: ApiKey } | null | Response): Promise<Response> {
    const path = url.pathname.slice(API_V1.length) || '/';
    const method = request.method;
    const typed = /^\/types\/([^/]+)\/(entries|entry|entry\/publish)$/.exec(path);
    const one = /^\/proposals\/([^/]+)(\/send|\/page)?$/.exec(path);
    const shape = typed ? `/types/{type}/${typed[2]}` : one ? `/proposals/{id}${one[2] ?? ''}` : path;
    const route = ROUTES.find((r) => r.path === shape && r.method === method);
    if (!route) return refused(ROUTES.some((r) => r.path === shape) ? 'this call does not take that method' : 'no such call; the calls are in /api/v1/openapi.json', ROUTES.some((r) => r.path === shape) ? 405 : 404);
    if (found instanceof Response) return found;
    const draft = url.searchParams.get('draft') === 'true' || url.searchParams.get('draft') === '1';
    const needs: 'open' | 'key' | Scope = route.needs === 'open' && draft ? 'read' : route.needs;
    if (needs !== 'open') {
      if (!found) return refused('this call needs a key: Authorization: Bearer uhk_…', 401);
      if (needs !== 'key' && !found.key.scopes.includes(needs)) return refused(`this key may not ${needs === 'read' ? 'read drafts' : needs === 'write' ? 'write' : needs === 'publish' ? 'publish' : needs === 'media' ? 'add files' : 'read the activity log'}`, 403);
    }
    if (route.tag === 'Proposals') return proposalCall(request, url, found as { user: User; key: ApiKey }, `${method} ${shape}`, one ? decodeURIComponent(one[1] as string) : '');
    const typeId = typed ? decodeURIComponent(typed[1] as string) : '';
    const type = typed ? await typeOf(typeId) : null;
    if (typed && !type) return refused(`no content type "${typeId}"`, 404);
    const slug = (url.searchParams.get('slug') ?? '').replace(/^\/+|\/+$/g, '');

    // A draft shown on a front end of the site's own (ADR 0104 d3): the token names the one page or entry it opens.
    const token = url.searchParams.get('preview');
    if (token !== null && method === 'GET' && (shape === '/page' || shape === '/types/{type}/entry')) {
      const kind = shape === '/page' ? 'page' : (type as ContentType).id;
      const opened = options.previewed ? await options.previewed(token) : null;
      if (!opened || !options.draft || opened.kind !== kind || opened.slug !== slug) return refused('this preview token is not one for that address, or it ran out', 404);
      const asked = new URL(`http://api.local/api/page?kind=${encodeURIComponent(kind)}&slug=${encodeURIComponent(slug)}`);
      const read = await options.draft(new Request(asked), asked);
      const data = (await read.json().catch(() => ({}))) as Record<string, unknown>;
      if (!read.ok) return answer(data, read.status);
      const doc = kind === 'page' ? data.page : entryOut(data.page as Post);
      return answer({ [kind === 'page' ? 'page' : 'entry']: doc, ...(data.translation ? { translation: data.translation } : {}), preview: true });
    }

    switch (`${method} ${shape}`) {
      case 'GET /site': {
        const site = await store.site();
        return open(request, { name: site.name, url: site.url, language: site.language, languages: site.languages, types: site.types.map((t) => ({ id: t.id, name: t.name, singular: t.singular, path: t.path, dated: t.dated, fields: t.fields })), version: options.version });
      }
      case 'GET /me': {
        const me = found as { user: User; key: ApiKey };
        return answer({ name: me.user.name || me.user.email, role: actingAs(me).role, key: { id: me.key.id, name: me.key.name, scopes: me.key.scopes, review: me.key.review } });
      }
      case 'GET /activity': {
        // The owner's log (ADR 0108 d2): their key's real role is asked, not the contributor's a review key writes as.
        const me = found as { user: User; key: ApiKey };
        if (me.user.role !== 'owner') return refused('only the owner\'s keys read the activity log', 403);
        const q = url.searchParams;
        const limit = Math.max(1, Math.min(ACTIVITY_MAX, Math.floor(Number(q.get('limit') ?? LIST_DEFAULT) || LIST_DEFAULT)));
        const lines = await store.activity({ userId: q.get('user') ?? '', before: q.get('before') ?? '', via: q.get('key') ?? '', limit });
        // Where each person came from stays in the admin, for the owner's eyes: it is not sent on to an agent's model.
        const activity = lines.map(({ address: _a, ...line }) => line);
        return answer({ activity, ...(lines.length === limit ? { next: lines.at(-1)?.id } : {}) });
      }
      case 'GET /pages': {
        if (draft) {
          const pages = await store.pages();
          return answer({ pages: pages.map((p) => ({ slug: p.slug, title: p.title, language: p.language, of: p.of, inMenu: p.inMenu, published: p.published, changed: p.changed })) });
        }
        const hide = await hidden();
        const pages = (await store.published()).filter((p) => !hide.page(p.of));
        return open(request, { pages: pages.map((p) => ({ slug: p.slug, title: p.title, description: p.description, language: p.language, of: p.of, inMenu: p.inMenu })) });
      }
      case 'GET /page': {
        if (draft) {
          const read = await admin(found as { user: User; key: ApiKey }, 'GET', `/api/page?kind=page&slug=${encodeURIComponent(slug)}`);
          return read.status === 200 ? answer({ page: read.data.page, ...(read.data.translation ? { translation: read.data.translation } : {}), revision: read.data.revision ?? null }) : answer(read.data, read.status);
        }
        const hide = await hidden();
        const page = (await store.published()).find((p) => p.slug === slug && !hide.page(p.of));
        return page ? open(request, { page: forEveryone(page) }) : refused('no such page is published', 404);
      }
      case 'PUT /page': {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const page = body && typeof body.page === 'object' && body.page ? (body.page as Record<string, unknown>) : null;
        if (!page) return refused('send { "page": { "slug": …, "title": …, "blocks": [ … ] } }', 400);
        const at = String(page.slug ?? '').replace(/^\/+|\/+$/g, '');
        // A page in another language is written at its own address: its words are kept with the page it is of (ADR 0032).
        // `translation` names it outright, for a translation whose own address is being changed.
        const named = body?.translation && typeof body.translation === 'object' ? (body.translation as Record<string, unknown>) : null;
        const placed = named ? await store.locate(String(named.of ?? '')) : await store.locate(at);
        const exists = placed !== null;
        if (body?.create === true && exists) return refused('a page with this address already exists', 409);
        const translation = named ? { of: String(named.of ?? ''), language: String(named.language ?? ''), split: named.split === true } : placed?.translated ? { of: placed.of, language: placed.language, split: placed.split } : null;
        const saved = await admin(found as { user: User; key: ApiKey }, 'PUT', '/api/page', { kind: 'page', page: { ...page, slug: at }, create: !exists, ...(translation ? { translation } : {}), ...(typeof body?.revision === 'string' ? { revision: body.revision } : {}), ...(body?.keepTheirs === true ? { keepTheirs: true } : {}) });
        if (saved.status !== 200) return answer(saved.data, saved.status);
        return answer({ page: saved.data.page, ...(saved.data.translation ? { translation: saved.data.translation } : {}), issues: saved.data.issues ?? [], revision: saved.data.revision ?? null }, exists ? 200 : 201);
      }
      case 'POST /page/publish': {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const done = await admin(found as { user: User; key: ApiKey }, 'POST', '/api/publish', { kind: 'page', slug: String(body.slug ?? '') });
        return done.status === 200 ? answer({ published: true }) : answer(done.data, done.status);
      }
      case 'GET /types/{type}/entries': {
        const t = type as ContentType;
        const limit = Math.min(LIST_MAX, Math.max(1, Number.parseInt(url.searchParams.get('limit') ?? '', 10) || LIST_DEFAULT));
        const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '', 10) || 0);
        if (draft) {
          const all = await store.entries(t.id);
          return answer({ entries: all.slice(offset, offset + limit), total: all.length });
        }
        const hide = await hidden();
        let all = (await store.publishedEntries(t.id)).filter((post) => !hide.entry(t.id, post.slug));
        // Kept and ordered by a field (ADR 0109 d3), from the table of field values.
        const where = cleanListWhere(url.searchParams.getAll('where').flatMap((w) => w.split(';')).map((w) => {
          const [field = '', op = '', ...rest] = w.split(':');
          return { field, op, value: rest.join(':') };
        }));
        const asked = url.searchParams.get('order') ?? '';
        const order = asked ? { field: asked.replace(/^-/, ''), ...(asked.startsWith('-') ? { desc: true as const } : {}) } : undefined;
        if (where.length || order) {
          const { slugs, values } = await store.entriesWhere(t, where, order);
          if (slugs) all = all.filter((post) => slugs.has(post.slug));
          if (values) {
            const keyed = all.map((post, at) => ({ post, at, value: values.get(post.slug) }));
            keyed.sort((a, b) => {
              if (a.value === undefined || b.value === undefined) return a.value === b.value ? a.at - b.at : a.value === undefined ? 1 : -1;
              const diff = typeof a.value === 'number' && typeof b.value === 'number' ? a.value - b.value : String(a.value).localeCompare(String(b.value));
              return (order?.desc ? -diff : diff) || a.at - b.at;
            });
            all = keyed.map((one) => one.post);
          }
        }
        return open(request, { entries: all.slice(offset, offset + limit).map((post) => entryOut(forEveryone(post))), total: all.length });
      }
      case 'GET /types/{type}/entry': {
        const t = type as ContentType;
        if (draft) {
          const read = await admin(found as { user: User; key: ApiKey }, 'GET', `/api/page?kind=${encodeURIComponent(t.id)}&slug=${encodeURIComponent(slug)}`);
          return read.status === 200 ? answer({ entry: read.data.page, ...(read.data.translation ? { translation: read.data.translation } : {}), revision: read.data.revision ?? null }) : answer(read.data, read.status);
        }
        const hide = await hidden();
        const post = hide.entry(t.id, slug) ? null : await store.publishedEntry(t.id, slug);
        return post ? open(request, { entry: entryOut(forEveryone(post)) }) : refused('no such entry is published', 404);
      }
      case 'PUT /types/{type}/entry': {
        const t = type as ContentType;
        const me = found as { user: User; key: ApiKey };
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const entry = body && typeof body.entry === 'object' && body.entry ? (body.entry as Record<string, unknown>) : null;
        if (!entry) return refused('send { "entry": { "slug": …, "title": …, … } }', 400);
        const at = String(entry.slug ?? '').replace(/^\/+|\/+$/g, '');
        // An entry in another language is written at its own address (ADR 0054), or named outright by `translation`.
        const named = body?.translation && typeof body.translation === 'object' ? (body.translation as Record<string, unknown>) : null;
        const located = named ? null : await store.locateEntry(t.id, at);
        const translation = named ? { of: String(named.of ?? ''), language: String(named.language ?? ''), split: named.split === true } : located ? { of: located.of, language: located.language, split: located.split } : null;
        const exists = translation !== null || (await store.entryDraft(t.id, at)) !== null;
        if (body?.create === true && exists) return refused('an entry with this address already exists', 409);
        const saved = await admin(me, 'PUT', '/api/page', { kind: t.id, page: { ...entry, slug: at }, create: !exists, ...(translation ? { translation } : {}), ...(typeof body?.revision === 'string' ? { revision: body.revision } : {}), ...(body?.keepTheirs === true ? { keepTheirs: true } : {}) });
        if (saved.status !== 200) return answer(saved.data, saved.status);
        const kept = saved.data.page as { slug?: string } | undefined;
        // A key that sends for review sends what it wrote (ADR 0055 d4): an editor reads it and publishes it.
        let review = false;
        if (me.key.review && kept?.slug) {
          const sent = await admin(me, 'POST', '/api/review', { kind: t.id, slug: kept.slug });
          review = sent.status === 200;
        }
        return answer({ entry: saved.data.page, ...(saved.data.translation ? { translation: saved.data.translation } : {}), issues: saved.data.issues ?? [], revision: saved.data.revision ?? null, review }, exists ? 200 : 201);
      }
      case 'POST /types/{type}/entry/publish': {
        const t = type as ContentType;
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const done = await admin(found as { user: User; key: ApiKey }, 'POST', '/api/publish', { kind: t.id, slug: String(body.slug ?? '') });
        return done.status === 200 ? answer({ published: true }) : answer(done.data, done.status);
      }
      case 'GET /notes': {
        const kind = url.searchParams.get('kind');
        const read = await admin(found as { user: User; key: ApiKey }, 'GET', `/api/notes${kind === null ? '' : `?kind=${encodeURIComponent(kind)}&slug=${encodeURIComponent(slug)}`}`);
        return answer(read.data, read.status);
      }
      case 'POST /notes':
      case 'PUT /notes': {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const done = await admin(found as { user: User; key: ApiKey }, method, '/api/notes', typeof body.slug === 'string' ? { ...body, slug: body.slug.replace(/^\/+|\/+$/g, '') } : body);
        return answer(done.data, done.status);
      }
      case 'GET /media': {
        const read = await admin(found as { user: User; key: ApiKey }, 'GET', '/api/media');
        return answer({ media: read.data.media ?? [] }, read.status);
      }
      case 'POST /media': {
        const label = url.searchParams.get('label') ?? '';
        const bytes = await request.arrayBuffer();
        const added = await admin(found as { user: User; key: ApiKey }, 'POST', `/api/media?label=${encodeURIComponent(label)}`, undefined, { bytes, length: String(bytes.byteLength) });
        return added.status === 200 ? answer({ item: added.data.item }, 201) : answer(added.data, added.status);
      }
      case 'POST /media/edit': {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const done = await admin(found as { user: User; key: ApiKey }, 'POST', '/api/media/edit', { name: body.name, edit: body.edit, label: body.label });
        return done.status === 200 ? answer({ item: done.data.item }, 201) : answer(done.data, done.status);
      }
      case 'POST /media/replace': {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const done = await admin(found as { user: User; key: ApiKey }, 'POST', '/api/media/replace', { name: body.name, to: body.to });
        return done.status === 200 ? answer({ places: done.data.places ?? [] }) : answer(done.data, done.status);
      }
    }
    return refused('no such call', 404);
  }

  return { handle };
}

/**
 * The description of the API in OpenAPI 3.1, made from `ROUTES`: what this
 * program answers is what it says. Served at `/api/v1/openapi.json` and kept
 * in `docs/openapi.json` (`bun tools/content-schema.ts`).
 */
export function openApi(version: string, server = ''): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of ROUTES) {
    const security = route.needs === 'open' ? (route.params?.includes(DRAFT) ? [{}, { key: [] }] : []) : [{ key: [] }];
    const operation: Record<string, unknown> = {
      operationId: `${route.method.toLowerCase()}${route.path.replace(/\{(\w+)\}/g, 'By_$1').replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ''))}`,
      tags: [route.tag],
      summary: route.summary,
      description: [route.description ?? '', route.needs === 'open' ? 'Anyone may read what is published.' : route.needs === 'key' ? 'Needs a key.' : `Needs a key that may \`${route.needs}\`.`].filter(Boolean).join('\n\n'),
      ...(security.length ? { security } : {}),
      ...(route.params?.length ? { parameters: route.params.map((p) => ({ name: p.name, in: p.in, required: p.required === true, description: p.description, schema: { type: p.type ?? 'string' } })) } : {}),
      ...(route.body
        ? {
            requestBody: {
              required: true,
              description: route.body.description,
              content: route.body.binary ? { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } : { 'application/json': { schema: { type: 'object' }, example: route.body.example } },
            },
          }
        : {}),
      responses: {
        [route.method === 'GET' ? '200' : route.path.endsWith('/publish') ? '200' : route.method === 'PUT' ? '200' : '201']: { description: route.answer.description, content: { 'application/json': { schema: { type: 'object' }, example: route.answer.example } } },
        ...(route.method === 'PUT' && route.path !== '/notes' ? { '201': { description: 'A new page or entry was made.' }, '409': { description: 'Someone saved it after the revision you sent; nothing was saved.' } } : {}),
        ...(route.needs !== 'open' ? { '401': { description: 'No key, or not one of the site\'s.' }, '403': { description: 'The key, or its person, may not do this.' } } : {}),
        '404': { description: 'Nothing at that address.' },
        '429': { description: `Too many calls (ADR 0140): by default ${ADDRESS_LIMIT} a minute from one address without a key, ${KEY_LIMIT} with one key, of which ${WRITE_LIMIT} writes; the site's owner may change these. Wait the seconds in \`Retry-After\`; every counted answer says what is left in \`RateLimit-Policy\` and \`RateLimit\`.` },
      },
    };
    const at = `${API_V1}${route.path}`;
    paths[at] = { ...(paths[at] ?? {}), [route.method.toLowerCase()]: operation };
  }
  paths[`${API_V1}/openapi.json`] = { get: { operationId: 'getOpenApi', tags: ['Site'], summary: 'This description', responses: { '200': { description: 'OpenAPI 3.1.' } } } };
  return {
    openapi: '3.1.0',
    info: {
      title: 'Uhlaka API',
      version: version ? `1 (Uhlaka ${version})` : '1',
      description:
        `The public API of a site made with Uhlaka (ADR 0101). What is published is read without a key; everything else needs a key made in the admin, under Me → API keys, sent as \`Authorization: Bearer uhk_…\`. A key acts as its person, with no more than their role and no more than it was allowed. Calls are counted (ADR 0140): by default ${ADDRESS_LIMIT} a minute from one address without a key, ${KEY_LIMIT} a minute with one key, of which at most ${WRITE_LIMIT} write (the site's owner may change these); over that the answer is \`429\` with \`Retry-After\`. Pages and entries are the documents of \`docs/content-schema.json\`.`,
      license: { name: 'AGPL-3.0-or-later' },
    },
    ...(server ? { servers: [{ url: server }] } : {}),
    tags: [
      { name: 'Site', description: 'The site and this description.' },
      { name: 'Pages', description: 'Pages, as published or as drafts.' },
      { name: 'Proposals', description: 'Changes to pages, the menu and the style, for the owner to accept all at once.' },
      { name: 'Entries', description: 'Entries of the content types.' },
      { name: 'Media', description: 'The media library.' },
      { name: 'Notes', description: 'What the people of the admin say to each other about a draft.' },
      { name: 'Keys', description: 'The key that calls.' },
      { name: 'Activity', description: 'The activity log, for the owner\'s keys.' },
    ],
    components: { securitySchemes: { key: { type: 'http', scheme: 'bearer', description: 'A key made under Me → API keys: `uhk_…`.' } } },
    paths,
  };
}

/** The description as `docs/openapi.json` holds it: no version and no address, which a site's own adds (`bun tools/content-schema.ts`). */
export const openApiText = (): string => `${JSON.stringify(openApi(''), null, 2)}\n`;
