/**
 * Extensions (ADR 0026), on the model of Zveltio's third-party extensions.
 *
 * An extension is one file: a manifest, the collections it keeps, the actions
 * that are its only code, and screens described as data. It declares what it
 * needs (its collections, the hosts it may call, where it appears in the
 * editor) and the owner accepts that before it is installed. The program
 * keeps its collections, runs its actions in a process of their own and draws
 * its screens. Who may do what is the program's rule, never the extension's.
 *
 * This file only reads and checks a package. Running one is `src/site/extensions.ts`.
 */
import { allViews, checkViews, type ViewDocument, type ViewPlace } from '../view/index.ts';
import { fromOldName } from './name.ts';
import { ENTRY_PARTS } from './blocks.ts';
import { cleanReadyEntry, cleanReadyList } from './ready.ts';
import { cleanReadyHead, READY_SITE_LIMITS } from './readysite.ts';
import { parseSiteStyle, type SiteStyle } from './sitestyle.ts';
import { type ContentType, type EntryExtras, type ListTemplate, type TraitPart, TRAIT_PART_PLACES, type TraitPartPlace, TRAIT_PART_SHOWS, type TypeField, type TypeFieldKind, MAX_TRAIT_FIELDS } from './types.ts';
import { DRAFT_QUESTIONS, type DraftQuestion } from './sitedraft.ts';
import { isObject, slugify, str } from './util.ts';

/**
 * The format a package is written in now, the fifth (ADR 0089 d8): every
 * screen names its place in the admin, and every block the group of "Add a
 * block" it belongs to. What it cannot say, an extension cannot do.
 */
export const EXTENSION_FORMAT = 'uhlaka.extension/5';
/**
 * The fourth format, still read: what a shop's providers need (ADR 0076 d4),
 * questions at checkout, actions on an order, jobs queued once, files,
 * collections that can be searched and numbers taken only while enough is
 * left. Its screens are put in Settings, a report in Statistics; its blocks
 * in "Forms and search".
 */
export const EXTENSION_FORMAT_4 = 'uhlaka.extension/4';
/** The third format (ADR 0062), still read: what the program tells, asks and lends. */
export const EXTENSION_FORMAT_3 = 'uhlaka.extension/3';
/** The second format (ADR 0041), still read: routes, jobs and the events of the site's changes. */
export const EXTENSION_FORMAT_2 = 'uhlaka.extension/2';
/** The first format (ADR 0026), still read: a package in it has no routes, jobs or events. */
export const EXTENSION_FORMAT_1 = 'uhlaka.extension/1';
const FORMATS: readonly string[] = [EXTENSION_FORMAT, EXTENSION_FORMAT_4, EXTENSION_FORMAT_3, EXTENSION_FORMAT_2, EXTENSION_FORMAT_1];
/** The number of a package's format: 1 to 5. */
const formatOf = (format: string): number => Number(format.slice(format.lastIndexOf('/') + 1));
export const EXTENSION_MAX_BYTES = 5 * 1024 * 1024;
/** A package file is at most this large: its code, the ready-made sites and styles it carries (ADR 0123 p3), and room for the rest. */
export const EXTENSION_PACKAGE_MAX_BYTES = 14 * 1024 * 1024;

const NAME = /^[a-z][a-z0-9-]{1,39}$/;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const FIELD_KINDS = ['text', 'longtext', 'number', 'boolean', 'choice', 'secret', 'url', 'date', 'datetime'] as const;
/** The kinds the third format adds (ADR 0062 d7): a day, `YYYY-MM-DD`, and a day and time, `YYYY-MM-DDTHH:MM`. */
const KINDS_3: readonly string[] = ['date', 'datetime'];
/** The kinds of screen the third format adds (ADR 0062 d7). */
const VIEWS_3: readonly string[] = ['report', 'calendar'];
export type ExtensionFieldKind = (typeof FIELD_KINDS)[number];

export interface ExtensionField {
  key: string;
  label: string;
  kind: ExtensionFieldKind;
  required: boolean;
  /** For a choice, what it may be. */
  options: string[];
  /** What a new row starts with. */
  initial: string | number | boolean | null;
  /**
   * No two rows have the same value here (ADR 0076 d4.5), kept by the program
   * in the step that writes the row: a provider's payment, a number in a series.
   * An empty value is not counted.
   */
  unique: boolean;
}

export interface ExtensionCollection {
  name: string;
  label: string;
  fields: ExtensionField[];
}

/**
 * Where an action shows in the editor: on the block being edited, or on the
 * whole page. Its answer is put in the editor as a change the person sees and
 * saves, never written behind their back. Or, in the fourth format, on an
 * order in the Orders screen (ADR 0076 d4.2): an AWB, an invoice, a refund.
 * Or on the media library (ADR 0119): it is given pictures of the library
 * without a description and gives back their words, which the program keeps
 * only for a picture that still has none.
 */
export const EXTENSION_POINTS = ['block', 'page', 'order', 'media'] as const;
export type ExtensionPoint = (typeof EXTENSION_POINTS)[number];

/** Something the editor asks before it runs an action. */
export interface ExtensionAsk {
  key: string;
  label: string;
  /** `people`: a list of e-mail addresses the owner brings from another service (ADR 0159), read and kept by the program; each may be written to once, until its owner agrees. */
  kind: 'text' | 'language' | 'people';
}

export interface ExtensionAction {
  name: string;
  label: string;
  /** Absent: run from the extension's own screen, by the owner. */
  on: ExtensionPoint | null;
  ask: ExtensionAsk[];
  /**
   * `language`: on a page of the main language, it runs once for each of the
   * site's other languages, on the page in that language, and what it gives
   * back fills in the words that translation does not say yet (ADR 0034).
   */
  each: 'language' | null;
  /** The collections it may read and write; nothing else. */
  reads: string[];
  writes: string[];
  /**
   * It may see the site's pictures (ADR 0059 d3): `host.picture` gives it the
   * bytes of a picture of the library, and the owner is told so before installing.
   */
  pictures: boolean;
  /** The program's data it reads (ADR 0062 d4), of those the manifest declares. */
  uses: ProgramData[];
  /** It keeps files (ADR 0076 d4.4): an invoice's PDF, a label, put on an order. */
  files: boolean;
  timeoutSeconds: number;
}

/**
 * The program's data an extension may read, declared (ADR 0062 d4): the
 * published pages, with visitor accounts (ADR 0064 d7) the members and
 * e-mail to them, with the shop (ADR 0065 d9) its orders, and (ADR 0153 d2)
 * text messages to a number a visitor gave it.
 */
export const PROGRAM_DATA = ['published', 'members', 'mail', 'orders', 'sms'] as const;
export type ProgramData = (typeof PROGRAM_DATA)[number];

/**
 * The questions the program asks an extension and waits for (ADR 0062 d3), and what each may answer.
 * `none` (ADR 0120 d7): the extension has nothing to say, and the program does what it does without it,
 * as an AI that only flags what looks wrong answers for everything else. An answer may also be
 * `{ "answer": "hold", "reason": "…" }`: the reason is shown to the moderator beside the post.
 */
export const QUESTIONS = { 'comment.check': ['hold', 'approve', 'spam', 'none'] } as const;
export type Question = keyof typeof QUESTIONS;
/** How long the program waits for an answer before it goes on without it. */
export const ANSWER_SECONDS = 10;
/** A reason an extension gives with its answer to `comment.check`, at most. */
export const CHECK_REASON_MAX = 200;
/** One extension's answer to `comment.check`, as the program keeps it: the word, which extension said it, and why. */
export interface CheckAnswer {
  answer: string;
  by: string;
  reason?: string;
}
/** The strictest of the answers (ADR 0062 d3): spam, then hold, then approve; null when none said anything. */
export const strictest = (answers: CheckAnswer[]): 'spam' | 'hold' | 'approve' | null =>
  answers.some((a) => a.answer === 'spam') ? 'spam' : answers.some((a) => a.answer === 'hold') ? 'hold' : answers.some((a) => a.answer === 'approve') ? 'approve' : null;
/** What the moderator reads of why a post was held or taken for spam: each extension's name and its reason. */
export const checkReasons = (answers: CheckAnswer[], kept: 'spam' | 'hold' | 'approve' | null): string[] =>
  answers.filter((a) => a.reason && a.answer === kept).map((a) => `${a.by}: ${a.reason}`);

/**
 * The questions about conversations (ADR 0120 d7), which the AI extension
 * answers: `conversation.similar`, before a visitor posts a question, with
 * the questions already answered, answered by the addresses of those that
 * ask the same; `conversation.summary`, once a conversation is long, with
 * what was said, answered by a few sentences the moderator approves before
 * they are shown.
 */
export const CONVERSATION_QUESTIONS = ['conversation.similar', 'conversation.summary'] as const;
export type ConversationQuestion = (typeof CONVERSATION_QUESTIONS)[number];
/** How long a summary is waited for: it is asked in the background, and a model writes it. */
export const SUMMARY_SECONDS = 120;
/** A summary, at most. */
export const SUMMARY_MAX = 1200;
/** The questions already answered given with `conversation.similar`, at most, and how many it may name. */
export const SIMILAR_CANDIDATES = 100;
export const SIMILAR_SHOWN = 5;

/**
 * The questions a shop asks at checkout (ADR 0076 d4.1), in the fourth
 * format. `checkout.payment`: where the buyer is sent to pay with one of the
 * methods the extension declares. `checkout.delivery`: the ways a cart can be
 * delivered, and their prices. `checkout.again` (ADR 0112 d3): whether the
 * extension can take a renewal's payment by itself, the way the earlier order
 * was paid (a card kept by the provider), answered `{ paid: true }`; any
 * other answer, or none in time, and the buyer is sent the order to pay.
 * `checkout.refund` (ADR 0135 d1): money given back on an order the
 * extension's way paid, all of it or a part, answered `{ refunded: true,
 * reference }`; any other answer and the owner gives it back themselves.
 */
export const CHECKOUT_QUESTIONS = ['checkout.payment', 'checkout.delivery', 'checkout.again', 'checkout.refund'] as const;
export type CheckoutQuestion = (typeof CHECKOUT_QUESTIONS)[number];

/**
 * The questions the shop asks for an invoice (ADR 0081 d3), in the fourth
 * format: `invoice.make`, the invoice of an order, and `invoice.storno`, the
 * one that cancels it, each made by the owner's invoicing app. The action
 * that answers reads the order, so it declares that it uses `orders`.
 */
export const INVOICE_QUESTIONS = ['invoice.make', 'invoice.storno'] as const;
export type InvoiceQuestion = (typeof INVOICE_QUESTIONS)[number];

/**
 * The questions asked about a signed-in visitor, in the fifth format, each
 * by the visitor's id: the section of My account an extension shows ("My
 * courses", "Bookings", ADR 0089 d6), answered by rows the site draws; and
 * whether the visitor may see an entry whose "Who sees it" is the
 * extension's (`access.check`, "Those enrolled in this course", d7),
 * answered `{ allowed: true }`. The action reads a visitor, so it declares
 * that it uses `members`, and the answer names its choice in `title`.
 * And what it keeps of a visitor, for "download my data" (`account.data`,
 * ADR 0064 d6, ADR 0089 step 6): any JSON, which needs no title.
 */
