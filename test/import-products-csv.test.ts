/** Products from a CSV file, and prices and stock changed for many at once (ADR 0158). */
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ContentType, csvCell, csvFile, normalizeProduct, normalizeShopSettings, parseCsv, stockKey } from '../src/core/index.ts';
import { csvMoney, looksLikeCsv, planProducts, productsCsv, withPrices } from '../src/import/products-csv.ts';
import { runImport } from '../src/import/run.ts';
import { wooAnswers } from '../src/import/woo.ts';
import { shopGate } from '../src/parts/shop/gate.ts';
import { productsPlanner, shopImporter } from '../src/parts/shop/importer.ts';
import { main } from '../src/site/cli.ts';
import { type ImportPreview, type ImportProgress, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const SHOPIFY = await Bun.file(new URL('./fixtures/shopify-products.csv', import.meta.url)).text();
const PRODUCTS: ContentType = { id: 'products', name: 'Products', singular: 'Product', path: 'products', dated: false, categories: true, feed: false, fields: [], schema: 'product', sells: true };
const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

const plan = (text: string, answers = {}) => planProducts(text, { type: PRODUCTS, answers: wooAnswers(answers, 'RON'), today: '2026-12-22', here: [] });
const fresh = async (): Promise<Store> => {
  const store = await Store.open(':memory:');
  await store.setSiteStyle(plain);
  return store;
};
const bring = async (store: Store, text: string, change = { prices: false, stock: false }, answers = {}) =>
  runImport(store, planProducts(text, await productsPlanner(store, answers)), { fetchImage: async () => PIXEL, fresh: false, shop: shopImporter(store), change });
const stockIn = async (store: Store): Promise<Record<string, number>> => (await shopGate(store).shown())?.stock ?? {};
const take = async (store: Store): Promise<string> => {
  const type = (await store.site()).types.find((t) => t.sells) as ContentType;
  return productsCsv(await store.entryDrafts(type.id), await stockIn(store), (slug, variant) => stockKey(type.id, slug, variant), 'https://shop.example');
};

describe('a CSV, read and written', () => {
  test('commas, semicolons and tabs; quotes, line breaks inside them, and the line each row starts on', () => {
    expect(parseCsv('\ufeffa;b\r\n"1;2";"say ""hi""\nthere"\r\n\r\n3;')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1;2', 'say "hi"\nthere'] },
      { line: 5, cells: ['3', ''] },
    ]);
    expect(parseCsv('a\tb\n1,5\t2')[1]!.cells).toEqual(['1,5', '2']);
    expect(parseCsv('name\nMug')).toEqual([{ line: 1, cells: ['name'] }, { line: 2, cells: ['Mug'] }]);
    expect(parseCsv('')).toEqual([]);
  });

  test('a cell a spreadsheet would run is written as text, and read back as it was', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell(-3)).toBe('-3');
    const cells = ['=SUM(A1)', '-x', 'a,"b"\nc', "it's"];
    expect(parseCsv(csvFile([['a', 'b', 'c', 'd'], cells]))[1]!.cells).toEqual(cells);
  });

  test('sums as shops write them; one that reads two ways is not guessed', () => {
    expect(['19.99', '49,9', '1250', '1,299.00', '1.299,00', '1 299,50', '19.99 RON', '€5', '1,234,567', '0.125', '0'].map(csvMoney)).toEqual([1999, 4990, 125000, 129900, 129900, 129950, 1999, 500, 123456700, 13, 0]);
    expect(['1.299', '1,299', 'ask us', '-5', '1.2.3', '1,29,300.00'].map(csvMoney)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  test('a list is told from XML and JSON', () => {
    expect([looksLikeCsv(SHOPIFY), looksLikeCsv('<?xml version="1.0"?><a b="1,2"/>'), looksLikeCsv('{"a":1,"b":2}'), looksLikeCsv('')]).toEqual([true, false, false, false]);
  });
});

describe("Shopify's export", () => {
  test('products, variants, sale prices, stock, pictures, drafts and old addresses', () => {
    const read = plan(SHOPIFY);
    const [mug, shirt, vase, ...rest] = read.shop!.products;
    expect(rest).toEqual([]);
    expect(mug).toMatchObject({ slug: 'clay-mug', title: 'Clay mug', seoTitle: 'Clay mug by hand', description: 'A mug made by hand.', categories: ['Mugs'], tags: ['kitchen', 'gift'], publish: true, stock: { '': 12 }, cover: { src: 'https://cdn.example.com/mug.jpg', alt: 'A clay mug' } });
    expect(mug!.product).toMatchObject({ price: 4990, sale: 3990, sku: 'MUG-1', weight: 350, counted: true, options: [], delivered: true });
    expect(mug!.blocks.map((b) => b.type)).toEqual(['gallery', 'text']);
    expect(shirt!.product.options).toEqual([{ name: 'Size', values: ['S', 'M'] }, { name: 'Colour', values: ['White', 'Blue'] }]);
    expect(shirt!.product).toMatchObject({ price: 12000, sale: null, variants: { 'S / White': { price: null, sku: 'SH-S-W' }, 'M / White': { price: 15000, sale: 13000, sku: 'SH-M-W', weight: 220 } } });
    // A combination the file does not sell is counted at none.
    expect(shirt!.stock).toEqual({ 'S / White': 3, 'S / Blue': 0, 'M / White': 0, 'M / Blue': 5 });
    expect(vase).toMatchObject({ publish: false, tax: 'none', stock: null });
    expect(read.images).toHaveLength(3);
    // The type's own path is the same as Shopify's, so nothing has to lead anywhere.
    expect(read.redirects).toEqual([]);
    expect(read.csv).toEqual({ products: 3, here: 0, prices: false, stock: false });
    expect(read.notes.join('\n')).toContain('"Gift card"');
    expect(read.notes.join('\n')).toContain('"Image Position"');
    expect(read.notes.join('\n')).toContain('show as out of stock: "Linen shirt" (S / Blue)');
    // Shopify's vendor is the brand (ADR 0165 d3).
    expect(mug!.product.brand).toBe('Studio');
    const moved = planProducts(SHOPIFY, { type: { ...PRODUCTS, path: 'shop' }, answers: wooAnswers({}, 'RON'), today: '2026-12-22', here: [] });
    expect(moved.redirects[0]).toEqual({ from: '/products/clay-mug/', to: '/shop/clay-mug/' });
  });

  test("the names of today's columns too", () => {
    const [mug] = plan('Title,URL handle,Description,Price,Compare-at price,SKU,Inventory tracker,Inventory quantity,Continue selling when out of stock,Weight value (grams),Charge tax,Product image URL,Status\nMug,mug,Made here,10.00,12.00,M1,shopify,0,CONTINUE,250,TRUE,https://cdn.example.com/a.jpg?v=1,Active\n').shop!.products;
    expect(mug!.product).toMatchObject({ price: 1200, sale: 1000, weight: 250, counted: true, backorders: true });
    expect(mug!.publish).toBe(true);
  });
});

describe("Wix's and Squarespace's files", () => {
  test('Wix, as it was: what a variant adds, a discount for all, a colour by its words, pictures by their names', () => {
    const { shop, redirects, notes } = plan(`handleId,fieldType,name,description,productImageUrl,collection,sku,ribbon,price,surcharge,visible,discountMode,discountValue,inventory,weight,productOptionName1,productOptionType1,productOptionDescription1
product_1,Product,Linen shirt,<p>Soft.</p>,ab12_cd~mv2.jpg;https://cdn.example.com/b.jpg,Shirts;Summer,,New,100,,true,PERCENT,10,InStock,0.2,Colour,COLOR,#ffffff:White;#000000:Black
product_1,Variant,,,,,SH-W,,,0,,,,3,,,,#ffffff:White
product_1,Variant,,,,,SH-B,,,20,,,,OutOfStock,,,,#000000:Black
product_2,Product,Mug,,,,MUG,,49.9,,false,,,7,,,,`);
    const [shirt, mug] = shop!.products;
    expect(shirt!.product.options).toEqual([{ name: 'Colour', values: ['White', 'Black'] }]);
    expect(shirt!.product.price).toBe(10000);
    expect(shirt!.product.variants).toMatchObject({ White: { sale: 9000, sku: 'SH-W' }, Black: { price: 12000, sale: 10800, sku: 'SH-B' } });
    expect(shirt!.stock).toEqual({ White: 3, Black: 0 });
    expect(shirt!.cover!.src).toBe('https://static.wixstatic.com/media/ab12_cd~mv2.jpg');
    expect(shirt!.categories).toEqual(['Shirts', 'Summer']);
    expect(mug).toMatchObject({ publish: false, stock: { '': 7 }, product: { price: 4990, sku: 'MUG' } });
    expect(redirects).toContainEqual({ from: '/product-page/linen-shirt/', to: '/products/linen-shirt/' });
    expect(notes.join('\n')).toContain('"ribbon"');
  });

  test('Wix, as it is now: rows for pictures, the price before a sale; options without rows of their own', () => {
    const { shop } = plan(`handle,fieldType,name,visible,plainDescription,categorySlugs,media,price,strikethroughPrice,inventory,sku,productOptionName[1],productOptionType[1],productOptionChoices[1]
h1,PRODUCT,Ring,TRUE,Silver,rings,,80,100,IN_STOCK,,Size,TEXT_CHOICES,S;M
h1,MEDIA,,,,,https://cdn.example.com/ring.jpg,,,,,,,
h1,MEDIA,,,,,https://cdn.example.com/ring2.jpg,,,,,,,
h2,PRODUCT,Vase,TRUE,,,,30,,5,V1,,,`);
    const [ring, vase] = shop!.products;
    expect(ring!.product).toMatchObject({ price: 10000, counted: false, options: [{ name: 'Size', values: ['S', 'M'] }], variants: { S: { sale: 8000 }, M: { sale: 8000 } } });
    expect(ring!.cover!.src).toBe('https://cdn.example.com/ring.jpg');
    expect(ring!.blocks[0]!.type).toBe('gallery');
    expect(vase).toMatchObject({ publish: true, stock: { '': 5 }, product: { price: 3000, sale: null, sku: 'V1' } });
  });

  test("Squarespace: a product's words on its first row, a sale only when it is on, stock without end, its address kept alive", () => {
    const { shop, redirects } = plan(`Product ID [Non Editable],Variant ID [Non Editable],Product Type [Non Editable],Product Page,Product URL,Title,Description,SKU,Option Name 1,Option Value 1,Price,Sale Price,On Sale,Stock,Categories,Tags,Weight,Visible,Hosted Image URLs
1,a,PHYSICAL,store,wool-hat,Wool hat,<p>Warm.</p>,H-S,Size,S,40.00,30.00,Yes,4,"/clothing/winter-hats, /gifts",wool,0.3,Yes,https://images.example.com/a.jpg https://images.example.com/b.jpg
1,b,PHYSICAL,,,,,H-M,Size,M,45.00,30.00,No,Unlimited,,,0.3,,
2,c,SERVICE,store,repair,Repair,,R,,,15.00,0.00,No,Unlimited,,,0.0,No,
3,d,GIFT_CARD,store,gift,Gift card,,G,,,25.00,,No,Unlimited,,,,Yes,`);
    const [hat, repair] = shop!.products;
    expect(shop!.products).toHaveLength(2);
    expect(hat).toMatchObject({ slug: 'wool-hat', categories: ['Winter hats', 'Gifts'], tags: ['wool'], stock: { S: 4, M: 999 }, product: { price: 4000, variants: { S: { sale: 3000 }, M: { price: 4500, sale: null } } } });
    expect(hat!.blocks[0]!.type).toBe('gallery');
    expect(repair).toMatchObject({ publish: false, product: { delivered: false, sale: null, counted: false } });
    expect(redirects).toContainEqual({ from: '/store/p/wool-hat/', to: '/products/wool-hat/' });
  });
});

describe('a list made in a spreadsheet', () => {
  test('only a name and a price; two of one name are two products; what cannot be read is named by its line', () => {
    const read = plan('Name;Price;Stock;Weight;Colour of box\nMug;49,90;3;0,35;red\nBowl;1.299;x;heavy;\nMug;10;;;\n');
    expect(read.shop!.products.map((p) => [p.slug, p.product.price, p.publish, p.stock])).toEqual([['mug', 4990, true, { '': 3 }], ['bowl', null, false, null], ['mug-2', 1000, true, null]]);
    expect(read.shop!.products[0]!.product.weight).toBe(350);
    const notes = read.notes.join('\n');
    for (const said of ['line 3 ("1.299")', 'line 3 ("x")', 'line 3 ("heavy")', '"Colour of box"']) expect(notes).toContain(said);
  });

  test('a list with no columns known, and WooCommerce\'s own, are refused with what to do', () => {
    expect(() => plan('a,b\n1,2')).toThrow('first line must name its columns');
    expect(() => plan('ID,Type,SKU,Name,Regular price,Parent\n1,simple,A,Mug,10,')).toThrow('WordPress export file');
  });

  test('more options than a product takes: the first ones, as a draft', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `ring,Ring,Size,${i + 1},10`).join('\n');
    const [ring] = plan(`address,name,option 1,value 1,price\n${lines}\n`).shop!.products;
    expect(ring!.product.options[0]!.values).toHaveLength(20);
    expect(ring!.publish).toBe(false);
    const many = ['address,name,option 1,value 1,option 2,value 2,price'];
    for (let a = 0; a < 15; a++) for (let b = 0; b < 15; b++) many.push(`tile,Tile,A,a${a},B,b${b},5`);
    const [tile] = plan(many.join('\n')).shop!.products;
    expect(tile!.product.options.reduce((n, o) => n * o.values.length, 1)).toBeLessThanOrEqual(100);
  });

  test("a sum is never put on the wrong combination: a product's own prices stay for those not named", () => {
    const product = normalizeProduct({ price: 1000, sale: 800, options: [{ name: 'Size', values: ['S', 'M'] }], variants: { M: { price: 1200, sale: null, sku: 'M1' } } });
    const next = normalizeProduct(withPrices(product, { slug: 'x', title: 'X', lines: [{ variant: 'S', price: 1100, sale: null }] }, (v) => v));
    expect(next).toMatchObject({ price: 1000, sale: 800, variants: { S: { price: 1100, sale: null }, M: { price: 1200, sku: 'M1' } } });
    // A combination put back at the product's own price has none of its own.
    expect(normalizeProduct(withPrices(next, { slug: 'x', title: 'X', lines: [{ variant: 'S', price: 1000, sale: 800 }] }, (v) => v)).variants).toEqual({ M: product.variants.M! });
    // Only the sale of a combination ended.
    expect(normalizeProduct(withPrices(product, { slug: 'x', title: 'X', lines: [{ variant: 'S', sale: null }] }, (v) => v)).variants.S).toMatchObject({ price: 1000, sale: null });
  });
});

