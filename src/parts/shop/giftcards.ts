/**
 * Gift cards (ADR 0135 d2): a code of 16 letters and digits, shown once and
 * kept only as its hash, worth a sum in the currency it was bought in, which
 * pays part or all of an order until it is spent, ends or is stopped.
 *
 * A gift card is a multi-purpose voucher (Art. 30a–30b of Directive
 * 2006/112/EC): selling it charges no VAT and puts no line on an invoice;
 * what is bought with it is invoiced in full, the card a payment already
 * made (BT-113), not a discount.
 *
 * Only words and sums here; the table is the shop's (`shop.ts`).
 */
import { createHash } from 'node:crypto';
import { cleanEmail } from '../../site/store.ts';
import type { ShopCurrency } from '../../core/index.ts';
import type { Order } from './pages.ts';

/** The letters and digits of a code: none that is read as another (0 and O, 1 and I). 32 of them: 80 bits in 16. */
export const GIFT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const GIFT_CODE_LENGTH = 16;
/** The most a message on a card says. */
export const GIFT_MESSAGE_MAX = 500;
/** The most cards one order makes, and the shop keeps. */
export const GIFT_CARDS_PER_ORDER = 50;
/** The latest a card bought may be sent: a year from today. */
export const GIFT_SEND_DAYS_MAX = 366;

/** A card's states: it pays, or the owner stopped it. One that ended or was spent is still `active`, with its end or no balance. */
export const GIFT_STATES = ['active', 'stopped'] as const;
export type GiftState = (typeof GIFT_STATES)[number];

/** Who a card bought is for (ADR 0135 d2): their name and e-mail, who it is from, a message and the day it arrives. All empty: the buyer, today. */
export interface GiftTo {
  name: string;
  email: string;
  from: string;
  message: string;
  /** `YYYY-MM-DD`; '' for as soon as the order is paid. */
  day: string;
}

/** A card as the admin reads it. */
export interface GiftCard {
  /** The hash of its code. */
  id: string;
  last4: string;
  currency: string;
  value: number;
  balance: number;
  state: GiftState;
  /** `YYYY-MM-DD`, its last day; '' for never. */
  ends: string;
  /** Where it came from: an order (`order`), the owner (`owner`), or money given back (`refund`). */
  source: 'order' | 'owner' | 'refund';
  /** The order that bought it, or that it gave money back on; '' for one the owner made. */
  order: string;
  to: GiftTo;
  /** When its code was sent; '' while it waits for its day, or for one the owner only saw. */
  sentAt: string;
  /** The day it is sent. */
  sendOn: string;
  createdAt: string;
}

/** A new code, in groups of four: `K7QM-2XRD-…`. */
export function newGiftCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(GIFT_CODE_LENGTH));
  const plain = [...bytes].map((b) => GIFT_ALPHABET[b % GIFT_ALPHABET.length]).join('');
  return groupedCode(plain);
}

/** A code as people read it: in groups of four. */
export const groupedCode = (plain: string): string => plain.replace(/(.{4})(?=.)/g, '$1-');

/**
 * A code as typed, in capitals or not, with spaces or dashes or none: the
 * sixteen letters and digits, or '' for what cannot be one. A zero is read
 * as an O and a one as an I would be, were they in the alphabet: they are
 * not, so a code with them is no code.
 */
export function giftCodeOf(typed: unknown): string {
  if (typeof typed !== 'string' || typed.length > 60) return '';
  const plain = typed.toUpperCase().replace(/[\s-]/g, '');
  if (plain.length !== GIFT_CODE_LENGTH) return '';
  for (const c of plain) if (!GIFT_ALPHABET.includes(c)) return '';
  return plain;
}

/** What a card is kept under: the hash of its code, never the code. */
export const giftId = (code: string): string => createHash('sha256').update(`gift:${giftCodeOf(code)}`).digest('hex');

/** The last four of a code, by which the buyer and the owner name a card. */
export const lastFour = (code: string): string => giftCodeOf(code).slice(-4);

const line = (value: unknown, max: number): string =>
  (typeof value === 'string' ? value : '')
    .slice(0, max)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A day as kept, `YYYY-MM-DD`, after today and within a year; '' for none or any other. Without `today`, any real day. */
