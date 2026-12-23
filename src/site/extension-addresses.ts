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
 *
 * Since ADR 0159, also addresses the owner brought from another service:
 * each written to once, until its owner agrees ({@link bringAddress}).
 *
 * And, with text messages (ADR 0153 d2), the phone numbers visitors typed
 * with the box for text messages ticked ({@link NUMBERS}), kept the same way.
 */
import { createHash, randomBytes } from 'node:crypto';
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
  if (kept) {
    // Typed by its owner, an address brought from a list is theirs to be written to (ADR 0159 d2).
    const { brought: _brought, key: _key, ...given } = kept;
    await store.saveExtensionRow(extension, ADDRESSES, { ...given, language: said }, kept.id, new Date(), ['address']);
  } else await store.saveExtensionRow(extension, ADDRESSES, { address, language: said, sent: [] }, null, new Date(), ['address']);
}

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');
/** What is kept of an address brought and forgotten before its owner agreed: it is never asked again (ADR 0159 d2). */
const askedOnce = (address: string): string => `sha256:${hashOf(address)}`;
/** The value the program adds to the link in the one message a brought address gets. */
export const GIVEN = 'given';

/**
 * Keeps an address the owner brought from another service (ADR 0159 d2): it
 * may be written to once, until its owner presses a button on the page that
 * message leads to. False for one asked before and forgotten: it is not
 * asked again.
 */
export async function bringAddress(store: Store, extension: string, email: string, language: string): Promise<boolean> {
  const address = cleanEmail(email.slice(0, 300));
  if (!address) return false;
  if (await store.extensionRowBy(extension, ADDRESSES, 'address', address)) return true;
  if (await store.extensionRowBy(extension, ADDRESSES, 'address', askedOnce(address))) return false;
  const site = await store.site();
  const said = languageOf(language);
  const spoken = [site.language, ...site.languages];
  const chosen = spoken.includes(said) ? said : (spoken.find((l) => l === said.split('-')[0]) ?? site.language);
  await store.saveExtensionRow(extension, ADDRESSES, { address, language: chosen, sent: [], brought: true }, null, new Date(), ['address']);
  return true;
}

/** An address no longer kept; one brought and never agreed leaves a hash, so the same list brought again does not ask twice. */
export async function forgetAddress(store: Store, extension: string, email: string): Promise<void> {
  const address = cleanEmail(email.slice(0, 300));
  const row = address ? await store.extensionRowBy(extension, ADDRESSES, 'address', address) : null;
  if (!row) return;
  await store.deleteExtensionRow(extension, ADDRESSES, row.id);
  if (row.brought && !(await store.extensionRowBy(extension, ADDRESSES, 'address', askedOnce(address)))) await store.saveExtensionRow(extension, ADDRESSES, { address: askedOnce(address), asked: true }, null, new Date(), ['address']);
}

/** A button pressed on a page of the extension: the brought address its link names is now one its owner gave. */
export async function addressAgreed(store: Store, extension: string, given: string): Promise<void> {
  const [id = '', secret = ''] = given.split('.');
  if (!/^[\w-]{1,80}$/.test(id) || !secret) return;
  const row = await store.extensionRow(extension, ADDRESSES, id);
  if (!row?.brought || typeof row.key !== 'string' || row.key !== hashOf(secret)) return;
  const { brought: _brought, key: _key, ...own } = row;
  await store.saveExtensionRow(extension, ADDRESSES, own, row.id, new Date(), ['address']);
}

/**
 * The link of the one message a brought address gets, with the secret that
 * lets a button pressed there count as its owner's word; the link as it was
 * for any other address. Called once the message is allowed.
 */
export async function linkToAgree(store: Store, extension: string, address: string, link: string): Promise<string> {
  const row = await store.extensionRowBy(extension, ADDRESSES, 'address', address);
  if (!row?.brought) return link;
  const secret = randomBytes(18).toString('base64url');
  await store.saveExtensionRow(extension, ADDRESSES, { ...row, key: hashOf(secret) }, row.id, new Date(), ['address']);
  return `${link}${link.includes('?') ? '&' : '?'}${GIVEN}=${row.id}.${secret}`;
}

/**
 * Whether the extension may write to this address now: one a visitor gave
 * it, under the hour's limit. Counts the message; throws when it may not.
 */
