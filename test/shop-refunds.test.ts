/**
 * Money given back on part of an order (ADR 0135 d1): what each line gives
 * back with its share of the coupon, a credit note for that part, the stock
 * returned when asked, the order refunded once everything is given back, and
 * the payment extension asked when the owner chooses it.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeSeller, normalizeShopSettings } from '../src/core/index.ts';
import { invoiceDoc, type InvoiceDoc, ublOf } from '../src/parts/shop/invoice.ts';
import type { Order, Refunder } from '../src/parts/shop/pages.ts';
import { discountShares, refundable, refundedPart, refundedWhole, refundOf, type Refund } from '../src/parts/shop/refund.ts';
import { stockId } from '../src/parts/shop/schema.ts';
import { openShop, totalsOf } from '../src/parts/shop/shop.ts';
import { importOrders } from '../src/parts/shop/transfer.ts';
import { Store, type User } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-refunds-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const SELLER = { name: 'Atelier SRL', street: 'Str. Lungă 12', town: 'Brașov', country: 'RO', vatId: 'RO12345678', email: 'facturi@atelier.ro', creditSeries: 'CN' };

/** Three mugs at 21% and a book at 11%, delivery 20 at 21%, a coupon of 10. */
function anOrder(payment = 'transfer'): Order {
  const lines = [
    { product: 'products/mug', variant: '', name: 'Mug', sku: 'M1', price: 5000, quantity: 3, rate: 21 },
    { product: 'products/book', variant: '', name: 'Book', sku: '', price: 3000, quantity: 1, rate: 11 },
  ];
  const totals = totalsOf(lines, { id: 'm1', name: 'Courier', price: 2000, free: null, pickup: '' }, normalizeShopSettings({ vat: true, rates: [21, 11] }), { code: 'WINTER', kind: 'amount', value: 1000 });
  return {
    id: 'o1',
    number: 7,
    secret: 'secret-of-the-order-7-abcdefghijklmnop',
    state: 'paid',
    email: 'ana@example.com',
    visitorId: '',
    language: 'en',
    total: totals.total,
    createdAt: '2026-12-16T10:00:00Z',
    updatedAt: '2026-12-16T10:00:00Z',
    data: {
      buyer: { name: 'Ana Pop', email: 'ana@example.com', phone: '', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', postcode: '400000', country: 'RO', company: null },
      lines,
      shipping: { id: 'm1', name: 'Courier', price: 2000, pickup: '', rate: 21 },
      payment,
      ...(payment === 'stripe:card' ? { paymentName: 'Card' } : {}),
      transfer: null,
      totals,
      vat: true,
      currency: 'RON',
      note: '',
      tracking: '',
      history: [],
    },
  };
}

const given = (data: Order['data'], ask: Parameters<typeof refundOf>[1], id: string): Refund => {
  const worked = refundOf(data, ask);
  if ('error' in worked) throw new Error(worked.error);
  return { id, at: '2026-12-16T11:00:00Z', by: 'Dana', ...worked, restock: false, reason: '', way: 'owner', said: '' };
};

describe('what a refund gives back', () => {
  test('each line carries its share of the coupon; the shares add up to it', () => {
    const order = anOrder();
    const shares = discountShares(order.data);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(shares).toEqual([833, 167]);
    // Shared to the nearest cent, as the invoice shares it (a half or more goes up), the last line taking what is left.
    const odd = { ...order.data, lines: [{ ...order.data.lines[0]!, price: 500, quantity: 3 }, { ...order.data.lines[1]!, price: 500, quantity: 1 }], totals: { ...order.data.totals, discount: 101 } };
    expect(discountShares(odd)).toEqual([76, 25]);
  });

  test('one mug, then the rest piece by piece: the refunds add up to the total to the cent', () => {
    const order = anOrder();
    let data = order.data;
    const one = given(data, { lines: [{ index: 0, quantity: 1 }], shipping: false, extra: 0 }, '1');
    expect(one.lines).toEqual([{ index: 0, quantity: 1, discount: 278 }]);
    expect(one.total).toBe(5000 - 278);
    data = { ...data, refunds: [one] };
    expect(refundable(data).lines).toEqual([2, 1]);
    expect(refundedWhole(data)).toBe(false);
    const two = given(data, { lines: [{ index: 0, quantity: 1 }], shipping: true, extra: 0 }, '2');
    data = { ...data, refunds: [one, two] };
    const three = given(data, { lines: [{ index: 0, quantity: 1 }, { index: 1, quantity: 1 }], shipping: false, extra: 0 }, '3');
    // The last mug takes what rounding left of the mugs' share.
    expect(three.lines[0]?.discount).toBe(833 - 278 - 278);
    data = { ...data, refunds: [one, two, three] };
    expect(one.total + two.total + three.total).toBe(order.total);
    expect(refundedWhole(data)).toBe(true);
    expect(refundable(data)).toEqual({ lines: [0, 0], shipping: 0, money: 0 });
  });

  test('what cannot be given: more than is left, a line that is not there, nothing, more money than was paid', () => {
    const data = anOrder().data;
    expect(refundOf(data, { lines: [{ index: 0, quantity: 4 }], shipping: false, extra: 0 })).toEqual({ error: 'line 1 has only 3 left to give back' });
    expect(refundOf(data, { lines: [{ index: 5, quantity: 1 }], shipping: false, extra: 0 })).toEqual({ error: 'that is not a line of this order' });
    expect(refundOf(data, { lines: [], shipping: false, extra: 0 })).toEqual({ error: 'choose what to give back' });
    expect(refundOf(data, { lines: [], shipping: false, extra: data.totals.total + 1 })).toEqual({ error: `only ${data.totals.total} is left to give back` });
    const shipped = { ...data, refunds: [given(data, { lines: [], shipping: true, extra: 0 }, '1')] };
    expect(refundOf(shipped, { lines: [], shipping: true, extra: 0 })).toEqual({ error: 'the delivery was given back already, or cost nothing' });
  });

  test('a part as an order of its own: its credit note sums to what was given back, each rate’s VAT on what is left of it', () => {
    const order = anOrder();
    const refund = given(order.data, { lines: [{ index: 0, quantity: 2 }, { index: 1, quantity: 1 }], shipping: true, extra: 0 }, '1');
    const part = refundedPart(order, refund);
    expect(part.total).toBe(refund.total);
    expect(part.data.lines.map((l) => l.quantity)).toEqual([2, 1]);
    const doc = invoiceDoc(part, normalizeSeller(SELLER), { kind: 'credit', series: 'CN', seq: 1, number: 'CN-0001', at: new Date('2026-12-16T12:00:00Z'), paid: true, paymentName: 'Bank transfer', of: { number: 'UH-0001', issued: '2026-12-16' }, fallbackCountry: 'RO' });
    expect(doc.totals.total).toBe(refund.total);
    expect(doc.totals.net - doc.totals.discount + doc.totals.vat).toBe(refund.total);
    expect(doc.vat.map((v) => v.rate)).toEqual([21, 11]);
    const xml = ublOf(doc);
    expect(xml).toContain('<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>');
    expect(xml).toContain('<cbc:ID>UH-0001</cbc:ID>');
  });

  test('a sum of the owner’s own: one line at the rate asked, named by the reason', () => {
    const order = anOrder();
    const refund = { ...given(order.data, { lines: [], shipping: false, extra: 1500, extraRate: 21 }, '1'), reason: 'Scratched glaze' };
    const part = refundedPart(order, refund);
    expect(part.data.lines).toEqual([expect.objectContaining({ name: 'Scratched glaze', price: 1500, quantity: 1, rate: 21 })]);
    expect(part.data.totals.vat).toEqual([[21, 260]]);
  });
});

/** A site with the shop on, invoices made by Uhlaka, and the order put in. */
async function site(name: string, order: Order, refunder?: Refunder) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
  await store.setShopSettings(normalizeShopSettings({ on: true, vat: true, rates: [21, 11], invoices: 'auto', maker: 'uhlaka', seller: SELLER }));
  const { id: _i, secret: _s, visitorId: _v, ...kept } = order;
  await importOrders(store, [{ ...kept, state: 'waiting' }] as unknown as Parameters<typeof importOrders>[1]);
  const id = String((await store.database().rows<{ id: string }>('SELECT id FROM shop_orders WHERE number = ?', [order.number]))[0]?.id);
  const shop = await openShop(store, () => null, refunder ? () => refunder : () => null);
  const me = { id: 'u1', role: 'owner', name: 'Dana', email: 'dana@example.com', active: true } as unknown as User;
  const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const url = new URL(`https://example.com${path}`);
    const response = await shop.admin(new Request(url, { method }), url, me, body);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { store, id, shop, call };
}
const settled = async (store: Store): Promise<void> => {
  for (let i = 0; i < 200; i++) {
    const busy = await store.database().rows("SELECT id FROM shop_invoices WHERE state = 'making' OR (state = 'waiting' AND tries = 0)");
    if (!busy.length) return;
    await Bun.sleep(10);
  }
};

