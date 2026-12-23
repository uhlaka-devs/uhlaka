/**
 * The shop's words about a product (ADR 0065 d1, d2): what an entry of a type
 * that sells carries besides the fields its owner defined. Only data here; the
 * shop itself (its stock, cart and orders) is the site's, loaded only while it
 * is on (ADR 0060 d3).
 *
 * Money is kept in the currency's smallest unit (bani, cents) as a whole
 * number, so that no sum is ever a fraction a computer rounds.
 */
import { countryOf } from './countries.ts';
import { cleanCurrencies, cleanCurrencyPrices, convertPrice, type CurrencyPrice, type ShopCurrency } from './currency.ts';
import type { ContentType } from './types.ts';
import { isObject, str } from './util.ts';

/** An option a product is sold in (ADR 0065 d2): `Size`, with `S`, `M`, `L`. */
export interface ProductOption {
  name: string;
  values: string[];
}

/** What one combination of the options changes from the product: empty, the product's own. */
export interface ProductVariant {
  price: number | null;
  sale: number | null;
  sku: string;
  /** In grams (ADR 0079 d6); null: the product's. */
  weight: number | null;
  /** Its own prices in other currencies (ADR 0134 d1), by code; absent: converted from its price in the main one. */
  prices?: Record<string, CurrencyPrice>;
  /** Its own barcode (ADR 0165 d3); absent: none. */
  gtin?: string;
}

/** A product's condition when it is not new (ADR 0165 d3). */
export const PRODUCT_CONDITIONS = ['used', 'refurbished'] as const;
export type ProductCondition = (typeof PRODUCT_CONDITIONS)[number];

export interface Product {
  /** With VAT included, in the smallest unit; null while the owner has not given one (it cannot be bought then). */
  price: number | null;
  /** The price it is sold at for now; null for none. */
  sale: number | null;
  /**
   * The owner's own prices in the shop's other currencies (ADR 0134 d1), by
   * code: they stay as written. A currency left out is the main price
   * converted at the shop's frozen rate and rounded.
   */
  prices?: Record<string, CurrencyPrice>;
  sku: string;
  /** In grams, for a courier's price and AWB (ADR 0079 d6); null when not given. */
  weight: number | null;
  /** The VAT rate, as a percentage (ADR 0065 d5); null: the site's first rate, whatever it is then. */
  vat: number | null;
  /** Its stock is counted (in the shop's table, not here); otherwise it is always there. */
  counted: boolean;
  /** At most {@link MAX_PRODUCT_OPTIONS}, each with at most {@link MAX_VALUES} values. */
  options: ProductOption[];
  /** By the combination's key (`M / Red`): only those that change something. */
  variants: Record<string, ProductVariant>;
  /** Something is sent to the buyer (ADR 0126 d3); false for a product only downloaded or used, which asks no address. */
  delivered: boolean;
  /** What the buyer downloads once the order is paid (ADR 0126 d2): kept apart from the library, never at a public address. */
  files: ProductFile[];
  /**
   * A gift card (ADR 0135 d2): its values are its price, or its combinations'
   * (25, 50, 100). Nothing is sent and no VAT is charged when it is sold (a
   * multi-purpose voucher); a code is e-mailed once the order is paid.
   * Absent: not a gift card.
   */
  giftCard?: true;
  /** The buyer types the value, between two sums of the main currency (ADR 0135 d2). Only on a gift card. */
  giftOwn?: { min: number; max: number };
  /** The owner is told when what is left of it goes down to this (ADR 0135 d4), in place of the shop's number. Absent: the shop's. */
  lowStock?: number;
  /**
   * A sale planned (ADR 0151 d1): its sale prices, the product's and its
   * combinations', hold only from this day (`2026-12-24`, the site's clock,
   * UTC). Absent: from now.
   */
  saleFrom?: string;
  /** The last day its sale prices hold (ADR 0151 d1), that day included. Absent: until the owner takes them off. */
  saleUntil?: string;
  /**
   * Either day may hold an hour (ADR 0154 d2): `2026-12-24T18:00Z`, the
   * minute in UTC the sale starts, or the one it ends (not included). The
   * time zone the owner chose them in, so the product's page says the hour
   * as they meant it. Absent: UTC.
   */
  saleZone?: string;
  /** Counted, it may still be bought when none is left (ADR 0151 d2): what is ordered past its stock is sent when it comes. */
  backorders?: true;
  /** The barcode on its package (ADR 0165 d3): a GTIN of 8, 12, 13 or 14 digits. Absent: none. */
  gtin?: string;
  /** Who makes it (ADR 0165 d3). Absent: what the type's field that means the brand says. */
  brand?: string;
  /** Absent: new (ADR 0165 d3). */
  condition?: ProductCondition;
  /** The owner keeps it out of Google Shopping (ADR 0165 d4). */
  notOnGoogle?: true;
}

/** A file a product gives its buyer (ADR 0126 d2). */
export interface ProductFile {
  /** Its name where the shop keeps it: the hash of its bytes, as the library names files. */
  id: string;
  /** The name the buyer downloads it under. */
  label: string;
  size: number;
  /** Only for the buyers of this combination (`M / Red`); '' for every buyer of the product. */
  variant: string;
}

/** The most files one product gives. */
export const MAX_PRODUCT_FILES = 10;
/** A file's name where the shop keeps it. */
export const PRODUCT_FILE_ID = /^[a-f0-9]{32}\.[a-z0-9]{2,4}$/;

export const MAX_PRODUCT_OPTIONS = 3;
export const MAX_VALUES = 20;
/** The most combinations a product is sold in: more is a catalogue, not a product. */
export const MAX_COMBINATIONS = 100;
/** The VAT rates a site starts with (Romania, from August 2025). */
export const DEFAULT_RATES: readonly number[] = [21, 11, 0];
/** The most rates a site names. */
export const MAX_RATES = 6;
/** What a variant's key joins its values with. */
export const VARIANT_JOIN = ' / ';

/**
 * A sum as typed (`49,99`, `49.9`, `1 250`) or stored, in the smallest unit:
 * `4999`. Null for nothing, a negative sum or what is not a sum.
 */
export function moneyOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const typed = value.replace(/[\s ]/g, '');
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(typed);
  if (!match) return null;
  return Number(match[1]) * 100 + Number(((match[2] ?? '') + '00').slice(0, 2));
}

/**
 * A barcode as typed or scanned (ADR 0165 d3), spaces and dashes left out: a
 * GTIN of 8, 12, 13 or 14 digits whose last digit checks the others; '' for
 * what is not one.
 */
export function gtinOf(value: unknown): string {
  const digits = str(typeof value === 'number' ? String(value) : value, 40).replace(/[\s-]/g, '');
  if (!/^(\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return '';
  // From the right, the digits before the last count three times and once by turns.
  let sum = 0;
  for (let i = digits.length - 2, times = 3; i >= 0; i--, times = 4 - times) sum += Number(digits[i]) * times;
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1)) ? digits : '';
}

/** The most a product weighs, in grams: 1 000 kg. */
export const MAX_WEIGHT = 1_000_000;

/**
 * A weight as typed, in kilograms (`0,5`, `2`, `1.25`) or stored in grams
 * (a whole number): `500`. Null for nothing, nought or what is not a weight.
 */
export function weightOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 && value <= MAX_WEIGHT ? value : null;
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,4})(?:[.,](\d{1,3}))?$/.exec(value.replace(/[\s ]/g, '').replace(/kg$/i, ''));
  if (!match) return null;
  const grams = Number(match[1]) * 1000 + Number(((match[2] ?? '') + '000').slice(0, 3));
  return grams > 0 && grams <= MAX_WEIGHT ? grams : null;
}

