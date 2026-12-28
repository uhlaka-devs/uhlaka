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
import { isFinal, normalizeShopSettings, paid, type ShopSettings, stockKey } from '../../core/index.ts';
import { keepRates } from './rates.ts';
import { openMailQueue } from '../../site/mail-queue.ts';
import { type Invoicer, type Refunder, type Texting } from './pages.ts';
import { shopSchema } from './schema.ts';
import { type Database, type Store } from '../../site/store.ts';
import { refundable } from './refund.ts';
import '../../site/languages.ts';
import {
  type Row,
  CART_DAYS,
  DAY,
  WAIT_DAYS,
  type Shop,
  onward,
  lentOrder,
  type ShopCore,
} from './shop-common.ts';
import { cartParts } from './shop-cart.ts';
import { orderParts } from './shop-orders.ts';
import { afterSaleParts } from './shop-after-sale.ts';
import { invoiceParts } from './shop-invoices.ts';
import { lentParts } from './shop-lent.ts';
import { pageParts } from './shop-pages.ts';
import { visitParts } from './shop-visit.ts';
import { adminParts } from './shop-admin.ts';
export { CART_COOKIE, CART_COUNT_COOKIE, CART_DAYS, WISHLIST_MAX, REVIEW_PICTURES, REVIEW_PICTURE_BYTES, SENT_STATES, INVOICE_TRIES, INVOICE_WAIT_MINUTES, DEPOSIT_MIN, DEPOSIT_MAX, MAKE_LINES_MAX, MAKE_QUANTITY_MAX, onward } from './shop-common.ts';
export type { InvoiceKind, InvoiceRow, SentState, InvoiceSent, SentAsked, ShopDeps, Shop, FormOrder, LentOrder, MakeOrder, OrdersLent } from './shop-common.ts';
export { totalsOf, goodsByRate, depositLines } from './totals.ts';
export type { TotalsLine, TotalsCoupon } from './totals.ts';

export async function openShop(store: Store, invoicerOf: () => Invoicer | null = () => null, refunderOf: () => Refunder | null = () => null, textingOf: () => Texting | null = () => null): Promise<Shop> {
  const db: Database = store.database();
  await db.make(shopSchema(db.kind));
  // Orders are told by e-mail through the site's queue (ADR 0065 d7); the runtime's clock sends it.
  const mails = await openMailQueue(store, {}, () => {});
  const one = async (query: string, params: unknown[]): Promise<Row | null> => (await db.rows<Row>(query, params))[0] ?? null;
  const settingsOf = async (): Promise<ShopSettings> => normalizeShopSettings(await store.shopSettings());

  const core: ShopCore = { store, invoicerOf, refunderOf, textingOf, db, mails, one, settingsOf };
  const cartPart = cartParts(core);
  const ordersPart = orderParts({ ...core, ...cartPart });
  const afterSalePart = afterSaleParts({ ...core, ...cartPart, ...ordersPart });
  const invoicesPart = invoiceParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart });
  const lentPart = lentParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart, ...invoicesPart });
  const pagesPart = pageParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart, ...invoicesPart, ...lentPart });
  const visitPart = visitParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart, ...invoicesPart, ...lentPart, ...pagesPart });
  const adminPart = adminParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart, ...invoicesPart, ...lentPart, ...pagesPart, ...visitPart });
  const { left, asCard, today, sendCard, wishlistOf, remindCarts } = cartPart;
  const { orderBy, saleChores } = ordersPart;
  const { ordersOf, paidFor, reviewsShown, askReviews } = afterSalePart;
  const { invoiceChores, giveRefund, refundOffer } = invoicesPart;
  const { invoiceSent, make, rest, formOrder, again, changePlan, changeFor } = lentPart;
  const { fetch } = visitPart;
  const { admin, keepStock } = adminPart;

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

}
