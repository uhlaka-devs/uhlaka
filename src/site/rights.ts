/**
 * Who may make each call of the admin (ADR 0055, ADR 0064): one table, read
 * by the server before a call reaches its code. The audit of 2026-12-24 found
 * rights checked by hand in each route, and two routes doing the same thing
 * with different checks; `test/rights.test.ts` walks this table with every
 * role, and fails for a call of the admin that has no row here.
 *
 * - `owner`: the owner alone. Refused to everyone else before anything else
 *   (`ownerOnly`), except what an editor may write inside a proposal
 *   (ADR 0166 d3, in the server).
 * - `editors`: the owner and the editors ("who writes every entry").
 * - `everyone`: anyone signed in to the admin. An author or a contributor is
 *   then held to their own entries by the call's own code where it says so
 *   (`more`).
 *
 * The first row that fits a call decides. A call no row names is the owner's
 * and the editors' (`DEFAULT_RIGHT`), but the test refuses such a call: add
 * its row. `more` says what the call's own code checks besides, in words.
 */
import type { Role } from './store.ts';

export type Who = 'owner' | 'editors' | 'everyone';

export interface Right {
  /** The call's address exactly. */
  path?: string;
  /** Or every address that starts with this. */
  start?: string;
  /** Or every address this matches. */
  pattern?: RegExp;
  /** The methods the row is for; left out, every method. */
  methods?: readonly string[];
  /** Every method but these. */
  except?: readonly string[];
  who: Who;
  /** What an author or a contributor is told when refused. */
  refused?: string;
  /** What the call's own code checks besides, said for whoever reads the table. */
  more?: string;
  /**
   * Answered by code of its own before the builder's calls (`refusedTo`)
   * are reached: a call that gets there anyway is refused to authors.
   */
  apart?: true;
}

const AUTHORS_REFUSED = 'an author writes their own entries only';
const READ = ['GET'] as const;
const CHANGE = READ;

/** A call no row names: the owner's and the editors'. */
export const DEFAULT_RIGHT: Right = { who: 'editors', refused: AUTHORS_REFUSED };