/** A weight in grams as typed in a form, in kilograms: `500` → `0.5`. */
export const typedWeight = (grams: number | null): string => (grams === null ? '' : String(grams / 1000));

/** A sum in the smallest unit as typed in a form: `4999` → `49.99`, `5000` → `50`. */
export const typedMoney = (value: number | null): string => (value === null ? '' : value % 100 === 0 ? String(value / 100) : (value / 100).toFixed(2));

/** A sum as a visitor reads it, in the site's language and currency: `49,99 lei`. */
export function moneyText(value: number, currency: string, language: string): string {
  try {
    return new Intl.NumberFormat(language || 'en', { style: 'currency', currency: currency || 'RON' }).format(value / 100);
  } catch {
    return `${(value / 100).toFixed(2)} ${currency}`;
  }
}

/** A VAT rate: a percentage from 0 to 100, with at most two decimals. */
const rateOf = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim().replace(',', '.')) : Number.NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
};

/** The site's VAT rates, each once, the first the one a new product takes. */
export function normalizeRates(input: unknown): number[] {
  const out: number[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const rate = rateOf(raw);
    if (rate !== null && !out.includes(rate) && out.length < MAX_RATES) out.push(rate);
  }
  return out.length ? out : [...DEFAULT_RATES];
}

/** An option's name or value as it is kept, so a file's is compared with it (ADR 0158). */
export const optionWord = (value: unknown): string => word(value);
const word = (value: unknown, max = 40): string => str(value, max).replace(/\s+/g, ' ').replace(/\//g, '-').trim();

function cleanOptions(input: unknown): ProductOption[] {
  const out: ProductOption[] = [];
  let combinations = 1;
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.length >= MAX_PRODUCT_OPTIONS) continue;
    const name = word(raw.name);
    const given = Array.isArray(raw.values) ? raw.values : typeof raw.values === 'string' ? raw.values.split(/[\n,]/) : [];
    const values: string[] = [];
    for (const v of given) {
      const value = word(v);
      if (value && !values.includes(value) && values.length < MAX_VALUES) values.push(value);
    }
    if (!name || !values.length || out.some((o) => o.name === name) || combinations * values.length > MAX_COMBINATIONS) continue;
    combinations *= values.length;
    out.push({ name, values });
  }
  return out;
}

/** Every combination of a product's options, in the order they are offered: `S / Red`, `S / Blue`, `M / Red`… None without options. */
export function combinations(options: ProductOption[]): string[] {
  if (!options.length) return [];
  let out: string[][] = [[]];
  for (const option of options) out = out.flatMap((before) => option.values.map((value) => [...before, value]));
  return out.map((values) => values.join(VARIANT_JOIN));
}

/**
 * Untrusted input as a product's shop data (ADR 0065 d2). A sale price that is not below the price
 * is no sale; a variant that changes nothing is not kept.
 */
export function normalizeProduct(input: unknown): Product {
  const raw = isObject(input) ? input : {};
  const price = moneyOf(raw.price);
  const sale = moneyOf(raw.sale);
  const vat = rateOf(raw.vat);
  const options = cleanOptions(raw.options);
  const keys = new Set(combinations(options));
  const variants: Record<string, ProductVariant> = {};
  for (const [key, given] of Object.entries(isObject(raw.variants) ? raw.variants : {})) {
    if (!keys.has(key) || !isObject(given)) continue;
    const own: ProductVariant = { price: moneyOf(given.price), sale: moneyOf(given.sale), sku: str(given.sku, 60).trim(), weight: weightOf(given.weight) };
    const base = own.price ?? price;
    if (own.sale !== null && (base === null || own.sale >= base)) own.sale = null;
    const prices = cleanCurrencyPrices(given.prices, moneyOf);
    if (prices) own.prices = prices;
    const gtin = gtinOf(given.gtin);
    if (gtin) own.gtin = gtin;
    if (own.price !== null || own.sale !== null || own.sku || own.weight !== null || prices || gtin) variants[key] = own;
  }
  const prices = cleanCurrencyPrices(raw.prices, moneyOf);
  const gtin = gtinOf(raw.gtin);
  const brand = str(raw.brand, 70).replace(/\s+/g, ' ').trim();
  // A gift card (ADR 0135 d2) is never sent and gives no files; the buyer's own value is between two sums, from 1.
  const giftCard = raw.giftCard === true;
  const own = giftCard && isObject(raw.giftOwn) ? { min: moneyOf(raw.giftOwn.min), max: moneyOf(raw.giftOwn.max) } : null;
  const giftOwn = own && own.min !== null && own.max !== null && own.min >= 100 && own.max >= own.min ? { min: own.min, max: own.max } : null;
  return {
    price,
    sale: sale !== null && price !== null && sale < price ? sale : null,
    ...(prices ? { prices } : {}),
    sku: str(raw.sku, 60).trim(),
    weight: weightOf(raw.weight),
    vat,
    counted: raw.counted === true,
    options,
    variants,
    delivered: !giftCard && raw.delivered !== false,
    files: giftCard ? [] : cleanFiles(raw.files, keys),
    ...(giftCard ? { giftCard: true as const, ...(giftOwn ? { giftOwn } : {}) } : {}),
    ...(raw.lowStock !== undefined && raw.lowStock !== null && raw.lowStock !== '' && Number.isInteger(Number(raw.lowStock)) && Number(raw.lowStock) >= 0 && Number(raw.lowStock) <= LOW_STOCK_MAX ? { lowStock: Number(raw.lowStock) } : {}),
    ...saleDays(raw.saleFrom, raw.saleUntil, raw.saleZone),
    ...(raw.backorders === true && raw.counted === true && !giftCard ? { backorders: true as const } : {}),
    ...(gtin ? { gtin } : {}),
    ...(brand ? { brand } : {}),
    ...((PRODUCT_CONDITIONS as readonly unknown[]).includes(raw.condition) ? { condition: raw.condition as ProductCondition } : {}),
    ...(raw.notOnGoogle === true ? { notOnGoogle: true as const } : {}),
  };
}

/** A day as the shop keeps it (`2026-12-24`), or '' for what is not one. */
export const shopDay = (value: unknown): string => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : '');

/** A minute as the shop keeps it (ADR 0154 d2): `2026-12-24T18:00Z`, in UTC, from any time the clock reads; '' for what is not one. */
export const shopMinute = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) || value.length > 40) return '';
  const time = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);
  return Number.isFinite(time) ? `${new Date(time).toISOString().slice(0, 16)}Z` : '';
};

/** When a sale's first day or minute starts, and when its last ends (ADR 0151 d1, ADR 0154 d2), in milliseconds. */
const saleStart = (from: string): number => Date.parse(from.length === 10 ? `${from}T00:00:00Z` : from);
const saleEnd = (until: string): number => (until.length === 10 ? Date.parse(`${until}T00:00:00Z`) + 86_400_000 : Date.parse(until));

/**
 * A sale's days as kept (ADR 0151 d1): each only when it is a day, or a
 * minute (ADR 0154 d2), and the end never before the start; with a minute,
 * the time zone it was chosen in.
 */
function saleDays(from: unknown, until: unknown, zone?: unknown): { saleFrom?: string; saleUntil?: string; saleZone?: string } {
  const first = shopDay(from) || shopMinute(from);
  let last = shopDay(until) || shopMinute(until);
  if (first && last && saleEnd(last) <= saleStart(first)) last = '';
  const timed = first.length > 10 || last.length > 10;
  const named = timed && typeof zone === 'string' && zone !== 'UTC' && zone.length <= 60 && (() => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  })();
  return { ...(first ? { saleFrom: first } : {}), ...(last ? { saleUntil: last } : {}), ...(named ? { saleZone: zone as string } : {}) };
}

/** Today by the site's clock, as the shop writes days: UTC. */
export const todayOf = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