export const ACCOUNT_QUESTIONS = ['account.section', 'access.check', 'account.data'] as const;
export type AccountQuestion = (typeof ACCOUNT_QUESTIONS)[number];
const isAccountQuestion = (question: string): question is AccountQuestion => (ACCOUNT_QUESTIONS as readonly string[]).includes(question);

/**
 * The question a text-message extension answers (ADR 0153 d2), in the fifth
 * format, as a payment extension answers `checkout.payment`: `sms.send`, with
 * `{ to, text, what, language }`, sends one message through the provider the
 * owner signed up with, answered `{ sent: true }`, or `{ sent: false, error }`.
 * `to` is a number in international form (`+40722123456`), or `owner`: the
 * owner's own number, which only the extension keeps. The program asks only
 * the first extension that is on and answers it.
 */
export const SMS_QUESTIONS = ['sms.send'] as const;
export type SmsQuestion = (typeof SMS_QUESTIONS)[number];
/** How long a text message is waited for: the provider is called while the visitor waits. */
export const SMS_SECONDS = 15;
/** A text message, at most: three parts of a long message, which a phone shows as one. */
export const SMS_MAX = 459;
/** How long a visitor's data waits for an extension's part of it, and how large that part may be. */
export const ACCOUNT_DATA_SECONDS = 5;
export const ACCOUNT_DATA_BYTES = 256 * 1024;
/** How long My account waits for a section before it is drawn without it. */
export const ACCOUNT_SECONDS = 2;
/** How long a page waits for an extension to say whether a visitor may see it, and how long its answer is kept (ADR 0089 d7). */
export const ACCESS_SECONDS = 1;
export const ACCESS_KEPT_SECONDS = 60;

/**
 * One row of a section of My account (ADR 0089 d6): a title, and what the
 * site draws beside it from a closed set: a state in words, a bar of how far
 * the visitor got (0 to 100), a link on this site.
 */
export interface AccountRow {
  title: string;
  state: string;
  /** How far, 0 to 100; null for no bar. */
  progress: number | null;
  /** An address on this site; '' for none. */
  href: string;
}

/** A section of My account: its title, its rows, and what it says when it has none. */
export interface AccountSection {
  /** `shop/orders`, or `<extension>/section`. */
  id: string;
  title: string;
  rows: AccountRow[];
  empty: string;
}

/** How long the admin's list of a type waits for an extension's column (ADR 0089 step 4). */
export const COLUMN_SECONDS = 3;

/** A column of a type's list in the admin, as asked: its words and the value for each entry shown. */
export interface TypeColumn {
  id: string;
  label: string;
  values: Record<string, string>;
}

/**
 * What an extension answers for a column of a type's list (`{ values: {
 * <address>: "12" } }`), cleaned: a short line of words for each of the
 * entries asked about, nothing for any other.
 */
export function cleanColumnValues(answer: unknown, slugs: readonly string[]): Record<string, string> {
  const values = isObject(answer) && isObject(answer.values) ? answer.values : {};
  const out: Record<string, string> = {};
  for (const slug of slugs) {
    const v = values[slug];
    const shown = typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? text(v, 40) : '';
    if (shown) out[slug] = shown;
  }
  return out;
}

/** At most this many rows in one section: a page, not an archive. */
export const ACCOUNT_ROWS = 50;

/**
 * What an extension answers for its section, cleaned: rows of words, a bar
 * and a link on this site only (`/…`, never `//…`), nothing that is markup or
 * a look. Anything else in the answer is left out.
 */
