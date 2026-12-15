/**
 * Checking a business buyer's EU VAT number with VIES (ADR 0134 d5), the
 * European Commission's public service, once at checkout. The only thing sent
 * is the number itself; nothing of the buyer or the order goes with it.
 */

/** Where VIES answers, by member state and number. */
export const VIES = 'https://ec.europa.eu/taxation_customs/vies/rest-api/ms';
/** How long VIES is waited for before the order is charged VAT as usual. */
export const VIES_WAIT_MS = 6000;

const kept = new Map<string, { valid: boolean; until: number }>();

/**
 * Whether VIES finds a VAT number (`DE123456789`) valid: true, false, or
 * null when it cannot say now (a member state's service down, too many
 * questions, no answer in time). A valid answer is kept a day and an invalid
 * one an hour, so a buyer trying again does not ask again.
 */
export async function viesCheck(number: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<boolean | null> {
  const known = kept.get(number);
  if (known && known.until > now) return known.valid;
  const [, state, rest] = /^([A-Z]{2})([0-9A-Z+*]{2,12})$/.exec(number) ?? [];
  if (!state || !rest) return false;
  try {
    const response = await fetcher(`${VIES}/${state}/vat/${encodeURIComponent(rest)}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(VIES_WAIT_MS) });
    if (!response.ok) return null;
    const said = (await response.json()) as { isValid?: unknown; userError?: unknown };
    const valid = said.isValid === true ? true : said.userError === 'INVALID' || said.userError === 'INVALID_INPUT' ? false : null;
    if (valid !== null) kept.set(number, { valid, until: now + (valid ? 86_400_000 : 3_600_000) });
    if (kept.size > 5000) kept.clear();
    return valid;
  } catch {
    return null;
  }
}
