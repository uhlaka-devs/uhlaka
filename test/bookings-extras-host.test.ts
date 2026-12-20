/**
 * What the program gained for bookings that repeat, take several services or
 * cost more on some days (ADR 0153 d1): prices by day of the week or by
 * season, read by one reader the SDK gives extensions too; a trait's long
 * text marked `prices`; an order an extension makes of several lines, each
 * priced for the days it names; and one date of a series given back.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePriceRules, priceOn } from '../sdk/index.ts';
import { EXTENSION_FORMAT, MAX_TRAIT_FIELDS, MAX_TYPE_FIELDS, normalizeSite, parseExtension, withTraits } from '../src/core/index.ts';
import type { Refunder } from '../src/parts/shop/pages.ts';
import { productsTypeFor } from '../src/parts/shop/gate.ts';
import { MAKE_LINES_MAX, openShop } from '../src/parts/shop/shop.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-bookings-extras-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('prices by day or season', () => {
  test('days of the week, dates with or without the year, both; the dearest that holds wins, else the price of the product', () => {
    const { rules, problems } = parsePriceRules('Sat-Sun 180\n2027-06-01 to 2027-08-31 220\n06-01..08-31 Sat, Sun 250,50\n12-20 – 01-05 300\n# a note\nVi 150\n\n2027-12-31 400');
    expect(problems).toEqual([]);
    expect(rules).toEqual([
      { days: [5, 6], from: null, until: null, price: 18000 },
      { days: null, from: '2027-06-01', until: '2027-08-31', price: 22000 },
      { days: [5, 6], from: '06-01', until: '08-31', price: 25050 },
      { days: null, from: '12-20', until: '01-05', price: 30000 },
      { days: [4], from: null, until: null, price: 15000 },
      { days: null, from: '2027-12-31', until: '2027-12-31', price: 40000 },
    ]);
    // Tuesday 4 May 2027: none holds.
    expect(priceOn(rules, '2027-05-04', 12000)).toBe(12000);
    // Friday 7 May: Friday's. Saturday 8 May: the weekend's.
    expect(priceOn(rules, '2027-05-07', 12000)).toBe(15000);
    expect(priceOn(rules, '2027-05-08', 12000)).toBe(18000);
    // Tuesday 6 July: summer. Saturday 10 July: summer's weekend, the dearest. Saturday 8 July 2028: summer's weekend every year.
    expect(priceOn(rules, '2027-07-06', 12000)).toBe(22000);
    expect(priceOn(rules, '2027-07-10', 12000)).toBe(25050);
    expect(priceOn(rules, '2028-07-08', 12000)).toBe(25050);
    // Over the new year, at both ends; New Year's Eve dearer still.
    expect(priceOn(rules, '2027-12-22', 12000)).toBe(30000);
    expect(priceOn(rules, '2028-01-04', 12000)).toBe(30000);
    expect(priceOn(rules, '2027-12-31', 12000)).toBe(40000);
    expect(priceOn([], '2027-12-31', null)).toBeNull();
  });

  test('what cannot be read is said, with its line, and left out', () => {
    const { rules, problems } = parsePriceRules('Saturday\nFunday 100\n2027-02-30 100\n2027-08-31 to 2027-06-01 100\n06-01 to 2027-08-31 100\n2027-01-01 2027-01-02 2027-01-03 100\n100\nRomanian weekend: Sâ-Du 90');
    expect(rules).toEqual([]);
    expect(problems).toEqual([
      '"Saturday": it ends with a price, such as 180 or 180.50',
      '"Funday 100": "Funday" is not a day of the week or a date such as 2027-06-01',
      '"2027-02-30 100": "2027-02-30" is not a day of the week or a date such as 2027-06-01',
      '"2027-08-31 to 2027-06-01 100": the last day comes before the first',
      '"06-01 to 2027-08-31 100": both dates have a year, or neither has',
      '"2027-01-01 2027-01-02 2027-01-03 100": a rule has one date, or a first and a last',
      '"100": it names no day of the week and no date',
      '"Romanian weekend: Sâ-Du 90": "Romanian" is not a day of the week or a date such as 2027-06-01',
    ]);
    expect(parsePriceRules('Sâ-Du 90').rules).toEqual([{ days: [5, 6], from: null, until: null, price: 9000 }]);
    expect(parsePriceRules('Mon–Thu 80').rules).toEqual([{ days: [0, 1, 2, 3], from: null, until: null, price: 8000 }]);
  });
});

describe('a trait’s field marked "prices"', () => {
  const manifest = (fields: unknown[], sells = true) => ({
    name: 'bookings',
    displayName: 'Bookings',
    version: '1.2.0',
    uses: ['orders'],
    actions: [{ name: 'book', label: 'Book', uses: ['orders'] }],
    types: [{ trait: 'service', name: 'Services', sells, fields }],
  });
  const parse = (fields: unknown[], sells = true) => parseExtension({ format: EXTENSION_FORMAT, manifest: manifest(fields, sells), code: 'export const actions = {}' });

  test('only a long text, one a type, of a type that sells; kept on the type the trait marks', () => {
    const good = parse([{ key: 'prices', label: 'Prices by day or season', kind: 'longtext', prices: true }]);
    expect(good.problems).toEqual([]);
    expect(good.pkg!.manifest.types[0]!.fields[0]).toMatchObject({ key: 'prices', prices: true });
    expect(parse([{ key: 'prices', label: 'Prices', kind: 'text', prices: true }]).problems.join()).toContain('prices by day or season are a long text of a type that sells');
    expect(parse([{ key: 'prices', label: 'Prices', kind: 'longtext', prices: true }], false).problems.join()).toContain('of a type that sells');
    expect(parse([{ key: 'a', label: 'A', kind: 'longtext', prices: true }, { key: 'b', label: 'B', kind: 'longtext', prices: true }]).problems.join()).toContain('one field of a type holds its prices');

    const site = normalizeSite({ name: 'Salon', language: 'en', types: [{ id: 'services', name: 'Services', singular: 'Service', path: 'services', trait: 'bookings/service', sells: true, fields: [] }] });
    const [type] = withTraits(good.pkg!.manifest, site.types.filter((t) => t.id === 'services'));
    expect(type!.fields.find((f) => f.key === 'prices')).toMatchObject({ kind: 'longtext', trait: 'bookings/service', prices: true });
    // Kept when the site is saved again; a field the owner made cannot claim it.
    const again = normalizeSite({ ...site, types: [type, { id: 'notes', name: 'Notes', singular: 'Note', path: 'notes', fields: [{ key: 'p', label: 'P', kind: 'longtext', prices: true }] }] });
    expect(again.types.find((t) => t.id === 'services')!.fields.find((f) => f.key === 'prices')?.prices).toBe(true);
    expect(again.types.find((t) => t.id === 'notes')!.fields[0]!.prices).toBeUndefined();
  });
});

test('a trait’s sixteen fields are counted apart from the owner’s twelve', () => {
  const owner = Array.from({ length: 14 }, (_, i) => ({ key: `own_${i}`, label: `Own ${i}`, kind: 'text' }));
  const trait = Array.from({ length: 18 }, (_, i) => ({ key: `t_${i}`, label: `T ${i}`, kind: 'text', trait: 'bookings/service' }));
  const site = normalizeSite({ name: 'Salon', language: 'en', types: [{ id: 'services', name: 'Services', singular: 'Service', path: 'services', trait: 'bookings/service', fields: [...trait, ...owner] }] });
  const fields = site.types.find((t) => t.id === 'services')!.fields;
  expect(fields.filter((f) => f.trait).length).toBe(MAX_TRAIT_FIELDS);
  expect(fields.filter((f) => !f.trait).length).toBe(MAX_TYPE_FIELDS);
});

describe('an order of several lines, each priced for its days', () => {
  async function shopWith(name: string, refunder?: Refunder) {
    const store = await Store.open(join(dir, `${name}.db`));
    await store.setSite({ name: 'Salon', url: 'https://example.com', language: 'en', languages: [] });
    await store.setShopSettings({ ...((await store.shopSettings()) as object | null), on: true });
    const products = await productsTypeFor(store);
    const type = { ...products, trait: 'bookings/service', fields: [...products.fields, { key: 'prices', label: 'Prices by day or season', kind: 'longtext' as const, trait: 'bookings/service', prices: true as const }] };
    const site = await store.site();
    await store.setSite({ ...site, types: [...site.types, type] });
    await store.saveEntry(type.id, { title: 'Cut', product: { price: '100', vat: 21 }, fields: { prices: 'Sat 120\n06-01 to 08-31 130' } });
    await store.publishEntry(type.id, 'cut');
    await store.saveEntry(type.id, { title: 'Colour', product: { price: '200', vat: 21 } });
    await store.publishEntry(type.id, 'colour');
    const shop = await openShop(store, () => null, refunder ? () => refunder : () => null);
    await store.database().run("INSERT INTO shop_coupons (code, kind, value, ends, uses, used, minimum, created_at) VALUES ('TEN', 'percent', 10, '', NULL, 0, NULL, '2026-12-18')");
    return { store, shop, type: type.id };
  }

  test('a cut and a colour in one order; a series of four Tuesdays and Saturdays, a line for each price; the coupon off the whole', async () => {
    const { store, shop, type } = await shopWith('lines');
    const made = await shop.lent.make({
      name: 'Ana Pop',
      email: 'ana@example.com',
      coupon: 'TEN',
      lines: [
        { product: `${type}/cut`, detail: 'Tuesday 4 May, 10:00', on: ['2027-05-04'] },
        { product: `${type}/colour`, detail: 'Tuesday 4 May, 10:30' },
      ],
    });
    expect(made.lines).toMatchObject([
      { name: 'Cut', price: 10000, quantity: 1, detail: 'Tuesday 4 May, 10:00' },
      { name: 'Colour', price: 20000, quantity: 1, detail: 'Tuesday 4 May, 10:30' },
    ]);
    expect(made.totals).toMatchObject({ subtotal: 30000, discount: 3000, total: 27000 });

    // Saturdays cost more, summer more still: the days of one price together, each price its own line.
    const series = await shop.lent.make({
      name: 'Ana Pop',
      email: 'ana@example.com',
      lines: [
        { product: `${type}/cut`, detail: '2 Tuesdays from 4 May, 10:00', on: ['2027-05-04', '2027-05-11'] },
        { product: `${type}/cut`, detail: 'Saturday 8 May, 10:00', on: ['2027-05-08'] },
        { product: `${type}/cut`, detail: 'Tuesday 1 June, 10:00', on: ['2027-06-01'] },
      ],
    });
    expect(series.lines.map((l) => [l.price, l.quantity])).toEqual([[10000, 2], [12000, 1], [13000, 1]]);
    expect(series.totals).toMatchObject({ total: 45000 });

    // One line's days of different prices, a day twice, a count that is not its days, too many lines: refused, nothing made.
    const ask = (lines: unknown) => shop.lent.make({ name: 'Ion', email: 'ion@example.com', lines });
    await expect(ask([{ product: `${type}/cut`, on: ['2027-05-04', '2027-05-08'] }])).rejects.toThrow('different prices');
    await expect(ask([{ product: `${type}/cut`, on: ['2027-05-04', '2027-05-04'] }])).rejects.toThrow('each once');
    await expect(ask([{ product: `${type}/cut`, on: ['4 May'] }])).rejects.toThrow('each once');
    await expect(ask([{ product: `${type}/cut`, quantity: 3, on: ['2027-05-04'] }])).rejects.toThrow('one of it a day');
    await expect(ask([])).rejects.toThrow(`1 to ${MAKE_LINES_MAX} lines`);
    await expect(ask(Array.from({ length: MAKE_LINES_MAX + 1 }, () => ({ product: `${type}/cut` })))).rejects.toThrow(`1 to ${MAKE_LINES_MAX} lines`);
    await expect(ask([{ product: `${type}/cut` }, { product: `${type}/nothing` }])).rejects.toThrow('is not sold');
    // One product with its days, without lines: as before, priced for them.
    const one = await shop.lent.make({ product: `${type}/cut`, name: 'Ion', email: 'ion@example.com', on: ['2027-05-08'] });
    expect(one.lines[0]).toMatchObject({ price: 12000, quantity: 1 });
    // A product without rules is its price on any day.
    const plain = await shop.lent.make({ product: `${type}/colour`, name: 'Ion', email: 'ion@example.com', on: ['2027-05-08', '2027-07-10'] });
    expect(plain.lines[0]).toMatchObject({ price: 20000, quantity: 2 });
    expect((await store.database().rows('SELECT id FROM shop_orders')).length).toBe(4);
  });

  test('one date of a series given back by the way that paid; the order stands until the last', async () => {
    const asked: unknown[] = [];
    const refunder: Refunder = { can: async (way) => way === 'pay:card', refund: async (_way, ask) => (asked.push(ask.refund), `re_${asked.length}`) };
    const { store, shop, type } = await shopWith('part', refunder);
    const made = await shop.lent.make({ name: 'Ana Pop', email: 'ana@example.com', lines: [{ product: `${type}/cut`, detail: '3 Tuesdays from 4 May', on: ['2027-05-04', '2027-05-11', '2027-05-18'] }] });
    await store.database().run("UPDATE shop_orders SET data = json_set(data, '$.payment', 'pay:card') WHERE id = ?", [made.id]);
    await shop.lent.paid(made.id);
    const once = await shop.lent.refund(made.id, 'Bookings', 'One date cancelled by the visitor', { line: 0, quantity: 1 });
    expect(once.state).toBe('paid');
    expect(asked).toEqual([{ id: '1', amount: 10000, currency: 'RON', reason: 'One date cancelled by the visitor' }]);
    await expect(shop.lent.refund(made.id, 'Bookings', '', { line: 0, quantity: 3 })).rejects.toThrow('not left to give back');
    await expect(shop.lent.refund(made.id, 'Bookings', '', { line: 1, quantity: 1 })).rejects.toThrow('not left to give back');
    // The rest, whole: what is left of it.
    const rest = await shop.lent.refund(made.id, 'Bookings', 'The rest cancelled');
    expect(rest.state).toBe('refunded');
    expect(asked.at(-1)).toMatchObject({ amount: 20000 });
  });
});