/**
 * Whether a product's sale prices hold today (ADR 0151 d1): always, without
 * days; from its first day and through its last, with them.
 */
export function saleOn(product: Pick<Product, 'saleFrom' | 'saleUntil'>, now: Date = new Date()): boolean {
  // By the minute when either holds one (ADR 0154 d2); a day runs from its first minute to the next day's.
  const at = now.getTime();
  return (!product.saleFrom || saleStart(product.saleFrom) <= at) && (!product.saleUntil || at < saleEnd(product.saleUntil));
}

/** The next moment after `now` a product's planned sale starts or ends (ADR 0154 d2), in milliseconds; null for none ahead. */
export function saleNext(product: Pick<Product, 'saleFrom' | 'saleUntil'>, now: Date = new Date()): number | null {
  const ahead = [product.saleFrom ? saleStart(product.saleFrom) : Number.NaN, product.saleUntil ? saleEnd(product.saleUntil) : Number.NaN].filter((t) => Number.isFinite(t) && t > now.getTime());
  return ahead.length ? Math.min(...ahead) : null;
}

/**
 * What a planned sale makes a page depend on (ADR 0151 d1): '' for a product
 * with no days, otherwise whether its sale holds today. A page's key carries
 * it, so the day a sale starts or ends draws that page again.
 */
export const saleState = (product: Pick<Product, 'saleFrom' | 'saleUntil'> | null | undefined, now?: Date): string =>
  // The clock is read only for a sale that has days: asked for every entry of every build, most have none.
  product && (product.saleFrom || product.saleUntil) ? (saleOn(product, now ?? new Date()) ? 'on' : 'off') : '';

/** A product's files as kept: each named by where the shop keeps it, once, with a name to download it under. */
function cleanFiles(raw: unknown, keys: Set<string>): ProductFile[] {
  const out: ProductFile[] = [];
  for (const given of Array.isArray(raw) ? raw : []) {
    if (!isObject(given) || out.length >= MAX_PRODUCT_FILES) continue;
    const id = str(given.id, 40);
    if (!PRODUCT_FILE_ID.test(id) || out.some((f) => f.id === id)) continue;
    const label = fileLabel(given.label) || id;
    const size = Math.max(0, Math.floor(Number(given.size) || 0));
    const variant = typeof given.variant === 'string' && keys.has(given.variant) ? given.variant : '';
    out.push({ id, label, size, variant });
  }
  return out;
}

