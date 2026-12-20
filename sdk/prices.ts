/**
 * Prices by day of the week or by season (ADR 0153 d1), as the owner writes
 * them in a trait's field marked `prices`, one rule a line:
 *
 * ```
 * Sat-Sun 180
 * 2027-06-01 to 2027-08-31 220
 * 06-01 to 08-31 Sat-Sun 250
 * 2027-12-31 300
 * ```
 *
 * A rule is some days of the week, some dates (one day, or from one to
 * another, both included; written without the year, every year), or both,
 * and the price of one (one night, for a room) on such a day, in the main
 * currency. On a day several rules hold, the dearest wins; on a day none
 * holds, the product's own price.
 *
 * The program counts an order's price with this (`host.orders.make`, a line
 * with `on`), and an extension shows the same price before booking by
 * importing it from `@uhlaka/sdk`: one reader, so what is shown is what is
 * paid. It imports nothing.
 */

/** One rule: a price on the days it names. */
export interface PriceRule {
  /** The days of the week it holds on, 0 for Monday; null for every day. */
  days: number[] | null;
  /** The first and the last day it holds on (`2027-06-01`, or `06-01` every year); null for every date. */
  from: string | null;
  until: string | null;
  /** In the smallest unit of the main currency (bani, cents). */
  price: number;
}

/** The most rules one field holds. */
export const PRICE_RULES_MAX = 50;

const DAY_NAMES: Record<string, number> = {
  mon: 0, monday: 0, lu: 0, lun: 0, luni: 0,
  tue: 1, tuesday: 1, ma: 1, mar: 1, marti: 1, marți: 1,
  wed: 2, wednesday: 2, mi: 2, mie: 2, miercuri: 2,
  thu: 3, thursday: 3, jo: 3, joi: 3,
  fri: 4, friday: 4, vi: 4, vin: 4, vineri: 4,
  sat: 5, saturday: 5, sa: 5, sâ: 5, sam: 5, sâm: 5, sambata: 5, sâmbătă: 5,
  sun: 6, sunday: 6, du: 6, dum: 6, duminica: 6, duminică: 6,
};

const DATE = /^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isDate = (word: string): boolean => {
  const found = DATE.exec(word);
  if (!found) return false;
  const year = found[1] ? Number(found[1].slice(0, 4)) : 2024;
  const d = new Date(Date.UTC(year, Number(found[2]) - 1, Number(found[3])));
  return d.getUTCMonth() === Number(found[2]) - 1;
};

/**
 * The rules of a field, and what could not be read, each said with its line.
 * A line that cannot be read is left out; an empty field has no rules.
 */
export function parsePriceRules(text: unknown): { rules: PriceRule[]; problems: string[] } {
  const rules: PriceRule[] = [];
  const problems: string[] = [];
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const line of lines.slice(0, PRICE_RULES_MAX)) {
    const words = line.replace(/\s*\.\.\s*|\s+[–—]\s+/g, ' to ').split(/[\s;]+|,(?!\d)/).filter(Boolean);
    const last = words.pop() ?? '';
    const amount = /^\d{1,9}(?:[.,]\d{1,2})?$/.test(last) ? Math.round(Number(last.replace(',', '.')) * 100) : NaN;
    if (!Number.isSafeInteger(amount)) {
      problems.push(`"${line}": it ends with a price, such as 180 or 180.50`);
      continue;
    }
    const dates: string[] = [];
    const days = new Set<number>();
    let wrong = '';
    for (const word of words) {
      const w = word.toLowerCase().replace(/\.$/, '');
      if (w === 'to' || w === 'până' || w === 'pana' || w === '-') continue;
      if (isDate(w)) {
        dates.push(w);
        continue;
      }
      const [a, b, ...more] = w.split(/[-–]/);
      const from = DAY_NAMES[a ?? ''];
      const to = b === undefined ? from : DAY_NAMES[b];
      if (from === undefined || to === undefined || more.length) {
        wrong = word;
        break;
      }
      for (let d = from; ; d = (d + 1) % 7) {
        days.add(d);
        if (d === to) break;
      }
    }
    if (wrong) {
      problems.push(`"${line}": "${wrong}" is not a day of the week or a date such as 2027-06-01`);
      continue;
    }
    if (dates.length > 2) {
      problems.push(`"${line}": a rule has one date, or a first and a last`);
      continue;
    }
    const [from = null, until = from] = dates;
    if (from && until && from.length !== until.length) {
      problems.push(`"${line}": both dates have a year, or neither has`);
      continue;
    }
    if (from && until && from.length === 10 && until < from) {
      problems.push(`"${line}": the last day comes before the first`);
      continue;
    }
    if (!from && !days.size) {
      problems.push(`"${line}": it names no day of the week and no date`);
      continue;
    }
    rules.push({ days: days.size ? [...days].sort((x, y) => x - y) : null, from, until, price: amount });
  }
  if (lines.length > PRICE_RULES_MAX) problems.push(`at most ${PRICE_RULES_MAX} rules`);
  return { rules, problems };
}

/** Whether a rule holds on a day (`2027-07-03`). */
export function ruleHolds(rule: PriceRule, day: string): boolean {
  if (rule.days) {
    const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    if (!rule.days.includes(weekday)) return false;
  }
  if (!rule.from || !rule.until) return true;
  if (rule.from.length === 10) return day >= rule.from && day <= rule.until;
  // Every year: a season that runs over the new year (12-20 to 01-05) holds at both ends.
  const md = day.slice(5);
  return rule.from <= rule.until ? md >= rule.from && md <= rule.until : md >= rule.from || md <= rule.until;
}

/** The price of one on a day: the dearest rule that holds, else `base` (the product's own price, or null when it has none). */
export function priceOn(rules: readonly PriceRule[], day: string, base: number | null): number | null {
  let best: number | null = null;
  for (const rule of rules) if (ruleHolds(rule, day) && (best === null || rule.price > best)) best = rule.price;
  return best ?? base;
}