export function cleanAccountRows(answer: unknown): { rows: AccountRow[]; empty: string } {
  const raw = isObject(answer) ? answer : {};
  const rows: AccountRow[] = [];
  for (const one of list(raw.rows).slice(0, ACCOUNT_ROWS)) {
    if (!isObject(one)) continue;
    const title = text(one.title, 200).replace(/\s+/g, ' ');
    if (!title) continue;
    const progress = typeof one.progress === 'number' && Number.isFinite(one.progress) ? Math.round(Math.min(100, Math.max(0, one.progress))) : null;
    const href = text(one.href, 500);
    rows.push({ title, state: text(one.state, 80).replace(/\s+/g, ' '), progress, href: /^\/(?!\/)[^\s"<>\\]*$/.test(href) ? href : '' });
  }
  return { rows, empty: text(raw.empty, 200).replace(/\s+/g, ' ') };
}

/** A way to pay an extension offers at checkout: `card`, with the words the buyer reads. */
export interface PaymentMethod {
  id: string;
  label: string;
}

export interface ExtensionAnswer {
  question: Question | ConversationQuestion | DraftQuestion | CheckoutQuestion | InvoiceQuestion | AccountQuestion | SmsQuestion;
  action: string;
  /** For `checkout.payment`, the ways to pay it offers. */
  methods: PaymentMethod[];
  /** For `account.section`, the section's title; for `access.check`, the choice of "Who sees it"; a word of its messages (ADR 0089 d6, d7). */
  title?: string;
}

/** The kinds of field a public block asks for (ADR 0062 d6): those of the form builder, and a consent to tick. */
/** `time` (ADR 0114 d5): a time of day, sent as `HH:MM`, 24 hours. */
/**
 * `texts` (ADR 0153 d2): a box the visitor may tick, never ticked by default
 * and never required, to get text messages at the block's phone number. Only
 * a number sent with it ticked may be texted by the extension.
 */
export const BLOCK_FIELD_KINDS = ['text', 'textarea', 'email', 'phone', 'number', 'date', 'time', 'select', 'consent', 'texts'] as const;
export type BlockFieldKind = (typeof BLOCK_FIELD_KINDS)[number];
/** The names the block's form itself sends, which no field may take. */
export const BLOCK_RESERVED: readonly string[] = ['back', 'block', 'form', 'website'];

export interface PublicBlockField {
  key: string;
  label: string;
  kind: BlockFieldKind;
  required: boolean;
  /** For a choice, what it may be. */
  options: string[];
  /**
   * For a choice on an entry's page (ADR 0148 d4): its options are the lines
   * of this field of the entry the page shows (a service's people or rooms).
   * Drawn only when the entry has some; the extension checks the one sent.
   */
  from?: string;
  /**
   * Drawn only on the page of an entry whose field `field` is one of `is`
   * (ADR 0148 d4), `''` naming an empty field: a stay's day of leaving. Its
   * `required` is asked by the page where it is drawn, never by the server.
   */
  when?: { field: string; is: string[] };
}

/** What a field's value is when a block field's `when` compares it (ADR 0148 d4): a word, `true`, or '' for none. */
export const whenValue = (value: unknown): string => (value === null || value === undefined || value === false ? '' : String(value).trim());

/** Whether a block's field is drawn on the page of an entry with these fields (ADR 0148 d4); always, off an entry, unless it names one. */
export function blockFieldShown(field: { when?: PublicBlockField['when']; from?: string }, fields: Record<string, unknown> | null | undefined): boolean {
  if (field.when && !field.when.is.includes(whenValue(fields?.[field.when.field]))) return false;
  if (field.from && !fromOptions(fields?.[field.from]).length) return false;
  return true;
}

/** A choice's options drawn from an entry's field (ADR 0148 d4): its lines, each once, at most 30. */
export const fromOptions = (value: unknown): string[] =>
  typeof value === 'string' ? [...new Set(value.split(/\r?\n/).map((line) => line.trim().slice(0, 120)).filter(Boolean))].slice(0, 30) : [];

/**
 * The groups of "Add a block" (ADR 0073) an extension's block may name
 * (ADR 0089 d4): it is listed with the blocks that do what it does, never in a
 * group of extensions. The admin's `blockGroups.ts` has the same ids.
 * `learning` has no block of the program's: it is shown only while an
 * extension that is on puts one there (courses, ADR 0089 step 6).
 */
export const BLOCK_GROUP_IDS = ['text', 'media', 'ready', 'forms', 'lists', 'layout', 'learning'] as const;
export type BlockGroupId = (typeof BLOCK_GROUP_IDS)[number];

/**
 * A block the author places on a page (ADR 0062 d6): a form, drawn by the
 * site with its style and no script, posted to one of the extension's routes.
 */
export interface PublicBlock {
  name: string;
  label: string;
  /** The group of "Add a block" it is listed in (ADR 0089 d4). */
  group: BlockGroupId;
  fields: PublicBlockField[];
  /** The button's words. */
  submit: string;
  /** What the page says once it was sent; the site's own words when empty. */
  sent: string;
  /** The route it is posted to, one that takes POST; empty for a block for the visitor. */
  route: string;
  /**
   * A block for the visitor signed in (ADR 0089 d5, the fifth format): no
   * form, but what this action gives by the visitor's id, drawn by the site
   * as a section of My account and only in the answer to that visitor.
   */
  visitor?: string;
  /**
   * `questions`: a Test (ADR 0089 step 6). The author writes its questions
   * and the mark to pass in the block; the site draws them as choices, never
   * saying which are right, marks what is sent, and tells the route the
   * result (`test`).
   */
  asks?: 'questions';
}

/**
 * A public address of the extension (ADR 0041): `/_/x/<extension>/<path>` on
 * the site's runtime, answered by one of its actions. A payment provider's
 * confirmation, a webhook.
 */
export interface ExtensionRoute {
  path: string;
  action: string;
  methods: ('GET' | 'POST')[];
}

/** Work the site's clock does at an interval, such as syncing stock. */
export interface ExtensionJob {
  action: string;
  everyMinutes: number;
}

/**
 * Work queued once, by `host.later` (ADR 0076 d4.3): kept in the database,
 * run when due, tried again with a growing wait, and said in the log when it
 * gives up. Declared as a job with `"once": true`.
 */
export const LATER_TRIES = 8;

/** What happens in the site that an extension may hear of, and what it is told. */
export const EXTENSION_EVENTS = [
  'page.published',
  'entry.published',
  'comment.created',
  'comment.approved',
  'message.received',
  'page.served',
  'search.made',
  'account.made',
  'account.removed',
  'member.changed',
  'order.made',
  'order.paid',
  'order.sent',
  'order.refunded',
  'invoice.made',
  'invoice.cancelled',
  'comment.answered',
] as const;
/** What visitor accounts tell (ADR 0064 d7): the visitor's id and levels, never their e-mail, password or session. */
export const ACCOUNT_EVENTS: readonly ExtensionEventName[] = ['account.made', 'account.removed', 'member.changed'];
/** What the shop tells (ADR 0065 d9): the order's id, number, total and currency, never who bought it. */
export const ORDER_EVENTS: readonly ExtensionEventName[] = ['order.made', 'order.paid', 'order.sent', 'order.refunded'];
/** What the second format may listen to: the site's changes, not its visits. */
const EVENTS_2: readonly string[] = EXTENSION_EVENTS.slice(0, 5);
/**
 * What the site tells of an invoice it made (ADR 0122 d5): the invoice whole,
 * the buyer included, so only an action that reads orders may hear it.
 */
export const INVOICE_EVENTS: readonly ExtensionEventName[] = ['invoice.made', 'invoice.cancelled'];
/**
 * Told in batches, every few seconds, as `{ event, items: [...] }` (ADR 0062 d2):
 * a visit does not wake an extension.
 */
export const BATCHED_EVENTS: readonly ExtensionEventName[] = ['page.served', 'search.made'];
export type ExtensionEventName = (typeof EXTENSION_EVENTS)[number];

export interface ExtensionListener {
  on: ExtensionEventName;
  action: string;
}

/**
 * A message an extension sends a visitor (ADR 0064 d7), with `{name}`,
 * `{site}` and `{link}`; its words are translated by the extension's
 * `messages`, as its other words are.
 */
export interface ExtensionMail {
  name: string;
  subject: string;
  text: string;
}
/** Of the site's own messages, the one an extension may send: the others carry links only the program makes. */
export const SITE_MAILS_LENT: readonly string[] = ['welcome'];

export interface ExtensionManifest {
  name: string;
  displayName: string;
  description: string;
  version: string;
  publisher: string;
  /** The first version of this program it works with. */
  uhlakaMinVersion: string;
  /** The first version of this program it does not work with (ADR 0096 d4); '' for a package made before, with no upper bound. */
  uhlakaMaxVersion: string;
  /** The hosts its code may call, and nothing else. */
  egress: string[];
  /**
   * One more host, named by the site's owner (ADR 0170): the address in a
   * field of kind `url` of one of its collections, which only the owner
   * writes. Absent when it asks for none.
   */
  ownerHost?: { collection: string; field: string };
  collections: ExtensionCollection[];
  actions: ExtensionAction[];
  /** Its screens, as data (ADR 0031): what they show and do, never how. */
  views: ViewDocument[];
  /** Its words, by language: `{ ro: { "Rewrite": "Rescrie" } }`. */
  messages: Record<string, Record<string, string>>;
  /** Its public addresses, its work at intervals and what it listens to (ADR 0041). */
  routes: ExtensionRoute[];
  jobs: ExtensionJob[];
  /** The actions `host.later` may queue (ADR 0076 d4.3). */
  later: string[];
  events: ExtensionListener[];
  /** The questions it answers, and the program's data it reads (ADR 0062). */
  answers: ExtensionAnswer[];
  uses: ProgramData[];
  /** The blocks it adds to the public site (ADR 0062 d6). */
  blocks: PublicBlock[];
  /** The messages it sends visitors, with `uses: ["mail"]` (ADR 0064 d7). */
  mails: ExtensionMail[];
  /** The content types it brings, each marked by a trait (ADR 0089 d1): the owner names them before they are made. */
  types: ExtensionType[];
  /**
   * The ready-made sites it brings (ADR 0123 p3): content files with a
   * `ready` part, carried whole in the manifest (the packer reads them from
   * the files it names), checked again as content files when listed. Data
   * only: no code runs to apply one. Absent when it brings none.
   */
  sites?: Record<string, unknown>[];
  /** The ready-made styles it brings (ADR 0123 p4), style documents shown beside the program's. Absent when it brings none. */
  styles?: SiteStyle[];
}

/** At most this many ready-made styles in one extension (ADR 0123 p4). */
export const MAX_EXTENSION_STYLES = 6;

/** The ready-made sites and styles a manifest carries, checked (ADR 0123 p3, p4). */
function readyParts(m: Record<string, unknown>, problems: string[]): { sites?: Record<string, unknown>[]; styles?: SiteStyle[] } {
  const sites: Record<string, unknown>[] = [];
  const given = list(m.sites);
  if (given.length > READY_SITE_LIMITS.perExtension) problems.push(`sites: at most ${READY_SITE_LIMITS.perExtension} ready-made sites`);
  let bytes = 0;
  for (const [i, one] of given.slice(0, READY_SITE_LIMITS.perExtension).entries()) {
    const head = isObject(one) ? cleanReadyHead(one.ready) : null;
    if (!isObject(one) || !head) {
      problems.push(`sites[${i}]: a content file with a "ready" part (its id, name and line)`);
      continue;
    }
    if (sites.some((s) => cleanReadyHead(s.ready)?.id === head.id)) {
      problems.push(`sites[${i}]: the ready-made site "${head.id}" is there twice`);
      continue;
    }
    bytes += JSON.stringify(one).length;
    sites.push(one);
  }
  if (bytes > READY_SITE_LIMITS.extensionBytes) problems.push(`sites: larger than ${READY_SITE_LIMITS.extensionBytes / 1024 / 1024} MB in all`);
  const styles: SiteStyle[] = [];
  const offered = list(m.styles);
  if (offered.length > MAX_EXTENSION_STYLES) problems.push(`styles: at most ${MAX_EXTENSION_STYLES} ready-made styles`);
  for (const [i, one] of offered.slice(0, MAX_EXTENSION_STYLES).entries()) {
    const { siteStyle, issues } = parseSiteStyle(one);
    if (!siteStyle) problems.push(`styles[${i}]: not a style (${issues.map((x) => x.message).slice(0, 2).join('; ')})`);
    else if (styles.some((s) => s.name === siteStyle.name)) problems.push(`styles[${i}]: the style "${siteStyle.name}" is there twice`);
    else styles.push(siteStyle);
  }
  return { ...(sites.length ? { sites } : {}), ...(styles.length ? { styles } : {}) };
}

/**
 * A content type an extension brings (ADR 0089 d1): the site makes it when
 * the extension is turned on and no type has its trait yet, under the names
 * the owner gives it then. What it proposes is in the extension's words,
 * translated by its `messages` as any label.
 */
export interface ExtensionType {
  /** What marks the type as the extension's, unique in it: `course`. The site keeps it as `<extension>/<trait>`. */
  trait: string;
  /** The name it proposes, as a list ("Courses"), and of one ("Course"). */
  name: string;
  singular: string;
  /** Its entries have a date and are listed newest first; they are grouped by category and tag. */
  dated: boolean;
  categories: boolean;
  /** The fields its trait adds to every entry (ADR 0089 d1, step 4); a link names another trait of the extension in `to`. */
  fields: TraitField[];
  /** The parts of the entry its trait adds, placed like the header or the cover (ADR 0089 d5). */
  parts: TraitPart[];
  /** The columns its trait adds to the admin's list of the type ("Learners"), each answered by an action. */
  columns: TraitColumn[];
  /**
   * Made by it, the type starts with "Who sees it" set to the choice it
   * answers with `access.check` (lessons: "Those enrolled in this course",
   * ADR 0089 d7, step 6). The owner may change it, as any type's.
   */
  guarded: boolean;
  /**
   * Made by it, the type's entries are products the shop sells (ADR 0112
   * d1): a plan is bought through the one cart and checkout (ADR 0089 d3).
   */
  sells: boolean;
  /**
   * The type's own page when the extension makes it (its ready-made
   * template, ADR 0090 d5, ADR 0089 step 6), in order: parts of the entry
   * (`header`, `body`, `trait:<one of its parts>`…) and its own blocks
   * (`block:<name>`, "Mark as done"). Empty: the default page. The owner
   * changes it in Design → Templates, as any type's page.
   */
  page: string[];
  /**
   * Ready-made templates for the type (ADR 0090 d5), offered in Design →
   * Templates after the program's: each with an id, a name and a line, the
   * choices of the list or of the entry, and where the trait's parts sit.
   * Absent when it brings none.
   */
  templates?: ExtensionTemplates;
}

/** The ready-made templates a trait brings (ADR 0090 d5). */
export interface ExtensionTemplates {
  list: { id: string; name: string; line: string; list: ListTemplate }[];
  entry: { id: string; name: string; line: string; entry: EntryExtras; parts?: Record<string, TraitPartPlace> }[];
}

/** At most this many ready-made templates of each tab, for one type. */
export const MAX_TYPE_TEMPLATES = 4;

/** A type's ready-made templates, checked: an unknown choice is dropped (ADR 0090 d5). */
function typeTemplates(raw: unknown, where: string, problems: string[], parts: readonly TraitPart[]): ExtensionTemplates | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) {
    problems.push(`${where}.templates: an object with "list" and "entry"`);
    return undefined;
  }
  const out: ExtensionTemplates = { list: [], entry: [] };
  for (const tab of ['list', 'entry'] as const) {
    const given = list(raw[tab]);
    if (given.length > MAX_TYPE_TEMPLATES) problems.push(`${where}.templates.${tab}: at most ${MAX_TYPE_TEMPLATES}`);
    for (const one of given.slice(0, MAX_TYPE_TEMPLATES)) {
      if (!isObject(one)) continue;
      const id = text(one.id, 40);
      const name = text(one.name, 40);
      if (!KEY.test(id) || !name || out[tab].some((x) => x.id === id)) {
        problems.push(`${where}.templates.${tab}: a ready-made template has an id of lower case letters, digits and _, unique, and a name ("${id}")`);
        continue;
      }
      const line = text(one.line, 120);
      if (tab === 'list') out.list.push({ id, name, line, list: cleanReadyList(one.list) });
      else
        out.entry.push({
          id,
          name,
          line,
          ...cleanReadyEntry(
            one.entry,
            parts.map((p) => p.id),
            one.parts,
          ),
        });
    }
  }
  return out.list.length || out.entry.length ? out : undefined;
}

/** A field a trait adds to its type's entries: a type's field, kept on the type with the trait's mark. */
export interface TraitField {
  key: string;
  label: string;
  kind: TypeFieldKind;
  options?: string[];
  /** A link field: the trait of the extension's type it leads to (`lesson`). */
  to?: string;
  many?: true;
  /** A number field: the months after which an entry, sold, renews (ADR 0112 d1). One field of a type at most. */
  renews?: true;
  /** A choice field of two options: whether `renews` counts months (the first) or weeks (the second) (ADR 0151 d4). */
  renewsIn?: true;
  /** A number field: the days an entry that renews is free first (ADR 0151 d4). */
  trial?: true;
  /** A long text field of a type that sells: its prices by day of the week or by season, one rule a line (ADR 0153 d1, `sdk/prices.ts`). */
  prices?: true;
}

/** A column of the admin's list of a type: its words, and the action that answers its values (`{ values: { <entry>: "12" } }`). */
export interface TraitColumn {
  id: string;
  label: string;
  action: string;
}

/** At most this many types from one extension. */
export const MAX_EXTENSION_TYPES = 8;

/** The types an extension brings (ADR 0089 d1), from the fifth format on. */
function extensionTypes(m: Record<string, unknown>, problems: string[], actions: ExtensionAction[]): ExtensionType[] {
  const out: ExtensionType[] = [];
  for (const raw of list(m.types)) {
    if (!isObject(raw)) continue;
    const trait = text(raw.trait, 40);
    if (!KEY.test(trait)) {
      problems.push(`types: a type's trait is lower case letters, digits and _ ("${trait}")`);
      continue;
    }
    if (out.some((t) => t.trait === trait)) {
      problems.push(`types.${trait}: two types have this trait`);
      continue;
    }
    const name = text(raw.name, 60);
    if (!name) {
      problems.push(`types.${trait}: a type needs the name it proposes`);
      continue;
    }
    const own = traitParts(raw, `types.${trait}`, problems, actions);
    const templates = typeTemplates(raw.templates, `types.${trait}`, problems, own.parts);
    out.push({ trait, name, singular: text(raw.singular, 60) || name, dated: raw.dated === true, categories: raw.categories === true, ...own, guarded: raw.guarded === true, sells: raw.sells === true, page: list(raw.page).slice(0, 12).map((p) => text(p, 60)), ...(templates ? { templates } : {}) });
  }
  if (out.length > MAX_EXTENSION_TYPES) problems.push(`types: at most ${MAX_EXTENSION_TYPES}`);
  // A link leads to another of its types, by its trait.
  for (const type of out) for (const f of type.fields) if (f.kind === 'entries' && !out.some((o) => o.trait === f.to)) problems.push(`types.${type.trait}.${f.key}: a link leads to one of its types, by its trait ("${f.to ?? ''}")`);
  return out.slice(0, MAX_EXTENSION_TYPES);
}

/** The kinds of field a trait may add: a type's own, but files and pictures, which an extension has no way to fill. */
const TRAIT_FIELD_KINDS: readonly TypeFieldKind[] = ['text', 'longtext', 'number', 'date', 'yesno', 'choice', 'link', 'entries'];

/** The most fields a trait adds to a type: 8 until a service booked by the night needed more (ADR 0148 d4); counted apart from the owner's since ADR 0153 d1. */
export const TRAIT_FIELDS_MAX = MAX_TRAIT_FIELDS;

/** A type's fields, parts and columns (ADR 0089 step 4), checked. */
function traitParts(raw: Record<string, unknown>, where: string, problems: string[], actions: ExtensionAction[]): Pick<ExtensionType, 'fields' | 'parts' | 'columns'> {
  const fields: TraitField[] = [];
  for (const f of list(raw.fields).slice(0, TRAIT_FIELDS_MAX)) {
    if (!isObject(f)) continue;
    const key = text(f.key, 40);
    const kind = TRAIT_FIELD_KINDS.find((k) => k === f.kind);
    const label = text(f.label, 60);
    if (!KEY.test(key) || !kind || !label) {
      problems.push(`${where}.fields: a field has a key of lower case letters, digits and _, a label, and a kind of ${TRAIT_FIELD_KINDS.join(', ')} ("${key}")`);
      continue;
    }
    if (fields.some((x) => x.key === key)) {
      problems.push(`${where}.fields.${key}: two fields have this key`);
      continue;
    }
    const field: TraitField = { key, label, kind };
    if (kind === 'choice') field.options = list(f.options).map((o) => text(o, 60)).filter(Boolean).slice(0, 30);
    if (kind === 'entries') {
      field.to = text(f.to, 40);
      if (f.many === true) field.many = true;
    }
    if (f.renews === true) {
      if (kind !== 'number') problems.push(`${where}.fields.${key}: the months after which an entry renews are a number`);
      else if (fields.some((x) => x.renews)) problems.push(`${where}.fields.${key}: one field of a type says when its entries renew`);
      else field.renews = true;
    }
    if (f.renewsIn === true) {
      if (kind !== 'choice' || field.options?.length !== 2) problems.push(`${where}.fields.${key}: what an entry renews by is a choice of two, months then weeks`);
      else if (fields.some((x) => x.renewsIn)) problems.push(`${where}.fields.${key}: one field of a type says what its entries renew by`);
      else field.renewsIn = true;
    }
    if (f.trial === true) {
      if (kind !== 'number') problems.push(`${where}.fields.${key}: the days free before an entry is paid are a number`);
      else if (fields.some((x) => x.trial)) problems.push(`${where}.fields.${key}: one field of a type says the days free`);
      else field.trial = true;
    }
    if (f.prices === true) {
      if (kind !== 'longtext' || raw.sells !== true) problems.push(`${where}.fields.${key}: prices by day or season are a long text of a type that sells`);
      else if (fields.some((x) => x.prices)) problems.push(`${where}.fields.${key}: one field of a type holds its prices by day or season`);
      else field.prices = true;
    }
    fields.push(field);
  }
  const parts: TraitPart[] = [];
  for (const p of list(raw.parts).slice(0, 6)) {
    if (!isObject(p)) continue;
    const id = text(p.id, 40);
    const shows = TRAIT_PART_SHOWS.find((x) => x === p.shows);
    if (shows === 'visitor') {
      // Given by an action, by the visitor's id: one that reads a visitor, and that the editor does not offer.
      const action = actions.find((a) => a.name === text(p.action, 40));
      if (!KEY.test(id) || parts.some((x) => x.id === id) || !action || action.on || !action.uses.includes('members')) {
        problems.push(`${where}.parts: a part for the visitor has an id and one of its actions, which uses "members" ("${id}")`);
        continue;
      }
      parts.push({ id, label: text(p.label, 60) || id, shows, field: '', place: TRAIT_PART_PLACES.find((x) => x === p.place) ?? 'after', action: action.name });
      continue;
    }
    const field = fields.find((f) => f.key === text(p.field, 40) && f.kind === 'entries');
    if (!KEY.test(id) || !shows || !field || parts.some((x) => x.id === id)) {
      problems.push(`${where}.parts: a part has an id, what it shows (${TRAIT_PART_SHOWS.join(', ')}) and one of its link fields ("${id}")`);
      continue;
    }
    if (shows === 'siblings' && field.many) {
      problems.push(`${where}.parts.${id}: the previous and the next are of the one entry a field links to, not of many`);
      continue;
    }
    const place = TRAIT_PART_PLACES.find((x) => x === p.place) ?? 'after';
    parts.push({ id, label: text(p.label, 60) || id, shows, field: field.key, place });
  }
  const columns: TraitColumn[] = [];
  for (const c of list(raw.columns).slice(0, 4)) {
    if (!isObject(c)) continue;
    const id = text(c.id, 40);
    const action = actions.find((a) => a.name === text(c.action, 40));
    if (!KEY.test(id) || !action || action.on || columns.some((x) => x.id === id)) {
      problems.push(`${where}.columns: a column has an id and one of its actions the editor does not offer ("${id}")`);
      continue;
    }
    columns.push({ id, label: text(c.label, 40) || id, action: action.name });
  }
  return { fields, parts, columns };
}

/** The mark a site keeps on a type an extension brought: `<extension>/<trait>`. */
export const traitOf = (extension: string, trait: string): string => `${extension}/${trait}`;

/** The names the owner gave a type an extension brings, before it is made (ADR 0089 d1). */
export interface TypeNames {
  name: string;
  singular?: string;
  path?: string;
}

/**
 * The types to make when an extension is turned on: each it brings that the
 * site lacks, under the names the owner gave it, else the ones it proposes
 * (`proposed`, in the admin's language). An address taken by a type or a page
 * (`taken`) gets a number, as the shop's products do.
 */
export function typesToMake(
  manifest: Pick<ExtensionManifest, 'name' | 'types'>,
  site: readonly ContentType[],
  names: Record<string, TypeNames | undefined>,
  proposed: (text: string) => string,
  taken: (path: string) => boolean,
): ContentType[] {
  const used = new Set(site.flatMap((t) => [t.id, t.path]));
  const out: ContentType[] = [];
  for (const type of missingTypes(manifest, site)) {
    const given = names[type.trait];
    const name = str(given?.name, 60).replace(/\s+/g, ' ').trim() || proposed(type.name);
    const singular = str(given?.singular, 60).replace(/\s+/g, ' ').trim() || (given?.name ? name : proposed(type.singular));
    const base = slugify(given?.path) || slugify(name) || type.trait.replace(/_/g, '-');
    let path = base;
    for (let n = 2; used.has(path) || taken(path); n++) path = `${base}-${n}`;
    used.add(path);
    out.push({ id: path, name, singular, path, dated: type.dated, categories: type.categories, feed: false, fields: [], trait: traitOf(manifest.name, type.trait), ...(type.sells ? { sells: true as const, schema: 'product' as const } : {}) });
  }
  return out;
}

/**
 * The site's types with what an extension's traits add (ADR 0089 step 4):
 * on each type that carries one of its traits, the trait's fields the type
 * lacks, marked as the trait's (a link to the type of another of its traits,
 * by that type's id; one whose type the site lacks waits), and the trait's
 * parts of the entry, each kept where the owner put it. A field the type
 * already has by that key stays as it is, the owner's. `word` gives a
 * label in the site's language.
 */
export function withTraits(manifest: Pick<ExtensionManifest, 'name' | 'types'>, types: readonly ContentType[], word: (text: string) => string = (w) => w): ContentType[] {
  const byTrait = new Map(types.flatMap((t) => (t.trait ? [[t.trait, t] as const] : [])));
  return types.map((type) => {
    const brought = (manifest.types ?? []).find((x) => traitOf(manifest.name, x.trait) === type.trait);
    if (!brought || !type.trait) return type;
    const mark = type.trait;
    const fields: TypeField[] = [...type.fields];
    for (const f of brought.fields) {
      if (fields.some((x) => x.key === f.key)) continue;
      const field: TypeField = { key: f.key, label: word(f.label), kind: f.kind, trait: mark };
      if (f.options) field.options = f.options.map(word);
      if (f.renews) field.renews = true;
      if (f.renewsIn) field.renewsIn = true;
      if (f.trial) field.trial = true;
      if (f.prices) field.prices = true;
      if (f.kind === 'entries') {
        const to = byTrait.get(traitOf(manifest.name, f.to ?? ''));
        if (!to) continue;
        field.to = to.id;
        if (f.many) field.many = true;
      }
      fields.push(field);
    }
    const before = new Map((type.parts ?? []).map((p) => [p.id, p]));
    const parts = [
      ...(type.parts ?? []).filter((p) => p.trait !== mark),
      ...brought.parts
        .filter((p) => p.shows === 'visitor' || fields.some((f) => f.key === p.field && f.kind === 'entries'))
        .map(({ action: _action, ...p }) => ({ ...p, label: word(p.label), trait: mark, place: before.get(p.id)?.place ?? p.place })),
    ];
    const { parts: _was, ...rest } = type;
    return { ...rest, fields, ...(parts.length ? { parts } : {}) };
  });
}

/**
 * The types an extension brings that the site does not have yet: no type
 * carries their trait. A type that has it is used as it is, without asking
 * (ADR 0089 d1).
 */
export function missingTypes(manifest: Pick<ExtensionManifest, 'name' | 'types'>, site: readonly { trait?: string }[]): ExtensionType[] {
  const have = new Set(site.flatMap((t) => (t.trait ? [t.trait] : [])));
  return (manifest.types ?? []).filter((t) => !have.has(traitOf(manifest.name, t.trait)));
}

export interface ExtensionPackage {
  manifest: ExtensionManifest;
  /** The actions, as one ES module: `export const actions = { name: async (input, host) => … }`. */
  code: string;
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown, max: number): string => str(value, max).trim();

/** The longest words of an extension, in English and translated: a message it sends a visitor (ADR 0064 d7). */
export const EXTENSION_WORDS_MAX = 5000;

/** The kinds a field declared unique may be (ADR 0076 d4.5). */
const UNIQUE_KINDS: readonly string[] = ['text', 'number', 'url'];

function field(raw: unknown, problems: string[], where: string, format: number): ExtensionField | null {
  const third = format >= 3;
  if (!isObject(raw)) return null;
  const key = text(raw.key, 40);
  if (!KEY.test(key)) {
    problems.push(`${where}: a field's key is lower case letters, digits and _ ("${key}")`);
    return null;
  }
  const kinds = third ? FIELD_KINDS : FIELD_KINDS.filter((k) => !KINDS_3.includes(k));
  const kind = kinds.find((k) => k === raw.kind);
  if (!kind) {
    problems.push(`${where}.${key}: a field is one of ${kinds.join(', ')}`);
    return null;
  }
  const options = kind === 'choice' ? list(raw.options).map((o) => text(o, 60)).filter(Boolean).slice(0, 40) : [];
  if (kind === 'choice' && options.length === 0) problems.push(`${where}.${key}: a choice needs its options`);
  const initial = raw.initial;
  const fit =
    initial === undefined || initial === null
      ? null
      : kind === 'boolean'
        ? initial === true
        : kind === 'number'
          ? Number.isFinite(initial) ? (initial as number) : null
          : kind === 'secret' || KINDS_3.includes(kind)
            ? null
            : text(initial, 2000);
  const unique = raw.unique === true && format >= 4 && UNIQUE_KINDS.includes(kind);
  if (raw.unique === true && !unique) problems.push(format >= 4 ? `${where}.${key}: only a field of ${UNIQUE_KINDS.join(', ')} is unique` : `${where}.${key}: a unique field needs ${EXTENSION_FORMAT_4}`);
  return { key, label: text(raw.label, 80) || key, kind, required: raw.required === true, options, initial: fit, unique };
}

function collection(raw: unknown, problems: string[], format: number): ExtensionCollection | null {
  if (!isObject(raw)) return null;
  const name = text(raw.name, 40);
  if (!KEY.test(name)) {
    problems.push(`a collection's name is lower case letters, digits and _ ("${name}")`);
    return null;
  }
  const fields: ExtensionField[] = [];
  for (const f of list(raw.fields).slice(0, 40)) {
    const one = field(f, problems, name, format);
    if (!one) continue;
    if (one.key === 'id' || fields.some((x) => x.key === one.key)) problems.push(`${name}.${one.key}: a field's key is used once, and never "id"`);
    else fields.push(one);
  }
  if (fields.length === 0) problems.push(`${name}: a collection has at least one field`);
  return { name, label: text(raw.label, 80) || name, fields };
}

function action(raw: unknown, names: string[], problems: string[], format: number): ExtensionAction | null {
  if (!isObject(raw)) return null;
  const name = text(raw.name, 40);
  if (!/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(name)) {
    problems.push(`an action's name is letters and digits ("${name}")`);
    return null;
  }
  const points = format >= 4 ? EXTENSION_POINTS : EXTENSION_POINTS.filter((p) => p !== 'order');
  const on = points.find((p) => p === raw.on) ?? null;
  if (raw.on !== undefined && raw.on !== null && !on) problems.push(`${name}: an action is on ${points.join(' or ')}, or on its own screen`);
  const own = (value: unknown, what: string): string[] =>
    list(value)
      .map((c) => text(c, 40))
      .filter((c) => {
        if (names.includes(c)) return true;
        problems.push(`${name}: it ${what} "${c}", which is not one of its collections`);
        return false;
      });
  const ask = list(raw.ask)
    .slice(0, 4)
    .flatMap((a): ExtensionAsk[] => {
      if (!isObject(a) || !KEY.test(text(a.key, 40))) return [];
      return [{ key: text(a.key, 40), label: text(a.label, 80) || text(a.key, 40), kind: a.kind === 'language' || a.kind === 'people' ? a.kind : 'text' }];
    });
  // A list of people is brought on a screen of its own, by an action that writes to them (ADR 0159 d2).
  if (ask.some((a) => a.kind === 'people') && (on || ask.length > 1 || !list(raw.uses).includes('mail'))) problems.push(`${name}: an action that takes a list of people asks only for it, on a screen, and declares that it uses "mail"`);
  const seconds = Number(raw.timeoutSeconds);
  const each = raw.each === 'language' && on === 'page' ? 'language' : null;
  if (raw.each !== undefined && raw.each !== null && !each) problems.push(`${name}: an action runs for each language only on a page`);
  const uses = PROGRAM_DATA.filter((d) => list(raw.uses).includes(d));
  // An action on an order reads it: the order is the program's, lent by `orders` (ADR 0065 d9).
  if (on === 'order' && !uses.includes('orders')) problems.push(`${name}: an action on an order declares that it uses "orders"`);
  // An action on the library looks at its pictures: the owner is told so before installing (ADR 0119 d1).
  if (on === 'media' && raw.pictures !== true) problems.push(`${name}: an action on the media library declares that it sees the site's pictures`);
  if (raw.files === true && format < 4) problems.push(`${name}: keeping files needs ${EXTENSION_FORMAT_4}`);
  return {
    name,
    label: text(raw.label, 60) || name,
    on,
    ask,
    each,
    reads: own(raw.reads, 'reads'),
    writes: own(raw.writes, 'writes'),
    pictures: raw.pictures === true,
    uses,
    files: raw.files === true && format >= 4,
    timeoutSeconds: Number.isInteger(seconds) && seconds >= 1 && seconds <= 300 ? seconds : 60,
  };
}

const ROUTE = /^[a-z0-9][a-z0-9-]{0,39}(\/[a-z0-9][a-z0-9-]{0,39}){0,3}$/;

/**
 * Routes, jobs and events each name an action that runs on its own, not one
 * the editor offers on a block or a page: what it is given is not a page.
 */
function serverParts(m: Record<string, unknown>, actions: ExtensionAction[], problems: string[], format: number): Pick<ExtensionManifest, 'routes' | 'jobs' | 'later' | 'events'> {
  const own = (name: unknown, what: string): string | null => {
    const action = actions.find((a) => a.name === text(name, 40));
    if (!action) problems.push(`${what} runs "${text(name, 40)}", which is not one of its actions`);
    else if (action.on) problems.push(`${what} runs "${action.name}", which the editor offers on a ${action.on}`);
    return action && !action.on ? action.name : null;
  };
  const routes: ExtensionRoute[] = [];
  for (const r of list(m.routes).slice(0, 12)) {
    if (!isObject(r)) continue;
    const path = text(r.path, 200).replace(/^\/+|\/+$/g, '');
    if (!ROUTE.test(path)) {
      problems.push(`a route's path is lower case words joined by / ("${path}")`);
      continue;
    }
    if (routes.some((x) => x.path === path)) {
      problems.push(`the route "${path}" is declared twice`);
      continue;
    }
    const action = own(r.action, `the route "${path}"`);
    const methods = (['GET', 'POST'] as const).filter((x) => list(r.methods).map((y) => text(y, 10).toUpperCase()).includes(x));
    if (action) routes.push({ path, action, methods: methods.length ? methods : ['POST'] });
  }
  const jobs: ExtensionJob[] = [];
  const later: string[] = [];
  for (const j of list(m.jobs).slice(0, 12)) {
    if (!isObject(j)) continue;
    const every = Number(j.everyMinutes);
    const action = own(j.action, 'a job');
    if (j.once === true) {
      // Queued by `host.later` (ADR 0076 d4.3), not run at an interval.
      if (format < 4) problems.push(`a job queued once needs ${EXTENSION_FORMAT_4}`);
      else if (action && later.includes(action)) problems.push(`the job "${action}" is declared twice`);
      else if (action) later.push(action);
      continue;
    }
    if (!Number.isInteger(every) || every < 1 || every > 10_080) problems.push(`a job runs every 1 to 10080 minutes ("${String(j.everyMinutes)}")`);
    else if (action && jobs.some((x) => x.action === action)) problems.push(`the job "${action}" is declared twice`);
    else if (action) jobs.push({ action, everyMinutes: every });
  }
  const events: ExtensionListener[] = [];
  for (const e of list(m.events).slice(0, 24)) {
    if (!isObject(e)) continue;
    const heard = format >= 3 ? EXTENSION_EVENTS : EVENTS_2;
    const on = EXTENSION_EVENTS.find((x) => x === e.on && heard.includes(x));
    if (!on) {
      problems.push(`an extension listens to one of ${heard.join(', ')} ("${text(e.on, 40)}")`);
      continue;
    }
    const action = own(e.action, `listening to ${on}`);
    if (action && INVOICE_EVENTS.includes(on) && !actions.find((a) => a.name === action)?.uses.includes('orders')) {
      problems.push(`listening to ${on} runs "${action}", which is told the buyer: it declares that it uses "orders"`);
      continue;
    }
    if (action && !events.some((x) => x.on === on && x.action === action)) events.push({ on, action });
  }
  return { routes, jobs, later, events };
}

/** A public block's field (ADR 0062 d6). */
function blockField(raw: unknown, problems: string[], where: string): PublicBlockField | null {
  if (!isObject(raw)) return null;
  const key = text(raw.key, 40);
  if (!KEY.test(key) || BLOCK_RESERVED.includes(key)) {
    problems.push(`${where}: a field's key is lower case letters, digits and _, and not ${BLOCK_RESERVED.join(', ')} ("${key}")`);
    return null;
  }
  const kind = BLOCK_FIELD_KINDS.find((k) => k === raw.kind);
  if (!kind) {
    problems.push(`${where}.${key}: a block's field is one of ${BLOCK_FIELD_KINDS.join(', ')}`);
    return null;
  }
  const options = kind === 'select' ? [...new Set(list(raw.options).map((o) => text(o, 120)).filter(Boolean))].slice(0, 30) : [];
  // A choice whose options are an entry's field (ADR 0148 d4), and a field drawn only on some entries' pages.
  const from = raw.from === undefined ? '' : text(raw.from, 40);
  if (raw.from !== undefined && (kind !== 'select' || !KEY.test(from))) problems.push(`${where}.${key}: a choice takes its options from a field of the entry it names`);
  if (kind === 'select' && options.length === 0 && !from) problems.push(`${where}.${key}: a choice needs its options`);
  let when: PublicBlockField['when'];
  if (raw.when !== undefined) {
    const w = isObject(raw.when) ? raw.when : {};
    const field = text(w.field, 40);
    const is = (Array.isArray(w.is) ? w.is : [w.is]).filter((v) => typeof v === 'string' || typeof v === 'boolean').map((v) => (v === false ? '' : String(v).trim().slice(0, 120))).slice(0, 12);
    if (!KEY.test(field) || !is.length) problems.push(`${where}.${key}: "when" is { "field": a field of the entry, "is": a value or a list of them }`);
    else when = { field, is: [...new Set(is)] };
  }
  return {
    key,
    label: text(raw.label, 400) || key,
    kind,
    required: kind === 'consent' || (kind !== 'texts' && raw.required === true),
    options,
    ...(from && kind === 'select' && KEY.test(from) ? { from } : {}),
    ...(when ? { when } : {}),
  };
}

/** The blocks an extension adds to the public site (ADR 0062 d6), each posted to one of its routes that takes POST. */
function publicBlocks(m: Record<string, unknown>, routes: ExtensionRoute[], problems: string[], format: number, actions: ExtensionAction[] = []): PublicBlock[] {
  const blocks: PublicBlock[] = [];
  for (const b of list(m.blocks).slice(0, 12)) {
    if (!isObject(b)) continue;
    const name = text(b.name, 40);
    if (!NAME.test(name)) {
      problems.push(`a block's name is lower case letters, digits and - ("${name}")`);
      continue;
    }
    if (blocks.some((x) => x.name === name)) {
      problems.push(`the block "${name}" is declared twice`);
      continue;
    }
    const fields: PublicBlockField[] = [];
    for (const f of list(b.fields).slice(0, 20)) {
      const one = blockField(f, problems, name);
      if (!one) continue;
      if (fields.some((x) => x.key === one.key)) problems.push(`${name}.${one.key}: a field's key is used once`);
      else fields.push(one);
    }
    // The box for text messages (ADR 0153 d2): one, beside the number it is about, in a block whose actions may text.
    const boxes = fields.filter((f) => f.kind === 'texts');
    if (boxes.length > 1) problems.push(`${name}: a block has one box for text messages`);
    if (boxes.length && !fields.some((f) => f.kind === 'phone')) problems.push(`${name}: a box for text messages goes with a phone field in the same block`);
    if (boxes.length && format < 5) problems.push(`${name}: a box for text messages needs the fifth format`);
    if (boxes.length && !list(m.uses).includes('sms')) problems.push(`${name}: a box for text messages is for an extension that declares "sms" in "uses"`);
    // Before the fifth format a block named no group: it is a form, and goes with the forms.
    const group = format >= 5 ? BLOCK_GROUP_IDS.find((g) => g === b.group) : 'forms';
    if (!group) problems.push(`the block "${name}" names its group of "Add a block": one of ${BLOCK_GROUP_IDS.join(', ')}`);
    if (format >= 5 && b.shows === 'visitor') {
      const action = actions.find((a) => a.name === text(b.action, 40));
      if (!group) problems.push(`the block "${name}" names its group of "Add a block": one of ${BLOCK_GROUP_IDS.join(', ')}`);
      else if (!action || action.on || !action.uses.includes('members')) problems.push(`the block "${name}" is for the visitor: it names one of its actions, which uses "members" ("${text(b.action, 40)}")`);
      else blocks.push({ name, label: text(b.label, 60) || name, group, fields: [], submit: '', sent: '', route: '', visitor: action.name });
      continue;
    }
    const path = text(b.route, 200).replace(/^\/+|\/+$/g, '');
    const route = routes.find((r) => r.path === path);
    if (!route) problems.push(`the block "${name}" is sent to "${path}", which is not one of its routes`);
    else if (!route.methods.includes('POST')) problems.push(`the block "${name}" is sent to "${path}", which does not take POST`);
    if (route?.methods.includes('POST') && group) blocks.push({ name, label: text(b.label, 60) || name, group, fields, submit: text(b.submit, 60) || 'Send', sent: text(b.sent, 400), route: path, ...(format >= 5 && b.asks === 'questions' ? { asks: 'questions' as const } : {}) });
  }
  return blocks;
}

/** What the third format adds (ADR 0062): the questions it answers and the program's data it reads. */
function thirdParts(m: Record<string, unknown>, actions: ExtensionAction[], problems: string[], format: number): Pick<ExtensionManifest, 'answers' | 'uses' | 'mails'> {
  const uses = PROGRAM_DATA.filter((d) => list(m.uses).includes(d));
  for (const u of list(m.uses)) if (!PROGRAM_DATA.includes(u as ProgramData)) problems.push(`an extension reads ${PROGRAM_DATA.join(', ')} of the program's data ("${text(u, 40)}")`);
  for (const a of actions) for (const u of a.uses) if (!uses.includes(u)) problems.push(`${a.name}: it reads "${u}", which the extension does not declare in "uses"`);
  const answers: ExtensionAnswer[] = [];
  const asked: string[] = [...Object.keys(QUESTIONS), ...CONVERSATION_QUESTIONS, ...DRAFT_QUESTIONS, ...(format >= 4 ? [...CHECKOUT_QUESTIONS, ...INVOICE_QUESTIONS] : []), ...(format >= 5 ? [...ACCOUNT_QUESTIONS, ...SMS_QUESTIONS] : [])];
  for (const q of list(m.answers).slice(0, 12)) {
    if (!isObject(q)) continue;
    const question = asked.find((x) => x === q.question) as ExtensionAnswer['question'] | undefined;
    if (!question) {
      problems.push(`an extension answers one of ${asked.join(', ')} ("${text(q.question, 40)}")`);
      continue;
    }
    // The ways to pay, each with the words the buyer reads (ADR 0076 d4.1).
    const methods: PaymentMethod[] = [];
    if (question === 'checkout.payment') {
      for (const raw of list(q.methods).slice(0, 6)) {
        if (!isObject(raw)) continue;
        const id = text(raw.id, 40);
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(id)) problems.push(`a way to pay is named by lower case letters, digits and - ("${id}")`);
        else if (methods.some((x) => x.id === id)) problems.push(`the way to pay "${id}" is declared twice`);
        else methods.push({ id, label: text(raw.label, 60) || id });
      }
      if (!methods.length) problems.push('answering checkout.payment, it declares the ways to pay it offers in "methods"');
    }
    const action = actions.find((a) => a.name === text(q.action, 40));
    if (!action) problems.push(`answering ${question} runs "${text(q.action, 40)}", which is not one of its actions`);
    else if (action.on) problems.push(`answering ${question} runs "${action.name}", which the editor offers on a ${action.on}`);
    else if (answers.some((x) => x.question === question)) problems.push(`it answers ${question} twice`);
    else if ((INVOICE_QUESTIONS as readonly string[]).includes(question) && !action.uses.includes('orders')) problems.push(`answering ${question} runs "${action.name}", which reads the order: it declares that it uses "orders"`);
    else if (isAccountQuestion(question) && !action.uses.includes('members')) problems.push(`answering ${question} runs "${action.name}", which reads a visitor: it declares that it uses "members"`);
    else if (isAccountQuestion(question) && question !== 'account.data' && !text(q.title, 60))
      problems.push(question === 'account.section' ? 'answering account.section, it names the section in "title" ("My courses")' : 'answering access.check, it names the choice of "Who sees it" in "title" ("Those enrolled in this course")');
    else answers.push({ question, action: action.name, methods, ...(isAccountQuestion(question) && question !== 'account.data' ? { title: text(q.title, 60) } : {}) });
  }
  // A renewal is paid again the way the earlier order was (ADR 0112 d3): only by the extension that took that payment.
  if (answers.some((x) => x.question === 'checkout.again') && !answers.some((x) => x.question === 'checkout.payment')) problems.push('answering checkout.again, it takes a payment again the way it took the first: it answers checkout.payment too');
  if (answers.some((x) => x.question === 'checkout.refund') && !answers.some((x) => x.question === 'checkout.payment')) problems.push('answering checkout.refund, it gives back what its own way took: it answers checkout.payment too');
  const mails: ExtensionMail[] = [];
  for (const raw of list(m.mails).slice(0, 12)) {
    if (!isObject(raw)) continue;
    const name = text(raw.name, 40);
    const subject = text(raw.subject, 200).replace(/[\r\n]+/g, ' ');
    const body = typeof raw.text === 'string' ? raw.text.slice(0, EXTENSION_WORDS_MAX) : '';
    if (!NAME.test(name)) problems.push(`a message's name is lower case letters, digits and - ("${name}")`);
    else if (SITE_MAILS_LENT.includes(name) || mails.some((x) => x.name === name)) problems.push(`the message "${name}" is declared twice, or is one of the site's`);
    else if (!subject || !body.trim()) problems.push(`the message "${name}" has a subject and a text`);
    else mails.push({ name, subject, text: body });
  }
  if (mails.length && !uses.includes('mail')) problems.push('it declares messages to visitors, and does not declare "mail" in "uses"');
  // The extension that sends text messages is not one that asks for them (ADR 0153 d2): it would ask itself.
  if (answers.some((x) => x.question === 'sms.send') && uses.includes('sms')) problems.push('answering sms.send, it sends text messages itself: it does not declare "sms" in "uses"');
  return { answers, uses, mails };
}