/** A name a file is downloaded under: no folder, nothing that ends a header, at most 120 characters. */
export const fileLabel = (value: unknown): string =>
  str(value, 400)
    .replace(/[\u0000-\u001f\u007f"\\/]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

/** The files a buyer of one combination is given: the product's own, and those of that combination. */
export const filesFor = (product: Pick<Product, 'files'>, variant: string): ProductFile[] => product.files.filter((f) => !f.variant || f.variant === variant);


/** A product with nothing given yet: what a new entry of a type that sells starts with. */
export const emptyProduct = (): Product => normalizeProduct({});

/** The rate a product is taxed at: its own while the site still names it, otherwise the site's first. */
export const rateFor = (product: Product, rates: readonly number[]): number => (product.vat !== null && rates.includes(product.vat) ? product.vat : (rates[0] ?? 0));

/** Where the stock of a product, or of one combination of it, is kept: `products/mug`, `products/tee#M / Red`. */
export const stockKey = (type: string, slug: string, variant = ''): string => (variant ? `${type}/${slug}#${variant}` : `${type}/${slug}`);

/** What one combination costs, and is sold at: its own price, or the product's. */
export function priceOf(product: Product, variant = '', now: Date = new Date()): { price: number | null; sale: number | null; sku: string } {
  // A sale planned for other days (ADR 0151 d1): only the price holds today.
  if (!saleOn(product, now)) {
    const kept = priceOf({ ...product, saleFrom: undefined, saleUntil: undefined }, variant);
    return { ...kept, sale: null };
  }
  const own = variant ? product.variants[variant] : undefined;
  if (!own) return { price: product.price, sale: product.sale, sku: product.sku };
  const price = own.price ?? product.price;
  // A variant with a price of its own has only its own sale; one without takes the product's.
  const sale = own.price !== null ? own.sale : (own.sale ?? product.sale);
  return { price, sale: sale !== null && price !== null && sale < price ? sale : null, sku: own.sku || product.sku };
}

/**
 * What one combination costs in a currency (ADR 0134 d1): in the main one
 * ({@link priceOf}); in another, the price the owner wrote for it there (the
 * combination's own, then the product's when the combination has no price of
 * its own), otherwise its main price converted at the frozen rate and
 * rounded. Null `currency` is the main one.
 */
export function priceIn(product: Product, variant: string, currency: Pick<ShopCurrency, 'code' | 'rate' | 'rounding'> | null, now: Date = new Date()): { price: number | null; sale: number | null; sku: string } {
  const main = priceOf(product, variant, now);
  if (!currency) return main;
  const own = variant ? product.variants[variant] : undefined;
  const written = own?.prices?.[currency.code] ?? (own?.price == null ? product.prices?.[currency.code] : undefined);
  const converted = convertPrice(main, currency);
  if (!written) return { ...converted, sku: main.sku };
  const price = written.price ?? converted.price;
  // A sale planned for other days (ADR 0151 d1) holds in no currency today.
  const sale = !saleOn(product, now) ? null : written.price !== null ? written.sale : (written.sale ?? converted.sale);
  return { price, sale: sale !== null && price !== null && sale < price ? sale : null, sku: main.sku };
}

/** What one combination weighs, in grams: its own weight, or the product's; 0 when neither is given. */
export const weightFor = (product: Product, variant = ''): number => (variant ? product.variants[variant]?.weight : null) ?? product.weight ?? 0;

/** What a visitor pays for one: the sale price when there is one. */
export const paid = (p: { price: number | null; sale: number | null }): number | null => p.sale ?? p.price;

/** A way an order is delivered (ADR 0065 d6): at a fixed price, free above a sum, or picked up at an address. */
export interface ShippingMethod {
  id: string;
  name: string;
  /** With VAT included, in the smallest unit. */
  price: number;
  /** An order of at least this much is sent free; null for never. */
  free: number | null;
  /** Picked up here: no delivery address is asked for. '' for a method that sends. */
  pickup: string;
  /**
   * Its price in each shipping zone it is offered in (ADR 0134 d4), by the
   * zone's id, with VAT, in the smallest unit. Absent or empty: offered in
   * every zone at {@link ShippingMethod.price}.
   */
  zones?: Record<string, number>;
}

/**
 * Where a shop delivers (ADR 0134 d4): a named list of countries, such as
 * Romania, the EU, or the rest of the world. A country is in the first zone
 * that lists it, otherwise in the zone for the rest of the world, if there is
 * one; a country in no zone is not delivered to.
 */
export interface ShippingZone {
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2 codes. */
  countries: string[];
  /** Every country no other zone lists. At most one zone is this. */
  rest: boolean;
}

/** The most shipping zones a shop keeps. */
export const MAX_ZONES = 10;

/** The countries of the European Union, as ISO 3166-1 alpha-2 codes (Greece is GR here, EL in VAT numbers). */
export const EU_COUNTRIES: readonly string[] = [
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
];

/** The zone a country is in: the first that lists it, else the rest of the world's; null when none is. */
export function zoneOf(zones: readonly ShippingZone[], country: string): ShippingZone | null {
  return zones.find((z) => z.countries.includes(country)) ?? zones.find((z) => z.rest) ?? null;
}

/**
 * The shop's own ways to deliver to a country (ADR 0134 d4), each at its
 * price there. Without zones, all of them, as before; with zones, the ways
 * picked up always, and the ways that send only where they are offered. A
 * country not chosen yet ('') is offered only what is picked up.
 */
export function methodsTo(settings: Pick<ShopSettings, 'shipping' | 'zones'>, country: string): ShippingMethod[] {
  if (!settings.zones.length) return settings.shipping;
  const zone = country ? zoneOf(settings.zones, country) : null;
  const out: ShippingMethod[] = [];
  for (const m of settings.shipping) {
    if (m.pickup) out.push(m);
    else if (!zone) continue;
    else if (!m.zones || !Object.keys(m.zones).length) out.push(m);
    else if (zone.id in m.zones) out.push({ ...m, price: m.zones[zone.id] as number });
  }
  return out;
}

/** Whether a shop sends anything to a country (ADR 0134 d4): always without zones. */
export const deliversTo = (settings: Pick<ShopSettings, 'shipping' | 'zones'>, country: string): boolean =>
  !settings.zones.length || methodsTo(settings, country).some((m) => !m.pickup);

/** Paying by bank transfer (ADR 0065 d6): the account the buyer is told to pay into. */
export interface BankTransfer {
  on: boolean;
  /** Whose the account is: the business's name. */
  holder: string;
  iban: string;
  bank: string;
}

/**
 * The shop's settings (ADR 0065 d4–d7, d10): the switch, VAT, how buyers pay
 * and how orders are delivered, the terms they agree to, and who handles the
 * orders.
 */
export interface ShopSettings {
  /** The one switch of Settings → Shop. */
  on: boolean;
  /** The site charges VAT: the cart and the order show it. */
  vat: boolean;
  rates: number[];
  /** Registered for the One-Stop Shop (ADR 0134 d5): a consumer in another EU country is charged that country's rate. */
  oss: boolean;
  /** A business in another EU country whose VAT number VIES finds valid pays no VAT (reverse charge, ADR 0134 d5). */
  reverse: boolean;
  transfer: BankTransfer;
  /** Cash on delivery. */
  cod: boolean;
  shipping: ShippingMethod[];
  /** Where it delivers (ADR 0134 d4); none: everywhere, each way at its one price. */
  zones: ShippingZone[];
  /** The currencies it sells in besides the main one (ADR 0134 d1), each with its frozen rate. */
  currencies: ShopCurrency[];
  /** The site's terms page, which a buyer agrees to; '' for none yet. */
  terms: string;
  /** Only a visitor signed in buys (when visitor accounts are on). */
  account: boolean;
  /** Editors handle orders too, not the owner alone (ADR 0065 d7). */
  editors: boolean;
  /** Where each new order is told; '' for the owner's own address. */
  notify: string;
  /**
   * Invoices (ADR 0081 d2), made by the owner's invoicing app through an
   * extension: off; asked for by themselves when an order is paid (or sent,
   * when paid on delivery); or only by the button on the order.
   */
  invoices: InvoicesWhen;
  /**
   * Who makes them (ADR 0122 d1): the site itself, numbered by it, in the
   * European format; or the owner's invoicing app, through an extension
   * (ADR 0081).
   */
  maker: InvoiceMaker;
  /** Who sells, as each invoice made by the site names them (ADR 0122 d2), and its numbering (d3). */
  seller: Seller;
  /** How long a buyer's download links work from when they are given, and how many times each file is downloaded (ADR 0126 d4). */
  downloads: { days: number; times: number };
  /** How many months a gift card lasts from when it is made (ADR 0135 d2); 0: it never ends. */
  giftMonths: number;
  /**
   * Carts left behind (ADR 0135 d3, ADR 0153 d3): off until the owner turns it
   * on; up to three e-mails to a buyer who ticked the box, each `hours` after
   * the cart was last changed, later each than the one before, each offering
   * its `coupon` when one is named.
   */
  carts: { on: boolean; mails: CartMail[] };
  /**
   * Stock e-mails (ADR 0135 d4): to the owner once when what is left goes
   * down to `under` (or the product's own number), and to buyers who asked
   * when a product sold out is back.
   */
  stockMails: { low: boolean; under: number; back: boolean };
  /** A heart on each product and a list at `/_/wishlist` (ADR 0135 d5): on unless the owner turns it off. */
  wishlist: boolean;
  /** The e-mail that asks for a review (ADR 0135 d6): off until the owner turns it on; `days` after the order is completed. */
  reviewMail: { on: boolean; days: number };
  /**
   * Text messages (ADR 0153 d2), through the text-message extension that is
   * on, each off until the owner turns it on: to a buyer who ticked the box at
   * checkout when their order is paid, sent (with its tracking number), or
   * ready to collect; and to the owner's own number when an order comes.
   */
  texts: { paid: boolean; sent: boolean; ready: boolean; owner: boolean };
  /** The products offered to Google Shopping (ADR 0165 d1), in a file Google reads: off until the owner turns it on. */
  google: boolean;
}

/** One e-mail of a cart left behind (ADR 0153 d3): how many hours after the cart was last changed, and the coupon it offers ('' for none). */
export interface CartMail {
  hours: number;
  coupon: string;
}
/** A cart left behind is reminded an hour, a day and three days after by default (ADR 0153 d3), a week after at most, three times at most. */
export const CART_MAILS_DEFAULT: readonly CartMail[] = [
  { hours: 1, coupon: '' },
  { hours: 24, coupon: '' },
  { hours: 72, coupon: '' },
];
export const CART_HOURS_MAX = 168;
export const CART_MAILS_MAX = 3;

/**
 * The e-mails of carts left behind as kept: 1 to 3, each 1 to 168 hours, each
 * later than the one before (one at the same hour or earlier is left out).
 * Settings from before ADR 0153 had one e-mail, `hours` (1 to 72) and
 * `coupon` beside `on`: they are read as that one e-mail.
 */
export function cartMailsOf(raw: unknown): CartMail[] {
  if (!isObject(raw)) return CART_MAILS_DEFAULT.map((m) => ({ ...m }));
  if (!Array.isArray(raw.mails)) {
    if (raw.hours === undefined && raw.coupon === undefined) return CART_MAILS_DEFAULT.map((m) => ({ ...m }));
    return [{ hours: whole(raw.hours, 1, 72, 1), coupon: couponCode(raw.coupon) }];
  }
  const out: CartMail[] = [];
  for (const one of raw.mails.slice(0, 10)) {
    if (!isObject(one) || out.length === CART_MAILS_MAX) continue;
    const hours = whole(one.hours, 1, CART_HOURS_MAX, 0);
    if (!hours || hours <= (out.at(-1)?.hours ?? 0)) continue;
    out.push({ hours, coupon: couponCode(one.coupon) });
  }
  return out.length ? out : CART_MAILS_DEFAULT.map((m) => ({ ...m }));
}
/** The owner hears of low stock at 3 left by default (ADR 0135 d4). */
export const LOW_STOCK_DEFAULT = 3;
export const LOW_STOCK_MAX = 100_000;
/** A review is asked for a week after the order is completed by default (ADR 0135 d6), at most three months after. */
export const REVIEW_DAYS_DEFAULT = 7;
export const REVIEW_DAYS_MAX = 90;

/** A gift card lasts 12 months unless the owner says otherwise (ADR 0135 d2), at most 10 years. */
export const GIFT_MONTHS_DEFAULT = 12;
export const GIFT_MONTHS_MAX = 120;

/** What a buyer's links to their files allow at first (ADR 0126 d4): 30 days, 5 downloads of each file. */
export const DOWNLOADS_DEFAULT = { days: 30, times: 5 } as const;
export const DOWNLOAD_DAYS_MAX = 365;
export const DOWNLOAD_TIMES_MAX = 100;

export const INVOICES_WHEN = ['off', 'auto', 'manual'] as const;
export type InvoicesWhen = (typeof INVOICES_WHEN)[number];
export const INVOICE_MAKERS = ['uhlaka', 'app'] as const;
export type InvoiceMaker = (typeof INVOICE_MAKERS)[number];

/**
 * The seller, filled once in Settings → Shop → Invoices (ADR 0122 d2), and
 * how its invoices are numbered (d3). Copied onto each invoice when it is
 * made, so that a later change does not rewrite one already issued.
 */
export interface Seller {
  /** The legal name. */
  name: string;
  street: string;
  town: string;
  region: string;
  postcode: string;
  /** Two letters: `RO`. */
  country: string;
  /** The VAT number, with its country's letters (`RO12345678`); needed when the shop charges VAT. */
  vatId: string;
  /** The company's registration number (`J40/1234/2020`), or the tax code of one not registered for VAT. */
  registration: string;
  /** Where the buyer writes: an invoice in the European format names an electronic address for the seller. */
  email: string;
  phone: string;
  iban: string;
  bank: string;
  /** The words the law of the owner's country asks for, printed at the foot of each invoice. */
  footer: string;
  /** The series of the invoices: letters and digits, `UH`. */
  series: string;
  /** The series of credit notes; '' for the invoices' own. */
  creditSeries: string;
  /** The number the next invoice takes, at least: a shop coming from another app goes on from its last. */
  next: number;
  /** How many digits a number is shown with: 4 gives `UH-0001`. */
  digits: number;
  /** The days a buyer has to pay an invoice not paid yet. */
  dueDays: number;
}

export const SELLER_NONE: Seller = {
  name: '',
  street: '',
  town: '',
  region: '',
  postcode: '',
  country: '',
  vatId: '',
  registration: '',
  email: '',
  phone: '',
  iban: '',
  bank: '',
  footer: '',
  series: 'UH',
  creditSeries: '',
  next: 1,
  digits: 4,
  dueDays: 14,
};

export const MAX_SHIPPING = 10;

export const SHOP_OFF: ShopSettings = {
  on: false,
  vat: true,
  rates: [...DEFAULT_RATES],
  oss: false,
  reverse: false,
  transfer: { on: false, holder: '', iban: '', bank: '' },
  cod: false,
  shipping: [],
  zones: [],
  currencies: [],
  terms: '',
  account: false,
  editors: false,
  notify: '',
  invoices: 'off',
  maker: 'uhlaka',
  seller: SELLER_NONE,
  downloads: { ...DOWNLOADS_DEFAULT },
  giftMonths: GIFT_MONTHS_DEFAULT,
  carts: { on: false, mails: CART_MAILS_DEFAULT.map((m) => ({ ...m })) },
  stockMails: { low: false, under: LOW_STOCK_DEFAULT, back: false },
  wishlist: true,
  reviewMail: { on: false, days: REVIEW_DAYS_DEFAULT },
  texts: { paid: false, sent: false, ready: false, owner: false },
  google: false,
};

/** An IBAN as people type it, in groups or not: `RO49 AAAA 1B31…` → `RO49AAAA1B31…`; '' for what is not one. */
export function ibanOf(value: unknown): string {
  const typed = str(value, 60).replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(typed)) return '';
  // The check digits: the country and digits moved to the end, read as a number, leave 1 over 97.
  const moved = `${typed.slice(4)}${typed.slice(0, 4)}`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const digit of moved) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1 ? typed : '';
}

