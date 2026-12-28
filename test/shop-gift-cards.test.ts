/**
 * Gift cards (ADR 0135 d2): a product sold as a gift card at fixed values or
 * the buyer's own, without VAT or coupon; its code made once the order is
 * paid, e-mailed at once or on its day, kept only as a hash; typed in the
 * cart to pay part or all of an order, what is left staying on it; given back
 * when the order is cancelled; never on an invoice, and a payment made
 * (not a discount) on the invoice of what it bought; money given back as one;
 * and the owner's own, stopped and started again.
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

// A card's day and its end are counted from today: the tests are written for 2026-12-16, whatever day they run.
beforeAll(() => void setSystemTime(new Date('2026-12-16T10:00:00Z')));
afterAll(() => void setSystemTime());
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeProduct, normalizeShopSettings } from '../src/core/index.ts';
import { cardIn, cardTaken, giftCodeOf, giftId, giftToOf, newGiftCode, sendDayOf, withoutGifts } from '../src/parts/shop/giftcards.ts';
import type { InvoiceDoc } from '../src/parts/shop/invoice.ts';
import type { Order } from '../src/parts/shop/pages.ts';
import { totalsOf } from '../src/parts/shop/shop.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { atOnce } from './at-once.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-gift-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const SELLER = { name: 'Atelier SRL', street: 'Str. Lungă 12', town: 'Brașov', country: 'RO', vatId: 'RO12345678', email: 'facturi@atelier.ro', creditSeries: 'CN' };
const TRANSFER = { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' };

describe('codes, products and sums', () => {
  test('a code is 16 letters and digits without look-alikes, in groups of four, read however it is typed', () => {
    const code = newGiftCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
    expect(giftCodeOf(code.toLowerCase().replace(/-/g, ' '))).toBe(code.replace(/-/g, ''));
    expect(giftId(code)).toBe(giftId(code.replace(/-/g, '').toLowerCase()));
    expect(giftCodeOf('ABCD-EFGH-JKLM-NP0Q')).toBe('');
    expect(giftCodeOf('ABCD')).toBe('');
    expect(new Set(Array.from({ length: 200 }, newGiftCode)).size).toBe(200);
  });

  test('a gift card product sends nothing and gives no files; its own value lies between two sums', () => {
    const p = normalizeProduct({ price: '50', giftCard: true, delivered: true, files: [{ id: `${'a'.repeat(32)}.pdf`, label: 'x' }], giftOwn: { min: '10', max: '500' } });
    expect(p).toMatchObject({ giftCard: true, delivered: false, files: [], giftOwn: { min: 1000, max: 50000 } });
    expect(normalizeProduct({ price: '50', giftCard: true, giftOwn: { min: '100', max: '10' } }).giftOwn).toBeUndefined();
    expect(normalizeProduct({ price: '50', giftOwn: { min: '1', max: '10' } })).not.toHaveProperty('giftCard');
    expect(normalizeShopSettings({}).giftMonths).toBe(12);
    expect(normalizeShopSettings({ giftMonths: 0 }).giftMonths).toBe(0);
    expect(normalizeShopSettings({ giftMonths: 500 }).giftMonths).toBe(12);
  });

  test('who it is for, and the day it arrives: from tomorrow, within a year', () => {
    expect(sendDayOf('2026-12-24', '2026-12-16')).toBe('2026-12-24');
    expect(sendDayOf('2026-12-16', '2026-12-16')).toBe('');
    expect(sendDayOf('2028-01-01', '2026-12-16')).toBe('');
    expect(giftToOf({ name: ' Ion\n', email: 'ION@example.com', message: 'La mulți ani!\r\nCu drag', day: 'x' }, '2026-12-16')).toEqual({ name: 'Ion', email: 'ion@example.com', from: '', message: 'La mulți ani!\nCu drag', day: '' });
  });

  test('a card takes no coupon and bears no VAT; delivery is free only by what else is bought', () => {
    const settings = normalizeShopSettings({ vat: true, rates: [21] });
    const lines = [
      { price: 10000, quantity: 1, rate: 0, gift: true },
      { price: 5000, quantity: 1, rate: 21 },
    ];
    const totals = totalsOf(lines, { id: 'm', name: 'Courier', price: 2000, free: 10000, pickup: '' }, settings, { code: 'TEN', kind: 'percent', value: 10 });
    expect(totals).toEqual({ subtotal: 15000, coupon: 'TEN', discount: 500, shipping: 2000, total: 16500, vat: [[21, 1128]] });
  });

  test('a card in another currency pays at the frozen rate, never more than it holds', () => {
    const rates = { main: 'RON', currencies: [{ code: 'EUR', rate: 0.2 }] };
    expect(cardIn(10000, 'RON', 'EUR', rates)).toBe(2000);
    expect(cardIn(1001, 'RON', 'EUR', rates)).toBe(200);
    expect(cardTaken(200, 1001, 'RON', 'EUR', rates)).toBe(1001);
    expect(cardTaken(150, 1001, 'RON', 'EUR', rates)).toBe(750);
    expect(cardIn(100, 'USD', 'RON', rates)).toBeNull();
  });

  test('an order without its gift cards, as its invoice is made; only gift cards: nothing', () => {
    const order = {
      total: 16500,
      data: { lines: [{ name: 'Card', price: 10000, quantity: 1, rate: 0, gift: true }, { name: 'Mug', price: 5000, quantity: 1, rate: 21 }], shipping: { price: 2000 }, totals: { subtotal: 15000, shipping: 2000, total: 17000, vat: [] } },
    } as unknown as Order;
    expect(withoutGifts(order)?.data.lines.map((l) => l.name)).toEqual(['Mug']);
    expect(withoutGifts(order)?.data.totals).toMatchObject({ subtotal: 5000, total: 7000 });
    expect(withoutGifts({ ...order, data: { ...order.data, lines: [order.data.lines[0]!], shipping: { price: 0 } } } as unknown as Order)).toBeNull();
  });
});

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en' });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}
const clean = (mail: Mail): Mail => ({ ...mail, subject: mail.subject.replace(/[\u00a0\u202f]/g, ' '), text: mail.text.replace(/[\u00a0\u202f]/g, ' ') });

function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL('https://example.com').origin }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
        body: fields ? new URLSearchParams(fields).toString() : undefined,
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [cname, ...value] = (pair as string).split('=');
      if (/Max-Age=0/.test(set)) jar.delete(cname as string);
      else jar.set(cname as string, value.join('='));
    }
    return response;
  };
  const read = async (method: string, path: string, fields?: Record<string, string>): Promise<string> => (await (await go(method, path, fields)).text()).replace(/[\u00a0\u202f]/g, ' ');
  return { go, read };
}
const totalIn = (page: string): string => /name="total" value="(\d+)"/.exec(page)?.[1] as string;
const codeIn = (mail: Mail | undefined): string => /Your code: ([A-Z0-9-]{19})/.exec(mail?.text ?? '')?.[1] as string;

async function shop(name: string) {
  const store = await site(name);
  const sent: Mail[] = [];
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(clean(mail)), from: 'site@example.com' });
  let clock = Date.parse('2026-12-16T10:00:00Z');
  const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(clean(mail)), from: 'site@example.com', now: () => clock });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };
  await call('PUT', '/api/shop', { on: true, vat: true, rates: [21], transfer: TRANSFER, shipping: [{ name: 'Courier', price: '20' }], invoices: 'auto', maker: 'uhlaka', seller: SELLER });
  await store.saveEntry('products', { title: 'Gift card', product: { price: '100', giftCard: true, options: [{ name: 'Value', values: ['50', '100'] }], variants: { '50': { price: '50' } } } });
  await store.saveEntry('products', { title: 'Any card', product: { giftCard: true, giftOwn: { min: '10', max: '1000' } } });
  await store.saveEntry('products', { title: 'Mug', product: { price: '80' } });
  for (const slug of ['gift-card', 'any-card', 'mug']) await store.publishEntry('products', slug);
  const orderOf = async (number: number) => {
    const { orders } = (await call('GET', '/api/shop/orders')).body as { orders: { id: string; number: number }[] };
    const id = orders.find((o) => o.number === number)?.id as string;
    return { id, order: ((await call('GET', `/api/shop/orders?id=${id}`)).body.order as Order) };
  };
  const stop = async () => {
    await runtime.stop?.();
    await editor.stop?.();
    await store.close();
  };
  return { store, sent, call, runtime, orderOf, stop, tick: (ms: number) => (clock += ms) };
}
const BUYER = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', terms: 'yes' };

describe('buying, sending and spending a gift card', () => {
  test('bought for someone else and for oneself; paid, each code is made, sent on its day, and pays an order in parts', async () => {
    const { store, sent, call, runtime, orderOf, stop, tick } = await shop('flow');
    try {
      const tab = browser((r) => runtime.fetch(r));
      // The product's page asks the value of a card of one's own value, and who it is for.
      const page = await tab.read('GET', '/products/any-card/');
      expect(page).toContain('name="amount"');
      expect(page).toContain('name="giftEmail"');
      expect(page).toContain('From RON 10.00 to RON 1,000.00');
      // Outside the limits it is not added.
      expect((await tab.go('POST', '/_/cart', { product: 'products/any-card', amount: '5' })).headers.get('location')).toContain('said=notadded');
      await tab.go('POST', '/_/cart', { product: 'products/any-card', amount: '75', giftName: 'Ion', giftEmail: 'ion@example.com', giftFrom: 'Ana', giftMessage: 'La mulți ani!', giftDay: '2026-12-24' });
      await tab.go('POST', '/_/cart', { product: 'products/gift-card', variant: '50' });
      await tab.go('POST', '/_/cart', { product: 'products/mug' });
      // A coupon takes nothing off the cards.
      await call('PUT', '/api/shop/coupons', { code: 'TEN', kind: 'percent', value: '10' });
      await tab.go('POST', '/_/cart', { coupon: 'TEN' });
      let cart = await tab.read('GET', '/_/cart');
      expect(cart).toContain('For Ion · sent on 2026-12-24');
      expect(cart).toMatch(/data-cart-discount><th scope="row">[^<]*<\/th><td>−RON[  ]?8\.00/);
      const checkout = await tab.read('GET', '/_/checkout');
      const total = totalIn(checkout);
      // 75 + 50 + 80 − 8 + 20 delivery.
      expect(total).toBe('21700');
      const placed = await tab.go('POST', '/_/checkout', { ...BUYER, payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', total });
      expect(placed.status).toBe(303);
      let { id, order } = await orderOf(1);
      expect(order.data.lines.map((l) => [l.name, l.rate, l.gift ?? false])).toEqual([
        ['Any card', 0, true],
        ['Gift card', 0, true],
        ['Mug', 21, false],
      ]);
      expect(order.data.lines[0]?.to).toEqual({ name: 'Ion', email: 'ion@example.com', from: 'Ana', message: 'La mulți ani!', day: '2026-12-24' });
      // VAT only on the mug and delivery.
      expect(order.data.totals.vat).toEqual([[21, Math.round(((8000 - 800 + 2000) * 21) / 121)]]);
      expect((await store.database().rows('SELECT id FROM shop_gift_cards')).length).toBe(0);

      // Paid: two cards; the buyer's is sent now, Ion's waits for its day with its code, the only time a code is kept.
      await call('PUT', '/api/shop/orders', { id, state: 'paid' });
      await runtime.chores(new Date());
      const cards = await store.database().rows<{ last4: string; value: number; balance: number; currency: string; code: string; send_at: string; ends: string; source: string }>('SELECT * FROM shop_gift_cards ORDER BY value');
      expect(cards.map((c) => [c.value, c.balance, c.currency, c.send_at, c.ends, c.source, c.code === '' ? 'forgotten' : 'kept'])).toEqual([
        [5000, 5000, 'RON', '2026-12-16', '2027-12-16', 'order', 'forgotten'],
        [7500, 7500, 'RON', '2026-12-24', '2027-12-16', 'order', 'kept'],
      ]);
      const mine = sent.find((m) => m.subject === 'A gift card from Atelier' && m.to === 'ana@example.com');
      const own = codeIn(mine);
      expect(own).toBeTruthy();
      expect(mine?.text).toContain('RON 50.00');
      expect(sent.some((m) => m.to === 'ion@example.com')).toBe(false);
      // The invoice has the mug and delivery only, never a card.
      await Bun.sleep(50);
      const doc = JSON.parse(String((await store.database().rows<{ data: string }>('SELECT data FROM shop_invoice_docs'))[0]?.data)) as InvoiceDoc;
      expect(doc.lines.map((l) => l.name)).toEqual(['Mug', 'Courier']);
      expect(doc.totals.total).toBe(8000 - 800 + 2000);

      // Its day: the clock sends Ion's, and forgets the code.
      tick(9 * 86_400_000);
      await runtime.chores(new Date(Date.parse('2026-12-24T08:00:00Z')));
      const his = sent.find((m) => m.to === 'ion@example.com');
      expect(his?.text).toContain('Hello Ion');
      expect(his?.text).toContain(', from Ana');
      expect(his?.text).toContain('La mulți ani!');
      expect(codeIn(his)).toBeTruthy();
      expect((await store.database().rows("SELECT id FROM shop_gift_cards WHERE code <> ''")).length).toBe(0);

      // Spent: a wrong code is refused; the right one, typed however, pays part of a mug, the rest by transfer.
      const next = browser((r) => runtime.fetch(r));
      await next.go('POST', '/_/cart', { product: 'products/mug' });
      expect((await next.go('POST', '/_/cart', { card: 'AAAA-BBBB-CCCC-DDDD' })).headers.get('location')).toContain('said=cardbad');
      await next.go('POST', '/_/cart', { card: own.toLowerCase() });
      cart = await next.read('GET', '/_/cart');
      expect(cart).toContain(`Gift card ••••${own.slice(-4)} used`);
      expect(cart).toContain('data-cart-due');
      const second = await next.read('GET', '/_/checkout');
      expect(second).toContain('name="payment"');
      await next.go('POST', '/_/checkout', { ...BUYER, payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', total: totalIn(second) });
      ({ id, order } = await orderOf(2));
      expect(order.data.totals.card).toEqual({ last4: own.slice(-4), amount: 5000 });
      expect(order.total).toBe(10000);
      await runtime.chores(new Date(Date.parse('2026-12-24T08:00:00Z')));
      const placedMail = sent.find((m) => m.subject.includes('2') && m.to === 'ana@example.com' && m.text.includes('To pay'));
      expect(placedMail?.text).toContain('RON 50.00');
      expect(Number((await store.database().rows<{ balance: number }>('SELECT balance FROM shop_gift_cards WHERE value = 5000'))[0]?.balance)).toBe(0);
      // Paid: its invoice says the card was paid already, not taken off.
      await call('PUT', '/api/shop/orders', { id, state: 'paid' });
      await Bun.sleep(50);
      const docs = (await store.database().rows<{ data: string }>('SELECT data FROM shop_invoice_docs ORDER BY seq')).map((r) => JSON.parse(r.data) as InvoiceDoc);
      expect(docs.at(-1)?.totals).toMatchObject({ total: 10000, paid: 10000, due: 0 });

      // Cancelled: what the card paid goes back on it.
      await call('PUT', '/api/shop/orders', { id, state: 'cancelled' });
      expect(Number((await store.database().rows<{ balance: number }>('SELECT balance FROM shop_gift_cards WHERE value = 5000'))[0]?.balance)).toBe(5000);
      const all = (await call('GET', '/api/shop/giftcards')).body.cards as { id: string; value: number }[];
      const used = await call('GET', `/api/shop/giftcards?id=${all.find((c) => c.value === 5000)?.id}`);
      expect((used.body.uses as { number: number; value: number }[]).map((u) => [u.number, u.value])).toEqual([
        [2, 5000],
        [2, -5000],
      ]);

      // A card that pays it all: no way to pay is asked, and the order is paid at once.
      const third = browser((r) => runtime.fetch(r));
      await third.go('POST', '/_/cart', { product: 'products/gift-card', variant: '50' });
      await third.go('POST', '/_/cart', { card: own });
      const last = await third.read('GET', '/_/checkout');
      expect(last).toContain('data-checkout-paid-by-card');
      expect(last).not.toContain('name="payment"');
      expect((await third.go('POST', '/_/checkout', { ...BUYER, total: totalIn(last) })).status).toBe(303);
      ({ order } = await orderOf(3));
      expect(order.state).toBe('completed');
      expect(order.data.payment).toBe('giftcard');
      // Only gift cards: no invoice.
      expect((await store.database().rows('SELECT id FROM shop_invoices WHERE order_id = ?', [order.id])).length).toBe(0);
    } finally {
      await stop();
    }
  });

  test('money given back as a gift card; the owner makes one, stops it and starts it again', async () => {
    const { store, sent, call, runtime, orderOf, stop } = await shop('owner');
    try {
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug' });
      const page = await tab.read('GET', '/_/checkout');
      await tab.go('POST', '/_/checkout', { ...BUYER, payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', total: totalIn(page) });
      const { id } = await orderOf(1);
      await call('PUT', '/api/shop/orders', { id, state: 'paid' });
      const refund = await call('POST', '/api/shop/refund', { id, shipping: true, way: 'card', reason: 'Late' });
      expect(refund.status).toBe(200);
      await runtime.chores(new Date());
      const mail = sent.find((m) => m.subject === 'A gift card from Atelier');
      expect(mail?.to).toBe('ana@example.com');
      expect(mail?.text).toContain('RON 20.00');
      const code = codeIn(mail);
      expect((refund.body.refund as { way: string; said: string })).toMatchObject({ way: 'card', said: code.slice(-4) });

      // By hand, to nobody: the code is answered once, and never again.
      expect((await call('POST', '/api/shop/giftcards', { value: '0' })).status).toBe(400);
      const made = await call('POST', '/api/shop/giftcards', { value: '30', to: { name: 'Maria' } });
      expect(made.status).toBe(200);
      const hand = made.body.code as string;
      expect(giftCodeOf(hand)).toBeTruthy();
      expect(JSON.stringify((await call('GET', '/api/shop/giftcards')).body)).not.toContain(hand);
      const card = made.body.card as { id: string; source: string; value: number };
      expect(card).toMatchObject({ source: 'owner', value: 3000 });
      // Stopped, it pays nothing; started again, it does.
      await call('PUT', '/api/shop/giftcards', { id: card.id, state: 'stopped' });
      await tab.go('POST', '/_/cart', { product: 'products/mug' });
      expect((await tab.go('POST', '/_/cart', { card: hand })).headers.get('location')).toContain('said=cardbad');
      await call('PUT', '/api/shop/giftcards', { id: card.id, state: 'active' });
      expect((await tab.go('POST', '/_/cart', { card: hand })).headers.get('location')).toContain('said=card');
      // The cards go with a backup.
      const tables = new Set<string>();
      for await (const one of store.backupRows()) tables.add(one.table);
      expect(tables.has('shop_gift_cards')).toBe(true);
    } finally {
      await stop();
    }
  });

  test('one card, at checkout in two carts at once: it pays only what it holds, once', async () => {
    const { store, call, runtime, stop } = await shop('card-at-once');
    try {
      const code = (await call('POST', '/api/shop/giftcards', { value: '30' })).body.code as string;
      const tabs = [browser((r) => runtime.fetch(r)), browser((r) => runtime.fetch(r))];
      const totals: string[] = [];
      for (const tab of tabs) {
        await tab.go('POST', '/_/cart', { product: 'products/mug' });
        await tab.go('POST', '/_/cart', { card: code });
        totals.push(totalIn(await tab.read('GET', '/_/checkout')));
      }
      const placed = await atOnce(2, (i) =>
        (tabs[i] as (typeof tabs)[number]).go('POST', '/_/checkout', { ...BUYER, email: `buyer${i}@example.com`, payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', total: totals[i] as string }),
      );
      expect(placed.map((r) => r.status)).toEqual([303, 303]);
      // One order was made with the card; the other went back to its cart, which says the card changed.
      expect(placed.map((r) => r.headers.get('location')).filter((l) => l === '/_/cart?said=changed')).toHaveLength(1);
      expect((await store.database().rows('SELECT id FROM shop_orders')).length).toBe(1);
      expect(await store.database().rows('SELECT balance FROM shop_gift_cards')).toEqual([{ balance: 0 }]);
    } finally {
      await stop();
    }
  });
  test('a card spent elsewhere while the buyer checks out: the coupon’s use and the stock go back, and no order is made', async () => {
    const { store, call, runtime, stop } = await shop('card-spent-meanwhile');
    try {
      // A mug whose stock is counted, and a cup whose stock was typed once and is no longer counted.
      await store.saveEntry('products', { title: 'Mug', product: { price: '80', counted: true } });
      await store.saveEntry('products', { title: 'Cup', product: { price: '40' } });
      for (const slug of ['mug', 'cup']) {
        await store.publishEntry('products', slug);
        await call('PUT', '/api/shop/stock', { kind: 'products', slug, stock: { '': 5 } });
      }
      await call('PUT', '/api/shop/coupons', { code: 'TEN', value: 10 });
      const code = (await call('POST', '/api/shop/giftcards', { value: '30' })).body.code as string;
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug' });
      await tab.go('POST', '/_/cart', { product: 'products/cup' });
      await tab.go('POST', '/_/cart', { coupon: 'TEN' });
      await tab.go('POST', '/_/cart', { card: code });
      const page = await tab.read('GET', '/_/checkout');
      // The card's balance taken by another order in the same moment: the shop's own statement then changes nothing.
      await store.database().run("CREATE TRIGGER spent_meanwhile BEFORE UPDATE OF balance ON shop_gift_cards BEGIN SELECT RAISE(IGNORE); END");
      const placed = await tab.go('POST', '/_/checkout', { ...BUYER, payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', total: totalIn(page) });
      expect(placed.status).toBe(303);
      expect(placed.headers.get('location')).toBe('/_/cart?said=changed');
      expect((await store.database().rows('SELECT id FROM shop_orders')).length).toBe(0);
      expect(((await call('GET', '/api/shop/coupons')).body.coupons as { code: string; used: number }[]).find((c) => c.code === 'TEN')?.used).toBe(0);
      // Only what checkout took goes back: the cup, not counted, was never taken.
      expect(await store.database().rows('SELECT product, quantity FROM shop_stock ORDER BY product')).toEqual([
        { product: 'products/cup', quantity: 5 },
        { product: 'products/mug', quantity: 5 },
      ]);
      await store.database().run('DROP TRIGGER spent_meanwhile');
    } finally {
      await stop();
    }
  });
  test('an order that cannot be kept after everything was taken: the coupon’s use, the stock and the card’s part go back', async () => {
    const { store, call, runtime, stop } = await shop('order-not-kept');
    try {
      await store.saveEntry('products', { title: 'Mug', product: { price: '80', counted: true } });
      await store.publishEntry('products', 'mug');
      await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'mug', stock: { '': 5 } });
      await call('PUT', '/api/shop/coupons', { code: 'TEN', value: 10 });
      const code = (await call('POST', '/api/shop/giftcards', { value: '30' })).body.code as string;
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug' });
      await tab.go('POST', '/_/cart', { coupon: 'TEN' });
      await tab.go('POST', '/_/cart', { card: code });
      const page = await tab.read('GET', '/_/checkout');
      await store.database().run("CREATE TRIGGER not_kept BEFORE INSERT ON shop_orders BEGIN SELECT RAISE(ABORT, 'disk full'); END");
      // The server answers 500 for what throws; here the error reaches the test.
      const placed = await tab.go('POST', '/_/checkout', { ...BUYER, payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', total: totalIn(page) }).then(
        (r) => r.status,
        (e: Error) => e.message,
      );
      expect([500, 'disk full']).toContain(placed);
      await store.database().run('DROP TRIGGER not_kept');
      expect((await store.database().rows('SELECT id FROM shop_orders')).length).toBe(0);
      expect(((await call('GET', '/api/shop/coupons')).body.coupons as { code: string; used: number }[]).find((c) => c.code === 'TEN')?.used).toBe(0);
      expect(await store.database().rows('SELECT product, quantity FROM shop_stock')).toEqual([{ product: 'products/mug', quantity: 5 }]);
      expect(await store.database().rows('SELECT balance FROM shop_gift_cards')).toEqual([{ balance: 3000 }]);
    } finally {
      await stop();
    }
  });
});
