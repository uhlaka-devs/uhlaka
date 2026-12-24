/**
 * Products read from a CSV file (ADR 0158): Shopify's export, those of Wix and
 * Squarespace (through `shop-csv.ts`), or a list with
 * the columns Uhlaka writes. Like the other plans, it touches no database
 * and no network: it is given the products the shop has, and says which of
 * the file's are new and what it would change of the others.
 */
import { gtinOf,
  type Block,
  blocksMailText,
  combinations,
  type ContentType,
  type CsvRow,
  columnName,
  csvFile,
  entryPath,
  entrySlugProblem,
  MAX_COMBINATIONS,
  MAX_PRODUCT_OPTIONS,
  MAX_VALUES,
  MAX_WEIGHT,
  newId,
  optionWord,
  parseCsv,
  type Post,
  priceOf,
  type Product,
  type ProductVariant,
  shopDay,
  shopMinute,
  slugify,
  typedMoney,
  typedWeight,
  VARIANT_JOIN,
} from '../core/index.ts';
import { htmlToBlocks } from './content.ts';
import { decodeHtml, parseHtml, plainText } from './html.ts';
import { shopFile } from './shop-csv.ts';
import { type PlannedProduct, type PlannedProductData, withVat, type WooAnswers, wooWeight } from './woo.ts';
import type { ImportPlan } from './wxr.ts';

/** What a file says of one product already here, or of one combination of it ('' for the product itself). */
export interface ProductLine {
  variant: string;
  /** Absent: the file says none. */
  price?: number;
  /** Null: the file has the column, and it is empty: no sale. */
  sale?: number | null;
  /** Below nought only for what is owed on backorder (ADR 0151 d2). */
  stock?: number;
}
export interface ProductChange {
  slug: string;
  title: string;
  lines: ProductLine[];
  /** The sale's days, when the file has those columns; '' for none. */
  saleFrom?: string;
  saleUntil?: string;
}

/** A product the shop has, to compare with. */
export interface ProductHere {
  slug: string;
  title: string;
  product: Product;
}

type Field =
  | 'handle' | 'title' | 'text' | 'excerpt' | 'category' | 'tags' | 'price' | 'compare' | 'sale' | 'saleFrom' | 'saleUntil' | 'sku' | 'gtin' | 'brand' | 'stock' | 'tracker' | 'policy'
  | 'weight' | 'weightKg' | 'weightG' | 'vat' | 'taxable' | 'ships' | 'picture' | 'alt' | 'status' | 'published' | 'gift' | 'seoTitle' | 'seoText'
  | `name${1 | 2 | 3}` | `value${1 | 2 | 3}`;

/** Each column by the names it is known under, as `columnName` writes them: Uhlaka's first, then Shopify's of today and before. */
const COLUMNS: Record<Field, readonly string[]> = {
  handle: ['address', 'url handle', 'handle', 'slug'],
  title: ['name', 'title', 'product name', 'product'],
  text: ['text', 'description', 'body html', 'body'],
  excerpt: ['short description', 'excerpt', 'summary'],
  category: ['categories', 'category', 'type', 'collection'],
  tags: ['tags'],
  price: ['price', 'variant price', 'regular price'],
  compare: ['compare at price', 'variant compare at price'],
  sale: ['sale price'],
  saleFrom: ['sale from'],
  saleUntil: ['sale until'],
  sku: ['code', 'sku', 'variant sku', 'product code'],
  gtin: ['barcode', 'variant barcode', 'gtin', 'ean', 'upc', 'isbn'],
  brand: ['brand', 'vendor'],
  stock: ['stock', 'quantity', 'inventory quantity', 'variant inventory qty'],
  tracker: ['inventory tracker', 'variant inventory tracker'],
  policy: ['backorders', 'continue selling when out of stock', 'variant inventory policy'],
  weight: ['weight'],
  weightKg: ['weight kg'],
  weightG: ['weight g', 'weight value grams', 'variant grams'],
  vat: ['vat', 'vat rate'],
  taxable: ['charge tax', 'variant taxable'],
  ships: ['delivered', 'requires shipping', 'variant requires shipping'],
  picture: ['pictures', 'picture', 'images', 'image', 'product image url', 'image src'],
  alt: ['picture description', 'image alt text'],
  status: ['status'],
  published: ['published', 'published on online store'],
  gift: ['gift card'],
  seoTitle: ['seo title'],
  seoText: ['seo description'],
  name1: ['option 1', 'option1 name', 'option 1 name'],
  name2: ['option 2', 'option2 name', 'option 2 name'],
  name3: ['option 3', 'option3 name', 'option 3 name'],
  value1: ['value 1', 'option1 value', 'option 1 value'],
  value2: ['value 2', 'option2 value', 'option 2 value'],
  value3: ['value 3', 'option3 value', 'option 3 value'],
};