/** Reads a package, with every reason it cannot be installed. */
export function parseExtension(given: unknown): { pkg: ExtensionPackage | null; problems: string[] } {
  const problems: string[] = [];
  // A package made before the rename is read as it would be written now (ADR 0066).
  const raw = fromOldName(given);
  if (!isObject(raw) || typeof raw.format !== 'string' || !FORMATS.includes(raw.format)) return { pkg: null, problems: [`this is not an extension (${EXTENSION_FORMAT})`] };
  const m = isObject(raw.manifest) ? raw.manifest : {};
  const format = formatOf(raw.format);
  const name = text(m.name, 40);
  if (!NAME.test(name)) problems.push(`an extension's name is lower case letters, digits and - ("${name}")`);
  const version = text(m.version, 40);
  if (!VERSION.test(version)) problems.push(`its version is like 1.0.0 ("${version}")`);
  const min = text(m.uhlakaMinVersion, 40) || '0.0.0';
  if (!VERSION.test(min)) problems.push(`uhlakaMinVersion is like 0.1.0 ("${min}")`);
  const max = text(m.uhlakaMaxVersion, 40);
  if (max && !VERSION.test(max)) problems.push(`uhlakaMaxVersion is like 0.2.0 ("${max}")`);
  // `localhost` and `127.0.0.1` were allowed until 2026-12-01; an extension reaches only public
  // addresses now (ADR 0076 d7), so an older package that names them still loads, without them.
  const egress = [...new Set(list(m.egress).map((h) => text(h, 253).toLowerCase()))].filter((h) => h !== 'localhost' && h !== '127.0.0.1').slice(0, 10);
  for (const host of egress) if (!HOST.test(host)) problems.push(`"${host}" is not a host name it may call`);

  const collections: ExtensionCollection[] = [];
  for (const c of list(m.collections).slice(0, 12)) {
    const one = collection(c, problems, format);
    if (!one) continue;
    if (collections.some((x) => x.name === one.name)) problems.push(`the collection "${one.name}" is declared twice`);
    else collections.push(one);
  }
  const names = collections.map((c) => c.name);
  const actions: ExtensionAction[] = [];
  for (const a of list(m.actions).slice(0, 24)) {
    const one = action(a, names, problems, format);
    if (!one) continue;
    if (actions.some((x) => x.name === one.name)) problems.push(`the action "${one.name}" is declared twice`);
    else actions.push(one);
  }
  // Screens are checked against uhlaka.view/1 and against what this manifest declares.
  const { views: checked, problems: viewProblems } = checkViews(m.views, { collections: collections.map((c) => ({ name: c.name, fields: c.fields })), actions, placed: format >= 5 });
  problems.push(...viewProblems);
  // Before the fifth format a screen named no place: it is put in Settings, a report in Statistics (ADR 0089 d9).
  if (format < 5) for (const v of checked) if (v.place !== undefined) problems.push(`the screen "${v.id}": a place needs ${EXTENSION_FORMAT}`);
  const views: ViewDocument[] = format >= 5 ? checked : checked.map((v) => ({ ...v, place: (v.type === 'report' ? 'stats' : 'settings') satisfies ViewPlace }));
  if (format < 3) for (const v of allViews(views)) if (VIEWS_3.includes(v.type)) problems.push(`a screen of the kind "${v.type}" needs ${EXTENSION_FORMAT_3}`);
  const messages: Record<string, Record<string, string>> = {};
  if (isObject(m.messages)) {
    for (const [language, words] of Object.entries(m.messages).slice(0, 40)) {
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language) || !isObject(words)) continue;
      messages[language] = Object.fromEntries(
        Object.entries(words)
          .slice(0, 400)
          // As long as a message to a visitor may be: a longer one is found by all its English words.
          .map(([k, v]) => [str(k, EXTENSION_WORDS_MAX), text(v, EXTENSION_WORDS_MAX)]),
      );
    }
  }
  // The first format has none of these: what such a package says of them is not read.
  const server = format >= 2 ? serverParts(m, actions, problems, format) : { routes: [], jobs: [], later: [], events: [] };
  const third = format >= 3 ? { ...thirdParts(m, actions, problems, format), blocks: publicBlocks(m, server.routes, problems, format, actions) } : { answers: [], uses: [], blocks: [], mails: [] };
  const types = format >= 5 ? extensionTypes(m, problems, actions) : [];
  // A type's page names parts of the entry it has, and blocks the extension brings.
  for (const type of types)
    for (const item of type.page) {
      const ok = item.startsWith('block:')
        ? third.blocks.some((b) => `block:${b.name}` === item)
        : item.startsWith('trait:')
          ? type.parts.some((p) => `trait:${p.id}` === item)
          : (ENTRY_PARTS as readonly string[]).includes(item);
      if (!ok) problems.push(`types.${type.trait}.page: each is a part of the entry (${ENTRY_PARTS.join(', ')}), one of its parts (trait:<id>) or one of its blocks (block:<name>) ("${item}")`);
    }
  const ready = readyParts(m, problems);
  const owned = ownerHostPart(m, collections, problems);
  const code = typeof raw.code === 'string' ? raw.code : '';
  if (actions.length > 0 && !code.trim()) problems.push('it has actions and no code');
  if (code.length > EXTENSION_MAX_BYTES) problems.push('its code is larger than 5 MB');
  if (problems.length) return { pkg: null, problems };
  return {
    pkg: {
      manifest: {
        name,
        displayName: text(m.displayName, 60) || name,
        description: text(m.description, 400),
        version,
        publisher: text(m.publisher, 80),
        uhlakaMinVersion: min,
        uhlakaMaxVersion: max,
        egress,
        collections,
        actions,
        views,
        messages,
        ...server,
        ...third,
        types,
        ...ready,
        ...owned,
      },
      code,
    },
    problems,
  };
}

