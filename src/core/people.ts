/**
 * A list of people another service gave (ADR 0159 d1), read from its CSV in
 * the admin: who may be asked whether they still want to be written to, and
 * how many of the file's lines are left out, and why.
 */
import { columnName, parseCsv } from './csv.ts';

/** Someone on a list brought from elsewhere. */
export interface PersonBrought {
  email: string;
  name: string;
  /** When they joined there, as the file says it; '' when it does not. */
  since: string;
  /** Their language, when the file says one. */
  language: string;
}

export interface PeopleRead {
  people: PersonBrought[];
  /** Unsubscribed, bounced, or never confirmed there. */
  left: number;
  /** Lines without an address that can be written to. */
  unread: number;
  twice: number;
}

/** So many people are sent to the server at once. */
export const PEOPLE_AT_ONCE = 500;
/** The most people one file brings. */
export const PEOPLE_MAX = 50_000;

const EMAIL = ['email', 'e mail', 'email address', 'e mail address', 'subscriber', 'subscriber email', 'contact email', 'mail'];
const NAME = ['name', 'full name', 'subscriber name'];
const FIRST = ['first name', 'firstname'];
const LAST = ['last name', 'lastname', 'surname'];
const SINCE = ['confirm time', 'optin time', 'opt in time', 'created at', 'subscribed at', 'subscribed', 'signup date', 'signed up', 'date added', 'added time', 'joined', 'confirmed'];
const LANGUAGE = ['language', 'locale', 'lang'];
/** Columns that say the person's state in words, and those that say yes or no to being written to. */
const STATE = ['status', 'state', 'subscription status', 'email status', 'subscriber status', 'email marketing status'];
const WANTS = ['subscribed to emails', 'subscribed to newsletter', 'accepts email marketing', 'accepts marketing', 'opt in'];
/** Columns filled only for someone who left, or whose address does not work. */
const GONE = ['unsub time', 'unsub reason', 'clean time', 'unsubscribed at', 'unsubscribed', 'unsubscribe date', 'cancelled at', 'canceled at', 'bounced', 'bounced at', 'email disabled', 'blocklisted', 'blacklisted', 'email blacklisted', 'email blocklisted', 'complained'];

const LEFT = /unsub|clean|bounc|complain|spam|junk|inactive|\bleft\b|non.?sub|not.?sub|unconfirm|pending|wait|delet|remov|block|black|suppress|cancel|opted?.?out|invalid/i;
const NO = /^(false|no|0|n)$/i;

export const isAddress = (text: string): boolean => /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[^\s@<>"(),;:\\[\]]{2,}$/.test(text) && text.length <= 254;

/** One person cleaned, as the server takes them; null without an address. */
export function cleanPerson(raw: { email?: unknown; name?: unknown; since?: unknown; language?: unknown }): PersonBrought | null {
  const say = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const email = say(raw.email, 300).toLowerCase();
  if (!isAddress(email)) return null;
  const language = say(raw.language, 20).toLowerCase().replace('_', '-');
  return { email, name: say(raw.name, 80), since: say(raw.since, 40), language: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(language) ? language : '' };
}

/** Reads the file; throws when it has no column of addresses, or too many people. */
export function readPeople(source: string, file = ''): PeopleRead {
  const rows = parseCsv(source);
  let names = (rows[0]?.cells ?? []).map(columnName);
  const find = (known: readonly string[]): number[] => known.map((k) => names.indexOf(k)).filter((i) => i >= 0);
  let [email = -1] = find(EMAIL);
  if (email < 0) {
    // A bare list, with no line that names its columns.
    email = (rows[0]?.cells ?? []).findIndex((c) => isAddress(c.trim().toLowerCase()));
    if (email < 0) throw new Error('no e-mail');
    names = [];
  } else rows.shift();
  if (rows.length > PEOPLE_MAX) throw new Error('too many');
  const [name, first, last, language] = [find(NAME)[0], find(FIRST)[0], find(LAST)[0], find(LANGUAGE)[0]];
  const since = find(SINCE);
  const state = find(STATE);
  const wants = find(WANTS);
  const gone = find(GONE);
  // Mailchimp gives a file for each state, and only its name says which.
  const allLeft = /(^|[^a-z])(unsubscribed|cleaned|bounced|non-?_?subscribed|suppressed)/i.test(file);
  const out: PeopleRead = { people: [], left: 0, unread: 0, twice: 0 };
  const seen = new Set<string>();
  const lefts = new Set<string>();
  for (const { cells } of rows) {
    const cell = (i: number | undefined): string => (i === undefined ? '' : (cells[i] ?? ''));
    const when = since.map(cell).find((v) => /\d{4}/.test(v)) ?? '';
    const person = cleanPerson({ email: cell(email), name: cell(name) || [cell(first), cell(last)].filter(Boolean).join(' '), since: when, language: cell(language) });
    if (!person) {
      out.unread++;
      continue;
    }
    const left = allLeft || state.some((i) => LEFT.test(cell(i))) || wants.some((i) => NO.test(cell(i))) || gone.some((i) => cell(i) !== '' && !NO.test(cell(i)));
    if (left) {
      out.left++;
      lefts.add(person.email);
    } else if (seen.has(person.email)) out.twice++;
    else {
      seen.add(person.email);
      out.people.push(person);
    }
  }
  // Someone who left on one line is not brought by another.
  const kept = out.people.filter((p) => !lefts.has(p.email));
  return { ...out, people: kept };
}
