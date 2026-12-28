/**
 * What the store keeps and gives, as the rest of the program sees it: the rows
 * of messages, comments, people, sessions and the rest, with their limits.
 */
import { createHash } from 'node:crypto';
import type { Answer, ExtensionEventName } from '../core/index.ts';
import type { Kind } from '../../extensions/stats/rows.ts';
import type { MediaFiles } from './media-files.ts';
import type { AuthKeyPlace } from './auth-key.ts';
import type { Store } from './store.ts';

/** What a visitor sent through a form (ADR 0019). */
export interface Message {
  id: string;
  /** When it arrived, as an ISO time. */
  receivedAt: string;
  /** The name of the form it was sent with (ADR 0049). */
  form: string;
  /** The address of the page the form was on. */
  page: string;
  name: string;
  email: string;
  body: string;
  /** The words of the consent the visitor ticked. */
  consent: string;
  /** What was sent, field by field, with each label as the visitor read it (ADR 0049 d5). A message from before has none. */
  answers?: Answer[];
  /** The files sent with it (ADR 0107 d5), without their bytes: given to the owner only, deleted with it. */
  files?: MessageFile[];
}

/** A file a visitor sent with a message (ADR 0107 d5). */
export interface MessageFile {
  id: string;
  /** The file field it was sent under. */
  field: string;
  name: string;
  type: string;
  size: number;
}

/**
 * One total the program kept before the statistics were an extension (ADR
 * 0053): read from an old database or an old backup, and moved into the
 * extension's rows (ADR 0062 d8).
 */
export interface VisitRow {
  day: string;
  kind: Kind;
  name: string;
  hits: number;
}

/** Something that happened in the site, for the extensions that listen to it (ADR 0041). Never a visitor's address. */
export interface SiteEvent {
  name: ExtensionEventName;
  data: Record<string, unknown>;
}

/** What a visitor wrote under an entry (ADR 0040). Shown on the site once approved; the address never is. */
export interface Comment {
  id: string;
  /** The entry's type and address. */
  type: string;
  entry: string;
  name: string;
  email: string;
  body: string;
  /** The words of the consent the visitor ticked. */
  consent: string;
  /** When it was sent, as an ISO time. */
  at: string;
  approved: boolean;
  /** Kept apart, as an extension judged it (ADR 0062 d3): not shown, until the owner approves it. */
  spam?: boolean;
  /** The language of the entry it was written under, when not the main one (ADR 0054 d6). */
  language?: string;
  /** The comment it answers (ADR 0120 d1): one level deep, a comment that answers none. */
  parent?: string;
  /** The visitor signed in who wrote it (ADR 0120 d1), by their account's id; `@site` for the site itself (d9). */
  visitor?: string;
  /** Taken off the site by a moderator, and kept (ADR 0120 d9). */
  hidden?: boolean;
}

/** What the site knows of those who write, for their badges (ADR 0120 d5). */
export interface Badges {
  levels: Map<string, string[]>;
  moderators: Set<string>;
  /** `<visitor> <type>/<slug>`: a product they paid for. */
  bought: Set<string>;
}

/** One writer's badges under one entry: bought it, moderator, then their member levels. */
export function badgesOf(badges: Badges, visitor: string, entry: string): { badges?: string[] } {
  const out = [...(badges.bought.has(`${visitor} ${entry}`) ? ['bought'] : []), ...(badges.moderators.has(visitor) ? ['moderator'] : []), ...(badges.levels.get(visitor) ?? []).map((name) => `member:${name}`)];
  return out.length ? { badges: out } : {};
}