/** The address the owner names (ADR 0170 r1), checked: a field of kind `url` of one of its collections. */
function ownerHostPart(m: Record<string, unknown>, collections: ExtensionCollection[], problems: string[]): { ownerHost?: { collection: string; field: string } } {
  if (m.ownerHost === undefined) return {};
  const given = isObject(m.ownerHost) ? m.ownerHost : {};
  const collection = text(given.collection, 40);
  const field = text(given.field, 40);
  const of = collections.find((c) => c.name === collection);
  if (!of || of.fields.find((f) => f.key === field)?.kind !== 'url') {
    problems.push(`ownerHost names one of its collections and a field of kind "url" in it ("${collection}", "${field}")`);
    return {};
  }
  return { ownerHost: { collection, field } };
}

/**
 * The host the owner named (ADR 0170 r2), from the value of that field: an
 * address over https, with no user or password, whose host is a name (not
 * `localhost`, not an IP address). '' when there is none, or it is not such.
 */
export function ownerHostOf(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const host = url.hostname.toLowerCase();
  return HOST.test(host) && !host.startsWith('*.') && host !== 'localhost' && !host.endsWith('.localhost') ? host : '';
}

/** Why the owner's address cannot be used, or '' when it can (ADR 0170 r2): said where the owner types it. */
export function ownerHostProblem(value: unknown): string {
  return typeof value === 'string' && value && !ownerHostOf(value) ? 'the address is https://, then a name such as invoices.example.com (no IP address, user or password)' : '';
}

