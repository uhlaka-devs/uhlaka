/**
 * The shop's tables (ADR 0065), apart from the site's own: made the first time
 * the owner turns the shop on, never before (ADR 0060 d3). Only words here, so
 * that the store and the backups know them without loading the shop.
 */
import { createHash } from 'node:crypto';
import { type Coupon, normalizeCoupon } from '../../core/index.ts';
import type { Database, DatabaseKind } from '../../site/store.ts';

const MYSQL = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';

/** Each table's statement, in SQLite's words; the other two databases' follow from it. */
const SQLITE: Record<string, string> = {
  // What is left of each product, and of each combination of one, whose stock is counted (ADR 0065 d2).
  // `id` is the hash of the stock's key, which may be longer than a key MySQL allows; `product` is `type/slug`.
  shop_stock: 'CREATE TABLE IF NOT EXISTS shop_stock (id TEXT PRIMARY KEY, product TEXT NOT NULL, variant TEXT NOT NULL, quantity INTEGER NOT NULL)',
  // A cart (ADR 0065 d4): the hash of the secret in the visitor's cookie, what is in it, and when it was last changed (kept 30 days).
  shop_carts: 'CREATE TABLE IF NOT EXISTS shop_carts (id TEXT PRIMARY KEY, items TEXT NOT NULL, shipping TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // An order (ADR 0065 d7): its number follows the last; `secret` is in the buyer's link to it; the rest, as bought, in `data`.
  shop_orders:
    'CREATE TABLE IF NOT EXISTS shop_orders (id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, secret TEXT NOT NULL, state TEXT NOT NULL, email TEXT NOT NULL, visitor_id TEXT NOT NULL, language TEXT NOT NULL, total INTEGER NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // A coupon (ADR 0065 d8): its code, what it takes off, until when, how many times and from how much; `used` counts the orders that took it.
  shop_coupons:
    'CREATE TABLE IF NOT EXISTS shop_coupons (code TEXT PRIMARY KEY, kind TEXT NOT NULL, value INTEGER NOT NULL, ends TEXT NOT NULL, uses INTEGER, used INTEGER NOT NULL, minimum INTEGER, created_at TEXT NOT NULL)',
  // An invoice asked of the owner's invoicing app (ADR 0081 d2): `id` is `<order>:<kind>`, so an order has one invoice and one storno at most.
  // `state` is waiting, making, made or failed; `due_at` when it is asked (again); `said` what the app answered when it failed.
  shop_invoices:
    'CREATE TABLE IF NOT EXISTS shop_invoices (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL, extension TEXT NOT NULL, series TEXT NOT NULL, number TEXT NOT NULL, link TEXT NOT NULL, file TEXT NOT NULL, tries INTEGER NOT NULL, said TEXT NOT NULL, due_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // An invoice the site made itself (ADR 0122): `code` is `<series>#<number>`, so a number is given once in a series (d3);
  // `invoice_id` the row of shop_invoices it answers; `data` the invoice as made, never changed (d4); `pdf` and `xml` its files' ids.
  shop_invoice_docs:
    'CREATE TABLE IF NOT EXISTS shop_invoice_docs (code TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, series TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, pdf TEXT NOT NULL, xml TEXT NOT NULL, created_at TEXT NOT NULL)',
  // A file a product gives its buyers (ADR 0126 d2): `name` is where it is kept, beside the library's files and named as they are, but never served at a public address.
  shop_files: 'CREATE TABLE IF NOT EXISTS shop_files (name TEXT PRIMARY KEY, label TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL)',
  // A buyer's link to one file of an order (ADR 0126 d4): `id` is in the link, under the order's own; `used` counts the downloads, up to `most`, until `until`.
  shop_downloads:
    'CREATE TABLE IF NOT EXISTS shop_downloads (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, file TEXT NOT NULL, label TEXT NOT NULL, product TEXT NOT NULL, used INTEGER NOT NULL, most INTEGER NOT NULL, until_at TEXT NOT NULL, created_at TEXT NOT NULL)',
  // A buyer's review of a product (ADR 0126 d1): one a product an order, so `id` is the hash of both; `state` is waiting or shown; `answer` the shop's.
  shop_reviews:
    'CREATE TABLE IF NOT EXISTS shop_reviews (id TEXT PRIMARY KEY, product TEXT NOT NULL, order_id TEXT NOT NULL, name TEXT NOT NULL, stars INTEGER NOT NULL, body TEXT NOT NULL, language TEXT NOT NULL, state TEXT NOT NULL, answer TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // Where an extension sent an invoice the site made, and what came back (ADR 0122 d5): one row an invoice and
  // an extension, the newest word replacing the last; `id` the hash of `<invoice>|<extension>`.
  shop_invoice_sent:
    'CREATE TABLE IF NOT EXISTS shop_invoice_sent (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, invoice_id TEXT NOT NULL, extension TEXT NOT NULL, place TEXT NOT NULL, state TEXT NOT NULL, reference TEXT NOT NULL, said TEXT NOT NULL, link TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // A gift card (ADR 0135 d2): `id` is the hash of its code, never the code; `code` holds it plain only until it is sent on its day.
  // `source` is order, owner or refund; `made_for` names the order's line and piece (`<order>:<line>:<piece>`), so a card is made once.
  shop_gift_cards:
    'CREATE TABLE IF NOT EXISTS shop_gift_cards (id TEXT PRIMARY KEY, last4 TEXT NOT NULL, currency TEXT NOT NULL, value INTEGER NOT NULL, balance INTEGER NOT NULL, state TEXT NOT NULL, ends TEXT NOT NULL, source TEXT NOT NULL, order_id TEXT NOT NULL, made_for TEXT NOT NULL, recipient TEXT NOT NULL, code TEXT NOT NULL, send_at TEXT NOT NULL, sent_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // What a gift card paid, or was given back (a negative sum), on an order (ADR 0135 d2), in the card's currency.
  shop_gift_uses: 'CREATE TABLE IF NOT EXISTS shop_gift_uses (id TEXT PRIMARY KEY, card TEXT NOT NULL, order_id TEXT NOT NULL, value INTEGER NOT NULL, created_at TEXT NOT NULL)',
  // A cart left behind whose buyer asked to be reminded (ADR 0135 d3): `cart` is the cart's key; `state` waiting, sent, back
  // (ordered after the e-mail) or stopped; `token` the hash of the link in the e-mail. The address is forgotten once the
  // e-mail is sent, and the row 30 days after it was made: only the counts are kept until then.
  shop_cart_mails:
    'CREATE TABLE IF NOT EXISTS shop_cart_mails (id TEXT PRIMARY KEY, cart TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL, state TEXT NOT NULL, token TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, sent_at TEXT NOT NULL)',
  // A product or combination the owner was told is low (ADR 0135 d4), by its stock's key: told again only once it went back above.
  shop_stock_low: 'CREATE TABLE IF NOT EXISTS shop_stock_low (id TEXT PRIMARY KEY, created_at TEXT NOT NULL)',
  // A buyer who asked to hear when a product sold out is back (ADR 0135 d4): `id` the hash of `<stock>|<email>`, so once
  // an address; `stock` the stock's key. Deleted once told, or after 6 months.
  shop_stock_waits:
    'CREATE TABLE IF NOT EXISTS shop_stock_waits (id TEXT PRIMARY KEY, stock TEXT NOT NULL, product TEXT NOT NULL, variant TEXT NOT NULL, email TEXT NOT NULL, language TEXT NOT NULL, created_at TEXT NOT NULL)',
  // A visitor's wishlist once they signed in (ADR 0135 d5): `id` their account's, `items` the products (`type/slug`) as JSON.
  shop_wishlists: 'CREATE TABLE IF NOT EXISTS shop_wishlists (id TEXT PRIMARY KEY, items TEXT NOT NULL, updated_at TEXT NOT NULL)',
  // A picture in a review (ADR 0135 d7): `name` is where its bytes are kept, beside the library's files but never in it.
  shop_review_pictures:
    'CREATE TABLE IF NOT EXISTS shop_review_pictures (id TEXT PRIMARY KEY, review TEXT NOT NULL, name TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, created_at TEXT NOT NULL)',
  // What a coupon is limited to (ADR 0151 d3, d5), beside its row: products, categories, addresses, free delivery, renewals,
  // as JSON; a coupon with no limit has no row here. A table of its own, so a shop made before keeps its coupons' table as it is.
  shop_coupon_limits: 'CREATE TABLE IF NOT EXISTS shop_coupon_limits (code TEXT PRIMARY KEY, data TEXT NOT NULL)',
};

