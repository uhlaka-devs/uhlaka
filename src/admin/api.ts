/**
 * The admin's calls to the editing server. On one's own computer they carry
 * the key from the address the command printed; on a served admin, the
 * session cookie and a header only the admin's own page sends (ADR 0022).
 */
import type { AccountSection, Closed, Audience, BlockGroupId, Audiences, Block, Level, ExtensionAction, Form, Redirect, RedirectProblem, RedirectRefused, ExtensionCollection, ExtensionTemplates, ExtensionType, Page, Post, ShopSettings, Site, SiteStyle, OrderState, Coupon, Popup, FieldIssue, KeptPart, PersonBrought, Words } from '../core/index.ts';
import { SECTION_KIND, SITE_PAGE_KIND } from '../core/index.ts';
import type { GoogleReport } from '../parts/shop/google.ts';
export type { GoogleReport };
import type { DownloadShown, Order } from '../parts/shop/pages.ts';
import type { ViewDocument } from '../view/index.ts';
import type { ExtensionOffer } from '../site/extensions.ts';
import type { ImportPreview, ImportProgress } from '../site/server.ts';
import type { BackupSettings, BackupsShown } from '../site/backup.ts';
import type { Readiness } from '../site/readiness.ts';
import type { SeoRow } from '../site/seo-table.ts';
export type { SeoRow };
/** Search Console as the admin shows it (ADR 0077 d3). */
export type { BackupSettings, BackupsShown };
import type { UploadProblem, UploadSettings, UploadShown, UploadStatus } from '../site/upload.ts';
import type { HostSite } from '../site/hosts.ts';
export type { HostSite, UploadProblem, UploadSettings, UploadShown, UploadStatus };

export type { ImportPreview, ImportProgress };
import type { Comment, ExtensionStopped, Message, NotFound, Role, User } from '../site/store.ts';
import type { MetricsSnapshot, Waiting } from '../site/metrics.ts';
import type { Health } from '../site/operator.ts';
export type { Comment, Message, NotFound, Role, User };

/** What Conversations in the admin shows (ADR 0120 d9). */
export interface Moderation {
  comments: Comment[];
  topics: { type: string; slug: string; title: string; text: string; name: string; question: boolean; at: string }[];
  reports: Record<string, { count: number; reasons: string[] }>;
  conversations: Record<string, { question?: true; closed?: true; pinned?: true; answer?: string; by?: string }>;
  /** Long conversations' summaries (d7): written by an extension, waiting for a moderator, or shown. */
  summaries: { type: string; slug: string; language: string; title: string; shown: string; waiting: string; by: string; count: number; at: string }[];
  trust: number;
}

/** The person signed in, as the admin is told. */
export interface SharedStatus {
  kind: 'valkey' | 'local' | 'd1';
  address: string;
  up: boolean;
  error: string;
}

/** Settings → Performance: what is in use, and the address set (its password left out). */
export interface Performance {
  status: SharedStatus;
  address: string;
  /** Set by UHLAKA_VALKEY_URL on the server, which the admin cannot change. */
  fromEnvironment: boolean;
  /** What /_/health says, and this process's numbers, as /_/metrics gives them (ADR 0110 d4, d5). Not after a change of address. */
  health?: Health;
  numbers?: MetricsSnapshot;
  waiting?: Waiting;
}

/** An action an extension offers on an order (ADR 0076 d4.2), in the admin's language. */
export interface OrderAction {
  extension: string;
  action: string;
  label: string;
}

/** A gift card as the Gift cards screen lists it (ADR 0135 d2): never its code. */
export interface GiftCardShown {
  id: string;
  last4: string;
  currency: string;
  value: number;
  balance: number;
  state: 'active' | 'stopped';
  ends: string;
  source: 'order' | 'owner' | 'refund';
  order: string;
  to: { name: string; email: string; from: string; message: string; day: string };
  sentAt: string;
  sendOn: string;
  createdAt: string;
}
/** Where a gift card paid, or was given back (a negative sum), in its currency. */
export interface GiftCardUse {
  order: string;
  number: number;
  value: number;
  at: string;
}

/** What an order offers to give back (ADR 0135 d1): what is left, and whether the way that paid gives money back by itself. */
export interface RefundOffer {
  left: { lines: number[]; shipping: number; money: number };
  provider: boolean;
}

/** An order's invoices (ADR 0081 d2): whether they are on, who makes them (ADR 0122 d1), and each asked for. */
export interface OrderInvoices {
  when: 'off' | 'auto' | 'manual';
  maker: 'uhlaka' | 'app';
  by: string;
  list: {
    id: string;
    kind: 'invoice' | 'storno' | 'refund';
    state: 'waiting' | 'making' | 'made' | 'failed';
    series: string;
    number: string;
    link: string;
    file: string;
    said: string;
    createdAt: string;
    /** Where extensions sent it, and what came back (ADR 0122 d5). */
    sent: InvoiceSent[];
  }[];
}

/** Where an extension sent an invoice the site made, and what came back (ADR 0122 d5). */
export interface InvoiceSent {
  extension: string;
  place: string;
  state: 'sending' | 'sent' | 'accepted' | 'refused' | 'failed';
  reference: string;
  said: string;
  link: string;
  updatedAt: string;
}

/** A file an extension put on an order (ADR 0076 d4.4). */
export interface OrderFile {
  id: string;
  name: string;
  type: string;
  size: number;
  buyer: boolean;
  extension: string;
  createdAt: string;
}

/** An order as the Orders screen lists it (ADR 0065 d7). */
/** A review as the Reviews screen lists it (ADR 0126 d1). */
export interface ShopReview {
  id: string;
  /** `type/slug` */
  product: string;
  /** The order's number, and its id. */
  order: number;
  orderId: string;
  name: string;
  stars: number;
  body: string;
  language: string;
  state: 'waiting' | 'shown';
  answer: string;
  at: string;
  updated: string;
  /** Its pictures (ADR 0135 d7), each read with {@link api.reviewPicture}. */
  pictures?: string[];
}

export interface OrderListed {
  id: string;
  number: number;
  state: OrderState;
  createdAt: string;
  name: string;
  email: string;
  total: number;
  currency: string;
  items: number;
}
export type { Coupon, Order, OrderState };

/** Settings → Visitor accounts (ADR 0064): the switch, who may sign up, and, once on, the accounts and what could not be sent. */
export interface VisitorSettings {
  on: boolean;
  signup: 'open' | 'invite' | 'closed';
  privacy: string;
  /** The member levels the owner named (ADR 0064 d3), and the one each new account receives ('' for none). */
  levels: Level[];
  welcome: string;
  /** The ways a visitor signs in (ADR 0138 d2): at least one is on. */
  ways: { password: boolean; code: boolean; passkey: boolean; google: boolean; apple: boolean; microsoft: boolean; facebook: boolean; openid: boolean };
  /** The owner's app at each provider (ADR 0138 d5): never its secret, only whether one is kept. */
  providers: Record<VisitorProvider, ProviderAppShown>;
}
export type VisitorProvider = 'google' | 'apple' | 'microsoft' | 'facebook' | 'openid';
export interface ProviderAppShown {
  id: string;
  team: string;
  key: string;
  tenant: string;
  /** Another provider's (ADR 0138 a5): its issuer, and the name on its button. */
  issuer: string;
  label: string;
  secretSet: boolean;
  /** It has what its provider needs, so it may be tried and turned on. */
  ready: boolean;
}
/** What the owner sends of an app: a secret left out keeps the one saved. */
export interface ProviderAppGiven {
  id?: string;
  secret?: string;
  team?: string;
  key?: string;
  tenant?: string;
  issuer?: string;
  label?: string;
}
export interface VisitorInfo {
  id: string;
  email: string;
  name: string;
  language: string;
  createdAt: string;
  confirmedAt: string | null;
  lastAt: string | null;
  invited: boolean;
  levels: string[];
  /** Their public profile's id, when they gave a picture (ADR 0130): it is served at `/_/people/<id>/picture`. */
  picture?: string;
}
export interface VisitorsShown {
  settings: VisitorSettings;
  /** Whether the site has a mail server and a sender. */
  mail: boolean;
  /** Where providers send visitors back, before the provider's name: '' while the site has no address (ADR 0138 d5). */
  returnTo?: string;
  /** Whether the site's own address is set; without it, the return address is the one the admin is opened at. */
  siteAddress?: boolean;
  visitors?: VisitorInfo[];
  waiting?: number;
  failed?: { id: string; to: string; what: string; error: string; failedAt: string }[];
}
/** Settings → E-mail (ADR 0064 d5): the server, its password only said to be set. */
export interface MailShown {
  settings: { host: string; port: number; security: 'tls' | 'plain'; user: string; from: string; passwordSet: boolean };
  fromEnvironment: { server: boolean; from: boolean };
  ready: boolean;
  /** The site runs on Cloudflare, which closes port 25 (ADR 0116 d6). */
  cloudflare?: boolean;
  /** Mail goes through Cloudflare's Email Service when no server is set here (ADR 0124 d3). */
  platform?: boolean;
}
export interface MailTemplate {
  subject: string;
  text: string;
}
export interface MailTemplates {
  languages: string[];
  names: string[];
  /** The messages extensions declare, by `extension:message`: the extension's name and the message's subject. */
  labels: Record<string, string>;
  defaults: Record<string, Record<string, MailTemplate>>;
  saved: Record<string, Record<string, MailTemplate>>;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** A few words about them, shown under what they wrote (ADR 0055 d3). */
  bio: string;
  /** Their picture from the media library (ADR 0056 d2); '' for none. */
  picture: string;
  /** Whether they see the admin bar over the site (ADR 0075). */
  bar: boolean;
  /** Whether signing in asks them for a code from an app too (ADR 0105). */
  twoFactor?: boolean;
  /** How many passkeys they have (ADR 0106 d1). */
  passkeys?: number;
}
/** The password was right and a second factor is set: a code or a passkey comes next, with this ticket (ADR 0105 d3, ADR 0106 d1). */
/** A ready-made site as its card shows it (ADR 0123). */
export interface ReadyCard {
  id: string;
  name: string;
  line: string;
  /** The extension that brought it, or '' for the program's own. */
  extension: string;
  needs: { name: string; on: boolean; installed: boolean; displayName: string }[];
}

