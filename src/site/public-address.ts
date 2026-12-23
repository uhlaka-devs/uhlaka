/**
 * An extension, and the import of a site by its address (ADR 0161), reach only public addresses (ADR 0027 and ADR 0076 d7,
 * amended 2026-12-01). Whatever it names, the program refuses a call that
 * would land on this machine, on the local network or on a cloud's metadata
 * service: loopback, private and shared ranges, link-local, multicast and
 * reserved space, in IPv4 and in every IPv6 form that carries an IPv4 address.
 *
 * A name is resolved once, here; every address it answers must be public, and
 * the connection then goes to the address that was checked, not to the name
 * (which `fetch` would resolve again, and a name under someone else's control
 * could answer differently the second time). The certificate is still checked
 * for the name.
 *
 * There is no exception, not even one the owner could set: an Ollama on the
 * same server or in its private network is out of reach (owner, 2026-12-01).
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** IPv4 ranges never reached, as [first address, prefix length]. */
const V4_REFUSED: [string, number][] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // shared (carrier NAT, Tailscale, some clusters)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments (Oracle Cloud's metadata at .192)
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking, used as internal space
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
];

function v4Number(address: string): number {
  return address.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

function v4Refused(address: string): boolean {
  const n = v4Number(address);
  return V4_REFUSED.some(([first, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4Number(first) / 2 ** (32 - bits)));
}

/** The eight 16-bit words of an IPv6 address, or null. */
function v6Words(address: string): number[] | null {
  let text = address.toLowerCase().replace(/%.*$/, '');
  // A dotted IPv4 tail (::ffff:1.2.3.4) becomes its two words.
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (tail) {
    if (isIP(tail) !== 4) return null;
    const n = v4Number(tail);
    text = `${text.slice(0, -tail.length)}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const words = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest].map((w) => (/^[0-9a-f]{1,4}$/.test(w) ? parseInt(w, 16) : NaN));
  return words.length === 8 && words.every((w) => Number.isInteger(w)) ? words : null;
}

const v4Of = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

function v6Refused(address: string): boolean {
  const words = v6Words(address);
  if (!words) return true;
  const w = (i: number) => words[i] as number;
  const zero = (from: number, to: number) => words.slice(from, to).every((x) => x === 0);
  if (zero(0, 8)) return true; // ::
  if (zero(0, 7) && w(7) === 1) return true; // ::1
  if (zero(0, 6)) return true; // ::a.b.c.d, IPv4-compatible, deprecated
  if (zero(0, 5) && w(5) === 0xffff) return v4Refused(v4Of(w(6), w(7))); // ::ffff:a.b.c.d
  if (w(0) === 0x64 && w(1) === 0xff9b && zero(2, 6)) return v4Refused(v4Of(w(6), w(7))); // NAT64 64:ff9b::/96
  if (w(0) === 0x64 && w(1) === 0xff9b && w(2) === 1) return true; // 64:ff9b:1::/48, local NAT64
  if (w(0) === 0x2002) return v4Refused(v4Of(w(1), w(2))); // 6to4
  if (w(0) === 0x2001 && w(1) === 0xdb8) return true; // documentation
  if (w(0) === 0x100 && zero(1, 4)) return true; // 100::/64, discard
  if ((w(0) & 0xfe00) === 0xfc00) return true; // fc00::/7, unique local
  if ((w(0) & 0xffc0) === 0xfe80) return true; // fe80::/10, link-local
  if ((w(0) & 0xffc0) === 0xfec0) return true; // fec0::/10, site-local
  if ((w(0) & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/** Is this IP address (v4 or v6, without brackets) one an extension may never reach? */
export function refusedAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return v4Refused(address);
  if (kind === 6) return v6Refused(address);
  return true;
}

export type Resolve = (name: string) => Promise<string[]>;

const resolveByDns: Resolve = async (name) => (await lookup(name, { all: true, verbatim: true })).map((a) => a.address);

/**
 * The public address to connect to for this URL's host, or a refusal. A name
 * that does not resolve is refused too: handed to `fetch` by name, it would be
 * resolved again, unchecked.
 */
export async function publicAddress(url: URL, resolve: Resolve = resolveByDns, who = 'an extension'): Promise<string> {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host)) {
    if (refusedAddress(host)) throw new Error(`${who} calls only public addresses, not ${host}`);
    return host;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error(`${who} calls only public addresses, not ${host}`);
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    addresses = [];
  }
  if (!addresses.length) throw new Error(`${host} has no address`);
  const inside = addresses.find(refusedAddress);
  if (inside) throw new Error(`${who} calls only public addresses: ${host} is at ${inside}`);
  return addresses[0] as string;
}

/**
 * The request to make for `url` so that it goes to `address`: the URL names
 * the address, the `host` header and the TLS server name keep the name, so the
 * site is chosen and its certificate checked as if the name had been used.
 */
export function pinned(url: URL, address: string, init: RequestInit): { url: string; init: RequestInit } {
  const to = new URL(url.href);
  to.hostname = isIP(address) === 6 ? `[${address}]` : address;
  const headers = new Headers(init.headers);
  headers.set('host', url.host);
  return { url: to.href, init: { ...init, headers, tls: { serverName: url.hostname } } as RequestInit };
}

/** Is the program's traffic sent through a proxy (`HTTPS_PROXY`)? Then the proxy opens the connection. */
const proxied = (env: Record<string, string | undefined>) => Boolean(env.HTTPS_PROXY || env.https_proxy);

/**
 * `fetch` to public addresses only, each connection to the address that was
 * checked. Behind a proxy the name is still checked, but the proxy connects
 * and resolves it again: pinning an address there would make the proxy open a
 * tunnel to a bare address, which many refuse.
 */
export function publicFetch(options: { /** Who asks, as a refusal names it. */ who?: string; resolve?: Resolve; fetch?: (url: string, init: RequestInit) => Promise<Response>; env?: Record<string, string | undefined> } = {}) {
  const send = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const env = options.env ?? process.env;
  return async (href: string, init: RequestInit): Promise<Response> => {
    const url = new URL(href);
    const address = await publicAddress(url, options.resolve, options.who);
    if (proxied(env)) return send(url.href, init);
    const request = pinned(url, address, init);
    return send(request.url, request.init);
  };
}
