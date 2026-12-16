/**
 * The shop in more than one currency (ADR 0134 d1–d3). The shop keeps every
 * price in its main currency (the business's, `site.business.currency`); it
 * may add others, each with a rate frozen when it is added and a way to round.
 * A price in another currency is the owner's own, when they wrote one, or the
 * main price converted at that frozen rate and rounded. Nothing moves by
 * itself: the rate changes only when the owner asks for today's.
 *
 * Every sum is kept in hundredths of its currency, whatever the currency, as
 * the rest of the shop keeps them; a currency without minor units (the yen)
 * is converted to whole units.
 */
import { NAME } from './name.ts';
import { isObject, str } from './util.ts';

/** The cookie that keeps the currency a buyer chose with the switcher (ADR 0134 d3): its code, nothing else. */
export const CURRENCY_COOKIE = `${NAME}_currency`;

/** The most currencies a shop sells in besides its main one. */
export const MAX_CURRENCIES = 10;

/** How a converted price is rounded: to the cent, to a whole unit, or to end in .99. */
export const ROUNDINGS = ['none', 'whole', '99'] as const;
export type Rounding = (typeof ROUNDINGS)[number];

/** Where a rate came from: the European Central Bank, Romania's central bank, or the owner. */
export const RATE_SOURCES = ['ecb', 'bnr', 'typed'] as const;
export type RateSource = (typeof RATE_SOURCES)[number];

/** A currency the shop sells in besides its main one (ADR 0134 d1). */
export interface ShopCurrency {
  /** ISO 4217: `EUR`. */
  code: string;
  /** How much of it one unit of the main currency is: 1 RON = 0.2010 EUR gives 0.201. Frozen until the owner asks for today's. */
  rate: number;
  rounding: Rounding;
  source: RateSource;
  /** The day the rate is of, `YYYY-MM-DD`; '' for one the owner typed. */
  day: string;
}

/** A price in one currency, written by the owner (ADR 0134 d1): the price and the sale price, in hundredths. */
export interface CurrencyPrice {
  price: number | null;
  sale: number | null;
}

/** The currencies the program knows, as ISO 4217 codes, where the runtime can list them. */
const KNOWN: ReadonlySet<string> | null = (() => {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('currency');
    return list?.length ? new Set(list) : null;
  } catch {
    return null;
  }
})();