/** What copying one did: the import's report, the backup made before, and the extensions it went without. */
export interface ReadyReport {
  pages: number;
  entries: number;
  images: number;
  notes: string[];
  backup: string | null;
  left: string[];
}

/** A site written from a description (ADR 0157): who writes it, what is kept of it, and whether the site may take it whole. */
export interface SiteDraftState {
  by: string | null;
  blank: boolean;
  draft: {
    status: 'running' | 'done' | 'failed';
    at: string;
    description: string;
    changes: string[];
    error: string;
    site: { style: string; palette: string; pages: { slug: string; title: string; parts: string[] }[]; fill: { page: string; part: string }[]; check: { page: string; text: string }[] } | null;
  } | null;
}

/** The address of a ready-made site's picture. */
export const readyPicture = (id: string): string => `/api/ready-sites/${encodeURIComponent(id)}/picture`;

export interface CodeNeeded {
  twoFactor: true;
  ticket: string;
  /** Whether a code from an app is taken; whether one of their passkeys is. */
  code?: boolean;
  passkey?: boolean;
}
/** A passkey as Me lists it (ADR 0106 d1). */
export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  usedAt: string;
}
/** One of one's sessions (ADR 0106 d3). */
export interface SessionInfo {
  id: string;
  how: string;
  agent: string;
  address: string;
  createdAt: string;
  seenAt: string;
  current: boolean;
}
/** A line of the activity log (ADR 0106 d2). */
export interface ActivityLine {
  id: string;
  at: string;
  userId: string;
  who: string;
  action: string;
  target: string;
  via: string;
  address: string;
}
/** Me → Two-factor (ADR 0105 d2). */
export interface TwoFactorState {
  on: boolean;
  codesLeft: number;
  me: Me;
  /** Ten new backup codes, shown once. */
  backupCodes?: string[];
}
/** Someone who may be named an entry's author (ADR 0055 d2). */
export interface Person {
  id: string;
  name: string;
  role: Role;
}
export type { NotePerson, NoteShown, NoteThread } from '../site/notes.ts';
import type { NoteThread } from '../site/notes.ts';
export interface NotesState {
  notes: NoteThread[];
  /** How many conversations, on any page, wait for this person. */
  waiting: number;
}
/** Where an entry is in its review (ADR 0055 d4). */
export interface ReviewInfo {
  state: 'waiting' | 'returned';
  note: string;
  at: string;
}
export interface People {
  users: User[];
  me: Me;
  /** Whether everyone must have a second factor (ADR 0106 d4). */
  secondFactorRequired?: boolean;
  /** A one-time link just made, for the owner to send. */
  link?: string;
}

/** Who is signed in, as the screens that hide what the server would refuse ask it (ADR 0055 d1); set once the admin knows. */
export const signedIn = { staff: true };

/** A call refused because nobody is signed in: the admin shows the sign-in form. */
export class SignInNeeded extends Error {}
/** The site requires a second factor and this person has none yet (ADR 0106 d4): only setting one up is open. */
export class SecondFactorNeeded extends Error {}
export interface ImportChoices {
  /** Kinds of entry to bring as content types. */
  types: string[];
  /** Categories of posts to bring as content types of their own. */
  categories: string[];
  images: boolean;
  /** Take the site's name, language, address and menu from the old site. */
  settings: boolean;
  /** A WooCommerce shop's products, coupons and reviews (ADR 0136): null leaves them out. */
  shop?: { currency: string; prices: 'with' | 'without'; weight: 'kg' | 'g' | 'lb' | 'oz' } | null;
}

/** The query that says whether a WooCommerce shop comes, and what the owner said of it (ADR 0136 d3). */
const shopQuery = (shop: ImportChoices['shop']): string =>
  shop ? `&currency=${encodeURIComponent(shop.currency)}&prices=${shop.prices}&weight=${shop.weight}` : '&shop=0';

/** What is being edited: `page`, or the name of a content type (`posts`, `projects`). All are made of blocks. */
export type Kind = string;
export type Doc = Page | Post;

export interface PageInfo {
  slug: string;
  title: string;
  /** Asked to be in the automatic menu. Posts have no such wish. */
  inMenu?: boolean;
  published: boolean;
  changed: boolean;
  /** A page: the main page it is of, its language, and how it is translated (ADR 0032). */
  of?: string;
  language?: string;
  translated?: boolean;
  split?: boolean;
  /** How many of its texts still show the main language's words. */
  missing?: number;
}
/** What the builder is told of a page that is a translation (ADR 0032). */
export interface TranslationInfo {
  of: string;
  language: string;
  split: boolean;
}
/** A section (ADR 0033): where it is shown, and the languages it is translated into. */
export interface SectionInfo {
  slug: string;
  title: string;
  published: boolean;
  changed: boolean;
  usedOn: string[];
  languages: string[];
  /** Shown as a pop-up (ADR 0107 d4), with where, when, how often and how. */
  popup?: Popup;
}
export interface PostInfo extends PageInfo {
  date: string;
  /** The titles of the entries that link to it (ADR 0052 d4). */
  usedBy?: string[];
  /** The languages it is in besides the main one, each at its address in the editor (ADR 0054). */
  translations?: { language: string; slug: string; missing: number; split: boolean; /** Its own title there (ADR 0154 d6); absent while it has the main one's. */ title?: string }[];
  /** Its categories and tags, which each language may write its own way (ADR 0054 d3). */
  terms?: string[];
  /** Its categories alone, which a category's own page is chosen by (ADR 0152 d4) and the list of links offers (ADR 0149 d3). */
  categories?: string[];
  /** Written only in this other language (ADR 0117 d6). */
  only?: string;
  /** The id of whoever wrote it (ADR 0055 d2); none for an entry made before. */
  author?: string;
  /** Sent for review, or sent back (ADR 0055 d4). */
  review?: ReviewInfo;
}
/** A content type's own page (ADR 0015): whether it has one, and whether visitors see what is being worked on. */
export interface TemplateInfo {
  custom: boolean;
  published: boolean;
  changed: boolean;
}
/** The forms, where each is shown, and how many messages each has (ADR 0049). */
export interface FormsState {
  forms: Form[];
  usedOn: Record<string, string[]>;
  counts: Record<string, number>;
}
/** A form as a block chooses it (ADR 0049). */
export interface FormInfo {
  name: string;
  title: string;
}
export interface Lists {
  templates: Record<string, TemplateInfo>;
  pages: PageInfo[];
  sections: SectionInfo[];
  forms: FormInfo[];
  posts: PostInfo[];
  /** Each content type's entries, by the type's name. */
  entries: Record<string, PostInfo[]>;
}
export interface State {
  site: Site;
  siteStyle: SiteStyle;
  /** The style being worked on differs from the published one. */
  siteStyleChanged: boolean;
  siteStyles: SiteStyle[];
  /** The ready-made styles an extension brought, by name: the extension's (ADR 0123 p4). */
  siteStylesFrom?: Record<string, string>;
  /** English, and every language pack the installation has (ADR 0021). */
  languages: LanguageInfo[];
  /** The owner's only: the community's languages this installation could download (ADR 0137 d4). */
  offeredLanguages?: OfferedLanguage[];
  me: Me;
  /** Who has an account, for an entry's author and the names in the lists (ADR 0055). */
  people: Person[];
  /** How many conversations between colleagues wait for this person (ADR 0160 d3). */
  notesWaiting: number;
  /** The admin is served to others, with accounts; false on one's own computer. */
  accounts: boolean;
  /** On one's own computer: the site's file, for `uhlaka mcp` (ADR 0103 d5). */
  siteFile?: string;
  /** Where the site's processes share what they keep, and whether Valkey answers (ADR 0044 d4). */
  shared: SharedStatus;
  /** The last backup failed (ADR 0051 d6); told to the owner only. */
  backupFailed: boolean;
  /** A static site with no copy kept elsewhere: it exists only on this computer (ADR 0086 d8). The owner's only. */
  alone: boolean;
  extensions: ExtensionInfo[];
  /** The shop's settings (ADR 0065 d10): while off, no "sells" on a type and no product fields. */
  shop: ShopSettings;
  /** Visitor accounts are on (ADR 0064 d8): My account is a page of the site to design (ADR 0089 d5). */
  visitorAccounts: boolean;
  /** The site is closed to visitors (ADR 0139 d8); null while everyone sees it. */
  closed: Closed | null;
  /** The proposal this tab works in (ADR 0166), and how many wait for the owner. */
  proposal: { id: string; title: string; state: ProposalState } | null;
  proposalsWaiting: number;
  templates: Record<string, TemplateInfo>;
  pages: PageInfo[];
  sections: SectionInfo[];
  forms: FormInfo[];
  posts: PostInfo[];
  entries: Record<string, PostInfo[]>;
}

import type { Proposal as KeptProposal, ProposalClash, ProposalState, ProposedChange } from '../site/proposals.ts';
export type { ProposalClash, ProposedChange };
/** A proposal as its screen lists it (ADR 0166): with the name of who made it. */
export type Proposal = KeptProposal & { changes: ProposedChange[]; by: string };
export interface Proposals {
  proposals: Proposal[];
  waiting: number;
}

/** Something deleted, kept for a while (ADR 0155). `kind`: `page`, `section` or a type's id. */
export interface TrashItem {
  id: string;
  kind: string;
  slug: string;
  title: string;
  published: boolean;
  userId: string;
  at: string;
}
interface Trash {
  trash: TrashItem[];
  days: number;
}

