/**
 * The products' files of Wix and Squarespace (ADR 0158 d1), rewritten with
 * the columns `planProducts` reads. Each has a shape of its own: Wix gives a
 * product and its variants as rows of different kinds, with a variant's price
 * as what it adds to the product's; Squarespace gives a product's words only
 * on its first row.
 */
import { combinations, type CsvRow, slugify, VARIANT_JOIN } from '../core/index.ts';

export interface ShopFile {
  head: string[];
  rows: CsvRow[];
  /** The address each product had on the old site, by its address here. */
  old: Map<string, string>;
  /** The columns with something in them that are not read. */
  unread: string[];
}

const HEAD = ['address', 'name', 'text', 'price', 'sale price', 'code', 'stock', 'weight', 'delivered', 'categories', 'tags', 'pictures', 'published', 'gift card', 'option 1', 'value 1', 'option 2', 'value 2', 'option 3', 'value 3'];
type Column = 'address' | 'name' | 'text' | 'price' | 'sale price' | 'code' | 'stock' | 'weight' | 'delivered' | 'categories' | 'tags' | 'pictures' | 'published' | 'gift card';
type Sold = Partial<Record<Column, string>> & { options?: { name: string; value: string }[] };

const rowOf = (line: number, sold: Sold): CsvRow => ({
  line,
  cells: HEAD.map((column) => {
    const option = /^(option|value) (\d)$/.exec(column);
    if (!option) return sold[column as Column] ?? '';
    const chosen = sold.options?.[Number(option[2]) - 1];
    return (option[1] === 'option' ? chosen?.name : chosen?.value) ?? '';
  }),
});

/** Each cell by its column's name, and the columns nothing asked for. */
function reader(cells: readonly string[], names: readonly string[], rows: readonly CsvRow[]) {
  const asked = new Set<string>();
  return {
    get: (row: CsvRow | undefined, name: string): string => {
      asked.add(name);
      const i = names.indexOf(name);
      return i < 0 ? '' : (row?.cells[i] ?? '').trim();
    },
    unread: (known: readonly string[]): string[] => names.flatMap((name, i) => (name && !asked.has(name) && !known.includes(name) && rows.some((r) => r.cells[i]) ? [cells[i] as string] : [])),
  };
}

const free = (taken: Set<string>, wanted: string): string => {
  let slug = wanted;
  for (let n = 2; taken.has(slug); n++) slug = `${wanted}-${n}`;
  taken.add(slug);
  return slug;
};

