/**
 * Two things an extension's pages and messages gained with bookings
 * (ADR 0114):
 *
 * - d3: the e-mail addresses visitors typed into the extension's blocks. Only
 *   those may be written to by the extension (besides members, by id), at
 *   most {@link MAILS_PER_HOUR} messages an hour each. They are kept as rows
 *   of a collection no manifest can name ({@link ADDRESSES}), so they go with
 *   the extension when it is removed.
 * - d4: the buttons that post on a page a route answers: each a form of the
 *   site, with no script, that sends its values back to the same route.
 */
import { cleanEmail, type Store } from './store.ts';

/** The collection the addresses are kept in: `~` is never a manifest collection's name. */
export const ADDRESSES = '~addresses';
/** At most so many messages an hour to one address, from one extension. */
export const MAILS_PER_HOUR = 10;
const HOUR = 3_600_000;

const languageOf = (asked: string): string => (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(asked.toLowerCase()) ? asked.toLowerCase() : '');

/** Keeps an address a visitor typed into one of the extension's blocks, with the page's language. */
export async function rememberAddress(store: Store, extension: string, typed: string, language: string): Promise<void> {
  const address = cleanEmail(typed.slice(0, 300));
  if (!address) return;
  const kept = await store.extensionRowBy(extension, ADDRESSES, 'address', address);
  const said = languageOf(language) || (await store.site()).language;
  if (kept) await store.saveExtensionRow(extension, ADDRESSES, { ...kept, language: said }, kept.id, new Date(), ['address']);
  else await store.saveExtensionRow(extension, ADDRESSES, { address, language: said, sent: [] }, null, new Date(), ['address']);
}

/**
 * Whether the extension may write to this address now: one a visitor gave
 * it, under the hour's limit. Counts the message; throws when it may not.
 */
export async function addressMayBeWritten(store: Store, extension: string, to: string, now: number): Promise<{ address: string; language: string }> {
  const address = cleanEmail(to.slice(0, 300));
  const kept = address ? await store.extensionRowBy(extension, ADDRESSES, 'address', address) : null;
  if (!kept) throw new Error('an address is written to only when a visitor gave it in one of its blocks');
  const sent = (Array.isArray(kept.sent) ? kept.sent : []).filter((t): t is number => typeof t === 'number' && t > now - HOUR);
  if (sent.length >= MAILS_PER_HOUR) throw new Error(`an address is sent at most ${MAILS_PER_HOUR} messages an hour by an extension`);
  await store.saveExtensionRow(extension, ADDRESSES, { ...kept, sent: [...sent, now] }, kept.id, new Date(), ['address']);
  return { address, language: typeof kept.language === 'string' && kept.language ? kept.language : (await store.site()).language };
}

/** A button that posts on a page a route answers (ADR 0114 d4). */
export interface PagePost {
  label: string;
  values: Record<string, string>;
}

/** At most 24 buttons, each with at most 12 values; anything else is left out. */
export function cleanPosts(raw: unknown): PagePost[] {
  if (!Array.isArray(raw)) return [];
  const out: PagePost[] = [];
  for (const one of raw.slice(0, 24)) {
    if (!one || typeof one !== 'object') continue;
    const label = typeof (one as { label?: unknown }).label === 'string' ? ((one as { label: string }).label.replace(/\s+/g, ' ').trim().slice(0, 80)) : '';
    if (!label) continue;
    const given = (one as { values?: unknown }).values;
    const values: Record<string, string> = {};
    if (given && typeof given === 'object' && !Array.isArray(given)) {
      for (const [key, value] of Object.entries(given).slice(0, 12)) {
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(key) || (typeof value !== 'string' && typeof value !== 'number')) continue;
        values[key] = String(value).slice(0, 500);
      }
    }
    out.push({ label, values });
  }
  return out;
}

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The buttons, as a section of the page: one small form each, posted to `action`. */
export function postsHtml(action: string, posts: PagePost[]): string {
  const forms = posts
    .map(
      (p) =>
        `<form method="post" action="${escape(action)}" accept-charset="utf-8" class="route-post">` +
        Object.entries(p.values)
          .map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`)
          .join('') +
        `<button class="button" type="submit">${escape(p.label)}</button></form>`,
    )
    .join('');
  return `<section class="b b-buttons" data-route-posts><div class="b-in"><div class="route-posts">${forms}</div></div></section>`;
}
