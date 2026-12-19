/**
 * Whether a request that changes something came from one of the site's own
 * pages (ADR 0106 and ADR 0138, amended 2026-12-18). The cookies' SameSite
 * is one wall; this is the second, so that a browser that ignores SameSite,
 * or a page of a sibling subdomain, still cannot sign someone in or out, or
 * change anything in their name.
 *
 * The `Origin` header must be one of `allowed`, exactly (scheme, host and
 * port). A browser sends it with every POST, PUT and DELETE; when it sends
 * none, or `null` (a page whose referrer policy is `no-referrer`), the
 * `Referer`'s origin must be one of them; when it sends neither, only a
 * browser's own `Sec-Fetch-Site: same-origin` is believed. A request with
 * none of the three is refused: a program that is not a browser (the move
 * between installations, ADR 0086) says its origin itself.
 */
export function sameOrigin(request: Request, allowed: readonly string[]): boolean {
  const own = allowed.filter(Boolean);
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') return own.includes(origin);
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return own.includes(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

/** Whether a method changes something: everything but GET, HEAD and OPTIONS. */
export const changes = (method: string): boolean => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