/** A link to a page of the site, or to an address on the web: nothing a link could run. */
export const pageLink = (value: unknown): string => {
  const typed = str(value, 500).trim();
  return /^(\/(?!\/)|https?:\/\/)[^\s"<>]*$/.test(typed) ? typed : '';
};

const line = (value: unknown, max: number): string => str(value, max).replace(/\s+/g, ' ').trim();

function cleanZones(input: unknown): ShippingZone[] {
  const out: ShippingZone[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.length >= MAX_ZONES) continue;
    const name = line(raw.name, 80);
    if (!name) continue;
    let id = /^[a-z0-9-]{1,40}$/.test(String(raw.id ?? '')) ? String(raw.id) : '';
    if (!id || out.some((z) => z.id === id)) {
      let n = out.length + 1;
      while (out.some((z) => z.id === `z${n}`)) n++;
      id = `z${n}`;
    }
    const countries = [...new Set((Array.isArray(raw.countries) ? raw.countries : []).map(countryOf).filter(Boolean))];
    // Only one zone is the rest of the world: the first that says so.
    const rest = raw.rest === true && !out.some((z) => z.rest);
    if (!countries.length && !rest) continue;
    out.push({ id, name, countries, rest });
  }
  return out;
}

/** A way's prices by zone, kept only for zones there are. */
function cleanZonePrices(input: unknown, zones: readonly ShippingZone[]): Record<string, number> | undefined {
  if (!isObject(input) || !zones.length) return undefined;
  const out: Record<string, number> = {};
  for (const z of zones) {
    const price = moneyOf(input[z.id]);
    if (price !== null) out[z.id] = price;
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanShipping(input: unknown, zones: readonly ShippingZone[] = []): ShippingMethod[] {
  const out: ShippingMethod[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.length >= MAX_SHIPPING) continue;
    const name = line(raw.name, 80);
    if (!name) continue;
    let id = /^[a-z0-9-]{1,40}$/.test(String(raw.id ?? '')) ? String(raw.id) : '';
    if (!id || out.some((m) => m.id === id)) {
      let n = out.length + 1;
      while (out.some((m) => m.id === `m${n}`)) n++;
      id = `m${n}`;
    }
    const free = moneyOf(raw.free);
    const pickup = line(raw.pickup, 300);
    const prices = pickup ? undefined : cleanZonePrices(raw.zones, zones);
    out.push({ id, name, price: moneyOf(raw.price) ?? 0, free: free && free > 0 ? free : null, pickup, ...(prices ? { zones: prices } : {}) });
  }
  return out;
}

export function normalizeShopSettings(input: unknown): ShopSettings {
  const raw = isObject(input) ? input : {};
  const transfer = isObject(raw.transfer) ? raw.transfer : {};
  const iban = ibanOf(transfer.iban);
  const notify = line(raw.notify, 254).toLowerCase();
  const zones = cleanZones(raw.zones);
  const invoices: InvoicesWhen = (INVOICES_WHEN as readonly unknown[]).includes(raw.invoices) ? (raw.invoices as InvoicesWhen) : 'off';
  return {
    on: raw.on === true,
    vat: raw.vat !== false,
    rates: normalizeRates(raw.rates),
    oss: raw.oss === true,
    reverse: raw.reverse === true,
    // Without an account to pay into, there is no paying by transfer.
    transfer: { on: transfer.on === true && iban !== '', holder: line(transfer.holder, 120), iban, bank: line(transfer.bank, 120) },
    cod: raw.cod === true,
    shipping: cleanShipping(raw.shipping, zones),
    zones,
    currencies: cleanCurrencies(raw.currencies),
    terms: pageLink(raw.terms),
    account: raw.account === true,
    editors: raw.editors === true,
    notify: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(notify) ? notify : '',
    invoices,
    // A shop whose invoices were on before Uhlaka made them (ADR 0081) keeps its app: they were the app's.
    maker: (INVOICE_MAKERS as readonly unknown[]).includes(raw.maker) ? (raw.maker as InvoiceMaker) : invoices === 'off' ? 'uhlaka' : 'app',
    seller: normalizeSeller(raw.seller),
    downloads: {
      days: whole(isObject(raw.downloads) ? raw.downloads.days : undefined, 1, DOWNLOAD_DAYS_MAX, DOWNLOADS_DEFAULT.days),
      times: whole(isObject(raw.downloads) ? raw.downloads.times : undefined, 1, DOWNLOAD_TIMES_MAX, DOWNLOADS_DEFAULT.times),
    },
    giftMonths: whole(raw.giftMonths, 0, GIFT_MONTHS_MAX, GIFT_MONTHS_DEFAULT),
    carts: {
      on: isObject(raw.carts) && raw.carts.on === true,
      mails: cartMailsOf(raw.carts),
    },
    stockMails: {
      low: isObject(raw.stockMails) && raw.stockMails.low === true,
      under: whole(isObject(raw.stockMails) ? raw.stockMails.under : undefined, 0, LOW_STOCK_MAX, LOW_STOCK_DEFAULT),
      back: isObject(raw.stockMails) && raw.stockMails.back === true,
    },
    wishlist: raw.wishlist !== false,
    reviewMail: {
      on: isObject(raw.reviewMail) && raw.reviewMail.on === true,
      days: whole(isObject(raw.reviewMail) ? raw.reviewMail.days : undefined, 1, REVIEW_DAYS_MAX, REVIEW_DAYS_DEFAULT),
    },
    texts: {
      paid: isObject(raw.texts) && raw.texts.paid === true,
      sent: isObject(raw.texts) && raw.texts.sent === true,
      ready: isObject(raw.texts) && raw.texts.ready === true,
      owner: isObject(raw.texts) && raw.texts.owner === true,
    },
    google: raw.google === true,
  };
}

/** A series as an invoice may carry it: letters, digits and a dash, at most 12. */
const seriesOf = (value: unknown, fallback: string): string => {
  const typed = str(value, 40).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
  return typed || fallback;
};
const whole = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

/** The seller as kept: each field cleaned, the country a code, the numbering in bounds. */
export function normalizeSeller(input: unknown): Seller {
  const raw = isObject(input) ? input : {};
  const email = line(raw.email, 254).toLowerCase();
  return {
    name: line(raw.name, 200),
    street: line(raw.street, 200),
    town: line(raw.town, 100),
    region: line(raw.region, 100),
    postcode: line(raw.postcode, 20),
    country: countryOf(raw.country),
    vatId: str(raw.vatId, 40).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
    registration: line(raw.registration, 60),
    email: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : '',
    phone: line(raw.phone, 40),
    iban: ibanOf(raw.iban),
    bank: line(raw.bank, 120),
    footer: str(raw.footer, 600).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
    series: seriesOf(raw.series, SELLER_NONE.series),
    creditSeries: str(raw.creditSeries, 40).trim() ? seriesOf(raw.creditSeries, '') : '',
    next: whole(raw.next, 1, 999_999_999, 1),
    digits: whole(raw.digits, 1, 9, SELLER_NONE.digits),
    dueDays: whole(raw.dueDays, 0, 365, SELLER_NONE.dueDays),
  };
}

/**
 * What the seller still lacks before the site may make an invoice
 * (ADR 0122 d2): the legal name, the address, the country and an e-mail,
 * and, when the shop charges VAT, the VAT number. Empty: ready.
 */
export function sellerMissing(seller: Seller, vat: boolean): (keyof Seller)[] {
  const missing: (keyof Seller)[] = [];
  for (const key of ['name', 'street', 'town', 'country', 'email'] as const) if (!seller[key]) missing.push(key);
  if (vat && !seller.vatId) missing.push('vatId');
  return missing;
}

/** An invoice's number as printed: the series, a dash, the number with its digits. */
export const invoiceNumber = (series: string, seq: number, digits: number): string => `${series}-${String(seq).padStart(digits, '0')}`;

/** What a shipping method costs an order of this much: nothing above its sum, or when picked up for free. */
export const shippingCost = (method: ShippingMethod, subtotal: number): number => (method.free !== null && subtotal >= method.free ? 0 : method.price);

/** The states of an order (ADR 0065 d7), in the order an order usually goes through them. */
export const ORDER_STATES = ['waiting', 'paid', 'preparing', 'sent', 'completed', 'cancelled', 'refunded'] as const;
export type OrderState = (typeof ORDER_STATES)[number];

/** A cancelled order has given its stock back and is not taken up again; a refunded one is over. */
export const isFinal = (state: OrderState): boolean => state === 'cancelled' || state === 'refunded';

/** The VAT inside a sum that includes it, at a rate: 121 at 21% holds 21. */
export const vatIn = (gross: number, rate: number): number => (rate > 0 ? Math.round((gross * rate) / (100 + rate)) : 0);

/**
 * What a page is drawn with while the shop is on (ADR 0065 d3): the currency,
 * whether VAT is said, and what was left of each product counted when the
 * site was built. Filled in to draw, never kept.
 */
export interface ShopShown {
  /** The main currency. */
  currency: string;
  /** The others it sells in (ADR 0134 d1): a price is drawn in each, and the page's script shows the buyer's. Absent: none. */
  currencies?: ShopCurrency[];
  vat: boolean;
  /** By {@link stockKey}: only products whose stock is counted. Absent: none left. */
  stock: Record<string, number>;
  /** What buyers said of each product, by `type/slug` (ADR 0126 d1): only what the owner approved; absent, none. */
  reviews?: Record<string, ProductReviews>;
  /** A heart on each product, kept in the visitor's wishlist (ADR 0135 d5). Absent: none. */
  wishlist?: true;
  /** A product sold out offers "E-mail me when it's back" (ADR 0135 d4). Absent: it does not. */
  back?: true;
  /** The products are offered to Google Shopping (ADR 0165): what delivery costs, and the country it is in without zones ('' for not known). Absent: they are not. */
  google?: Pick<ShopSettings, 'shipping' | 'zones'> & { country: string };
}

/** A review as a product's page shows it (ADR 0126 d1). */
export interface ShownReview {
  id: string;
  name: string;
  /** From 1 to 5. */
  stars: number;
  body: string;
  at: string;
  /** The shop's answer, shown under it; '' for none. */
  answer: string;
  /** Its pictures (ADR 0135 d7), each at its own address on the site; absent, none. */
  pictures?: string[];
}

/** What a product's page says of its reviews: how many, their average, and the newest of them. */
export interface ProductReviews {
  count: number;
  /** One decimal: 4.5. */
  average: number;
  list: ShownReview[];
}

/** The most reviews a product's page shows, the newest first; its count and average are of all of them. */
export const REVIEWS_SHOWN = 50;
/** The most a review says, and its answer. */
export const REVIEW_MAX = 3000;


/** Whether one combination of a product can be bought, as the site was built. */
export function inStock(shop: ShopShown, product: Product, key: string): boolean {
  return !product.counted || product.backorders === true || (shop.stock[key] ?? 0) > 0;
}

/** Whether one combination is bought on backorder now (ADR 0151 d2): counted, none left, and the owner lets it be ordered. */
export function onBackorder(shop: ShopShown, product: Product, key: string): boolean {
  return product.counted && product.backorders === true && (shop.stock[key] ?? 0) <= 0;
}

/**
 * How a coupon takes off (ADR 0065 d8): a percentage of the products, or a
 * sum; or (ADR 0154 d1) `items`, the cheapest pieces bought made cheaper by
 * a percentage: "buy one, get one free", "three for two", "the cheapest half
 * price".
 */
export const COUPON_KINDS = ['percent', 'amount', 'items'] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];
/** The longest code a coupon has. */
export const COUPON_CODE_MAX = 40;
/** The most coupons a shop keeps at once: more is a campaign for an extension. */
export const MAX_COUPONS = 500;