describe('brought into a shop', () => {
  test('barcodes and brands come and go with the products (ADR 0165 d3), and new prices leave them', async () => {
    const store = await fresh();
    await bring(store, 'Title,Vendor,Variant Barcode,Option1 Name,Option1 Value,Variant Price\nMug,Acme,4006381333931,,,10\nBowl,,123,,,8\nTee,Acme,96385074,Size,S,20\nTee,,4006381333931,Size,M,20\n');
    const id = (await store.site()).types.find((t) => t.sells)!.id;
    const product = async (slug: string) => (await store.publishedEntry(id, slug))!.product!;
    expect(await product('mug')).toMatchObject({ gtin: '4006381333931', brand: 'Acme' });
    // What is not a barcode is not kept.
    expect('gtin' in (await product('bowl'))).toBe(false);
    const tee = await product('tee');
    expect([tee.gtin, tee.variants.S?.gtin, tee.variants.M?.gtin]).toEqual([undefined, '96385074', '4006381333931']);
    const [head, ...rows] = parseCsv(await take(store));
    const at = head!.cells.indexOf('barcode');
    expect(rows.map((r) => r.cells[at]).sort()).toEqual(['', '4006381333931', '4006381333931', '96385074']);
    const same = normalizeProduct(withPrices(tee, { slug: 'tee', title: 'Tee', lines: [{ variant: 'S', price: 2000, sale: null }] }, (v) => v));
    expect(same.variants.S?.gtin).toBe('96385074');
    await store.close();
  });

  test('the shop is turned on; products published with their stock and pictures; twice brings nothing twice', async () => {
    const store = await fresh();
    const report = await bring(store, SHOPIFY);
    expect(report).toMatchObject({ products: 3, changed: 0, images: 3 });
    expect(normalizeShopSettings(await store.shopSettings()).on).toBe(true);
    const type = (await store.site()).types.find((t) => t.sells)!;
    expect((await store.publishedEntry(type.id, 'clay-mug'))!.cover!.src).toStartWith('/media/');
    expect(await store.publishedEntry(type.id, 'old-vase')).toBeNull();
    expect((await stockIn(store))[`${type.id}/linen-shirt#M / Blue`]).toBe(5);
    expect(report.notes.join('\n')).toContain('One product was kept as a draft');
    const again = await bring(store, SHOPIFY);
    expect(again).toMatchObject({ products: 0, changed: 0 });
    expect(again.notes.join('\n')).toContain('3 products of the file are already in the shop, and left as they were');
    await store.close();
  });

  test('the list taken out and brought back changes nothing; changed, it changes only what is ticked', async () => {
    const store = await fresh();
    await bring(store, SHOPIFY);
    const id = (await store.site()).types.find((t) => t.sells)!.id;
    const list = await take(store);
    expect(parseCsv(list)).toHaveLength(1 + 1 + 4 + 1);
    const both = { prices: true, stock: true };
    expect(await bring(store, list, both)).toMatchObject({ products: 0, changed: expect.any(Number) });
    expect(await take(store)).toBe(list);

    const edited = list.replace('49.90,39.90', '59.90,').replace('MUG-1,12', 'MUG-1,7').replace(/150,130,,,SH-M-W,0/, '140,,,,SH-M-W,9');
    expect(edited).not.toBe(list);
    await bring(store, edited, { prices: true, stock: false });
    const mug = (await store.publishedEntry(id, 'clay-mug'))!;
    expect(mug.product).toMatchObject({ price: 5990, sale: null });
    expect(mug.title).toBe('Clay mug');
    expect((await stockIn(store))[`${id}/clay-mug`]).toBe(12);
    expect((await store.publishedEntry(id, 'linen-shirt'))!.product!.variants['M / White']).toMatchObject({ price: 14000, sale: null });
    await bring(store, edited, { prices: false, stock: true });
    expect(await stockIn(store)).toMatchObject({ [`${id}/clay-mug`]: 7, [`${id}/linen-shirt#M / White`]: 9, [`${id}/linen-shirt#M / Blue`]: 5 });
    await store.close();
  });

  test("a supplier's list with codes only; a draft with other changes is not published; VAT added when asked", async () => {
    const store = await fresh();
    await bring(store, SHOPIFY);
    const id = (await store.site()).types.find((t) => t.sells)!.id;
    const draft = (await store.entryDraft(id, 'linen-shirt'))!;
    await store.saveEntry(id, { ...draft, title: 'Linen shirt, new words' });
    const report = await bring(store, 'code,price,stock\nMUG-1,100,\nSH-S-W,200,8\nNOPE,5,1\n', { prices: true, stock: true }, { prices: 'without' });
    expect(report.changed).toBe(2);
    expect((await store.publishedEntry(id, 'clay-mug'))!.product).toMatchObject({ price: 12100 });
    // An empty cell of stock changes nothing.
    expect(await stockIn(store)).toMatchObject({ [`${id}/clay-mug`]: 12, [`${id}/linen-shirt#S / White`]: 8 });
    expect((await store.publishedEntry(id, 'linen-shirt'))).toMatchObject({ title: 'Linen shirt', product: { variants: { 'S / White': { price: null } } } });
    expect((await store.entryDraft(id, 'linen-shirt'))!.product!.variants['S / White']!.price).toBe(24200);
    const notes = report.notes.join('\n');
    expect(notes).toContain('had changes not published yet');
    expect(notes).toContain('NOPE');
    await store.close();
  });

  test('a product not counted here is counted only when the file says every combination; one that breaks a rule stays a draft', async () => {
    const store = await fresh();
    await bring(store, 'name,address,code,price,option 1,value 1\nTee,tee,T-S,10,Size,S\n,tee,T-M,10,,M\nCup,cup,C,5,,\n');
    const site = await store.site();
    const type = site.types.find((t) => t.sells)!;
    const partly = await bring(store, 'code,stock\nT-S,4\nC,2\n', { prices: false, stock: true });
    expect(partly.notes.join('\n')).toContain('is not counted here');
    expect((await store.publishedEntry(type.id, 'tee'))!.product!.counted).toBe(false);
    expect((await store.publishedEntry(type.id, 'cup'))!.product!.counted).toBe(true);
    expect(await stockIn(store)).toEqual({ [`${type.id}/cup`]: 2 });
    await store.setSite({ ...site, types: site.types.map((t) => (t.id === type.id ? { ...t, fields: [{ key: 'maker', label: 'Maker', kind: 'text', required: true }] } : t)) });
    const ruled = await bring(store, 'name,price\nJug,20\n');
    expect(ruled.products).toBe(1);
    expect(ruled.notes.join('\n')).toContain('break a rule');
    expect(await store.publishedEntry(type.id, 'jug')).toBeNull();
    await store.close();
  });

  test('prices in another currency than a shop that sells already are refused, and nothing changes', async () => {
    const store = await fresh();
    await bring(store, 'name,code,price\nCup,C,5\n');
    const report = await bring(store, 'code,price\nC,9\n', { prices: true, stock: false }, { currency: 'EUR' });
    expect(report.changed).toBe(0);
    expect(report.notes.join('\n')).toContain("main currency is RON");
    await store.close();
  });
});

