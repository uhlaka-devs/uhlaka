/**
 * Who sees a block, and when (ADR 0107 d6). A block, and so a whole section
 * placed on a page, may be shown only to visitors signed in, to those not
 * signed in, or to members of chosen levels (the levels of ADR 0064); only in
 * one language; and only between two dates, in the site's time zone.
 *
 * The language is decided when the page is drawn, as each language has its
 * own page. Who the visitor is and what time it is are decided by the server
 * for each visitor: the built page keeps the block between two marks, and the
 * runtime leaves out what this visitor should not see, so it is not in the
 * HTML at all. A static export decides the dates when it is made, and leaves
 * out what is for visitors signed in or members, as a static host knows
 * nobody.
 */
import { LEVELS_MAX } from './audience.ts';
import { isObject, slugify } from './util.ts';

/** Everyone (absent), visitors signed in, visitors not signed in, members of chosen levels. */
export const WHO_PEOPLE = ['signed', 'guests', 'members'] as const;
export type WhoPeople = (typeof WHO_PEOPLE)[number];

export interface Who {
  people?: WhoPeople;
  /** With `people: 'members'`: the levels' ids, any of which lets a visitor in. */
  levels?: string[];
  /** Only in this language (the main one or another of the site's); absent: in every language. */
  language?: string;
  /** Shown from this instant (UTC, ISO 8601); absent: from always. */
  from?: string;
  /** Shown until this instant (UTC, ISO 8601), not after; absent: for ever. */
  until?: string;
  /** The time zone the dates were chosen in, as the browser names it (`Europe/Bucharest`): they are said in it. */
  zone?: string;
}

const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

function instant(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 40) return undefined;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/** A block's "who sees it", cleaned; null for everyone, always. Members of no level are nobody, so that is not kept. */
export function normalizeWho(raw: unknown): Who | null {
  if (!isObject(raw)) return null;
  const out: Who = {};
  if (raw.people === 'signed' || raw.people === 'guests') out.people = raw.people;
  if (raw.people === 'members') {
    const levels = [...new Set((Array.isArray(raw.levels) ? raw.levels : []).map((l) => slugify(l).slice(0, 40)).filter(Boolean))].slice(0, LEVELS_MAX);
    if (levels.length) {
      out.people = 'members';
      out.levels = levels;
    }
  }
  if (typeof raw.language === 'string' && LANGUAGE.test(raw.language)) out.language = raw.language;
  const from = instant(raw.from);
  const until = instant(raw.until);
  if (from) out.from = from;
  if (until && (!from || until > from)) out.until = until;
  if ((out.from || out.until) && typeof raw.zone === 'string' && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(raw.zone) && raw.zone.length <= 60) out.zone = raw.zone;
  return Object.keys(out).length ? out : null;
}

/** Whether a block is shown in a language. */
export const shownIn = (who: Who | null | undefined, language: string): boolean => !who?.language || who.language === language;

/** Whether a "who sees it" asks anything of the server: who the visitor is, or the time. */
export const asksServer = (who: Who | null | undefined): boolean => !!who && (!!who.people || !!who.from || !!who.until);

/** The mark around a block in a built page: its id, then who (`-`, `signed`, `guests`, `members:a,b`), from and until (`-` for none). */
export function whoMarks(id: string, who: Who): { open: string; close: string } {
  const people = who.people === 'members' ? `members:${(who.levels ?? []).join(',')}` : (who.people ?? '-');
  return { open: `<!--uhlaka:who ${id} ${people} ${who.from ?? '-'} ${who.until ?? '-'}-->`, close: `<!--/uhlaka:who ${id}-->` };
}

/**
 * The mark around what only one visitor sees (ADR 0120 d3): the asker's
 * "Mark as the answer", by their public profile's id, never their account.
 */
export function visitorMarks(id: string, profile: string): { open: string; close: string } {
  return { open: `<!--uhlaka:who ${id} visitor:${profile} - --->`, close: `<!--/uhlaka:who ${id}-->` };
}

/** Whether a built page holds a block shown on a condition. */
export const hasWho = (html: string): boolean => html.includes('<!--uhlaka:who ');
/** Whether one of them depends on who the visitor is, not only on the time. */
export const whoAsksVisitor = (html: string): boolean => /<!--uhlaka:who \S+ (?!-)/.test(html);

const MARK = /<!--uhlaka:who ([A-Za-z0-9_-]{1,64}) (\S+) (\S+) (\S+)-->([\s\S]*?)<!--\/uhlaka:who \1-->/g;

/**
 * The page as one visitor sees it: each block between marks kept (without
 * its marks) or left out. `levels` is null for a visitor not signed in.
 */
export function showWho(html: string, visitor: { levels: string[] | null; now: Date; profile?: string }): string {
  const now = visitor.now.toISOString();
  let out = html;
  // The outer mark is decided first; one inside it goes with it, or is decided on the next pass.
  for (let pass = 0; pass < 8 && hasWho(out); pass++) {
    out = out.replace(MARK, (_all, _id: string, people: string, from: string, until: string, inner: string) => {
      const signed = visitor.levels !== null;
      const person =
        people === '-' ? true
        : people === 'signed' ? signed
        : people === 'guests' ? !signed
        : people.startsWith('members:') ? signed && people.slice(8).split(',').some((l) => visitor.levels?.includes(l))
        : people.startsWith('visitor:') ? signed && !!visitor.profile && people.slice(8) === visitor.profile
        : false;
      const timely = (from === '-' || now >= from) && (until === '-' || now < until);
      return person && timely ? inner : '';
    });
  }
  return out;
}

/** The next instant a page with such marks changes by itself: the nearest from or until still to come; null when none. */
export function nextWhoChange(html: string, now: Date): Date | null {
  const at = now.toISOString();
  let next: string | null = null;
  for (const found of html.matchAll(/<!--uhlaka:who \S+ \S+ (\S+) (\S+)-->/g)) {
    for (const one of [found[1], found[2]]) if (one && one !== '-' && one > at && (next === null || one < next)) next = one;
  }
  return next ? new Date(next) : null;
}

/** What a "who sees it" says in words, for the editor's mark ("Members: Premium · until 12 Dec"). */
export function whoInWords(
  who: Who,
  words: { signed: string; guests: string; members: string; language: string; from: string; until: string },
  names: { level: (id: string) => string; language: (code: string) => string; date: (iso: string) => string },
): string {
  const parts: string[] = [];
  if (who.people === 'signed') parts.push(words.signed);
  if (who.people === 'guests') parts.push(words.guests);
  if (who.people === 'members') parts.push(`${words.members}: ${(who.levels ?? []).map(names.level).join(', ')}`);
  if (who.language) parts.push(`${words.language}: ${names.language(who.language)}`);
  if (who.from) parts.push(`${words.from} ${names.date(who.from)}`);
  if (who.until) parts.push(`${words.until} ${names.date(who.until)}`);
  const said = parts.join(' · ');
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** A page as the site's public data gives it (ADR 0057): nothing between marks, as it is not the same for everyone or always. */
export const dropWho = (html: string): string => {
  let out = html;
  for (let pass = 0; pass < 8 && hasWho(out); pass++) out = out.replace(MARK, '');
  return out;
};

/** Blocks as the site's public data gives them: none that has a "who sees it". */
export function blocksForEveryone<B extends { who?: Who; children?: B[] }>(blocks: B[]): B[] {
  return blocks.filter((b) => !b.who).map((b) => (b.children ? { ...b, children: blocksForEveryone(b.children) } : b));
}