export async function addressMayBeWritten(store: Store, extension: string, to: string, now: number, message: { entry?: unknown; link?: unknown } = {}): Promise<{ address: string; language: string }> {
  const address = cleanEmail(to.slice(0, 300));
  const kept = address ? await store.extensionRowBy(extension, ADDRESSES, 'address', address) : null;
  if (!kept) throw new Error('an address is written to only when a visitor gave it in one of its blocks');
  if (kept.brought) {
    // Brought from a list (ADR 0159 d2): one message, ever, that leads to a page of the extension's where its owner agrees.
    if (Array.isArray(kept.sent) && kept.sent.length) throw new Error('an address brought from a list is written to once, until its owner agrees');
    if (message.entry) throw new Error('an address brought from a list is sent no entry until its owner agrees');
    if (typeof message.link !== 'string' || !message.link.startsWith(`/_/x/${extension}/`)) throw new Error("the message to an address brought from a list links to one of the extension's own pages");
  }
  const sent = (Array.isArray(kept.sent) ? kept.sent : []).filter((t): t is number => typeof t === 'number' && t > now - HOUR);
  if (sent.length >= MAILS_PER_HOUR) throw new Error(`an address is sent at most ${MAILS_PER_HOUR} messages an hour by an extension`);
  await store.saveExtensionRow(extension, ADDRESSES, { ...kept, sent: [...sent, now] }, kept.id, new Date(), ['address']);
  return { address, language: typeof kept.language === 'string' && kept.language ? kept.language : (await store.site()).language };
}

/** The collection the phone numbers are kept in (ADR 0153 d2), as the addresses are. */
export const NUMBERS = '~numbers';
/** At most so many text messages an hour to one number, from one extension: each costs the owner. */
export const TEXTS_PER_HOUR = 5;

/**
 * A phone number as text messages are sent to it: `+` and its digits. One
 * written with `00` is international; one with a single leading `0` is a
 * number of the site's country (`0722 123 456` in Romania is
 * `+40722123456`), and `country` is that country's calling code, without
 * `+`. '' for what is not a number.
 */
export function cleanNumber(typed: string, country: string): string {
  const raw = typed.slice(0, 40).replace(/[\s().\-/]/g, '');
  let digits = '';
  if (/^\+\d+$/.test(raw)) digits = raw.slice(1);
  else if (/^00\d+$/.test(raw)) digits = raw.slice(2);
  else if (/^0\d+$/.test(raw) && /^\d{1,3}$/.test(country)) digits = country + raw.slice(1);
  else return '';
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : '';
}

/** The calling codes of the countries a site may be in, for numbers written without one; Romania's when it is not known. */
const CALLING: Record<string, string> = { RO: '40', MD: '373', DE: '49', AT: '43', FR: '33', IT: '39', ES: '34', GB: '44', IE: '353', NL: '31', BE: '32', PL: '48', HU: '36', BG: '359', CZ: '420', SK: '421', GR: '30', PT: '351', US: '1', CA: '1' };
export const callingCode = (country: string | undefined): string => CALLING[(country ?? '').toUpperCase()] ?? '40';

/**
 * Keeps a number a visitor typed into one of the extension's blocks with the
 * box for text messages ticked (ADR 0153 d2). Without the box, nothing is kept.
 */
export async function rememberNumber(store: Store, extension: string, typed: string, language: string, country: string): Promise<void> {
  const number = cleanNumber(typed, country);
  if (!number) return;
  const kept = await store.extensionRowBy(extension, NUMBERS, 'number', number);
  const said = languageOf(language) || (await store.site()).language;
  if (kept) await store.saveExtensionRow(extension, NUMBERS, { ...kept, language: said }, kept.id, new Date(), ['number']);
  else await store.saveExtensionRow(extension, NUMBERS, { number, language: said, sent: [] }, null, new Date(), ['number']);
}

/**
 * Whether the extension may text this number now: one a visitor gave it with
 * the box ticked, under the hour's limit. Counts the message; throws when it
 * may not.
 */
export async function numberMayBeTexted(store: Store, extension: string, to: string, country: string, now: number): Promise<{ number: string; language: string }> {
  const number = cleanNumber(to, country);
  const kept = number ? await store.extensionRowBy(extension, NUMBERS, 'number', number) : null;
  if (!kept) throw new Error('a number is texted only when a visitor gave it in one of its blocks, with the box for text messages ticked');
  const sent = (Array.isArray(kept.sent) ? kept.sent : []).filter((t): t is number => typeof t === 'number' && t > now - HOUR);
  if (sent.length >= TEXTS_PER_HOUR) throw new Error(`a number is sent at most ${TEXTS_PER_HOUR} text messages an hour by an extension`);
  await store.saveExtensionRow(extension, NUMBERS, { ...kept, sent: [...sent, now] }, kept.id, new Date(), ['number']);
  return { number, language: typeof kept.language === 'string' && kept.language ? kept.language : (await store.site()).language };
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
