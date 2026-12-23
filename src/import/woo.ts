/**
 * A WooCommerce shop read from the same WordPress export file (ADR 0136):
 * its products with their variations, stock, categories, tags and pictures,
 * the reviews written on them, and its coupons. `wxr.ts` reads the file and
 * gives the items; this file says what the shop here would get. Like the
 * rest of the plan, it touches no database and no network.
 *
 * What the file does not carry (the currency, whether prices included VAT,
 * the unit of weight) the owner answers on the import screen (d3); prices
 * are raised by VAT when the plan is carried out, once the site's rates are
 * known.
 */
import { gtinOf,
  type Block,
  combinations,
  type ContentType,
  type Coupon,
  couponCode,
  entryPath,
  MAX_COMBINATIONS,
  MAX_PRODUCT_OPTIONS,
  MAX_VALUES,
  MAX_WEIGHT,
  newId,
  normalizeCoupon,
  REVIEW_MAX,
  VARIANT_JOIN,
} from '../core/index.ts';
import { decodeHtml, parseHtml, plainText } from './html.ts';
import { type PhpValue, phpGet, phpList, unserialize } from './php.ts';
import type { ProductChange } from './products-csv.ts';
import type { PlannedPost } from './wxr.ts';
import { child, childrenOf, textOf, type XmlElement } from './xml.ts';

/** What the owner answers about the old shop, since the file does not say (ADR 0136 d3). */
export interface WooAnswers {
  /** ISO 4217: the currency the old shop's prices were in. */
  currency: string;
  /** Whether the prices were entered with VAT included, as Uhlaka keeps them. */
  prices: 'with' | 'without';
  weight: 'kg' | 'g' | 'lb' | 'oz';
}
export const WOO_WEIGHTS = ['kg', 'g', 'lb', 'oz'] as const;

/** The shop's words about one product, as the old shop had them: prices before any VAT is added. */
export interface PlannedProductData {
  price: number | null;
  sale: number | null;
  sku: string;
  weight: number | null;
  counted: boolean;
  options: { name: string; values: string[] }[];
  variants: Record<string, { price: number | null; sale: number | null; sku: string; weight: number | null; gtin?: string }>;
  /** Its barcode and who makes it (ADR 0165 d3). */
  gtin?: string;
  brand?: string;
  delivered: boolean;
  /** A sale's days (ADR 0151 d1), as WooCommerce planned them. */
  saleFrom?: string;
  saleUntil?: string;
  /** Ordered past its stock (ADR 0151 d2), as WooCommerce allowed. */
  backorders?: true;
}

export interface PlannedProduct extends PlannedPost {
  product: PlannedProductData;
  /** WooCommerce's tax class: `standard`, `reduced-rate`, `zero-rate`, `none` (not taxable) or the owner's own; a CSV's rate as `11%` (ADR 0158). */
  tax: string;
  /** What is left, by combination ('' for the product itself); null when not counted. */
  stock: Record<string, number> | null;
}

export interface PlannedReview {
  /** The product's address name here. */
  product: string;
  /** The old shop's number for it, so importing twice brings it once. */
  key: string;
  name: string;
  stars: number;
  body: string;
  /** The shop's answer, from the owner's reply on the old shop. */
  answer: string;
  at: string;
}

export interface PlannedShop {
  /** The type that sells here, as it is or as it would be made. */
  type: ContentType;
  answers: WooAnswers;
  products: PlannedProduct[];
  coupons: Coupon[];
  reviews: PlannedReview[];
  /** What a CSV says of products the shop has (ADR 0158 d3): taken only as the owner ticks. */
  changes?: ProductChange[];
}

/** An item as `wxr.ts` reads it, with what the shop needs. */
export interface WooItem {
  id: string;
  type: string;
  status: string;
  title: string;
  name: string;
  parent: string;
  order: number;
  meta: Map<string, string>;
  categories: { domain: string; nicename: string; name: string }[];
  el: XmlElement;
}

/** Kinds of entry WooCommerce keeps for itself or that this file reads (ADR 0136): never offered as content types. */
export const WOO_TYPES = new Set([
  'product', 'product_variation', 'shop_coupon', 'shop_order', 'shop_order_refund', 'shop_order_placehold', 'shop_subscription', 'shop_webhook', 'scheduled-action',
]);