/**
 * A row the owner saves in the admin, for the collection that holds the
 * address it chooses (ADR 0170): the address must be one the extension may
 * call, and a new host clears the row's secrets unless they are given again
 * with it (r5), so an old key never goes to a new address. `given` is what
 * the owner sent; other collections pass as they are.
 */
export function ownerRowChecked(manifest: ExtensionManifest, collection: string, row: Record<string, unknown>, before: Record<string, unknown> | null, given: Record<string, unknown>): { row: Record<string, unknown>; problems: string[] } {
  const owned = manifest.ownerHost;
  const of = manifest.collections.find((c) => c.name === collection);
  if (!owned || owned.collection !== collection || !of) return { row, problems: [] };
  const problems: string[] = [];
  const problem = ownerHostProblem(row[owned.field]);
  if (problem) problems.push(`${of.fields.find((f) => f.key === owned.field)?.label ?? owned.field}: ${problem}`);
  const next = { ...row };
  if (before && ownerHostOf(row[owned.field]) !== ownerHostOf(before[owned.field]))
    for (const f of of.fields) if (f.kind === 'secret' && !(typeof given[f.key] === 'string' && given[f.key] !== '')) next[f.key] = '';
  return { row: next, problems };
}

/** May this host be called by an extension that declared these? `*.example.com` covers its subdomains, not itself. */
export function egressAllows(declared: readonly string[], host: string): boolean {
  const h = host.toLowerCase();
  return declared.some((d) => (d.startsWith('*.') ? h.endsWith(d.slice(1)) && h.length > d.length - 1 : h === d));
}