/**
 * A coupon (ADR 0065 d8): a code a buyer types in the cart, that takes a
 * percentage or a sum off the products (never off delivery), until a day, a
 * number of times, from a smallest order. One coupon an order.
 */
export interface Coupon {
  /** What the buyer types, in capitals: `SUMMER-10`. Letters, digits, `-` and `_`. */
  code: string;
  kind: CouponKind;
  /** A percentage from 1 to 100 for `percent`; a sum in the smallest unit for `amount`. */
  value: number;
  /** The last day it is taken (`2026-12-31`, by the site's clock, UTC); '' for no end. */
  ends: string;
  /** How many orders may use it; null for no limit. */
  uses: number | null;
  /** How many orders have used it: kept by the shop, never typed. Cancelling an order gives its use back. */
  used: number;
  /** The smallest sum of products it is taken from, in the smallest unit; null for any. */
  minimum: number | null;
  /**
   * Only these products are taken off (ADR 0151 d3), by `type/slug`; with
   * {@link Coupon.categories}, a product in either. Absent: every product.
   */
  products?: string[];
  /** Only products in these categories (ADR 0151 d3), by their name in the main language. Absent: any. */
  categories?: string[];
  /** Only for these buyers (ADR 0151 d3): an address, or `@example.com` for any address there. Absent: anyone. */
  emails?: string[];
  /** Delivery is free with it (ADR 0151 d3), whatever way is chosen; it may take nothing else off. */
  free?: true;
  /** A renewal of what it was bought with is taken off too (ADR 0151 d5), while the coupon has not ended. */
  renewals?: true;
  /** These products are never taken off (ADR 0154 d1), by `type/slug`, whatever else names them. */
  notProducts?: string[];
  /** Products in these categories are never taken off (ADR 0154 d1). */
  notCategories?: string[];
  /** A product on sale now is not taken off (ADR 0154 d1). */
  notSale?: true;
  /** How many orders one buyer may use it on (ADR 0154 d1), by address or account; absent: as many as {@link Coupon.uses} allows. */
  perBuyer?: number;
  /**
   * For `items` (ADR 0154 d1): for every `buy` pieces bought, `get` more are
   * made cheaper by `value` percent, the cheapest pieces of those it takes
   * off. `buy` 0 makes the cheapest `get` pieces cheaper once.
   */
  buy?: number;
  get?: number;
  /** For `items`: the offer is given once an order, not for every `buy` + `get` pieces. */
  once?: true;
}