/** A WooCommerce page that does its work by a shortcode or block (cart, checkout, account, the shop's list): where it leads here. */
export function wooPage(content: string, name: string): 'cart' | 'checkout' | 'account' | 'shop' | null {
  if (/\[woocommerce_cart\b|wp:woocommerce\/cart\b/.test(content)) return 'cart';
  if (/\[woocommerce_checkout\b|wp:woocommerce\/checkout\b/.test(content)) return 'checkout';
  if (/\[woocommerce_my_account\b|wp:woocommerce\/customer-account\b|wp:woocommerce\/my-account\b/.test(content)) return 'account';
  const rest = content
    .replace(/<!--\s*\/?wp:woocommerce\/[\s\S]*?-->/g, '')
    .replace(/\[\/?(products|product_categories|woocommerce_[a-z_]+)[^\]]*\]/g, '')
    .replace(/<[^>]*>/g, '')
    .trim();
  if (!rest && (name === 'shop' || /wp:woocommerce\/|\[products\b/.test(content))) return 'shop';
  return null;
}

/** A sum as WooCommerce keeps it (`19.99`, `1250`, `12.5`), in the smallest unit; null for none. */
export function wooMoney(value: string | undefined): number | null {
  const typed = (value ?? '').trim().replace(',', '.');
  if (!typed) return null;
  const n = Number(typed);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) : null;
}

const GRAMS: Record<WooAnswers['weight'], number> = { kg: 1000, g: 1, lb: 453.59237, oz: 28.349523125 };
/** A weight in the old shop's unit, in grams; null for none. */
export function wooWeight(value: string | undefined, unit: WooAnswers['weight']): number | null {
  const n = Number((value ?? '').trim().replace(',', '.'));
  if (!(value ?? '').trim() || !Number.isFinite(n) || n <= 0) return null;
  const grams = Math.max(1, Math.round(n * GRAMS[unit]));
  return grams <= MAX_WEIGHT ? grams : null;
}

/** A price raised by a VAT rate, for an old shop whose prices were without it (ADR 0136 d3). */
export const withVat = (value: number | null, rate: number): number | null => (value === null ? null : Math.round((value * (100 + rate)) / 100));

const yes = (value: string | undefined): boolean => value === 'yes';
const title = (slug: string): string => slug.replace(/^pa_/, '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const named = (titles: string[]): string => `${titles.slice(0, 5).map((t) => `"${t}"`).join(', ')}${titles.length > 5 ? ` and ${titles.length - 5} more` : ''}`;
/** A unix time as WooCommerce keeps it, as a day; '' for none. */
const dayOf = (value: string | undefined): string => {
  const n = Number((value ?? '').trim());
  return (value ?? '').trim() && Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString().slice(0, 10) : '';
};

interface ShopInput {
  items: WooItem[];
  /** Each product brought, with its address name here. */
  slugs: Map<WooItem, string>;
  type: ContentType;
  answers: WooAnswers;
  today: string;
  /** The entry as an ordinary one: words, picture, excerpt, published or not. */
  asEntry: (item: WooItem, slug: string) => PlannedPost;
  /** A picture of the old site, by its attachment's number: the address to keep, which the import copies. */
  picture: (id: string) => { src: string; alt: string } | null;
  /** The names of the products' categories, by their term's number (ADR 0151 d3): what a coupon's categories name. */
  productCategories?: Map<string, string>;
  /** Each product's translations from WPML or Polylang (ADR 0150): the item, its language, its own address here ('' for the main one's). */
  translated?: Map<WooItem, { item: WooItem; language: string; slug: string }[]>;
  /** Products written only in another language (ADR 0117 d6, ADR 0150). */
  only?: Map<WooItem, string>;
}

type Attribute = { key: string; name: string; values: [string, string][]; variation: boolean; position: number };

/**
 * What a product shows at the top of its text (ADR 0136 d2): its gallery,
 * after the main picture (the entry's cover), and its attributes that are
 * not options in a table, as WooCommerce's "Additional information". A
 * translation reads its own (ADR 0150).
 */
function shownOf(item: WooItem, kind: string, picture: ShopInput['picture']): { attributes: Attribute[]; blocks: Block[] } {
  const m = item.meta;
  const blocks: Block[] = [];
  const gallery = (m.get('_product_image_gallery') ?? '').split(',').map((id) => picture(id.trim())).filter((p): p is { src: string; alt: string } => p !== null);
  if (gallery.length) blocks.push({ id: newId(), type: 'gallery', content: { title: '', images: gallery.slice(0, 48).map((image) => ({ image, caption: '' })) } });
  const attributes = [...((unserialize(m.get('_product_attributes') ?? '') as Map<string, PhpValue> | null) ?? new Map<string, PhpValue>())]
    .map(([key, raw]): Attribute => {
      const taxonomy = phpGet(raw, 'is_taxonomy') === 1 || phpGet(raw, 'is_taxonomy') === true || String(phpGet(raw, 'is_taxonomy')) === '1';
      const name = taxonomy ? title(key) : String(phpGet(raw, 'name') ?? key).trim();
      // A taxonomy's values are the product's terms of it, by their address name; one's own are written `S | M | L`.
      const values: [string, string][] = taxonomy
        ? item.categories.filter((c) => c.domain === key).map((c) => [c.nicename, c.name || c.nicename])
        : String(phpGet(raw, 'value') ?? '').split('|').map((v) => v.trim()).filter(Boolean).map((v) => [v, v]);
      return { key: key.toLowerCase(), name, values, variation: String(phpGet(raw, 'is_variation') ?? '') === '1' || phpGet(raw, 'is_variation') === true, position: Number(phpGet(raw, 'position') ?? 0) };
    })
    .filter((a) => a.name && a.values.length)
    .sort((a, b) => a.position - b.position);
  const described = attributes.filter((a) => !a.variation || kind !== 'variable');
  if (described.length) {
    blocks.push({ id: newId(), type: 'table', content: { title: '', table: { header: false, rows: described.slice(0, 30).map((a) => [a.name.slice(0, 200), a.values.map(([, v]) => v).join(', ').slice(0, 500)]) }, caption: '' } });
  }
  return { attributes, blocks };
}

/** Reads the shop out of the export's items (ADR 0136 d2). */
export function planShop(input: ShopInput): { shop: PlannedShop; notes: string[] } {
  const { items, slugs, type, answers, today } = input;
  const notes: string[] = [];
  const variationsOf = new Map<string, WooItem[]>();
  for (const item of items) {
    if (item.type !== 'product_variation' || !['publish', 'private'].includes(item.status)) continue;
    variationsOf.set(item.parent, [...(variationsOf.get(item.parent) ?? []), item]);
  }
  for (const list of variationsOf.values()) list.sort((a, b) => a.order - b.order || Number(a.id) - Number(b.id));
  const slugById = new Map([...slugs].map(([item, slug]) => [item.id, slug]));
  const published = new Set([...slugs.keys()].filter((item) => item.status === 'publish').map((item) => item.id));

  const trimmed: string[] = [];
  const shared: string[] = [];
  const guessed: string[] = [];
  const downloads: string[] = [];
  const scheduled: string[] = [];
  const grouped: string[] = [];
  const external: string[] = [];

  const products: PlannedProduct[] = [];
  const reviews: PlannedReview[] = [];
  for (const [item, slug] of slugs) {
    const heading = item.title || 'Untitled';
    const base = input.asEntry(item, slug);
    const m = item.meta;
    const kind = item.categories.find((c) => c.domain === 'product_type')?.nicename || (variationsOf.has(item.id) ? 'variable' : 'simple');
    const extra: Block[] = [];
    // A sale's days (ADR 0151 d1): the product's, or its first variation's that has some; one that ended is no sale.
    let saleDays: { saleFrom?: string; saleUntil?: string } | null = null;
    const sale = (meta: Map<string, string>): number | null => {
      const from = dayOf(meta.get('_sale_price_dates_from'));
      const to = dayOf(meta.get('_sale_price_dates_to'));
      const value = wooMoney(meta.get('_sale_price'));
      if (value === null || (to && to < today)) return null;
      if (from || to) {
        const days = { ...(from ? { saleFrom: from } : {}), ...(to ? { saleUntil: to } : {}) };
        if (!saleDays) saleDays = days;
        else if (saleDays.saleFrom !== days.saleFrom || saleDays.saleUntil !== days.saleUntil) {
          if (!scheduled.includes(heading)) scheduled.push(heading);
        }
      }
      return value;
    };
    let backorders = false;
    // WooCommerce's "GTIN, UPC, EAN, or ISBN".
    const barcode = (meta: Map<string, string>): string => gtinOf(meta.get('_global_unique_id'));
    const allows = (meta: Map<string, string>): boolean => ['yes', 'notify'].includes(meta.get('_backorders') ?? '') || meta.get('_stock_status') === 'onbackorder';

    // The gallery and the table of attributes, at the top of the text; a translation draws its own (ADR 0150).
    const { attributes, blocks: shown } = shownOf(item, kind, input.picture);
    extra.push(...shown);

    const product: PlannedProductData = {
      price: wooMoney(m.get('_regular_price')) ?? wooMoney(m.get('_price')),
      sale: sale(m),
      sku: (m.get('_sku') ?? '').trim().slice(0, 60),
      weight: wooWeight(m.get('_weight'), answers.weight),
      counted: false,
      options: [],
      variants: {},
      delivered: !yes(m.get('_virtual')),
      ...(barcode(m) ? { gtin: barcode(m) } : {}),
    };
    let stock: Record<string, number> | null = null;
    let publish = base.publish;
    const left = (meta: Map<string, string>): number => Math.max(0, Math.trunc(Number(meta.get('_stock') ?? 0)) || 0);
    if (yes(m.get('_downloadable'))) downloads.push(heading);

    if (kind === 'variable') {
      const variations = variationsOf.get(item.id) ?? [];
      // What each variation is, by option: '' for "any".
      const valueOf = (variation: WooItem, key: string): string => (variation.meta.get(`attribute_${key}`) ?? '').trim();
      let options = attributes
        .filter((a) => a.variation)
        .map((a) => {
          const used = new Set(variations.map((v) => valueOf(v, a.key)));
          const any = used.has('');
          // Only the values some variation is sold in; "any" keeps them all.
          const kept = a.values.filter(([value]) => any || used.has(value) || used.has(value.toLowerCase()));
          return { ...a, values: kept.slice(0, MAX_VALUES), cut: kept.length > MAX_VALUES };
        })
        .filter((a) => a.values.length);
      let cut = options.length > MAX_PRODUCT_OPTIONS || options.some((o) => o.cut);
      options = options.slice(0, MAX_PRODUCT_OPTIONS);
      while (options.reduce((n, o) => n * o.values.length, 1) > MAX_COMBINATIONS) {
        options = options.slice(0, -1);
        cut = true;
      }
      if (cut) {
        trimmed.push(heading);
        publish = false;
      }
      product.options = options.map((o) => ({ name: o.name.slice(0, 60), values: o.values.map(([, label]) => label.slice(0, 60)) }));
      // Each combination, from the first variation that matches it, as WooCommerce chooses.
      const keyed = combinations(product.options);
      const found = new Map<string, WooItem>();
      const indexes = (n: number): number[] => {
        const out: number[] = [];
        for (const o of [...options].reverse()) {
          out.unshift(n % o.values.length);
          n = Math.floor(n / o.values.length);
        }
        return out;
      };
      keyed.forEach((key, n) => {
        const at = indexes(n);
        const match = variations.find((v) => options.every((o, i) => {
          const value = valueOf(v, o.key);
          const [slug, label] = o.values[at[i] as number] as [string, string];
          return value === '' || value === slug || value.toLowerCase() === slug.toLowerCase() || value === label;
        }));
        if (match) found.set(key, match);
      });
      const sold = (v: WooItem | undefined): v is WooItem => v !== undefined && v.status === 'publish' && wooMoney(v.meta.get('_regular_price') ?? v.meta.get('_price')) !== null;
      const prices = keyed.map((key) => found.get(key)).filter(sold).map((v) => wooMoney(v.meta.get('_regular_price') ?? v.meta.get('_price')) as number);
      product.price = prices.length ? Math.min(...prices) : product.price;
      product.sale = null;
      const parentCounts = yes(m.get('_manage_stock'));
      const counts: Record<string, number | null> = {};
      let anyGone = false;
      for (const key of keyed) {
        const v = found.get(key);
        if (!sold(v)) {
          counts[key] = 0;
          anyGone = true;
          continue;
        }
        const price = wooMoney(v.meta.get('_regular_price') ?? v.meta.get('_price'));
        const own = { price: price === product.price ? null : price, sale: sale(v.meta), sku: (v.meta.get('_sku') ?? '').trim().slice(0, 60), weight: wooWeight(v.meta.get('_weight'), answers.weight), ...(barcode(v.meta) ? { gtin: barcode(v.meta) } : {}) };
        if (own.sale !== null && own.sale >= (price ?? 0)) own.sale = null;
        if (own.price !== null || own.sale !== null || own.sku || own.weight !== null || own.gtin) product.variants[key] = own;
        if (yes(v.meta.get('_manage_stock'))) counts[key] = left(v.meta);
        else if (parentCounts) {
          counts[key] = left(m);
          if (!shared.includes(heading)) shared.push(heading);
        } else if (v.meta.get('_stock_status') === 'outofstock') counts[key] = 0;
        else counts[key] = null;
        if (allows(v.meta) || allows(m)) backorders = true;
        if (yes(v.meta.get('_virtual')) === false) product.delivered = true;
      }
      if (variations.length && variations.every((v) => yes(v.meta.get('_virtual')))) product.delivered = false;
      if (anyGone || Object.values(counts).some((n) => n !== null)) {
        product.counted = true;
        stock = {};
        for (const key of keyed) {
          // A combination WooCommerce sold without counting, in a product counted here: plenty, and said.
          if (counts[key] === null) {
            stock[key] = 999;
            if (!guessed.includes(heading)) guessed.push(heading);
          } else stock[key] = counts[key] as number;
        }
      }
    } else {
      if (kind === 'grouped') {
        // No such product here: an entry that links its products.
        // Only those published: a link to a draft would lead nowhere.
        const children = phpList(unserialize(m.get('_children') ?? '')).map((id) => (published.has(String(id)) ? slugById.get(String(id)) : undefined)).filter((s): s is string => s !== undefined);
        const links = children.map((s) => ({ action: { label: (products.find((p) => p.slug === s)?.title ?? [...slugs].find(([, v]) => v === s)?.[0].title ?? s).slice(0, 60), href: entryPath(type, s) } }));
        for (let i = 0; i < links.length; i += 6) extra.push({ id: newId(), type: 'buttons', content: { items: links.slice(i, i + 6) } });
        product.price = null;
        product.sale = null;
        grouped.push(heading);
      } else if (kind === 'external') {
        // Sold on another site: a button to it, nothing to buy here.
        const href = (m.get('_product_url') ?? '').trim();
        if (/^https?:\/\//i.test(href)) extra.push({ id: newId(), type: 'buttons', content: { items: [{ action: { label: (decodeHtml(m.get('_button_text') ?? '').trim() || 'Buy').slice(0, 60), href } }] } });
        product.price = null;
        product.sale = null;
        external.push(heading);
      } else {
        if (yes(m.get('_manage_stock'))) stock = { '': left(m) };
        else if (m.get('_stock_status') === 'outofstock') stock = { '': 0 };
        product.counted = stock !== null;
        // Backorders (ADR 0151 d2): counted here, at what WooCommerce had (0 when it did not count).
        if (allows(m)) {
          backorders = true;
          stock ??= { '': 0 };
          product.counted = true;
        }
      }
    }
    if (product.sale !== null && product.price !== null && product.sale >= product.price) product.sale = null;
    if (saleDays) Object.assign(product, saleDays);
    if (backorders && product.counted) product.backorders = true;

    const tax = m.get('_tax_status') === 'none' ? 'none' : (m.get('_tax_class') ?? '').trim() || 'standard';
    // Its translations (ADR 0150): their own words, gallery and table; what the product costs and holds is the main one's.
    const translations: NonNullable<PlannedPost['translations']> = {};
    for (const one of input.translated?.get(item) ?? []) {
      const words = input.asEntry(one.item, one.slug || slug);
      const buttons = extra.filter((b) => b.type === 'buttons').map((b) => ({ ...b, id: newId() }));
      translations[one.language] = { slug: one.slug, title: words.title, description: words.description, excerpt: words.excerpt, fields: {}, values: {}, blocks: [...shownOf(one.item, kind, input.picture).blocks, ...buttons, ...words.blocks] };
    }
    const only = input.only?.get(item);
    products.push({
      ...base,
      ...(Object.keys(translations).length ? { translations } : {}),
      ...(only ? { only } : {}),
      categories: item.categories.filter((c) => c.domain === 'product_cat' && c.nicename !== 'uncategorized').map((c) => c.name || c.nicename),
      tags: item.categories.filter((c) => c.domain === 'product_tag').map((c) => c.name || c.nicename),
      blocks: [...extra, ...base.blocks],
      publish,
      product,
      tax,
      stock,
    });

    // Reviews: approved, with stars; the owner's first reply under one is the shop's answer. Those written on a translation are the product's too.
    const comments = [item, ...(input.translated?.get(item) ?? []).map((one) => one.item)].flatMap((written) => childrenOf(written.el, 'wp:comment').map((c) => ({
      on: written.id,
      id: textOf(c, 'wp:comment_id'),
      parent: textOf(c, 'wp:comment_parent') || '0',
      approved: textOf(c, 'wp:comment_approved') === '1',
      kind: textOf(c, 'wp:comment_type'),
      name: decodeHtml(textOf(c, 'wp:comment_author')).trim(),
      at: textOf(c, 'wp:comment_date').replace(' ', 'T'),
      body: plainText(parseHtml(child(c, 'wp:comment_content')?.text ?? '')).trim(),
      rating: Number(childrenOf(c, 'wp:commentmeta').find((cm) => textOf(cm, 'wp:meta_key') === 'rating')?.children.find((x) => x.name === 'wp:meta_value')?.text.trim() ?? ''),
    })));
    for (const c of comments) {
      if (!c.approved || c.parent !== '0' || !['review', ''].includes(c.kind) || !Number.isInteger(c.rating) || c.rating < 1 || c.rating > 5) continue;
      const answer = comments.find((r) => r.on === c.on && r.parent === c.id && r.approved)?.body ?? '';
      reviews.push({ product: slug, key: `${c.on}:${c.id}`, name: (c.name || 'A buyer').slice(0, 80), stars: c.rating, body: c.body.slice(0, REVIEW_MAX), answer: answer.slice(0, REVIEW_MAX), at: /^\d{4}-\d{2}-\d{2}/.test(c.at) ? `${c.at}${c.at.length === 19 ? 'Z' : ''}` : `${today}T00:00:00Z` });
    }
  }

  // Coupons: what a coupon here holds; what it cannot hold is named.
  const coupons: Coupon[] = [];
  const limited: string[] = [];
  const perProduct: string[] = [];
  const unread: string[] = [];
  for (const item of items) {
    if (item.type !== 'shop_coupon' || item.status !== 'publish') continue;
    const m = item.meta;
    const code = couponCode(item.title);
    const kind = m.get('discount_type') === 'percent' ? 'percent' : 'amount';
    const amount = Number((m.get('coupon_amount') ?? '').replace(',', '.'));
    const coupon = normalizeCoupon({
      code,
      kind,
      value: kind === 'percent' ? Math.round(amount) : wooMoney(m.get('coupon_amount')),
      ends: dayOf(m.get('date_expires')),
      uses: m.get('usage_limit') ?? '',
      used: m.get('usage_count') ?? '0',
      minimum: wooMoney(m.get('minimum_amount')) ?? '',
    });
    if (!coupon) {
      unread.push(item.title || '(no code)');
      continue;
    }
    if (m.get('discount_type') === 'fixed_product') perProduct.push(coupon.code);
    /** A list a coupon's meta holds: PHP's array, or numbers and words split by commas. */
    const listOf = (key: string): string[] => {
      const value = (m.get(key) ?? '').trim();
      if (!value || value === 'a:0:{}') return [];
      return (value.startsWith('a:') ? phpList(unserialize(value)).map(String) : value.split(',')).map((x) => x.trim()).filter(Boolean);
    };
    // Its limits (ADR 0151 d3): products by their address here, categories by name, addresses, free delivery.
    const products = listOf('product_ids').map((id) => slugById.get(id)).filter((x): x is string => !!x).map((slug) => `${type.id}/${slug}`);
    const categories = listOf('product_categories').map((id) => input.productCategories?.get(id)).filter((x): x is string => !!x);
    const emails = listOf('customer_email');
    // What it leaves out, and its limit for each buyer (ADR 0154 d1).
    const notProducts = listOf('exclude_product_ids').map((id) => slugById.get(id)).filter((x): x is string => !!x).map((slug) => `${type.id}/${slug}`);
    const notCategories = listOf('exclude_product_categories').map((id) => input.productCategories?.get(id)).filter((x): x is string => !!x);
    const perBuyer = Number(m.get('usage_limit_per_user') || 0);
    const limitedTo = {
      ...(products.length ? { products } : {}),
      ...(categories.length ? { categories } : {}),
      ...(emails.length ? { emails } : {}),
      ...(yes(m.get('free_shipping')) ? { free: true as const } : {}),
      ...(notProducts.length ? { notProducts } : {}),
      ...(notCategories.length ? { notCategories } : {}),
      ...(yes(m.get('exclude_sale_items')) ? { notSale: true as const } : {}),
      ...(Number.isInteger(perBuyer) && perBuyer > 0 ? { perBuyer } : {}),
    };
    const whole = normalizeCoupon({ ...coupon, ...limitedTo }) ?? coupon;
    coupons.push(whole);
    // What a coupon here still cannot hold, or a product or category the import could not find.
    const lost = listOf('product_ids').length !== products.length || listOf('product_categories').length !== categories.length;
    const lostOut = listOf('exclude_product_ids').length !== notProducts.length || listOf('exclude_product_categories').length !== notCategories.length;
    if (lost || lostOut || wooMoney(m.get('maximum_amount')) || Number(m.get('limit_usage_to_x_items') || 0) > 0) limited.push(coupon.code);
  }

  const says: [string[], (list: string) => string][] = [
    [trimmed, (l) => `Products with more options than a product here takes (${MAX_PRODUCT_OPTIONS} options, ${MAX_VALUES} values each, ${MAX_COMBINATIONS} combinations) came with the first ones, as drafts: ${l}.`],
    [shared, (l) => `WooCommerce counted these products' stock once for every variation; here each combination has its own, so each was given the whole number. Check it: ${l}.`],
    [guessed, (l) => `Some combinations of these products could not be bought on the old shop, so their stock is counted here: 0 for those, 999 for the ones WooCommerce did not count. Check it: ${l}.`],
    [downloads, (l) => `The files these products gave their buyers were not copied, because WooCommerce keeps them out of reach. Add them again on each product: ${l}.`],
    [scheduled, (l) => `Variations of these products had sales on different days; here a product's sale has one set of days, its first variation's. Check them: ${l}.`],
    [grouped, (l) => `Grouped products are not a product here: each came as a page that links its products, with no price: ${l}.`],
    [external, (l) => `Products sold on another site came with a button to it and no price: ${l}.`],
    [perProduct, (l) => `Coupons that took a sum off each product take it once off the order here: ${l}.`],
    [limited, (l) => `Coupons with a largest order, a limit of items, or a product or category not brought, came without those limits; a coupon here has none of them. Check them in Shop, Coupons: ${l}.`],
    [unread, (l) => `Coupons whose code or value a coupon here cannot take (a code of letters, digits, - and _; 1 to 100 percent) were left out: ${l}.`],
  ];
  for (const [list, say] of says) if (list.length) notes.push(say(named(list)));
  const orders = items.filter((i) => i.type === 'shop_order' || i.type === 'shop_order_placehold').length;
  notes.push(
    `Orders and customers are not brought${orders ? ` (the file holds ${count(orders, 'order')})` : ''}: they are the buyers' personal data, and passwords never leave WordPress. Keep a CSV of the old orders from WooCommerce (Analytics, Orders, Download).`,
  );
  return { shop: { type, answers, products, coupons, reviews }, notes };
}

/** What the owner said of the old shop, cleaned (ADR 0136 d3): a currency of three capitals, else the shop's own; prices with VAT and kilograms unless said. */
export function wooAnswers(given: { currency?: string | null; prices?: string | null; weight?: string | null }, main: string): WooAnswers {
  const currency = (given.currency ?? '').trim().toUpperCase();
  return {
    currency: /^[A-Z]{3}$/.test(currency) ? currency : main,
    prices: given.prices === 'without' ? 'without' : 'with',
    weight: (WOO_WEIGHTS as readonly string[]).includes(given.weight ?? '') ? (given.weight as WooAnswers['weight']) : 'kg',
  };
}