/** What the owner is asked to accept, in plain words, before an extension is installed. */
export function extensionAsks(manifest: ExtensionManifest): {
  collections: string[];
  secrets: string[];
  egress: string[];
  /** It calls an address the owner chooses (ADR 0170 r6): the label of the field where it is typed. */
  ownerHost: string;
  points: { action: string; on: ExtensionPoint }[];
  routes: string[];
  jobs: { action: string; everyMinutes: number }[];
  events: string[];
  /** The actions that see the site's pictures (ADR 0059 d3). */
  pictures: string[];
  /** The questions it answers, and the program's data it reads (ADR 0062). */
  answers: string[];
  uses: string[];
  /** The blocks it adds to the public site (ADR 0062 d6). */
  blocks: string[];
  /** The messages it sends visitors (ADR 0064 d7), by their subject. */
  mails: string[];
  /** Whether it works with visitor accounts (ADR 0064 d7): their events, the members or e-mail to them. */
  accounts: boolean;
  /** Whether it works with the shop (ADR 0065 d9): the orders' events, or the orders. */
  shop: boolean;
  /** The actions it may queue to run once, later (ADR 0076 d4.3). */
  later: string[];
  /** The actions that keep files (ADR 0076 d4.4). */
  files: string[];
  /** The ways to pay it offers at checkout, and whether it offers ways to deliver (ADR 0076 d4.1). */
  payments: string[];
  delivery: boolean;
  /** Whether it makes the shop's invoices (ADR 0081 d3). */
  invoices: boolean;
  /** Whether it sends text messages (ADR 0153 d2). */
  texts: boolean;
  /** Whether it takes a list of people from another service, and asks each once (ADR 0159). */
  people: boolean;
  /** The content types it brings, by the names it proposes (ADR 0089 d1). */
  types: string[];
} {
  const label = (name: string): string => manifest.actions.find((a) => a.name === name)?.label ?? name;
  return {
    collections: manifest.collections.map((c) => c.label),
    secrets: manifest.collections.flatMap((c) => c.fields.filter((f) => f.kind === 'secret').map((f) => `${c.label}: ${f.label}`)),
    egress: manifest.egress,
    ownerHost: manifest.ownerHost ? (manifest.collections.find((c) => c.name === manifest.ownerHost?.collection)?.fields.find((f) => f.key === manifest.ownerHost?.field)?.label ?? '') : '',
    points: manifest.actions.flatMap((a) => (a.on ? [{ action: a.label, on: a.on }] : [])),
    routes: manifest.routes.map((r) => `/_/x/${manifest.name}/${r.path}`),
    jobs: manifest.jobs.map((j) => ({ action: label(j.action), everyMinutes: j.everyMinutes })),
    events: [...new Set(manifest.events.map((e) => e.on))],
    pictures: manifest.actions.filter((a) => a.pictures).map((a) => a.label),
    answers: manifest.answers.map((a) => a.question),
    uses: manifest.uses,
    blocks: manifest.blocks.map((b) => b.label),
    mails: manifest.mails.map((m) => m.subject),
    accounts: manifest.uses.includes('members') || manifest.uses.includes('mail') || manifest.events.some((e) => ACCOUNT_EVENTS.includes(e.on)),
    shop:
      manifest.uses.includes('orders') ||
      manifest.events.some((e) => ORDER_EVENTS.includes(e.on) || INVOICE_EVENTS.includes(e.on)) ||
      manifest.answers.some((a) => ([...CHECKOUT_QUESTIONS, ...INVOICE_QUESTIONS] as readonly string[]).includes(a.question)) ||
      manifest.actions.some((a) => a.on === 'order'),
    later: manifest.later.map(label),
    files: manifest.actions.filter((a) => a.files).map((a) => a.label),
    payments: manifest.answers.flatMap((a) => a.methods.map((m) => m.label)),
    delivery: manifest.answers.some((a) => a.question === 'checkout.delivery'),
    invoices: manifest.answers.some((a) => a.question === 'invoice.make'),
    texts: manifest.answers.some((a) => a.question === 'sms.send'),
    people: manifest.actions.some((a) => a.ask.some((q) => q.kind === 'people')),
    types: (manifest.types ?? []).map((t) => t.name),
  };
}