export const RIGHTS: readonly Right[] = [
  // The owner's alone.
  { start: '/api/import', who: 'owner', more: 'a WordPress export, a content file, a site read by its address, a package of a documents plugin and the WordPress plugin that writes it' },
  { start: '/api/export/', who: 'owner' },
  { path: '/api/messages', who: 'owner' },
  { path: '/api/messages/file', who: 'owner' },
  { start: '/api/users', who: 'owner' },
  { start: '/api/backups', who: 'owner' },
  { start: '/api/visitors', who: 'owner' },
  { start: '/api/mail', who: 'owner' },
  { path: '/api/upload', who: 'owner' },
  { path: '/api/upload/test', who: 'owner' },
  { path: '/api/upload/storage-test', who: 'owner' },
  { path: '/api/upload/sites', who: 'owner' },
  { start: '/api/media/storage', who: 'owner' },
  { start: '/api/webhooks', who: 'owner' },
  { start: '/api/security', who: 'owner' },
  { start: '/api/closed', who: 'owner' },
  { path: '/api/proposals/accept', who: 'owner' },
  { path: '/api/proposals/refuse', who: 'owner' },
  { path: '/api/proposals/back', who: 'owner' },
  { path: '/api/languages', who: 'owner' },
  { start: '/api/site-draft', who: 'owner' },
  { start: '/api/ready-sites', except: READ, who: 'owner' },
  // The settings and the style: the owner changes them, inside a proposal an editor too.
  { path: '/api/style', except: CHANGE, who: 'owner' },
  { path: '/api/style/publish', except: CHANGE, who: 'owner' },
  { path: '/api/theme', except: CHANGE, who: 'owner' },
  { path: '/api/theme/publish', except: CHANGE, who: 'owner' },
  { path: '/api/site', except: CHANGE, who: 'owner' },
  { path: '/api/redirects', except: CHANGE, who: 'owner' },
  { path: '/api/redirects/import', except: CHANGE, who: 'owner' },
  { path: '/api/not-found', except: CHANGE, who: 'owner' },
  { path: '/api/forms', except: CHANGE, who: 'owner' },
  { path: '/api/performance', except: CHANGE, who: 'owner' },
  { path: '/api/keys/origins', except: CHANGE, who: 'owner' },
  { start: '/api/fonts', except: CHANGE, who: 'owner', refused: 'only the owner chooses the typefaces' },

  // Anyone signed in.
  { path: '/api/me', who: 'everyone', more: 'their own name, words and picture' },
  { path: '/api/render', who: 'everyone' },
  { path: '/api/state', methods: READ, who: 'everyone' },
  { path: '/api/lists', methods: READ, who: 'everyone' },
  { path: '/api/versions', methods: READ, who: 'everyone' },
  { path: '/api/version', methods: READ, who: 'everyone' },
  { path: '/api/forms', methods: READ, who: 'everyone' },
  { path: '/api/parts', methods: READ, who: 'everyone' },
  { path: '/api/media/used', who: 'everyone' },
  { path: '/api/media/edit', who: 'everyone' },
  { path: '/api/media/replace', who: 'editors', refused: 'only the owner and the editors replace a file everywhere' },
  { path: '/api/media/describe', methods: READ, who: 'everyone' },
  { path: '/api/media/describe', who: 'editors', refused: 'only the owner and the editors describe pictures' },
  { start: '/api/fonts', methods: READ, who: 'everyone' },
  { path: '/api/media', methods: ['DELETE'], who: 'editors', refused: 'only the owner and the editors delete from the library' },
  { path: '/api/media', methods: ['PUT'], who: 'editors', refused: 'only the owner and the editors rename files and describe pictures' },
  { path: '/api/media', who: 'everyone' },
  // The library of documents (ADR 0169): anyone reads it and adds a document, as they add a file to Media; a new version,
  // a change, a category or a deletion changes what a published page links to, and is the owner's and the editors'.
  { path: '/api/documents', methods: READ, who: 'everyone' },
  { path: '/api/documents', methods: ['POST'], who: 'everyone' },
  { path: '/api/documents/one', methods: READ, who: 'everyone' },
  { path: '/api/documents/plan', who: 'everyone' },
  { start: '/api/documents', who: 'editors', refused: 'only the owner and the editors change documents and their categories' },
  // An extension's screen run for each row of a list is the staff's (`/api/extensions/<name>/each…`).
  { pattern: /^\/api\/extensions[^/]*\/[^/]*\/each(\/|$)/, who: 'editors' },
  {
    start: '/api/extensions',
    who: 'everyone',
    more: 'installing, settings and keys are the owner\'s; an action is run by the owner, by anyone when it is on a screen, by an editor when it is a report of theirs; an action on an order only by who handles orders',
  },
  { path: '/api/locks', methods: READ, who: 'everyone' },
  { path: '/api/trash', who: 'everyone', more: 'ADR 0155 d5: an author sees and puts back only their own entries; a contributor never what was published' },
  { path: '/api/editing', who: 'everyone', more: 'saying who has a page open is everyone\'s (ADR 0098 d2)' },
  { path: '/api/notes', who: 'everyone', more: 'who may read a page may leave a note (ADR 0160 d2)' },
  { path: '/api/preview', methods: ['DELETE'], who: 'editors', refused: 'only the owner and the editors stop the preview links', more: 'ADR 0098 d3' },
  { path: '/api/preview', who: 'everyone', more: 'an author previews only their own entries' },
  { path: '/api/schedule', who: 'everyone', more: 'an author schedules only their own entries; a contributor never' },
  { path: '/api/review', methods: ['POST'], who: 'everyone', more: 'sent for review only by its author' },
  { path: '/api/page', who: 'everyone', more: 'an author saves and deletes only their own entries; the pages, sections and templates are the staff\'s; a type\'s page and the program\'s pages are the owner\'s' },
  { path: '/api/publish', who: 'everyone', more: 'an author publishes only their own entries; a contributor never' },
  { path: '/api/translate', who: 'everyone', more: 'an author translates only their own entries' },
  { path: '/api/split', who: 'everyone', more: 'an author splits only their own entries' },
  // Answered apart, before the calls of the builder: each person's own sign-in, sessions and keys.
  { path: '/api/me/two-factor', who: 'everyone', apart: true, more: 'their own second factor' },
  { start: '/api/me/two-factor/', who: 'everyone', apart: true },
  { path: '/api/me/passkeys', who: 'everyone', apart: true, more: 'their own passkeys' },
  { path: '/api/me/sessions', who: 'everyone', apart: true, more: 'their own sessions' },
  { start: '/api/me/sessions/', who: 'everyone', apart: true },
  { path: '/api/keys', who: 'everyone', apart: true, more: 'a person\'s own keys; the owner sees and changes everyone\'s' },
  { start: '/api/keys/', who: 'everyone', apart: true },

  // The owner's and the editors'.
  { path: '/api/review', who: 'editors' },
  { path: '/api/review/return', who: 'editors' },
  { path: '/api/author', who: 'editors' },
  { path: '/api/state', who: 'editors' },
  { path: '/api/lists', who: 'editors' },
  { path: '/api/versions', who: 'editors' },
  { path: '/api/version', who: 'editors' },
  { path: '/api/parts', who: 'editors', more: 'kept blocks: authors read them' },
  { path: '/api/locks', who: 'editors' },
  { path: '/api/move', who: 'editors' },
  { path: '/api/check', who: 'editors' },
  { path: '/api/check/fix', who: 'editors', more: 'a fix that changes a setting is the owner\'s' },
  { path: '/api/seo', who: 'editors' },
  { path: '/api/redirects', who: 'editors' },
  { path: '/api/not-found', who: 'editors' },
  { path: '/api/performance', who: 'editors' },
  { path: '/api/redirects/import', who: 'editors' },
  { path: '/api/style', who: 'editors' },
  { path: '/api/style/publish', who: 'editors' },
  { path: '/api/theme', who: 'editors' },
  { path: '/api/theme/publish', who: 'editors' },
  { path: '/api/export', who: 'editors', more: 'nothing answers it: an export is under /api/export/, the owner\'s' },
  { path: '/api/site', who: 'editors' },
  { path: '/api/columns', who: 'editors' },
  { path: '/api/render-list', who: 'editors' },
  { path: '/api/template-words', who: 'editors', more: 'a type\'s page is the owner\'s to change' },
  { path: '/api/comments', who: 'editors' },
  { path: '/api/conversations', who: 'editors' },
  { path: '/api/audiences', who: 'editors', more: 'who sees a whole type is the owner\'s' },
  { start: '/api/proposals', who: 'editors', more: 'accepting, refusing and taking one back are the owner\'s' },
  { start: '/api/ready-sites', who: 'editors' },
  { start: '/api/stats', who: 'editors', more: 'installing the statistics is the owner\'s' },
  { start: '/api/upload/', who: 'editors', more: 'Settings → Publish itself is the owner\'s' },
  { start: '/api/shop', who: 'editors', more: 'orders, refunds and invoices only for an editor when Settings → Shop lets editors handle orders' },
];