const translate = (statement: string, kind: DatabaseKind): string => {
  if (kind === 'sqlite') return statement;
  const out = statement
    .replace(/\b(id|secret|visitor_id|code) TEXT\b/g, '$1 VARCHAR(64)')
    .replace(/\bid VARCHAR\(64\) PRIMARY KEY, order_id TEXT\b/g, 'id VARCHAR(80) PRIMARY KEY, order_id VARCHAR(64)')
    .replace(/\b(product|variant|email) TEXT\b/g, '$1 VARCHAR(255)')
    .replace(/\bname TEXT PRIMARY KEY\b/g, 'name VARCHAR(64) PRIMARY KEY')
    .replace(/\b(state|language|kind|ends|source|currency|last4) TEXT\b/g, '$1 VARCHAR(20)')
    .replace(/\b(card|made_for|cart|stock|review) TEXT\b/g, '$1 VARCHAR(200)')
    .replace(/\b(\w+_at) TEXT\b/g, '$1 VARCHAR(40)')
    .replace(/\b(total|value|minimum|balance) INTEGER\b/g, '$1 BIGINT');
  return kind === 'mysql' ? `${out.replace(/\b(items|data) TEXT\b/g, '$1 LONGTEXT')} ${MYSQL}` : out;
};

export const SHOP_TABLES = Object.keys(SQLITE);

