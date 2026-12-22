/**
 * A deposit for a booking (ADR 0154 d10): an order an extension makes may
 * hold only a percent of the whole, a line for each VAT rate; once it is
 * paid, the rest is an order of the whole less each line the deposit paid,
 * so its invoice is the final one and deducts the advance.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { invoiceNumber, normalizeSeller } from '../src/core/index.ts';
import { invoiceDoc, ublOf } from '../src/parts/shop/invoice.ts';
import { productsTypeFor } from '../src/parts/shop/gate.ts';
import { refundable } from '../src/parts/shop/refund.ts';
import { orderPart } from '../src/parts/shop/pages.ts';
import { wordsFor } from '../src/blocks/words.ts';
import { openShop } from '../src/parts/shop/shop.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-deposit-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

async function shopWith(name: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSite({ name: 'Salon', url: 'https://example.com', language: 'en', languages: [] });
  await store.setShopSettings({ ...((await store.shopSettings()) as object | null), on: true, vat: true, rates: [21, 11] });
  const type = await productsTypeFor(store);
  const site = await store.site();
  await store.setSite({ ...site, types: [...site.types.filter((t) => t.id !== type.id), type] });
  await store.saveEntry(type.id, { title: 'Room', product: { price: '300', vat: 11 } });
  await store.publishEntry(type.id, 'room');
  await store.saveEntry(type.id, { title: 'Spa', product: { price: '100', vat: 21 } });
  await store.publishEntry(type.id, 'spa');
  const shop = await openShop(store);
  await store.database().run("INSERT INTO shop_coupons (code, kind, value, ends, uses, used, minimum, created_at) VALUES ('TEN', 'percent', 10, '', 5, 0, NULL, '2026-12-18')");
  return { store, shop, type: type.id };
}

const SELLER = normalizeSeller({ name: 'Salon SRL', street: 'Str. Lungă 12', town: 'Brașov', region: 'Brașov', postcode: '500000', country: 'ro', vatId: 'RO12345678', email: 'facturi@salon.ro' });
const made = (seq: number) => ({ kind: 'invoice' as const, series: 'UH', seq, number: invoiceNumber('UH', seq, 4), at: new Date('2027-05-01T10:00:00Z'), paid: true, paymentName: 'Card', fallbackCountry: 'RO' });

describe('a deposit and its rest', () => {
  test('30% of two nights and a spa, a coupon off the whole: a line for each rate; the rest deducts them, its VAT that of the whole less the deposit', async () => {
    const { store, shop, type } = await shopWith('deposit');
    const deposit = await shop.lent.make({
      name: 'Ana Pop',
      email: 'ana@example.com',
      coupon: 'TEN',
      deposit: 30,
      lines: [
        { product: `${type}/room`, detail: 'arrive 4 May, leave 6 May', quantity: 2 },
        { product: `${type}/spa`, detail: '5 May, 10:00' },
      ],
    });
    // The whole: 600 + 100 = 700, less 10% = 630 (540 at 11%, 90 at 21%); 30% of each rate.
    expect(deposit.lines).toMatchObject([
      { name: 'Deposit (30%)', product: '', price: 16200, quantity: 1, rate: 11, delivered: false },
      { name: 'Deposit (30%)', product: '', price: 2700, quantity: 1, rate: 21, delivered: false },
    ]);
    expect(deposit.lines[0]!.detail).toBe('Room, arrive 4 May, leave 6 May; Spa, 5 May, 10:00');
    expect(deposit.totals).toMatchObject({ subtotal: 18900, total: 18900 });
    expect(deposit.totals.coupon).toBeUndefined();
    expect(deposit.deposit).toEqual({ percent: 30, total: 63000 });
    // The coupon took one use, as it would have.
    expect((await store.database().rows<{ used: number }>("SELECT used FROM shop_coupons WHERE code = 'TEN'"))[0]!.used).toBe(1);

    // Its page says of how much it is a deposit, and what is left.
    const row = (await store.database().rows<Record<string, unknown>>('SELECT * FROM shop_orders WHERE id = ?', [deposit.id]))[0]!;
    const page = orderPart(wordsFor('en'), { id: deposit.id, number: deposit.number, secret: 's', state: 'waiting', email: 'ana@example.com', visitorId: '', language: 'en', total: 18900, createdAt: deposit.createdAt, updatedAt: deposit.createdAt, data: JSON.parse(String(row.data)) }, (n) => `${n / 100} lei`);
    expect(page).toContain('This is a deposit of 30% of 630 lei. The rest, 441 lei, is paid later.');
    // Not paid: no rest.
    await expect(shop.lent.rest(deposit.id)).rejects.toThrow('was not paid');
    await shop.lent.paid(deposit.id);
    const rest = await shop.lent.rest(deposit.id);
    expect(rest.restOf).toBe(deposit.id);
    expect(rest.lines).toMatchObject([
      { name: 'Room', price: 30000, quantity: 2, rate: 11 },
      { name: 'Spa', price: 10000, quantity: 1, rate: 21 },
      { name: `Less the deposit paid with order ${deposit.number}`, price: 16200, quantity: -1, rate: 11, delivered: false },
      { name: `Less the deposit paid with order ${deposit.number}`, price: 2700, quantity: -1, rate: 21, delivered: false },
    ]);
    // 630 - 189 = 441; VAT: 11% of (540 - 162) and 21% of (90 - 27).
    expect(rest.totals).toMatchObject({ subtotal: 51100, coupon: 'TEN', discount: 7000, total: 44100 });
    const vat = Object.fromEntries(rest.totals.vat);
    expect(vat[11]).toBe(Math.round((37800 * 11) / 111));
    expect(vat[21]).toBe(Math.round((6300 * 21) / 121));
    // Made once; the deposit names it.
    expect((await shop.lent.rest(deposit.id)).id).toBe(rest.id);
    expect((await shop.lent.get(deposit.id))!.deposit).toEqual({ percent: 30, total: 63000, rest: rest.id });

    // The final invoice: the whole, the coupon, the advance deducted at each rate; it adds up to what is paid now.
    const kept = { id: rest.id, number: rest.number, secret: 's', state: rest.state, email: rest.email, visitorId: '', language: 'en', total: rest.totals.total, createdAt: rest.createdAt, updatedAt: rest.createdAt, data: JSON.parse(String((await store.database().rows<{ data: string }>('SELECT data FROM shop_orders WHERE id = ?', [rest.id]))[0]!.data)) };
    const doc = invoiceDoc(kept as never, SELLER, made(2));
    expect(doc.totals.total).toBe(44100);
    expect(doc.vat.map((v) => [v.rate, v.amount])).toEqual(rest.totals.vat.map(([r, a]) => [r, a]).sort((a, b) => Number(a[0] === 21) - Number(b[0] === 21)) as [number, number][]);
    expect(doc.lines.filter((l) => l.quantity < 0).map((l) => l.net)).toEqual([-(16200 - Math.round((16200 * 11) / 111)), -(2700 - Math.round((2700 * 21) / 121))]);
    // The coupon is shared by the goods alone: 63 at 11%... 60 of 70 and 10 of 70.
    expect(doc.discount!.byRate.map((d) => [d.rate, d.gross])).toEqual([[11, 6000], [21, 1000]]);
    const ubl = ublOf(doc);
    expect(ubl).toContain('<cbc:InvoicedQuantity unitCode="H87">-1</cbc:InvoicedQuantity>');
    expect(ubl).not.toContain('<cbc:PriceAmount currencyID="RON">-');
    // Nothing of the deduction can be given back by itself.
    expect(refundable(kept.data as never).lines).toEqual([2, 1, -1, -1]);
  });

  test('a percent out of bounds is refused before the coupon is taken; only a deposit has a rest', async () => {
    const { store, shop, type } = await shopWith('bounds');
    for (const deposit of [0.5, 100, 'half', -3]) {
      await expect(shop.lent.make({ name: 'Ana', email: 'ana@example.com', coupon: 'TEN', product: `${type}/spa`, deposit })).rejects.toThrow('1 to 99 percent');
    }
    const used = async () => (await store.database().rows<{ used: number }>("SELECT used FROM shop_coupons WHERE code = 'TEN'"))[0]!.used;
    expect(await used()).toBe(0);
    const order = await shop.lent.make({ name: 'Ana', email: 'ana@example.com', coupon: 'TEN', product: `${type}/spa`, deposit: 50 });
    expect(order.lines).toMatchObject([{ price: 4500, rate: 21 }]);
    expect(await used()).toBe(1);
    // Not a deposit: refused.
    const plain = await shop.lent.make({ name: 'Ana', email: 'ana@example.com', product: `${type}/spa` });
    await expect(shop.lent.rest(plain.id)).rejects.toThrow('no such deposit order');
  });
});