/** The row that decides a call. */
export function rightOf(method: string, path: string): Right {
  return RIGHTS.find((right) => fits(right, method, path)) ?? DEFAULT_RIGHT;
}

/** Whether a row is for this call. */
export function fits(right: Right, method: string, path: string): boolean {
  if (right.methods && !right.methods.includes(method)) return false;
  if (right.except?.includes(method)) return false;
  if (right.path !== undefined) return path === right.path;
  if (right.start !== undefined) return path.startsWith(right.start);
  return right.pattern?.test(path) ?? false;
}

/** Whether this role may make the call, as the table says (the call's own code may narrow it, `more`). */
export function mayCall(role: Role, method: string, path: string): boolean {
  const { who } = rightOf(method, path);
  return who === 'everyone' || role === 'owner' || (who === 'editors' && role === 'editor');
}

/** Whether a call is the owner's alone (the server then refuses it to everyone else first). */
export const ownerOnly = (method: string, path: string): boolean => rightOf(method, path).who === 'owner';

/**
 * What an author or a contributor is told when the table refuses them the
 * call, or null when it may go on to the call's own checks (their own entries).
 */
export function authorsRefused(method: string, path: string): string | null {
  const right = rightOf(method, path);
  return right.who === 'everyone' && !right.apart ? null : (right.refused ?? AUTHORS_REFUSED);
}
