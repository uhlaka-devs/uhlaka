/**
 * The shop (ADR 0065): what is left of each product, the cart, checkout and
 * orders. Loaded only once the owner has turned it on (`shop-gate.ts`,
 * ADR 0060 d3).
 *
 * Stock is not content (ADR 0065 d2): it changes with each order, so it lives
 * in a table of its own, set from the entry's editor, and nothing is published
 * for it. The site is built again only when a product runs out or comes back,
 * for its page says whether it can be bought.
 *
 * A cart is a secret in a cookie of its own, its hash here (d4). An order
 * keeps its lines as they were bought (d7); placing it takes the stock, and
 * cancelling it gives the stock back.
 */
import { createHash } from 'node:crypto';
import {
  CART_MAILS_MAX,
  combinations,
  type Coupon,
  couponCode,
  couponOff,
  couponPieces,
  couponProblem,
  buyerCurrency,
  convert,
  normalizeKeptRates,
  rateBetween,
  CURRENCY_COOKIE,
  priceIn,
  type ShopCurrency,
  countriesFor,
  countryOf,
  countryName,
  deliversTo,
  DISPLAY_NAME,
  EU_VAT,
  euVatNumber,
  inEu,
  rateThere,
  type VatRule,
  vatRuleOf,
  entryPath,
  fileLabel,
  filesFor,
  invoiceNumber,
  type ProductReviews,
  REVIEW_MAX,
  REVIEWS_SHOWN,
  UPLOAD_MAX_BYTES,
  sellerMissing,
  renewalOf,
  todayOf,
  couponFor,
  couponLimited,
  sameMailbox,
  samePhone,
  saleNext,
  saleState,
  couponTakes,
  isFinal,
  isObject,
  MAX_COUPONS,
  moneyOf,
  measures,
  moneyText,
  NAME,
  normalizeCoupon,
  normalizeShopSettings,
  ORDER_STATES,
  type OrderState,
  paid,
  methodsTo,
  priceOf,
  rateFor,
  type ShippingMethod,
  shippingCost,
  type ShopSettings,
  type Site,
  type SitePage,
  type Product,
  stockKey,
  vatIn,
  weightFor,
  type AccountSection,
  ACCOUNT_ROWS,
} from '../../core/index.ts';
import { type Words, wordsFor } from '../../blocks/words.ts';
import { viesCheck } from './vies.ts';
import { keepRates } from './rates.ts';
import { openMailQueue } from '../../site/mail-queue.ts';
import { normalizeTemplates, type OrderValues, renderTemplate, type TemplateName } from '../../site/site-mail.ts';
import { byExtension, dueOf, GIFT_PAID, giftToText, type CartLine, type ChargeAgain, type DownloadShown, type Invoicer, type Refunder, type Texting, backorderText, checkoutForm, dayOf, linesPart, type Order, type ReviewAsked, type OrderData, type DepositCoupon, orderPart, orderText, type PayAsk, type PaymentChoice, renewsText, type ShopProviders, stateName, type Totals, totalsPart, type Typed } from './pages.ts';
import { keepLimits, readCoupons, sentId, shopSchema, stockId } from './schema.ts';
import { cardIn, cardTaken, forBuyer, GIFT_CARDS_PER_ORDER, type GiftCard, giftCodeOf, giftEnds, giftId, type GiftTo, giftToOf, lastFour, newGiftCode, type Rates, sameTo, withoutGifts } from './giftcards.ts';
import { type InvoiceDoc, type InvoiceDocKind, invoiceDoc, ublOf } from './invoice.ts';
import { invoicePdf } from './invoice-pdf.ts';
import { mediaNameOf } from '../../core/index.ts';
import { type PdfImage, pdfImageOf } from './pdf.ts';
import { pngPicture, reviewPicture } from '../../site/media-files.ts';
import { type MeasureEvent, measureMark } from '../../site/measure-script.ts';
import { needsSiteScript, SITE_SCRIPT_PATH } from '../../site/site-script.ts';
import { zipFiles } from '../../site/zip.ts';
import { callingCode, cleanNumber } from '../../site/extension-addresses.ts';
import { escape, framed, type Notice } from '../../site/framed.ts';
import { cleanEmail, type Database, type OrderEvent, type Store, type User } from '../../site/store.ts';
import { type Refund, type RefundWay, refundable, refundedPart, refundedWhole, refundOf, REFUND_REASON_MAX } from './refund.ts';
import '../../site/languages.ts';
import { parsePriceRules, priceOn } from '../../../sdk/prices.ts';
import { formAtMost, textAtMost } from '../../site/read-at-most.ts';

type Row = Record<string, unknown>;
/** A way to deliver an extension offers (ADR 0076 d4.1): `<extension>:<option>`, and `:<point>` for a place to pick it up. */
const EXTENSION_WAY = /^[a-z][a-z0-9-]{1,39}:[a-z0-9-]{1,40}(:[A-Za-z0-9._-]{1,40})?$/;
/** The most a stock may say: more than any shop counts. */
const STOCK_MAX = 1_000_000_000;
export const CART_COOKIE = `${NAME}_cart`;
/**
 * How many things the cart holds, for the count beside the cart in the header
 * (ADR 0117 d4): a number only, read by the site's script, so every page stays
 * the same for every visitor and can be kept by a cache.
 */
export const CART_COUNT_COOKIE = `${NAME}_items`;
/** How long a cart is kept since it was last changed (ADR 0065 d4). */
export const CART_DAYS = 30;
/** The most lines a cart holds, and the most of one line. */
const CART_LINES = 50;
const QUANTITY_MAX = 999;
const DAY = 86_400_000;
/** A cart's reminder is forgotten 30 days after it was asked for (ADR 0135 d3); an address waiting for stock after 6 months (d4). */
const CART_MAIL_DAYS = 30;
const WAIT_DAYS = 183;
/** The most addresses that wait for one product, and the most products in one wishlist (ADR 0135 d4, d5). */
const WAITS_MAX = 10_000;
export const WISHLIST_MAX = 100;
/** A review carries up to 3 pictures of 10 MB each at most (ADR 0135 d7). */
export const REVIEW_PICTURES = 3;
export const REVIEW_PICTURE_BYTES = 10 * 1024 * 1024;
/** A product in a wishlist: `type/slug`. */
const WISHED = /^[a-z0-9][a-z0-9-]{0,59}\/[a-z0-9][a-z0-9/-]{0,199}$/;
/** The states of an order that was paid, which a renewal may follow (ADR 0112 d2). */
const PAID_STATES: readonly OrderState[] = ['paid', 'preparing', 'sent', 'completed'];

/** An invoice asked for an order (ADR 0081 d2), the one that cancels it, and one for each part given back (ADR 0135 d1). */
export type InvoiceKind = 'invoice' | 'storno' | 'refund';
export interface InvoiceRow {
  id: string;
  order: string;
  kind: InvoiceKind;
  /** The refund a credit note is for (kind `refund`): its id on the order; '' otherwise. */
  refund: string;
  state: 'waiting' | 'making' | 'made' | 'failed';
  /** The extension that made it. */
  extension: string;
  series: string;
  number: string;
  link: string;
  /** Its PDF on the order, by the file's id; '' for none. */
  file: string;
  tries: number;
  /** What the app answered the last time it failed. */
  said: string;
  due: string;
  createdAt: string;
}
/** How far an invoice an extension sends on has gone (ADR 0122 d5). */
export const SENT_STATES = ['sending', 'sent', 'accepted', 'refused', 'failed'] as const;
export type SentState = (typeof SENT_STATES)[number];

/**
 * Where an extension sent an invoice the site made, and what came back (ADR
 * 0122 d5): "e-Factura (ANAF)", accepted, its upload index. One for each
 * invoice and extension; the extension's newest word replaces its last.
 */
export interface InvoiceSent {
  extension: string;
  /** Where it went, in the extension's words: "e-Factura (ANAF)". */
  place: string;
  state: SentState;
  /** What the other side numbered it by: the upload index ANAF gave. */
  reference: string;
  /** What came back, in words: a refusal's reasons. */
  said: string;
  /** A page where it can be seen there, `https://…`; '' for none. */
  link: string;
  updatedAt: string;
}

/** What an extension says of an invoice it sent on (ADR 0122 d5), before it is cleaned. */
export interface SentAsked {
  place?: unknown;
  state?: unknown;
  reference?: unknown;
  said?: unknown;
  link?: unknown;
}

const asSent = (r: Row): InvoiceSent => ({
  extension: String(r.extension ?? ''),
  place: String(r.place ?? ''),
  state: SENT_STATES.find((x) => x === r.state) ?? 'failed',
  reference: String(r.reference ?? ''),
  said: String(r.said ?? ''),
  link: String(r.link ?? ''),
  updatedAt: String(r.updated_at ?? ''),
});

/** One line of words an extension gives: no control characters, no line breaks, at most `most` long. */
const oneLine = (value: unknown, most: number): string =>
  String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, most);

const asInvoice = (r: Row): InvoiceRow => ({
  id: String(r.id),
  order: String(r.order_id),
  kind: r.kind === 'storno' || r.kind === 'refund' ? r.kind : 'invoice',
  refund: r.kind === 'refund' ? String(r.id).split(':')[2] ?? '' : '',
  state: (['waiting', 'making', 'made', 'failed'] as const).find((x) => x === r.state) ?? 'failed',
  extension: String(r.extension ?? ''),
  series: String(r.series ?? ''),
  number: String(r.number ?? ''),
  link: String(r.link ?? ''),
  file: String(r.file ?? ''),
  tries: Number(r.tries) || 0,
  said: String(r.said ?? ''),
  due: String(r.due_at ?? ''),
  createdAt: String(r.created_at ?? ''),
});
/** How many times an invoice is asked for before the shop gives up, and how long it waits first (doubled each time). */
export const INVOICE_TRIES = 8;
export const INVOICE_WAIT_MINUTES = 5;
/** An invoice still being made after this long was stopped half way: given up, for the owner to look. */
const INVOICE_STUCK_MINUTES = 30;

/** What the runtime gives the shop to draw its pages and know its buyer. */
export interface ShopDeps {
  /** The site's frame in a language, or null while nothing is published. */
  frame: (language: string, page?: SitePage) => Promise<string | null>;
  /** What every page of the site says to the browser. */
  headers: Record<string, string>;
  /** The visitor signed in on this request (ADR 0064), or null: nobody, or accounts are off. */
  visitor: (request: Request) => Promise<{ id: string; name: string; email: string } | null>;
  /** Whether visitor accounts are on: only then may the owner require one to buy. */
  accounts: () => Promise<boolean>;
  /** What the extensions offer at checkout (ADR 0076 d4.1): ways to pay and to deliver. Absent: none. */
  providers?: ShopProviders;
  /** Whether VIES finds an EU VAT number valid (ADR 0134 d5); the Commission's service when not given. */
  vies?: (number: string) => Promise<boolean | null>;
}

export interface Shop {
  /** What is left of everything counted, by {@link stockKey}. */
  stock: () => Promise<Record<string, number>>;
  /** Changes what is left of some combinations of a product, as when typed on it (ADR 0158 d3). */
  restock: (type: string, slug: string, stock: Record<string, number>) => Promise<void>;
  /** What each product's page shows of its reviews (ADR 0126 d1), by `type/slug`. */
  reviews: () => Promise<Record<string, ProductReviews>>;
  admin: (request: Request, url: URL, me: User, body: Record<string, unknown>) => Promise<Response>;
  /** `/_/cart`, `/_/checkout` and `/_/order/<secret>`. */
  fetch: (request: Request, url: URL, deps: ShopDeps) => Promise<Response>;
  /** What the site's clock does for the shop: forget carts nobody came back to. */
  chores: (now: Date) => Promise<void>;
  /** A visitor's orders, for "My account" (ADR 0065 d4). */
  ordersOf: (visitorId: string, language: string) => Promise<AccountSection | null>;
  /** What a visitor's wishlist holds (ADR 0135 d5), for their data. */
  wishlistData: (visitorId: string) => Promise<string[]>;
  /** A visitor's account was deleted: their wishlist goes with it (ADR 0135 d5). */
  forgetVisitor: (visitorId: string) => Promise<void>;
  /** What an extension that uses `orders` is lent (ADR 0065 d9). */
  lent: OrdersLent;
  /** The order a paid form makes (ADR 0143 d3), with its page's link. Never lent to an extension. */
  formOrder: (asked: FormOrder) => Promise<{ number: number; link: string }>;
}

/** What a paid form asks an order to be made with (ADR 0143 d3): one line without a product. */
export interface FormOrder {
  /** The form's title: the line's name. */
  title: string;
  /** The form's total, in cents of the main currency, more than 0. */
  total: number;
  /** The priced choices, under the line's name. */
  detail: string;
  /** The form's VAT rate; one the shop does not have is its first. */
  rate?: number;
  name: string;
  email: string;
  phone?: string;
  /** The visitor signed in, by id; '' for none. */
  visitor?: string;
  language?: string;
  /** The buyer's currency (ADR 0151 d6), one of the shop's others; `total` is then in it. Absent: the main one. */
  currency?: string;
}

/** An order as an extension that uses `orders` reads it (ADR 0065 d9): everything but the buyer's secret link. */
export interface LentOrder {
  id: string;
  number: number;
  state: OrderState;
  createdAt: string;
  language: string;
  email: string;
  buyer: OrderData['buyer'];
  lines: OrderData['lines'];
  shipping: OrderData['shipping'];
  payment: OrderData['payment'];
  totals: Totals;
  currency: string;
  tracking: string;
  /** VAT was charged when it was placed: an invoicing app is told (ADR 0081 d4). */
  vat: boolean;
  /** A renewal (ADR 0112 d2): the id of the order it renews. */
  renews?: string;
  /** A change of plan (ADR 0151 d4): the id of the paid order whose plan it takes the place of. */
  changes?: string;
  /** A deposit (ADR 0154 d10): its percent, the whole it is part of, and the order of the rest once made. */
  deposit?: { percent: number; total: number; rest?: string };
  /** The rest of a deposit (ADR 0154 d10): the deposit order's id. */
  restOf?: string;
  /** Read by its id (ADR 0148 d3): paid, standing, and paid by a way that gives money back by itself. */
  refundable?: boolean;
}

/** What an extension asks an order to be made with (ADR 0114 d2). */
export interface MakeOrder {
  /** `<type>/<slug>` of a product with no options, that does not renew; not read when `lines` are given. */
  product?: unknown;
  detail?: unknown;
  name: unknown;
  email: unknown;
  phone?: unknown;
  /** The member it is for, by id; '' for a visitor with no account. */
  visitor?: unknown;
  language?: unknown;
  /** How many (ADR 0148 d1): the nights of a stay. 1 when not given; at most {@link MAKE_QUANTITY_MAX}. */
  quantity?: unknown;
  /** A coupon's code the buyer typed (ADR 0148 d2), checked and taken as checkout takes one. */
  coupon?: unknown;
  /** The days the line is for (ADR 0153 d1), `2027-07-03`: priced by the product's rules for each, one of it a day. */
  on?: unknown;
  /**
   * Several lines in one order (ADR 0153 d1), each `{ product, quantity?,
   * detail?, on? }` under the same rules as one; given, `product`,
   * `quantity`, `detail` and `on` of the order itself are not read.
   */
  lines?: unknown;
  /**
   * A deposit (ADR 0154 d10): the percent of the whole, 1 to 99, that this
   * order holds; the rest is made later by {@link OrdersLent.rest}.
   */
  deposit?: unknown;
}

/** The least and the most percent a deposit may be (ADR 0154 d10). */
export const DEPOSIT_MIN = 1;
export const DEPOSIT_MAX = 99;

/** The most lines an order an extension makes may have (ADR 0153 d1). */
export const MAKE_LINES_MAX = 24;

/** The most an order an extension makes may count of its product (ADR 0148 d1): a year of nights. */
export const MAKE_QUANTITY_MAX = 366;

/**
 * What the shop lends an extension that declared `orders` (ADR 0065 d9): an
 * order read by its id, marked paid or refunded, given a tracking number,
 * marked sent (with its tracking number) or completed by a courier (ADR 0079
 * d6). Marking an order paid twice, as a provider's webhook may, changes
 * nothing; nor does marking one sent or completed that is already so, or past.
 */
export interface OrdersLent {
  get: (id: string) => Promise<LentOrder | null>;
  /**
   * A renewal (ADR 0112 d2): a new order for one line of an earlier paid
   * order that renews, at its price now, to the same buyer, paid the same
   * way. `charge` asks the way's extension to take it by itself; otherwise,
   * or when it cannot, the buyer is sent the order to pay.
   */
  again: (id: string, product: string, charge?: ChargeAgain, to?: string) => Promise<LentOrder>;
  /**
   * A change of plan (ADR 0151 d4): a new order for `to`, a product that
   * renews, at its price now less what is left of the period the earlier
   * order paid for `product`, to the same buyer, paid the same way (or sent
   * to them to pay). Its `changes` is the earlier order's id; `link` its page.
   */
  changePlan: (id: string, product: string, to: string, period: { from: unknown; until: unknown; currency?: unknown }, charge?: ChargeAgain) => Promise<LentOrder & { link: string }>;
  /**
   * An order an extension makes for one product (ADR 0114 d2): its price
   * now, `quantity` of it (1, or the nights of a stay, ADR 0148 d1), with a
   * coupon the buyer typed (d2), `detail` under its name, no delivery, the
   * way to pay chosen by the buyer on its page. With `link`, that page.
   */
  make: (asked: MakeOrder) => Promise<LentOrder & { link: string }>;
  /**
   * The rest of a deposit (ADR 0154 d10): an order of the whole that the paid
   * deposit order `id` was part of, less what it paid, a line of quantity -1
   * for each of its lines, waiting for the buyer to pay it on its page
   * (`link`). Made once: asked again, the same order is given back. `tell`
   * false sends the buyer nothing (paid at the place, the owner marks it).
   */
  rest: (id: string, tell?: boolean) => Promise<LentOrder & { link: string }>;
  paid: (id: string) => Promise<LentOrder>;
  refunded: (id: string) => Promise<LentOrder>;
  /**
   * Gives the whole of a paid order back through the extension whose way
   * paid it (ADR 0148 d3), as the owner's Refund with "by the payment" does:
   * a visitor cancelling a paid booking. Refused when that way gives nothing
   * back by itself (a transfer, a way without refunds): the owner does it.
   * With `part` (ADR 0153 d1), only so many of one line: one date of a
   * series paid at once.
   */
  refund: (id: string, by: string, reason: string, part?: { line: number; quantity: number }) => Promise<LentOrder>;
  tracking: (id: string, tracking: string) => Promise<LentOrder>;
  sent: (id: string, tracking: string) => Promise<LentOrder>;
  completed: (id: string) => Promise<LentOrder>;
  /**
   * Where `extension` sent an invoice the site made, and what came back (ADR
   * 0122 d5), shown on the order: `invoice` is the id `invoice.made` and
   * `invoice.cancelled` carry. Said again, it replaces what the extension
   * said before of that invoice.
   */
  invoiceSent: (extension: string, invoice: string, said: SentAsked) => Promise<InvoiceSent>;
}

/** Where an order is on its way: a courier moves it only forward (ADR 0079 d6). */
const ONWARD: Partial<Record<OrderState, number>> = { waiting: 0, paid: 1, preparing: 1, sent: 2, completed: 3 };

/** What a courier asks of an order: none when it is there already, or past, or cancelled or refunded. */
export function onward(order: Pick<Order, 'state'>, to: 'sent' | 'completed'): boolean {
  const now = ONWARD[order.state];
  return now !== undefined && now < (ONWARD[to] as number);
}

const lentOrder = (o: Order): LentOrder => ({
  id: o.id,
  number: o.number,
  state: o.state,
  createdAt: o.createdAt,
  language: o.language,
  email: o.email,
  buyer: o.data.buyer,
  lines: o.data.lines,
  shipping: o.data.shipping,
  payment: o.data.payment,
  totals: o.data.totals,
  currency: o.data.currency,
  tracking: o.data.tracking,
  vat: o.data.vat,
  ...(o.data.renews ? { renews: o.data.renews } : {}),
  ...(o.data.changes ? { changes: o.data.changes } : {}),
  ...(o.data.refunds?.length ? { refunds: o.data.refunds } : {}),
  ...(o.data.deposit ? { deposit: { percent: o.data.deposit.percent, total: o.data.deposit.totals.total, ...(o.data.deposit.rest ? { rest: o.data.deposit.rest } : {}) } } : {}),
  ...(o.data.restOf ? { restOf: o.data.restOf.id } : {}),
});

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const plain = (words: string, status: number): Response => new Response(`${words}\n`, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

const hashed = (value: string): string => createHash('sha256').update(value).digest('hex');
const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

/** A stock as typed: a whole number from 0, or null for "not given". */
const quantityOf = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim()) : Number.NaN;
  return Number.isInteger(n) && n >= 0 ? Math.min(n, STOCK_MAX) : null;
};

/** A line of a cart as kept: only what names it. */
interface Kept {
  product: string;
  variant: string;
  quantity: number;
  /** A gift card of the buyer's own value (ADR 0135 d2): the value typed, in the cart's currency. */
  amount?: number;
  /** Who a gift card is for. */
  to?: GiftTo;
}
const keptLines = (raw: unknown): Kept[] => {
  const out: Kept[] = [];
  for (const line of Array.isArray(raw) ? raw : []) {
    if (!isObject(line) || out.length >= CART_LINES) continue;
    const quantity = quantityOf(line.quantity);
    if (typeof line.product !== 'string' || typeof line.variant !== 'string' || !quantity) continue;
    const amount = typeof line.amount === 'number' && Number.isSafeInteger(line.amount) && line.amount > 0 ? line.amount : 0;
    const to = isObject(line.to) ? giftToOf(line.to, '') : null;
    out.push({ product: line.product, variant: line.variant, quantity: Math.min(quantity, QUANTITY_MAX), ...(amount ? { amount } : {}), ...(to && !forBuyer(to) ? { to } : {}) });
  }
  return out;
};

const asOrder = (row: Row): Order => ({
  id: String(row.id),
  number: Number(row.number),
  secret: String(row.secret),
  state: (ORDER_STATES as readonly string[]).includes(String(row.state)) ? (String(row.state) as OrderState) : 'waiting',
  email: String(row.email),
  visitorId: String(row.visitor_id),
  language: String(row.language),
  total: Number(row.total),
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
  data: JSON.parse(String(row.data)) as OrderData,
});

/**
 * The sums of lines that can be bought, with a way to deliver them (ADR 0065
 * d5) and a coupon (d8). A coupon takes off the products, never delivery; what
 * it takes is shared between the VAT rates as the products are, and delivery
 * is free above its sum by what is paid for the products after it.
 */
export function totalsOf(
  lines: TotalsLine[],
  method: ShippingMethod | null,
  settings: ShopSettings,
  coupon: TotalsCoupon | null = null,
  shippingRate?: number,
): Totals {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const { gross, discount, goodsTotal } = goodsByRate(lines, coupon);
  // A coupon that makes delivery free (ADR 0151 d3), whatever way delivers.
  const shipping = method && !coupon?.free ? shippingCost(method, goodsTotal - discount) : 0;
  const vat: [number, number][] = [];
  if (settings.vat) {
    // Delivery is taxed at the site's first rate, or the buyer's country's standard one (ADR 0134 d5).
    const first = shippingRate ?? settings.rates[0] ?? 0;
    if (shipping) gross.set(first, (gross.get(first) ?? 0) + shipping);
    for (const rate of [...settings.rates, ...gross.keys()]) {
      const amount = vatIn(gross.get(rate) ?? 0, rate);
      if (amount && !vat.some(([r]) => r === rate)) vat.push([rate, amount]);
    }
  }
  return { subtotal, ...(coupon && (discount || (coupon.free && method)) ? { coupon: coupon.code, discount, ...(coupon.free && method ? { freeShipping: true as const } : {}) } : {}), shipping, total: subtotal - discount + shipping, vat };
}

/** A line as {@link totalsOf} counts it. */
export type TotalsLine = { price: number; quantity: number; rate: number; gift?: boolean; giftCard?: boolean; off?: boolean };
/** A coupon as {@link totalsOf} takes it off. */
export type TotalsCoupon = Pick<Coupon, 'code' | 'kind' | 'value'> & Partial<Pick<Coupon, 'free' | 'buy' | 'get' | 'once'>>;

/**
 * What the goods come to at each VAT rate once a coupon is taken off, without
 * delivery: each rate gives up its own share, as {@link totalsOf} counts the
 * VAT, and as a deposit is shared between the rates (ADR 0154 d10). A line of
 * quantity below nought (a deposit deducted) takes no coupon.
 */
export function goodsByRate(lines: TotalsLine[], coupon: TotalsCoupon | null): { gross: Map<number, number>; discount: number; goodsTotal: number } {
  // A gift card (ADR 0135 d2) takes no coupon, bears no VAT and counts nothing toward free delivery.
  const goods = lines.filter((l) => !l.gift && !l.giftCard);
  const goodsTotal = goods.reduce((sum, l) => sum + l.price * l.quantity, 0);
  // A coupon limited to some products (ADR 0151 d3) takes off only those (`off` not false).
  const taken = goods.filter((l) => l.off !== false && l.quantity > 0);
  const takenTotal = taken.reduce((sum, l) => sum + l.price * l.quantity, 0);
  // Pieces made cheaper (ADR 0154 d1): what each line gives, so each rate gives up exactly its own.
  const pieces = coupon?.kind === 'items' ? couponPieces(coupon, taken) : null;
  const discount = pieces ? pieces.reduce((a, b) => a + b, 0) : coupon ? couponOff(coupon, takenTotal) : 0;
  const gross = new Map<number, number>();
  for (const l of goods) gross.set(l.rate, (gross.get(l.rate) ?? 0) + l.price * l.quantity);
  if (discount && pieces) {
    taken.forEach((l, i) => gross.set(l.rate, (gross.get(l.rate) ?? 0) - (pieces[i] ?? 0)));
  } else if (discount) {
    // Each rate gives up its share of the discount, by the lines taken off; the last gives what rounding left over.
    const off = new Map<number, number>();
    for (const l of taken) off.set(l.rate, (off.get(l.rate) ?? 0) + l.price * l.quantity);
    const rates = [...off.keys()];
    let left = discount;
    rates.forEach((rate, i) => {
      const share = i === rates.length - 1 ? left : Math.round((discount * (off.get(rate) ?? 0)) / takenTotal);
      left -= share;
      gross.set(rate, (gross.get(rate) ?? 0) - share);
    });
  }
  return { gross, discount, goodsTotal };
}

