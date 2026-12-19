/**
 * Who sent a request: the address the limits count (wrong page passwords,
 * forms sent, mail asked for) and the activity log keeps.
 *
 * `X-Forwarded-For` is written by whoever sends the request, so it is
 * believed only from a proxy the site trusts: one on this machine or on a
 * private network (the web server in front, Docker's network), or one named
 * in `UHLAKA_TRUSTED_PROXIES`. A proxy adds the address it was reached from
 * at the end of the header, so the header is read from its end, passing over
 * the trusted proxies, and the first address that is not one is the visitor's.
 * What a visitor wrote at its start themselves is never reached.
 */

/** An address as a list of numbers, 4 for IPv4 and 8 for IPv6; null when it is not one. */
function parts(address: string): { v4: boolean; n: number[] } | null {
  const plain = address.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(plain);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(mapped ? (mapped[1] as string) : plain);
  if (v4) {
    const n = v4.slice(1).map(Number);
    return n.every((x) => x <= 255) ? { v4: true, n } : null;
  }
  if (!plain.includes(':') || !/^[0-9a-f:.]+$/i.test(plain)) return null;
  const [head = '', tail = '', ...more] = plain.split('::');
  if (more.length) return null;
  const words = (s: string): number[] | null => {
    if (!s) return [];
    const out: number[] = [];
    for (const w of s.split(':')) {
      if (!/^[0-9a-f]{1,4}$/i.test(w)) return null;
      out.push(Number.parseInt(w, 16));
    }
    return out;
  };
  const a = words(head);
  const b = words(tail);
  if (!a || !b) return null;
  const doubled = plain.includes('::');
  if (doubled ? a.length + b.length > 7 : a.length !== 8) return null;
  return { v4: false, n: doubled ? [...a, ...Array(8 - a.length - b.length).fill(0), ...b] : a };
}

/** Whether `address` is in `range` (`10.0.0.0/8`, `fd00::/8`, or one address). */
export function inRange(address: string, range: string): boolean {
  const [base = '', bits] = range.trim().split('/');
  const at = parts(address);
  const of = parts(base);
  if (!at || !of || at.v4 !== of.v4) return false;
  const width = at.v4 ? 8 : 16;
  let left = bits === undefined ? at.n.length * width : Number(bits);
  if (!Number.isInteger(left) || left < 0 || left > at.n.length * width) return false;
  for (let i = 0; i < at.n.length && left > 0; i++, left -= width) {
    const take = Math.min(width, left);
    const mask = ((1 << take) - 1) << (width - take);
    if (((at.n[i] as number) & mask) !== ((of.n[i] as number) & mask)) return false;
  }
  return true;
}

/** This machine and the private networks: where the web server in front of the site, or Docker's network, reaches it from. */
const NEAR = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10', '::1/128', 'fc00::/7', 'fe80::/10'];

/** The proxies the site believes: the near ones and those the operator names, separated by commas or spaces. */
export function trustedProxies(env: Record<string, string | undefined> = process.env): string[] {
  const named = (env.UHLAKA_TRUSTED_PROXIES ?? '').split(/[\s,]+/).filter(Boolean);
  return [...NEAR, ...named];
}

/**
 * The last proxy that sent `X-Forwarded-For` from an address the site does
 * not trust (ADR 0133 d2.8): every visitor behind it is counted as it. Kept in
 * this process only, for the owner's security screen.
 */
let untrusted: { peer: string; at: number } | null = null;
export const untrustedProxy = (): { peer: string; at: number } | null => untrusted;
/** For tests: forgets what was seen. */
export const forgetUntrustedProxy = (): void => {
  untrusted = null;
};

/** The visitor's address: `peer` is the one the connection came from. */
export function clientAddress(request: Request, peer: string, trusted: string[] = trustedProxies()): string {
  const believed = (address: string): boolean => trusted.some((range) => inRange(address, range));
  if (peer && !believed(peer) && request.headers.has('x-forwarded-for')) untrusted = { peer, at: Date.now() };
  if (!peer || !believed(peer)) return peer;
  const forwarded = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
  for (let i = forwarded.length - 1; i >= 0; i--) {
    const address = forwarded[i] as string;
    if (!parts(address)) return peer;
    if (!believed(address)) return address;
  }
  // Every hop is a trusted one: the first of them is the visitor, on the same network.
  return forwarded[0] ?? peer;
}

/**
 * What the limits on wrong tries count an address as: an IPv4 address alone,
 * and an IPv6 address by its first 64 bits, the network one home or one
 * server is given, so that an attacker does not get a new budget with each of
 * its addresses. Anything that is not an address is counted as itself.
 */
export function addressGroup(address: string): string {
  const at = parts(address);
  if (!at) return address.trim().toLowerCase() || 'unknown';
  if (at.v4) return at.n.join('.');
  return `${at.n
    .slice(0, 4)
    .map((n) => n.toString(16))
    .join(':')}::/64`;
}