/** An extension's word in a language, or the word itself. */
export const extensionWord = (manifest: ExtensionManifest, language: string, word: string): string => manifest.messages[language]?.[word] || manifest.messages[language.split('-')[0] as string]?.[word] || word;

/** A row of a collection, cleaned by its fields: what is not a field is dropped, each value fits its kind. */
export function cleanRow(of: ExtensionCollection, raw: unknown, before: Record<string, unknown> | null = null): { row: Record<string, unknown>; problems: string[] } {
  const input = isObject(raw) ? raw : {};
  const row: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const f of of.fields) {
    const given = f.key in input ? input[f.key] : before ? before[f.key] : f.initial;
    let value: unknown;
    switch (f.kind) {
      case 'boolean':
        value = given === true;
        break;
      case 'number':
        value = typeof given === 'number' && Number.isFinite(given) ? given : typeof given === 'string' && given.trim() !== '' && Number.isFinite(Number(given)) ? Number(given) : null;
        break;
      case 'choice':
        value = f.options.includes(String(given)) ? String(given) : null;
        break;
      case 'secret':
        // A secret is never shown again; an empty one keeps what was there.
        value = typeof given === 'string' && given !== '' ? str(given, 4000) : (before?.[f.key] ?? '');
        break;
      case 'date':
      case 'datetime': {
        // A day, or a day and a time as the browser's field gives it; nothing else.
        const at = text(given, 30);
        const fits = f.kind === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(at) : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at);
        value = at === '' ? null : fits && !Number.isNaN(Date.parse(f.kind === 'date' ? at : `${at}:00Z`)) ? at : null;
        if (at !== '' && value === null) problems.push(f.kind === 'date' ? `${f.label}: a day is like 2026-11-22` : `${f.label}: a day and time is like 2026-11-22T14:30`);
        break;
      }
      case 'url': {
        const url = text(given, 2000);
        value = url === '' || /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
        if (value === null) problems.push(`${f.label}: an address starts with https://`);
        break;
      }
      default:
        value = text(given, f.kind === 'longtext' ? 100_000 : 2000);
    }
    if (f.required && (value === null || value === '')) problems.push(`${f.label} is needed`);
    row[f.key] = value ?? (f.kind === 'url' ? '' : null);
  }
  return { row, problems };
}

/** A row as the admin sees it: a secret only says whether it is set. */
export const shownRow = (of: ExtensionCollection, row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, of.fields.find((f) => f.key === k)?.kind === 'secret' ? (v ? '••••••' : '') : v]));

/** How long each kind of a block's answer may be (ADR 0062 d6), as the form builder's (ADR 0049). */
const BLOCK_ANSWER_MAX: Record<BlockFieldKind, number> = { text: 200, textarea: 5000, email: 254, phone: 40, number: 30, date: 10, time: 5, select: 120, consent: 3, texts: 3 };

/**
 * What a visitor sent with an extension's block (ADR 0062 d6), checked field
 * by field as the block declares them: what the extension's action is given.
 * A consent is true or the block was not sent; a number is a number; a field
 * left empty is null.
 */
export function cleanBlockPost(block: PublicBlock, sent: URLSearchParams): { fields: Record<string, string | number | boolean | null>; problems: string[] } {
  const fields: Record<string, string | number | boolean | null> = {};
  const problems: string[] = [];
  for (const f of block.fields) {
    const given = (sent.get(f.key) ?? '').trim();
    if (given.length > BLOCK_ANSWER_MAX[f.kind]) problems.push(`${f.key}: too long`);
    let value: string | number | boolean | null = given === '' ? null : given;
    if (value !== null)
      switch (f.kind) {
        case 'email':
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(given)) problems.push(`${f.key}: not an e-mail address`);
          break;
        case 'number':
          value = Number(given);
          if (!Number.isFinite(value)) problems.push(`${f.key}: not a number`);
          break;
        case 'date':
          if (!/^\d{4}-\d{2}-\d{2}$/.test(given) || Number.isNaN(Date.parse(given))) problems.push(`${f.key}: not a date`);
          break;
        case 'time':
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(given)) problems.push(`${f.key}: not a time of day`);
          break;
        case 'select':
          // Options drawn from the entry (ADR 0148 d4): any one line, which the extension checks against its entry.
          if (f.from) value = given.replace(/\s+/g, ' ');
          else if (!f.options.includes(given)) problems.push(`${f.key}: not one of its options`);
          break;
        case 'consent':
        case 'texts':
          value = given === 'yes';
          break;
        case 'text':
        case 'phone':
          value = given.replace(/\s*\n\s*/g, ' ');
          break;
      }
    if ((f.kind === 'consent' || f.kind === 'texts') && value !== true) value = false;
    // A field drawn on some pages only (ADR 0148 d4) is never needed by the server: the page asks for it where it is drawn.
    if (f.required && !f.when && !f.from && (value === null || value === false)) problems.push(`${f.key}: needed`);
    fields[f.key] = value;
  }
  return { fields, problems };
}

/** The fields of a collection no two rows share (ADR 0076 d4.5). */
export const uniqueFields = (of: ExtensionCollection): string[] => of.fields.filter((f) => f.unique).map((f) => f.key);

/** What one field is compared with in a search (ADR 0076 d4.5): equal to a value, or one of these. */
export type FindTest = string | number | boolean | null | { ne?: unknown; gt?: unknown; gte?: unknown; lt?: unknown; lte?: unknown; in?: unknown[]; has?: string };

/** A search of a collection, cleaned: the program writes every query, so only these. */
export interface FindQuery {
  where: Record<string, FindTest>;
  /** A field, or `-field` for the largest first; `id` is the order rows were made in. */
  order: string;
  limit: number;
  offset: number;
}

/** At most this many rows come back from one search. */
export const FIND_MAX = 500;
const FIND_OPS = ['ne', 'gt', 'gte', 'lt', 'lte', 'in', 'has'];

/**
 * Reads what an extension asked to search for (ADR 0076 d4.5), against the
 * collection's fields: a field it does not have, or a test that is not one of
 * those above, is refused, not ignored.
 */
export function cleanFind(of: ExtensionCollection, raw: unknown): { query: FindQuery; problems: string[] } {
  const given = isObject(raw) ? raw : {};
  const problems: string[] = [];
  const keys = ['id', ...of.fields.map((f) => f.key)];
  const where: Record<string, FindTest> = {};
  if (given.where !== undefined && !isObject(given.where)) problems.push('"where" is an object of fields');
  for (const [key, test] of Object.entries(isObject(given.where) ? given.where : {}).slice(0, 12)) {
    if (!keys.includes(key)) {
      problems.push(`${of.name} has no field "${key.slice(0, 40)}"`);
      continue;
    }
    if (isObject(test)) {
      const bad = Object.keys(test).find((op) => !FIND_OPS.includes(op));
      if (bad) problems.push(`${key}: a test is one of ${FIND_OPS.join(', ')} ("${bad.slice(0, 20)}")`);
      else if (test.in !== undefined && !Array.isArray(test.in)) problems.push(`${key}: "in" is a list`);
      else if (test.has !== undefined && typeof test.has !== 'string') problems.push(`${key}: "has" is a text`);
      else where[key] = { ...(test as object), ...(Array.isArray(test.in) ? { in: test.in.slice(0, 200) } : {}) };
    } else if (test === null || ['string', 'number', 'boolean'].includes(typeof test)) where[key] = test as FindTest;
    else problems.push(`${key}: a value, or a test`);
  }
  const order = typeof given.order === 'string' ? given.order : 'id';
  if (!keys.includes(order.replace(/^-/, ''))) problems.push(`${of.name} has no field "${order.slice(0, 40)}" to order by`);
  const limit = given.limit === undefined ? 100 : Number(given.limit);
  const offset = given.offset === undefined ? 0 : Number(given.offset);
  if (!Number.isInteger(limit) || limit < 0 || limit > FIND_MAX) problems.push(`"limit" is 0 to ${FIND_MAX}`);
  if (!Number.isInteger(offset) || offset < 0) problems.push('"offset" is 0 or more');
  return { query: { where, order, limit: Number.isInteger(limit) ? Math.min(Math.max(limit, 0), FIND_MAX) : 100, offset: Number.isInteger(offset) ? Math.max(offset, 0) : 0 }, problems };
}

/** Whether one value passes a test. Numbers compare as numbers, the rest as text. */
function passes(value: unknown, test: FindTest): boolean {
  if (!isObject(test)) return value === test || (value === undefined && test === null);
  const compare = (other: unknown): number => {
    if (typeof value === 'number' && typeof other === 'number') return value - other;
    return String(value ?? '').localeCompare(String(other ?? ''));
  };
  const has = (v: unknown): boolean => v !== null && v !== undefined && v !== '';
  if ('ne' in test && (value === test.ne || (value === undefined && test.ne === null))) return false;
  if ('gt' in test && !(has(value) && compare(test.gt) > 0)) return false;
  if ('gte' in test && !(has(value) && compare(test.gte) >= 0)) return false;
  if ('lt' in test && !(has(value) && compare(test.lt) < 0)) return false;
  if ('lte' in test && !(has(value) && compare(test.lte) <= 0)) return false;
  if (Array.isArray(test.in) && !test.in.includes(value)) return false;
  if (typeof test.has === 'string' && !String(value ?? '').toLowerCase().includes(test.has.toLowerCase())) return false;
  return true;
}

/**
 * What every row a search finds holds in its kept text, for the database to
 * narrow by before anything is read: each value a field must equal, as its
 * kept text writes it (`"field":"value"`, a row being kept as compact JSON).
 * Only a test of equality with a text, a number or a yes-or-no: `null`
 * matches a row without the field, and every other test reads the row. A
 * row that holds the piece elsewhere is still read, and `findRows` decides.
 */
export function findPieces(query: FindQuery): string[] {
  return Object.entries(query.where).flatMap(([key, test]) =>
    key !== 'id' && (typeof test === 'string' || (typeof test === 'number' && Number.isFinite(test)) || typeof test === 'boolean') ? [`${JSON.stringify(key)}:${JSON.stringify(test)}`] : [],
  );
}

/** The rows a search finds, in its order, and how many there are in all. */
export function findRows<T extends Record<string, unknown>>(rows: readonly T[], query: FindQuery): { rows: T[]; count: number } {
  const found = rows.filter((row) => Object.entries(query.where).every(([key, test]) => passes(row[key], test)));
  const key = query.order.replace(/^-/, '');
  const down = query.order.startsWith('-') ? -1 : 1;
  const sorted = [...found].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    // Empty values go last, whichever way.
    if ((x === null || x === undefined || x === '') !== (y === null || y === undefined || y === '')) return x === null || x === undefined || x === '' ? 1 : -1;
    const by = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''));
    return by * down || String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });
  return { rows: sorted.slice(query.offset, query.offset + query.limit), count: found.length };
}