test('from the admin: the plan first, then the run, and the list to download', async () => {
  const store = await fresh();
  const editor = await startEditor(store, { listen: false, fetchImage: async () => PIXEL });
  const call = (method: string, path: string, body?: string): Promise<Response> => editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token }, body }));
  try {
    const planned = (await (await call('POST', '/api/import/plan', SHOPIFY)).json()) as ImportPreview;
    expect(planned.csv).toMatchObject({ products: 3, here: 0, currency: 'RON', on: false });
    expect((await store.site()).types.some((t) => t.sells)).toBe(false);
    expect((await call('POST', '/api/import/run?images=0&update=&currency=RON&prices=with&weight=kg', SHOPIFY)).status).toBe(202);
    let progress = (await (await call('GET', '/api/import')).json()) as ImportProgress;
    for (let i = 0; progress.status === 'running' && i < 200; i++) {
      await Bun.sleep(20);
      progress = (await (await call('GET', '/api/import')).json()) as ImportProgress;
    }
    expect(progress).toMatchObject({ status: 'done', report: { products: 3, changed: 0 } });
    const id = (await store.site()).types.find((t) => t.sells)!.id;
    const list = await call('GET', `/api/shop/products.csv?kind=${id}`);
    expect(list.headers.get('content-type')).toContain('text/csv');
    expect(await list.text()).toContain('linen-shirt');
    expect((await call('GET', '/api/shop/products.csv?kind=posts')).status).toBe(404);
  } finally {
    await store.close();
  }
});

test('from the command line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uhlaka-csv-'));
  try {
    const file = join(dir, 'products.csv');
    await Bun.write(file, 'name,code,price\nCup,C,5\n');
    await main(['import', join(dir, 'site.db'), file, '--no-images']);
    await Bun.write(file, 'code,price\nC,9\n');
    await main(['import', join(dir, 'site.db'), file, '--update=prices']);
    const store = await Store.open(join(dir, 'site.db'));
    const type = (await store.site()).types.find((t) => t.sells)!;
    expect((await store.publishedEntry(type.id, 'cup'))!.product!.price).toBe(900);
    await store.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
