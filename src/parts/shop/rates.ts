/**
 * Exchange rates (ADR 0134 d2): the European Central Bank's daily rates and,
 * for the leu, the National Bank of Romania's, both public files read with no
 * key. They are read by the site's clock about once a day while the shop sells
 * in more than one currency, or when the owner opens the currencies, and kept
 * in `meta` as `shop:rates`. A visitor's request never reads them: prices use
 * the rate frozen on each currency, and only the owner's "Use today's rate"
 * or an invoice takes today's.
 */
import { bnrRatesOf, ecbRatesOf, type KeptRates, normalizeKeptRates } from '../../core/index.ts';
import type { Store } from '../../site/store.ts';

export const ECB_RATES = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
export const BNR_RATES = 'https://www.bnr.ro/nbrfxrates.xml';
/** How long rates read are good for before the clock reads them again. */
export const RATES_FRESH_MS = 20 * 3_600_000;
/** How long after a failed reading the next one is tried. */
export const RATES_RETRY_MS = 3_600_000;
const WAIT_MS = 10_000;

/** One file, or null when it does not answer in time or is not the file. */
async function read<T>(url: string, parse: (xml: string) => T | null, fetcher: typeof fetch): Promise<T | null> {
  try {
    const response = await fetcher(url, { headers: { accept: 'application/xml, text/xml' }, signal: AbortSignal.timeout(WAIT_MS) });
    if (!response.ok) return null;
    return parse((await response.text()).slice(0, 200_000));
  } catch {
    return null;
  }
}

/**
 * The rates kept, read again first when they are older than a day (or when
 * `force`), unless the last try failed less than an hour ago. What one bank
 * did not answer keeps its last rates.
 */
export async function keepRates(store: Store, now = new Date(), fetcher: typeof fetch = fetch, force = false): Promise<KeptRates> {
  const kept = normalizeKeptRates(await store.shopRates());
  const age = now.getTime() - (Date.parse(kept.at) || 0);
  const tried = now.getTime() - (Date.parse(kept.tried) || 0);
  if ((!force && age < RATES_FRESH_MS) || tried < (force ? 60_000 : RATES_RETRY_MS)) return kept;
  const [ecb, bnr] = await Promise.all([read(ECB_RATES, ecbRatesOf, fetcher), read(BNR_RATES, bnrRatesOf, fetcher)]);
  const answered = !!(ecb || bnr);
  const next: KeptRates = {
    at: answered ? now.toISOString() : kept.at,
    tried: now.toISOString(),
    ...((ecb ?? kept.ecb) ? { ecb: (ecb ?? kept.ecb) as NonNullable<KeptRates['ecb']> } : {}),
    ...((bnr ?? kept.bnr) ? { bnr: (bnr ?? kept.bnr) as NonNullable<KeptRates['bnr']> } : {}),
  };
  await store.setShopRates(next);
  return next;
}