/** Every currency a shop may add (ADR 0134, question 4: any of ISO 4217), in the order of their codes. */
export const allCurrencies = (): string[] => (KNOWN ? [...KNOWN].sort() : ['BGN', 'CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'HUF', 'NOK', 'PLN', 'RON', 'SEK', 'USD']);

/** A currency's code as typed (` eur `) or kept: `EUR`; '' for what is not one. */
export function currencyCode(value: unknown): string {
  const code = str(value, 10).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return '';
  return !KNOWN || KNOWN.has(code) ? code : '';
}

/** How many decimals a currency is paid in: 2 for most, 0 for the yen. */
export function minorDigits(code: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** A currency's name in a language: `euro`, `leu românesc`; the code when it has none. */
export function currencyName(code: string, language: string): string {
  try {
    return new Intl.DisplayNames([language || 'en'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** A rate as typed (`0,2010`) or kept: a positive number with at most six significant decimals; null for none. */
export function rateValue(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim().replace(/\s/g, '').replace(',', '.')) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 1e9) return null;
  return Number(n.toPrecision(6));
}

/** The currencies a shop sells in besides its main one, as kept: each once, with a rate, at most {@link MAX_CURRENCIES}. */
export function cleanCurrencies(input: unknown): ShopCurrency[] {
  const out: ShopCurrency[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.length >= MAX_CURRENCIES) continue;
    const code = currencyCode(raw.code);
    const rate = rateValue(raw.rate);
    if (!code || rate === null || out.some((c) => c.code === code)) continue;
    const rounding: Rounding = (ROUNDINGS as readonly unknown[]).includes(raw.rounding) ? (raw.rounding as Rounding) : 'none';
    const source: RateSource = (RATE_SOURCES as readonly unknown[]).includes(raw.source) ? (raw.source as RateSource) : 'typed';
    const day = source !== 'typed' && typeof raw.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) ? raw.day : '';
    out.push({ code, rate, rounding, source, day });
  }
  return out;
}

/** The owner's prices in other currencies (`{ EUR: { price, sale } }`), each with a price or a sale; at most {@link MAX_CURRENCIES} + 2. */
export function cleanCurrencyPrices(input: unknown, moneyOf: (value: unknown) => number | null): Record<string, CurrencyPrice> | undefined {
  if (!isObject(input)) return undefined;
  const out: Record<string, CurrencyPrice> = {};
  for (const [key, given] of Object.entries(input)) {
    const code = currencyCode(key);
    if (!code || !isObject(given) || Object.keys(out).length >= MAX_CURRENCIES + 2) continue;
    const price = moneyOf(given.price);
    const sale = moneyOf(given.sale);
    if (price === null && sale === null) continue;
    out[code] = { price, sale: sale !== null && (price === null || sale < price) ? sale : null };
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * A sum in the main currency in another, at its rate, rounded the owner's
 * way: to the cent, to a whole unit, or to end in .99 (49.30 → 49.99); a
 * currency without minor units is always whole.
 */
export function convert(amount: number, currency: Pick<ShopCurrency, 'code' | 'rate' | 'rounding'>): number {
  const exact = amount * currency.rate;
  const whole = minorDigits(currency.code) === 0;
  if (currency.rounding === '99' && !whole) return Math.max(99, Math.ceil(Math.round(exact) / 100) * 100 - 1);
  if (currency.rounding !== 'none' || whole) return Math.max(0, Math.round(exact / 100) * 100);
  return Math.max(0, Math.round(exact));
}

/** A price and a sale price in another currency: converted each, the sale kept only while it is still below the price. */
export function convertPrice(p: CurrencyPrice, currency: Pick<ShopCurrency, 'code' | 'rate' | 'rounding'>): CurrencyPrice {
  const price = p.price === null ? null : convert(p.price, currency);
  const sale = p.sale === null ? null : convert(p.sale, currency);
  return { price, sale: sale !== null && price !== null && sale < price ? sale : null };
}

/** The rates the site read last (ADR 0134 d2), kept in `meta` as `shop:rates`: never read at a visitor's request. */
export interface KeptRates {
  /** When they were last read, and last tried. */
  at: string;
  tried: string;
  /** The ECB's: how much of each currency one euro is. */
  ecb?: { day: string; rates: Record<string, number> };
  /** BNR's: how many lei one unit of each currency is. */
  bnr?: { day: string; rates: Record<string, number> };
}

/** Kept rates as read back: what is not a rate is left out. */
export function normalizeKeptRates(input: unknown): KeptRates {
  const raw = isObject(input) ? input : {};
  const table = (given: unknown): { day: string; rates: Record<string, number> } | undefined => {
    if (!isObject(given) || typeof given.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(given.day) || !isObject(given.rates)) return undefined;
    const rates: Record<string, number> = {};
    for (const [code, value] of Object.entries(given.rates)) {
      const rate = rateValue(value);
      if (/^[A-Z]{3}$/.test(code) && rate !== null) rates[code] = rate;
    }
    return Object.keys(rates).length ? { day: given.day, rates } : undefined;
  };
  const ecb = table(raw.ecb);
  const bnr = table(raw.bnr);
  return { at: typeof raw.at === 'string' ? raw.at : '', tried: typeof raw.tried === 'string' ? raw.tried : '', ...(ecb ? { ecb } : {}), ...(bnr ? { bnr } : {}) };
}

/**
 * Today's rate from one currency to another (ADR 0134 d2): how much of `to`
 * one unit of `from` is. BNR's when either is the leu and BNR lists the
 * other (Romanian invoices name BNR's rate), otherwise the ECB's, crossed
 * through the euro; null when neither lists both.
 */
export function rateBetween(rates: KeptRates, from: string, to: string): { rate: number; source: 'ecb' | 'bnr'; day: string } | null {
  if (from === to) return { rate: 1, source: 'ecb', day: rates.ecb?.day ?? '' };
  const bnr = rates.bnr;
  if (bnr && (from === 'RON' || to === 'RON')) {
    const lei = (code: string): number | undefined => (code === 'RON' ? 1 : bnr.rates[code]);
    const a = lei(from);
    const b = lei(to);
    if (a && b) return { rate: Number((a / b).toPrecision(6)), source: 'bnr', day: bnr.day };
  }
  const ecb = rates.ecb;
  if (ecb) {
    const perEuro = (code: string): number | undefined => (code === 'EUR' ? 1 : ecb.rates[code]);
    const a = perEuro(from);
    const b = perEuro(to);
    if (a && b) return { rate: Number((b / a).toPrecision(6)), source: 'ecb', day: ecb.day };
  }
  return null;
}

/** The ECB's daily rates (`eurofxref-daily.xml`): how much of each currency one euro is; null for what is not that file. */
export function ecbRatesOf(xml: string): { day: string; rates: Record<string, number> } | null {
  const day = /<Cube\s+time=["'](\d{4}-\d{2}-\d{2})["']/.exec(xml)?.[1];
  if (!day) return null;
  const rates: Record<string, number> = {};
  for (const m of xml.matchAll(/<Cube\s+currency=["']([A-Z]{3})["']\s+rate=["']([\d.]+)["']\s*\/>/g)) {
    const rate = rateValue(m[2]);
    if (rate !== null) rates[m[1] as string] = rate;
  }
  return Object.keys(rates).length ? { day, rates } : null;
}

/** BNR's daily rates (`nbrfxrates.xml`): how many lei one unit of each currency is, its multiplier taken out; null for what is not that file. */
export function bnrRatesOf(xml: string): { day: string; rates: Record<string, number> } | null {
  const day = /<Cube\s+date=["'](\d{4}-\d{2}-\d{2})["']/.exec(xml)?.[1];
  if (!day) return null;
  const rates: Record<string, number> = {};
  for (const m of xml.matchAll(/<Rate\s+currency=["']([A-Z]{3})["'](?:\s+multiplier=["'](\d+)["'])?\s*>([\d.]+)<\/Rate>/g)) {
    const rate = rateValue(Number(m[3]) / Number(m[2] ?? 1));
    if (rate !== null) rates[m[1] as string] = rate;
  }
  return Object.keys(rates).length ? { day, rates } : null;
}

/** The currency of each country, for the countries a language names (ADR 0134 d3). Bulgaria pays in euro since 2026. */
const COUNTRY_CURRENCY: Record<string, string> = {
  AT: 'EUR', BE: 'EUR', BG: 'EUR', CY: 'EUR', DE: 'EUR', EE: 'EUR', ES: 'EUR', FI: 'EUR', FR: 'EUR', GR: 'EUR', HR: 'EUR', IE: 'EUR', IT: 'EUR', LT: 'EUR', LU: 'EUR', LV: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR', SI: 'EUR', SK: 'EUR',
  RO: 'RON', MD: 'MDL', HU: 'HUF', PL: 'PLN', CZ: 'CZK', SE: 'SEK', DK: 'DKK', NO: 'NOK', IS: 'ISK', CH: 'CHF', GB: 'GBP', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD',
  UA: 'UAH', RS: 'RSD', TR: 'TRY', JP: 'JPY', BR: 'BRL', MX: 'MXN', AR: 'ARS', IN: 'INR', ZA: 'ZAR',
};
/** The country a language is mostly spoken in, for a language that names one; English names none. */
const LANGUAGE_COUNTRY: Record<string, string> = {
  ro: 'RO', hu: 'HU', pl: 'PL', cs: 'CZ', sk: 'SK', sl: 'SI', hr: 'HR', bg: 'BG', el: 'GR', de: 'DE', fr: 'FR', it: 'IT', es: 'ES', pt: 'PT', nl: 'NL', sv: 'SE', da: 'DK', fi: 'FI',
  et: 'EE', lv: 'LV', lt: 'LT', mt: 'MT', ga: 'IE', nb: 'NO', nn: 'NO', no: 'NO', is: 'IS', uk: 'UA', sr: 'RS', tr: 'TR', ja: 'JP',
};

/** The currency of a language's country (`ro` → RON, `de-CH` → CHF, `bg` → EUR); '' for a language that names no country, as English. */
export function languageCurrency(language: string): string {
  const [base = '', region = ''] = language.split(/[-_]/);
  const country = region.length === 2 ? region.toUpperCase() : (LANGUAGE_COUNTRY[base.toLowerCase()] ?? '');
  return COUNTRY_CURRENCY[country] ?? '';
}

/** The currencies a shop shows, its main one first. */
export const currenciesShown = (main: string, currencies: readonly Pick<ShopCurrency, 'code'>[]): string[] => [main, ...currencies.map((c) => c.code).filter((c) => c !== main)];

/**
 * The currency a buyer sees (ADR 0134 d3): the one they chose with the
 * switcher, while the shop sells in it; otherwise their language's
 * country's, when the shop sells in it; otherwise the main one.
 */
export function buyerCurrency(main: string, currencies: readonly Pick<ShopCurrency, 'code'>[], language: string, chosen = ''): string {
  const sold = currenciesShown(main, currencies);
  const asked = currencyCode(chosen);
  if (asked && sold.includes(asked)) return asked;
  const own = languageCurrency(language);
  return own && sold.includes(own) ? own : main;
}