/**
 * The lines of a deposit (ADR 0154 d10): one for each VAT rate of the whole,
 * its percent of what that rate comes to once the coupon is taken off, named
 * "Deposit (30%)" with what it is for under it. Nothing is sent for it.
 */
export function depositLines(lines: OrderData['lines'], counted: TotalsLine[], coupon: TotalsCoupon | null, percent: number, vat: boolean, words: Pick<Words, 'orderDeposit'>): OrderData['lines'] {
  const { gross } = goodsByRate(counted, coupon);
  const detail = [...new Set(lines.map((l) => (l.detail ? `${l.name}, ${l.detail}` : l.name)))].join('; ').slice(0, 120);
  const name = words.orderDeposit.replace('{percent}', String(percent)).slice(0, 120);
  const out: OrderData['lines'] = [];
  for (const [rate, sum] of gross) {
    const price = Math.round((sum * percent) / 100);
    if (price > 0) out.push({ product: '', variant: '', name, sku: '', weight: 0, price, quantity: 1, rate: vat ? rate : 0, ...(detail ? { detail } : {}), delivered: false });
  }
  if (!out.length) throw new Error('a deposit of an order that costs nothing');
  return out;
}

/** The coupon a deposit keeps for its rest (ADR 0154 d10). */
const depositCoupon = (c: TotalsCoupon): DepositCoupon => ({ code: c.code, kind: c.kind, value: c.value, ...(c.free ? { free: true as const } : {}), ...(c.buy !== undefined ? { buy: c.buy } : {}), ...(c.get !== undefined ? { get: c.get } : {}), ...(c.once ? { once: true as const } : {}) });

/** How long a refund being asked of the provider holds off another: longer than any provider takes to answer. */
const GIVING_MS = 10 * 60_000;