describe('giving money back from the Orders screen', () => {
  test('a part: kept on the order, a credit note for it, the stock given back; the rest makes the order refunded', async () => {
    const { store, id, shop, call } = await site('parts', anOrder());
    await store.database().run("INSERT INTO shop_stock (id, product, variant, quantity) VALUES (?, 'products/mug', '', 4)", [stockId('products/mug', '')]);
    await shop.lent.paid(id);
    await settled(store);
    let opened = await call('GET', `/api/shop/orders?id=${id}`);
    expect(opened.body.refund).toEqual({ left: { lines: [3, 1], shipping: 2000, money: anOrder().total }, provider: false });
    let answer = await call('POST', '/api/shop/refund', { id, lines: [{ index: 0, quantity: 1 }], restock: true, reason: 'Broken in the post', way: 'owner' });
    expect(answer.status).toBe(200);
    expect(answer.body.refund).toMatchObject({ id: '1', by: 'Dana', total: 4722, restock: true, reason: 'Broken in the post', way: 'owner' });
    expect((answer.body.order as Order).state).toBe('paid');
    await settled(store);
    expect(Number((await store.database().rows<{ quantity: number }>("SELECT quantity FROM shop_stock WHERE product = 'products/mug'"))[0]?.quantity)).toBe(5);
    const invoices = await store.database().rows<{ kind: string; state: string; number: string; id: string }>('SELECT * FROM shop_invoices ORDER BY created_at, id');
    expect(invoices.map((r) => [r.kind, r.state, r.number])).toEqual([
      ['invoice', 'made', 'UH-0001'],
      ['refund', 'made', 'CN-0001'],
    ]);
    const credit = JSON.parse(String((await store.database().rows<{ data: string }>("SELECT data FROM shop_invoice_docs WHERE code = 'CN#1'"))[0]?.data)) as InvoiceDoc;
    expect(credit).toMatchObject({ kind: 'credit', of: { number: 'UH-0001' } });
    expect(credit.totals.total).toBe(4722);
    // The buyer is told, with the sum.
    const mails = await store.database().rows<{ subject: string; body: string }>("SELECT subject, body FROM mail_queue WHERE what = 'order-refunded'");
    expect(mails[0]?.subject).toBe('Money back on order 7');
    expect(mails[0]?.body).toContain('47.22');
    // Marked refunded: what is left is given back too, with its own credit note.
    answer = await call('PUT', '/api/shop/orders', { id, state: 'refunded' });
    expect(answer.status).toBe(200);
    expect((answer.body.order as Order).state).toBe('refunded');
    await settled(store);
    const after = await store.database().rows<{ kind: string; number: string }>('SELECT * FROM shop_invoices ORDER BY created_at, id');
    expect(after.map((r) => [r.kind, r.number])).toEqual([
      ['invoice', 'UH-0001'],
      ['refund', 'CN-0001'],
      ['refund', 'CN-0002'],
    ]);
    opened = await call('GET', `/api/shop/orders?id=${id}`);
    const refunds = (opened.body.order as Order).data.refunds ?? [];
    expect(refunds.reduce((n, r) => n + r.total, 0)).toBe(anOrder().total);
    expect((await call('POST', '/api/shop/refund', { id, extra: 100 })).status).toBe(409);
  });

  test('by the payment extension: asked with the sum; what it refuses keeps nothing', async () => {
    const asked: unknown[] = [];
    let yes = false;
    const refunder: Refunder = {
      can: async (way) => way === 'stripe:card',
      refund: async (_way, ask) => {
        asked.push(ask.refund);
        if (!yes) throw new Error('Stripe: the charge is too old');
        return 're_123';
      },
    };
    const { store, id, shop, call } = await site('provider', anOrder('stripe:card'), refunder);
    await shop.lent.paid(id);
    expect(((await call('GET', `/api/shop/orders?id=${id}`)).body.refund as { provider: boolean }).provider).toBe(true);
    let answer = await call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' });
    expect(answer).toEqual({ status: 502, body: { error: 'Stripe: the charge is too old' } });
    expect((await call('GET', `/api/shop/orders?id=${id}`)).body.order).not.toHaveProperty('data.refunds');
    yes = true;
    answer = await call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' });
    expect(answer.body.refund).toMatchObject({ total: 2000, way: 'provider', said: 're_123' });
    expect(asked.at(-1)).toEqual({ id: '1', amount: 2000, currency: 'RON', reason: '' });
    await settled(store);
  });

  test('two people giving money back at once: the extension is asked once, and the other is told to open the order again', async () => {
    let asks = 0;
    let release: () => void = () => {};
    const held = new Promise<void>((done) => (release = done));
    const refunder: Refunder = {
      can: async () => true,
      refund: async () => {
        asks++;
        await held;
        return 're_once';
      },
    };
    const { store, id, shop, call } = await site('provider-twice', anOrder('stripe:card'), refunder);
    await shop.lent.paid(id);
    const first = call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' });
    const second = call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' });
    await Bun.sleep(50);
    release();
    const answers = await Promise.all([first, second]);
    expect(asks).toBe(1);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(answers.find((a) => a.status === 409)?.body).toEqual({ error: 'someone else changed this order: open it again' });
    const refunds = ((await call('GET', `/api/shop/orders?id=${id}`)).body.order as Order).data.refunds ?? [];
    expect(refunds.map((r) => [r.total, r.said])).toEqual([[2000, 're_once']]);
    await settled(store);
  });

  test('one asked a moment after another, while the provider is still answering: asked once, the other told to wait', async () => {
    let asks = 0;
    let release: () => void = () => {};
    const held = new Promise<void>((done) => (release = done));
    const refunder: Refunder = {
      can: async () => true,
      refund: async () => {
        asks++;
        await held;
        return 're_once';
      },
    };
    const { store, id, shop, call } = await site('provider-later', anOrder('stripe:card'), refunder);
    await shop.lent.paid(id);
    const first = call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' });
    // The second reads the order after the first claimed it.
    while (asks === 0) await Bun.sleep(5);
    const second = await call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' });
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: 'money is being given back on this order already: wait, then open it again' });
    release();
    expect((await first).status).toBe(200);
    expect(asks).toBe(1);
    const order = (await call('GET', `/api/shop/orders?id=${id}`)).body.order as Order;
    expect(order.data.giving).toBeUndefined();
    expect((order.data.refunds ?? []).map((r) => r.said)).toEqual(['re_once']);
    await settled(store);
  });

  test('an extension that refuses leaves the order as it was: the next refund is not told someone else changed it', async () => {
    let yes = false;
    const refunder: Refunder = { can: async () => true, refund: async () => (yes ? 're_2' : Promise.reject(new Error('Stripe: not now'))) };
    const { store, id, shop, call } = await site('provider-after-no', anOrder('stripe:card'), refunder);
    await shop.lent.paid(id);
    expect((await call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' })).status).toBe(502);
    yes = true;
    expect((await call('POST', '/api/shop/refund', { id, shipping: true, way: 'provider' })).status).toBe(200);
    await settled(store);
  });

  test('an order someone else changed in the same moment is not changed, refunded or told twice', async () => {
    const { store, id, shop, call } = await site('changed-meanwhile', anOrder());
    await shop.lent.paid(id);
    await settled(store);
    const mails = async () => (await store.database().rows('SELECT id FROM mail_queue')).length;
    const before = await mails();
    // The other person's change lands first: the guarded statement then finds the order no longer as it was read.
    await store.database().run('CREATE TRIGGER changed_meanwhile BEFORE UPDATE ON shop_orders BEGIN SELECT RAISE(IGNORE); END');
    expect(await call('PUT', '/api/shop/orders', { id, state: 'sent' })).toEqual({ status: 409, body: { error: 'someone else changed this order: open it again' } });
    expect(await call('POST', '/api/shop/refund', { id, shipping: true, way: 'owner' })).toEqual({ status: 409, body: { error: 'someone else changed this order: open it again' } });
    await store.database().run('DROP TRIGGER changed_meanwhile');
    const order = (await call('GET', `/api/shop/orders?id=${id}`)).body.order as Order;
    expect(order.state).toBe('paid');
    expect(order.data.refunds).toBeUndefined();
    expect(await mails()).toBe(before);
    expect((await store.database().rows("SELECT id FROM shop_invoices WHERE kind = 'refund'")).length).toBe(0);
  });

  test('an order not yet paid gives nothing back', async () => {
    const { id, call } = await site('waiting', anOrder());
    expect(await call('POST', '/api/shop/refund', { id, shipping: true })).toEqual({ status: 409, body: { error: 'money is given back only on an order that was paid and stands' } });
  });
});
