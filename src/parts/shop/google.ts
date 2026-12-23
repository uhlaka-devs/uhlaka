/**
 * The shop's products as Google Shopping reads them (ADR 0165): one file for
 * each language, RSS 2.0 with Google's attributes, which Google Merchant
 * Center fetches by itself. Loaded only while the owner has it on.
 */
import {
  type Block,
  buyerCurrency,
  combinations,
  type ContentType,
  convert,
  describeBlocks,
  drawnCurrencies,
  entryPath,
  fieldMeaning,
  imageSources,
  inStock,
  isObject,
  methodsTo,
  onBackorder,
  paid,
  type Post,
  prefixOf,
  priceIn,
  type Product,
  renewalOf,
  type ShopCurrency,
  type ShopSettings,
  type ShopShown,
  shippingCost,
  type Site,
  stockKey,
  VARIANT_JOIN,
  weightFor,
} from '../../core/index.ts';
import type { Store } from '../../site/store.ts';

/** Where a language's file is: `/google-products.xml`, `/de/google-products.xml`. */
export const googlePath = (prefix: string): string => `${prefix ? `/${prefix}` : ''}/google-products.xml`;

/** Why a product is left out (ADR 0165 d4). */
export type GoogleOut = 'owner' | 'hidden' | 'giftCard' | 'renews' | 'notSent' | 'price' | 'picture';

/** Google reads neither of these; a picture in one is as none. */
const UNREAD = /\.(svg|avif|ico)(\?|$)/i;
const readable = (src: string | undefined): src is string => !!src && !UNREAD.test(src);

/** The most pictures Google takes besides the first, and the most delivery prices for one product. */
const MORE_PICTURES = 10;
const MAX_DELIVERIES = 100;

/** The pictures of a product: its cover, then its picture fields, then the pictures and galleries of its page that everyone sees. */
function picturesOf(type: ContentType, post: Post): string[] {
  const out = [post.cover?.src];
  const srcOf = (value: unknown): string | undefined => (isObject(value) && typeof value.src === 'string' ? value.src : undefined);
  for (const field of type.fields) {
    const value = post.fields[field.key];
    if (field.kind === 'image') out.push(srcOf(value));
    if (field.kind === 'group' && Array.isArray(value)) {
      for (const item of value) for (const inner of field.fields ?? []) if (inner.kind === 'image' && isObject(item)) out.push(srcOf(item[inner.key]));
    }
  }
  const walk = (blocks: Block[]): void => {
    for (const block of blocks) {
      if (block.who) continue;
      if (block.type === 'gallery' || block.type === 'image') out.push(...imageSources([block]));
      else if (block.children) walk(block.children);
    }
  };
  walk(post.blocks);
  return [...new Set(out.filter(readable))];
}

/** The combinations that can be bought, '' for a product without options: those with a price above nought. */
const offeredOf = (product: Product): string[] => (product.options.length ? combinations(product.options) : ['']).filter((key) => (paid(priceIn(product, key, null)) ?? 0) > 0);

/** Why a product is not offered to Google (ADR 0165 d4); null when it is. Whether everyone sees it is asked before. */
export function googleOut(type: ContentType, post: Post): GoogleOut | null {
  const product = post.product;
  if (post.noindex) return 'hidden';
  if (!product) return 'price';
  if (product.notOnGoogle) return 'owner';
  if (product.giftCard) return 'giftCard';
  if (renewalOf(type, post.mainFields ?? post.fields)) return 'renews';
  if (!product.delivered) return 'notSent';
  if (!offeredOf(product).length) return 'price';
  if (!picturesOf(type, post).length) return 'picture';
  return null;
}

/** What an option is, by its name in the languages Uhlaka's shops are most often written in: Google's own attribute for it. */
const OPTION_NAMES: [string, RegExp][] = [
  ['size', /^(sizes?|m[ăa]rim(e|i|ea)|gr(ö|oe)(ß|ss)en?|tailles?|tallas?|taglia|taglie|tamanhos?|ma(at|ten)|rozmiar|velikost|m[ée]ret)$/i],
  ['color', /^(colou?rs?|culo(are|ri|area)|farben?|couleurs?|color(es)?|colore|colori|cor|cores|kleur(en)?|kolor|barva|sz[íi]n)$/i],
  ['material', /^(materials?|material(e|ul)|mat(é|e)riaux?|mati(è|e)re|materiale|materiaal|materia(ł|l)|anyag)$/i],
];
const attributeOf = (option: string): string | null => OPTION_NAMES.find(([, names]) => names.test(option.trim()))?.[0] ?? null;