/** The columns of the file the shop gives (d4), in order. */
export const PRODUCT_COLUMNS = [
  'address', 'name', 'short description', 'text', 'price', 'sale price', 'sale from', 'sale until', 'code', 'stock', 'backorders', 'weight (kg)', 'VAT', 'delivered',
  'categories', 'tags', 'pictures', 'published', 'barcode', 'brand', 'option 1', 'value 1', 'option 2', 'value 2', 'option 3', 'value 3',
] as const;

/** Whether a file the owner chose is a list and not XML or JSON. */
export const looksLikeCsv = (text: string): boolean => {
  const start = text.slice(0, 2000).replace(/^\uFEFF/, '').trimStart();
  return start !== '' && !/^[<{[]/.test(start) && /[,;\t]/.test(start.split(/\r?\n/)[0] ?? '');
};

/**
 * A sum as a shop's file writes it (`1,299.00`, `1.299,00`, `49,9`, `19.99
 * RON`), in the smallest unit. Undefined when it cannot be read, or could be
 * read two ways (`1.299`).
 */
export function csvMoney(value: string): number | undefined {
  const typed = value.replace(/[\s\u00a0\u202f']/g, '').replace(/^\p{L}{0,3}\p{Sc}?|\p{Sc}?\p{L}{0,3}$/gu, '');
  if (!/^\d+([.,]\d+)*$/.test(typed)) return undefined;
  const marks = typed.replace(/\d/g, '');
  const parts = typed.split(/[.,]/);
  const last = parts.at(-1) as string;
  let whole: string;
  let cents = '';
  if (!marks) whole = typed;
  else if (new Set(marks).size === 1 && marks.length > 1) {
    // One mark more than once parts the thousands.
    if (!parts.slice(1).every((p) => p.length === 3)) return undefined;
    whole = parts.join('');
  } else {
    // The last mark is the decimal one; the others part the thousands.
    if (marks.length > 1 && (marks.slice(0, -1).includes(marks.at(-1) as string) || new Set(marks.slice(0, -1)).size > 1 || !parts.slice(1, -1).every((p) => p.length === 3))) return undefined;
    if (marks.length === 1 && last.length === 3 && Number(parts[0]) !== 0) return undefined;
    whole = parts.slice(0, -1).join('');
    cents = last;
  }
  const sum = Math.round(Number(`${whole}.${cents || '0'}`) * 100);
  return sum < 1e11 ? sum : undefined;
}

const no = (value: string): boolean => /^(false|no|0|deny|draft|archived)$/i.test(value);
const yes = (value: string): boolean => /^(true|yes|1|continue)$/i.test(value);
/** A sale's day, or its minute as the shop keeps it (`2026-12-24T18:00Z`, ADR 0154 d2). */
const saleDay = (value: string): string => shopDay(value) || shopMinute(value);
const listOf = (value: string): string[] => [...new Set(value.split(/[,;\n|]/).map((v) => v.trim()).filter(Boolean))];
const named = (titles: readonly string[]): string => `${titles.slice(0, 10).join(', ')}${titles.length > 10 ? ` and ${titles.length - 10} more` : ''}`;

/** The text of a product: Shopify's HTML, or plain words with a line for each paragraph. */
const asHtml = (value: string): string =>
  /<[a-z][^>]*>/i.test(value)
    ? value
    : value
        .split(/\r?\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`)
        .join('');

interface Line {
  line: number;
  get: (field: Field) => string;
}

/** Reads the file into a plan: new products, and what it says of those the shop has. Throws when it is not a list of products. */
export function planProducts(source: string, input: { type: ContentType; answers: WooAnswers; today: string; here: readonly ProductHere[] }): ImportPlan {
  const { type, answers, today, here } = input;
  const [first, ...own] = parseCsv(source);
  const cells = first?.cells ?? [];
  const other = shopFile(cells, cells.map(columnName), own);
  const head = other?.head ?? cells;
  const rows = other?.rows ?? own;
  const names = head.map(columnName);
  const at = new Map<Field, number[]>();
  const read = new Set<number>();
  for (const [field, known] of Object.entries(COLUMNS) as [Field, readonly string[]][]) {
    const found = known.flatMap((name) => names.flatMap((n, i) => (n === name ? [i] : [])));
    // Several columns may say its categories (Shopify's type and collection); of any other, the first known.
    const used = field === 'category' ? found : found.slice(0, 1);
    if (used.length) at.set(field, used);
    for (const i of used) read.add(i);
  }
  if (names.includes('regular price') && names.includes('parent') && names.includes('type')) {
    throw new Error('this is WooCommerce\'s own list of products. Use the WordPress export file instead, which holds more (in WordPress: Tools, Export, All content)');
  }
  if (!at.has('title') && !at.has('sku') && !at.has('handle')) {
    throw new Error('this is not a list of products: its first line must name its columns, with "name" for new products, or "code" for those already in the shop');
  }
  const has = (field: Field): boolean => at.has(field);
  const shopify = has('handle') && (names.includes('variant price') || names.includes('compare at price') || names.includes('inventory tracker'));
  const lines: Line[] = rows.map((row: CsvRow) => ({ line: row.line, get: (field) => (at.get(field) ?? []).map((i) => row.cells[i] ?? '').filter(Boolean).join(',') }));

  // A product is the rows with its address; without one, those with its name; a row with neither goes on the one above, or stands for its code.
  const groups: Line[][] = [];
  const byKey = new Map<string, Line[]>();
  for (const line of lines) {
    const handle = line.get('handle');
    const title = line.get('title');
    const key = handle ? `h:${slugify(handle)}` : title ? `t:${title.toLowerCase()}` : '';
    const last = groups.at(-1);
    if (!key) {
      const goesOn = last && (last[0] as Line).get('title') && (line.get('value1') || (!line.get('sku') && line.get('picture')));
      if (goesOn) last.push(line);
      else if (line.get('sku')) groups.push([line]);
      continue;
    }
    // Two products of one name, without addresses or options, are two products.
    const kept = byKey.get(key);
    if (kept && (handle || line.get('value1'))) kept.push(line);
    else {
      const group = [line];
      byKey.set(key, group);
      groups.push(group);
    }
  }

  const bySlug = new Map(here.map((p) => [p.slug, p]));
  const bySku = new Map<string, { of: ProductHere; variant: string }[]>();
  const keep = (sku: string, of: ProductHere, variant: string): void => {
    if (sku) bySku.set(sku.toLowerCase(), [...(bySku.get(sku.toLowerCase()) ?? []), { of, variant }]);
  };
  for (const p of here) {
    keep(p.product.sku, p, '');
    for (const [variant, own] of Object.entries(p.product.variants)) keep(own.sku, p, variant);
  }

  const badPrices: string[] = [];
  const badStock: string[] = [];
  const badWeights: string[] = [];
  const unknownCodes: string[] = [];
  const unknownVariants: string[] = [];
  const twice: string[] = [];
  const trimmed: string[] = [];
  const gifts: string[] = [];
  const guessed: string[] = [];
  const unsold: string[] = [];
  const lost = new Set<string>();
  const images = new Set<string>();
  const redirects: { from: string; to: string }[] = [];

  /** The price and the sale price of a row: Shopify's compare-at price is the price, and its price the sale. */
  const sums = (line: Line): { price?: number; sale?: number | null } => {
    const one = (field: Field): number | null | undefined => {
      const typed = line.get(field);
      if (!typed) return null;
      const sum = csvMoney(typed);
      if (sum === undefined) badPrices.push(`line ${line.line} ("${typed.slice(0, 20)}")`);
      return sum;
    };
    const price = one('price');
    if (price === undefined) return {};
    if (has('compare')) {
      const before = one('compare');
      if (before === undefined) return {};
      if (price === null) return {};
      return before !== null && before > price ? { price: before, sale: price } : { price, sale: null };
    }
    const sale = has('sale') ? one('sale') : undefined;
    return { ...(price !== null ? { price } : {}), ...(sale !== undefined ? { sale } : {}) };
  };
  const stockOf = (line: Line): number | undefined => {
    const typed = line.get('stock').replace(/\s/g, '');
    if (!typed || (has('tracker') && !line.get('tracker'))) return undefined;
    const n = Number(typed.replace(/[.,]0+$/, ''));
    if (!Number.isSafeInteger(n) || Math.abs(n) > 1e9) {
      badStock.push(`line ${line.line} ("${typed.slice(0, 20)}")`);
      return undefined;
    }
    return n;
  };
  const weigh = (line: Line): number | null => {
    const from = (['weightKg', 'weightG', 'weight'] as const).find((f) => line.get(f));
    if (!from) return null;
    const unit = from === 'weightKg' ? 'kg' : from === 'weightG' ? 'g' : answers.weight;
    const typed = line.get(from).replace(/\s*(kg|g|lb|oz)$/i, '');
    const grams = wooWeight(typed, unit);
    if (grams === null && Number(typed.replace(',', '.')) !== 0) badWeights.push(`line ${line.line} ("${typed.slice(0, 20)}")`);
    return grams !== null && grams <= MAX_WEIGHT ? grams : null;
  };
  const FIELDS = [1, 2, 3] as const;
  const valuesOf = (line: Line): string[] => FIELDS.map((n) => optionWord(line.get(`value${n}`)));

  const products: PlannedProduct[] = [];
  const changes: ProductChange[] = [];
  const slugs = new Set(here.map((p) => p.slug));

  const change = (of: ProductHere, found: { line: Line; variant: string }[]): void => {
    const first = found[0]?.line;
    const out: ProductLine[] = [];
    for (const { line, variant } of found) {
      const stock = stockOf(line);
      const one = { variant, ...sums(line), ...(stock !== undefined ? { stock } : {}) };
      if (Object.keys(one).length > 1) out.push(one);
    }
    if (!first || !out.length) return;
    const known = changes.find((c) => c.slug === of.slug);
    if (known) known.lines.push(...out);
    else changes.push({ slug: of.slug, title: of.title, lines: out, ...(has('saleFrom') ? { saleFrom: saleDay(first.get('saleFrom')) } : {}), ...(has('saleUntil') ? { saleUntil: saleDay(first.get('saleUntil')) } : {}) });
  };

  for (const group of groups) {
    const first = group[0] as Line;
    const title = decodeHtml(group.map((l) => l.get('title')).find(Boolean) ?? '').slice(0, 200);
    const handle = slugify(first.get('handle'));
    // A row that says neither an option, a price nor a code only brings one more picture.
    const sold = group.filter((l, i) => i === 0 || l.get('value1') || l.get('price') || l.get('sku'));

    const at = handle ? bySlug.get(handle) : undefined;
    if (at) {
      const keys = new Set(combinations(at.product.options));
      const found: { line: Line; variant: string }[] = [];
      for (const line of sold) {
        const values = valuesOf(line).slice(0, at.product.options.length);
        const variant = keys.size && values.some(Boolean) ? values.join(VARIANT_JOIN) : '';
        const sku = line.get('sku').toLowerCase();
        const byCode = keys.size && sku ? bySku.get(sku)?.find((s) => s.of === at && s.variant)?.variant : undefined;
        if (variant && !keys.has(variant) && byCode === undefined) unknownVariants.push(`"${at.title}" (${variant})`);
        else found.push({ line, variant: keys.has(variant) ? variant : (byCode ?? '') });
      }
      change(at, found);
      continue;
    }
    // Known by its codes: each row the product or the combination that has it.
    const byCode = sold.map((line) => ({ line, found: bySku.get(line.get('sku').toLowerCase()) ?? [] }));
    if (byCode.some((c) => c.found.length)) {
      for (const { line, found } of byCode) {
        if (found.length === 1 && found[0]) change(found[0].of, [{ line, variant: found[0].variant }]);
        else if (found.length > 1) twice.push(line.get('sku'));
        else if (line.get('sku')) unknownCodes.push(line.get('sku'));
      }
      continue;
    }
    if (!title) {
      unknownCodes.push(first.get('sku') || first.get('handle'));
      continue;
    }
    if (yes(first.get('gift'))) {
      gifts.push(`"${title}"`);
      continue;
    }

    // A new product: its options, from the rows; Shopify says "Title: Default Title" for a product without any.
    const plainOne = sold.length === 1 && /^default title$/i.test(first.get('value1'));
    let options = plainOne
      ? []
      : FIELDS.flatMap((n) => {
          const values = [...new Set(sold.map((l) => optionWord(l.get(`value${n}`))).filter(Boolean))];
          return values.length ? [{ n, name: optionWord(group.map((l) => l.get(`name${n}`)).find(Boolean) ?? '') || `Option ${n}`, values }] : [];
        }).slice(0, MAX_PRODUCT_OPTIONS);
    let cut = options.some((o) => o.values.length > MAX_VALUES);
    options = options.map((o) => ({ ...o, values: o.values.slice(0, MAX_VALUES) }));
    while (options.reduce((n, o) => n * o.values.length, 1) > MAX_COMBINATIONS) {
      const most = Math.max(...options.map((o) => o.values.length));
      const longest = options.findIndex((o) => o.values.length === most);
      options = options.map((o, i) => (i === longest ? { ...o, values: o.values.slice(0, -1) } : o));
      cut = true;
    }
    if (cut) trimmed.push(`"${title}"`);

    const own = sums(first);
    const product: PlannedProductData = {
      price: own.price ?? null,
      sale: own.sale ?? null,
      sku: options.length ? '' : first.get('sku').slice(0, 60),
      weight: weigh(first),
      counted: false,
      options: options.map(({ name, values }) => ({ name, values })),
      variants: {},
      delivered: !no(first.get('ships')),
      ...(gtinOf(first.get('gtin')) && !options.length ? { gtin: gtinOf(first.get('gtin')) } : {}),
      ...(first.get('brand') ? { brand: decodeHtml(first.get('brand')).slice(0, 70) } : {}),
    };
    let stock: Record<string, number> | null = null;
    if (options.length) {
      const keys = combinations(product.options);
      const found = new Map<string, Line>();
      for (const line of sold) {
        const key = options.map((o) => optionWord(line.get(`value${o.n}`))).join(VARIANT_JOIN);
        if (keys.includes(key) && !found.has(key)) found.set(key, line);
      }
      const said = new Map([...found].map(([key, line]) => [key, { ...(line === first ? own : sums(line)), stock: stockOf(line), sku: line.get('sku').slice(0, 60), gtin: gtinOf(line.get('gtin')), weight: line === first ? product.weight : weigh(line) }]));
      const prices = [...said.values()].flatMap((s) => (s.price !== undefined ? [s.price] : []));
      product.price = prices.length ? Math.min(...prices) : null;
      product.sale = null;
      for (const [key, s] of said) {
        const variant = { price: s.price === undefined || s.price === product.price ? null : s.price, sale: s.sale ?? null, sku: s.sku, weight: s.weight === product.weight ? null : s.weight, ...(s.gtin ? { gtin: s.gtin } : {}) };
        if (variant.price !== null || variant.sale !== null || variant.sku || variant.weight !== null || variant.gtin) product.variants[key] = variant;
      }
      // A combination the file does not sell, or has no price for, cannot be bought; then every one is counted.
      const missing = keys.some((key) => said.get(key)?.price === undefined);
      if (missing || [...said.values()].some((s) => s.stock !== undefined)) {
        product.counted = true;
        stock = {};
        for (const key of keys) {
          const s = said.get(key);
          if (s?.price === undefined) {
            stock[key] = 0;
            unsold.push(`"${title}" (${key})`);
          }
          else if (s.stock !== undefined) stock[key] = Math.max(0, s.stock);
          else {
            stock[key] = 999;
            if (!guessed.includes(`"${title}"`)) guessed.push(`"${title}"`);
          }
        }
      }
    } else {
      const left = stockOf(first);
      if (left !== undefined) {
        product.counted = true;
        stock = { '': Math.max(0, left) };
      }
    }
    if (product.counted && sold.some((l) => yes(l.get('policy')))) product.backorders = true;
    const from = saleDay(first.get('saleFrom'));
    const until = saleDay(first.get('saleUntil'));
    if (from) product.saleFrom = from;
    if (until) product.saleUntil = until;

    const picture = (address: string): string => {
      try {
        const url = new URL(address.trim());
        if (!/^https?:$/.test(url.protocol)) return '';
        images.add(url.href);
        return url.href;
      } catch {
        return '';
      }
    };
    const pictures: { src: string; alt: string }[] = [];
    for (const line of group) {
      // An address may hold a comma, so several are parted by a space or a line beside it.
      for (const address of line.get('picture').split(/[\n|]|[,;]\s*(?=https?:)|\s+/)) {
        const src = picture(address);
        if (src && !pictures.some((p) => p.src === src)) pictures.push({ src, alt: line.get('alt').slice(0, 300) });
      }
    }
    const [cover = null, ...more] = pictures;
    const blocks: Block[] = more.length ? [{ id: newId(), type: 'gallery', content: { title: '', images: more.slice(0, 48).map((image) => ({ image, caption: '' })) } }] : [];
    blocks.push(
      ...htmlToBlocks(asHtml(first.get('text')), {
        link: (href) => href,
        image: picture,
        attachment: () => null,
        lost: (what, which) => void lost.add(which ? `${what} (${which})` : what),
      }),
    );

    let slug = handle || slugify(title) || `product-${first.line}`;
    const base = entrySlugProblem(type, slug) ? `product-${slug}` : slug;
    slug = base;
    for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
    slugs.add(slug);
    if (shopify && handle && entryPath(type, slug) !== `/products/${handle}/`) redirects.push({ from: `/products/${handle}/`, to: entryPath(type, slug) });
    const before = other?.old.get(handle);
    if (before && before !== entryPath(type, slug).replace(/\/$/, '')) redirects.push({ from: `${before}/`, to: entryPath(type, slug) });
    const taxed = first.get('vat').replace(/[%\s]/g, '').replace(',', '.');
    const draft = no(first.get('status')) || no(first.get('published'));
    products.push({
      slug,
      title,
      description: first.get('seoText').slice(0, 320),
      ...(first.get('seoTitle') ? { seoTitle: first.get('seoTitle').slice(0, 200) } : {}),
      date: today,
      excerpt: plainText(parseHtml(first.get('excerpt'))).slice(0, 400),
      cover,
      categories: listOf(first.get('category')),
      tags: listOf(first.get('tags')),
      blocks,
      publish: !draft && !cut && product.price !== null,
      product,
      tax: taxed && Number.isFinite(Number(taxed)) ? `${Number(taxed)}%` : no(first.get('taxable')) ? 'none' : 'standard',
      stock,
    });
  }

  const unread = names.flatMap((name, i) => (name && !read.has(i) && rows.some((r) => r.cells[i]) ? [`"${head[i]}"`] : [])).concat((other?.unread ?? []).map((name) => `"${name}"`));
  const notes: string[] = [];
  const says: [readonly string[], (list: string) => string][] = [
    [badPrices, (l) => `Prices that could not be read, or could be read two ways (write 1299 or 1299.00): ${l}. A new product without a price stays a draft; one already here keeps its own.`],
    [badStock, (l) => `Stock that is not a whole number was left out: ${l}.`],
    [badWeights, (l) => `Weights that could not be read were left out: ${l}.`],
    [unknownCodes, (l) => `Codes no product here has, on lines without a name, so nothing was made of them: ${l}.`],
    [twice, (l) => `Codes that more than one product here has, so their lines were left out: ${l}.`],
    [unknownVariants, (l) => `Combinations these products do not have here were left out: ${l}.`],
    [trimmed, (l) => `Products with more options than a product here takes (${MAX_PRODUCT_OPTIONS} options, ${MAX_VALUES} values each, ${MAX_COMBINATIONS} combinations) come with the first ones, as drafts: ${l}.`],
    [unsold, (l) => `Combinations the file does not sell, or gives no price for, show as out of stock: ${l}.`],
    [guessed, (l) => `Some combinations of these products are counted and others are not, so those not counted are given 999. Check them: ${l}.`],
    [gifts, (l) => `Gift cards are not brought; make them here as a product: ${l}.`],
    [[...lost], (l) => `In the products' texts, these could not come over: ${l}.`],
    [unread, (l) => `Columns that are not read: ${l}.`],
  ];
  for (const [list, say] of says) if (list.length) notes.push(say(named(list)));
  if (!products.length && !changes.length) notes.push('There is nothing in this file to bring.');

  return {
    site: { name: '', language: '', url: '' },
    pages: [], posts: [], types: [], entries: {}, menu: null, images: [...images], redirects, others: [], categories: [], authors: [], notes,
    shop: { type, answers, products, coupons: [], reviews: [], changes },
    csv: { products: products.length, here: changes.length, prices: changes.some((c) => c.lines.some((l) => l.price !== undefined || l.sale !== undefined)), stock: changes.some((c) => c.lines.some((l) => l.stock !== undefined)) },
  };
}

/** A product with the file's prices (d3); the same object when they change nothing. */
export function withPrices(product: Product, change: ProductChange, raise: (value: number) => number): Product {
  const next: Product = { ...product, variants: { ...product.variants } };
  for (const line of change.lines) {
    const own = line.variant ? next.variants[line.variant] : undefined;
    // What it is sold at without the file, whatever the day.
    const base = priceOf({ ...next, saleFrom: undefined, saleUntil: undefined }, line.variant);
    const price = line.price === undefined ? base.price : raise(line.price);
    const asked = line.sale === undefined ? base.sale : line.sale === null ? null : raise(line.sale);
    const sale = asked !== null && price !== null && asked < price ? asked : null;
    if (!line.variant) {
      next.price = price;
      next.sale = sale;
      continue;
    }
    // The product's own prices stand for a combination that costs the same.
    const same = price === next.price && sale === next.sale;
    const kept: ProductVariant = { ...(own ?? { sku: '', weight: null }), price: same ? null : price, sale: same ? null : sale };
    if (kept.price === null && kept.sale === null && !kept.sku && kept.weight === null && !kept.prices && !kept.gtin) delete next.variants[line.variant];
    else next.variants[line.variant] = kept;
  }
  if (change.saleFrom !== undefined) next.saleFrom = change.saleFrom || undefined;
  if (change.saleUntil !== undefined) next.saleUntil = change.saleUntil || undefined;
  return next;
}

/** Raises a price by VAT, when the file's were without it. */
export const raiser = (answers: WooAnswers, vat: boolean, rate: number) => (value: number): number => (vat && answers.prices === 'without' ? (withVat(value, rate) as number) : value);

/** The shop's products as a file (d4): a row for each, or for each of its combinations, that `planProducts` reads back. */
export function productsCsv(list: readonly { post: Post; published: boolean }[], stock: Readonly<Record<string, number>>, keyOf: (slug: string, variant: string) => string, origin: string): string {
  const whole = (src: string): string => (/^\/(?!\/)/.test(src) ? `${origin}${src}` : src);
  const rows: (string | number)[][] = [[...PRODUCT_COLUMNS]];
  for (const { post, published } of list) {
    const p = post.product;
    if (!p) continue;
    const plain = { ...p, saleFrom: undefined, saleUntil: undefined };
    const gallery = post.blocks.flatMap((b) => (b.type === 'gallery' ? (b.content as unknown as { images: { image: { src: string } }[] }).images.map((i) => i.image.src) : []));
    const pictures = [...new Set([post.cover?.src ?? '', ...gallery].filter(Boolean))].map(whole).join(' ');
    const keys = combinations(p.options);
    (keys.length ? keys : ['']).forEach((key, i) => {
      const { price, sale, sku } = priceOf(plain, key);
      const values = key ? key.split(VARIANT_JOIN) : [];
      const only = (value: string): string => (i === 0 ? value : '');
      const left = p.counted ? (stock[keyOf(post.slug, key)] ?? 0) : '';
      rows.push([
        post.slug, only(post.title), only(post.excerpt), only(blocksMailText(post.blocks.filter((b) => b.type !== 'gallery'), origin)),
        typedMoney(price), typedMoney(sale), only(p.saleFrom ?? ''), only(p.saleUntil ?? ''), key ? (p.variants[key]?.sku ?? '') : sku, left, only(p.backorders ? 'yes' : 'no'),
        typedWeight((key ? p.variants[key]?.weight : null) ?? p.weight), only(p.vat === null ? '' : String(p.vat)), only(p.delivered ? 'yes' : 'no'),
        only(post.categories.join(', ')), only(post.tags.join(', ')), only(pictures), only(published ? 'yes' : 'no'),
        (key ? p.variants[key]?.gtin : p.gtin) ?? '', only(p.brand ?? ''),
        ...[0, 1, 2].flatMap((n) => [only(p.options[n]?.name ?? ''), values[n] ?? '']),
      ]);
    });
  }
  return csvFile(rows);
}
