/**
 * The open shop's orders as they are placed (ADR 0065 d7): the stock taken and
 * given back, an order found by its id or number, the buyer and the owner told,
 * a buyer's orders, trials and coupons already used, and the sales planned
 * (ADR 0151 d1). Part of `openShop`, moved here with its text unchanged; it
 * takes what it shares with the other parts from `parts`.
 */
import {
  type Coupon,
  countryOf,
  sameMailbox,
  samePhone,
  saleNext,
  saleState,
  moneyText,
  type OrderState,
  paid,
  type Site,
} from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import { normalizeTemplates, type OrderValues, renderTemplate, type TemplateName } from '../../site/site-mail.ts';
import { type CartLine, type Order, type OrderData, orderText } from './pages.ts';
import { stockId } from './schema.ts';
import { callingCode, cleanNumber } from '../../site/extension-addresses.ts';
import { type Refund } from './refund.ts';
import { type Row, newSecret, asOrder, type ShopCore } from './shop-common.ts';
import type { CartParts } from './shop-cart.ts';

export function orderParts(parts: ShopCore & CartParts) {
  const { baseOf, db, mails, one, settingsOf, stockRose, store, textingOf } = parts;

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

  return { take, giveBack, orderBy, orderLink, tell, textAbout, place, freeFirst, owedOf, hadTrial, usedByBuyer, saleChores };
}

export type OrderParts = ReturnType<typeof orderParts>;