/** The statements that make the tables, for one database. */
export const shopSchema = (kind: DatabaseKind): string[] => Object.values(SQLITE).map((s) => translate(s, kind));

/** The SQLite statement of a table, from which the backups read its columns and key. */
export const shopTable = (table: string): string | undefined => SQLITE[table];

/**
 * The tables a backup holds once they exist (ADR 0065, PR c): what is left of
 * each product, the orders, the coupons, the invoices asked for (ADR 0081) and those the site made (ADR 0122),
 * the files products give with their buyers' links to them, the reviews (ADR 0126), and where extensions sent the
 * invoices (ADR 0122 d5), the gift cards with what each paid (ADR 0135 d2), the wishlists of accounts and the
 * pictures of reviews (ADR 0135 d5, d7). A cart is not in it: like a session, it belongs to a browser, and is
 * forgotten in 30 days anyway; nor are the reminders of carts and the addresses waiting for stock, which are
 * forgotten soon too.
 */
export const BACKED_UP_SHOP_TABLES = ['shop_stock', 'shop_orders', 'shop_coupons', 'shop_coupon_limits', 'shop_invoices', 'shop_invoice_docs', 'shop_files', 'shop_downloads', 'shop_reviews', 'shop_invoice_sent', 'shop_gift_cards', 'shop_gift_uses', 'shop_wishlists', 'shop_review_pictures'] as const;

/** The key of a stock's row: the hash of `type/slug#variant`, which may be longer than a key MySQL allows. */
export const stockId = (product: string, variant: string): string => createHash('sha256').update(`${product}#${variant}`).digest('hex').slice(0, 40);

/** The key of where an extension sent an invoice (ADR 0122 d5): the hash of `<invoice>|<extension>`. */
export const sentId = (invoice: string, extension: string): string => createHash('sha256').update(`${invoice}|${extension}`).digest('hex').slice(0, 40);

/** What a coupon is limited to (ADR 0151 d3, d5), as its row in `shop_coupon_limits` keeps it; '' for none. */
export const limitsOf = (coupon: Coupon): string => {
  const kept = Object.fromEntries(COUPON_LIMITS.filter((k) => coupon[k] !== undefined).map((k) => [k, coupon[k]]));
  return Object.keys(kept).length ? JSON.stringify(kept) : '';
};

/** What a coupon keeps beside its row (ADR 0151 d3, d5; ADR 0154 d1): every part its table has no column for. */
export const COUPON_LIMITS = ['products', 'categories', 'emails', 'free', 'renewals', 'notProducts', 'notCategories', 'notSale', 'perBuyer', 'buy', 'get', 'once'] as const satisfies readonly (keyof Coupon)[];

const parsed = (data: unknown): Record<string, unknown> => {
  try {
    const value: unknown = typeof data === 'string' && data ? JSON.parse(data) : {};
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * A coupon as kept: its numbers as numbers, whichever database gave them
 * (PostgreSQL gives a BIGINT as text), with its limits (ADR 0151 d3) from
 * their own row, or from the row itself when a content file carried them.
 */
export const asCoupon = (row: Record<string, unknown>, limits?: unknown): Coupon | null => {
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  const from = limits === undefined ? row : parsed(limits);
  const kept = Object.fromEntries(COUPON_LIMITS.map((k) => [k, from[k]]));
  return normalizeCoupon({ ...kept, code: row.code, kind: row.kind, value: n(row.value), ends: row.ends, uses: n(row.uses), used: n(row.used), minimum: n(row.minimum) });
};

/** Every coupon kept, or the one of `code`, with its limits. */
export async function readCoupons(db: Database, code?: string): Promise<Coupon[]> {
  const rows = await db.rows<Record<string, unknown>>(code === undefined ? 'SELECT * FROM shop_coupons ORDER BY code' : 'SELECT * FROM shop_coupons WHERE code = ?', code === undefined ? [] : [code]);
  const limits = new Map((await db.rows<Record<string, unknown>>(code === undefined ? 'SELECT code, data FROM shop_coupon_limits' : 'SELECT code, data FROM shop_coupon_limits WHERE code = ?', code === undefined ? [] : [code])).map((r) => [String(r.code), String(r.data)]));
  return rows.map((r) => asCoupon(r, limits.get(String(r.code)) ?? '')).filter((c): c is Coupon => c !== null);
}

/** Keeps a coupon's limits (ADR 0151 d3) beside it: its row replaced, or taken away when it has none. */
export async function keepLimits(db: Database, coupon: Coupon): Promise<void> {
  const data = limitsOf(coupon);
  if (!data) await db.run('DELETE FROM shop_coupon_limits WHERE code = ?', [coupon.code]);
  else await db.run(db.upsert('shop_coupon_limits', ['code', 'data'], ['code'], ['data']), [coupon.code, data]);
}