/** The most products, categories or addresses a coupon names (ADR 0151 d3). */
export const COUPON_LIST_MAX = 100;

/** A coupon's code as people type it: ` summer-10 ` → `SUMMER-10`; '' for what is not one. */
export function couponCode(value: unknown): string {
  const typed = str(value, COUPON_CODE_MAX + 20).trim().toUpperCase();
  return /^[A-Z0-9_-]+$/.test(typed) && typed.length <= COUPON_CODE_MAX ? typed : '';
}

/** Untrusted input as a coupon, or null when it is not one: no code, or nothing taken off. */
export function normalizeCoupon(input: unknown): Coupon | null {
  const raw = isObject(input) ? input : {};
  const code = couponCode(raw.code);
  const kind: CouponKind = raw.kind === 'amount' ? 'amount' : raw.kind === 'items' ? 'items' : 'percent';
  const percent = typeof raw.value === 'number' ? raw.value : typeof raw.value === 'string' ? Number(raw.value.trim()) : Number.NaN;
  // Pieces made cheaper (ADR 0154 d1) are free when no percentage is given.
  const value = kind === 'amount' ? moneyOf(raw.value) : Number.isInteger(percent) && percent >= 1 && percent <= 100 ? percent : kind === 'items' && (raw.value === undefined || raw.value === null || raw.value === '') ? 100 : null;
  const free = raw.free === true;
  // A coupon that only makes delivery free takes nothing else off (ADR 0151 d3).
  if (!code || (!value && !free)) return null;
  const ends = typeof raw.ends === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.ends) && !Number.isNaN(Date.parse(raw.ends)) ? raw.ends : '';
  const count = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.trim()) : Number.NaN;
    return Number.isInteger(n) && n >= 0 ? Math.min(n, 1_000_000_000) : null;
  };
  const uses = count(raw.uses);
  const minimum = moneyOf(raw.minimum);
  const listOf = (v: unknown, clean: (x: string) => string): string[] => [...new Set((Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,]+/) : []).map((x) => clean(str(x, 300))).filter(Boolean))].slice(0, COUPON_LIST_MAX);
  const products = listOf(raw.products, (x) => (/^[a-z0-9][a-z0-9-]{0,59}\/[a-z0-9][a-z0-9/-]{0,199}$/.test(x.trim()) ? x.trim() : ''));
  const categories = listOf(raw.categories, (x) => x.trim().slice(0, 80));
  const emails = listOf(raw.emails, (x) => {
    const typed = x.trim().toLowerCase();
    return /^[^\s@]*@[^\s@]+\.[^\s@]+$/.test(typed) && typed.length <= 254 ? typed : '';
  });
  const notProducts = listOf(raw.notProducts, (x) => (/^[a-z0-9][a-z0-9-]{0,59}\/[a-z0-9][a-z0-9/-]{0,199}$/.test(x.trim()) ? x.trim() : ''));
  const notCategories = listOf(raw.notCategories, (x) => x.trim().slice(0, 80));
  const perBuyer = count(raw.perBuyer);
  const pieces = (v: unknown, least: number): number => {
    const n = count(v);
    return n === null ? least : Math.max(least, Math.min(n, COUPON_PIECES_MAX));
  };
  const buy = kind === 'items' ? pieces(raw.buy, 0) : 0;
  const get = kind === 'items' ? pieces(raw.get, 1) : 0;
  return {
    code,
    kind,
    value: value ?? 0,
    ends,
    uses: uses === 0 ? null : uses,
    used: count(raw.used) ?? 0,
    minimum: minimum ? minimum : null,
    ...(products.length ? { products } : {}),
    ...(categories.length ? { categories } : {}),
    ...(emails.length ? { emails } : {}),
    ...(free ? { free: true as const } : {}),
    ...(raw.renewals === true ? { renewals: true as const } : {}),
    ...(notProducts.length ? { notProducts } : {}),
    ...(notCategories.length ? { notCategories } : {}),
    ...(raw.notSale === true ? { notSale: true as const } : {}),
    ...(perBuyer ? { perBuyer } : {}),
    ...(kind === 'items' ? { buy, get, ...(raw.once === true || buy === 0 ? { once: true as const } : {}) } : {}),
  };
}

/** The most pieces a coupon of `items` counts to buy or to make cheaper (ADR 0154 d1). */
export const COUPON_PIECES_MAX = 99;

/**
 * Whether a coupon takes off one product (ADR 0151 d3): every product when it
 * names none; otherwise one it names, or one in a category it names.
 */
export function couponTakes(coupon: Pick<Coupon, 'products' | 'categories'> & Partial<Pick<Coupon, 'notProducts' | 'notCategories' | 'notSale'>>, product: string, categories: readonly string[], onSale = false): boolean {
  const lower = (list: readonly string[] | undefined): Set<string> => new Set((list ?? []).map((c) => c.toLowerCase()));
  // What it never takes off (ADR 0154 d1) wins over what it names.
  if (coupon.notSale && onSale) return false;
  if (coupon.notProducts?.includes(product)) return false;
  const kept = lower(coupon.notCategories);
  if (categories.some((c) => kept.has(c.toLowerCase()))) return false;
  if (!coupon.products?.length && !coupon.categories?.length) return true;
  if (coupon.products?.includes(product)) return true;
  const wanted = lower(coupon.categories);
  return categories.some((c) => wanted.has(c.toLowerCase()));
}

