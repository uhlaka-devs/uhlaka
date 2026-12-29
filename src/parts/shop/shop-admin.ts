/**
 * The admin's calls to the open shop (ADR 0065): orders listed and changed,
 * gift cards, reviews, coupons and stock. Part of `openShop`, moved here with
 * its text unchanged; it takes what it shares with the other parts from
 * `parts`.
 */
import {
  CART_MAILS_MAX,
  combinations,
  type Coupon,
  couponCode,
  REVIEW_MAX,
  UPLOAD_MAX_BYTES,
  isFinal,
  isObject,
  MAX_COUPONS,
  moneyOf,
  normalizeCoupon,
  ORDER_STATES,
  paid,
  type ShopSettings,
  type Product,
} from '../../core/index.ts';
import { type Order } from './pages.ts';
import { keepLimits, readCoupons, stockId } from './schema.ts';
import { type GiftCard, giftToOf } from './giftcards.ts';
import { type InvoiceDoc } from './invoice.ts';
import { zipFiles } from '../../site/zip.ts';
import { type User } from '../../site/store.ts';
import { type Row, asSent, json, quantityOf, asOrder, type ShopCore } from './shop-common.ts';
import type { CartParts } from './shop-cart.ts';
import type { OrderParts } from './shop-orders.ts';
import type { AfterSaleParts } from './shop-after-sale.ts';
import type { InvoiceParts } from './shop-invoices.ts';

export function adminParts(parts: ShopCore & CartParts & OrderParts & AfterSaleParts & InvoiceParts) {
  const { asCard, cardBy, change, couponOf, db, downloadsOf, dropPictures, filesOwed, giveRefund, grant, invoiceNow, invoicing, left, makeCard, one, orderBy, paidFor, pictureOf, refundOffer, sentCount, settingsOf, stockRose, store, today, waitingFor } = parts;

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

  return { admin, keepStock };
}

export type AdminParts = ReturnType<typeof adminParts>;