/** The writer of a reply the site itself gives, from the moderation screen (ADR 0120 d9). */
export const SITE_WRITER = '@site';
/** A reply by the site, written by someone of the admin (ADR 0149 d9): `@site:<their id>`, so it can show their picture. */
export const siteWriterFor = (userId: string): string => (userId ? `${SITE_WRITER}:${userId}`.slice(0, 64) : SITE_WRITER);
/** Whether a comment's writer is the site itself, by whoever of the admin wrote it. */
export const isSiteWriter = (visitor: string): boolean => visitor === SITE_WRITER || visitor.startsWith(`${SITE_WRITER}:`);
/** A long conversation's summary (ADR 0120 d7), as `conversationSummaries` gives it. */
export interface ConversationSummary {
  type: string;
  slug: string;
  /** The language its comments are in; '' for the site's main one. */
  language: string;
  /** What visitors read at the top of the conversation; '' while none was approved. */
  shown: string;
  /** What the extension wrote last, waiting for a moderator; '' when nothing waits. */
  waiting: string;
  /** The extension that wrote it. */
  by: string;
  /** How many comments were shown when it was written. */
  count: number;
  at: string;
}
/** Who "reported" a post an extension held or took for spam (ADR 0120 d7): its reasons are shown to the moderator as a report's are. */
export const CHECKER = '@check';

/** How a visitor is told by e-mail of what is new where they follow (ADR 0120 d5). */
export const NOTICE_MAILS = ['now', 'daily', 'weekly', 'off'] as const;
export type NoticeMail = (typeof NOTICE_MAILS)[number];

/** A visitor's public profile's id (ADR 0120 d5): made from their account's id, which is never shown. */
export const publicId = (visitor: string): string => createHash('sha256').update(`uhlaka-profile:${visitor}`).digest('hex').slice(0, 16);

/**
 * Someone who may sign in to the admin (ADR 0022). The owner can do
 * everything; an editor writes and publishes content and nothing else.
 */
export type Role = 'owner' | 'editor' | 'author' | 'contributor';
/** Every role, from the one who may do most (ADR 0055 d1). */
export const ROLES: readonly Role[] = ['owner', 'editor', 'author', 'contributor'];
/** A role as stored or asked for; anything unknown is the one who may do least. */
export const cleanRole = (value: unknown): Role => (ROLES.includes(value as Role) ? (value as Role) : 'contributor');
/** Whether a role writes the whole site's content, or only its own entries (ADR 0055 d1). */
export const writesAll = (role: Role): boolean => role === 'owner' || role === 'editor';
/** Where an entry is in its review (ADR 0055 d4): sent by its contributor, or sent back with a note. */
export interface Review {
  type: string;
  slug: string;
  state: 'waiting' | 'returned';
  note: string;
  at: string;
}
/** The longest description of a person (ADR 0055 d3), and of a note sent back with an entry (d4). */
export const BIO_MAX = 300;
export const NOTE_MAX = 500;
/** The longest note between colleagues (ADR 0160 d1), and how many a page or an entry holds, answers counted. */
export const COLLEAGUE_NOTE_MAX = 2000;
export const COLLEAGUE_NOTES_KEPT = 500;
/** A note a colleague left on a page, a section or an entry, or an answer to one (ADR 0160). Never on the site. */
export interface ColleagueNote {
  id: string;
  /** What it is on: `page`, `_section` or a content type, and its main address. */
  kind: string;
  slug: string;
  /** The block it is about; '' for the whole page. */
  block: string;
  /** The translation it was written on; '' for the main language. */
  language: string;
  /** The note it answers; '' for one that starts a conversation. */
  parent: string;
  /** Who wrote it; '' once their account is gone, when `name` still says who it was. */
  userId: string;
  name: string;
  /** The API key it was written with, by name, when a program or an agent wrote it; '' for the person. */
  via: string;
  /** Whom it is for; '' for anyone. */
  forId: string;
  text: string;
  at: string;
  editedAt: string;
  /** When it was marked done, and by whom; '' while it is open. Only on a note that starts a conversation. */
  doneAt: string;
  doneBy: string;
}
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** False while an invitation has not been taken up. */
  active: boolean;
  createdAt: string;
  /** A few words about them, shown under what they wrote (ADR 0055 d3). */
  bio?: string;
  /** Their picture, an image of the media library (ADR 0056 d2); '' for none. */
  picture?: string;
  /** Whether the admin bar is shown to them over the site (ADR 0075); on unless they turned it off. */
  bar?: boolean;
  /** Whether signing in asks them for a code from an app too (ADR 0105). */
  twoFactor?: boolean;
  /** How many passkeys they have (ADR 0106 d1): each signs them in alone, or stands as their second factor. */
  passkeys?: number;
}
/** What the list of someone's sessions shows of each (ADR 0106 d3). */
export interface SessionListed {
  id: string;
  /** How it was started: 'password', 'code', 'passkey', 'link'. */
  how: string;
  agent: string;
  address: string;
  createdAt: string;
  seenAt: string;
  expiresAt: string;
}
export interface SessionAbout {
  how?: string;
  agent?: string;
  address?: string;
}
/** A passkey kept for someone (ADR 0106 d1): its public key, in SPKI, Base64url. */
export interface Passkey {
  id: string;
  userId: string;
  name: string;
  publicKey: string;
  alg: number;
  signCount: number;
  transports: string[];
  createdAt: string;
  usedAt: string;
}
/** One line of the activity log (ADR 0106 d2). `who` is the name as it was, kept after the person is gone. */
export interface ActivityEntry {
  id: string;
  at: string;
  userId: string;
  who: string;
  action: string;
  target: string;
  /** '' in the admin; a key's name when a program or an AI agent did it with one. */
  via: string;
  address: string;
}
export const PASSKEYS_MAX = 20;
/** How long the activity log keeps what happened. */
export const ACTIVITY_DAYS = 180;
/** What a one-time link is for: the first owner, someone invited, a new password. */
export type LinkKind = 'setup' | 'invite' | 'reset';