/** Wix's exports name a picture of its own by the file's name alone. */
const wixPicture = (value: string): string => (/^https?:\/\//.test(value) ? value : /^[\w.~-]+\.\w{3,4}$/.test(value) ? `https://static.wixstatic.com/media/${value}` : '');
/** A colour is written with its words after it: `#ffffff:white`. */
const wixChoice = (value: string): string => value.trim().replace(/^(#[0-9a-f]{3,8}|rgba?\([^)]*\)):/i, '').trim();
const cents = (value: string): number | null => (/^-?\d+([.,]\d+)?$/.test(value) ? Math.round(Number(value.replace(',', '.')) * 100) : null);

/** Wix Stores, in its shape of today (`handle`, PRODUCT, VARIANT and MEDIA rows) and the one before (`handleId`, Product and Variant). */
function fromWix(cells: readonly string[], names: readonly string[], rows: readonly CsvRow[]): ShopFile {
  const { get, unread } = reader(cells, names, rows);
  const before = names.includes('handleid');
  const numbered = (row: CsvRow | undefined, name: string, n: number): string => get(row, `${name} ${n}`) || get(row, `${name}${n}`);
  const groups = new Map<string, { product?: CsvRow; variants: CsvRow[]; media: CsvRow[] }>();
  for (const row of rows) {
    const handle = get(row, before ? 'handleid' : 'handle');
    if (!handle) continue;
    const group = groups.get(handle) ?? { variants: [], media: [] };
    groups.set(handle, group);
    const kind = get(row, 'fieldtype').toLowerCase();
    if (kind === 'product') group.product = row;
    else if (kind === 'variant') group.variants.push(row);
    else if (kind === 'media') group.media.push(row);
  }

  const out: CsvRow[] = [];
  const old = new Map<string, string>();
  const taken = new Set<string>();
  for (const { product, variants, media } of groups.values()) {
    const name = get(product, 'name');
    if (!product || !name) continue;
    // The file does not say a product's address; Wix makes it from the name.
    const address = free(taken, slugify(name) || `product-${product.line}`);
    old.set(address, `/product-page/${address}`);

    const options = [1, 2, 3, 4, 5, 6].flatMap((n) => {
      const option = numbered(product, 'productoptionname', n);
      const column = before ? 'productoptiondescription' : 'productoptionchoices';
      const choices = numbered(product, column, n).split(';').map(wixChoice).filter(Boolean);
      return option && choices.length ? [{ name: option, choices, of: (row: CsvRow) => wixChoice(numbered(row, column, n)) }] : [];
    });

    /** What a row costs: the shape before gives what a variant adds, and one discount for the whole product. */
    const sums = (row: CsvRow): { price: string; 'sale price': string } => {
      const base = get(product, 'price');
      if (!before) {
        const price = get(row, 'price') || base;
        const full = get(row, 'strikethroughprice') || (get(row, 'price') ? '' : get(product, 'strikethroughprice'));
        return full ? { price: full, 'sale price': price } : { price, 'sale price': '' };
      }
      const start = cents(base);
      if (start === null) return { price: base, 'sale price': '' };
      const price = start + (row === product ? 0 : (cents(get(row, 'surcharge')) ?? 0));
      const off = Number(get(product, 'discountvalue').replace(',', '.')) || 0;
      const sale = get(product, 'discountmode').toUpperCase() === 'PERCENT' ? Math.round(price * (1 - off / 100)) : price - Math.round(off * 100);
      return { price: (price / 100).toFixed(2), 'sale price': off > 0 && sale >= 0 && sale < price ? (sale / 100).toFixed(2) : '' };
    };
    const stock = (row: CsvRow): string => {
      const typed = get(row, 'inventory') || (row === product ? '' : get(product, 'inventory'));
      if (/^in_?stock$/i.test(typed)) return '';
      // Left empty, the shape before means in stock and today's out of stock.
      return /^out_?of_?stock$/i.test(typed) || (!typed && !before) ? '0' : typed;
    };
    const about: Sold = {
      address,
      name,
      text: get(product, before ? 'description' : 'plaindescription'),
      categories: get(product, before ? 'collection' : 'categoryslugs').split(';').join(','),
      pictures: (before ? get(product, 'productimageurl').split(';') : [get(product, 'media'), ...media.map((row) => get(row, 'media'))]).map((p) => wixPicture(p.trim())).filter(Boolean).join(' '),
      published: /^false$/i.test(get(product, 'visible')) ? 'no' : 'yes',
    };
    const sold = (row: CsvRow, values: readonly string[]): Sold => ({
      ...sums(row),
      code: get(row, 'sku'),
      stock: stock(row),
      weight: get(row, 'weight') || get(product, 'weight'),
      options: options.map((option, i) => ({ name: option.name, value: values[i] ?? '' })),
    });
    // Options with no rows of their own cost the same whatever is chosen, and are not counted apart.
    const each = !options.length
      ? [{ row: product, values: [] as string[] }]
      : variants.length
        ? variants.map((row) => ({ row, values: options.map((option) => option.of(row)) }))
        : combinations(options.slice(0, 3).map(({ name: called, choices }) => ({ name: called, values: choices.slice(0, 20) }))).slice(0, 200).map((key) => ({ row: product, values: key.split(VARIANT_JOIN) }));
    each.forEach(({ row, values }, i) => {
      out.push(rowOf(row.line, { ...(i === 0 ? about : { address }), ...sold(row, values), ...(row === product && options.length ? { code: '', stock: '' } : {}) }));
    });
  }
  return { head: HEAD, rows: out, old, unread: unread(['fieldtype', ...names.filter((n) => /^productoption(name|type|description|choices) ?\d$/.test(n)), 'primarycategoryslug', 'cost', 'mediaalttext']) };
}

/** Squarespace's: a product's words on its first row, each further row one more combination. */
function fromSquarespace(cells: readonly string[], names: readonly string[], rows: readonly CsvRow[]): ShopFile {
  const { get, unread } = reader(cells, names, rows);
  const out: CsvRow[] = [];
  const old = new Map<string, string>();
  const taken = new Set<string>();
  let address = '';
  for (const row of rows) {
    const name = get(row, 'title');
    if (name) {
      const slug = slugify(get(row, 'product url'));
      address = free(taken, slug || slugify(name) || `product-${row.line}`);
      const page = get(row, 'product page').replace(/^\/+|\/+$/g, '');
      if (slug && page) old.set(address, `/${page}/p/${slug}`);
    }
    if (!address) continue;
    const kind = get(row, 'product type non editable') || get(row, 'product type');
    const stock = get(row, 'stock');
    out.push(
      rowOf(row.line, {
        address,
        name,
        text: get(row, 'description'),
        price: get(row, 'price'),
        'sale price': /^yes$/i.test(get(row, 'on sale')) ? get(row, 'sale price') : '',
        code: get(row, 'sku'),
        stock: /^unlimited$/i.test(stock) ? '' : stock,
        weight: Number(get(row, 'weight')) ? get(row, 'weight') : '',
        delivered: /service|digital|gift/i.test(kind) ? 'no' : 'yes',
        // Its categories are addresses (`/clothing/blouses`): the last part, as words.
        categories: get(row, 'categories')
          .split(',')
          .map((c) => (c.trim().split('/').filter(Boolean).at(-1) ?? '').replace(/-+/g, ' ').replace(/^\p{L}/u, (l) => l.toUpperCase()))
          .filter(Boolean)
          .join(','),
        tags: get(row, 'tags'),
        pictures: get(row, 'hosted image urls').split(/\s+/).join(' '),
        published: /^no$/i.test(get(row, 'visible')) ? 'no' : 'yes',
        'gift card': /gift/i.test(kind) ? 'yes' : '',
        options: [1, 2, 3].map((n) => ({ name: get(row, `option name ${n}`), value: get(row, `option value ${n}`) })),
      }),
    );
  }
  return { head: HEAD, rows: out, old, unread: unread(names.filter((n) => /^(product|variant) id\b/.test(n))) };
}

/** A file of Wix or Squarespace with the columns read here; null for any other. */
export function shopFile(cells: readonly string[], names: readonly string[], rows: readonly CsvRow[]): ShopFile | null {
  if (names.includes('fieldtype') && (names.includes('handleid') || names.includes('handle'))) return fromWix(cells, names, rows);
  if (names.includes('product url') && names.includes('title') && (names.includes('hosted image urls') || names.includes('product page'))) return fromSquarespace(cells, names, rows);
  return null;
}