export function sendDayOf(value: unknown, today: string): string {
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : '';
  if (!day || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return '';
  // No today: a day kept already (a cart's line), as it was chosen.
  if (!today) return day;
  if (day <= today) return '';
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + GIFT_SEND_DAYS_MAX * 86_400_000).toISOString().slice(0, 10);
  return day > last ? '' : day;
}

/** Who a card is for, as typed with the product's Buy part. A message keeps its lines. */
export function giftToOf(input: Record<string, unknown>, today: string): GiftTo {
  const message = (typeof input.message === 'string' ? input.message : '')
    .slice(0, GIFT_MESSAGE_MAX)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
    .trim();
  return {
    name: line(input.name, 80),
    email: cleanEmail(line(input.email, 254)) || '',
    from: line(input.from, 80),
    message,
    day: sendDayOf(input.day, today),
  };
}

/** No one named, nothing said: the card is the buyer's, sent at once. */
export const forBuyer = (to: GiftTo | undefined): boolean => !to || (!to.name && !to.email && !to.from && !to.message && !to.day);

/** Two cards in a cart are one line only when they go to the same person, with the same words, on the same day. */
export const sameTo = (a: GiftTo | undefined, b: GiftTo | undefined): boolean => (forBuyer(a) && forBuyer(b)) || JSON.stringify(a) === JSON.stringify(b);

/** The last day of a card made today, `months` later; '' for never. */
export function giftEnds(today: Date, months: number): string {
  if (!months) return '';
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + months, today.getUTCDate()));
  return end.toISOString().slice(0, 10);
}

/**
 * The frozen rates a sum moves between currencies with (ADR 0134 d1): the
 * main one, and how much of each other one unit of it is.
 */
export interface Rates {
  main: string;
  currencies: Pick<ShopCurrency, 'code' | 'rate'>[];
}

/** How much of `code` one unit of the main currency is; null for a currency the shop does not sell in. */
const rateOf = (rates: Rates, code: string): number | null => (code === rates.main ? 1 : (rates.currencies.find((c) => c.code === code)?.rate ?? null));

/**
 * What a card's balance pays in an order's currency: the same sum in its own
 * currency, or moved through the main one at the frozen rates, rounded down
 * so a card never pays more than it holds. Null: one of the two is not sold in.
 */
export function cardIn(balance: number, cardCurrency: string, orderCurrency: string, rates: Rates): number | null {
  if (cardCurrency === orderCurrency) return balance;
  const from = rateOf(rates, cardCurrency);
  const to = rateOf(rates, orderCurrency);
  if (!from || !to) return null;
  return Math.max(0, Math.floor((balance / from) * to));
}

/**
 * What a card gives up to pay `applied` of an order in another currency, in
 * its own: all of it when it pays all it can, otherwise the sum moved back,
 * rounded up, never more than it holds.
 */
export function cardTaken(applied: number, balance: number, cardCurrency: string, orderCurrency: string, rates: Rates): number {
  if (cardCurrency === orderCurrency) return Math.min(applied, balance);
  const all = cardIn(balance, cardCurrency, orderCurrency, rates) ?? 0;
  if (applied >= all) return balance;
  const from = rateOf(rates, cardCurrency) ?? 1;
  const to = rateOf(rates, orderCurrency) ?? 1;
  return Math.min(balance, Math.ceil((applied / to) * from));
}

/**
 * An order without its gift cards, as its invoice or credit note is made
 * (ADR 0135 d2): a multi-purpose voucher is on no invoice (EN 16931 does not
 * let its category sit with VAT charged). Null: nothing is left to invoice.
 */
export function withoutGifts(order: Order): Order | null {
  const { data } = order;
  const gifts = data.lines.filter((l) => l.gift).reduce((n, l) => n + l.price * l.quantity, 0);
  if (!data.lines.some((l) => l.gift)) return order;
  const lines = data.lines.filter((l) => !l.gift);
  if (!lines.length && !data.shipping.price) return null;
  const totals = { ...data.totals, subtotal: data.totals.subtotal - gifts, total: data.totals.total - gifts };
  return { ...order, total: order.total - gifts, data: { ...data, lines, totals } };
}
