/**
 * What the shop's parts share (ADR 0065): the shapes of its orders, invoices
 * and carts, the limits it keeps, and the small helpers that read a row or
 * answer a call. Moved out of `shop.ts` as they were, with no change.
 */
import { createHash } from 'node:crypto';
import {
  type ProductReviews,
  isObject,
  NAME,
  ORDER_STATES,
  type OrderState,
  paid,
  type SitePage,
  type AccountSection,
<<<<<<< HEAD
  type ShopSettings,
} from '../../core/index.ts';
import { type ChargeAgain, type Invoicer, type Order, type OrderData, type Refunder, type ShopProviders, type Texting, type Totals } from './pages.ts';
import { forBuyer, type GiftTo, giftToOf } from './giftcards.ts';
import { type Database, type Store, type User } from '../../site/store.ts';
import { type MailQueue } from '../../site/mail-queue.ts';
=======
} from '../../core/index.ts';
import { type ChargeAgain, type Order, type OrderData, type ShopProviders, type Totals } from './pages.ts';
import { forBuyer, type GiftTo, giftToOf } from './giftcards.ts';
import { type User } from '../../site/store.ts';
>>>>>>> origin/main
import { refundable } from './refund.ts';

export type Row = Record<string, unknown>;
/** A way to deliver an extension offers (ADR 0076 d4.1): `<extension>:<option>`, and `:<point>` for a place to pick it up. */
export const EXTENSION_WAY = /^[a-z][a-z0-9-]{1,39}:[a-z0-9-]{1,40}(:[A-Za-z0-9._-]{1,40})?$/;
/** The most a stock may say: more than any shop counts. */
export const STOCK_MAX = 1_000_000_000;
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
export const CART_LINES = 50;
export const QUANTITY_MAX = 999;
export const DAY = 86_400_000;
/** A cart's reminder is forgotten 30 days after it was asked for (ADR 0135 d3); an address waiting for stock after 6 months (d4). */
export const CART_MAIL_DAYS = 30;
export const WAIT_DAYS = 183;
/** The most addresses that wait for one product, and the most products in one wishlist (ADR 0135 d4, d5). */
export const WAITS_MAX = 10_000;
export const WISHLIST_MAX = 100;
/** A review carries up to 3 pictures of 10 MB each at most (ADR 0135 d7). */
export const REVIEW_PICTURES = 3;
export const REVIEW_PICTURE_BYTES = 10 * 1024 * 1024;
/** A product in a wishlist: `type/slug`. */
export const WISHED = /^[a-z0-9][a-z0-9-]{0,59}\/[a-z0-9][a-z0-9/-]{0,199}$/;
/** The states of an order that was paid, which a renewal may follow (ADR 0112 d2). */
export const PAID_STATES: readonly OrderState[] = ['paid', 'preparing', 'sent', 'completed'];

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

export const asSent = (r: Row): InvoiceSent => ({
  extension: String(r.extension ?? ''),
  place: String(r.place ?? ''),
  state: SENT_STATES.find((x) => x === r.state) ?? 'failed',
  reference: String(r.reference ?? ''),
  said: String(r.said ?? ''),
  link: String(r.link ?? ''),
  updatedAt: String(r.updated_at ?? ''),
});

/** One line of words an extension gives: no control characters, no line breaks, at most `most` long. */
export const oneLine = (value: unknown, most: number): string =>
  String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, most);

export const asInvoice = (r: Row): InvoiceRow => ({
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
export const INVOICE_STUCK_MINUTES = 30;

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
export const ONWARD: Partial<Record<OrderState, number>> = { waiting: 0, paid: 1, preparing: 1, sent: 2, completed: 3 };

/** What a courier asks of an order: none when it is there already, or past, or cancelled or refunded. */
export function onward(order: Pick<Order, 'state'>, to: 'sent' | 'completed'): boolean {
  const now = ONWARD[order.state];
  return now !== undefined && now < (ONWARD[to] as number);
}

export const lentOrder = (o: Order): LentOrder => ({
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

export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export const plain = (words: string, status: number): Response => new Response(`${words}\n`, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export const hashed = (value: string): string => createHash('sha256').update(value).digest('hex');
export const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

/** A stock as typed: a whole number from 0, or null for "not given". */
export const quantityOf = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim()) : Number.NaN;
  return Number.isInteger(n) && n >= 0 ? Math.min(n, STOCK_MAX) : null;
};

/** A line of a cart as kept: only what names it. */
export interface Kept {
  product: string;
  variant: string;
  quantity: number;
  /** A gift card of the buyer's own value (ADR 0135 d2): the value typed, in the cart's currency. */
  amount?: number;
  /** Who a gift card is for. */
  to?: GiftTo;
}
export const keptLines = (raw: unknown): Kept[] => {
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

export const asOrder = (row: Row): Order => ({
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
/** How long a refund being asked of the provider holds off another: longer than any provider takes to answer. */
export const GIVING_MS = 10 * 60_000;
<<<<<<< HEAD

/**
 * What every part of the open shop shares (`openShop`): the store and its
 * database, the mail queue, the providers asked for at the moment of use, and
 * the two small readers each part calls. Built once when the shop opens.
 */
export interface ShopCore {
  store: Store;
  invoicerOf: () => Invoicer | null;
  refunderOf: () => Refunder | null;
  textingOf: () => Texting | null;
  db: Database;
  mails: MailQueue;
  one: (query: string, params: unknown[]) => Promise<Row | null>;
  settingsOf: () => Promise<ShopSettings>;
}
=======
>>>>>>> origin/main