const xml = (value: string): string =>
  value
    // Characters XML does not allow at all: one would make the whole file unreadable.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
/** Text cut at Google's most, never through a character written as two. */
const cut = (value: string, max: number): string => {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : text.slice(0, max).replace(/[\ud800-\udbff]$/, '').trim();
};
const sum = (value: number, currency: string): string => `${(value / 100).toFixed(2)} ${currency}`;
const short = (value: string): string => Bun.hash(value).toString(36);

/** An id of at most 50 characters, the same for as long as the product's address is: long ones end in a short code instead. */
function idOf(address: string, variant: string): string {
  const end = variant ? `-${short(variant).slice(0, 8)}` : '';
  return address.length + end.length <= 50 ? `${address}${end}` : `${address.slice(0, 27)}-${short(address).slice(0, 13)}${end}`;
}

/** A planned sale with both its ends, as Google writes it; '' otherwise. */
function saleSpan(product: Product): string {
  if (!product.saleFrom || !product.saleUntil) return '';
  const start = product.saleFrom.length === 10 ? `${product.saleFrom}T00:00Z` : product.saleFrom;
  const end = product.saleUntil.length === 10 ? `${product.saleUntil}T23:59Z` : product.saleUntil;
  return `${start}/${end}`;
}

/** Each country the shop's own ways send to, with what each way costs there. */
type Deliveries = { country: string; ways: ReturnType<typeof methodsTo> }[];
function deliveriesOf(google: NonNullable<ShopShown['google']>): Deliveries {
  const countries = new Set(google.country ? [google.country] : []);
  for (const zone of google.zones) for (const country of zone.countries) countries.add(country);
  return [...countries].map((country) => ({ country, ways: methodsTo(google, country).filter((way) => !way.pickup) })).filter((one) => one.ways.length > 0);
}

/** One product as Google reads it: an item, or one for each combination. */
function itemsOf(site: Site, shop: ShopShown, type: ContentType, post: Post, code: string, currency: ShopCurrency | null, deliveries: Deliveries, now: Date): string[] {
  const product = post.product as Product;
  const address = `${type.id}/${post.of ?? post.slug}`;
  const url = `${site.url}${entryPath(type, post.slug)}`;
  const absolute = (src: string): string => (src.startsWith('/') ? `${site.url}${src}` : src);
  const [first, ...more] = picturesOf(type, post).map(absolute);
  const meant = fieldMeaning(type, 'brand');
  const field = meant ? post.fields[meant.key] : undefined;
  const brand = product.brand || (typeof field === 'string' ? field.trim() : '');
  const description = cut(post.description || post.excerpt || describeBlocks(post.blocks, 5000) || post.title, 5000);
  const span = saleSpan(product);
  const planned = span !== '' && Date.parse(span.split('/')[1] as string) > now.getTime();
  const abroad = (n: number): number => (currency ? convert(n, { ...currency, rounding: 'none' }) : n);

  return offeredOf(product).flatMap((variant) => {
    // A planned sale is said before it starts, with its dates; one without both ends, only while it holds.
    const cost = priceIn(planned ? { ...product, saleFrom: undefined, saleUntil: undefined } : product, variant, currency, now);
    if (!cost.price) return [];
    const key = stockKey(type.id, post.of ?? post.slug, variant);
    const today = paid(priceIn(product, variant, null, now)) ?? 0;
    const gtin = (variant ? product.variants[variant]?.gtin : undefined) ?? (variant ? '' : (product.gtin ?? ''));
    const weight = weightFor(product, variant);
    const values = variant ? variant.split(VARIANT_JOIN) : [];
    const said: [string, string][] = [
      ['id', idOf(address, variant)],
      ['title', variant ? `${cut(post.title, 149 - Math.min(variant.length, 80))} ${cut(variant, 80)}` : cut(post.title, 150)],
      ['description', description],
      ['link', variant ? `${url}?variant=${encodeURIComponent(variant)}` : url],
      ['image_link', first as string],
      ...more.slice(0, MORE_PICTURES).map((src): [string, string] => ['additional_image_link', src]),
      ['availability', !inStock(shop, product, key) ? 'out_of_stock' : onBackorder(shop, product, key) ? 'backorder' : 'in_stock'],
      ['price', sum(cost.price, code)],
      ...(cost.sale !== null ? ([['sale_price', sum(cost.sale, code)], ...(planned ? [['sale_price_effective_date', span]] : [])] as [string, string][]) : []),
      ['condition', product.condition ?? 'new'],
      ...(gtin ? ([['gtin', gtin]] as [string, string][]) : []),
      ...(brand ? ([['brand', cut(brand, 70)]] as [string, string][]) : []),
      ...(!gtin && !brand ? ([['identifier_exists', 'no']] as [string, string][]) : []),
      ...post.categories.slice(0, 5).map((name): [string, string] => ['product_type', cut(name, 750)]),
      ...(variant ? ([['item_group_id', idOf(address, '').replace(/[^A-Za-z0-9_-]/g, '_')]] as [string, string][]) : []),
    ];
    const taken = new Set<string>();
    product.options.forEach((option, i) => {
      const name = attributeOf(option.name);
      if (!name || taken.has(name) || !values[i]) return;
      taken.add(name);
      said.push([name, cut(values[i] as string, 100)]);
    });
    if (weight > 0) said.push(['shipping_weight', `${weight} g`]);
    const sent = deliveries
      .flatMap(({ country, ways }) => ways.map((way) => ({ country, name: way.name, price: abroad(shippingCost(way, today)) })))
      .slice(0, MAX_DELIVERIES)
      .map((way) => `    <g:shipping><g:country>${way.country}</g:country><g:service>${xml(way.name)}</g:service><g:price>${sum(way.price, code)}</g:price></g:shipping>`);
    return [['  <item>', ...said.map(([name, value]) => `    <g:${name}>${xml(value)}</g:${name}>`), ...sent, '  </item>'].join('\n')];
  });
}