/** An installed extension as the admin is told (ADR 0026). The owner is told more. */
export interface ExtensionInfo {
  name: string;
  displayName: string;
  description: string;
  version: string;
  publisher: string;
  enabled: boolean;
  actions: Pick<ExtensionAction, 'name' | 'label' | 'on' | 'ask' | 'each'>[];
  messages: Record<string, Record<string, string>>;
  /** The blocks it adds to the site's pages (ADR 0062 d6). */
  blocks?: { name: string; label: string; group: BlockGroupId; asks?: 'questions' }[];
  /** The ready-made templates it brings for its types (ADR 0090 d5), by the trait as the extension names it. */
  templates?: ({ trait: string } & ExtensionTemplates)[];
  sha256?: string;
  asks?: ExtensionOffer['asks'];
  views?: ViewDocument[];
  collections?: ExtensionCollection[];
  /** The content types it brings that the site lacks: named by the owner before it is turned on (ADR 0089 d1). */
  unnamed?: ExtensionType[];
  /** The title of the section of My account it shows a visitor (ADR 0089 d6); '' for none. */
  account?: string;
  /** Why it is off for this version of the program (ADR 0096 d4), or null. */
  outside?: string | null;
  /** Why the program turned it off after it crashed too often (ADR 0110 d2), or null. */
  stopped?: ExtensionStopped | null;
  /** The key it was signed by (ADR 0096 d2), or null. */
  signedBy?: { key: string; fingerprint: string } | null;
}
export type { ExtensionOffer };

/** One extension the list offers (ADR 0096 d3), as this site sees it. */
export interface CatalogItem {
  name: string;
  displayName: string;
  description: string;
  publisher: string;
  version: string;
  /** The version installed here, or null. */
  installed: string | null;
  /** Newer than the one installed. */
  newer: boolean;
  /** Why it does not work with this version of the program, or null. */
  outside: string | null;
  /** What changed since the version installed (the newest version's, when none is). */
  changes: { version: string; notes: string }[];
}
/** A key the owner trusted (ADR 0096 d2). */
export interface TrustedKeyInfo {
  key: string;
  publicKey: string;
  publisher: string;
  trustedAt: string;
  fingerprint: string;
}

/** The Statistics screen (ADR 0062 d8): the extension that keeps them, and the packed one the owner is offered. */
export interface StatsState {
  zone: string;
  installed: { version: string; enabled: boolean } | null;
  offer: ExtensionOffer | null;
  extensions: ExtensionInfo[];
}

export interface LanguageInfo {
  language: string;
  name: string;
  /** How much of English the pack says, from 0 to 1. */
  coverage: number;
  /** How much of it people reviewed, from 0 to 1 (ADR 0137 d7). */
  reviewed: number;
}

/** A language of the community's list, not downloaded yet (ADR 0137 d4). */
export interface OfferedLanguage {
  language: string;
  name: string;
  /** How much is translated, AI drafts counting, and how much people reviewed, from 0 to 1. */
  translated: number;
  reviewed: number;
}

export interface MediaItem {
  name: string;
  /** What it is (ADR 0046). */
  kind: 'image' | 'document' | 'audio' | 'video' | 'captions';
  path: string;
  type: string;
  size: number;
  /** Its name in the library (ADR 0072 d2). */
  label: string;
  /** The words a picture is offered with when put on a page (ADR 0072 d3). */
  alt: string;
  uploadedAt: string;
  width: number;
  height: number;
  /** The widths of its smaller copies (ADR 0005 d8), made by the server (ADR 0100 d3). */
  variants: number[];
  /** The point that stays in sight when a page crops the picture, in percent (ADR 0100 d4); none: the middle. */
  focus?: { x: number; y: number };
  /** A document of the library (ADR 0169 d1): `path` is then its fixed address, `name` its current version's file. */
  document?: { name: string; category: string; published: boolean; limit: DocumentLimit; versions: number };
}

/** Who may open a document (ADR 0169 d6): everyone, visitors signed in, or members of chosen levels. */
export type DocumentLimit = { who: 'signed' } | { who: 'members'; levels: string[] } | null;

/** A category of documents (ADR 0169 d2). */
export interface DocumentCategory {
  id: string;
  parent: string;
  name: string;
  slug: string;
  position: number;
}

/** A document of the library, with its versions when read alone. */
export interface LibraryDocument {
  name: string;
  title: string;
  category: string;
  file: string;
  size: number;
  type: string;
  published: boolean;
  limit: DocumentLimit;
  createdAt: string;
  updatedAt: string;
  versions: number;
  path: string;
  history?: { file: string; size: number; at: string; by: string }[];
}

/** What a file dropped on Media would do (ADR 0169 d5). */
export interface DocumentPlan {
  label: string;
  name: string;
  replaces: { name: string; title: string; category: string } | null;
}

type DocumentsListed = { documents: LibraryDocument[]; categories: DocumentCategory[] };

/** An S3 storage, as Settings and Deploy keep it (ADR 0086 d9, ADR 0100 d2). */
export interface MediaStorageSettings {
  on: boolean;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  prefix: string;
  publicUrl: string;
  /** A second bucket, private, for the files sold and the pictures in reviews (ADR 0163); empty: they stay on the server. */
  privateBucket?: string;
}

/** Where the library's files are kept, and a move under way (ADR 0100 d2); `shop`: where the files sold are (ADR 0163). */
export interface MediaStorageState {
  place: { kind: 'disk' | 's3' | 'memory' | 'r2'; where: string; folder: string; shop: string };
  storage: MediaStorageSettings | null;
  moving: { to: 'disk' | 's3'; done: number; of: number; ended: string } | null;
  trial: boolean;
}

const hash = new URLSearchParams(location.hash.slice(1));
const token = hash.get('token') ?? '';
/** What the first page is told after a site was imported (ADR 0086 d10): whether it came with its owner, and who is signed in. */
export interface Imported {
  imported: true;
  owner: boolean;
  me?: Me;
  site: { name: string; language: string };
}