/** How many publications of one page or entry are kept, to bring back. */
/**
 * Where the style is kept in `meta`: the names it had when it was called a
 * theme. Only the program reads them, so they stay as they are (ADR 0121 d3).
 */
export const STYLE_KEY = 'theme';
export const PUBLISHED_STYLE_KEY = 'theme:published';

export const VERSIONS_KEPT = 20;
/** How long a decided proposal is kept, and an accepted one can be taken back (ADR 0166 d5). */
export const PROPOSAL_DAYS = 30;
/** For how many seconds someone who said they have a page open is still shown as editing it (ADR 0098 d2). */
export const EDITING_SEEN = 45;

/** The longest password taken: hashing more costs time and proves nothing. */
export const PASSWORD_MAX = 200;
export const PASSWORD_MIN = 10;
/** An address as it is kept, lower case; empty when it is not one. */
export const cleanEmail = (value: string): string => {
  const email = value.trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && email.length <= 254 ? email : '';
};
/** What is wrong with a password, or nothing. Said before a one-time link is spent. */
export const passwordProblem = (password: string): string =>
  password.length < PASSWORD_MIN ? `a password has at least ${PASSWORD_MIN} characters` : password.length > PASSWORD_MAX ? `a password has at most ${PASSWORD_MAX} characters` : '';
/** How a database is opened (ADR 0098 d5). */
export interface OpenOptions {
  /** Runs before an existing site changes shape: from the version it is at to this program's. A failure stops the opening, and nothing is changed. */
  beforeMigrating?: (store: Store, from: number, to: number) => Promise<void>;
  /** Where each step is said. */
  log?: (line: string) => void;
  /**
   * Where the library's files are kept (ADR 0100 d1). Left out: the S3 storage
   * the owner chose, or else the folder `mediaFolder` names, or memory for a
   * site in memory.
   */
  media?: MediaFiles;
  /**
   * Where the site's key for signing in is kept, outside the database (ADR
   * 0106, amended 2026-12-20). Left out: `UHLAKA_AUTH_KEY`, or else the
   * site's key file (`placeFor`). Null, as on a Cloudflare Worker given no
   * key: in the database, as before.
   */
  authKey?: AuthKeyPlace | null;
}
