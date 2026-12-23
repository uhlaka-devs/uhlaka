import { describe, expect, test } from 'bun:test';
import { type ContentType, normalizeShopSettings, type Site } from '../src/core/index.ts';
import { phpGet, phpList, unserialize } from '../src/import/php.ts';
import { runImport } from '../src/import/run.ts';
import { wooAnswers, wooMoney, wooPage, wooWeight, withVat } from '../src/import/woo.ts';
import { planImport } from '../src/import/wxr.ts';
import { productsTypeFor } from '../src/parts/shop/gate.ts';
import { shopImporter } from '../src/parts/shop/importer.ts';
import { type ImportPreview, type ImportProgress, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const WOO = await Bun.file(new URL('./fixtures/woocommerce.xml', import.meta.url)).text();
const WXR = await Bun.file(new URL('./fixtures/wordpress.xml', import.meta.url)).text();
const TODAY = '2026-12-16';
const PRODUCTS: ContentType = { id: 'products', name: 'Products', singular: 'Product', path: 'products', dated: false, categories: true, feed: false, fields: [], schema: 'product', sells: true };
const shop = (answers: Partial<{ currency: string; prices: string; weight: string }> = {}) => ({ type: PRODUCTS, answers: wooAnswers(answers, 'RON') });

const fresh = async (): Promise<Store> => {
  const store = await Store.open(':memory:');
  await store.setSiteStyle(plain);
  return store;
};
const rows = async <T = Record<string, unknown>>(store: Store, sql: string, params: unknown[] = []): Promise<T[]> => store.database().rows<T & Record<string, unknown>>(sql, params);

describe("PHP's serialize, read back (ADR 0136)", () => {
  test('arrays, strings counted in bytes, numbers and booleans', () => {
    const value = unserialize('a:2:{s:8:"pa_color";a:2:{s:4:"name";s:8:"pa_color";s:11:"is_taxonomy";i:1;}s:4:"size";a:1:{s:5:"value";s:9:"Mică | M";}}');
    expect(phpGet(phpGet(value, 'pa_color'), 'is_taxonomy')).toBe(1);
    expect(phpGet(phpGet(value, 'size'), 'value')).toBe('Mică | M');
    expect(phpList(unserialize('a:2:{i:0;i:10;i:1;i:19;}'))).toEqual([10, 19]);
    expect(unserialize('b:1;')).toBe(true);
  });

  test('an object, a wrong length or anything else is refused, never run', () => {
    expect(unserialize('O:8:"stdClass":0:{}')).toBeNull();
    expect(unserialize('s:10:"short";')).toBeNull();
    expect(unserialize('a:1:{s:1:"a";O:1:"X":0:{}}')).toBeNull();
    expect(unserialize('not serialized')).toBeNull();
  });
});

describe('what the old shop said, read', () => {
  test('money, weights, VAT and the answers', () => {
    expect([wooMoney('49.90'), wooMoney('12.5'), wooMoney('1250'), wooMoney(''), wooMoney('-1'), wooMoney('9.999')]).toEqual([4990, 1250, 125000, null, null, 1000]);
    expect([wooWeight('0.35', 'kg'), wooWeight('350', 'g'), wooWeight('1', 'lb'), wooWeight('0', 'kg')]).toEqual([350, 350, 454, null]);
    expect(withVat(4000, 21)).toBe(4840);
    expect(wooAnswers({ currency: 'eur', prices: 'without', weight: 'g' }, 'RON')).toEqual({ currency: 'EUR', prices: 'without', weight: 'g' });
    expect(wooAnswers({ currency: 'euro', prices: 'x', weight: 'stone' }, 'RON')).toEqual({ currency: 'RON', prices: 'with', weight: 'kg' });
  });

  test("WooCommerce's own pages are told apart", () => {
    expect(wooPage('[woocommerce_cart]', 'cart')).toBe('cart');
    expect(wooPage('<!-- wp:woocommerce/checkout --><div></div><!-- /wp:woocommerce/checkout -->', 'checkout')).toBe('checkout');
    expect(wooPage('[woocommerce_my_account]', 'my-account')).toBe('account');
    expect(wooPage('', 'shop')).toBe('shop');
    expect(wooPage('<p>We make mugs.</p>', 'shop')).toBeNull();
    expect(wooPage('', 'about')).toBeNull();
  });
});

describe('a WooCommerce shop planned (ADR 0136 d2)', () => {
  const plan = planImport(WOO, TODAY, { shop: shop() });
  const product = (slug: string) => plan.shop?.products.find((p) => p.slug === slug);

  test('the file says what it holds, for the screen to offer', () => {
    expect(plan.woo).toEqual({ products: 6, coupons: 4, reviews: 2 });
    // Products, variations and coupons are the shop's, never offered as a content type.
    expect(plan.others).toEqual([]);
  });

  test('a simple product: price, sale, code, weight, stock, categories, tags, pictures, attributes', () => {
    const mug = product('blue-mug');
    expect(mug?.product).toMatchObject({ price: 4990, sale: 3990, sku: 'MUG-1', gtin: '4006381333931', weight: 350, counted: true, delivered: true });
    expect(mug?.stock).toEqual({ '': 5 });
    expect(mug?.categories).toEqual(['Mugs']);
    expect(mug?.tags).toEqual(['Gift']);
    expect(mug?.cover).toEqual({ src: 'https://oldshop.example/wp-content/uploads/2025/03/mug.jpg', alt: 'A blue mug' });
    expect(mug?.excerpt).toBe('Holds 300 ml.');
    const [gallery, table] = mug?.blocks ?? [];
    expect(gallery).toMatchObject({ type: 'gallery', content: { images: [{ image: { src: 'https://oldshop.example/wp-content/uploads/2025/03/mug-side.jpg', alt: 'The mug from the side' } }] } });
    expect(table).toMatchObject({ type: 'table', content: { table: { rows: [['Material', 'Ceramic, Glaze']] } } });
    expect(plan.images).toContain('https://oldshop.example/wp-content/uploads/2025/03/mug-side.jpg');
  });

  test('a variable product: options, each combination its own, "any" and a disabled one', () => {
    const shirt = product('logo-shirt');
    expect(shirt?.product.options).toEqual([{ name: 'Color', values: ['Red', 'Blue'] }, { name: 'Size', values: ['S', 'M', 'L'] }]);
    expect(shirt?.product.price).toBe(8000);
    expect(shirt?.product.variants['Red / M']).toEqual({ price: 9000, sale: 8500, sku: 'SH-RM', weight: null });
    expect(shirt?.product.variants['Red / S']?.sku).toBe('SH-RS');
    expect(shirt?.product.variants['Red / S']?.gtin).toBe('96385074');
    // Red / L was turned off on the old shop; Blue was sold in any size without counting.
    expect(shirt?.stock).toEqual({ 'Red / S': 3, 'Red / M': 0, 'Red / L': 0, 'Blue / S': 999, 'Blue / M': 999, 'Blue / L': 999 });
    expect(shirt?.tax).toBe('reduced-rate');
  });

  test('external, grouped, downloadable and a sale planned for later (ADR 0151 d1)', () => {
    expect(product('market-mug')).toMatchObject({ product: { price: null }, blocks: [{ type: 'buttons', content: { items: [{ action: { label: 'Buy on Market', href: 'https://market.example/mug' } }] } }] });
    expect(product('mug-set')?.blocks[0]).toMatchObject({ type: 'buttons', content: { items: [{ action: { label: 'Blue mug', href: '/products/blue-mug/' } }] } });
    expect(product('glaze-guide')).toMatchObject({ tax: 'none', product: { delivered: false, price: 2000 } });
    expect(product('green-mug')).toMatchObject({ publish: false, product: { sale: 3000, saleFrom: '2100-01-01', counted: true }, stock: { '': 0 } });
    const notes = plan.notes.join('\n');
    expect(notes).toContain('"Glaze guide"');
    expect(notes).not.toContain('Sales planned for later');
    expect(notes).toContain('Orders and customers are not brought (the file holds 1 order)');
  });

  test("reviews with stars and the shop's answer; spam and replies are not reviews", () => {
    expect(plan.shop?.reviews).toEqual([
      { product: 'blue-mug', key: '10:201', name: 'Ana', stars: 5, body: 'Lovely mug!', answer: 'Thank you, Ana!', at: '2025-04-04T12:30:00Z' },
      { product: 'blue-mug', key: '10:204', name: 'Dan', stars: 2, body: 'Too small.', answer: '', at: '2025-04-07T12:30:00Z' },
    ]);
    expect(plan.notes.join('\n')).not.toContain('comment');
  });

  test('coupons: what a coupon here holds, with its limits (ADR 0151 d3), and what it cannot is said', () => {
    expect(plan.shop?.coupons).toEqual([
      { code: 'SUMMER10', kind: 'percent', value: 10, ends: '2026-12-31', uses: 100, used: 7, minimum: null },
      { code: 'FIVEOFF', kind: 'amount', value: 500, ends: '', uses: null, used: 0, minimum: 5000, free: true },
      { code: 'PERMUG', kind: 'amount', value: 200, ends: '', uses: null, used: 0, minimum: null, products: ['products/blue-mug'] },
    ]);
    const notes = plan.notes.join('\n');
    expect(notes).not.toContain('without those limits');
    expect(notes).toContain('"PERMUG"');
    expect(notes).toContain('"bad code!"');
  });

  test("the old shop's addresses and links lead to the new ones; its own pages are not brought", () => {
    expect(plan.pages.map((p) => p.slug)).toEqual(['', 'about']);
    expect(plan.redirects).toEqual(
      expect.arrayContaining([
        { from: '/product/blue-mug/', to: '/products/blue-mug/' },
        { from: '/shop/', to: '/products/' },
        { from: '/cart/', to: '/_/cart' },
        { from: '/checkout/', to: '/_/checkout' },
        { from: '/my-account/', to: '/_/account' },
        { from: '/product-category/mugs/', to: '/products/category/mugs/' },
        { from: '/product-tag/gift/', to: '/products/tag/gift/' },
      ]),
    );
    expect(JSON.stringify(plan.pages.find((p) => p.slug === 'about')?.blocks)).toContain('"href":"/products/blue-mug/"');
  });

  test('without the shop asked for, its products are named and nothing else changes', () => {
    const without = planImport(WOO, TODAY);
    expect(without.shop).toBeUndefined();
    expect(without.notes.join('\n')).toContain('6 products of a WooCommerce shop not imported');
    // Another plugin's "product" is still an ordinary kind of entry.
    const other = planImport(WXR, TODAY, { shop: shop() });
    expect(other.shop).toBeUndefined();
    expect(other.others.map((o) => o.type)).toContain('product');
  });
});

describe('a WooCommerce shop carried out', () => {
  test('the shop is turned on, and products, stock, coupons and reviews come once', async () => {
    const store = await fresh();
    const report = await runImport(store, planImport(WOO, TODAY, { shop: shop() }), { fetchImage: null, fresh: true, shop: shopImporter(store) });
    expect(report).toMatchObject({ products: 6, coupons: 3, reviews: 2 });
    expect(normalizeShopSettings(await store.shopSettings()).on).toBe(true);
    const type = (await store.site()).types.find((t) => t.sells);
    expect(type).toMatchObject({ id: 'products', reviews: true });
    const mug = await store.publishedEntry('products', 'blue-mug');
    expect(mug).toBeTruthy();
    // VAT: the site's first rate for the standard class, the second for reduced, 0 for not taxable.
    expect(mug?.product).toMatchObject({ price: 4990, sale: 3990, vat: 21, counted: true });
    expect((await store.publishedEntry('products', 'logo-shirt'))?.product?.vat).toBe(11);
    expect((await store.publishedEntry('products', 'glaze-guide'))?.product).toMatchObject({ vat: 0, delivered: false });
    expect(await store.entryDraft('products', 'green-mug')).toBeTruthy();
    expect(await rows(store, "SELECT variant, quantity FROM shop_stock WHERE product = 'products/logo-shirt' ORDER BY variant")).toEqual([
      { variant: 'Blue / L', quantity: 999 },
      { variant: 'Blue / M', quantity: 999 },
      { variant: 'Blue / S', quantity: 999 },
      { variant: 'Red / L', quantity: 0 },
      { variant: 'Red / M', quantity: 0 },
      { variant: 'Red / S', quantity: 3 },
    ]);
    expect((await rows<{ code: string }>(store, 'SELECT code FROM shop_coupons ORDER BY code')).map((r) => r.code)).toEqual(['FIVEOFF', 'PERMUG', 'SUMMER10']);
    expect(await rows(store, 'SELECT name, stars, state, answer, order_id FROM shop_reviews ORDER BY name')).toEqual([
      { name: 'Ana', stars: 5, state: 'shown', answer: 'Thank you, Ana!', order_id: 'woo:10:201' },
      { name: 'Dan', stars: 2, state: 'shown', answer: '', order_id: 'woo:10:204' },
    ]);
    expect((await store.redirects()).some((r) => r.from === '/product/blue-mug/' && r.to === '/products/blue-mug/')).toBe(true);

    // A second run brings nothing twice and touches no stock.
    await store.database().run("UPDATE shop_stock SET quantity = 2 WHERE product = 'products/blue-mug'");
    const again = await runImport(store, planImport(WOO, TODAY, { shop: shop() }), { fetchImage: null, fresh: false, shop: shopImporter(store) });
    expect(again).toMatchObject({ products: 0, coupons: 0, reviews: 0 });
    expect(await rows(store, "SELECT quantity FROM shop_stock WHERE product = 'products/blue-mug'")).toEqual([{ quantity: 2 }]);
    await store.close();
  });

  test("prices without VAT are raised by each product's rate", async () => {
    const store = await fresh();
    await runImport(store, planImport(WOO, TODAY, { shop: shop({ prices: 'without' }) }), { fetchImage: null, fresh: true, shop: shopImporter(store) });
    expect((await store.publishedEntry('products', 'blue-mug'))?.product).toMatchObject({ price: 6038, sale: 4828 });
    // Reduced rate (11%): 80.00 → 88.80, and the variant's own 90.00 → 99.90.
    const shirt = (await store.publishedEntry('products', 'logo-shirt'))?.product;
    expect(shirt?.price).toBe(8880);
    expect(shirt?.variants['Red / M']).toMatchObject({ price: 9990, sale: 9435 });
    expect((await store.publishedEntry('products', 'glaze-guide'))?.product?.price).toBe(2000);
    await store.close();
  });

  test("the currency: a new shop takes the old one's; a shop that sells in another refuses the products", async () => {
    const store = await fresh();
    const report = await runImport(store, planImport(WOO, TODAY, { shop: shop({ currency: 'EUR' }) }), { fetchImage: null, fresh: true, shop: shopImporter(store) });
    expect(report.products).toBe(6);
    expect((await store.site()).business?.currency).toBe('EUR');
    expect(report.notes.join('\n')).toContain('main currency is now EUR');
    await store.close();

    const selling = await fresh();
    await selling.setSite({ ...(await selling.site()), types: [...(await selling.site()).types, PRODUCTS] } as Site);
    await selling.saveEntry('products', { slug: 'own', title: 'Own product', blocks: [], product: { price: 100 } });
    const refused = await runImport(selling, planImport(WOO, TODAY, { shop: shop({ currency: 'USD' }) }), { fetchImage: null, fresh: false, shop: shopImporter(selling) });
    expect(refused.products).toBe(0);
    expect(refused.notes.join('\n')).toContain('their prices are in USD');
    await selling.close();
  });

  test('the type the products go into: the one that sells, else the one turning the shop on makes', async () => {
    const store = await fresh();
    expect(await productsTypeFor(store)).toMatchObject({ sells: true, path: 'products' });
    await store.setSite({ ...(await store.site()), types: [...(await store.site()).types, { ...PRODUCTS, id: 'goods', path: 'goods', name: 'Goods' }] } as Site);
    expect((await productsTypeFor(store)).id).toBe('goods');
    await store.close();
  });
});

describe('a WooCommerce shop from the admin', () => {
  test('the screen is told what the file holds, and the shop comes unless unticked', async () => {
    const store = await fresh();
    const editor = await startEditor(store, { listen: false, fetchImage: async () => new Uint8Array() });
    const call = (path: string, init: { method?: string; body?: string } = {}): Promise<Response> =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method: init.method ?? 'GET', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token }, body: init.body }));
    const preview = (await (await call('/api/import/plan', { method: 'POST', body: WOO })).json()) as ImportPreview;
    expect(preview.woo).toEqual({ products: 6, coupons: 4, reviews: 2, currency: 'RON', type: 'Products', on: false });
    await call('/api/import/run?images=0&prices=without&weight=g', { method: 'POST', body: WOO });
    let progress: ImportProgress = { status: 'running', done: 0, total: 0 };
    for (let i = 0; i < 200 && progress.status === 'running'; i++) {
      await Bun.sleep(10);
      progress = (await (await call('/api/import')).json()) as ImportProgress;
    }
    expect(progress).toMatchObject({ status: 'done', report: { products: 6, coupons: 3, reviews: 2 } });
    // Grams, as the owner said: 0.35 in the file is a third of a gram, kept as 1.
    expect((await store.publishedEntry('products', 'blue-mug'))?.product?.weight).toBe(1);
    await store.close();
  });
});