/** A one-time link's secret: the first owner, an invitation, a new password. */
export const linkSecret = hash.get('link') ?? '';
/** The public API (ADR 0101): the admin opens, saves and publishes content through it, as any front end can (ADR 0104). */
const V1 = '/api/v1';
/** Where a page or an entry is in the public API; null for what the builder alone edits (sections, a type's page, the site's own pages). */
function v1Of(kind: Kind): string | null {
  if (kind === 'page') return `${V1}/page`;
  if (kind === SECTION_KIND || kind.startsWith('template:') || kind.startsWith(SITE_PAGE_KIND)) return null;
  return `${V1}/types/${encodeURIComponent(kind)}/entry`;
}
/** The proposal this tab works in (ADR 0166 d3): kept for the tab, so a reload stays in it and another tab is on the site itself. */
const PROPOSAL_KEY = 'uhlaka:proposal';
const proposal = sessionStorage.getItem(PROPOSAL_KEY) ?? '';
/** Added to the canvas's stylesheet's address, so it is the proposal's. */
export const proposalQuery = proposal ? `?proposal=${encodeURIComponent(proposal)}` : '';
/** Works in a proposal from now on, or on the site again with ''. The admin starts afresh, so nothing of one shows in the other. */
export function enterProposal(id: string): void {
  if (id) sessionStorage.setItem(PROPOSAL_KEY, id);
  else sessionStorage.removeItem(PROPOSAL_KEY);
  // The key in the address stays; the screen starts at the pages, or at the proposals when it is left.
  const kept = new URLSearchParams(location.hash.slice(1));
  kept.set('at', id ? 'pages' : 'proposals');
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${kept}`);
  location.reload();
}
const who = (): Record<string, string> => ({ ...(token ? { 'x-uhlaka-token': token } : { 'x-uhlaka-request': '1' }), ...(proposal ? { 'x-uhlaka-proposal': proposal } : {}) });

/** The site changed under a proposal since it was written, or since it was accepted (ADR 0166 d5): what, to ask before replacing it. */
export class SiteMoved extends Error {
  constructor(readonly clashes: ProposalClash[], message: string) {
    super(message);
  }
}

/** Someone else saved what is being saved, after it was opened here (ADR 0098 d1): who, and when. */
export interface SaveConflict {
  /** Their save: what to send as `revision` to keep one's own over it. */
  revision: string;
  at: string;
  /** Their name; '' when it is not known (saved on one's own computer, or before this was kept). */
  name: string;
  /** It was oneself, in another window. */
  you: boolean;
}
export class SavedByOther extends Error {
  constructor(readonly conflict: SaveConflict) {
    super('someone saved this after you opened it');
  }
}

/** An entry not published because its fields break their rules (ADR 0109 d1): what each breaks, for the form to show. */
export class FieldsRefused extends Error {
  constructor(readonly issues: FieldIssue[], message: string) {
    super(message);
  }
}

/** A page not published because it still holds example words (ADR 0107 d1, ADR 0123 p2): which. */
export class ExamplesLeft extends Error {
  constructor(readonly examples: string[], message: string) {
    super(message);
  }
}

async function answer<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string; signIn?: boolean; conflict?: SaveConflict; clashes?: ProposalClash[]; fields?: FieldIssue[]; examples?: string[] };
  if (response.status === 422 && Array.isArray(data.fields)) throw new FieldsRefused(data.fields, data.error ?? 'the entry cannot be published yet');
  if (response.status === 401 && data.signIn) throw new SignInNeeded(data.error ?? 'sign in first');
  if (response.status === 403 && (data as { secondFactor?: boolean }).secondFactor) throw new SecondFactorNeeded(data.error ?? 'set up a second factor first');
  if (response.status === 409 && data.conflict) throw new SavedByOther(data.conflict);
  if (response.status === 409 && Array.isArray(data.clashes)) throw new SiteMoved(data.clashes, data.error ?? 'the site changed since');
  if (response.status === 409 && Array.isArray(data.examples)) throw new ExamplesLeft(data.examples, data.error ?? 'the page still holds example words');
  if (!response.ok) throw new Error(data.error ?? `request failed (${response.status})`);
  return data;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  return answer<T>(
    await fetch(path, {
      method,
      headers: { ...who(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

/** A file as the whole body of a call. */
async function send<T>(path: string, file: Blob): Promise<T> {
  return answer<T>(await fetch(path, { method: 'POST', headers: { ...who(), 'content-type': 'application/octet-stream' }, body: file }));
}

/** The owner's security screen (ADR 0133): each check, as the server found it. */
export type { SecurityCheck, SecurityReport } from '../site/security.ts';
import type { SecurityReport } from '../site/security.ts';
import type { UpdateStatus, UpdateWay } from '../site/self-update.ts';
export type { UpdateStatus, UpdateWay };
/** The update button (ADR 0167): what is newer and what it fixes, how this installation is updated, how the last update went. */
export interface ProgramUpdate {
  version: string;
  latest: string;
  newer: boolean;
  notes: { name: string; url: string; body: string } | null;
  way: UpdateWay;
  status: UpdateStatus | null;
  asked: string;
}

/** A key for the public API as the admin lists it (ADR 0101 d2); its secret is shown once, when it is made. */
export interface ApiKeyInfo {
  id: string;
  name: string;
  scopes: string[];
  review: boolean;
  createdAt: string;
  usedAt: string;
  mine: boolean;
  /** Whose it is: told to the owner, who sees everyone's. */
  person?: string;
  /** As whom it acts: its person's role, or a contributor's when it sends for review (ADR 0108 d3). */
  role?: Role | '';
  /** When it was paused; '' while it works (ADR 0108 d3). */
  pausedAt?: string;
  /** When it stops working; '' for never (ADR 0133 d4). */
  endsAt?: string;
}
/** A webhook as the owner sees it (ADR 0102); its secret is shown once, when it is made. */
export interface WebhookInfo {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  deliveries: { id: string; event: string; state: 'waiting' | 'sent' | 'failed'; tries: number; code: number; error: string; createdAt: string }[];
}
export interface Webhooks {
  hooks: WebhookInfo[];
  events: string[];
}
export interface ApiKeys {
  keys: ApiKeyInfo[];
}

/** A typeface of the site's own: a Google family it keeps, or a face the owner uploaded. */
export interface SiteFont {
  name: string;
  label: string;
  faces: { family: string; file: string; weight: string; style: 'normal' | 'italic'; range: string }[];
}
/** A family of the Google Fonts catalogue, and the scripts it has. */
export interface GoogleFamily {
  family: string;
  category: string;
  subsets: string[];
}

/** A choice an extension adds to "Who sees it": those it lets in (ADR 0089 d7). */
export interface AccessChoice {
  extension: string;
  title: string;
  types: string[];
}

/** What the server asks a browser to make a passkey with, its bytes in Base64url (ADR 0106 d1). */
export interface PasskeyCreation {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[];
  timeout: number;
  attestation: 'none';
  authenticatorSelection: { residentKey: 'required'; requireResidentKey: boolean; userVerification: 'required' };
  excludeCredentials: { type: 'public-key'; id: string; transports?: string[] }[];
}
export interface PasskeyRequest {
  challenge: string;
  rpId: string;
  timeout: number;
  userVerification: 'required' | 'preferred';
  allowCredentials: { type: 'public-key'; id: string; transports?: string[] }[];
}

/** How many calls a minute the public API takes (ADR 0140): without a key, by address; with one; and of those, writes. */
export interface ApiLimits {
  address: number;
  key: number;
  writes: number;
}

/** What the owner sets of the public API under Me → API keys. */
export interface ApiAccess {
  origins: string[];
  preview: string;
  limits: ApiLimits;
  defaults: ApiLimits;
}

export const api = {
  hasToken: token !== '',
  offerExtension: (file: Blob) => send<{ offer: ExtensionOffer }>('/api/extensions/offer', file),
  installExtension: (file: Blob, sha256: string) => send<{ extensions: ExtensionInfo[] }>(`/api/extensions/install?sha256=${sha256}`, file),
  /** Turned on, `types` gives the names the owner chose for the types it brings, by trait (ADR 0089 d1). */
  enableExtension: (name: string, enabled: boolean, types?: Record<string, { name: string; singular: string }>) => call<{ extensions: ExtensionInfo[] }>('PUT', `/api/extensions/${name}`, { enabled, ...(types ? { types } : {}) }),
  extensionCatalog: () => call<{ catalog: CatalogItem[] | null }>('GET', '/api/extensions/catalog'),
  offerFromCatalog: (name: string) => call<{ offer: ExtensionOffer }>('POST', `/api/extensions/catalog/${name}/offer`, {}),
  installFromCatalog: (name: string, sha256: string) => call<{ extensions: ExtensionInfo[]; catalog: CatalogItem[] | null }>('POST', `/api/extensions/catalog/${name}/install?sha256=${sha256}`, {}),
  extensionKeys: () => call<{ keys: TrustedKeyInfo[] }>('GET', '/api/extensions/keys'),
  removeExtensionKey: (publicKey: string) => call<{ keys: TrustedKeyInfo[] }>('DELETE', `/api/extensions/keys?key=${encodeURIComponent(publicKey)}`),
  uninstallExtension: (name: string) => call<{ extensions: ExtensionInfo[] }>('DELETE', `/api/extensions/${name}`),
  extensionRows: (name: string, collection: string) => call<{ rows: Record<string, unknown>[] }>('GET', `/api/extensions/${name}/rows/${collection}`),
  saveExtensionRow: (name: string, collection: string, row: Record<string, unknown>, id: string | null) => call<{ rows: Record<string, unknown>[] }>('PUT', `/api/extensions/${name}/rows/${collection}`, { id, row }),
  deleteExtensionRow: (name: string, collection: string, id: string) => call<{ rows: Record<string, unknown>[] }>('DELETE', `/api/extensions/${name}/rows/${collection}?id=${encodeURIComponent(id)}`),
  runExtensionAction: (name: string, action: string, input: Record<string, unknown>) => call<{ answer: unknown }>('POST', `/api/extensions/${name}/run/${action}`, { input }),
  /** A part of a list of people from another service (ADR 0159), at most `PEOPLE_AT_ONCE`, for the action that takes it. */
  bringPeople: (name: string, action: string, people: PersonBrought[], file: string) => call<{ added: number; skipped: number }>('POST', `/api/extensions/${name}/run/${action}`, { people, file, agreed: true }),
  runOnBlock: (name: string, action: string, block: Block, slug: string, ask: Record<string, string>, fixed = false) => call<{ block: Block }>('POST', `/api/extensions/${name}/run/${action}`, { block, slug, ask, fixed }),
  runOnPage: (name: string, action: string, page: Doc, ask: Record<string, string>, fixed = false) => call<{ page: Page }>('POST', `/api/extensions/${name}/run/${action}`, { page, ask, fixed }),
  runEachLanguage: (name: string, action: string, slug: string, kind: Kind, ask: Record<string, string>) => call<{ done: string[]; skipped: string[] } & Lists>('POST', `/api/extensions/${name}/each/${action}`, { slug, kind, ask }),
  state: async () => {
    try {
      return await call<State>('GET', '/api/state');
    } catch (error) {
      // The proposal this tab worked in was decided or deleted: back to the site.
      if (proposal && !(error instanceof SignInNeeded) && !(error instanceof SecondFactorNeeded)) enterProposal('');
      throw error;
    }
  },
  proposals: () => call<Proposals>('GET', '/api/proposals'),
  startProposal: (title: string, note: string) => call<Proposals & { proposal: Proposal }>('POST', '/api/proposals', { title, note }),
  sendProposal: (id: string) => call<Proposals>('POST', '/api/proposals/send', { id }),
  proposalLink: (id: string) => call<{ path: string; until: string }>('POST', '/api/proposals/link', { id }),
  /** `seen`: the proposal's `updatedAt` as it was shown, so nothing written since is accepted unseen. */
  acceptProposal: (id: string, seen: string, anyway: boolean) => call<Proposals & Lists>('POST', '/api/proposals/accept', { id, seen, anyway }),
  refuseProposal: (id: string, note: string) => call<Proposals>('POST', '/api/proposals/refuse', { id, note }),
  takeProposalBack: (id: string, anyway: boolean) => call<Proposals & Lists>('POST', '/api/proposals/back', { id, anyway }),
  deleteProposal: (id: string) => call<Proposals>('DELETE', `/api/proposals?id=${encodeURIComponent(id)}`),
  /** A page at another address (ADR 0036), or an entry of the type `kind` (ADR 0152 d1). */
  move: (from: string, to: string, kind = 'page') => call<{ page: Page } & Lists>('POST', '/api/move', { from, to, ...(kind === 'page' ? {} : { kind }) }),
  forms: () => call<FormsState>('GET', '/api/forms'),
  /** The blocks kept as ready-made (ADR 0107 d8). */
  parts: () => call<{ parts: KeptPart[] }>('GET', '/api/parts'),
  setParts: (parts: KeptPart[]) => call<{ parts: KeptPart[] }>('PUT', '/api/parts', { parts }),
  setForms: (forms: Form[]) => call<FormsState>('PUT', '/api/forms', { forms }),
  redirects: () => call<{ redirects: Redirect[] }>('GET', '/api/redirects'),
  setRedirects: (redirects: Redirect[]) => call<{ redirects: Redirect[] }>('PUT', '/api/redirects', { redirects }),
  importRedirects: (text: string) => call<{ redirects: Redirect[]; added: number; replaced: number; refused: RedirectRefused[] }>('POST', '/api/redirects/import', { text }),
  seoRows: () => call<{ rows: SeoRow[] }>('GET', '/api/seo'),
  setSeo: (row: { type: string; slug: string; seoTitle: string; description: string }) => call<{ row: SeoRow }>('PUT', '/api/seo', row),
  notFound: () => call<{ notFound: (NotFound & { likely?: string })[] }>('GET', '/api/not-found'),
  forgetNotFound: (path: string | null) => call<{ notFound: (NotFound & { likely?: string })[] }>('DELETE', path === null ? '/api/not-found' : `/api/not-found?path=${encodeURIComponent(path)}`),
  /** A page is opened through the public API, as any front end opens it (ADR 0104 d2). */
  page: async (slug: string, kind: Kind = 'page'): Promise<{ page: Doc; translation?: TranslationInfo; revision?: string | null }> => {
    const at = v1Of(kind);
    if (!at) return call('GET', `/api/page?kind=${kind}&slug=${encodeURIComponent(slug)}`);
    const read = await call<{ page?: Doc; entry?: Doc; translation?: TranslationInfo; revision?: string | null }>('GET', `${at}?draft=1&slug=${encodeURIComponent(slug)}`);
    return { page: (read.page ?? read.entry) as Doc, ...(read.translation ? { translation: read.translation } : {}), revision: read.revision ?? null };
  },
  translate: (slug: string, language: string, kind: Kind = 'page') => call<{ page: Page; translation: TranslationInfo } & Lists>('POST', '/api/translate', { slug, language, kind }),
  split: (of: string, language: string, kind: Kind = 'page') => call<{ page: Page; translation: TranslationInfo } & Lists>('POST', '/api/split', { of, language, kind }),
  /** "Ready to publish" (ADR 0162): what the site would get wrong, and one of its findings fixed. */
  check: () => call<{ check: Readiness }>('GET', '/api/check'),
  fix: (fix: { fix: string } & Record<string, string>) => call<{ places: number }>('POST', '/api/check/fix', fix),
  scheduled: () => call<{ scheduled: { kind: string; slug: string; at: string }[] }>('GET', '/api/schedule'),
  schedule: (kind: Kind, slug: string, at: string) => call<{ scheduled: { kind: string; slug: string; at: string }[] }>('POST', '/api/schedule', { kind, slug, at }),
  unschedule: (kind: Kind, slug: string) => call<{ scheduled: { kind: string; slug: string; at: string }[] }>('DELETE', `/api/schedule?kind=${encodeURIComponent(kind)}&slug=${encodeURIComponent(slug)}`),
  versions: (slug: string, kind: Kind = 'page') => call<{ versions: { at: string; title: string }[] }>('GET', `/api/versions?kind=${kind}&slug=${encodeURIComponent(slug)}`),
  version: (slug: string, at: string, kind: Kind = 'page') => call<{ page: Doc }>('GET', `/api/version?kind=${kind}&slug=${encodeURIComponent(slug)}&at=${encodeURIComponent(at)}`),
  /** With `revision`, refused (`SavedByOther`) when someone else saved it since (ADR 0098 d1); `keepTheirs` keeps their draft among the versions first. */
  save: async (page: Doc, create = false, kind: Kind = 'page', translation: TranslationInfo | null = null, revision: string | null = null, keepTheirs = false) => {
    const choices = { ...(create ? { create } : {}), ...(translation ? { translation } : {}), ...(revision ? { revision } : {}), ...(keepTheirs ? { keepTheirs } : {}) };
    const at = v1Of(kind);
    if (!at) return call<{ page: Doc; translation?: TranslationInfo; revision?: string | null } & Lists>('PUT', '/api/page', { page, kind, ...choices });
    // A page or an entry is saved through the public API (ADR 0104 d2); the builder's lists are read after it.
    const saved = await call<{ page?: Doc; entry?: Doc; translation?: TranslationInfo; revision?: string | null }>('PUT', at, kind === 'page' ? { page, ...choices } : { entry: page, ...choices });
    return { page: (saved.page ?? saved.entry) as Doc, ...(saved.translation ? { translation: saved.translation } : {}), revision: saved.revision ?? null, ...(await api.lists()) };
  },
  /** The builder's lists: what a save or a publish through the public API leaves to be read again. */
  lists: () => call<Lists>('GET', '/api/lists'),
  /** Says this page is open here, and hears who else has it open and when it was last saved (ADR 0098 d2). */
  editing: (slug: string, kind: Kind) => call<{ editors: { name: string }[]; revision: string | null; notes: string }>('POST', '/api/editing', { slug, kind }),
  /** Notes between colleagues (ADR 0160): one page's conversations, or every open one; each write answers with that page's as they are now. */
  notes: (at?: { slug: string; kind: Kind }) => call<NotesState>('GET', at ? `/api/notes?kind=${encodeURIComponent(at.kind)}&slug=${encodeURIComponent(at.slug)}` : '/api/notes'),
  addNote: (note: { slug: string; kind: Kind; block?: string; for?: string; parent?: string; text: string }) => call<NotesState>('POST', '/api/notes', note),
  editNote: (id: string, text: string) => call<NotesState>('PUT', '/api/notes', { id, text }),
  settleNote: (id: string, done: boolean) => call<NotesState>('PUT', '/api/notes', { id, done }),
  deleteNote: (id: string) => call<NotesState>('DELETE', `/api/notes?id=${encodeURIComponent(id)}`),
  leaveEditing: () => call<{ ok: boolean }>('DELETE', '/api/editing'),
  /** A link to the draft for someone without an account, for 7 days (ADR 0098 d3); and every such link stopped. */
  /** `outside`: the same draft on the site's own front end, when the owner named its preview address (ADR 0104 d3). */
  previewLink: (slug: string, kind: Kind) => call<{ path: string; until: string; outside?: string }>('POST', '/api/preview', { slug, kind }),
  stopPreviews: () => call<{ ok: boolean }>('DELETE', '/api/preview'),
  /** What was written here, kept among the versions before theirs is taken (ADR 0098 d1); a translation's is not. */
  setAside: (page: Doc, kind: Kind, translation: TranslationInfo | null) => call<{ setAside: boolean }>('PUT', '/api/page', { page, kind, setAside: true, ...(translation ? { translation } : {}) }),
  /** A type's own page (`<type>` or `<type>@<category>`) in the site's other languages (ADR 0152 d5): its words there, and the places it has. */
  templateWords: (id: string) => call<{ words: Record<string, Record<string, Words>>; places: { key: string; value: Words }[] }>('GET', `/api/template-words?kind=${encodeURIComponent(`template:${id}`)}`),
  setTemplateWords: (id: string, language: string, words: Record<string, Words>) => call<{ words: Record<string, Record<string, Words>> } & Lists>('PUT', `/api/template-words?kind=${encodeURIComponent(`template:${id}`)}`, { language, words }),
  /** The trash (ADR 0155): what was deleted, put back or deleted for good. */
  trash: () => call<Trash>('GET', '/api/trash'),
  putBack: (id: string) => call<Trash & Lists>('POST', '/api/trash', { id }),
  deleteForGood: (id: string) => call<Trash>('DELETE', `/api/trash?id=${encodeURIComponent(id)}`),
  remove: (slug: string, kind: Kind = 'page') => call<Lists>('DELETE', `/api/page?kind=${kind}&slug=${encodeURIComponent(slug)}`),
  publish: async (slug: string, kind: Kind = 'page'): Promise<Lists> => {
    const at = v1Of(kind);
    if (!at) return call<Lists>('POST', '/api/publish', { slug, kind });
    await call<{ published: boolean }>('POST', `${at}/publish`, { slug });
    return api.lists();
  },
  render: (page: Doc, kind: Kind = 'page') => call<{ body: string; css: string }>('POST', '/api/render', { page, kind }),
  /** A type's list as its template draws it (ADR 0007): what the canvas shows while the template's list is open. */
  renderList: (type: string) => call<{ body: string; css: string }>('POST', `/api/render-list?kind=${encodeURIComponent(`template:${type}`)}`, {}),
  setSite: (site: Site) => call<State>('PUT', '/api/site', { site }),
  /** Downloads a language of the community's list (ADR 0137 d4), the owner's only. */
  downloadLanguage: (language: string) => call<State>('POST', '/api/languages', { language }),
  setSiteStyle: (siteStyle: SiteStyle) => call<State>('PUT', '/api/style', { style: siteStyle }),
  /** The site's own typefaces (ADR 0085 d6): what it has, the Google catalogue, one added or taken away. */
  fonts: () => call<{ fonts: SiteFont[] }>('GET', '/api/fonts'),
  googleFonts: (q: string) => call<{ families: GoogleFamily[]; total: number }>('GET', `/api/fonts/google?q=${encodeURIComponent(q)}`),
  addGoogleFont: (family: string) => call<{ font: SiteFont; fonts: SiteFont[] }>('POST', '/api/fonts/google', { family }),
  uploadFont: (file: Blob, label: string, weight: string, style: string) =>
    send<{ font: SiteFont; fonts: SiteFont[] }>(`/api/fonts/own?label=${encodeURIComponent(label)}&weight=${encodeURIComponent(weight)}&style=${encodeURIComponent(style)}`, file),
  deleteFont: (name: string) => call<{ fonts: SiteFont[] }>('DELETE', `/api/fonts?name=${encodeURIComponent(name)}`),
  publishSiteStyle: () => call<State>('POST', '/api/style/publish', {}),
  /** The media library, read and added to through the public API (ADR 0104 d2). */
  media: () => call<{ media: MediaItem[] }>('GET', `${V1}/media`),
  messages: () => call<{ messages: Message[]; keep: number }>('GET', '/api/messages'),
  messagesFrom: (email: string) => call<{ messages: Message[]; comments: Comment[]; keep: number }>('GET', `/api/messages?email=${encodeURIComponent(email.trim())}`),
  removeMessage: (id: string) => call<{ messages: Message[]; keep: number }>('DELETE', `/api/messages?id=${encodeURIComponent(id)}`),
  eraseMessagesFrom: (email: string) => call<{ messages: Message[]; keep: number }>('DELETE', `/api/messages?email=${encodeURIComponent(email.trim())}`),
  /** `products`: the names the shop would give its type of products, while it is off and no type sells (ADR 0089 d1). */
  shop: () => call<{ settings: ShopSettings; products: { name: string; singular: string } | null }>('GET', '/api/shop'),
  /** Today's rates from the main currency (ADR 0134 d2), by code: read by the site at most once a day. */
  /** Carts left behind (ADR 0135 d3), counted over the last 30 days. */
  shopCarts: () => call<{ left: number; reminded: number; back: number; mails: { sent: number; back: number }[] }>('GET', '/api/shop/carts'),
  /** The products offered to Google Shopping, and those left out (ADR 0165 d4). */
  shopGoogle: () => call<GoogleReport>('GET', '/api/shop/google'),
  shopRates: () => call<{ main: string; today: Record<string, { rate: number; source: 'ecb' | 'bnr'; day: string }> }>('GET', '/api/shop/rates'),
  /** Turned on, `products` names the type of products it makes, when it makes one. */
  setShop: (settings: Omit<Partial<ShopSettings>, 'seller'> & { seller?: Partial<ShopSettings['seller']>; products?: { name: string; singular: string } }) => call<{ settings: ShopSettings }>('PUT', '/api/shop', settings),
  stock: (kind: string, slug: string) => call<{ stock: Record<string, number>; waiting?: Record<string, number> }>('GET', `/api/shop/stock?kind=${encodeURIComponent(kind)}&slug=${encodeURIComponent(slug)}`),
  setStock: (kind: string, slug: string, stock: Record<string, number | null>) => call<{ stock: Record<string, number> }>('PUT', '/api/shop/stock', { kind, slug, stock }),
  orders: (state = '') => call<{ orders: OrderListed[] }>('GET', `/api/shop/orders${state ? `?state=${encodeURIComponent(state)}` : ''}`),
  order: (id: string) => call<{ order: Order; invoices: OrderInvoices; downloads: DownloadShown[]; owed: boolean; refund: RefundOffer }>('GET', `/api/shop/orders?id=${encodeURIComponent(id)}`),
  /** Money given back, all of it or a part (ADR 0135 d1). */
  refund: (id: string, asked: { lines: { index: number; quantity: number }[]; shipping: boolean; extra: number; restock: boolean; reason: string; way: 'provider' | 'owner' | 'card' }) =>
    call<{ order: Order; invoices: OrderInvoices; offer: RefundOffer }>('POST', '/api/shop/refund', { id, ...asked }),
  /** New links to an order's files (ADR 0126 d4), sent to its buyer. */
  newDownloads: (id: string) => call<{ downloads: DownloadShown[] }>('POST', '/api/shop/downloads', { id }),
  /** A file a product gives its buyers (ADR 0126 d2): the body is the file itself. */
  shopFile: (file: Blob, label: string) => send<{ file: { id: string; label: string; size: number } }>(`/api/shop/files?label=${encodeURIComponent(label)}`, file),
  shopReviews: () => call<{ reviews: ShopReview[] }>('GET', '/api/shop/reviews'),
  setShopReview: (id: string, change: { state?: 'waiting' | 'shown'; answer?: string }) => call<{ reviews: ShopReview[] }>('PUT', '/api/shop/reviews', { id, ...change }),
  deleteShopReview: (id: string) => call<{ reviews: ShopReview[] }>('DELETE', `/api/shop/reviews?id=${encodeURIComponent(id)}`),
  /** Asks for the order's invoice now, or again (ADR 0081 d2). */
  invoice: (id: string) => call<{ said: string; invoices: OrderInvoices }>('POST', '/api/shop/invoice', { id }),
  setOrder: (id: string, change: { state?: OrderState; tracking?: string }) => call<{ order: Order }>('PUT', '/api/shop/orders', { id, ...change }),
  /** What extensions do on an order (ADR 0076 d4.2, d4.4): the actions offered on it, and the files they put on it. */
  /** The columns an extension's trait adds to a type's list (ADR 0089 step 4), for these entries. */
  typeColumns: (type: string, entries: string[], language: string) =>
    call<{ columns: { id: string; label: string; values: Record<string, string> }[] }>('GET', `/api/columns?type=${encodeURIComponent(type)}&entries=${entries.map(encodeURIComponent).join(',')}&l=${encodeURIComponent(language)}`),
  orderExtensions: (id: string, language: string) => call<{ actions: OrderAction[]; files: OrderFile[] }>('GET', `/api/shop/orders/extensions?id=${encodeURIComponent(id)}&l=${encodeURIComponent(language)}`),
  runOnOrder: (id: string, action: OrderAction) => call<{ said: string; files: OrderFile[] }>('POST', '/api/shop/orders/run', { id, extension: action.extension, action: action.action }),
  /** A file on an order: fetched, because a link could not carry the key. */
  async orderFile(id: string): Promise<Blob> {
    const response = await fetch(`/api/shop/orders/file?id=${encodeURIComponent(id)}`, { headers: who() });
    if (!response.ok) await answer(response);
    return response.blob();
  },
  /** A file a visitor sent with a message (ADR 0107 d5): fetched, because a link could not carry the key. */
  async messageFile(id: string): Promise<Blob> {
    const response = await fetch(`/api/messages/file?id=${encodeURIComponent(id)}`, { headers: who() });
    if (!response.ok) await answer(response);
    return response.blob();
  },
  coupons: () => call<{ coupons: Coupon[] }>('GET', '/api/shop/coupons'),
  /** Gift cards (ADR 0135 d2). */
  giftCards: () => call<{ cards: GiftCardShown[] }>('GET', '/api/shop/giftcards'),
  giftCard: (id: string) => call<{ card: GiftCardShown; uses: GiftCardUse[] }>('GET', `/api/shop/giftcards?id=${encodeURIComponent(id)}`),
  makeGiftCard: (asked: { value: string; currency: string; to: { name: string; email: string; message: string } }) => call<{ card: GiftCardShown; code: string; cards: GiftCardShown[] }>('POST', '/api/shop/giftcards', asked),
  setGiftCard: (id: string, state: 'active' | 'stopped') => call<{ cards: GiftCardShown[] }>('PUT', '/api/shop/giftcards', { id, state }),
  saveCoupon: (coupon: Record<string, unknown>) => call<{ coupon: Coupon; coupons: Coupon[] }>('PUT', '/api/shop/coupons', coupon),
  deleteCoupon: (code: string) => call<{ coupons: Coupon[] }>('DELETE', `/api/shop/coupons?code=${encodeURIComponent(code)}`),
  /** A picture of a review (ADR 0135 d7), as a `data:` address the admin's page may show: fetched, because a link could not carry the key. */
  async reviewPicture(path: string): Promise<string> {
    const response = await fetch(path, { headers: who() });
    if (!response.ok) await answer(response);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/webp;base64,${btoa(text)}`;
  },
  /** The orders as a CSV file, or the invoices the site made with their files (ADR 0122 d4): fetched, because a link could not carry the key. */
  async ordersFile(path: '/api/shop/orders.csv' | '/api/shop/invoices.zip' = '/api/shop/orders.csv'): Promise<Blob> {
    const response = await fetch(path, { headers: who() });
    if (!response.ok) await answer(response);
    return response.blob();
  },
  visitors: () => call<VisitorsShown>('GET', '/api/visitors'),
  setVisitors: (settings: Partial<Omit<VisitorSettings, 'ways' | 'providers'>> & { ways?: Partial<VisitorSettings['ways']>; providers?: Partial<Record<VisitorProvider, ProviderAppGiven>> }) => call<VisitorsShown>('PUT', '/api/visitors', settings),
  inviteVisitor: (email: string, name: string, language: string) => call<VisitorsShown>('POST', '/api/visitors', { email, name, language }),
  removeVisitor: (id: string) => call<VisitorsShown>('DELETE', `/api/visitors?id=${encodeURIComponent(id)}`),
  removeVisitorPicture: (id: string) => call<VisitorsShown>('DELETE', `/api/visitors/picture?id=${encodeURIComponent(id)}`),
  /** What a visitor has, as My account shows them (ADR 0089 d2): the shop's orders, an extension's sections. */
  visitorSections: (id: string, language: string) => call<{ sections: AccountSection[] }>('GET', `/api/visitors/sections?id=${encodeURIComponent(id)}&l=${encodeURIComponent(language)}`),
  visitorData: (id: string) => call<{ visitor: Omit<VisitorInfo, 'invited'> }>('GET', `/api/visitors/data?id=${encodeURIComponent(id)}`),
  retryMail: (id: string) => call<VisitorsShown>('POST', `/api/visitors/retry?id=${encodeURIComponent(id)}`, {}),
  setVisitorLevels: (id: string, levels: string[]) => call<VisitorsShown>('PUT', `/api/visitors/levels?id=${encodeURIComponent(id)}`, { levels }),
  /** Who sees a page, an entry or a type (ADR 0064 d4): refused while visitor accounts are off. */
  /** `access`: the choices extensions add to "Who sees it" (ADR 0089 d7), each for the types it names. */
  audiences: (language = 'en') => call<{ on?: false; audiences?: Audiences; levels?: Level[]; access?: AccessChoice[] }>('GET', `/api/audiences?l=${encodeURIComponent(language)}`),
  setAudience: (kind: 'page' | 'entry' | 'type', key: string, audience: Audience | null) => call<{ audiences: Audiences; levels: Level[] }>('PUT', '/api/audiences', { kind, key, audience }),
  forgetMail: (id: string) => call<VisitorsShown>('DELETE', `/api/visitors/failed?id=${encodeURIComponent(id)}`),
  mail: () => call<MailShown>('GET', '/api/mail'),
  setMail: (settings: { host: string; port: number; security: 'tls' | 'plain'; user: string; password: string; from: string }) => call<MailShown>('PUT', '/api/mail', settings),
  testMail: (to: string) => call<{ sent: boolean }>('POST', '/api/mail/test', { to }),
  mailTemplates: () => call<MailTemplates>('GET', '/api/mail/templates'),
  setMailTemplate: (language: string, name: string, subject: string, text: string) => call<MailTemplates>('PUT', '/api/mail/templates', { language, name, subject, text }),
  performance: () => call<Performance>('GET', '/api/performance'),
  testValkey: (address: string) => call<{ test: { ok: boolean; ms: number; error: string } }>('POST', '/api/performance', { address }),
  setValkey: (address: string) => call<Performance>('PUT', '/api/performance', { address }),
  /** The statistics of a range (ADR 0053); the browser's time zone goes with it, and becomes the statistics' own when the owner asks. */
  stats: () => call<StatsState>('GET', `/api/stats?zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
  installStats: (sha256: string) => call<StatsState>('POST', `/api/stats/install?sha256=${sha256}&zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
  deploy: () => call<UploadShown>('GET', '/api/upload'),
  setDeploy: (settings: UploadSettings) => call<UploadShown>('PUT', '/api/upload', { settings }),
  testDeploy: (settings: UploadSettings) => call<{ test: { ok: boolean; problem: UploadProblem | ''; error: string; who?: string; pin?: string; untrusted?: string } }>('POST', '/api/upload/test', { settings }),
  testStorage: (settings: UploadSettings) => call<{ test: { ok: boolean; problem: UploadProblem | ''; error: string; who?: string } }>('POST', '/api/upload/storage-test', { settings }),
  hostSites: (settings: UploadSettings, create = false) => call<{ sites: HostSite[]; made?: HostSite }>('POST', '/api/upload/sites', { settings, create }),
  uploadStatus: () => call<UploadStatus>('GET', '/api/upload/status'),
  uploadNow: () => call<UploadStatus>('POST', '/api/upload/now'),
  cancelUpload: () => call<UploadStatus>('POST', '/api/upload/cancel'),
  backups: () => call<BackupsShown>('GET', '/api/backups'),
  setBackups: (settings: BackupSettings) => call<BackupsShown>('PUT', '/api/backups', { settings }),
  backUpNow: () => call<BackupsShown>('POST', '/api/backups'),
  testBackups: (settings: BackupSettings, what: 's3' | 'folder' = 's3') => call<{ test: { ok: boolean; error: string } }>('POST', '/api/backups/test', { settings, what }),
  removeBackup: (name: string) => call<BackupsShown>('DELETE', `/api/backups/file?name=${encodeURIComponent(name)}`),
  restoreBackup: (name: string) => call<BackupsShown & { restored: number }>('POST', `/api/backups/restore?name=${encodeURIComponent(name)}`),
  uploadBackup: async (file: Blob, passphrase = '') =>
    answer<BackupsShown & { restored: number }>(
      await fetch('/api/backups/upload', { method: 'POST', headers: { ...who(), 'content-type': 'application/octet-stream', ...(passphrase ? { 'x-uhlaka-passphrase': encodeURIComponent(passphrase) } : {}) }, body: file }),
    ),
  /** A backup's bytes, to save: fetched, because a link could not carry the key. */
  async backupFile(name: string): Promise<Blob> {
    const response = await fetch(`/api/backups/file?name=${encodeURIComponent(name)}`, { headers: who() });
    if (!response.ok) await answer(response);
    return response.blob();
  },
  /** What a content export can hold (ADR 0057): pages, each content type, sections, forms, the design. */
  exportParts: () => call<{ parts: { id: string; name: string; apart?: true }[] }>('GET', '/api/export/parts'),
  /** The content file, or the published site as a ZIP: fetched, because a link could not carry the key. */
  async exportFile(what: 'content' | 'files', parts: string[] = []): Promise<{ blob: Blob; name: string }> {
    const response = await fetch(`/api/export/${what}${what === 'content' ? `?parts=${encodeURIComponent(parts.join(','))}` : ''}`, { headers: who() });
    if (!response.ok) await answer(response);
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? (what === 'content' ? 'site.uhlaka.json' : 'site.zip');
    return { blob: await response.blob(), name };
  },
  locks: () => call<{ locked: string[]; entries: string[] }>('GET', '/api/locks'),
  /** A page behind a password, or an entry of `type` (ADR 0152 d2). */
  lock: (slug: string, password: string, type = '') => call<{ locked: string[]; entries: string[] }>('POST', '/api/locks', { slug, password, ...(type ? { type } : {}) }),
  unlock: (slug: string, type = '') => call<{ locked: string[]; entries: string[] }>('DELETE', `/api/locks?slug=${encodeURIComponent(slug)}${type ? `&type=${encodeURIComponent(type)}` : ''}`),
  comments: () => call<{ comments: Comment[] }>('GET', '/api/comments'),
  /** The moderation screen (ADR 0120 d9): comments, topics waiting, what was reported, each conversation's state. */
  conversations: () => call<Moderation>('GET', '/api/conversations'),
  moderate: (what: Record<string, unknown>) => call<Moderation & { made: Record<string, string> }>('POST', '/api/conversations', what),
  approveComment: (id: string) => call<{ comments: Comment[] }>('POST', `/api/comments?id=${encodeURIComponent(id)}`),
  removeComment: (id: string) => call<{ comments: Comment[] }>('DELETE', `/api/comments?id=${encodeURIComponent(id)}`),
  setMedia: (name: string, texts: { label?: string; alt?: string; focus?: { x: number; y: number } | null }) => call<{ item: MediaItem; media: MediaItem[] }>('PUT', `/api/media?name=${encodeURIComponent(name)}`, texts),
  mediaUsedBy: (name: string) => call<{ usedBy: string[] }>('GET', `/api/media/used?name=${encodeURIComponent(name)}`),
  /** Puts `to` in the place of `name` everywhere it is used (ADR 0144 d1); answers the places changed. */
  replaceMedia: (name: string, to: string) => call<{ places: string[]; media: MediaItem[] }>('POST', '/api/media/replace', { name, to }),
  /** The extension that describes the library's pictures (ADR 0119), by its name; null when none is on. */
  describer: () => call<{ describer: string | null }>('GET', '/api/media/describe'),
  /** The next twelve pictures without a description, described; those in `skip` were tried already. */
  describeNext: (skip: string[]) => call<{ tried: string[]; described: string[]; left: number; media: MediaItem[] }>('POST', '/api/media/describe', { skip }),
  /** The library of documents (ADR 0169). */
  documents: () => call<DocumentsListed>('GET', '/api/documents'),
  document: (name: string) => call<{ document: LibraryDocument; usedBy: string[] }>('GET', `/api/documents/one?name=${encodeURIComponent(name)}`),
  planDocuments: (files: string[]) => call<{ plan: DocumentPlan[] }>('POST', '/api/documents/plan', { files }),
  addDocument: (file: Blob, label: string, category: string) => send<DocumentsListed & { document: LibraryDocument }>(`/api/documents?label=${encodeURIComponent(label)}&category=${encodeURIComponent(category)}`, file),
  addDocumentVersion: (name: string, file: Blob) => send<DocumentsListed & { document: LibraryDocument }>(`/api/documents/version?name=${encodeURIComponent(name)}`, file),
  restoreDocumentVersion: (name: string, file: string) => call<DocumentsListed & { document: LibraryDocument }>('POST', `/api/documents/restore?name=${encodeURIComponent(name)}`, { file }),
  setDocument: (name: string, change: { title?: string; category?: string; published?: boolean; limit?: DocumentLimit; name?: string }) =>
    call<DocumentsListed & { document: LibraryDocument }>('PUT', `/api/documents?name=${encodeURIComponent(name)}`, change),
  addDocumentCategory: (name: string, parent: string) => call<DocumentsListed & { category: DocumentCategory }>('POST', '/api/documents/categories', { name, parent }),
  setDocumentCategory: (id: string, change: { name?: string; parent?: string; position?: number }) => call<DocumentsListed & { category: DocumentCategory }>('PUT', `/api/documents/categories?id=${encodeURIComponent(id)}`, change),
  removeDocumentCategory: (id: string) => call<DocumentsListed>('DELETE', `/api/documents/categories?id=${encodeURIComponent(id)}`),
  removeMedia: (name: string) => call<{ media: MediaItem[] }>('DELETE', `/api/media?name=${encodeURIComponent(name)}`),
  importPlan: (file: Blob, types: string[], categories: string[], shop: ImportChoices['shop'] = undefined) =>
    send<ImportPreview>(`/api/import/plan?types=${encodeURIComponent(types.join(','))}&categories=${encodeURIComponent(categories.join(','))}${shop === undefined ? '' : shopQuery(shop)}`, file),
  importRun: (file: Blob, choices: ImportChoices) =>
    send<ImportProgress>(
      `/api/import/run?types=${encodeURIComponent(choices.types.join(','))}&categories=${encodeURIComponent(choices.categories.join(','))}&images=${choices.images ? 1 : 0}&settings=${choices.settings ? 1 : 0}${choices.shop === undefined ? '' : shopQuery(choices.shop)}`,
      file,
    ),
  /** Starts reading a site by its address (ADR 0161); `importProgress` says how far it is, then what would come. */
  importSite: (address: string, mine: boolean) => call<ImportProgress>('POST', '/api/import/site', { address, mine }),
  importSiteRun: (choices: { images: boolean; settings: boolean }) => call<ImportProgress>('POST', '/api/import/site/run', choices),
  /** A list of products (ADR 0158): what the owner said of its prices, and what it changes of the products here. */
  importProducts: (file: Blob, answers: { currency: string; prices: 'with' | 'without'; weight: 'kg' | 'g' | 'lb' | 'oz' }, choices: { images: boolean; update: string[] }) =>
    send<ImportProgress>(`/api/import/run?images=${choices.images ? 1 : 0}&update=${choices.update.join(',')}${shopQuery(answers)}`, file),
  /** A selling type's products as a CSV file (ADR 0158 d4): fetched, because a link could not carry the key. */
  async productsFile(kind: string): Promise<Blob> {
    const response = await fetch(`/api/shop/products.csv?kind=${encodeURIComponent(kind)}`, { headers: who() });
    if (!response.ok) await answer(response);
    return response.blob();
  },
  /** The WordPress plugin that writes a documents plugin's package (ADR 0169 d11): fetched, because a link could not carry the key. */
  async wordpressExporter(): Promise<Blob> {
    const response = await fetch('/api/import/wordpress-exporter', { headers: who() });
    if (!response.ok) await answer(response);
    return response.blob();
  },
  importProgress: () => call<ImportProgress>('GET', '/api/import'),
  importForget: () => call<ImportProgress>('DELETE', '/api/import'),
  /** The body is the file itself; the server reads what it is from its bytes. */
  async upload(file: Blob, label: string): Promise<{ item: MediaItem; media: MediaItem[] }> {
    const { item } = await send<{ item: MediaItem }>(`${V1}/media?label=${encodeURIComponent(label)}`, file);
    return { item, ...(await api.media()) };
  },
  /** A smaller copy of a stored picture, made here (ADR 0005 d8). */
  mediaStorage: () => call<MediaStorageState>('GET', '/api/media/storage'),
  setMediaStorage: (storage: MediaStorageSettings) => call<MediaStorageState>('PUT', '/api/media/storage', { storage }),
  testMediaStorage: (storage: MediaStorageSettings) => call<{ ok: boolean; address: string }>('POST', '/api/media/storage/test', { storage }),
  moveMedia: (to: 'disk' | 's3') => call<MediaStorageState>('POST', '/api/media/storage/move', { to }),
  signIn: (email: string, password: string) => call<{ me: Me } | CodeNeeded>('POST', '/api/session', { email, password }),
  signInCode: (ticket: string, code: string) => call<{ me: Me }>('POST', '/api/session', { ticket, code }),
  twoFactor: () => call<TwoFactorState>('GET', '/api/me/two-factor'),
  startTwoFactor: () => call<{ secret: string; uri: string }>('POST', '/api/me/two-factor', {}),
  confirmTwoFactor: (code: string) => call<TwoFactorState>('PUT', '/api/me/two-factor', { code }),
  newBackupCodes: (code: string) => call<TwoFactorState>('POST', '/api/me/two-factor/codes', { code }),
  turnOffTwoFactor: (code: string) => call<TwoFactorState>('POST', '/api/me/two-factor/off', { code }),
  turnOffTwoFactorFor: (id: string) => call<People>('POST', '/api/users/two-factor/off', { id }),
  // Passkeys, sessions, the activity log and a second factor for everyone (ADR 0106).
  passkeys: () => call<{ passkeys: PasskeyInfo[]; me: Me }>('GET', '/api/me/passkeys'),
  passkeyQuestion: (password: string) => call<{ options: PasskeyCreation }>('POST', '/api/me/passkeys', { password }),
  addPasskey: (name: string, response: unknown) => call<{ passkeys: PasskeyInfo[]; me: Me }>('PUT', '/api/me/passkeys', { name, response }),
  removePasskey: (id: string, password: string) => call<{ passkeys: PasskeyInfo[]; me: Me }>('DELETE', `/api/me/passkeys?id=${encodeURIComponent(id)}`, { password }),
  signInQuestion: (ticket = '') => call<{ options: PasskeyRequest }>('POST', '/api/session/passkey/options', ticket ? { ticket } : {}),
  signInPasskey: (response: unknown, ticket = '') => call<{ me: Me }>('POST', '/api/session/passkey', { response, ...(ticket ? { ticket } : {}) }),
  sessions: () => call<{ sessions: SessionInfo[] }>('GET', '/api/me/sessions'),
  endSession: (id: string) => call<{ sessions: SessionInfo[] }>('DELETE', `/api/me/sessions?id=${encodeURIComponent(id)}`),
  endOtherSessions: () => call<{ sessions: SessionInfo[]; ended: number }>('POST', '/api/me/sessions/others', {}),
  signOutEverywhere: (id: string) => call<People & { ended: number }>('POST', '/api/users/sign-out', { id }),
  requireSecondFactor: (on: boolean) => call<People>('PUT', '/api/users/second-factor', { on }),
  activity: (options: { user?: string; before?: string } = {}) => call<{ activity: ActivityLine[] }>('GET', `/api/users/activity?limit=50${options.user ? `&user=${encodeURIComponent(options.user)}` : ''}${options.before ? `&before=${encodeURIComponent(options.before)}` : ''}`),
  signOut: () => call<{ signedOut: boolean }>('DELETE', '/api/session'),
  /** The ready-made sites (ADR 0123), in a language, and whether the site may still take one whole. */
  readySites: (language = '') => call<{ sites: ReadyCard[]; blank: boolean }>('GET', `/api/ready-sites${language ? `?language=${encodeURIComponent(language)}` : ''}`),
  /** Copies one: whole into a site with nothing of its own (`new`), only its style, or its pages beside the site's own. */
  applyReadySite: (id: string, how: 'new' | 'style' | 'pages', without = false) => call<{ report: ReadyReport }>('POST', `/api/ready-sites/${encodeURIComponent(id)}`, { how, without }),
  /** The site written from a description (ADR 0157): what is kept, asked for or changed, one page drawn, taken, thrown away. */
  siteDraft: () => call<SiteDraftState>('GET', '/api/site-draft'),
  askSiteDraft: (asked: { description?: string; change?: string }) => call<SiteDraftState>('POST', '/api/site-draft', asked),
  siteDraftPage: (slug: string) => call<{ html: string }>('GET', `/api/site-draft/page?slug=${encodeURIComponent(slug)}`),
  takeSiteDraft: (how: 'new' | 'style' | 'pages') => call<SiteDraftState & { report: ReadyReport }>('POST', '/api/site-draft/take', { how }),
  dropSiteDraft: () => call<SiteDraftState>('DELETE', '/api/site-draft'),
  /** Whether a site without an owner is opened with its platform's setup code (ADR 0087 d3), and the code, for the first page's link. */
  setup: () => call<{ code: boolean }>('GET', '/api/setup'),
  openSetup: (code: string) => call<{ secret: string }>('POST', '/api/setup', { code }),
  link: (secret: string) =>
    call<{ kind: 'setup' | 'invite' | 'reset'; email: string; name: string; site?: { name: string; language: string }; languages?: { language: string; name: string; reviewed?: number; download?: boolean }[]; ready?: ReadyCard[] }>('POST', '/api/link', { secret }),
  useLink: (secret: string, fields: { name?: string; email?: string; password: string; siteName?: string; language?: string; ready?: string }) => call<{ me: Me } | CodeNeeded>('POST', '/api/link/use', { secret, ...fields }),
  /**
   * The first page's other way (ADR 0086 d10): the site of an existing
   * installation, from its backup file or from its address and its owner's
   * sign-in. The link goes in a header, never in the address.
   */
  async importAtSetup(secret: string, from: Blob | { address: string; email: string; password: string }): Promise<Imported> {
    const json = !(from instanceof Blob);
    return answer<Imported>(
      await fetch('/api/link/import', {
        method: 'POST',
        headers: { ...who(), 'x-uhlaka-link': secret, 'content-type': json ? 'application/json' : 'application/octet-stream' },
        body: json ? JSON.stringify(from) : from,
      }),
    );
  },
  /** Another installation's site, brought here by its address and its owner's sign-in (ADR 0086 d10). */
  bringSite: (from: { address: string; email: string; password: string }) => call<BackupsShown & { restored: number }>('POST', '/api/backups/from', from),
  people: () => call<People>('GET', '/api/users'),
  invite: (email: string, role: Role) => call<People>('POST', '/api/users', { email, role }),
  newLink: (id: string) => call<People>('POST', '/api/users/link', { id }),
  setRole: (id: string, role: Role) => call<People>('PUT', '/api/users', { id, role }),
  removeUser: (id: string, to = '') => call<People>('DELETE', `/api/users?id=${encodeURIComponent(id)}${to ? `&to=${encodeURIComponent(to)}` : ''}`),
  setProfile: (name: string, bio: string, picture: string, bar: boolean) => call<State>('PUT', '/api/me', { name, bio, picture, bar }),
  /** Keys for the public API (ADR 0101 d2): one's own, or everyone's for the owner. */
  apiKeys: () => call<ApiKeys>('GET', '/api/keys'),
  makeApiKey: (name: string, scopes: string[], review: boolean, days = 0) => call<ApiKeys & { secret: string }>('POST', '/api/keys', { name, scopes, review, ...(days ? { days } : {}) }),
  /** Who sees the site (ADR 0139): the owner's, with the link that lets someone see it while it is closed. */
  closedState: () => call<{ closed: Closed | null; link: string }>('GET', '/api/closed'),
  setClosed: (closed: Closed | null) => call<unknown>('PUT', '/api/closed', { closed }),
  newClosedLink: () => call<{ link: string }>('POST', '/api/closed/link', {}),
  security: () => call<SecurityReport>('GET', '/api/security'),
  securityDot: () => call<{ dot: boolean; needs: number }>('GET', '/api/security/dot'),
  programUpdate: () => call<ProgramUpdate>('GET', '/api/security/update'),
  updateProgram: () => call<{ asked: string }>('POST', '/api/security/update', {}),
  removeApiKey: (id: string) => call<ApiKeys>('DELETE', `/api/keys?id=${encodeURIComponent(id)}`),
  /** A key paused or let work again (ADR 0108 d3). */
  pauseApiKey: (id: string, paused: boolean) => call<ApiKeys>('POST', '/api/keys/pause', { id, paused }),
  /** What a key did lately: its lines in the activity log (ADR 0108 d3). */
  keyActivity: (id: string) => call<{ activity: Omit<ActivityLine, 'address'>[] }>('GET', `/api/keys/activity?id=${encodeURIComponent(id)}`),
  /** The owner's webhooks (ADR 0102), each with what was sent to it lately. */
  webhooks: () => call<Webhooks>('GET', '/api/webhooks'),
  makeWebhook: (url: string, events: string[]) => call<Webhooks & { secret: string }>('POST', '/api/webhooks', { url, events }),
  changeWebhook: (id: string, change: { active?: boolean; url?: string; events?: string[] }) => call<Webhooks>('PUT', `/api/webhooks?id=${encodeURIComponent(id)}`, change),
  removeWebhook: (id: string) => call<Webhooks>('DELETE', `/api/webhooks?id=${encodeURIComponent(id)}`),
  testWebhook: (id: string) => call<Webhooks>('POST', '/api/webhooks/test', { id }),
  webhookAgain: (id: string) => call<Webhooks>('POST', '/api/webhooks/again', { id }),
  apiOrigins: () => call<ApiAccess>('GET', '/api/keys/origins'),
  /** The sites let in, the front end's preview address (ADR 0104 d3) and how often the API may be called (ADR 0140 d4): a wrong address is refused, and nothing is saved. */
  setApiOrigins: (origins: string, preview: string, limits?: ApiLimits) => call<ApiAccess>('PUT', '/api/keys/origins', { origins, preview, ...(limits ? { limits } : {}) }),
  askReview: (slug: string, kind: Kind) => call<Lists>('POST', '/api/review', { slug, kind }),
  returnReview: (slug: string, kind: Kind, note: string) => call<Lists>('POST', '/api/review/return', { slug, kind, note }),
  setAuthor: (slug: string, kind: Kind, id: string) => call<Lists>('PUT', '/api/author', { slug, kind, id }),
};
