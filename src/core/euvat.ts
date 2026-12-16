/**
 * VAT across the EU (ADR 0134 d5): each member state's rates, which rate a
 * buyer in another member state is charged under the One-Stop Shop (OSS), and
 * the form of an EU VAT number. The table is carried by the program and kept
 * current with each release; it is never fetched.
 */
import { EU_COUNTRIES } from './shop.ts';

/** A member state's rates, in percent: the standard one, the reduced ones from the highest, and a super-reduced one. */
export interface CountryVat {
  standard: number;
  reduced: number[];
  superReduced: number | null;
}

/** The day the table below was last checked against the Commission's and each state's own. */
export const EU_VAT_AS_OF = '2026-12-15';

/** Each member state's rates (ISO 3166-1 codes: Greece is GR here, EL in its VAT numbers). */
export const EU_VAT: Readonly<Record<string, CountryVat>> = {
  AT: { standard: 20, reduced: [13, 10], superReduced: 4.9 },
  BE: { standard: 21, reduced: [12, 6], superReduced: null },
  BG: { standard: 20, reduced: [9], superReduced: null },
  CY: { standard: 19, reduced: [9, 5], superReduced: null },
  CZ: { standard: 21, reduced: [12], superReduced: null },
  DE: { standard: 19, reduced: [7], superReduced: null },
  DK: { standard: 25, reduced: [], superReduced: null },
  EE: { standard: 24, reduced: [13, 9], superReduced: null },
  ES: { standard: 21, reduced: [10], superReduced: 4 },
  FI: { standard: 25.5, reduced: [13.5, 10], superReduced: null },
  FR: { standard: 20, reduced: [10, 5.5], superReduced: 2.1 },
  GR: { standard: 24, reduced: [13, 6], superReduced: null },
  HR: { standard: 25, reduced: [13, 5], superReduced: null },
  HU: { standard: 27, reduced: [18, 5], superReduced: null },
  IE: { standard: 23, reduced: [13.5, 9], superReduced: 4.8 },
  IT: { standard: 22, reduced: [10, 5], superReduced: 4 },
  LT: { standard: 21, reduced: [12, 5], superReduced: null },
  LU: { standard: 17, reduced: [14, 8], superReduced: 3 },
  LV: { standard: 21, reduced: [12, 5], superReduced: null },
  MT: { standard: 18, reduced: [7, 5], superReduced: null },
  NL: { standard: 21, reduced: [9], superReduced: null },
  PL: { standard: 23, reduced: [8, 5], superReduced: null },
  PT: { standard: 23, reduced: [13, 6], superReduced: null },
  RO: { standard: 21, reduced: [11], superReduced: null },
  SE: { standard: 25, reduced: [12, 6], superReduced: null },
  SI: { standard: 22, reduced: [9.5, 5], superReduced: null },
  SK: { standard: 23, reduced: [19, 5], superReduced: null },
};

/** Whether a country is a member state. */
export const inEu = (country: string): boolean => EU_COUNTRIES.includes(country);

/**
 * A rate's kind in the seller's country (ADR 0134 d5): standard, the n-th
 * reduced one, super-reduced, or zero. A rate the table does not know is
 * taken as standard, unless it is the lowest of the site's own above zero.
 */
export type RateKind = { kind: 'standard' } | { kind: 'reduced'; nth: number } | { kind: 'super' } | { kind: 'zero' };

export function rateKind(rate: number, home: string): RateKind {
  if (rate === 0) return { kind: 'zero' };
  const table = EU_VAT[home];
  if (!table || rate === table.standard) return { kind: 'standard' };
  if (table.superReduced === rate) return { kind: 'super' };
  const nth = table.reduced.indexOf(rate);
  return nth >= 0 ? { kind: 'reduced', nth } : { kind: 'standard' };
}

/**
 * The rate a buyer in another member state is charged for what the seller's
 * country charges at `rate` (ADR 0134 d5): the same kind of rate there. A
 * reduced rate there is the n-th, or their lowest when they have fewer; a
 * super-reduced one is theirs, or their lowest reduced one, or their standard.
 */
export function rateThere(rate: number, home: string, there: string): number {
  const table = EU_VAT[there];
  if (!table) return rate;
  const kind = rateKind(rate, home);
  switch (kind.kind) {
    case 'zero':
      return 0;
    case 'standard':
      return table.standard;
    case 'reduced':
      return table.reduced[Math.min(kind.nth, table.reduced.length - 1)] ?? table.standard;
    case 'super':
      return table.superReduced ?? table.reduced[table.reduced.length - 1] ?? table.standard;
  }
}

/** The prefix a member state's VAT numbers start with: Greece's is EL. */
export const vatPrefix = (country: string): string => (country === 'GR' ? 'EL' : country);

/**
 * An EU VAT number as typed, in the form VIES checks (`DE123456789`), when it
 * is one of this country's: spaces, dots and dashes taken out, the prefix
 * added when only the digits were typed. '' when it is not.
 */
export function euVatNumber(typed: string, country: string): string {
  if (!inEu(country)) return '';
  const prefix = vatPrefix(country);
  let number = typed.toUpperCase().replace(/[\s.\-/]/g, '');
  if (/^[A-Z]{2}/.test(number) && !number.startsWith(prefix)) return '';
  if (!number.startsWith(prefix)) number = prefix + number;
  return /^[A-Z]{2}[0-9A-Z+*]{2,12}$/.test(number) ? number : '';
}

/**
 * How an order's VAT is charged (ADR 0134 d5): as at home; by the buyer's
 * country (OSS), to a consumer in another member state when the seller is
 * registered for it; or not at all (reverse charge), to a business in another
 * member state whose VAT number VIES found valid.
 */
export type VatRule = 'home' | 'oss' | 'reverse';

export function vatRuleOf(settings: { vat: boolean; oss: boolean; reverse: boolean }, seller: string, buyer: string, validNumber: boolean): VatRule {
  if (!settings.vat || !inEu(seller) || !inEu(buyer) || buyer === seller) return 'home';
  if (validNumber && settings.reverse) return 'reverse';
  return settings.oss ? 'oss' : 'home';
}