/**
 * A language's file (ADR 0165 d1, d2). `site` is the site in that language;
 * `selling` its types that sell, each with the published products everyone
 * may see. Prices are in the currency its pages show a new visitor.
 */
export function googleFeed(site: Site, selling: { type: ContentType; posts: Post[] }[], now: Date): string {
  const shop = site.shop as ShopShown;
  const code = buyerCurrency(shop.currency, shop.currencies ?? [], site.language);
  const currency = drawnCurrencies(shop).find((c) => c.code === code)?.currency ?? null;
  const deliveries = deliveriesOf(shop.google as NonNullable<ShopShown['google']>);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    '<channel>',
    `  <title>${xml(site.name)}</title>`,
    `  <link>${xml(site.url)}</link>`,
    `  <description>${xml(site.name)}</description>`,
    ...selling.flatMap(({ type, posts }) => posts.filter((post) => googleOut(type, post) === null).flatMap((post) => itemsOf(site, shop, type, post, code, currency, deliveries, now))),
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}

/** What Settings → Shop shows (ADR 0165 d4): each address to give Google, how many products are in, and which are left out and why. */
export interface GoogleReport {
  feeds: { language: string; currency: string; href: string }[];
  /** Products of the main language offered. */
  offered: number;
  /** The first of those left out, and how many there are in all. */
  out: { type: string; slug: string; title: string; why: GoogleOut }[];
  outAll: number;
  /** The site has no address of its own yet: Google cannot be given one. */
  noAddress: boolean;
  /** No way of the shop's own says what delivery costs: it is set in Merchant Center. */
  noDelivery: boolean;
}

const LISTED_OUT = 50;

export async function googleReport(store: Store, settings: ShopSettings): Promise<GoogleReport> {
  const [site, lockedEntries, audiences] = await Promise.all([store.site(), store.lockedEntries(), store.audiences()]);
  const locked = new Set(lockedEntries);
  const main = site.business?.currency || 'RON';
  const out: GoogleReport['out'] = [];
  let offered = 0;
  for (const type of site.types.filter((t) => t.sells)) {
    for (const post of await store.publishedEntries(type.id)) {
      if (post.only) continue;
      const at = `${type.id}/${post.slug}`;
      const why = locked.has(at) || audiences.types[type.id] || audiences.entries[at] ? 'hidden' : googleOut(type, post);
      if (why) out.push({ type: type.id, slug: post.slug, title: post.title, why });
      else offered++;
    }
  }
  return {
    feeds: site.url ? [site.language, ...site.languages].map((language) => ({ language, currency: buyerCurrency(main, settings.currencies, language), href: `${site.url}${googlePath(language === site.language ? '' : prefixOf(language))}` })) : [],
    offered,
    out: out.slice(0, LISTED_OUT),
    outAll: out.length,
    noAddress: !site.url,
    noDelivery: deliveriesOf({ shipping: settings.shipping, zones: settings.zones, country: settings.seller.country || site.business?.country || '' }).length === 0,
  };
}
