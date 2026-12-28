/**
 * The open shop's carts and what they hold (ADR 0065 d4, ADR 0135): stock left,
 * a cart's lines as they can be bought now, coupons and gift cards taken and
 * given back, the addresses waiting for stock, wishlists, and the reminders of
 * carts left behind. Part of `openShop`, moved here with its text unchanged;
 * it takes what it shares with the other parts from `parts`.
 */
import {
  combinations,
  type Coupon,
  couponCode,
  couponProblem,
  convert,
  priceIn,
  type ShopCurrency,
  countryOf,
  entryPath,
  filesFor,
  renewalOf,
  isObject,
  moneyText,
  paid,
  priceOf,
  rateFor,
  type ShopSettings,
  type Site,
  weightFor,
} from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import { normalizeTemplates, type OrderValues, renderTemplate, type TemplateName } from '../../site/site-mail.ts';
import { type CartLine, dayOf, type Order } from './pages.ts';
import { readCoupons, stockId } from './schema.ts';
import { GIFT_CARDS_PER_ORDER, type GiftCard, giftEnds, giftId, type GiftTo, giftToOf, lastFour, newGiftCode, type Rates } from './giftcards.ts';
import { type Store } from '../../site/store.ts';
import {
  type Row,
  CART_DAYS,
  DAY,
  CART_MAIL_DAYS,
  WISHLIST_MAX,
  WISHED,
  hashed,
  newSecret,
  type Kept,
  keptLines,
  type ShopCore,
} from './shop-common.ts';

export function cartParts(parts: ShopCore) {
  const { db, mails, one, settingsOf, store } = parts;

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

  const ownerAddress = async (settings: ShopSettings): Promise<string> => settings.notify || ((await store.users()).find((u) => u.role === 'owner' && u.active)?.email ?? '');

  /** The language a page is drawn in: the one asked for when the site has it, otherwise the site's. */
  const languageOf = (site: Site, asked: string): string => ([site.language, ...site.languages].includes(asked) ? asked : site.language);

  return { left, resolve, cookieOf, cartOf, keepCart, couponOf, takeCoupon, giveCouponBack, asCard, today, cardBy, cardPays, takeCard, cardUsed, giveCardBack, sendCard, makeCard, makeCards, ratesOf, productLink, lowAfter, stockRose, waitingFor, wishlistOf, keepWishlist, sentCount, endSeries, keepRemind, cartOrdered, remindCarts, baseOf, ownerAddress, languageOf };
}

export type CartParts = ReturnType<typeof cartParts>;