export async function openShop(store: Store, invoicerOf: () => Invoicer | null = () => null, refunderOf: () => Refunder | null = () => null, textingOf: () => Texting | null = () => null): Promise<Shop> {
  const db: Database = store.database();
  await db.make(shopSchema(db.kind));
  // Orders are told by e-mail through the site's queue (ADR 0065 d7); the runtime's clock sends it.
  const mails = await openMailQueue(store, {}, () => {});
  const one = async (query: string, params: unknown[]): Promise<Row | null> => (await db.rows<Row>(query, params))[0] ?? null;
  const settingsOf = async (): Promise<ShopSettings> => normalizeShopSettings(await store.shopSettings());

  /** What is left of one product: by its combination, '' for the product itself. */
  const left = async (product: string): Promise<Record<string, number>> =>
    Object.fromEntries((await db.rows<Row>('SELECT variant, quantity FROM shop_stock WHERE product = ?', [product])).map((r) => [String(r.variant), Number(r.quantity)]));

  /** A line of a cart as it can be bought now: from the product as it is published, in stock or not. */
  const resolve = async (site: Site, settings: ShopSettings, line: Kept, currency: ShopCurrency | null = null): Promise<CartLine> => {
    const [typeId, ...rest] = line.product.split('/');
    const slug = rest.join('/');
    const gone: CartLine = { ...line, name: line.product, href: '', sku: '', weight: 0, price: null, rate: 0, left: null, delivered: true, files: 0 };
    const type = site.types.find((t) => t.id === typeId && t.sells);
    const entry = type && slug ? await store.publishedEntry(type.id, slug).catch(() => null) : null;
    const product = entry?.product;
    if (!type || !entry || !product) return gone;
    const sold = product.options.length ? combinations(product.options).includes(line.variant) : line.variant === '';
    // A gift card of the buyer's own value (ADR 0135 d2): what they typed, between the owner's limits in the cart's currency.
    const own = product.giftCard && product.giftOwn && !product.options.length ? product.giftOwn : null;
    const limit = (n: number): number => (currency ? convert(n, { ...currency, rounding: 'none' }) : n);
    const typed = own && line.amount && line.amount >= limit(own.min) && line.amount <= limit(own.max) ? line.amount : null;
    // In the buyer's currency (ADR 0134 d1): the owner's own price there, or the main one converted at the frozen rate.
    const shown = sold && !own ? priceIn(product, line.variant, currency) : null;
    const price = own ? typed : shown ? paid(shown) : null;
    const main = own ? typed : sold ? paid(priceOf(product, line.variant)) : null;
    const counted = product.counted ? ((await one('SELECT quantity FROM shop_stock WHERE id = ?', [stockId(line.product, line.variant)]))?.quantity ?? 0) : null;
    const renewal = renewalOf(type, entry.fields);
    return {
      ...line,
      // A product that renews is bought one at a time (ADR 0112 d1); by the week, or free at first (ADR 0151 d4).
      ...(renewal ? { quantity: 1, renews: renewal.every, ...(renewal.unit === 'weeks' ? { renewsIn: 'weeks' as const } : {}), ...(renewal.trial ? { trial: renewal.trial } : {}) } : {}),
      ...(entry.categories?.length ? { categories: entry.categories } : {}),
      ...(product.backorders && counted !== null ? { backorders: true as const } : {}),
      // On sale now (ADR 0154 d1): what a coupon that leaves sales alone reads.
      ...(shown?.sale != null ? { onSale: true as const } : {}),
      name: entry.title,
      href: entryPath(type, slug),
      sku: priceOf(product, line.variant).sku,
      weight: weightFor(product, line.variant),
      price,
      main,
      // A gift card bears no VAT when it is sold (ADR 0135 d2).
      rate: product.giftCard ? 0 : rateFor(product, settings.rates),
      left: counted === null ? null : Number(counted),
      delivered: product.delivered,
      files: filesFor(product, line.variant).length,
      ...(product.giftCard ? { giftCard: true } : {}),
    };
  };

  // Carts.
  const cookieOf = (request: Request, name: string): string => {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
      const [key, ...rest] = part.trim().split('=');
      if (key === name) return rest.join('=');
    }
    return '';
  };
  // A cart's items are its lines, the coupon typed and the country it goes to (`{ lines, coupon, country }`); a cart kept before coupons is its lines alone.
  // A gift card applied (ADR 0135 d2) is kept by its key, never its code.
  const cartOf = async (secret: string, now = new Date()): Promise<{ lines: Kept[]; shipping: string; coupon: string; country: string; card: string } | null> => {
    if (!secret || secret.length > 100) return null;
    const row = await one('SELECT items, shipping, updated_at FROM shop_carts WHERE id = ?', [hashed(secret)]);
    if (!row || String(row.updated_at) <= new Date(now.getTime() - CART_DAYS * DAY).toISOString()) return null;
    const items: unknown = JSON.parse(String(row.items));
    const kept = isObject(items) ? items : { lines: items };
    return { lines: keptLines(kept.lines), shipping: String(row.shipping), coupon: couponCode(kept.coupon), country: countryOf(kept.country), card: typeof kept.card === 'string' && /^[a-f0-9]{64}$/.test(kept.card) ? kept.card : '' };
  };
  const keepCart = async (secret: string, lines: Kept[], shipping: string, coupon: string, country = '', card = ''): Promise<void> => {
    await db.run(db.upsert('shop_carts', ['id', 'items', 'shipping', 'updated_at'], ['id'], ['items', 'shipping', 'updated_at']), [
      hashed(secret),
      JSON.stringify({ lines, coupon, ...(country ? { country } : {}), ...(card ? { card } : {}) }),
      shipping,
      new Date().toISOString(),
    ]);
  };

  // Coupons (ADR 0065 d8).
  const couponOf = async (code: string): Promise<Coupon | null> => {
    if (!code) return null;
    return (await readCoupons(db, code))[0] ?? null;
  };
  /**
   * Takes one use of a coupon for an order, only while it has one left and
   * has not ended: two buyers never both take its last use.
   */
  const takeCoupon = async (code: string): Promise<boolean> =>
    (await db.changed("UPDATE shop_coupons SET used = used + 1 WHERE code = ? AND (uses IS NULL OR used < uses) AND (ends = '' OR ends >= ?)", [code, new Date().toISOString().slice(0, 10)])) === 1;
  const giveCouponBack = async (code: string | undefined): Promise<void> => {
    if (code) await db.run('UPDATE shop_coupons SET used = used - 1 WHERE code = ? AND used > 0', [code]);
  };

  // Gift cards (ADR 0135 d2).
  const asCard = (row: Row): GiftCard => {
    let to: GiftTo = { name: '', email: '', from: '', message: '', day: '' };
    try {
      to = { ...to, ...(JSON.parse(String(row.recipient)) as GiftTo) };
    } catch {
      // Kept before it said who it was for: the buyer.
    }
    const source = String(row.source);
    return {
      id: String(row.id),
      last4: String(row.last4),
      currency: String(row.currency),
      value: Number(row.value),
      balance: Number(row.balance),
      state: String(row.state) === 'stopped' ? 'stopped' : 'active',
      ends: String(row.ends),
      source: source === 'owner' || source === 'refund' ? source : 'order',
      order: String(row.order_id),
      to,
      sentAt: String(row.sent_at),
      sendOn: String(row.send_at),
      createdAt: String(row.created_at),
    };
  };
  const today = (now = new Date()): string => now.toISOString().slice(0, 10);
  /** A card by its key; null for none. */
  const cardBy = async (id: string): Promise<GiftCard | null> => {
    const row = id ? await one('SELECT * FROM shop_gift_cards WHERE id = ?', [id]) : null;
    return row ? asCard(row) : null;
  };
  /** Whether a card pays today: not stopped, not past its last day, something left. */
  const cardPays = (card: GiftCard | null, now = new Date()): card is GiftCard => !!card && card.state === 'active' && card.balance > 0 && (!card.ends || card.ends >= today(now));
  /**
   * Takes a sum from a card, in one statement, only while it holds that much
   * and pays: two orders never both spend its last lei. Kept with the order.
   */
  const takeCard = async (id: string, value: number): Promise<boolean> =>
    value <= 0 ||
    (await db.changed("UPDATE shop_gift_cards SET balance = balance - ?, updated_at = ? WHERE id = ? AND state = 'active' AND balance >= ? AND (ends = '' OR ends >= ?)", [value, new Date().toISOString(), id, value, today()])) === 1;
  const cardUsed = async (card: string, order: string, value: number): Promise<void> => {
    await db.run('INSERT INTO shop_gift_uses (id, card, order_id, value, created_at) VALUES (?, ?, ?, ?, ?)', [crypto.randomUUID(), card, order, value, new Date().toISOString()]);
  };
  /** Gives back what a card paid on an order that was cancelled or refunded whole, once. */
  const giveCardBack = async (order: Order): Promise<void> => {
    const used = order.data.giftCard;
    if (!used || used.taken <= 0) return;
    const back = await one('SELECT id FROM shop_gift_uses WHERE card = ? AND order_id = ? AND value < 0', [used.id, order.id]);
    if (back) return;
    await db.run('UPDATE shop_gift_cards SET balance = balance + ?, updated_at = ? WHERE id = ?', [used.taken, new Date().toISOString(), used.id]);
    await cardUsed(used.id, order.id, -used.taken);
  };
  /** Sends a card's code to whom it is for, and forgets the code. */
  const sendCard = async (card: GiftCard, code: string, language: string, buyer: { name: string; email: string }): Promise<void> => {
    const site = await store.site();
    const said = wordsFor(language);
    const to = card.to.email || buyer.email;
    const values = {
      name: card.to.name || buyer.name,
      link: baseOf(site, null) || site.url,
      site: site.name,
      code,
      amount: moneyText(card.value, card.currency, language),
      // Bought for someone else: from the buyer, unless they named someone; the owner's and a refund's are the shop's.
      from: (() => {
        const who = card.to.from || (card.source === 'order' && card.to.email && card.to.email !== buyer.email ? buyer.name : '');
        return who ? said.giftCardFromWho.replace('{from}', who) : '';
      })(),
      message: card.to.message,
      ends: card.ends ? dayOf(`${card.ends}T00:00:00Z`, language) : said.giftCardNoEnd,
    };
    const message = renderTemplate(normalizeTemplates(await store.mailTemplates()), 'giftCard', language, values);
    if (to) await mails.queue(to, 'gift-card', message);
    await db.run("UPDATE shop_gift_cards SET code = '', sent_at = ?, updated_at = ? WHERE id = ?", [new Date().toISOString(), new Date().toISOString(), card.id]);
  };
  /**
   * Makes a card: its code shown once (returned), its hash kept. Sent at once
   * by e-mail when it has someone to go to and its day is today; kept plain
   * until its day otherwise, for the clock to send.
   */
  const makeCard = async (asked: { value: number; currency: string; source: GiftCard['source']; order: string; madeFor: string; to: GiftTo; months: number; language: string; buyer: { name: string; email: string } }): Promise<{ card: GiftCard; code: string }> => {
    const code = newGiftCode();
    const now = new Date();
    const at = now.toISOString();
    const sendOn = asked.to.day && asked.to.day > today(now) ? asked.to.day : today(now);
    const later = sendOn > today(now);
    await db.run(
      'INSERT INTO shop_gift_cards (id, last4, currency, value, balance, state, ends, source, order_id, made_for, recipient, code, send_at, sent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [giftId(code), lastFour(code), asked.currency, asked.value, asked.value, 'active', giftEnds(now, asked.months), asked.source, asked.order, asked.madeFor, JSON.stringify(asked.to), later ? code : '', sendOn, '', at, at],
    );
    const card = (await cardBy(giftId(code))) as GiftCard;
    if (!later && (card.to.email || asked.buyer.email)) await sendCard(card, code, asked.language, asked.buyer);
    return { card: (await cardBy(card.id)) as GiftCard, code };
  };
  /** The cards an order bought, once it is paid: one for each piece of each gift card line, made once. */
  const makeCards = async (order: Order): Promise<void> => {
    const { giftMonths } = await settingsOf();
    let made = 0;
    for (const [index, line] of order.data.lines.entries()) {
      if (!line.gift) continue;
      for (let piece = 1; piece <= line.quantity && made < GIFT_CARDS_PER_ORDER; piece++, made++) {
        const madeFor = `${order.id}:${index}:${piece}`;
        if (await one('SELECT id FROM shop_gift_cards WHERE made_for = ?', [madeFor])) continue;
        await makeCard({ value: line.price, currency: order.data.currency, source: 'order', order: order.id, madeFor, to: line.to ?? giftToOf({}, today()), months: giftMonths, language: order.language, buyer: { name: order.data.buyer.name, email: order.email } });
      }
    }
  };
  /** The frozen rates a card moves between currencies with (ADR 0134 d1). */
  const ratesOf = async (settings: ShopSettings): Promise<Rates> => ({ main: (await store.site()).business?.currency || 'RON', currencies: settings.currencies });

  /** A message that is not about an order (ADR 0135 d3, d4, d6), in the owner's words where they gave them. */
  const mailTo = async (to: string, what: TemplateName, language: string, values: OrderValues & { name?: string; link?: string }, kind: string): Promise<void> => {
    if (!to) return;
    const site = await store.site();
    const message = renderTemplate(normalizeTemplates(await store.mailTemplates()), what, language, { name: '', site: site.name, ...values, link: values.link ?? (baseOf(site, null) || site.url) });
    await mails.queue(to, kind, message);
  };
  /** A product's page, at the site's own address. */
  const productLink = async (product: string): Promise<{ name: string; href: string; entry: Awaited<ReturnType<Store['publishedEntry']>> | null }> => {
    const site = await store.site();
    const [typeId, ...rest] = product.split('/');
    const type = site.types.find((t) => t.id === typeId && t.sells);
    const entry = type ? await store.publishedEntry(type.id, rest.join('/')).catch(() => null) : null;
    return { name: entry?.title ?? product, href: type && entry ? `${baseOf(site, null)}${entryPath(type, rest.join('/'))}` : baseOf(site, null) || site.url, entry };
  };

  // Stock e-mails (ADR 0135 d4).
  /**
   * After stock was taken: the owner is told once of each product or
   * combination that went down to its number, until it goes back above.
   */
  const lowAfter = async (lines: { product: string; variant: string; name: string }[]): Promise<void> => {
    const settings = await settingsOf();
    if (!settings.stockMails.low) return;
    const seen = new Set<string>();
    for (const l of lines) {
      const id = stockId(l.product, l.variant);
      if (seen.has(id)) continue;
      seen.add(id);
      const row = await one('SELECT quantity FROM shop_stock WHERE id = ?', [id]);
      if (!row) continue;
      const { entry, href } = await productLink(l.product);
      const under = entry?.product?.lowStock ?? settings.stockMails.under;
      const left = Number(row.quantity);
      if (left > under) continue;
      // Told once: the row's key stands for it, so two buyers at once do not both tell.
      try {
        await db.run('INSERT INTO shop_stock_low (id, created_at) VALUES (?, ?)', [id, new Date().toISOString()]);
      } catch {
        continue;
      }
      const site = await store.site();
      await mailTo(await ownerAddress(settings), 'stockLow', site.language, { product: `${l.name}${l.variant ? ` (${l.variant})` : ''}`, left: String(left), under: String(under), link: href }, 'stock-low');
    }
  };
  /**
   * What is left of a product or combination changed by hand or by an order
   * given back: above its number, the owner may be told again; back from
   * none, each buyer who asked is told once, in the order they asked, and
   * their address forgotten.
   */
  const stockRose = async (product: string, variant: string, before: number, now: number): Promise<void> => {
    if (now <= before) return;
    const id = stockId(product, variant);
    const settings = await settingsOf();
    const { name, href, entry } = await productLink(product);
    if (now > (entry?.product?.lowStock ?? settings.stockMails.under)) await db.run('DELETE FROM shop_stock_low WHERE id = ?', [id]);
    if (before > 0 || now <= 0) return;
    const waiting = await db.rows<Row>('SELECT * FROM shop_stock_waits WHERE stock = ? ORDER BY created_at, id', [id]);
    for (const w of waiting) {
      await mailTo(String(w.email), 'stockBack', String(w.language), { product: `${name}${variant ? ` (${variant})` : ''}`, link: href }, 'stock-back');
      await db.run('DELETE FROM shop_stock_waits WHERE id = ?', [String(w.id)]);
    }
  };
  /** How many wait for each combination of a product ('' for the product itself). */
  const waitingFor = async (product: string): Promise<Record<string, number>> =>
    Object.fromEntries((await db.rows<Row>('SELECT variant, COUNT(*) AS n FROM shop_stock_waits WHERE product = ? GROUP BY variant', [product])).map((r) => [String(r.variant), Number(r.n)]));

  // Wishlists of accounts (ADR 0135 d5).
  const wishlistOf = async (visitor: string): Promise<string[]> => {
    const row = visitor ? await one('SELECT items FROM shop_wishlists WHERE id = ?', [visitor]) : null;
    try {
      const items: unknown = row ? JSON.parse(String(row.items)) : [];
      return Array.isArray(items) ? items.filter((x): x is string => typeof x === 'string' && WISHED.test(x)).slice(-WISHLIST_MAX) : [];
    } catch {
      return [];
    }
  };
  const keepWishlist = async (visitor: string, items: string[]): Promise<void> => {
    if (!items.length) await db.run('DELETE FROM shop_wishlists WHERE id = ?', [visitor]);
    else await db.run(db.upsert('shop_wishlists', ['id', 'items', 'updated_at'], ['id'], ['items', 'updated_at']), [visitor, JSON.stringify(items.slice(-WISHLIST_MAX)), new Date().toISOString()]);
  };

  // Carts left behind (ADR 0135 d3, ADR 0153 d3).
  /**
   * How many of the series' e-mails a cart was sent: each sent adds the hash
   * of its link's secret to `token`, so the links of every e-mail work. A row
   * from before ADR 0153 holds one.
   */
  const sentCount = (row: Row): number => String(row.token ?? '').split(' ').filter(Boolean).length;
  /** The series ended without an order (the tick taken away, the cart emptied, the stop link): the address is forgotten now. */
  const endSeries = async (where: string, value: string): Promise<void> => {
    await db.run(`DELETE FROM shop_cart_mails WHERE ${where} = ? AND state = 'waiting'`, [value]);
    await db.run(`UPDATE shop_cart_mails SET email = '', updated_at = ? WHERE ${where} = ? AND state = 'sent'`, [new Date().toISOString(), value]);
  };
  /**
   * What the checkout says of a buyer's cart: they ticked the box (with their
   * address), or took the tick away. Kept only while the owner reminds carts,
   * and once for a cart: a series already begun is not begun again.
   */
  const keepRemind = async (cartKey: string, asked: { remind: boolean; email: string; name: string; language: string }): Promise<void> => {
    if (!cartKey || !(await settingsOf()).carts.on) return;
    const kept = await one('SELECT * FROM shop_cart_mails WHERE cart = ?', [cartKey]);
    const now = new Date().toISOString();
    if (!asked.remind || !asked.email) {
      if (kept) await endSeries('id', String(kept.id));
      return;
    }
    if (kept && kept.state !== 'waiting') return;
    if (kept) await db.run('UPDATE shop_cart_mails SET email = ?, name = ?, language = ?, updated_at = ? WHERE id = ?', [asked.email, asked.name, asked.language, now, String(kept.id)]);
    else await db.run('INSERT INTO shop_cart_mails (id, cart, email, name, language, state, token, created_at, updated_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [crypto.randomUUID(), cartKey, asked.email, asked.name, asked.language, 'waiting', '', now, now, '']);
  };
  /** An order was placed from a cart: one reminded is counted as brought back, by the last e-mail it was sent; one not yet reminded is forgotten. */
  const cartOrdered = async (cartKey: string): Promise<void> => {
    await db.run("DELETE FROM shop_cart_mails WHERE cart = ? AND state = 'waiting'", [cartKey]);
    await db.run("UPDATE shop_cart_mails SET state = 'back', email = '', updated_at = ? WHERE cart = ? AND state = 'sent'", [new Date().toISOString(), cartKey]);
  };
  /**
   * The clock (ADR 0135 d3, ADR 0153 d3): a cart left long enough is sent the
   * series' next e-mail, each once; the address is forgotten after the last,
   * and whatever is a month old is forgotten.
   */
  const remindCarts = async (now: Date): Promise<void> => {
    await db.run('DELETE FROM shop_cart_mails WHERE created_at <= ?', [new Date(now.getTime() - CART_MAIL_DAYS * DAY).toISOString()]);
    const settings = await settingsOf();
    if (!settings.carts.on) return;
    const series = settings.carts.mails;
    const site = await store.site();
    for (const row of await db.rows<Row>("SELECT * FROM shop_cart_mails WHERE state IN ('waiting', 'sent') AND email <> '' ORDER BY created_at LIMIT 50")) {
      const id = String(row.id);
      const count = sentCount(row);
      // The owner made the series shorter since: it is over.
      const mail = series[count];
      if (!mail) {
        await endSeries('id', id);
        continue;
      }
      const kept = await one('SELECT items, updated_at FROM shop_carts WHERE id = ?', [String(row.cart)]);
      const items: unknown = kept ? JSON.parse(String(kept.items)) : null;
      const lines = keptLines(isObject(items) ? items.lines : items);
      // Emptied, or gone: nothing to remind.
      if (!kept || !lines.length) {
        await endSeries('id', id);
        continue;
      }
      if (String(kept.updated_at) > new Date(now.getTime() - mail.hours * 3_600_000).toISOString()) continue;
      const language = languageOf(site, String(row.language));
      const said = wordsFor(language);
      const named: string[] = [];
      for (const l of lines) {
        const line = await resolve(site, settings, l);
        if (line.price !== null) named.push(`${l.quantity} × ${line.name}${l.variant ? ` (${l.variant})` : ''}`);
      }
      if (!named.length) {
        await endSeries('id', id);
        continue;
      }
      // Claimed first: two processes never both send it. The last one forgets the address.
      const token = newSecret();
      const last = count + 1 >= series.length;
      const claimed = await db.changed(`UPDATE shop_cart_mails SET state = 'sent', token = ?, ${last ? "email = ''," : ''} sent_at = ?, updated_at = ? WHERE id = ? AND token = ? AND state IN ('waiting', 'sent')`, [
        [String(row.token ?? ''), hashed(token)].filter(Boolean).join(' '),
        now.toISOString(),
        now.toISOString(),
        id,
        String(row.token ?? ''),
      ]);
      if (claimed !== 1) continue;
      const coupon = mail.coupon ? await couponOf(mail.coupon) : null;
      const base = baseOf(site, null) || site.url;
      const query = language === site.language ? '' : `?l=${encodeURIComponent(language)}`;
      const off = coupon ? (coupon.kind === 'percent' ? `${coupon.value}%` : moneyText(coupon.value, site.business?.currency || 'RON', language)) : '';
      const left = series.length - count - 1;
      await mailTo(
        String(row.email),
        'cartLeft',
        language,
        {
          name: String(row.name) || String(row.email),
          cart: named.join('\n'),
          coupon: coupon && !couponProblem(coupon, Number.MAX_SAFE_INTEGER) ? said.mailCartCoupon.replace('{code}', coupon.code).replace('{off}', off) : '',
          more: series.length === 1 ? said.mailCartOnly : left === 0 ? said.mailCartLast : left === 1 ? said.mailCartOneMore : said.mailCartTwoMore,
          link: `${base}/_/cart/back/${token}${query}`,
          stop: `${base}/_/cart/stop/${token}${query}`,
        },
        'cart-left',
      );
    }
  };

  // Stock.
  /**
   * Takes what an order holds from the stock, all of it or nothing: each
   * product counted is taken only while enough is left, so two buyers never
   * take the last one both. The name of what ran short, or null.
   */
  const take = async (lines: CartLine[]): Promise<{ short: string | null; crossed: boolean; backordered: Map<string, number> }> => {
    const wanted = new Map<string, { quantity: number; name: string; product: string; variant: string; backorders: boolean }>();
    for (const l of lines) {
      if (l.left === null) continue;
      const id = stockId(l.product, l.variant);
      const was = wanted.get(id);
      wanted.set(id, { quantity: (was?.quantity ?? 0) + l.quantity, name: l.name, product: l.product, variant: l.variant, backorders: !!l.backorders });
    }
    const taken: [string, number][] = [];
    const backordered = new Map<string, number>();
    let crossed = false;
    for (const [id, want] of wanted) {
      // Ordered on backorder (ADR 0151 d2): taken whatever is left, the stock going below nought by what is owed.
      const sql = want.backorders ? 'UPDATE shop_stock SET quantity = quantity - ? WHERE id = ?' : 'UPDATE shop_stock SET quantity = quantity - ? WHERE id = ? AND quantity >= ?';
      if ((await db.changed(sql, want.backorders ? [want.quantity, id] : [want.quantity, id, want.quantity])) !== 1) {
        for (const [back, quantity] of taken) await db.run('UPDATE shop_stock SET quantity = quantity + ? WHERE id = ?', [quantity, back]);
        return { short: want.name, crossed: false, backordered: new Map() };
      }
      taken.push([id, want.quantity]);
      const after = Number((await one('SELECT quantity FROM shop_stock WHERE id = ?', [id]))?.quantity ?? 0);
      const before = after + want.quantity;
      if (after <= 0 && before > 0) crossed = true;
      const owed = want.quantity - Math.max(0, Math.min(want.quantity, before));
      if (owed > 0) backordered.set(id, owed);
    }
    return { short: null, crossed, backordered };
  };
  /** Gives back what a cancelled order took; a product that comes back is said on its page again. */
  const giveBack = async (order: Order, only?: Refund['lines']): Promise<void> => {
    let crossed = false;
    const lines = only ? only.map((x) => ({ ...order.data.lines[x.index]!, quantity: x.quantity })) : order.data.lines;
    for (const l of lines) {
      if (!l.product) continue;
      const id = stockId(l.product, l.variant);
      const row = await one('SELECT quantity FROM shop_stock WHERE id = ?', [id]);
      // Only what is still counted: a product whose stock the owner stopped counting has nothing to give back to.
      if (!row) continue;
      await db.run('UPDATE shop_stock SET quantity = quantity + ? WHERE id = ?', [l.quantity, id]);
      if (Number(row.quantity) <= 0 && Number(row.quantity) + l.quantity > 0) crossed = true;
      // Back above its number, or back at all (ADR 0135 d4).
      await stockRose(l.product, l.variant, Number(row.quantity), Number(row.quantity) + l.quantity).catch(() => undefined);
    }
    if (crossed) await store.touch();
  };

  // Orders.
  const orderBy = async (column: 'id' | 'secret', value: string): Promise<Order | null> => {
    if (!value || value.length > 100) return null;
    const row = await one(`SELECT * FROM shop_orders WHERE ${column} = ?`, [value]);
    return row ? asOrder(row) : null;
  };
  /** Where an order's link leads: the site's own address, or the one asked. */
  const baseOf = (site: Site, url: URL | null): string => {
    try {
      const own = new URL(site.url);
      if (own.protocol === 'https:' || own.protocol === 'http:') return own.origin;
    } catch {
      // No address set: the one asked.
    }
    return url?.origin ?? '';
  };
  const orderLink = (site: Site, url: URL | null, order: Order): string => `${baseOf(site, url)}/_/order/${order.secret}${order.language === site.language ? '' : `?l=${encodeURIComponent(order.language)}`}`;
  /** A message about an order, in the owner's words where they gave them, in the order's language. */
  const tell = async (to: string, what: TemplateName, order: Order, link: string, more: OrderValues = {}): Promise<void> => {
    if (!to) return;
    const site = await store.site();
    const money = (n: number): string => moneyText(n, order.data.currency, order.language);
    const values: { name: string; link: string; site: string } & OrderValues = {
      name: order.data.buyer.name,
      link,
      site: site.name,
      number: String(order.number),
      total: money(order.data.totals.total),
      order: orderText(order),
      tracking: order.data.tracking,
      ...more,
    };
    const message = renderTemplate(normalizeTemplates(await store.mailTemplates()), what, order.language, values);
    await mails.queue(to, `order-${what.slice(5).toLowerCase()}`, message);
  };
  /** Where each new order is told: the address the owner gave, or the owner's own. */
  /**
   * A text message about an order (ADR 0153 d2), when the owner turned that
   * one on and a text-message extension is on: to the buyer only when they
   * ticked the box at checkout, or to the owner's own number. Never undoes
   * what was done: a message not sent is in the site's log.
   */
  const textAbout = async (order: Order, what: 'paid' | 'sent' | 'ready' | 'owner', link: string): Promise<void> => {
    const texting = textingOf();
    if (!texting) return;
    const settings = await settingsOf();
    if (!settings.texts[what] || (what !== 'owner' && !order.data.texts)) return;
    const site = await store.site();
    const language = what === 'owner' ? site.language : order.language;
    const said = wordsFor(language);
    const words = { paid: said.textOrderPaid, sent: said.textOrderSent, ready: said.textOrderReady, owner: said.textOrderNew }[what];
    const values: Record<string, string> = { site: site.name, number: String(order.number), tracking: order.data.tracking || '-', address: order.data.shipping.pickup, link };
    const text = words.replace(/\{(site|number|tracking|address|link)\}/g, (_whole, k: string) => values[k] as string);
    // The buyer's number in international form, read in their country, else the site's.
    const to = what === 'owner' ? 'owner' : cleanNumber(order.data.buyer.phone, callingCode(order.data.buyer.country || countryOf(site.business?.country)));
    if (!to) return;
    await texting.send({ to, text, what: what === 'owner' ? 'order.new' : `order.${what}`, language, from: 'shop' }).catch(() => undefined);
  };

  const ownerAddress = async (settings: ShopSettings): Promise<string> => settings.notify || ((await store.users()).find((u) => u.role === 'owner' && u.active)?.email ?? '');

  /**
   * Places an order: its number follows the last. Two orders placed at once
   * cannot both take one number, which the database keeps unique; the second
   * takes the next.
   */
  const place = async (data: OrderData, email: string, visitorId: string, language: string, state: OrderState): Promise<Order> => {
    for (let attempt = 0; ; attempt++) {
      const last = Number((await one('SELECT MAX(number) AS n FROM shop_orders', []))?.n ?? 0);
      const now = new Date().toISOString();
      const order: Order = { id: crypto.randomUUID(), number: last + 1, secret: newSecret(), state, email, visitorId, language, total: data.totals.total, createdAt: now, updatedAt: now, data };
      try {
        await db.run('INSERT INTO shop_orders (id, number, secret, state, email, visitor_id, language, total, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          order.id,
          order.number,
          order.secret,
          order.state,
          email,
          visitorId,
          language,
          order.total,
          JSON.stringify(data),
          now,
          now,
        ]);
        return order;
      } catch (error) {
        if (attempt >= 5) throw error;
      }
    }
  };

  /** Lines with days free (ADR 0151 d4) cost nothing now: their price is what the first renewal asks. */
  const freeFirst = <L extends { price: number; trial?: number }>(lines: L[]): L[] => lines.map((l) => (l.trial ? { ...l, price: 0 } : l));
  /** How many of a line were ordered past its stock (ADR 0151 d2), once for each stock. */
  const owedOf = (l: { product: string; variant: string }, owed: Map<string, number>): number => owed.get(stockId(l.product, l.variant)) ?? 0;
  /**
   * Whether a buyer already had days free for a product (ADR 0151 d4): an
   * order of theirs, by address or account, with such a line that was not
   * cancelled.
   */
  const hadTrial = async (product: string, email: string, visitor: string, phone = ''): Promise<boolean> =>
    (await ordersOfBuyer(email, visitor, phone, '%"trial":%', (data) => data.lines.some((l) => l.product === product && !!l.trial))) > 0;

  /** Whether a buyer has used a coupon as often as it lets one buyer (ADR 0154 d1); never, for one with no such limit. */
  const usedByBuyer = async (coupon: Pick<Coupon, 'code' | 'perBuyer'>, email: string, visitor: string, phone: string): Promise<boolean> =>
    !!coupon.perBuyer && (await ordersOfBuyer(email, visitor, phone, `%"coupon":"${coupon.code}"%`, (data) => (data.totals.coupon === coupon.code && !data.restOf) || data.deposit?.coupon?.code === coupon.code)) >= coupon.perBuyer;

  /**
   * How many orders of one buyer, not cancelled, `which` picks (ADR 0151 d4,
   * ADR 0154 d3): told apart by their account, by their mailbox (an address
   * with a `+tag` or Gmail's dots is the same one) and by their phone, so a
   * visitor who is not signed in is not new again with a second spelling.
   */
  async function ordersOfBuyer(email: string, visitor: string, phone: string, like: string, which: (data: OrderData) => boolean): Promise<number> {
    const box = email ? sameMailbox(email) : '';
    const tel = phone ? samePhone(phone) : '';
    if (!box && !visitor && !tel) return 0;
    // Only orders that hold what is asked after (`like`) are read; the buyer is told apart here, as a phone is kept as typed.
    const rows = await db.rows<Row>("SELECT email, visitor_id, data FROM shop_orders WHERE state <> 'cancelled' AND data LIKE ? ORDER BY number DESC LIMIT 5000", [like]);
    let n = 0;
    for (const r of rows) {
      const data = JSON.parse(String(r.data)) as OrderData;
      const same = (visitor !== '' && String(r.visitor_id) === visitor) || (box !== '' && sameMailbox(String(r.email)) === box) || (tel !== '' && samePhone(data.buyer?.phone ?? '') === tel);
      if (same && which(data)) n++;
    }
    return n;
  }

  /** When the planned sales must be looked at again (ADR 0151 d1, ADR 0154 d2): 0 before the first look of this process. */
  let saleLook = 0;
  /** What each planned sale's state was at the last look, by product. */
  const saleStates = new Map<string, string>();
  /**
   * At the next start or end of a planned sale, and every five minutes for
   * those saved meanwhile (ADR 0151 d1, ADR 0154 d2): when a published
   * product's sale started or ended since the last look, the site is said
   * to have changed, and the build draws again the pages whose key carries
   * that sale's state. The first look of a process says so for any planned
   * sale, as its start or end may have passed unseen.
   */
  async function saleChores(now: Date): Promise<void> {
    if (saleLook && now.getTime() < saleLook) return;
    const first = saleLook === 0;
    let next = now.getTime() + 5 * 60_000;
    let changed = false;
    const seen = new Set<string>();
    for (const type of (await store.site()).types.filter((t) => t.sells)) {
      for (const post of await store.publishedEntries(type.id)) {
        const p = post.product;
        if (!p || (!p.saleFrom && !p.saleUntil)) continue;
        const key = `${type.id}/${post.slug}`;
        seen.add(key);
        const state = saleState(p, now);
        if (first || (saleStates.has(key) && saleStates.get(key) !== state)) changed = true;
        saleStates.set(key, state);
        const ahead = saleNext(p, now);
        if (ahead !== null) next = Math.min(next, ahead);
      }
    }
    for (const key of [...saleStates.keys()]) if (!seen.has(key)) saleStates.delete(key);
    saleLook = next;
    if (changed) await store.touch();
  }

  /** The language a page is drawn in: the one asked for when the site has it, otherwise the site's. */
  const languageOf = (site: Site, asked: string): string => ([site.language, ...site.languages].includes(asked) ? asked : site.language);

  async function fetch(request: Request, url: URL, deps: ShopDeps): Promise<Response> {
    const route = url.pathname.replace(/\/+$/, '');
    // A picture of a review shown on a product's page (ADR 0135 d7).
    const picture = /^\/_\/review-picture\/([A-Za-z0-9_-]{10,40})$/.exec(route);
    if (picture) return request.method === 'GET' || request.method === 'HEAD' ? pictureOf(picture[1] as string, true) : plain('not found', 404);
    const visit = await visitOf(request, url, deps, route);
    if (visit instanceof Response) return visit;
    const aside = await asidePages(visit);
    if (aside) return aside;
    if (route === '/_/cart') return cartPage(visit);
    if (route === '/_/checkout') return checkoutPage(visit);
    return orderPage(visit);
  }

  /**
   * What every page of the shop's own reads first: the form sent (refused
   * from another site), the language, the frame, the currency, the cart, and
   * the helpers that draw and answer. A response when the request ends here.
   */
  async function visitOf(request: Request, url: URL, deps: ShopDeps, route: string) {
    const site = await store.site();
    const settings = await settingsOf();
    const post = request.method === 'POST';
    let fields = new URLSearchParams();
    /** Pictures sent with a review (ADR 0135 d7): only a review's form is sent as files. */
    const pictures: Uint8Array[] = [];
    let tooLarge = false;
    if (post) {
      // A form of another site cannot send here (the cookie is SameSite=Lax), and a browser that says where a form came from is believed.
      const origin = request.headers.get('origin');
      if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== 'null' && new URL(origin).host !== url.host)) return plain('a form of another site', 403);
      if (/\/review$/.test(route) && /^multipart\/form-data/i.test(request.headers.get('content-type') ?? '')) {
        const form = await formAtMost(request, REVIEW_PICTURES * REVIEW_PICTURE_BYTES + 65_536);
        if (!form) return plain('too large, or not a form', 413);
        for (const [name, value] of form) {
          if (typeof value === 'string') fields.append(name, value.slice(0, 16_384));
          else if (name === 'pictures' && value.size > 0) {
            if (value.size > REVIEW_PICTURE_BYTES || pictures.length >= REVIEW_PICTURES) tooLarge = true;
            else pictures.push(new Uint8Array(await value.arrayBuffer()));
          }
        }
      } else {
        const sent = await textAtMost(request, 16_384);
        if (sent === null) return plain('too large', 413);
        fields = new URLSearchParams(sent);
      }
    } else if (request.method !== 'GET' && request.method !== 'HEAD') return plain('not found', 404);
    const field = (name: string, max = 200): string => (fields.get(name) ?? '').slice(0, max).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
    const language = languageOf(site, url.searchParams.get('l') ?? field('language', 20) ?? '');
    const query = language === site.language ? '' : `?l=${encodeURIComponent(language)}`;
    const said = wordsFor(language);
    // The page of the site this is (ADR 0089 d5), drawn as the owner designed it.
    const which = route === '/_/cart' ? 'cart' : route === '/_/checkout' ? 'checkout' : 'order';
    const frame = await deps.frame(language, which);
    if (frame === null) return plain('nothing is published yet', 404);
    // The buyer's currency (ADR 0134 d3): chosen with the switcher, else their language's, else the main one.
    const mainCurrency = site.business?.currency || 'RON';
    const chosenCurrency = buyerCurrency(mainCurrency, settings.currencies, language, cookieOf(request, CURRENCY_COOKIE));
    const other: ShopCurrency | null = chosenCurrency === mainCurrency ? null : (settings.currencies.find((c) => c.code === chosenCurrency) ?? null);
    const currency = other?.code ?? mainCurrency;
    /** A sum of the main currency in the buyer's (delivery, a coupon): converted at the frozen rate, to the cent. */
    const inCurrency = (n: number): number => (other ? convert(n, { ...other, rounding: 'none' }) : n);
    const money = (n: number): string => moneyText(n, currency, language);
    const cardRates = await ratesOf(settings);
    /** What a gift card pays of these totals (ADR 0135 d2): what it holds in this currency, never more than the total. */
    const withCard = (totals: Totals, card: GiftCard | null): Totals => {
      const can = card ? cardIn(card.balance, card.currency, currency, cardRates) : null;
      const amount = card && can ? Math.min(can, totals.total) : 0;
      return card && amount > 0 ? { ...totals, card: { last4: card.last4, amount } } : totals;
    };
    // The country a buyer is first offered (ADR 0122 d6): the seller's, or the business's.
    const homeCountry = settings.seller.country || countryOf(site.business?.country);
    /**
     * The lines, the way to deliver and delivery's rate as VAT is charged to a
     * country (ADR 0134 d5): as at home; at that country's rates (OSS), each
     * price with VAT the same; or without VAT (reverse charge), each price
     * without the VAT it held.
     */
    const taxedTo = <L extends { price: number; rate: number }>(lines: L[], method: ShippingMethod | null, rule: VatRule, country: string): { lines: L[]; method: ShippingMethod | null; shippingRate?: number } => {
      if (rule === 'oss') return { lines: lines.map((l) => ({ ...l, rate: rateThere(l.rate, homeCountry, country) })), method, shippingRate: EU_VAT[country]?.standard };
      if (rule === 'reverse') {
        const first = settings.rates[0] ?? 0;
        const net = (n: number, rate: number): number => n - vatIn(n, rate);
        return {
          lines: lines.map((l) => ({ ...l, price: net(l.price, l.rate), rate: 0 })),
          method: method && { ...method, price: net(method.price, first), free: method.free === null ? null : net(method.free, first) },
          shippingRate: 0,
        };
      }
      return { lines, method };
    };
    const taxNote = (rule: VatRule, country: string, number = ''): string =>
      rule === 'oss' ? said.cartVatThere.replace('{country}', countryName(country, language)) : rule === 'reverse' ? said.checkoutReverse.replace('{number}', number) : '';
    // A buyer's country decides the VAT when the shop is registered for OSS (ADR 0134 d5): asked in the cart, as for zones.
    const asksCountry = settings.vat && settings.oss && inEu(homeCountry);
    const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
    const cookie = (secret: string, seconds: number): string => `${CART_COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
    const draw = (title: string, inside: string, notice?: Notice, status = 200, headers: Record<string, string> = {}): Response => {
      let page = framed(frame, title, inside, notice, 'shop');
      // What needs the site's script here (the wishlist, the checkout's box, ADR 0135) has it, whatever the frame holds.
      if (needsSiteScript(inside) && !page.includes(`src="${SITE_SCRIPT_PATH}"`)) page = page.replace('</head>', `<script src="${SITE_SCRIPT_PATH}" defer></script>\n</head>`);
      return new Response(page, {
        status,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'private, no-store',
          ...deps.headers,
          // A page with something to tell the services frames the site's own `/_/measure`, and nothing else new (ADR 0156 d4).
          ...(inside.includes(' data-measure-event="') && deps.headers['content-security-policy'] ? { 'content-security-policy': deps.headers['content-security-policy'].replace('frame-src ', "frame-src 'self' ") } : {}),
          ...headers,
        },
      });
    };
    /** What a page tells the services a visitor agreed to (ADR 0156 d3): products and amounts, never whose; '' while none is on. */
    const measured = (event: MeasureEvent['event'], lines: { product: string; name: string; price: number | null; quantity: number }[], total: number, code: string, id?: string): string =>
      measures(site.services) ? measureMark({ event, ...(id ? { id } : {}), value: total / 100, currency: code, items: lines.filter((l) => l.quantity > 0).map((l) => ({ id: l.product, name: l.name, price: (l.price ?? 0) / 100, quantity: l.quantity })) }) : '';
    /** Where a form leads: a page of the shop, with what was done said there. */
    const to = (path: string, saidKey = '', headers: Record<string, string | string[]> = {}): Response => {
      const params = new URLSearchParams();
      if (language !== site.language) params.set('l', language);
      if (saidKey) params.set('said', saidKey);
      const search = params.toString();
      const sent = new Headers({ location: `${path}${search ? `?${search}` : ''}`, 'cache-control': 'no-store' });
      for (const [name, value] of Object.entries(headers)) for (const one of Array.isArray(value) ? value : [value]) sent.append(name, one);
      return new Response(null, { status: 303, headers: sent });
    };
    /** The count beside the cart in the header (ADR 0117 d4): readable by the page's script, and nothing else. */
    const counted = (count: number): string =>
      `${CART_COUNT_COOKIE}=${count > 0 ? Math.min(count, 999) : ''}; Path=/; SameSite=Lax; Max-Age=${count > 0 ? CART_DAYS * 86_400 : 0}${secure ? '; Secure' : ''}`;
    const secret = cookieOf(request, CART_COOKIE);
    const cart = await cartOf(secret);
    /**
     * The wishlist's page (ADR 0135 d5): each product with its price and
     * whether it is left, a button to put it in the cart (or choose its
     * combination on its page), "E-mail me when it's back" for what is sold
     * out, and the heart to take it off. `from` says where the list is kept:
     * the account's, or the browser's, which its script sends to be drawn.
     */
    const wishlistPart = async (items: string[], from: 'account' | 'local', synced: boolean): Promise<string> => {
      const rows: string[] = [];
      for (const product of items) {
        const [typeId, ...rest] = product.split('/');
        const slug = rest.join('/');
        const type = site.types.find((t) => t.id === typeId && t.sells);
        const entry = type ? await store.publishedEntry(type.id, slug).catch(() => null) : null;
        const p = entry?.product;
        if (!type || !entry || !p) continue;
        const keys = p.options.length ? combinations(p.options) : [''];
        const priced = keys.map((key) => ({ key, price: paid(priceIn(p, key, other)) })).filter((k): k is { key: string; price: number } => k.price !== null);
        const counted = p.counted ? await left(product) : null;
        const leftOf = (key: string): boolean => !counted || (counted[key] ?? 0) > 0;
        const any = priced.some((k) => leftOf(k.key)) || (p.giftCard === true && !!p.giftOwn);
        const lowest = priced.length ? Math.min(...priced.map((k) => k.price)) : null;
        const href = entryPath(type, slug);
        const choose = p.options.length > 0 || !!p.giftCard;
        const price = lowest === null ? '' : choose && new Set(priced.map((k) => k.price)).size > 1 ? said.shopFrom.replace('{price}', money(lowest)) : money(lowest);
        const buy = !any
          ? ''
          : choose
            ? `<a class="button button-quiet" href="${escape(href)}">${escape(said.shopChoose)}…</a>`
            : `<form method="post" action="/_/cart${query}"><input type="hidden" name="product" value="${escape(product)}"><button class="button" type="submit">${escape(said.shopBuy)}</button></form>`;
        const sold = counted && !p.options.length && !leftOf('') && settings.stockMails.back ? backForm(product, '') : '';
        rows.push(
          `<li class="wishlist-item" data-wish-row="${escape(product)}"><p><a href="${escape(href)}"><strong>${escape(entry.title)}</strong></a> ${price ? `<span class="post-price">${escape(price)}</span>` : ''}${p.counted ? ` <small data-wish-left="${any ? 'yes' : 'no'}">${escape(any ? said.shopInStock : said.shopOutOfStock)}</small>` : ''}</p>` +
            `<div class="wishlist-do">${buy}<button type="button" class="wish" data-wish="${escape(product)}" aria-pressed="true" hidden>${escape(said.wishlistRemove)}</button></div>${sold}</li>`,
        );
      }
      const kept = from === 'account' ? ` data-wishlist-kept="${escape(JSON.stringify(items))}"` : '';
      return (
        `<div class="wishlist" data-wishlist="${from}"${synced ? ' data-wishlist-synced' : ''}${kept}>` +
        (rows.length ? `<ul class="wishlist-items">${rows.join('')}</ul>` : `<p class="lead" data-wishlist-empty>${escape(said.wishlistEmpty)}</p>`) +
        `<form method="post" action="/_/wishlist${query}" data-wishlist-sync hidden><input type="hidden" name="items"><input type="hidden" name="removed"></form></div>`
      );
    };
    /** "E-mail me when it's back" for one product or combination sold out (ADR 0135 d4). */
    const backForm = (product: string, variant: string): string => {
      const id = `back-${hashed(`${product}#${variant}`).slice(0, 8)}`;
      return (
        `<form class="form stock-back" method="post" action="/_/stock${query}" accept-charset="utf-8"><input type="hidden" name="product" value="${escape(product)}"><input type="hidden" name="variant" value="${escape(variant)}">` +
        `<p class="form-field"><label for="${id}">${escape(said.stockBackAsk)}</label><input id="${id}" name="email" type="email" maxlength="254" autocomplete="email" required placeholder="${escape(said.stockBackEmail)}"> <button class="button button-quiet" type="submit">${escape(said.stockBackSend)}</button></p></form>`
      );
    };
    /** The ways to deliver: the shop's own, then what the extensions offer for these lines (ADR 0076 d4.1), asked once a request. */
    // Where the order goes (ADR 0134 d4): the cart asks it first when the shop delivers by zone; the shop's ways and their prices follow it.
    const zoned = settings.zones.length > 0;
    const delivery: { offered: ShippingMethod[]; shipTo: string } = { offered: [], shipTo: cart?.country || homeCountry };
    const own = (): ShippingMethod[] =>
      methodsTo(settings, delivery.shipTo).map((m) => (other ? { ...m, price: inCurrency(m.price), free: m.free === null ? null : inCurrency(m.free) } : m));
    const methodOf = (id: string): ShippingMethod | null => own().find((m) => m.id === id) ?? delivery.offered.find((m) => m.id === id) ?? null;
    const ask = async (lines: (CartLine & { price: number })[], address: { street: string; town: string; county: string; postcode: string } | null): Promise<ShippingMethod[]> => {
      if (!deps.providers || !lines.length) return (delivery.offered = []);
      // An extension is asked in the main currency, and its prices are converted (ADR 0134 d1): a courier's price list is in one.
      const mainOf = (l: CartLine & { price: number }): number => l.main ?? l.price;
      const subtotal = lines.reduce((sum, l) => sum + mainOf(l) * l.quantity, 0);
      delivery.offered = await deps.providers
        .deliveries({ lines: lines.map((l) => ({ product: l.product, variant: l.variant, name: l.name, sku: l.sku, weight: l.weight, price: mainOf(l), quantity: l.quantity })), subtotal, weight: lines.reduce((sum, l) => sum + l.weight * l.quantity, 0), currency: mainCurrency, address }, language)
        .catch(() => []);
      if (other) delivery.offered = delivery.offered.map((m) => ({ ...m, price: inCurrency(m.price), free: m.free === null ? null : inCurrency(m.free) }));
      return delivery.offered;
    };
    /** Which way to deliver a cart is on: the one kept, or the only one there is. */
    const methodsAll = (): ShippingMethod[] => [...own(), ...delivery.offered];
    const nowhere = (country: string): string => said.cartNoDelivery.replace('{country}', countryName(country, language));

    const bought = (lines: CartLine[]) => lines.filter((l): l is CartLine & { price: number } => l.price !== null);
    /**
     * The cart's lines as they can be bought now, each lowered to what is
     * left, and its coupon when it is taken from them. Saved when something
     * changed: a coupon that ended or was used up is taken off; one under its
     * smallest order stays, and is said.
     */
    const current = async (): Promise<{ lines: CartLine[]; notices: string[]; coupon: Coupon | null; card: GiftCard | null }> => {
      if (!cart) return { lines: [], notices: [], coupon: null, card: null };
      const lines: CartLine[] = [];
      const notices: string[] = [];
      let changed = false;
      for (const kept of cart.lines) {
        const line = await resolve(site, settings, kept, other);
        // Ordered past its stock (ADR 0151 d2): kept whole, and said under the line.
        if (line.left !== null && !line.backorders && line.quantity > line.left && line.price !== null) {
          changed = true;
          if (line.left === 0) {
            notices.push(`${line.name}: ${said.shopOutOfStock}`);
            continue;
          }
          notices.push(`${line.name}: ${said.cartFewer.replace('{count}', String(line.left))}`);
          line.quantity = line.left;
        }
        lines.push(line);
      }
      let coupon: Coupon | null = null;
      let code = cart.coupon;
      if (code) {
        const subtotal = bought(lines).filter((l) => !l.giftCard).reduce((sum, l) => sum + l.price * l.quantity, 0);
        const found = await couponOf(code);
        // A coupon's sums are in the main currency: in the buyer's, converted (ADR 0134 d1).
        const kept = found && other ? { ...found, value: found.kind === 'amount' ? inCurrency(found.value) : found.value, minimum: found.minimum === null ? null : inCurrency(found.minimum) } : found;
        const problem = kept ? couponProblem(kept, subtotal) : 'ended';
        if (problem === 'minimum') notices.push(said.cartCouponMinimum.replace('{code}', code).replace('{sum}', money(kept?.minimum ?? 0)));
        else if (problem) {
          notices.push(said.cartCouponGone.replace('{code}', code));
          code = '';
          changed = true;
        } else coupon = kept;
        // Limited to some products (ADR 0151 d3): each line says whether it is taken off; none, and the cart says so.
        if (coupon && couponLimited(coupon)) {
          for (const l of lines) if (!l.giftCard) l.off = couponTakes(coupon, l.product, l.categories ?? [], l.onSale === true);
          if (!coupon.free && !lines.some((l) => l.off)) notices.push(said.cartCouponNothing.replace('{code}', code));
        }
      }
      // A gift card applied (ADR 0135 d2): taken off when it no longer pays, or not in this currency.
      let card: GiftCard | null = null;
      let cardKey = cart.card;
      if (cardKey) {
        const found = await cardBy(cardKey);
        if (cardPays(found) && cardIn(found.balance, found.currency, currency, cardRates) !== null) card = found;
        else {
          notices.push(said.cartGiftCardGone.replace('{last4}', found?.last4 ?? ''));
          cardKey = '';
          changed = true;
        }
      }
      if (changed) await keepCart(secret, lines.map(({ product, variant, quantity, amount, to }) => ({ product, variant, quantity, ...(amount ? { amount } : {}), ...(to ? { to } : {}) })), cart.shipping, code, cart.country, cardKey);
      return { lines, notices, coupon, card };
    };
    /** The coupon's own form, under the cart's lines (ADR 0065 d8): a code to apply, or the one applied to take off. */
    const couponForm = (code: string): string =>
      `<form class="form cart-coupon" method="post" action="/_/cart${query}" accept-charset="utf-8">` +
      (code
        ? `<p>${escape(said.cartCouponOff.replace('{code}', code))} <button class="button button-quiet" type="submit" name="coupon" value="" data-cart-uncoupon>${escape(said.cartCouponRemove)}</button></p>`
        : `<p class="form-field"><label for="cart-coupon">${escape(said.cartCoupon)}</label><input id="cart-coupon" name="coupon" maxlength="40" autocomplete="off" autocapitalize="characters"> <button class="button button-quiet" type="submit" data-cart-coupon>${escape(said.cartCouponApply)}</button></p>`) +
      `</form>`;

    /** A gift card's own form, beside the coupon's (ADR 0135 d2): a code to use, or the one used to take off. */
    const cardForm = (card: GiftCard | null): string =>
      `<form class="form cart-coupon cart-gift-card" method="post" action="/_/cart${query}" accept-charset="utf-8">` +
      (card
        ? `<p>${escape(said.cartGiftCardOn.replace('{last4}', card.last4))} <button class="button button-quiet" type="submit" name="card" value="" data-cart-uncard>${escape(said.cartCouponRemove)}</button></p>`
        : `<p class="form-field"><label for="cart-card">${escape(said.cartGiftCard)}</label><input id="cart-card" name="card" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false"> <button class="button button-quiet" type="submit" data-cart-card>${escape(said.cartCouponApply)}</button></p>`) +
      `</form>`;
    return { request, url, deps, route, delivery, site, settings, post, fields, pictures, tooLarge, field, language, query, said, which, frame, mainCurrency, chosenCurrency, other, currency, inCurrency, money, cardRates, withCard, homeCountry, taxedTo, taxNote, asksCountry, secure, cookie, draw, measured, to, counted, secret, cart, wishlistPart, backForm, zoned, own, methodOf, ask, methodsAll, nowhere, bought, current, couponForm, cardForm };
  }
  /** One request to a page of the shop, read by `visitOf`. */
  type Visit = Exclude<Awaited<ReturnType<typeof visitOf>>, Response>;

  /** The checkout's box, a reminder's links, "E-mail me when it's back" and the wishlist. Null for the other pages. */
  async function asidePages(visit: Visit): Promise<Response | null> {
    const { request, url, deps, route, settings, post, fields, field, language, said, which, cookie, draw, to, counted, secret, cart, wishlistPart, own } = visit;
    // The checkout's box (ADR 0135 d3), said by the page's script as soon as it is ticked or taken away.
    if (route === '/_/checkout/remind') {
      if (!post) return plain('not found', 404);
      if (cart) await keepRemind(hashed(secret), { remind: field('remind', 3) === 'yes', email: cleanEmail(field('email', 254)), name: field('name', 120), language });
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }
    // The links in a cart's reminder (ADR 0135 d3): the cart filled again in this browser, or the reminder forgotten.
    const reminded = /^\/_\/cart\/(back|stop)\/([A-Za-z0-9_-]{20,100})$/.exec(route);
    if (reminded) {
      // Each e-mail of the series has its own link (ADR 0153 d3): its hash is one of the row's, which are 64 hex digits apart.
      const row = await one("SELECT * FROM shop_cart_mails WHERE token LIKE ? AND state IN ('sent', 'back', 'stopped')", [`%${hashed(reminded[2] as string)}%`]);
      const home = `<p><a href="/">${escape(said.cartBack)}</a></p>`;
      if (reminded[1] === 'stop') {
        if (row) await db.run("UPDATE shop_cart_mails SET state = 'stopped', email = '', updated_at = ? WHERE id = ? AND state = 'sent'", [new Date().toISOString(), String(row.id)]);
        return draw(said.cart, `<p class="lead" data-cart-stopped>${escape(said.cartStopped)}</p>${home}`);
      }
      const kept = row && row.state !== 'stopped' ? await one('SELECT items, shipping FROM shop_carts WHERE id = ?', [String(row.cart)]) : null;
      if (!row || !kept) return draw(said.cart, `<p class="lead" data-cart-gone>${escape(said.cartReturnedGone)}</p>${home}`, undefined, 404);
      const items: unknown = JSON.parse(String(kept.items));
      const was = isObject(items) ? items : { lines: items };
      const lines = keptLines(was.lines);
      // The coupon of the last e-mail the cart was sent, when it has one; else the one the cart had.
      const offered = settings.carts.mails[Math.min(sentCount(row), settings.carts.mails.length) - 1]?.coupon ?? '';
      const offer = offered && (await couponOf(offered)) ? offered : couponCode(was.coupon);
      const fresh = newSecret();
      await keepCart(fresh, lines, String(kept.shipping), offer, countryOf(was.country));
      await db.run('DELETE FROM shop_carts WHERE id = ?', [String(row.cart)]);
      await db.run('UPDATE shop_cart_mails SET cart = ?, updated_at = ? WHERE id = ?', [hashed(fresh), new Date().toISOString(), String(row.id)]);
      return to('/_/cart', 'back', { 'set-cookie': [cookie(fresh, CART_DAYS * 86_400), counted(lines.reduce((sum, l) => sum + l.quantity, 0))] });
    }
    // "E-mail me when it's back" (ADR 0135 d4): an address kept for one product or combination sold out, once.
    if (route === '/_/stock') {
      if (!post || !settings.stockMails.back) return plain('not found', 404);
      const product = field('product', 300);
      const variant = field('variant', 300);
      const email = cleanEmail(field('email', 254));
      const { name, href } = await productLink(product);
      const back = `<p><a href="${escape(href)}">${escape(name)}</a></p>`;
      const row = WISHED.test(product) ? await one('SELECT quantity FROM shop_stock WHERE id = ?', [stockId(product, variant)]) : null;
      if (!row) return draw(said.stockBackTitle, back, { text: said.stockBackNot, failed: true }, 404);
      if (Number(row.quantity) > 0) return draw(said.stockBackTitle, back, { text: said.stockBackThere.replace('{name}', name) });
      if (!email) return draw(said.stockBackTitle, back, { text: said.stockBackBad, failed: true }, 400);
      if (Number((await one('SELECT COUNT(*) AS n FROM shop_stock_waits WHERE stock = ?', [stockId(product, variant)]))?.n ?? 0) < WAITS_MAX) {
        try {
          await db.run('INSERT INTO shop_stock_waits (id, stock, product, variant, email, language, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [hashed(`${stockId(product, variant)}|${email}`).slice(0, 40), stockId(product, variant), product, variant, email, language, new Date().toISOString()]);
        } catch {
          // Asked already: once is enough.
        }
      }
      return draw(said.stockBackTitle, back, { text: said.stockBackKept.replace('{email}', email).replace('{name}', name) });
    }
    // The wishlist (ADR 0135 d5).
    if (route === '/_/wishlist') {
      if (!settings.wishlist) return plain('not found', 404);
      const me = await deps.visitor(request);
      const listed = (raw: string): string[] => [...new Set(raw.split(/[\s,]+/).filter((x) => WISHED.test(x)))].slice(-WISHLIST_MAX);
      if (post) {
        const items = listed(fields.get('items') ?? '');
        const removed = listed(fields.get('removed') ?? '');
        // Signed in: what the browser kept joins the account's, less what was taken off since.
        if (me) {
          const had = await wishlistOf(me.id);
          await keepWishlist(me.id, [...had, ...items.filter((x) => !had.includes(x))].filter((x) => !removed.includes(x)));
          return to('/_/wishlist', 'synced');
        }
        return draw(said.wishlist, await wishlistPart(items, 'local', true));
      }
      if (me) return draw(said.wishlist, await wishlistPart(await wishlistOf(me.id), 'account', url.searchParams.get('said') === 'synced'));
      return draw(said.wishlist, await wishlistPart([], 'local', false));
    }
    return null;
  }

  /** The cart (ADR 0065): lines changed, a coupon or a gift card, the country and the way to deliver. */
  async function cartPage(visit: Visit): Promise<Response> {
    const { url, delivery, site, settings, post, fields, field, language, query, said, other, currency, money, cardRates, withCard, homeCountry, taxedTo, taxNote, asksCountry, cookie, draw, to, counted, secret, cart, zoned, own, methodOf, ask, methodsAll, nowhere, bought, current, couponForm, cardForm } = visit;
    if (post) {
      const lines = [...(cart?.lines ?? [])];
      let shipping = cart?.shipping ?? '';
      let coupon = cart?.coupon ?? '';
      let country = cart?.country ?? '';
      let card = cart?.card ?? '';
      let notice = 'updated';
      const product = field('product', 300);
      if (product) {
        // From a product's Buy part (ADR 0065 d3).
        const variant = field('variant', 300);
        const quantity = Math.min(quantityOf(field('quantity', 6)) || 1, QUANTITY_MAX);
        // A gift card (ADR 0135 d2): the value the buyer typed, and who it is for.
        const amount = fields.has('amount') ? (moneyOf(field('amount', 20)) ?? 0) : 0;
        const to = giftToOf({ name: field('giftName', 80), email: field('giftEmail', 254), from: field('giftFrom', 80), message: (fields.get('giftMessage') ?? '').slice(0, 500), day: field('giftDay', 10) }, today());
        const asked: Kept = { product, variant, quantity, ...(amount ? { amount } : {}), ...(forBuyer(to) ? {} : { to }) };
        const line = await resolve(site, settings, asked, other);
        const one: Kept = line.giftCard ? asked : { product, variant, quantity };
        const there = lines.find((l) => l.product === product && l.variant === variant && (l.amount ?? 0) === (one.amount ?? 0) && sameTo(l.to, one.to));
        const wanted = Math.min((there?.quantity ?? 0) + quantity, QUANTITY_MAX, line.left === null || line.backorders ? QUANTITY_MAX : line.left);
        if (line.price === null || wanted < 1 || (!there && lines.length >= CART_LINES)) notice = 'notadded';
        else {
          if (there) there.quantity = wanted;
          else lines.push({ ...one, quantity: wanted });
          notice = 'added';
        }
      } else if (fields.has('card')) {
        // A gift card's own form (ADR 0135 d2): a code typed, or none to take it off.
        const typed = field('card', 60);
        const found = typed ? await cardBy(giftId(giftCodeOf(typed) || 'x')) : null;
        if (!typed) card = '';
        else if (!giftCodeOf(typed) || !cardPays(found) || cardIn(found.balance, found.currency, currency, cardRates) === null) notice = 'cardbad';
        else {
          card = found.id;
          notice = 'card';
        }
      } else if (fields.has('coupon')) {
        // The coupon's own form (ADR 0065 d8): a code typed, or none to take it off.
        const typed = couponCode(field('coupon', 80));
        const kept = await couponOf(typed);
        const problem = kept ? couponProblem(kept, 0) : null;
        if (!field('coupon', 80)) {
          coupon = '';
          notice = 'updated';
        } else if (!kept || problem === 'ended') notice = 'couponbad';
        else if (problem === 'used') notice = 'couponused';
        else {
          // One under its smallest order is kept, and said in the cart until the order reaches it.
          coupon = kept.code;
          notice = 'coupon';
        }
      } else {
        const removed = fields.get('remove');
        for (let i = lines.length - 1; i >= 0; i--) {
          const typed = fields.get(`q${i}`);
          const quantity = typed === null ? (lines[i] as Kept).quantity : (quantityOf(typed) ?? (lines[i] as Kept).quantity);
          if (removed === String(i) || quantity === 0) lines.splice(i, 1);
          else (lines[i] as Kept).quantity = Math.min(quantity, QUANTITY_MAX);
        }
        // The country first (ADR 0134 d4): the ways offered follow it.
        if (fields.has('country') && countryOf(field('country', 2))) country = countryOf(field('country', 2));
        // An extension's way (ADR 0076 d4.1) is checked when it is used: what it offers may change with the address.
        if (fields.has('shipping') && (methodOf(field('shipping', 120)) || field('shipping') === '' || EXTENSION_WAY.test(field('shipping', 120)))) shipping = field('shipping', 120);
      }
      if ((notice === 'notadded' || notice === 'couponbad' || notice === 'couponused' || notice === 'cardbad') && !cart) return to('/_/cart', notice);
      const kept = cart ? secret : newSecret();
      await keepCart(kept, lines, shipping, coupon, country, card);
      // A cart emptied is not reminded (ADR 0135 d3), nor reminded again (ADR 0153 d3).
      if (!lines.length) await endSeries('cart', hashed(kept));
      const items = lines.reduce((sum, line) => sum + line.quantity, 0);
      return to('/_/cart', notice, { 'set-cookie': [...(cart ? [] : [cookie(kept, CART_DAYS * 86_400)]), counted(items)] });
    }
    const { lines, notices, coupon, card } = await current();
    const NOTICES: Record<string, Notice> = {
      added: { text: said.cartAdded },
      updated: { text: said.cartUpdated },
      notadded: { text: said.cartNotAdded, failed: true },
      changed: { text: said.checkoutChanged, failed: true },
      coupon: { text: said.cartCouponAdded },
      couponbad: { text: said.cartCouponBad, failed: true },
      couponused: { text: said.cartCouponUsed, failed: true },
      card: { text: said.cartGiftCardAdded },
      back: { text: said.cartReturned },
      cardbad: { text: said.cartGiftCardBad, failed: true },
    };
    // Nothing to send (ADR 0126 d3): no way to deliver is chosen.
    const sending = bought(lines).some((l) => l.delivered);
    if (sending) await ask(bought(lines), null);
    if (sending && zoned && !deliversTo(settings, delivery.shipTo) && !delivery.offered.length) notices.push(nowhere(delivery.shipTo));
    const notice: Notice | undefined = notices.length ? { text: notices.join(' '), failed: true } : NOTICES[url.searchParams.get('said') ?? ''];
    if (!lines.length) return draw(said.cart, `<p class="lead" data-cart-empty>${escape(said.cartEmpty)}</p><p><a href="/">${escape(said.cartBack)}</a></p>`, notice);
    const all = sending ? methodsAll() : [];
    const method = sending ? (methodOf(cart?.shipping ?? '') ?? (all.length === 1 ? (all[0] as ShippingMethod) : null)) : null;
    const rule = vatRuleOf(settings, homeCountry, delivery.shipTo, false);
    const taxed = taxedTo(bought(lines), method, rule, delivery.shipTo);
    const totals = withCard(totalsOf(freeFirst(taxed.lines), taxed.method, settings, coupon, taxed.shippingRate), card);
    const rows = lines
      .map(
        (l, i) =>
          `<tr${l.price === null ? ' class="cart-gone"' : ''}><td>${l.href ? `<a href="${escape(l.href)}">${escape(l.name)}</a>` : escape(l.name)}${l.variant ? `<br><small>${escape(l.variant)}</small>` : ''}${l.renews ? `<br><small data-renews="${l.renews}">${escape(renewsText(said, l.renews, l.renewsIn, l.trial))}</small>` : ''}${l.backorders && l.left !== null && l.quantity > Math.max(0, l.left) ? `<br><small data-backorder="${l.quantity - Math.max(0, l.left)}">${escape(backorderText(said, l.quantity - Math.max(0, l.left)))}</small>` : ''}${l.off === false ? `<br><small data-coupon-not>${escape(said.cartCouponNotThis)}</small>` : ''}${giftToText(said, l.to) ? `<br><small data-gift-to>${escape(giftToText(said, l.to))}</small>` : ''}${l.price === null ? `<br><small>${escape(said.cartGone)}</small>` : ''}</td>` +
          `<td>${l.price === null ? '' : escape(money(l.trial ? 0 : l.price))}</td>` +
          `<td><input type="number" name="q${i}" value="${l.quantity}" min="0" max="${Math.min(QUANTITY_MAX, l.left === null || l.backorders ? QUANTITY_MAX : l.left)}" inputmode="numeric" aria-label="${escape(`${said.shopQuantity}: ${l.name}`)}"></td>` +
          `<td>${l.price === null ? '' : escape(money(l.trial ? 0 : l.price * l.quantity))}</td>` +
          `<td><button type="submit" form="cart-remove" name="remove" value="${i}" class="cart-remove">${escape(said.cartRemove)}</button></td></tr>`,
      )
      .join('');
    const where =
      (sending && zoned) || asksCountry
        ? `<p class="form-field"><label for="cart-country">${escape(sending ? said.cartCountry : said.checkoutCountry)}</label><select id="cart-country" name="country" autocomplete="country" data-cart-country>${countriesFor(language, homeCountry)
            .map((c) => `<option value="${c.code}"${delivery.shipTo === c.code ? ' selected' : ''}>${escape(c.name)}</option>`)
            .join('')}</select></p>`
        : '';
    const choose = all.length
      ? `<p class="form-field"><label for="cart-shipping">${escape(said.cartShipping)}</label><select id="cart-shipping" name="shipping"><option value="">${escape(said.shopChoose)}…</option>${all
          .map((m) => `<option value="${escape(m.id)}"${method?.id === m.id ? ' selected' : ''}>${escape(m.name)}: ${escape(shippingCost(m, totals.subtotal) ? money(shippingCost(m, totals.subtotal)) : said.cartShippingFree)}</option>`)
          .join('')}</select></p>`
      : '';
    return draw(
      said.cart,
      `<form id="cart-remove" method="post" action="/_/cart${query}"></form>` +
        `<form class="form cart" method="post" action="/_/cart${query}" accept-charset="utf-8"><table class="cart-lines"><thead><tr><th scope="col">${escape(said.cartProduct)}</th><th scope="col">${escape(said.cartPrice)}</th><th scope="col">${escape(said.shopQuantity)}</th><th scope="col">${escape(said.cartLineTotal)}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` +
        `${where}${choose}<p><button class="button button-quiet" type="submit">${escape(said.cartUpdate)}</button></p></form>` +
        couponForm(cart?.coupon ?? '') +
        cardForm(card) +
        totalsPart(said, totals, money, method ? method.name : null, settings.vat, taxNote(rule, delivery.shipTo)) +
        (bought(lines).length ? `<p><a class="button" href="/_/checkout${query}" data-cart-checkout>${escape(said.cartToCheckout)}</a></p>` : ''),
      notice,
    );
  }

  /** The checkout (ADR 0065): the buyer's details, the way to deliver and to pay, and the order made. */
  async function checkoutPage(visit: Visit): Promise<Response> {
    const { request, url, deps, delivery, site, settings, post, fields, field, language, query, said, which, mainCurrency, other, currency, money, cardRates, withCard, homeCountry, taxedTo, taxNote, cookie, draw, measured, to, counted, secret, cart, zoned, methodOf, ask, methodsAll, nowhere, bought, current } = visit;
    const { lines, coupon, card } = await current();
    const buying = bought(lines);
    if (!buying.length) return to('/_/cart');
    // What is only downloaded or used is not sent (ADR 0126 d3): no way to deliver, no address, nothing paid on delivery.
    const sending = buying.some((l) => l.delivered);
    const digital = buying.some((l) => l.files > 0);
    const payments = await choicesFor(settings, language, deps.providers, sending);
    const address = post && fields.get('street') ? { street: field('street'), town: field('town'), county: field('county'), postcode: field('postcode') } : null;
    if (post && countryOf(field('country', 2))) delivery.shipTo = countryOf(field('country', 2));
    if (sending) await ask(buying, address);
    // Closed only when it delivers nowhere: a country it does not deliver to is said on the form.
    if (!payments.length || (sending && !settings.shipping.length && !delivery.offered.length)) return draw(said.checkout, `<p class="lead" data-checkout-closed>${escape(said.checkoutClosed)}</p>`, undefined, 503);
    const me = await deps.visitor(request);
    if (settings.account && !me && (await deps.accounts())) {
      const back = `/_/checkout${query}`;
      return draw(said.checkout, `<p class="lead" data-checkout-sign-in>${escape(said.checkoutSignIn)}</p><p><a class="button" href="/_/account?back=${encodeURIComponent(back)}${language === site.language ? '' : `&amp;l=${encodeURIComponent(language)}`}">${escape(said.accountSignIn)}</a></p>`, undefined, 403);
    }
    // The box for text messages (ADR 0153 d2): while a text-message extension is on and the owner sends buyers one.
    const texting = (settings.texts.paid || settings.texts.sent || settings.texts.ready) && (await textingOf()?.who()) != null;
    const typed: Typed = post
      ? Object.fromEntries(['name', 'email', 'phone', 'street', 'town', 'county', 'postcode', 'country', 'company', 'companyName', 'taxCode', 'registration', 'shipping', 'payment', 'note', 'remind', 'noreview', 'texts'].map((k) => [k, field(k, k === 'note' ? 1000 : 200)]))
      : { name: me?.name ?? '', email: me?.email ?? '', country: delivery.shipTo, shipping: methodOf(cart?.shipping ?? '')?.id ?? (methodsAll().length === 1 ? (methodsAll()[0]?.id ?? '') : ''), payment: payments.length === 1 ? (payments[0]?.id ?? '') : '' };
    const method = sending ? methodOf(typed.shipping ?? '') : null;
    // Days free (ADR 0151 d4), once for a buyer: one who had them for a product pays it from the first day.
    const asking = cleanEmail(typed.email ?? '') || me?.email || '';
    // Told apart by mailbox and phone too (ADR 0154 d3), so a second spelling of an address is not a new buyer.
    for (const l of buying) if (l.trial && (await hadTrial(l.product, asking, me?.id ?? '', typed.phone ?? ''))) delete l.trial;
    // VAT by the buyer's country (ADR 0134 d5); a business's number is checked with VIES only when the order is sent.
    const buyerCountry = post ? countryOf(typed.country) : delivery.shipTo;
    const vatNumber = post && typed.company === 'yes' && settings.vat && settings.reverse && inEu(homeCountry) && buyerCountry !== homeCountry ? euVatNumber(typed.taxCode ?? '', buyerCountry) : '';
    const checked = vatNumber && (await (deps.vies ?? viesCheck)(vatNumber)) === true ? new Date().toISOString() : '';
    const rule = vatRuleOf(settings, homeCountry, buyerCountry, checked !== '');
    const taxed = taxedTo(buying, method, rule, buyerCountry);
    const totals = withCard(totalsOf(freeFirst(taxed.lines), taxed.method, settings, coupon, taxed.shippingRate), card);
    // Nothing left to pay once a gift card paid (ADR 0135 d2): no way to pay is asked.
    const due = dueOf(totals);
    const page = (notice?: Notice, bad = new Set<string>(), status = 200): Response =>
      draw(
        said.checkout,
        linesPart(said, freeFirst(taxed.lines).map((l) => ({ ...l, href: l.href })), money) +
          (post ? '' : measured('begin_checkout', taxed.lines, totals.total, currency)) +
          totalsPart(said, totals, money, method ? method.name : null, settings.vat, taxNote(rule, buyerCountry, vatNumber)) +
          checkoutForm(said, settings, { action: `/_/checkout${query}`, typed, bad, methods: methodsAll(), money, subtotal: totals.subtotal, total: totals.total, payments, countries: countriesFor(language, homeCountry), country: delivery.shipTo, delivered: sending, digital, due, remind: settings.carts.on, reviewMail: settings.reviewMail.on, texts: texting }),
        notice,
        status,
      );
    const farAway = sending && zoned && !deliversTo(settings, delivery.shipTo) && !methodsAll().length;
    if (!post) return page(farAway ? { text: nowhere(delivery.shipTo), failed: true } : undefined, farAway ? new Set(['country']) : undefined);
    // What is wrong, field by field.
    const bad = new Set<string>();
    const email = cleanEmail(typed.email ?? '');
    // The box to be reminded of the cart (ADR 0135 d3), as sent with the form, whatever else is wrong with it.
    await keepRemind(hashed(secret), { remind: typed.remind === 'yes', email, name: typed.name ?? '', language });
    if (!typed.name) bad.add('name');
    if (!email) bad.add('email');
    if (!/^\+?[\d\s().-]{6,30}$/.test(typed.phone ?? '')) bad.add('phone');
    if (sending && !method) bad.add('shipping');
    const paying: PaymentChoice | undefined = due === 0 ? { id: GIFT_PAID, label: said.orderPaidByCard, hint: '' } : payments.find((p) => p.id === typed.payment);
    if (!paying) bad.add('payment');
    if (method && !method.pickup) for (const k of ['street', 'town', 'county']) if (!typed[k]) bad.add(k);
    // Files given at once (ADR 0126 d5): the buyer asks for them and agrees to lose the right to withdraw.
    if (digital && fields.get('digital') !== 'yes') bad.add('digital');
    const company = typed.company === 'yes';
    if (company) for (const k of ['companyName', 'taxCode']) if (!typed[k]) bad.add(k);
    const country = countryOf(typed.country);
    if (typed.country && !country) bad.add('country');
    // Sent by zone (ADR 0134 d4): to a country, and only where the shop delivers.
    if (zoned && method && !method.pickup && !country) bad.add('country');
    if (zoned && sending && country && !method && !deliversTo(settings, country) && !delivery.offered.length) {
      bad.add('country');
      return page({ text: nowhere(country), failed: true }, bad, 400);
    }
    if (fields.get('terms') !== 'yes') bad.add('terms');
    // A coupon only for some buyers (ADR 0151 d3): another address is told so, and may take it off in the cart.
    if (coupon && email && !couponFor(coupon, email)) {
      bad.add('email');
      return page({ text: said.checkoutCouponEmail.replace('{code}', coupon.code), failed: true }, bad, 400);
    }
    if (bad.size) return page({ text: said.checkoutInvalid, failed: true }, bad, 400);
    // A coupon one buyer may use only so often (ADR 0154 d1): told at checkout, where the buyer is known.
    if (coupon && (await usedByBuyer(coupon, email, me?.id ?? '', typed.phone ?? ''))) {
      bad.add('email');
      return page({ text: said.checkoutCouponBuyer.replace('{code}', coupon.code), failed: true }, bad, 400);
    }
    // The buyer agrees to what they saw: a price or a delivery that changed since is shown again first.
    if (field('total', 20) !== String(totals.total) || lines.some((l) => l.price === null)) {
      if (lines.some((l) => l.price === null)) return to('/_/cart', 'changed');
      return page({ text: said.checkoutChanged, failed: true }, new Set(), 409);
    }
    // The coupon's use first: one used up meanwhile sends the buyer back to the cart, which says so.
    if (totals.coupon && !(await takeCoupon(totals.coupon))) return to('/_/cart', 'changed');
    const taken = await take(buying);
    if (taken.short !== null) {
      await giveCouponBack(totals.coupon);
      return page({ text: said.checkoutNoStock.replace('{name}', taken.short), failed: true }, new Set(), 409);
    }
    // The gift card's part (ADR 0135 d2), taken in one statement: one spent meanwhile sends the buyer back to the cart.
    const cardTake = card && totals.card ? cardTaken(totals.card.amount, card.balance, card.currency, currency, cardRates) : 0;
    if (card && cardTake && !(await takeCard(card.id, cardTake))) {
      await giveCouponBack(totals.coupon);
      // Only what `take` took: a product whose stock is not counted was never taken.
      await giveBack({ data: { lines: buying.filter((l) => l.left !== null) } } as unknown as Order);
      return to('/_/cart', 'changed');
    }
    const chosen: ShippingMethod = method ?? { id: '', name: '', price: 0, free: null, pickup: '' };
    const data: OrderData = {
      buyer: {
        name: typed.name as string,
        email,
        phone: typed.phone as string,
        street: chosen.pickup ? '' : (typed.street ?? ''),
        town: chosen.pickup ? '' : (typed.town ?? ''),
        county: chosen.pickup ? '' : (typed.county ?? ''),
        postcode: chosen.pickup ? '' : (typed.postcode ?? ''),
        ...(country ? { country } : {}),
        company: company ? { name: typed.companyName ?? '', taxCode: typed.taxCode ?? '', registration: typed.registration ?? '' } : null,
      },
      lines: freeFirst(taxed.lines).map((l) => ({ product: l.product, variant: l.variant, name: l.name, sku: l.sku, weight: l.weight, price: l.price, quantity: l.quantity, rate: settings.vat ? l.rate : 0, ...(l.renews ? { renews: l.renews, ...(l.renewsIn ? { renewsIn: l.renewsIn } : {}), ...(l.trial ? { trial: l.trial } : {}) } : {}), ...(owedOf(l, taken.backordered) ? { backorder: owedOf(l, taken.backordered) } : {}), ...(l.delivered ? {} : { delivered: false as const }), ...(l.giftCard ? { gift: true as const, ...(l.to ? { to: l.to } : {}) } : {}) })),
      // Delivery is taxed at the site's first rate (totalsOf): kept, since the rates may change. Nothing sent: no way to deliver.
      shipping: method ? { id: chosen.id, name: chosen.name, price: totals.shipping, pickup: chosen.pickup, ...(settings.vat ? { rate: taxed.shippingRate ?? settings.rates[0] ?? 0 } : {}) } : { id: '', name: '', price: 0, pickup: '' },
      payment: (paying as PaymentChoice).id,
      ...(byExtension((paying as PaymentChoice).id) ? { paymentName: (paying as PaymentChoice).label } : {}),
      transfer: typed.payment === 'transfer' ? { holder: settings.transfer.holder, iban: settings.transfer.iban, bank: settings.transfer.bank } : null,
      totals,
      vat: settings.vat,
      currency,
      // Bought in another currency (ADR 0134 d1): the frozen rate its prices were converted at.
      ...(other ? { exchange: { main: mainCurrency, rate: other.rate } } : {}),
      note: typed.note ?? '',
      tracking: '',
      history: [],
      ...(digital ? { waived: new Date().toISOString() } : {}),
      ...(settings.reviewMail.on && typed.noreview === 'yes' ? { noReviewMail: true as const } : {}),
      ...(texting && typed.texts === 'yes' ? { texts: true as const } : {}),
      ...(card && cardTake ? { giftCard: { id: card.id, taken: cardTake, currency: card.currency } } : {}),
      ...(rule === 'oss' ? { tax: { rule, country: buyerCountry } } : rule === 'reverse' ? { tax: { rule, country: buyerCountry, number: vatNumber, checked } } : {}),
    };
    // Paid by transfer or with an extension's way, it waits for the money; paid on delivery, it is prepared at once.
    const state: OrderState = data.payment === 'cod' ? 'preparing' : 'waiting';
    data.history.push({ state, at: new Date().toISOString() });
    let order: Order;
    try {
      order = await place(data, email, me?.id ?? '', language, state);
    } catch (error) {
      // Not placed after all: what was taken above is given back, the coupon's use, the stock and the gift card's part.
      await giveCouponBack(totals.coupon).catch(() => undefined);
      await giveBack({ data: { lines: buying.filter((l) => l.left !== null) } } as unknown as Order).catch(() => undefined);
      if (card && cardTake) await db.run('UPDATE shop_gift_cards SET balance = balance + ?, updated_at = ? WHERE id = ?', [cardTake, new Date().toISOString(), card.id]).catch(() => undefined);
      throw error;
    }
    if (data.giftCard) await cardUsed(data.giftCard.id, order.id, data.giftCard.taken);
    told('order.made', order);
    await db.run('DELETE FROM shop_carts WHERE id = ?', [hashed(secret)]);
    // A cart reminded and brought back is counted; one not yet reminded is forgotten (ADR 0135 d3).
    await cartOrdered(hashed(secret));
    if (taken.crossed) await store.touch();
    // Low stock, told to the owner once (ADR 0135 d4).
    await lowAfter(buying).catch(() => undefined);
    const link = orderLink(site, url, order);
    await tell(email, 'orderReceived', order, link);
    await tell(await ownerAddress(settings), 'orderNew', order, link);
    await textAbout(order, 'owner', link);
    // Paid whole by a gift card (ADR 0135 d2): paid at once, its cards and files given, as any order paid.
    if (order.data.payment === GIFT_PAID) {
      const done = await change(order, { state: 'paid' }, url);
      if (!('error' in done)) order = done.order;
    }
    // Paid with an extension's way (ADR 0076 d4.1): the buyer is sent to pay at once, or back to the order to try again.
    if (byExtension(order.data.payment)) return payWith(order, link, deps.providers, { 'set-cookie': cookie('', 0) }, counted(0));
    return to(`/_/order/${order.secret}`, 'placed', { 'set-cookie': [cookie('', 0), counted(0)] });
  }

  /** An order's own page, by its secret: what was bought, paying, downloads and reviews. */
  async function orderPage(visit: Visit): Promise<Response> {
    const { request, url, deps, route, site, settings, post, fields, pictures, tooLarge, field, language, query, said, draw, measured, to, counted, secret } = visit;
    const [, asked, rest = ''] = /^\/_\/order\/([A-Za-z0-9_-]{20,100})(\/pay|\/review|\/file\/[A-Za-z0-9]{1,40}|\/download\/[A-Za-z0-9_-]{16,40})?$/.exec(route) ?? [];
    const posted = rest === '/pay' || rest === '/review';
    const order = asked && post === posted ? await orderBy('secret', asked) : null;
    if (!order) return draw(said.orderGone, `<p><a href="/">${escape(said.cartBack)}</a></p>`, undefined, 404);
    // A file bought (ADR 0126 d4): counted, only while its link lasts and the order stands.
    if (rest.startsWith('/download/')) return download(order, rest.slice(10), request, said, draw);
    // A review of a product of this order (ADR 0126 d1).
    if (rest === '/review') {
      // With up to three pictures (ADR 0135 d7): more, or one too large, and nothing is kept.
      const done = !tooLarge && (await review(order, { product: field('product', 300), stars: field('stars', 2), body: (fields.get('body') ?? '').slice(0, REVIEW_MAX).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim(), name: field('name', 60) }, pictures));
      return to(`/_/order/${order.secret}`, done ? 'reviewed' : 'reviewbad');
    }
    // An order an extension made (ADR 0114 d2): the way the buyer chose here, then paid as at checkout.
    if (rest === '/pay' && order.state === 'waiting' && order.data.payment === '') {
      const chosen = (await choicesFor(settings, language, deps.providers, false)).find((p) => p.id === field('payment', 120));
      if (!chosen) return to(`/_/order/${order.secret}`);
      const data: OrderData = {
        ...order.data,
        payment: chosen.id,
        ...(byExtension(chosen.id) ? { paymentName: chosen.label } : {}),
        transfer: chosen.id === 'transfer' ? { holder: settings.transfer.holder, iban: settings.transfer.iban, bank: settings.transfer.bank } : null,
      };
      await db.run('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(data), new Date().toISOString(), order.id]);
      if (!byExtension(chosen.id)) return to(`/_/order/${order.secret}`);
      return payWith({ ...order, data }, orderLink(site, url, order), deps.providers);
    }
    // Paying again, for an order that still waits for it.
    if (rest === '/pay') return order.state === 'waiting' && byExtension(order.data.payment) ? payWith(order, orderLink(site, url, order), deps.providers) : to(`/_/order/${order.secret}`);
    const files = (await store.orderFiles(order.id)).filter((f) => f.buyer);
    if (rest.startsWith('/file/')) {
      // A file an extension put on the order for its buyer (ADR 0076 d4.4); only for this order.
      const one = files.find((f) => f.id === rest.slice(6));
      const file = one ? await store.extensionFile(one.id) : null;
      if (!file) return draw(said.orderGone, `<p><a href="/">${escape(said.cartBack)}</a></p>`, undefined, 404);
      return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
        headers: {
          'content-type': file.type,
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        },
      });
    }
    const shown = (n: number): string => moneyText(n, order.data.currency, language);
    const notices: Record<string, Notice> = {
      placed: { text: said.orderPlaced },
      paying: { text: said.orderPaying },
      payfailed: { text: said.orderPayFailed, failed: true },
      reviewed: { text: said.orderReviewed },
      reviewbad: { text: said.checkoutInvalid, failed: true },
    };
    const path = `/_/order/${order.secret}`;
    const given = await downloadsOf(order.id);
    // Told as an order (ADR 0156 d3) once the buyer did their part: on the way back from paying, or when nothing is paid now. Never one opened days later from its e-mail.
    const bought =
      !isFinal(order.state) && order.data.payment !== '' && Date.now() - Date.parse(order.createdAt) < 2 * 86_400_000 && (order.state !== 'waiting' || !byExtension(order.data.payment) || url.searchParams.get('said') === 'paying');
    return draw(
      said.order.replace('{number}', String(order.number)),
      (bought ? measured('purchase', order.data.lines, order.data.totals.total, order.data.currency, String(order.number)) : '') +
      orderPart(said, order, shown, {
        action: `${path}/pay${query}`,
        files: files.map((f) => ({ id: f.id, name: f.name })),
        path,
        query,
        downloads: given,
        later: !given.length && !isFinal(order.state) && !paidFor(order) && (await filesOwed(order)),
        reviews: await reviewsAsked(order, site),
        ...(order.state === 'waiting' && order.data.payment === '' ? { payments: await choicesFor(settings, language, deps.providers, false) } : {}),
      }),
      notices[url.searchParams.get('said') ?? ''],
      200,
      { 'referrer-policy': 'no-referrer' },
    );
  }

  /**
   * Sends the buyer to pay with an extension's way (ADR 0076 d4.1): where the
   * extension answers, or back to the order, which says the payment did not
   * start and offers it again. The order waits either way.
   */
  async function payWith(order: Order, link: string, providers: ShopProviders | undefined, headers: Record<string, string> = {}, more = ''): Promise<Response> {
    /** The headers sent, with a second cookie when one is given. */
    const sent = (base: Record<string, string>): Headers => {
      const all = new Headers({ ...base, ...headers });
      if (more) all.append('set-cookie', more);
      return all;
    };
    const back = (said: string): Response => {
      const at = new URL(link);
      at.searchParams.set('said', said);
      return new Response(null, { status: 303, headers: sent({ location: `${at.pathname}${at.search}`, 'cache-control': 'no-store' }) });
    };
    const using = providers;
    if (!using) return back('payfailed');
    try {
      const at = await using.pay(order.data.payment, {
        order: askOf(order),
        back: (() => {
          const u = new URL(link);
          u.searchParams.set('said', 'paying');
          return u.href;
        })(),
      });
      return new Response(null, { status: 303, headers: sent({ location: at, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }) });
    } catch {
      return back('payfailed');
    }
  }

  /** An order as a payment extension is told it (ADR 0076 d4.1): with each line that renews, and every how many months (ADR 0112 d3). */
  function askOf(order: Order): PayAsk['order'] {
    const { data } = order;
    // What is left to pay once a gift card paid its part (ADR 0135 d2) is what the payment is asked for.
    return { id: order.id, number: order.number, total: dueOf(data.totals), currency: data.currency, language: order.language, email: order.email, buyer: data.buyer, lines: data.lines, shipping: data.shipping, totals: data.totals };
  }

  /** A visitor's orders, as the section of My account the shop shows (ADR 0089 d6): newest first, each with its day, sum and state. */
  async function ordersOf(visitorId: string, language: string): Promise<AccountSection> {
    const said = wordsFor(language);
    const orders = (await db.rows<Row>('SELECT * FROM shop_orders WHERE visitor_id = ? ORDER BY number DESC LIMIT ?', [visitorId, ACCOUNT_ROWS])).map(asOrder);
    return {
      id: 'shop/orders',
      title: said.myOrders,
      rows: orders.map((o) => ({
        title: said.order.replace('{number}', String(o.number)),
        state: `${dayOf(o.createdAt, language)} · ${moneyText(o.total, o.data.currency, language)} · ${stateName(said, o.state)}`,
        progress: null,
        href: `/_/order/${o.secret}`,
      })),
      empty: said.myOrdersNone,
    };
  }


  // Files to download (ADR 0126 d2, d4).
  /** Whether an order was paid: by the buyer, or, paid on delivery, once it is completed. */
  const paidFor = (order: Pick<Order, 'state' | 'data'>): boolean => (order.data.payment === 'cod' ? order.state === 'completed' : PAID_STATES.includes(order.state));
  /** The files an order's products give now, each once, with the product it came with. */
  const filesOf = async (order: Order): Promise<{ file: string; label: string; product: string }[]> => {
    const out: { file: string; label: string; product: string }[] = [];
    for (const line of order.data.lines) {
      const [typeId, ...rest] = line.product.split('/');
      const entry = typeId ? await store.publishedEntry(typeId, rest.join('/')).catch(() => null) : null;
      for (const f of entry?.product ? filesFor(entry.product, line.variant) : []) if (!out.some((o) => o.file === f.id)) out.push({ file: f.id, label: f.label, product: line.product });
    }
    return out;
  };
  /** Whether an order's buyer will have files to download once it is paid. */
  const filesOwed = async (order: Order): Promise<boolean> => (await filesOf(order)).length > 0;
  /** A buyer's links to their files, as the order's page and the Orders screen show them. */
  const downloadsOf = async (orderId: string): Promise<DownloadShown[]> => {
    const now = new Date().toISOString();
    return (await db.rows<Row>('SELECT * FROM shop_downloads WHERE order_id = ? ORDER BY created_at, label', [orderId])).map((r) => ({
      id: String(r.id),
      label: String(r.label),
      size: 0,
      used: Number(r.used),
      most: Number(r.most),
      until: String(r.until_at),
      open: Number(r.used) < Number(r.most) && String(r.until_at) > now,
    }));
  };
  /**
   * Gives the buyer of a paid order a link to each file its products give
   * (ADR 0126 d4): for as many days and downloads as Settings → Shop says,
   * from now; and tells them, with the links. Given once; `fresh`, from the
   * Orders screen, gives new links in place of the old ones, from the files
   * the products give now. How many links were given.
   */
  async function grant(order: Order, fresh = false): Promise<number> {
    if (!fresh && (await one('SELECT id FROM shop_downloads WHERE order_id = ?', [order.id]))) return 0;
    const files = await filesOf(order);
    if (!files.length) return 0;
    const { downloads } = await settingsOf();
    const now = new Date();
    const until = new Date(now.getTime() + downloads.days * DAY).toISOString();
    if (fresh) await db.run('DELETE FROM shop_downloads WHERE order_id = ?', [order.id]);
    const site = await store.site();
    const page = `${baseOf(site, null)}/_/order/${order.secret}`;
    const lines: string[] = [];
    for (const f of files) {
      const id = newSecret().slice(0, 32);
      await db.run('INSERT INTO shop_downloads (id, order_id, file, label, product, used, most, until_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, order.id, f.file, f.label, f.product, 0, downloads.times, until, now.toISOString()]);
      lines.push(`${f.label}: ${page}/download/${id}`);
    }
    await tell(order.email, 'orderFiles', order, orderLink(site, null, order), { files: lines.join('\n') });
    return files.length;
  }
  /**
   * One download of a file bought (ADR 0126 d4): only while the order stands
   * and was paid, before its link's last day, and while downloads are left,
   * each taken in one statement so two at once never both take the last. The
   * file is sent to keep, under the name the owner gave it.
   */
  async function download(order: Order, id: string, request: Request, said: Words, draw: (title: string, inside: string, notice?: Notice, status?: number) => Response): Promise<Response> {
    const ended = (status: number): Response =>
      draw(said.orderDownloads, `<p data-download-ended>${escape(said.orderDownloadEnded)}</p><p><a href="/_/order/${escape(order.secret)}">${escape(said.order.replace('{number}', String(order.number)))}</a></p>`, undefined, status);
    if (isFinal(order.state) || !paidFor(order)) return ended(404);
    const row = await one('SELECT * FROM shop_downloads WHERE id = ? AND order_id = ?', [id, order.id]);
    const file = row ? await store.shopFileBlob(String(row.file)) : null;
    if (!row || !file) return ended(404);
    const label = String(row.label);
    const ext = String(row.file).split('.').pop() ?? '';
    const name = /\.[A-Za-z0-9]{2,5}$/.test(label) ? label : `${label}.${ext}`;
    const headers = {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'content-length': String(file.blob.size),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    };
    if (request.method === 'HEAD') return new Response(null, { headers });
    if ((await db.changed('UPDATE shop_downloads SET used = used + 1 WHERE id = ? AND used < most AND until_at > ?', [id, new Date().toISOString()])) !== 1) return ended(410);
    // A file of a bucket is sent as a stream, which Bun's response takes only so (as the library's are).
    return new Response('presign' in file.blob ? file.blob.stream() : file.blob, { headers });
  }

  // Reviews (ADR 0126 d1).
  const reviewId = (order: string, product: string): string => hashed(`${order}|${product}`).slice(0, 40);
  /** What the buyer of a paid order may review: each of its products of a type that takes reviews, once, with the review they wrote. */
  async function reviewsAsked(order: Order, site: Site): Promise<ReviewAsked[]> {
    if (isFinal(order.state) || !paidFor(order)) return [];
    const out: ReviewAsked[] = [];
    // The name a review is shown under starts as the buyer's first name.
    const suggested = order.data.buyer.name.split(/\s+/)[0] ?? '';
    for (const line of order.data.lines) {
      if (out.some((a) => a.product === line.product)) continue;
      const [typeId] = line.product.split('/');
      if (!site.types.some((t) => t.id === typeId && t.sells && t.reviews)) continue;
      const row = await one('SELECT * FROM shop_reviews WHERE id = ?', [reviewId(order.id, line.product)]);
      out.push({
        product: line.product,
        name: line.name,
        suggested,
        review: row ? { stars: Number(row.stars), body: String(row.body), name: String(row.name), state: row.state === 'shown' ? 'shown' : 'waiting', pictures: Number((await one('SELECT COUNT(*) AS n FROM shop_review_pictures WHERE review = ?', [String(row.id)]))?.n ?? 0) } : null,
      });
    }
    return out;
  }
  /**
   * Keeps a buyer's review (ADR 0126 d1): one a product an order, from 1 to 5
   * stars, words if they want, under the name they give. A new one, or one
   * changed, waits for the owner; a changed one leaves the product's page
   * until it is approved again. False when it is not one.
   */
  async function review(order: Order, input: { product: string; stars: string; body: string; name: string }, given: Uint8Array[] = []): Promise<boolean> {
    const stars = Number(input.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5 || !input.name) return false;
    if (!(await reviewsAsked(order, await store.site())).some((a) => a.product === input.product)) return false;
    // Its pictures (ADR 0135 d7), each drawn again smaller and without what the camera wrote: one that is not a picture, and nothing is kept.
    const drawn: { bytes: Uint8Array; width: number; height: number }[] = [];
    for (const bytes of given.slice(0, REVIEW_PICTURES)) {
      const made = await reviewPicture(bytes);
      if (!made) return false;
      drawn.push(made);
    }
    const id = reviewId(order.id, input.product);
    const before = await one('SELECT state FROM shop_reviews WHERE id = ?', [id]);
    const now = new Date().toISOString();
    await db.run(db.upsert('shop_reviews', ['id', 'product', 'order_id', 'name', 'stars', 'body', 'language', 'state', 'answer', 'created_at', 'updated_at'], ['id'], ['name', 'stars', 'body', 'state', 'updated_at']), [
      id,
      input.product,
      order.id,
      input.name,
      stars,
      input.body,
      order.language,
      'waiting',
      '',
      now,
      now,
    ]);
    // New pictures take the place of those it had; none sent, those it had stay.
    if (drawn.length) {
      await dropPictures(id);
      for (const p of drawn) {
        const name = `${createHash('sha256').update(p.bytes).digest('hex').slice(0, 32)}.webp`;
        await store.keepShopBytes(name, p.bytes);
        await db.run('INSERT INTO shop_review_pictures (id, review, name, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)', [newSecret().slice(0, 24), id, name, p.width, p.height, now]);
      }
    }
    if (before?.state === 'shown') await store.touch();
    return true;
  }
  /** Deletes a review's pictures (ADR 0135 d7): their rows, and their bytes when no other review holds the same. */
  async function dropPictures(review: string): Promise<void> {
    const rows = await db.rows<Row>('SELECT * FROM shop_review_pictures WHERE review = ?', [review]);
    await db.run('DELETE FROM shop_review_pictures WHERE review = ?', [review]);
    for (const r of rows) if (!(await one('SELECT id FROM shop_review_pictures WHERE name = ?', [String(r.name)]))) await store.dropShopBytes(String(r.name));
  }
  /** A review's pictures, by their addresses on the site (ADR 0135 d7). */
  const picturesOf = async (review: string): Promise<string[]> => (await db.rows<Row>('SELECT id FROM shop_review_pictures WHERE review = ? ORDER BY created_at, id', [review])).map((r) => `/_/review-picture/${String(r.id)}`);
  /** What each product's page shows of its reviews (ADR 0126 d1): those approved, their count and average, the newest first. */
  async function reviewsShown(): Promise<Record<string, ProductReviews>> {
    const out: Record<string, ProductReviews> = {};
    const sums: Record<string, number> = {};
    for (const r of await db.rows<Row>("SELECT * FROM shop_reviews WHERE state = 'shown' ORDER BY created_at DESC, id")) {
      const key = String(r.product);
      const kept = (out[key] ??= { count: 0, average: 0, list: [] });
      kept.count++;
      sums[key] = (sums[key] ?? 0) + Number(r.stars);
      if (kept.list.length < REVIEWS_SHOWN) {
        const pictures = await picturesOf(String(r.id));
        kept.list.push({ id: String(r.id).slice(0, 12), name: String(r.name), stars: Number(r.stars), body: String(r.body), at: String(r.created_at), answer: String(r.answer), ...(pictures.length ? { pictures } : {}) });
      }
    }
    for (const [key, kept] of Object.entries(out)) kept.average = Math.round(((sums[key] ?? 0) / kept.count) * 10) / 10;
    return out;
  }

  /**
   * The e-mail that asks for a review (ADR 0135 d6): once for an order
   * completed `days` ago (within three days of it, so turning it on does not
   * write to every buyer of the past), unless the buyer said no, with each
   * product they have not reviewed yet and a link to its form on the order's
   * page, which their link opens as it always does.
   */
  async function askReviews(now: Date): Promise<void> {
    const settings = await settingsOf();
    if (!settings.reviewMail.on) return;
    const site = await store.site();
    if (!site.types.some((t) => t.sells && t.reviews)) return;
    const until = new Date(now.getTime() - settings.reviewMail.days * DAY).toISOString();
    const from = new Date(now.getTime() - (settings.reviewMail.days + 3) * DAY).toISOString();
    for (const row of await db.rows<Row>("SELECT * FROM shop_orders WHERE state = 'completed' AND updated_at <= ? AND updated_at > ? ORDER BY updated_at LIMIT 50", [until, from])) {
      const order = asOrder(row);
      if (order.data.noReviewMail || order.data.reviewAsked) continue;
      const done = [...order.data.history].reverse().find((h) => h.state === 'completed')?.at ?? order.updatedAt;
      if (done > until || done <= from) continue;
      // Marked first, from the data it was read with: two processes never both send it.
      const data: OrderData = { ...order.data, reviewAsked: now.toISOString() };
      if ((await db.changed('UPDATE shop_orders SET data = ? WHERE id = ? AND data = ?', [JSON.stringify(data), order.id, String(row.data)])) !== 1) continue;
      const asked = await reviewsAsked(order, site);
      const link = orderLink(site, null, order);
      const [page, search = ''] = link.split('?');
      const open: (ReviewAsked & { at: string })[] = [];
      for (const [i, a] of asked.entries()) {
        // Reviewed already, on this order or another of theirs: not asked again.
        if (a.review || (await one('SELECT r.id FROM shop_reviews r JOIN shop_orders o ON o.id = r.order_id WHERE r.product = ? AND o.email = ?', [a.product, order.email]))) continue;
        open.push({ ...a, at: `${page}${search ? `?${search}` : ''}#review-${i + 1}` });
      }
      if (!open.length) continue;
      await tell(order.email, 'reviewAsk', order, link, { products: open.map((a) => `${a.name}: ${a.at}`).join('\n') });
    }
  }

  /** A picture of a review (ADR 0135 d7): to visitors only once its review is shown; to the admin always. */
  async function pictureOf(id: string, shownOnly: boolean): Promise<Response> {
    const row = /^[A-Za-z0-9_-]{10,40}$/.test(id) ? await one('SELECT * FROM shop_review_pictures WHERE id = ?', [id]) : null;
    const shown = row ? await one('SELECT state FROM shop_reviews WHERE id = ?', [String(row.review)]) : null;
    const blob = row && shown && (!shownOnly || shown.state === 'shown') ? await store.shopBytes(String(row.name)) : null;
    if (!blob) return plain('not found', 404);
    return new Response('presign' in blob ? blob.stream() : blob, {
      headers: { 'content-type': 'image/webp', 'cache-control': shownOnly ? 'public, max-age=3600' : 'private, no-store', 'x-content-type-options': 'nosniff' },
    });
  }

  /** Tells extensions what happened to an order (ADR 0065 d9): its id, number and total, never who bought it. */
  const told = (event: OrderEvent, order: Order, refund?: Refund): void =>
    store.tell(event, { id: order.id, number: order.number, total: order.total, currency: order.data.currency, ...(refund ? { refund: { id: refund.id, total: refund.total, partial: order.state !== 'refunded', lines: refund.lines.map((x) => ({ index: x.index, quantity: x.quantity })), shipping: refund.shipping } } : {}) });

  /**
   * Invoices (ADR 0081 d2): asked of the extension for the owner's invoicing
   * app, one for an order and one storno at most (the row's id is
   * `<order>:<kind>`, written before the app is asked). What fails is asked
   * again, waiting longer each time, and said on the order when it gives up.
   */
  const rowId = (order: string, kind: InvoiceKind, refund = ''): string => (kind === 'refund' ? `${order}:refund:${refund}` : `${order}:${kind}`);
  const invoiceRow = async (order: string, kind: InvoiceKind, refund = ''): Promise<InvoiceRow | null> => {
    const row = await one('SELECT * FROM shop_invoices WHERE id = ?', [rowId(order, kind, refund)]);
    return row ? asInvoice(row) : null;
  };
  const rowAgain = async (row: InvoiceRow): Promise<InvoiceRow | null> => invoiceRow(row.order, row.kind, row.refund);
  const invoicesOf = async (order: string): Promise<InvoiceRow[]> => (await db.rows<Row>('SELECT * FROM shop_invoices WHERE order_id = ? ORDER BY created_at', [order])).map(asInvoice);

  /** Queues an invoice to be asked for now; none when the order has one of that kind already. */
  async function queueInvoice(order: string, kind: InvoiceKind, now = new Date(), refund = ''): Promise<boolean> {
    if (await invoiceRow(order, kind, refund)) return false;
    const at = now.toISOString();
    try {
      await db.run('INSERT INTO shop_invoices (id, order_id, kind, state, extension, series, number, link, file, tries, said, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        rowId(order, kind, refund), order, kind, 'waiting', '', '', '', '', '', 0, '', at, at, at,
      ]);
      return true;
    } catch {
      // Queued at the same moment by another ask: that one stands.
      return false;
    }
  }

  /**
   * Asks the app for one invoice that waits, claimed first so that two
   * processes never both ask. Its PDF is kept on the order for the buyer.
   */
  async function askInvoice(row: InvoiceRow, now = new Date()): Promise<InvoiceRow> {
    const invoicer = invoicerOf();
    const at = now.toISOString();
    if ((await db.changed("UPDATE shop_invoices SET state = 'making', updated_at = ? WHERE id = ? AND state = 'waiting'", [at, row.id])) !== 1) return (await rowAgain(row)) ?? row;
    const whole = await orderBy('id', row.order);
    try {
      if (!whole) throw new Error('there is no such order');
      // A part given back (ADR 0135 d1): its credit note is made from that part, as an order of its own.
      const given = row.kind === 'refund' ? whole.data.refunds?.find((r) => r.id === row.refund) : undefined;
      if (row.kind === 'refund' && !given) throw new Error('the order has no such refund');
      // Without its gift cards (ADR 0135 d2): a multi-purpose voucher is on no invoice.
      const order = withoutGifts(given ? refundedPart(whole, given) : whole);
      if (!order) throw new Error('only gift cards: nothing to invoice');
      const of = row.kind !== 'invoice' ? await invoiceRow(row.order, 'invoice') : null;
      if (row.kind !== 'invoice' && of?.state !== 'made') throw new Error('the order has no invoice to cancel');
      const settings = await settingsOf();
      if (settings.maker === 'uhlaka') {
        const own = await makeOwn(row, order, settings, of);
        await db.run("UPDATE shop_invoices SET state = 'made', extension = '', series = ?, number = ?, link = '', file = ?, said = '', updated_at = ? WHERE id = ?", [own.series, own.number, own.pdf, new Date().toISOString(), row.id]);
        return (await rowAgain(row)) ?? row;
      }
      if (!invoicer) throw new Error('no extension that is on makes invoices');
      const made = await invoicer.make(row.kind === 'invoice' ? 'invoice.make' : 'invoice.storno', given ? { ...lentOrder(order), refund: given } : lentOrder(order), of ? { series: of.series, number: of.number } : undefined);
      let file = '';
      if (made.pdf) {
        const name = `${row.kind === 'invoice' ? 'invoice' : 'storno'}-${`${made.series}${made.number}`.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
        file = await store.saveExtensionFile({ extension: made.extension, order: order.id, name, type: 'application/pdf', buyer: true, bytes: new Uint8Array(Buffer.from(made.pdf, 'base64')) });
      }
      await db.run("UPDATE shop_invoices SET state = 'made', extension = ?, series = ?, number = ?, link = ?, file = ?, said = '', updated_at = ? WHERE id = ?", [
        made.extension, made.series, made.number, made.link, file, new Date().toISOString(), row.id,
      ]);
    } catch (error) {
      const tries = row.tries + 1;
      const said = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);
      const done = tries >= INVOICE_TRIES || !whole;
      const due = new Date(now.getTime() + INVOICE_WAIT_MINUTES * 2 ** (tries - 1) * 60_000).toISOString();
      await db.run('UPDATE shop_invoices SET state = ?, tries = ?, said = ?, due_at = ?, updated_at = ? WHERE id = ?', [done ? 'failed' : 'waiting', tries, said, due, new Date().toISOString(), row.id]);
    }
    return (await rowAgain(row)) ?? row;
  }

  /** The site's logo as the invoice's PDF draws it (ADR 0124 d5); null without one, or for one it cannot read (an SVG). */
  async function logoForInvoice(): Promise<PdfImage | null> {
    const name = mediaNameOf((await store.site()).logo?.src ?? '');
    const file = name ? await store.mediaFile(name) : null;
    const png = file ? await pngPicture(file.bytes, 600) : null;
    return png ? pdfImageOf(png) : null;
  }

  /**
   * An invoice the site makes itself (ADR 0122): numbered in its series with
   * no gap, the number taken by writing the invoice under it (a number
   * another process took first is tried again with the next), then drawn as
   * a PDF and written in the European format, both kept on the order for the
   * buyer, and told to webhooks and extensions. Asked again after a failure,
   * it finds the invoice it made and draws only what is missing.
   */
  async function makeOwn(row: InvoiceRow, order: Order, settings: ShopSettings, of: InvoiceRow | null): Promise<{ series: string; number: string; pdf: string }> {
    let kept = await one('SELECT * FROM shop_invoice_docs WHERE invoice_id = ?', [row.id]);
    if (!kept) {
      const seller = settings.seller;
      const missing = sellerMissing(seller, order.data.vat);
      if (missing.length) throw new Error(`the seller's details lack ${missing.join(', ')}: fill them in Settings → Shop → Invoices`);
      const kind: InvoiceDocKind = row.kind === 'invoice' ? 'invoice' : 'credit';
      const series = kind === 'credit' && seller.creditSeries ? seller.creditSeries : seller.series;
      const site = await store.site();
      const said = wordsFor(order.language);
      const paymentName = order.data.payment === 'transfer' ? said.checkoutTransfer : order.data.payment === 'cod' ? said.checkoutCod : (order.data.paymentName ?? '');
      // The invoice a credit note cancels: one the site made, or one the owner's app made before.
      let cancels: { number: string; issued: string } | undefined;
      let exchange: InvoiceDoc['taxCurrency'] | undefined;
      if (of) {
        const first = await one('SELECT data FROM shop_invoice_docs WHERE invoice_id = ?', [of.id]);
        const doc = first ? (JSON.parse(String(first.data)) as InvoiceDoc) : null;
        cancels = doc ? { number: doc.number, issued: doc.issued } : { number: of.number.startsWith(of.series) ? of.number : `${of.series}${of.number}`, issued: of.createdAt.slice(0, 10) };
        // A credit note takes back at the rate of the invoice it cancels.
        exchange = doc?.taxCurrency;
      }
      // An order in another currency than the seller's (ADR 0134 d6): today's rate, BNR's when either is the leu, else the ECB's; the frozen one when neither lists it.
      const home = site.business?.currency || 'RON';
      if (!exchange && order.data.currency !== home) {
        const today = rateBetween(normalizeKeptRates(await store.shopRates()), order.data.currency, home);
        const frozen = order.data.exchange?.rate;
        if (today) exchange = { code: home, rate: today.rate, source: today.source, day: today.day, vat: 0 };
        else if (frozen) exchange = { code: home, rate: Number((1 / frozen).toPrecision(6)), source: 'shop', day: '', vat: 0 };
      }
      for (let tries = 0; tries < 20 && !kept; tries++) {
        const last = Number((await one('SELECT MAX(seq) AS seq FROM shop_invoice_docs WHERE series = ?', [series]))?.seq ?? 0);
        const seq = Math.max(last + 1, series === seller.series ? seller.next : 1);
        const doc = invoiceDoc(order, seller, {
          kind,
          series,
          seq,
          number: invoiceNumber(series, seq, seller.digits),
          at: new Date(),
          paid: kind === 'invoice' && PAID_STATES.includes(order.state) && !(order.data.payment === 'cod' && order.state !== 'completed'),
          paymentName,
          ...(cancels ? { of: cancels } : {}),
          fallbackCountry: seller.country || countryOf(site.business?.country),
          ...(exchange ? { exchange: { code: exchange.code, rate: exchange.rate, source: exchange.source, day: exchange.day } } : {}),
        });
        try {
          await db.run('INSERT INTO shop_invoice_docs (code, invoice_id, series, seq, data, pdf, xml, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [`${series}#${seq}`, row.id, series, seq, JSON.stringify(doc), '', '', new Date().toISOString()]);
          kept = await one('SELECT * FROM shop_invoice_docs WHERE invoice_id = ?', [row.id]);
        } catch {
          // Another process took that number: the next one.
        }
      }
      if (!kept) throw new Error('no number could be given: try again');
    }
    const doc = JSON.parse(String(kept.data)) as InvoiceDoc;
    let pdf = String(kept.pdf ?? '');
    let xmlFile = String(kept.xml ?? '');
    const name = `${doc.kind === 'credit' ? 'credit-note' : 'invoice'}-${doc.number.replace(/[^A-Za-z0-9._-]+/g, '-')}`;
    const pdfBytes = invoicePdf(doc, await logoForInvoice());
    const xmlText = ublOf(doc);
    if (!pdf) {
      pdf = await store.saveExtensionFile({ extension: '', order: order.id, name: `${name}.pdf`, type: 'application/pdf', buyer: true, bytes: pdfBytes });
      await db.run('UPDATE shop_invoice_docs SET pdf = ? WHERE code = ?', [pdf, String(kept.code)]);
    }
    if (!xmlFile) {
      xmlFile = await store.saveExtensionFile({ extension: '', order: order.id, name: `${name}.xml`, type: 'application/xml', buyer: true, bytes: new TextEncoder().encode(xmlText) });
      await db.run('UPDATE shop_invoice_docs SET xml = ? WHERE code = ?', [xmlFile, String(kept.code)]);
    }
    // Told once it is whole (ADR 0122 d5): to webhooks, and to extensions that read orders.
    store.tell(doc.kind === 'credit' ? 'invoice.cancelled' : 'invoice.made', {
      id: row.id,
      order: order.id,
      orderNumber: order.number,
      kind: doc.kind,
      number: doc.number,
      issued: doc.issued,
      total: doc.totals.total,
      currency: doc.currency,
      invoice: doc,
      xml: Buffer.from(xmlText).toString('base64'),
      pdf: Buffer.from(pdfBytes).toString('base64'),
    });
    return { series: doc.series, number: doc.number, pdf };
  }

  /** Whether invoices can be made now: by the site itself, or by an extension that is on. */
  const canInvoice = async (): Promise<boolean> => (await settingsOf()).maker === 'uhlaka' || invoicerOf() !== null;

  /** What the clock does for invoices: asks for those due, and gives up on one left half made. */
  async function invoiceChores(now: Date): Promise<void> {
    if (!(await canInvoice())) return;
    const at = now.toISOString();
    await db.run("UPDATE shop_invoices SET state = 'failed', said = ?, updated_at = ? WHERE state = 'making' AND updated_at <= ?", [
      'stopped while it was being made: look in the invoicing app before asking again',
      at,
      new Date(now.getTime() - INVOICE_STUCK_MINUTES * 60_000).toISOString(),
    ]);
    const due = (await db.rows<Row>("SELECT * FROM shop_invoices WHERE state = 'waiting' AND due_at <= ? ORDER BY due_at LIMIT 10", [at])).map(asInvoice);
    for (const row of due) await askInvoice(row, now);
  }

  /**
   * What an order's change asks of invoices (ADR 0081 d2): with invoices made
   * by themselves, one when the order is paid, or sent or completed when it
   * is paid on delivery; and, invoices on, a storno when an invoiced order is
   * refunded. Asked at once, without holding up the change.
   */
  async function invoicesFor(order: Order, before: OrderState): Promise<void> {
    if (order.state === before) return;
    const when = (await settingsOf()).invoices;
    if (when === 'off' || !(await canInvoice())) return;
    let queued = false;
    // Only gift cards (ADR 0135 d2): no invoice; the order's page is its receipt.
    if (!withoutGifts(order)) return;
    if (when === 'auto' && (order.state === 'paid' || (order.data.payment === 'cod' && (order.state === 'sent' || order.state === 'completed')))) queued = await queueInvoice(order.id, 'invoice');
    // An order given back in parts (ADR 0135 d1) has a credit note for each: none for the whole.
    if (order.state === 'refunded' && !order.data.refunds?.length && (await invoiceRow(order.id, 'invoice'))?.state === 'made') queued = (await queueInvoice(order.id, 'storno')) || queued;
    if (queued) void invoiceChores(new Date()).catch(() => {});
  }

  /** The button on the order (ADR 0081 d2): asks for its invoice now, or again after it failed; one made is said. */
  async function invoiceNow(order: Order): Promise<{ invoices: InvoiceRow[]; said: string } | { error: string; status: number }> {
    const settings = await settingsOf();
    if (settings.invoices === 'off') return { error: 'invoices are off: turn them on in Settings → Shop', status: 409 };
    if (settings.maker === 'uhlaka') {
      const missing = sellerMissing(settings.seller, order.data.vat);
      if (missing.length) return { error: `the seller's details lack ${missing.join(', ')}: fill them in Settings → Shop → Invoices`, status: 409 };
    } else if (!invoicerOf() || !(await invoicerOf()?.who())) return { error: 'no extension that is on makes invoices', status: 409 };
    if (order.state === 'cancelled') return { error: 'a cancelled order is not invoiced', status: 409 };
    if (!withoutGifts(order)) return { error: 'an order of only gift cards has no invoice: its page is its receipt', status: 409 };
    // A credit note for a part given back that is still owed is asked first (ADR 0135 d1).
    const invoiced = (await invoiceRow(order.id, 'invoice'))?.state === 'made';
    if (invoiced) {
      for (const r of order.data.refunds ?? []) {
        const owed = await invoiceRow(order.id, 'refund', r.id);
        if (owed?.state === 'made' || owed?.state === 'making') continue;
        if (owed) await db.run("UPDATE shop_invoices SET state = 'waiting', tries = 0, due_at = ?, updated_at = ? WHERE id = ? AND state IN ('waiting', 'failed')", [new Date().toISOString(), new Date().toISOString(), owed.id]);
        else await queueInvoice(order.id, 'refund', new Date(), r.id);
        const row = await invoiceRow(order.id, 'refund', r.id);
        const done = row ? await askInvoice(row) : null;
        return { invoices: await invoicesOf(order.id), said: done?.state === 'made' ? 'made' : done?.said || 'waiting' };
      }
    }
    const kind: InvoiceKind = order.state === 'refunded' && !order.data.refunds?.length && invoiced ? 'storno' : 'invoice';
    let row = await invoiceRow(order.id, kind);
    if (row?.state === 'made') return { invoices: await invoicesOf(order.id), said: 'made' };
    if (row?.state === 'making') return { error: 'the invoice is being made: look again in a minute', status: 409 };
    if (row) await db.run("UPDATE shop_invoices SET state = 'waiting', tries = 0, due_at = ?, updated_at = ? WHERE id = ? AND state IN ('waiting', 'failed')", [new Date().toISOString(), new Date().toISOString(), row.id]);
    else await queueInvoice(order.id, kind);
    row = await invoiceRow(order.id, kind);
    if (row) row = await askInvoice(row);
    return { invoices: await invoicesOf(order.id), said: row?.state === 'made' ? 'made' : row?.said || 'waiting' };
  }

  /**
   * Moves an order to a state, or sets its tracking number: from the Orders
   * screen, or by an extension that uses `orders`. Cancelling gives back the
   * stock and the coupon's use; the buyer is told when it is paid, sent or
   * cancelled, and extensions when it is paid, sent or refunded.
   */
  async function change(order: Order, asked: { state?: unknown; tracking?: unknown }, url: URL | null): Promise<{ order: Order } | { error: string; status: number }> {
    const wanted = String(asked.state ?? order.state);
    if (!(ORDER_STATES as readonly string[]).includes(wanted)) return { error: 'that is not a state an order has', status: 400 };
    const state = wanted as OrderState;
    const tracking = typeof asked.tracking === 'string' ? asked.tracking.replace(/\s+/g, ' ').trim().slice(0, 100) : order.data.tracking;
    if (state !== order.state && isFinal(order.state)) return { error: 'a cancelled or refunded order stays so', status: 409 };
    // An order given back in parts (ADR 0135 d1) marked refunded gives back what is left, so each part keeps its credit note.
    if (state === 'refunded' && order.state !== 'refunded' && order.data.refunds?.length && !refundedWhole(order.data)) {
      const left = refundable(order.data);
      const done = await giveRefund(order, { lines: left.lines.map((quantity, index) => ({ index, quantity: Math.max(0, quantity) })), shipping: left.shipping > 0, way: 'owner' }, '', url);
      if ('error' in done) return done;
      return typeof asked.tracking === 'string' ? change(done.order, { tracking: asked.tracking }, url) : { order: done.order };
    }
    const data: OrderData = { ...order.data, tracking, history: state === order.state ? order.data.history : [...order.data.history, { state, at: new Date().toISOString() }] };
    const at = new Date().toISOString();
    // Changed only from the state it was read in: two people handling one order do not both send its message.
    if ((await db.changed('UPDATE shop_orders SET state = ?, data = ?, updated_at = ? WHERE id = ? AND state = ?', [state, JSON.stringify(data), at, order.id, order.state])) !== 1) {
      return { error: 'someone else changed this order: open it again', status: 409 };
    }
    const next: Order = { ...order, state, data, updatedAt: at };
    if (state !== order.state) {
      if (state === 'cancelled') {
        await giveBack(order);
        // A renewal's coupon took no use (ADR 0151 d5): none is given back.
        // Nor did the rest of a deposit's (ADR 0154 d10); a deposit's is kept with the whole.
        if (!order.data.renews && !order.data.restOf) await giveCouponBack(order.data.totals.coupon ?? order.data.deposit?.coupon?.code);
      }
      // Cancelled or given back whole (ADR 0135 d2): what a gift card paid goes back on it, and the cards it bought stop.
      if (state === 'cancelled' || (state === 'refunded' && !order.data.refunds?.length)) {
        await giveCardBack(order);
        await db.run("UPDATE shop_gift_cards SET state = 'stopped', code = '', updated_at = ? WHERE order_id = ? AND source = 'order'", [new Date().toISOString(), order.id]);
      }
      const site = await store.site();
      const message: Partial<Record<OrderState, TemplateName>> = { paid: 'orderPaid', sent: 'orderSent', cancelled: 'orderCancelled' };
      const what = message[state];
      if (what) await tell(order.email, what, next, orderLink(site, url, next));
      // A text too, to a buyer who asked for them (ADR 0153 d2): sent to a pickup point is ready to collect there.
      if (state === 'paid' || state === 'sent') await textAbout(next, state === 'sent' && next.data.shipping.pickup ? 'ready' : state, orderLink(site, url, next));
      const event: Partial<Record<OrderState, OrderEvent>> = { paid: 'order.paid', sent: 'order.sent', refunded: 'order.refunded' };
      const heard = event[state];
      if (heard) told(heard, next);
      await invoicesFor(next, order.state).catch(() => {});
      // Paid at last (ADR 0126 d4): the buyer's files, with their links.
      if (!paidFor(order) && paidFor(next) && !isFinal(next.state)) await grant(next).catch(() => 0);
      // Its gift cards (ADR 0135 d2), each with its code, sent on its day.
      if (!paidFor(order) && paidFor(next) && !isFinal(next.state) && next.data.lines.some((l) => l.gift)) await makeCards(next).catch(() => undefined);
      // Nothing to send (ADR 0126 d3): an order paid is done.
      if (state === 'paid' && next.data.lines.length && next.data.lines.every((l) => l.delivered === false)) {
        const done = await change(next, { state: 'completed' }, url);
        if (!('error' in done)) return done;
      }
    }
    return { order: next };
  }

  /**
   * Money given back on an order, all of it or a part (ADR 0135 d1): kept on
   * the order, the pieces returned to stock when the owner says so, a credit
   * note for that part once the order has an invoice, and the buyer told.
   * Asked of the extension whose way paid, when it answers `checkout.refund`
   * and the owner chose it; that failing, nothing is kept. When everything is
   * given back the order is `refunded`.
   */
  async function giveRefund(order: Order, asked: Record<string, unknown>, by: string, url: URL | null): Promise<{ order: Order; refund: Refund } | { error: string; status: number }> {
    if (!paidFor(order) || isFinal(order.state)) return { error: 'money is given back only on an order that was paid and stands', status: 409 };
    const lines = Array.isArray(asked.lines) ? asked.lines.slice(0, 200).map((x) => ({ index: Number((x as Record<string, unknown>)?.index), quantity: Number((x as Record<string, unknown>)?.quantity) })) : [];
    const worked = refundOf(order.data, {
      lines,
      shipping: asked.shipping === true,
      extra: Math.round(Number(asked.extra ?? 0)),
      ...(typeof asked.extraRate === 'number' ? { extraRate: asked.extraRate } : {}),
    });
    if ('error' in worked) return { error: worked.error, status: 400 };
    if (worked.extra && order.data.vat && !(await settingsOf()).rates.includes(worked.extra.rate) && !order.data.lines.some((l) => l.rate === worked.extra?.rate)) return { error: 'that is not a VAT rate of the shop', status: 400 };
    const way: RefundWay = asked.way === 'provider' ? 'provider' : asked.way === 'card' ? 'card' : 'owner';
    const reason = String(asked.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, REFUND_REASON_MAX);
    const refund: Refund = {
      id: String((order.data.refunds?.length ?? 0) + 1),
      at: new Date().toISOString(),
      by: by.slice(0, 100),
      ...worked,
      restock: asked.restock === true,
      reason,
      way,
      said: '',
    };
    if (way === 'provider') {
      const refunder = refunderOf();
      if (!byExtension(order.data.payment) || !refunder || !(await refunder.can(order.data.payment))) return { error: 'the way this order was paid gives nothing back by itself: give the money back yourself', status: 409 };
      // What a gift card paid (ADR 0135 d2) was never the provider's to give back.
      const byProvider = dueOf(order.data.totals) - (order.data.refunds ?? []).filter((r) => r.way === 'provider').reduce((n, r) => n + r.total, 0);
      if (refund.total > byProvider) return { error: `the payment took only ${byProvider} of this order; a gift card paid the rest: give that back as a gift card`, status: 409 };
      // One refund at a time is asked of the provider: another, even one that read the order after this claim, waits for its answer.
      if (order.data.giving && Date.now() - Date.parse(order.data.giving.at) < GIVING_MS) return { error: 'money is being given back on this order already: wait, then open it again', status: 409 };
      // Claimed before the money moves, on the order itself: of two people giving money back at once, only one asks the extension.
      const read = order.updatedAt;
      const readData = JSON.stringify(order.data);
      const claimed = new Date(Math.max(Date.now(), Date.parse(read) + 1)).toISOString();
      const giving: OrderData = { ...order.data, giving: { id: refund.id, at: claimed } };
      if ((await db.changed('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ? AND updated_at = ?', [JSON.stringify(giving), claimed, order.id, read])) !== 1) {
        return { error: 'someone else changed this order: open it again', status: 409 };
      }
      order = { ...order, data: giving, updatedAt: claimed };
      try {
        refund.said = await refunder.refund(order.data.payment, { order: askOf(order), refund: { id: refund.id, amount: refund.total, currency: order.data.currency, reason } });
      } catch (error) {
        // Nothing was given back: the order is left as it was read.
        await db.run('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ? AND updated_at = ?', [readData, read, order.id, claimed]);
        return { error: error instanceof Error ? error.message : String(error), status: 502 };
      }
    }
    // Onto a new gift card (ADR 0135 d2): its code made now, the card kept once the refund is.
    const code = way === 'card' ? newGiftCode() : '';
    if (code) refund.said = lastFour(code);
    const refunds = [...(order.data.refunds ?? []), refund];
    const whole = refundedWhole({ ...order.data, refunds });
    const at = new Date().toISOString();
    const state: OrderState = whole ? 'refunded' : order.state;
    const { giving: _given, ...kept } = order.data;
    const data: OrderData = { ...kept, refunds, history: whole ? [...order.data.history, { state, at }] : order.data.history };
    // Kept only on the order as it was read: two people giving money back do not both give it.
    if ((await db.changed('UPDATE shop_orders SET state = ?, data = ?, updated_at = ? WHERE id = ? AND updated_at = ?', [state, JSON.stringify(data), at, order.id, order.updatedAt])) !== 1) {
      return { error: 'someone else changed this order: open it again', status: 409 };
    }
    const next: Order = { ...order, state, data, updatedAt: at };
    if (refund.restock && refund.lines.length) await giveBack(order, refund.lines);
    if (code) await refundCard(next, refund, code);
    const site = await store.site();
    await tell(order.email, 'orderRefunded', next, orderLink(site, url, next), { refund: moneyText(refund.total, order.data.currency, order.language) });
    told('order.refunded', next, refund);
    const settings = await settingsOf();
    if (settings.invoices !== 'off' && (await canInvoice()) && (await invoiceRow(order.id, 'invoice'))?.state === 'made' && withoutGifts(refundedPart(next, refund))) {
      if (await queueInvoice(order.id, 'refund', new Date(), refund.id)) void invoiceChores(new Date()).catch(() => {});
    }
    return { order: next, refund };
  }

  /** Money given back as a new gift card (ADR 0135 d2), in the order's currency, e-mailed to the buyer. */
  async function refundCard(order: Order, refund: Refund, code: string): Promise<void> {
    const { giftMonths } = await settingsOf();
    const now = new Date().toISOString();
    const to = { name: order.data.buyer.name, email: order.email, from: '', message: refund.reason, day: '' };
    await db.run(
      'INSERT INTO shop_gift_cards (id, last4, currency, value, balance, state, ends, source, order_id, made_for, recipient, code, send_at, sent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [giftId(code), lastFour(code), order.data.currency, refund.total, refund.total, 'active', giftEnds(new Date(), giftMonths), 'refund', order.id, `${order.id}:refund:${refund.id}`, JSON.stringify(to), '', today(), '', now, now],
    );
    const card = await cardBy(giftId(code));
    if (card) await sendCard(card, code, order.language, { name: order.data.buyer.name, email: order.email });
  }

  /** What the Orders screen offers to give back (ADR 0135 d1): what is left, and whether the way that paid gives money back by itself. */
  async function refundOffer(order: Order): Promise<{ left: ReturnType<typeof refundable>; provider: boolean }> {
    const refunder = refunderOf();
    const provider = byExtension(order.data.payment) && refunder ? await refunder.can(order.data.payment).catch(() => false) : false;
    return { left: refundable(order.data), provider };
  }

  /** What the Orders screen shows of an order's invoices (ADR 0081 d2): whether they are on, who makes them, and each asked for. */
  async function invoicing(order: Order): Promise<{ when: ShopSettings['invoices']; maker: ShopSettings['maker']; by: string; list: (InvoiceRow & { sent: InvoiceSent[] })[] }> {
    const { invoices: when, maker } = await settingsOf();
    const by = when === 'off' || maker === 'uhlaka' ? null : await invoicerOf()?.who().catch(() => null);
    const sent = await sentOf(order.id);
    return { when, maker, by: maker === 'uhlaka' ? DISPLAY_NAME : (by?.title ?? ''), list: (await invoicesOf(order.id)).map((i) => ({ ...i, sent: sent[i.id] ?? [] })) };
  }

  /** An order as the admin lists it. */
  const listed = (o: Order) => ({ id: o.id, number: o.number, state: o.state, createdAt: o.createdAt, name: o.data.buyer.name, email: o.email, total: o.total, currency: o.data.currency, items: o.data.lines.reduce((n, l) => n + l.quantity, 0) });

  /** One CSV cell: quoted when it must be, and never read as a formula by a spreadsheet. */
  const cell = (value: string | number): string => {
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text) && typeof value === 'string') text = `'${text}`;
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  async function admin(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response> {
    if (url.pathname === '/api/shop/invoices.zip') {
      // The invoices the site made (ADR 0122 d4), for the accountant: a list, and each one's PDF and file.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') ?? '') ? (url.searchParams.get('month') as string) : '';
      const kept = await db.rows<Row>('SELECT * FROM shop_invoice_docs ORDER BY created_at, code');
      const docs = kept.map((r) => ({ doc: JSON.parse(String(r.data)) as InvoiceDoc, invoice: String(r.invoice_id), pdf: String(r.pdf ?? ''), xml: String(r.xml ?? '') })).filter((d) => !month || d.doc.issued.startsWith(month));
      // Where the extensions sent each (ADR 0122 d5): "e-Factura (ANAF): accepted 5012345678".
      const sent = new Map<string, string>();
      for (const r of await db.rows<Row>('SELECT * FROM shop_invoice_sent ORDER BY created_at')) {
        const s = asSent(r);
        const words = `${s.place}: ${s.state}${s.reference ? ` ${s.reference}` : ''}`;
        sent.set(String(r.invoice_id), sent.has(String(r.invoice_id)) ? `${sent.get(String(r.invoice_id))}; ${words}` : words);
      }
      const files = new Map<string, string | Uint8Array>();
      const head = ['number', 'kind', 'issued', 'due', 'cancels', 'order', 'buyer', 'company', 'tax code', 'country', 'without VAT', 'VAT', 'total', 'paid', 'currency', 'sent to'];
      const lines = docs.map(({ doc, invoice }) =>
        [
          doc.number,
          doc.kind,
          doc.issued,
          doc.due,
          doc.of?.number ?? '',
          doc.order.number,
          doc.buyer.name,
          doc.buyer.company?.name ?? '',
          doc.buyer.company?.taxCode ?? '',
          doc.buyer.country,
          ((doc.kind === 'credit' ? -1 : 1) * doc.totals.taxable / 100).toFixed(2),
          ((doc.kind === 'credit' ? -1 : 1) * doc.totals.vat / 100).toFixed(2),
          ((doc.kind === 'credit' ? -1 : 1) * doc.totals.total / 100).toFixed(2),
          (doc.totals.paid / 100).toFixed(2),
          doc.currency,
          sent.get(invoice) ?? '',
        ]
          .map(cell)
          .join(','),
      );
      files.set('invoices.csv', `\ufeff${[head.join(','), ...lines].join('\r\n')}\r\n`);
      for (const { doc, pdf, xml } of docs) {
        const name = doc.number.replace(/[^A-Za-z0-9._-]+/g, '-');
        for (const [fileId, ext] of [[pdf, 'pdf'], [xml, 'xml']] as const) {
          const file = fileId ? await store.extensionFile(fileId) : null;
          if (file) files.set(`${name}.${ext}`, file.bytes);
        }
      }
      return new Response(zipFiles(files) as Uint8Array<ArrayBuffer>, {
        headers: { 'content-type': 'application/zip', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="invoices${month ? `-${month}` : ''}.zip"` },
      });
    }
    if (url.pathname === '/api/shop/orders' || url.pathname === '/api/shop/orders.csv') {
      const settings = await settingsOf();
      // The owner's, and the editors' when the owner allows it (ADR 0065 d7).
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (url.pathname === '/api/shop/orders.csv') {
        if (request.method !== 'GET') return json({ error: 'not found' }, 404);
        const orders = (await db.rows<Row>('SELECT * FROM shop_orders ORDER BY number')).map(asOrder);
        const head = ['number', 'date', 'state', 'name', 'email', 'phone', 'address', 'company', 'tax code', 'products', 'subtotal', 'coupon', 'discount', 'delivery', 'total', 'currency', 'payment', 'tracking'];
        const rows = orders.map((o) => {
          const b = o.data.buyer;
          return [
            o.number,
            o.createdAt,
            o.state,
            b.name,
            o.email,
            b.phone,
            o.data.shipping.pickup ? o.data.shipping.name : [b.street, b.postcode, b.town, b.county].filter(Boolean).join(', '),
            b.company?.name ?? '',
            b.company?.taxCode ?? '',
            o.data.lines.map((l) => `${l.quantity} × ${l.name}${l.variant ? ` (${l.variant})` : ''}`).join('; '),
            (o.data.totals.subtotal / 100).toFixed(2),
            o.data.totals.coupon ?? '',
            ((o.data.totals.discount ?? 0) / 100).toFixed(2),
            (o.data.totals.shipping / 100).toFixed(2),
            (o.data.totals.total / 100).toFixed(2),
            o.data.currency,
            o.data.payment,
            o.data.tracking,
          ]
            .map(cell)
            .join(',');
        });
        return new Response(`﻿${[head.join(','), ...rows].join('\r\n')}\r\n`, {
          headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="orders.csv"' },
        });
      }
      const id = url.searchParams.get('id') ?? String(body.id ?? '');
      if (request.method === 'GET' && !id) {
        const state = url.searchParams.get('state') ?? '';
        const rows = (ORDER_STATES as readonly string[]).includes(state)
          ? await db.rows<Row>('SELECT * FROM shop_orders WHERE state = ? ORDER BY number DESC', [state])
          : await db.rows<Row>('SELECT * FROM shop_orders ORDER BY number DESC');
        return json({ orders: rows.map(asOrder).map(listed) });
      }
      const order = await orderBy('id', id);
      if (!order) return json({ error: 'there is no such order' }, 404);
      if (request.method === 'PUT') {
        const changed = await change(order, body, url);
        return 'error' in changed ? json({ error: changed.error }, changed.status) : json(changed);
      }
      if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      return json({ order, invoices: await invoicing(order), downloads: await downloadsOf(order.id), owed: paidFor(order) ? false : await filesOwed(order), refund: await refundOffer(order) });
    }
    if (url.pathname === '/api/shop/refund') {
      // Money given back, all or a part (ADR 0135 d1): whoever handles the orders.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      const order = await orderBy('id', String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      const done = await giveRefund(order, body, me.name || me.email, url);
      if ('error' in done) return json({ error: done.error }, done.status);
      return json({ order: done.order, refund: done.refund, invoices: await invoicing(done.order), offer: await refundOffer(done.order) });
    }
    if (url.pathname === '/api/shop/downloads') {
      // New links to a buyer's files (ADR 0126 d4): from the files the products give now, for a new period, sent to the buyer.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      const order = await orderBy('id', String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      if (isFinal(order.state) || !paidFor(order)) return json({ error: 'files are given only for an order that was paid and stands' }, 409);
      if (!(await grant(order, true))) return json({ error: 'the products of this order give no files now' }, 409);
      return json({ downloads: await downloadsOf(order.id) });
    }
    if (url.pathname === '/api/shop/reviews/picture') {
      // A picture of a review (ADR 0135 d7), seen by whoever handles the reviews, shown or not.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles reviews' }, 403);
      return pictureOf(url.searchParams.get('id') ?? '', false);
    }
    if (url.pathname === '/api/shop/carts') {
      // Carts left behind (ADR 0135 d3): how many in the last 30 days, how many reminded, how many brought back;
      // and for each e-mail of the series (ADR 0153 d3), how many carts were sent it and how many it brought back (the last one each was sent).
      if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      const rows = await db.rows<Row>('SELECT state, token FROM shop_cart_mails');
      const mails = Array.from({ length: CART_MAILS_MAX }, () => ({ sent: 0, back: 0 }));
      for (const row of rows) {
        const count = Math.min(sentCount(row), CART_MAILS_MAX);
        for (let i = 0; i < count; i++) (mails[i] as { sent: number }).sent++;
        if (row.state === 'back' && count) (mails[count - 1] as { back: number }).back++;
      }
      return json({
        left: rows.length,
        reminded: rows.filter((r) => r.state !== 'waiting').length,
        back: rows.filter((r) => r.state === 'back').length,
        mails: mails.slice(0, Math.max((await settingsOf()).carts.mails.length, ...mails.map((m, i) => (m.sent ? i + 1 : 0)))),
      });
    }
    if (url.pathname === '/api/shop/reviews') {
      // Whoever handles the orders handles the reviews (ADR 0126 d1).
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles reviews' }, 403);
      return reviewsApi(request, url, body);
    }
    if (url.pathname === '/api/shop/files') {
      // A file a product gives its buyers (ADR 0126 d2): the body is the file itself, as for the library.
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      if (Number(request.headers.get('content-length') ?? 0) > UPLOAD_MAX_BYTES) return json({ error: `the file is too large: at most ${UPLOAD_MAX_BYTES / 1024 / 1024} MB` }, 413);
      try {
        return json({ file: await store.addShopFile(new Uint8Array(await request.arrayBuffer()), url.searchParams.get('label') ?? '') });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    if (url.pathname === '/api/shop/invoice') {
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      const order = await orderBy('id', String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      const done = await invoiceNow(order);
      return 'error' in done ? json({ error: done.error }, done.status) : json({ said: done.said, invoices: await invoicing(order) });
    }
    if (url.pathname === '/api/shop/coupons') {
      const settings = await settingsOf();
      // Whoever handles the orders handles the coupons.
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles coupons' }, 403);
      return couponsApi(request, url, body);
    }
    if (url.pathname === '/api/shop/giftcards') {
      const settings = await settingsOf();
      // Whoever handles the orders handles the gift cards (ADR 0135 d2).
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles gift cards' }, 403);
      return giftCardsApi(request, url, body, settings);
    }
    if (url.pathname !== '/api/shop/stock') return json({ error: 'not found' }, 404);
    return stockApi(request, url, body);
  }

  /** Every gift card, newest first (the Gift cards screen, ADR 0135 d2): never a code. */
  const giftCards = async (): Promise<GiftCard[]> => (await db.rows<Row>('SELECT * FROM shop_gift_cards ORDER BY created_at DESC LIMIT 1000')).map(asCard);

  /**
   * `/api/shop/giftcards` (ADR 0135 d2): every card (GET), one with where it
   * was used (`GET ?id=`), one made by hand (POST: `value` as typed,
   * `currency`, who it is for; its code answered once), one stopped or
   * started again (PUT `{ id, state }`).
   */
  async function giftCardsApi(request: Request, url: URL, body: Record<string, unknown>, settings: ShopSettings): Promise<Response> {
    if (request.method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      if (!id) return json({ cards: await giftCards() });
      const card = await cardBy(id);
      if (!card) return json({ error: 'there is no such gift card' }, 404);
      const uses: { order: string; number: number; value: number; at: string }[] = [];
      for (const r of await db.rows<Row>('SELECT * FROM shop_gift_uses WHERE card = ? ORDER BY created_at', [id])) {
        const order = await orderBy('id', String(r.order_id));
        uses.push({ order: String(r.order_id), number: order?.number ?? 0, value: Number(r.value), at: String(r.created_at) });
      }
      return json({ card, uses });
    }
    if (request.method === 'POST') {
      const value = moneyOf(typeof body.value === 'number' ? String(body.value) : body.value);
      if (!value) return json({ error: 'a gift card is worth a sum above nought' }, 400);
      const main = (await store.site()).business?.currency || 'RON';
      const currency = String(body.currency ?? main);
      if (currency !== main && !settings.currencies.some((c) => c.code === currency)) return json({ error: 'the shop does not sell in that currency' }, 400);
      if (Number((await one('SELECT COUNT(*) AS n FROM shop_gift_cards', []))?.n ?? 0) >= 100_000) return json({ error: 'the shop keeps too many gift cards' }, 409);
      const to = giftToOf(isObject(body.to) ? body.to : {}, today());
      const months = body.months === undefined ? settings.giftMonths : Math.max(0, Math.min(120, Math.floor(Number(body.months)) || 0));
      const site = await store.site();
      const made = await makeCard({ value, currency, source: 'owner', order: '', madeFor: `owner:${crypto.randomUUID()}`, to, months, language: site.language, buyer: { name: to.name, email: to.email } });
      return json({ card: made.card, code: made.code, cards: await giftCards() });
    }
    if (request.method === 'PUT') {
      const state = body.state === 'stopped' ? 'stopped' : body.state === 'active' ? 'active' : '';
      if (!state) return json({ error: 'a gift card is active or stopped' }, 400);
      if ((await db.changed('UPDATE shop_gift_cards SET state = ?, updated_at = ? WHERE id = ?', [state, new Date().toISOString(), String(body.id ?? '')])) !== 1) return json({ error: 'there is no such gift card' }, 404);
      return json({ cards: await giftCards() });
    }
    return json({ error: 'not found' }, 404);
  }

  /** A review as the Reviews screen lists it (ADR 0126 d1): with the order it came from, by number. */
  const listedReview = (r: Row, numbers: Map<string, number>) => ({
    id: String(r.id),
    product: String(r.product),
    order: numbers.get(String(r.order_id)) ?? 0,
    orderId: String(r.order_id),
    name: String(r.name),
    stars: Number(r.stars),
    body: String(r.body),
    language: String(r.language),
    state: r.state === 'shown' ? 'shown' : 'waiting',
    answer: String(r.answer),
    at: String(r.created_at),
    updated: String(r.updated_at),
  });
  /**
   * The Reviews screen (ADR 0126 d1): GET lists them, those waiting first;
   * PUT shows or hides one and sets the shop's answer; DELETE takes one away.
   * A change to what a product's page shows builds it again.
   */
  async function reviewsApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response> {
    const list = async (): Promise<Response> => {
      const rows = await db.rows<Row>("SELECT * FROM shop_reviews ORDER BY CASE WHEN state = 'waiting' THEN 0 ELSE 1 END, updated_at DESC, id");
      const numbers = new Map<string, number>();
      for (const id of new Set(rows.map((r) => String(r.order_id)))) {
        const n = await one('SELECT number FROM shop_orders WHERE id = ?', [id]);
        if (n) numbers.set(id, Number(n.number));
      }
      const pictures = new Map<string, string[]>();
      for (const r of await db.rows<Row>('SELECT id, review FROM shop_review_pictures ORDER BY created_at, id')) pictures.set(String(r.review), [...(pictures.get(String(r.review)) ?? []), `/api/shop/reviews/picture?id=${String(r.id)}`]);
      return json({ reviews: rows.map((r) => ({ ...listedReview(r, numbers), pictures: pictures.get(String(r.id)) ?? [] })) });
    };
    if (request.method === 'GET') return list();
    const id = String(url.searchParams.get('id') ?? body.id ?? '');
    const row = id ? await one('SELECT * FROM shop_reviews WHERE id = ?', [id]) : null;
    if (!row) return json({ error: 'there is no such review' }, 404);
    if (request.method === 'DELETE') {
      await db.run('DELETE FROM shop_reviews WHERE id = ?', [id]);
      // Its pictures go with it (ADR 0135 d7).
      await dropPictures(id);
      if (row.state === 'shown') await store.touch();
      return list();
    }
    if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
    const state = body.state === 'shown' || body.state === 'waiting' ? body.state : String(row.state);
    const answer = typeof body.answer === 'string' ? body.answer.slice(0, REVIEW_MAX).replace(/\r\n?/g, '\n').trim() : String(row.answer);
    if (state === row.state && answer === row.answer) return list();
    await db.run('UPDATE shop_reviews SET state = ?, answer = ? WHERE id = ?', [state, answer, id]);
    if (state === 'shown' || row.state === 'shown') await store.touch();
    return list();
  }

  const coupons = async (): Promise<Coupon[]> => readCoupons(db);

  /**
   * Keeps a coupon (ADR 0065 d8), by its code: a new one, or one changed with
   * its uses so far kept. Null, and why, when it is not one.
   */
  async function saveCoupon(input: unknown): Promise<{ coupon: Coupon } | { error: string }> {
    const coupon = normalizeCoupon(input);
    if (!coupon) return { error: 'a coupon needs a code (letters, digits, "-" and "_") and what it takes off: a percentage from 1 to 100, a sum, or free delivery' };
    const before = await couponOf(coupon.code);
    if (!before && Number((await one('SELECT COUNT(*) AS n FROM shop_coupons', []))?.n ?? 0) >= MAX_COUPONS) return { error: `a shop keeps at most ${MAX_COUPONS} coupons: delete some that ended first` };
    const kept = { ...coupon, used: before?.used ?? 0 };
    await db.run(
      db.upsert('shop_coupons', ['code', 'kind', 'value', 'ends', 'uses', 'used', 'minimum', 'created_at'], ['code'], ['kind', 'value', 'ends', 'uses', 'minimum']),
      [kept.code, kept.kind, kept.value, kept.ends, kept.uses, kept.used, kept.minimum, new Date().toISOString()],
    );
    await keepLimits(db, kept);
    return { coupon: kept };
  }

  /** `/api/shop/coupons`: every coupon (GET), one kept by its code (PUT), one deleted (`DELETE ?code=`). */
  async function couponsApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response> {
    if (request.method === 'GET') return json({ coupons: await coupons() });
    if (request.method === 'PUT') {
      const saved = await saveCoupon(body);
      return 'error' in saved ? json(saved, 400) : json({ ...saved, coupons: await coupons() });
    }
    if (request.method === 'DELETE') {
      const code = couponCode(url.searchParams.get('code') ?? body.code);
      if (!code || (await db.changed('DELETE FROM shop_coupons WHERE code = ?', [code])) !== 1) return json({ error: 'there is no such coupon' }, 404);
      await db.run('DELETE FROM shop_coupon_limits WHERE code = ?', [code]);
      return json({ coupons: await coupons() });
    }
    return json({ error: 'not found' }, 404);
  }

  /** What is left of a product, set whole: a combination not given is forgotten. */
  async function keepStock(product: string, sold: Product, given: Record<string, unknown>): Promise<void> {
    const before = await left(product);
    const keys = sold.options.length ? combinations(sold.options) : [''];
    let crossed = false;
    await db.run('DELETE FROM shop_stock WHERE product = ?', [product]);
    for (const key of keys) {
      // On backorder (ADR 0151 d2) the stock may stand below nought by what is owed; it stays so when saved again.
      const typed = given[key];
      const owed = sold.backorders && typeof typed !== 'object' && /^\s*-\d{1,9}\s*$/.test(String(typed ?? '')) ? Number(String(typed).trim()) : null;
      const quantity = owed ?? quantityOf(typed);
      if (quantity !== null) await db.run('INSERT INTO shop_stock (id, product, variant, quantity) VALUES (?, ?, ?, ?)', [stockId(product, key), product, key, quantity]);
      if ((quantity ?? 0) > 0 !== (before[key] ?? 0) > 0) crossed = true;
      // Back above its number, or back at all (ADR 0135 d4): only while it is counted.
      if (quantity !== null) await stockRose(product, key, before[key] ?? 0, quantity).catch(() => undefined);
    }
    // A product that ran out or came back: its page says so once built again.
    if (crossed) await store.touch();
  }

  /**
   * `/api/shop/stock?kind=<type>&slug=<entry>`: what is left of a product, by
   * combination ('' for the product itself). PUT sets it; a combination the
   * product is not sold in is not kept, and one left empty is forgotten.
   * Editors set it, as they write the product (ADR 0065 d2).
   */
  async function stockApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response> {
    const kind = String(url.searchParams.get('kind') ?? body.kind ?? '');
    const at = String(url.searchParams.get('slug') ?? body.slug ?? '');
    const type = (await store.site()).types.find((t) => t.id === kind && t.sells);
    if (!type) return json({ error: 'that type does not sell' }, 404);
    const slug = (await store.locateEntry(type.id, at))?.of ?? at;
    const entry = await store.entryDraft(type.id, slug);
    if (!entry?.product) return json({ error: 'there is no such product' }, 404);
    const product = `${type.id}/${slug}`;
    if (request.method === 'PUT') {
      await keepStock(product, entry.product, isObject(body.stock) ? body.stock : {});
    } else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
    // How many wait to hear it is back (ADR 0135 d4), by combination.
    return json({ stock: await left(product), waiting: await waitingFor(product) });
  }

  return {
    reviews: reviewsShown,
    async restock(type, slug, stock) {
      const sold = (await store.entryDraft(type, slug))?.product;
      const product = `${type}/${slug}`;
      if (sold) await keepStock(product, sold, { ...(await left(product)), ...stock });
    },
    async stock() {
      const out: Record<string, number> = {};
      for (const row of await db.rows<Row>('SELECT product, variant, quantity FROM shop_stock')) {
        const [type, ...rest] = String(row.product).split('/');
        out[stockKey(type as string, rest.join('/'), String(row.variant))] = Number(row.quantity);
      }
      return out;
    },
    admin,
    fetch,
    async chores(now) {
      // Carts left behind are reminded before the old ones are forgotten (ADR 0135 d3).
      await remindCarts(now).catch(() => undefined);
      await db.run('DELETE FROM shop_carts WHERE updated_at <= ?', [new Date(now.getTime() - CART_DAYS * DAY).toISOString()]);
      // Addresses that waited six months for stock are forgotten (ADR 0135 d4).
      await db.run('DELETE FROM shop_stock_waits WHERE created_at <= ?', [new Date(now.getTime() - WAIT_DAYS * DAY).toISOString()]);
      // Reviews asked for (ADR 0135 d6).
      await askReviews(now).catch(() => undefined);
      await invoiceChores(now);
      // Gift cards whose day came (ADR 0135 d2): sent, and their codes forgotten.
      for (const row of await db.rows<Row>("SELECT * FROM shop_gift_cards WHERE code <> '' AND state = 'active' AND send_at <= ? ORDER BY send_at LIMIT 20", [today(now)])) {
        const card = asCard(row);
        const order = card.order ? await orderBy('id', card.order) : null;
        await sendCard(card, String(row.code), order?.language ?? (await store.site()).language, { name: order?.data.buyer.name ?? '', email: order?.email ?? '' }).catch(() => undefined);
      }
      // A sale planned (ADR 0151 d1): the day one starts or ends, the site is drawn again, and its pages say the price of the day.
      await saleChores(now).catch(() => undefined);
      // Today's exchange rates (ADR 0134 d2), about once a day, only while the shop sells in another currency.
      if ((await settingsOf()).currencies.length) await keepRates(store, now).catch(() => undefined);
    },
    ordersOf,
    async wishlistData(visitorId) {
      return wishlistOf(visitorId);
    },
    async forgetVisitor(visitorId) {
      await db.run('DELETE FROM shop_wishlists WHERE id = ?', [visitorId]);
    },
    lent: {
      get: async (id) => {
        const order = await orderBy('id', String(id));
        if (!order) return null;
        // Whether the way that paid gives it back by itself (ADR 0148 d3): a booking's page offers to cancel it only then.
        const refundable = paidFor(order) && !isFinal(order.state) && (await refundOffer(order)).provider;
        return { ...lentOrder(order), refundable };
      },
      again,
      changePlan,
      make,
      rest,
      paid: (id) => changeFor(id, (o) => (o.state === 'waiting' ? { state: 'paid' } : null)),
      refunded: (id) => changeFor(id, (o) => (o.state === 'refunded' ? null : { state: 'refunded' })),
      refund: async (id, by, reason, part) => {
        const order = await orderBy('id', String(id));
        if (!order) throw new Error('there is no such order');
        // All that is left of it, through the way that paid (ADR 0148 d3); nothing kept when that way cannot.
        const left = refundable(order.data);
        // Or so many of one line (ADR 0153 d1): one date of a series, never more than is left of it.
        if (part && !(Number.isInteger(part.line) && Number.isInteger(part.quantity) && part.quantity >= 1 && part.quantity <= (left.lines[part.line] ?? 0))) throw new Error('that part of the order is not left to give back');
        const lines = part ? [{ index: part.line, quantity: part.quantity }] : left.lines.map((quantity, index) => ({ index, quantity })).filter((l) => l.quantity > 0);
        const done = await giveRefund(order, { lines, shipping: !part && left.shipping > 0, extra: 0, way: 'provider', reason }, by, null);
        if ('error' in done) throw new Error(done.error);
        return lentOrder(done.order);
      },
      tracking: (id, tracking) => changeFor(id, () => ({ tracking: String(tracking) })),
      sent: (id, tracking) =>
        changeFor(id, (o) => {
          const number = String(tracking ?? '').trim();
          if (onward(o, 'sent')) return { state: 'sent', ...(number ? { tracking: number } : {}) };
          // Already on its way: only a tracking number it lacks is added.
          return number && !o.data.tracking && !isFinal(o.state) ? { tracking: number } : null;
        }),
      completed: (id) => changeFor(id, (o) => (onward(o, 'completed') ? { state: 'completed' } : null)),
      invoiceSent,
    },
    formOrder,
  };

  /** Where an extension sent an invoice the site made, kept as {@link OrdersLent.invoiceSent} says. */
  async function invoiceSent(extension: string, invoice: string, said: SentAsked): Promise<InvoiceSent> {
    const id = String(invoice ?? '').slice(0, 200);
    const row = id ? await one('SELECT * FROM shop_invoices WHERE id = ?', [id]) : null;
    // Only an invoice the site made is told to extensions (ADR 0122 d5): one an app made was sent on by the app.
    if (!row || !(await one('SELECT code FROM shop_invoice_docs WHERE invoice_id = ?', [id]))) throw new Error('there is no such invoice made by the site');
    const state = SENT_STATES.find((x) => x === said.state);
    if (!state) throw new Error(`an invoice sent on is ${SENT_STATES.join(', ')}`);
    const place = oneLine(said.place, 80);
    if (!place) throw new Error('say where the invoice was sent: "e-Factura (ANAF)"');
    const link = oneLine(said.link, 500);
    if (link && !/^https:\/\/[^\s/]+/i.test(link)) throw new Error('a link is an https:// address');
    const at = new Date().toISOString();
    const key = sentId(id, extension);
    const values = [place, state, oneLine(said.reference, 120), oneLine(said.said, 1000), link, at];
    const kept = await one('SELECT id FROM shop_invoice_sent WHERE id = ?', [key]);
    if (kept) await db.run('UPDATE shop_invoice_sent SET place = ?, state = ?, reference = ?, said = ?, link = ?, updated_at = ? WHERE id = ?', [...values, key]);
    else await db.run('INSERT INTO shop_invoice_sent (place, state, reference, said, link, updated_at, id, order_id, invoice_id, extension, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [...values, key, String(row.order_id), id, extension, at]);
    return asSent((await one('SELECT * FROM shop_invoice_sent WHERE id = ?', [key])) as Row);
  }

  /** Where the extensions sent an order's invoices (ADR 0122 d5), by the invoice's id. */
  async function sentOf(order: string): Promise<Record<string, InvoiceSent[]>> {
    const by: Record<string, InvoiceSent[]> = {};
    for (const r of await db.rows<Row>('SELECT * FROM shop_invoice_sent WHERE order_id = ? ORDER BY created_at', [order])) (by[String(r.invoice_id)] ??= []).push(asSent(r));
    return by;
  }

  /**
   * The ways to pay: the shop's own, then those the extensions offer (ADR
   * 0076 d4.1). Payment on delivery only for what is delivered: not for an
   * order an extension made (ADR 0114 d2).
   */
  async function choicesFor(settings: ShopSettings, language: string, providers: ShopProviders | undefined, delivered: boolean): Promise<PaymentChoice[]> {
    const said = wordsFor(language);
    return [
      ...(settings.transfer.on ? [{ id: 'transfer', label: said.checkoutTransfer, hint: said.checkoutTransferHint }] : []),
      ...(settings.cod && delivered ? [{ id: 'cod', label: said.checkoutCod, hint: '' }] : []),
      ...(providers ? await providers.payments(language).catch(() => []) : []),
    ];
  }

  /**
   * The price of one of a line on the days it is for (ADR 0153 d1): the
   * dearest of the product's rules by day or season that holds on each,
   * else its price now. Days of different prices are refused: they are lines
   * of their own.
   */
  async function priceForDays(site: Site, product: string, base: number, days: string[]): Promise<number> {
    const [typeId, ...rest] = product.split('/');
    const type = site.types.find((t) => t.id === typeId && t.sells);
    const field = type?.fields.find((f) => f.prices && f.kind === 'longtext');
    const entry = type && field ? await store.publishedEntry(type.id, rest.join('/')).catch(() => null) : null;
    const rules = field && entry ? parsePriceRules(entry.fields?.[field.key]).rules : [];
    const prices = new Set(days.map((day) => priceOn(rules, day, base)));
    if (prices.size > 1) throw new Error('the days of one line have different prices: give each price a line of its own');
    const [price] = [...prices];
    if (typeof price !== 'number' || price <= 0) throw new Error(`"${product.slice(0, 80)}" has no price on those days`);
    return price;
  }

  /** An order an extension makes (ADR 0114 d2), of one line or several (ADR 0153 d1), as {@link OrdersLent.make} says. */
  async function make(asked: MakeOrder): Promise<LentOrder & { link: string }> {
    const email = cleanEmail(String(asked.email ?? '').slice(0, 300));
    const name = String(asked.name ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 120);
    const phone = String(asked.phone ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 40);
    if (!email) throw new Error('an order is made for an e-mail address');
    if (!name) throw new Error('an order is made for a name');
    const percent = asked.deposit === undefined || asked.deposit === null || asked.deposit === 0 ? 0 : Number(asked.deposit);
    if (percent !== 0 && !(Number.isInteger(percent) && percent >= DEPOSIT_MIN && percent <= DEPOSIT_MAX)) throw new Error(`a deposit is ${DEPOSIT_MIN} to ${DEPOSIT_MAX} percent of the whole`);
    const site = await store.site();
    const settings = await settingsOf();
    const several = asked.lines !== undefined && asked.lines !== null;
    if (several && (!Array.isArray(asked.lines) || !asked.lines.length || asked.lines.length > MAKE_LINES_MAX)) throw new Error(`an order an extension makes has 1 to ${MAKE_LINES_MAX} lines`);
    const askedLines = (several ? (asked.lines as unknown[]) : [asked]).map((l) => (isObject(l) ? l : {}) as Record<string, unknown>);
    const lines: OrderData['lines'] = [];
    /** What a coupon limited to some lines reads of each (ADR 0154 d1). */
    const taking: { categories: string[]; onSale: boolean }[] = [];
    for (const one of askedLines) {
      const product = String(one.product ?? '').slice(0, 200);
      const detail = String(one.detail ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 120);
      // The days it is for (ADR 0153 d1): each a real day, once, one of it a day.
      const days = one.on === undefined || one.on === null ? null : Array.isArray(one.on) ? one.on.map(String) : [String(one.on)];
      if (days && (!days.length || days.length > MAKE_QUANTITY_MAX || new Set(days).size !== days.length || days.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))))) throw new Error('a line is for days such as 2027-07-03, each once');
      // The nights of a stay (ADR 0148 d1): a whole number, 1 when not given; the number of its days when it names them.
      const quantity = one.quantity === undefined || one.quantity === null ? (days?.length ?? 1) : Number(one.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAKE_QUANTITY_MAX) throw new Error(`an order an extension makes counts 1 to ${MAKE_QUANTITY_MAX} of its product`);
      if (days && days.length !== quantity) throw new Error('a line that names its days counts one of it a day');
      const now = await resolve(site, settings, { product, variant: '', quantity });
      if (now.price === null) throw new Error(`"${product.slice(0, 80)}" is not sold: it has no price, or it has options`);
      if (now.renews) throw new Error(`${now.name} renews: it is bought through the cart`);
      const price = days ? await priceForDays(site, product, now.price, days) : now.price;
      lines.push({ product: now.product, variant: '', name: now.name, sku: now.sku, weight: now.weight, price, quantity, rate: settings.vat ? now.rate : 0, ...(detail ? { detail } : {}) });
      taking.push({ categories: now.categories ?? [], onSale: now.onSale === true });
    }
    const language = languageOf(site, String(asked.language ?? ''));
    // A coupon the buyer typed (ADR 0148 d2): checked as the cart checks one, on the whole order, and one use taken, as checkout takes it.
    const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
    const typed = couponCode(String(asked.coupon ?? '').slice(0, 80));
    const coupon = typed ? await couponOf(typed) : null;
    // Limited to some lines (ADR 0151 d3, ADR 0154 d1): only those are taken off.
    const off = lines.map((l, i) => (coupon && couponLimited(coupon) ? couponTakes(coupon, l.product, taking[i]?.categories ?? [], taking[i]?.onSale === true) : true));
    if (typed) {
      const problem = coupon ? couponProblem(coupon, subtotal) : 'ended';
      if (problem) throw new Error(`coupon: ${problem === 'used' ? 'it has been used up' : problem === 'minimum' ? 'the order is below its least sum' : 'there is no such coupon, or it has ended'}`);
      if (coupon && !couponFor(coupon, email)) throw new Error('coupon: it is not for this e-mail address');
      if (coupon && !off.some(Boolean)) throw new Error('coupon: it takes nothing off what is booked');
      if (coupon && (await usedByBuyer(coupon, email, '', phone))) throw new Error('coupon: this buyer has used it as often as it may be used');
      if (!(await takeCoupon(typed))) throw new Error('coupon: it has been used up');
    }
    const counted = lines.map((l, i) => ({ price: l.price, quantity: l.quantity, rate: l.rate, off: off[i] }));
    const totals = totalsOf(counted, null, settings, coupon);
    // A deposit (ADR 0154 d10): the order holds its part of each rate, the whole kept for the rest.
    const words = wordsFor(language);
    const deposit = percent ? depositLines(lines, counted, coupon, percent, settings.vat, words) : null;
    const data: OrderData = {
      buyer: { name, email, phone, street: '', town: '', county: '', postcode: '', company: null },
      lines: deposit ?? lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: '',
      transfer: null,
      totals: deposit ? totalsOf(deposit, null, settings) : totals,
      ...(deposit ? { deposit: { percent, lines, off: off.map(Boolean), totals, ...(coupon && totals.coupon ? { coupon: depositCoupon(coupon) } : {}) } } : {}),
      vat: settings.vat,
      currency: site.business?.currency || 'RON',
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
    };
    const visitor = typeof asked.visitor === 'string' ? asked.visitor.slice(0, 100) : '';
    let order: Order;
    try {
      order = await place(data, email, visitor, language, 'waiting');
    } catch (error) {
      await giveCouponBack(totals.coupon);
      throw error;
    }
    told('order.made', order);
    const link = orderLink(site, null, order);
    await tell(email, 'orderReceived', order, link);
    await tell(await ownerAddress(settings), 'orderNew', order, link);
    return { ...lentOrder(order), link };
  }

  /** The rest of a paid deposit (ADR 0154 d10), as {@link OrdersLent.rest} says. */
  async function rest(id: string, tellBuyer = true): Promise<LentOrder & { link: string }> {
    const site = await store.site();
    const first = await orderBy('id', String(id));
    if (!first || !first.data.deposit) throw new Error('there is no such deposit order');
    const made = first.data.deposit.rest ? await orderBy('id', first.data.deposit.rest) : null;
    if (made) return { ...lentOrder(made), link: orderLink(site, null, made) };
    if (!PAID_STATES.includes(first.state) || first.state === 'refunded') throw new Error(`order ${first.number} was not paid, or was given back: there is no rest to make`);
    const settings = await settingsOf();
    const whole = first.data.deposit;
    const words = wordsFor(first.language);
    // Each line of the deposit taken off again, at its rate: the VAT already invoiced is not charged twice.
    const less = first.data.lines.map((l) => ({ product: '', variant: '', name: words.orderLessDeposit.replace('{number}', String(first.number)).slice(0, 120), sku: '', weight: 0, price: l.price, quantity: -1, rate: l.rate, delivered: false as const }));
    const lines = [...whole.lines, ...less];
    const counted = [...whole.lines.map((l, i) => ({ price: l.price, quantity: l.quantity, rate: l.rate, off: whole.off[i] !== false })), ...less.map((l) => ({ price: l.price, quantity: l.quantity, rate: l.rate, off: false }))];
    const data: OrderData = {
      buyer: first.data.buyer,
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: '',
      transfer: null,
      totals: totalsOf(counted, null, { ...settings, vat: first.data.vat }, whole.coupon ?? null),
      vat: first.data.vat,
      currency: first.data.currency,
      ...(first.data.exchange ? { exchange: first.data.exchange } : {}),
      restOf: { id: first.id, number: first.number },
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
    };
    const order = await place(data, first.email, first.visitorId, first.language, 'waiting');
    // Kept on the deposit, so it is made once; changed only as it was read.
    const kept = { ...first.data, deposit: { ...whole, rest: order.id } };
    await db.run('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(kept), new Date().toISOString(), first.id]);
    told('order.made', order);
    const link = orderLink(site, null, order);
    if (tellBuyer) await tell(order.email, 'orderReceived', order, link);
    return { ...lentOrder(order), link };
  }

  /** The order a paid form makes (ADR 0143 d3): one line without a product, priced at the form's total, paid on its page. */
  async function formOrder(asked: FormOrder): Promise<{ number: number; link: string }> {
    const clean = (value: string | undefined, most: number): string => String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, most);
    const email = cleanEmail(String(asked.email ?? '').slice(0, 300));
    const name = clean(asked.name, 120) || email.split('@')[0] || '';
    const total = Math.round(Number(asked.total));
    if (!email) throw new Error('an order is made for an e-mail address');
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error('a form with nothing to pay makes no order');
    const site = await store.site();
    const settings = await settingsOf();
    const rate = !settings.vat ? 0 : asked.rate !== undefined && settings.rates.includes(asked.rate) ? asked.rate : (settings.rates[0] ?? 0);
    const detail = clean(asked.detail, 200);
    // In another of the shop's currencies (ADR 0151 d6), at its frozen rate; one it no longer sells in is refused.
    const main = site.business?.currency || 'RON';
    const other = asked.currency && asked.currency !== main ? settings.currencies.find((c) => c.code === asked.currency) : null;
    if (asked.currency && asked.currency !== main && !other) throw new Error(`the shop does not sell in ${String(asked.currency).slice(0, 8)}`);
    const data: OrderData = {
      buyer: { name, email, phone: clean(asked.phone, 40), street: '', town: '', county: '', postcode: '', company: null },
      lines: [{ product: '', variant: '', name: clean(asked.title, 120) || 'Form', sku: '', weight: 0, price: total, quantity: 1, rate, ...(detail ? { detail } : {}) }],
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: '',
      transfer: null,
      totals: totalsOf([{ price: total, quantity: 1, rate }], null, settings),
      vat: settings.vat,
      currency: other?.code ?? main,
      ...(other ? { exchange: { main, rate: other.rate } } : {}),
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
    };
    const order = await place(data, email, clean(asked.visitor, 100), languageOf(site, String(asked.language ?? '')), 'waiting');
    told('order.made', order);
    const link = orderLink(site, null, order);
    await tell(email, 'orderReceived', order, link);
    await tell(await ownerAddress(settings), 'orderNew', order, link);
    await textAbout(order, 'owner', link);
    return { number: order.number, link };
  }

  /** The way a renewal or a change of plan is paid (ADR 0151 d4): the earlier order's, unless nothing paid it, when the buyer chooses. */
  function wayAgain(earlier: Order, settings: ShopSettings): Pick<OrderData, 'payment' | 'paymentName' | 'transfer'> {
    if (earlier.data.payment === GIFT_PAID || earlier.data.payment === '') return { payment: '', transfer: null };
    return {
      payment: earlier.data.payment,
      ...(earlier.data.paymentName ? { paymentName: earlier.data.paymentName } : {}),
      transfer: earlier.data.payment === 'transfer' && settings.transfer.on ? { holder: settings.transfer.holder, iban: settings.transfer.iban, bank: settings.transfer.bank } : null,
    };
  }

  /**
   * The earlier paid order, its line that renews of `product`, and the
   * currency it was bought in while the shop still sells in it (ADR 0134 d1).
   */
  async function earlierLine(id: string, product: string): Promise<{ earlier: Order; line: OrderData['lines'][number]; site: Site; settings: ShopSettings; main: string; kept: ShopCurrency | null }> {
    const earlier = await orderBy('id', String(id));
    if (!earlier) throw new Error('there is no such order');
    if (!PAID_STATES.includes(earlier.state)) throw new Error(`order ${earlier.number} was not paid: there is nothing to renew`);
    const line = earlier.data.lines.find((l) => l.product === product && l.renews);
    if (!line) throw new Error(`order ${earlier.number} has no line of "${String(product).slice(0, 80)}" that renews`);
    const site = await store.site();
    const settings = await settingsOf();
    const main = site.business?.currency || 'RON';
    const kept = earlier.data.currency === main ? null : (settings.currencies.find((c) => c.code === earlier.data.currency) ?? null);
    return { earlier, line, site, settings, main, kept };
  }

  /**
   * Places a renewal or a change of plan made from an earlier order, then
   * asks the way that paid it to take it by itself (ADR 0112 d3); otherwise
   * the buyer is sent it to pay. One that costs nothing is paid at once.
   */
  async function placeAgain(earlier: Order, data: OrderData, site: Site, charge: ChargeAgain | undefined, what: TemplateName): Promise<Order> {
    let order = await place(data, earlier.email, earlier.visitorId, earlier.language, 'waiting');
    told('order.made', order);
    let taken = data.totals.total === 0;
    if (!taken && charge && byExtension(data.payment)) taken = await charge(data.payment, { order: askOf(order), earlier: earlier.id }).catch(() => false);
    if (taken) {
      const changed = await change(order, { state: 'paid' }, null);
      if (!('error' in changed)) return changed.order;
    }
    await tell(order.email, what, order, orderLink(site, null, order));
    order = (await orderBy('id', order.id)) ?? order;
    return order;
  }

  /**
   * A renewal (ADR 0112 d2), as {@link OrdersLent.again} says. With `to`, it
   * renews into another plan that renews (ADR 0151 d4: a cheaper plan chosen
   * takes the place of the one paid when it ends). The coupon of the earlier
   * order is taken off again when it is one for renewals that has not ended
   * (ADR 0151 d5).
   */
  async function again(id: string, product: string, charge?: ChargeAgain, to?: string): Promise<LentOrder> {
    const { earlier, line, site, settings, main, kept } = await earlierLine(id, product);
    const next = to && to !== line.product ? String(to).slice(0, 200) : line.product;
    const now = await resolve(site, settings, { product: next, variant: next === line.product ? line.variant : '', quantity: 1 }, kept);
    if (now.price === null || !now.renews) throw new Error(`${next === line.product ? line.name : now.name} is no longer sold as a product that renews`);
    const rate = settings.vat ? now.rate : 0;
    // A coupon for renewals (ADR 0151 d5): its days, not its uses, and only off what it is for.
    const code = earlier.data.totals.coupon ?? '';
    const found = code ? await couponOf(code) : null;
    const coupon = found?.renewals && (!found.ends || found.ends >= todayOf()) && couponTakes(found, now.product, now.categories ?? [], now.onSale === true) ? (kept && found.kind === 'amount' ? { ...found, value: convert(found.value, { ...kept, rounding: 'none' }) } : found) : null;
    const lines = [{ product: now.product, variant: now.variant, name: now.name, sku: now.sku, weight: now.weight, price: now.price, quantity: 1, rate, renews: now.renews, ...(now.renewsIn ? { renewsIn: now.renewsIn } : {}) }];
    const data: OrderData = {
      buyer: earlier.data.buyer,
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      ...wayAgain(earlier, settings),
      totals: totalsOf(lines, null, settings, coupon ? { code: coupon.code, kind: coupon.kind, value: coupon.value, buy: coupon.buy, get: coupon.get, once: coupon.once } : null),
      vat: settings.vat,
      currency: kept?.code ?? main,
      ...(kept ? { exchange: { main, rate: kept.rate } } : {}),
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
      renews: earlier.id,
    };
    return lentOrder(await placeAgain(earlier, data, site, charge, 'orderRenew'));
  }

  /**
   * A change of plan (ADR 0151 d4), as {@link OrdersLent.changePlan} says:
   * an order for `to` at its price now, less what is left of the period the
   * earlier order paid for `product` (`from` to `until`), counted by the
   * minute, never below nought; paid the same way, or sent to the buyer.
   */
  async function changePlan(id: string, product: string, to: string, period: { from: unknown; until: unknown; currency?: unknown }, charge?: ChargeAgain): Promise<LentOrder & { link: string }> {
    const { earlier, line, site, settings, main, kept: earlierKept } = await earlierLine(id, product);
    const next = String(to ?? '').slice(0, 200);
    if (!next || next === line.product) throw new Error('a plan is changed for another one');
    // In another currency (ADR 0154 d4): one the shop sells in, asked for, or the main one when the earlier order's is no longer sold.
    const asked = typeof period?.currency === 'string' ? period.currency.trim().toUpperCase().slice(0, 3) : '';
    if (asked && asked !== main && !settings.currencies.some((c) => c.code === asked)) throw new Error(`the shop does not sell in ${asked}`);
    const kept = !asked ? earlierKept : asked === main ? null : (settings.currencies.find((c) => c.code === asked) ?? null);
    const now = await resolve(site, settings, { product: next, variant: '', quantity: 1 }, kept);
    if (now.price === null || !now.renews) throw new Error(`"${next.slice(0, 80)}" is not sold as a product that renews`);
    const from = Date.parse(String(period?.from ?? ''));
    const until = Date.parse(String(period?.until ?? ''));
    if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) throw new Error('the period paid is given by when it started and when it ends');
    // What is left of the period is given once. The same change asked again is the order already made; another one, while
    // that waits to be paid, takes its place; once one is paid, it is that order's plan that changes next.
    for (const row of await db.rows<Row>("SELECT * FROM shop_orders WHERE state NOT IN ('cancelled', 'refunded') AND data LIKE ?", [`%"changes":"${earlier.id}"%`])) {
      const made = asOrder(row);
      if (made.data.changes !== earlier.id) continue;
      if (made.data.lines[0]?.product === next) return { ...lentOrder(made), link: orderLink(site, null, made) };
      if (made.state !== 'waiting') throw new Error(`this plan was changed already, by order ${made.number}: change that one`);
      const dropped = await change(made, { state: 'cancelled' }, null);
      if ('error' in dropped) throw new Error(dropped.error);
    }
    const left = Math.max(0, Math.min(1, (until - Date.now()) / (until - from)));
    // What is left is counted in the earlier order's currency, then brought to the new one: back to the main currency at the
    // earlier order's frozen rate, then at today's rate of the new one (ADR 0154 d4).
    const leftThen = line.price * left;
    const sameCurrency = (kept?.code ?? main) === earlier.data.currency;
    const inMain = sameCurrency ? leftThen : earlier.data.exchange ? leftThen / earlier.data.exchange.rate : leftThen;
    const leftNow = sameCurrency ? leftThen : kept ? convert(inMain, { ...kept, rounding: 'none' }) : inMain;
    const credit = Math.min(now.price, Math.round(leftNow));
    const said = wordsFor(earlier.language);
    const rate = settings.vat ? now.rate : 0;
    const lines = [
      {
        product: now.product,
        variant: '',
        name: now.name,
        sku: now.sku,
        weight: now.weight,
        price: now.price - credit,
        quantity: 1,
        rate,
        renews: now.renews,
        ...(now.renewsIn ? { renewsIn: now.renewsIn } : {}),
        ...(credit ? { detail: said.shopPlanCredit.replace('{amount}', moneyText(credit, kept?.code ?? main, earlier.language)).replace('{name}', line.name) } : {}),
      },
    ];
    const data: OrderData = {
      buyer: earlier.data.buyer,
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      ...wayAgain(earlier, settings),
      totals: totalsOf(lines, null, settings),
      vat: settings.vat,
      currency: kept?.code ?? main,
      ...(kept ? { exchange: { main, rate: kept.rate } } : {}),
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
      changes: earlier.id,
    };
    const order = await placeAgain(earlier, data, site, charge, 'orderReceived');
    return { ...lentOrder(order), link: orderLink(site, null, order) };
  }

  /** A change an extension asks for: none when the order is already so. */
  async function changeFor(id: string, asked: (order: Order) => { state?: OrderState; tracking?: string } | null): Promise<LentOrder> {
    const order = await orderBy('id', String(id));
    if (!order) throw new Error('there is no such order');
    const wanted = asked(order);
    if (!wanted) return lentOrder(order);
    const changed = await change(order, wanted, null);
    if ('error' in changed) throw new Error(changed.error);
    return lentOrder(changed.order);
  }
}