/** Whether a coupon takes off only some lines (ADR 0151 d3, ADR 0154 d1): it names products or categories, or some it never takes. */
export const couponLimited = (coupon: Partial<Pick<Coupon, 'products' | 'categories' | 'notProducts' | 'notCategories' | 'notSale'>>): boolean =>
  !!(coupon.products?.length || coupon.categories?.length || coupon.notProducts?.length || coupon.notCategories?.length || coupon.notSale);

/**
 * What a coupon of `items` takes off each line (ADR 0154 d1): the pieces of
 * the lines it takes, cheapest first; for every `buy` + `get` of them (once,
 * when `once`) the `get` cheapest are made cheaper by `value` percent.
 * Returns a sum for each line, in the order given.
 */
export function couponPieces(coupon: Pick<Coupon, 'value'> & Partial<Pick<Coupon, 'buy' | 'get' | 'once'>>, lines: readonly { price: number; quantity: number }[]): number[] {
  const buy = coupon.buy ?? 0;
  const get = Math.max(1, coupon.get ?? 1);
  const pieces: { line: number; price: number }[] = [];
  lines.forEach((l, line) => {
    for (let i = 0; i < Math.min(l.quantity, 1000); i++) pieces.push({ line, price: l.price });
  });
  const groups = buy === 0 ? (pieces.length ? 1 : 0) : Math.floor(pieces.length / (buy + get));
  const cheaper = Math.min(pieces.length, (coupon.once ? Math.min(groups, 1) : groups) * get);
  pieces.sort((a, b) => a.price - b.price);
  const off = lines.map(() => 0);
  for (const p of pieces.slice(0, cheaper)) off[p.line] = (off[p.line] ?? 0) + Math.round((p.price * coupon.value) / 100);
  return off;
}

/** Whether a coupon is for this buyer (ADR 0151 d3): anyone when it names no address; otherwise their address, or its domain. */
export function couponFor(coupon: Pick<Coupon, 'emails'>, email: string): boolean {
  if (!coupon.emails?.length) return true;
  const address = email.trim().toLowerCase();
  if (!address) return false;
  const domain = address.slice(address.lastIndexOf('@'));
  return coupon.emails.some((e) => e === address || (e.startsWith('@') && e === domain));
}

/** Why a coupon is not taken from products of this much, on this day: `ended`, `used` up, under its `minimum`; null when it is. */
export function couponProblem(coupon: Coupon, subtotal: number, now = new Date()): 'ended' | 'used' | 'minimum' | null {
  if (coupon.ends && coupon.ends < now.toISOString().slice(0, 10)) return 'ended';
  if (coupon.uses !== null && coupon.used >= coupon.uses) return 'used';
  if (coupon.minimum !== null && subtotal < coupon.minimum) return 'minimum';
  return null;
}

/** What a coupon takes off products of this much: never more than they cost. A coupon of `items` counts pieces, not sums ({@link couponPieces}). */
export const couponOff = (coupon: Pick<Coupon, 'kind' | 'value'>, subtotal: number): number =>
  coupon.kind === 'items' ? 0 : Math.max(0, Math.min(subtotal, coupon.kind === 'percent' ? Math.round((subtotal * coupon.value) / 100) : coupon.value));

/**
 * A buyer's address as told apart from another's (ADR 0154 d3): in small
 * letters, without what follows a `+` before the `@`, and, at Gmail, without
 * dots, which Gmail ignores. Two addresses that reach one mailbox give one.
 */
export function sameMailbox(email: string): string {
  const typed = email.trim().toLowerCase();
  const at = typed.lastIndexOf('@');
  if (at < 1) return typed;
  let local = typed.slice(0, at).replace(/\+.*$/, '');
  let domain = typed.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

/** A phone number as told apart from another's (ADR 0154 d3): its digits, the last nine, so `+40 722 …` and `0722 …` are one; '' for fewer than six. */
export function samePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length < 6 ? '' : digits.slice(-9);
}

/**
 * What a product's card and the bar that keeps "Add to cart" in view say of
 * its price (ADR 0085 d8): the lowest a combination costs, and whether they
 * differ; the old price when the one shown is on sale; whether any is left.
 * Null when it cannot be bought (no price).
 */
export function shownPrice(shop: ShopShown, product: Product, type: string, slug: string, currency: Pick<ShopCurrency, 'code' | 'rate' | 'rounding'> | null = null): { price: number; sale: number | null; from: boolean; left: boolean } | null {
  if (!product.options.length) {
    const own = priceIn(product, '', currency);
    return own.price === null ? null : { price: own.price, sale: own.sale, from: false, left: inStock(shop, product, stockKey(type, slug)) };
  }
  const offered = combinations(product.options)
    .map((key) => ({ ...priceIn(product, key, currency), left: inStock(shop, product, stockKey(type, slug, key)) }))
    .filter((c): c is { price: number; sale: number | null; sku: string; left: boolean } => c.price !== null);
  if (!offered.length) return null;
  const cheapest = offered.reduce((a, b) => ((paid(b) as number) < (paid(a) as number) ? b : a));
  return { price: cheapest.price, sale: cheapest.sale, from: new Set(offered.map((c) => paid(c))).size > 1, left: offered.some((c) => c.left) };
}

/** The most months between two payments of a product that renews (ADR 0112 d1): three years. */
export const MAX_RENEW_MONTHS = 36;

/**
 * Every how many months an entry, sold, is bought again (ADR 0112 d1): the
 * whole number of its type's field a trait marks as renewing, from 1 to
 * {@link MAX_RENEW_MONTHS}; null for a product bought once.
 */
export function renewsOf(type: Pick<ContentType, 'fields'>, fields: Record<string, unknown> | undefined): number | null {
  return renewalOf(type, fields)?.every ?? null;
}

/** The most weeks between two payments of a product that renews by the week (ADR 0151 d4): a year. */
export const MAX_RENEW_WEEKS = 52;
/** The most days a product that renews is free first (ADR 0151 d4). */
export const MAX_TRIAL_DAYS = 90;

/** How a product renews (ADR 0112 d1, ADR 0151 d4): every so many months or weeks, after so many days free (0 for none). */
export interface Renewal {
  every: number;
  unit: 'months' | 'weeks';
  trial: number;
}

/**
 * How an entry, sold, is bought again (ADR 0151 d4): the number its type's
 * field marked `renews` holds, counted in months, or in weeks when the
 * field marked `renewsIn` holds its second option; and the days free that
 * the field marked `trial` holds. Null for a product bought once.
 */
export function renewalOf(type: Pick<ContentType, 'fields'>, fields: Record<string, unknown> | undefined): Renewal | null {
  const whole = (raw: unknown): number => (typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw.trim()) : Number.NaN);
  const field = type.fields.find((f) => f.renews && f.kind === 'number');
  const every = whole(field ? fields?.[field.key] : undefined);
  const by = type.fields.find((f) => f.renewsIn && f.kind === 'choice');
  const unit: Renewal['unit'] = by && by.options?.length === 2 && fields?.[by.key] === by.options[1] ? 'weeks' : 'months';
  if (!Number.isInteger(every) || every < 1 || every > (unit === 'weeks' ? MAX_RENEW_WEEKS : MAX_RENEW_MONTHS)) return null;
  const free = type.fields.find((f) => f.trial && f.kind === 'number');
  const days = whole(free ? fields?.[free.key] : undefined);
  return { every, unit, trial: Number.isInteger(days) && days >= 1 && days <= MAX_TRIAL_DAYS ? days : 0 };
}

/** Each currency a page draws prices in (ADR 0134 d3): the main one (null: no conversion), then the others. */
export const drawnCurrencies = (shop: Pick<ShopShown, 'currency' | 'currencies'>): { code: string; currency: ShopCurrency | null }[] => [
  { code: shop.currency, currency: null },
  ...(shop.currencies ?? []).filter((c) => c.code !== shop.currency).map((c) => ({ code: c.code, currency: c })),
];
