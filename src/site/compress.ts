/**
 * Files the browser keeps and gets compressed: an answer that is the same for
 * everyone carries its ETag, so a browser that has it is answered 304 with
 * nothing, and goes as gzip to a browser that takes it.
 *
 * Compressed here, not left to the web server in front: Caddy, as the install
 * guides set it up, sends what it is given as it is. On Cloudflare (ADR 0116)
 * nothing is compressed here: Cloudflare compresses what it sends itself.
 */

/** Below this, gzip saves less than its own headers cost. */
export const COMPRESS_MIN_BYTES = 1024;

/** What is worth compressing: text, never a picture, a font or a file already compressed. */
export const COMPRESSIBLE = /^(text\/|application\/(json|xml|javascript)|image\/svg\+xml)/;

/** Whether the browser takes gzip: named, or `*`, without `q=0`. */
export function acceptsGzip(request: Request): boolean {
  const asked = request.headers.get('accept-encoding');
  if (!asked) return false;
  let star = false;
  for (const one of asked.split(',')) {
    const [name = '', ...params] = one.split(';').map((part) => part.trim().toLowerCase());
    const refused = params.some((param) => /^q=0(\.0*)?$/.test(param));
    if (name === 'gzip') return !refused;
    if (name === '*') star = !refused;
  }
  return star;
}

/** Whether `if-none-match` names this ETag, weak or strong. */
export function sameTag(request: Request, etag: string): boolean {
  const asked = request.headers.get('if-none-match');
  if (!asked) return false;
  return asked.split(',').some((one) => {
    const tag = one.trim().replace(/^W\//, '');
    return tag === '*' || tag === etag;
  });
}

/** The ETag of the gzip form of an answer: another tag, for other bytes. */
export const gzipTag = (etag: string): string => `${etag.slice(0, -1)}-gz"`;

/**
 * Text the same for everyone, as a browser keeps it: by its ETag (the hash of
 * its words), asked again each time (`no-cache`), and gzip when the browser
 * takes it and `compress` allows. Each text's gzip is made once and kept with
 * it, under its name.
 */
export function keptText(): (request: Request, name: string, body: string, headers: Record<string, string>, compress: boolean) => Response {
  const kept = new Map<string, { body: string; etag: string; gzip?: Uint8Array<ArrayBuffer> }>();
  return (request, name, body, headers, compress) => {
    let one = kept.get(name);
    if (one?.body !== body) {
      one = { body, etag: `"${Bun.hash(body).toString(36)}"` };
      kept.set(name, one);
    }
    const zipped = compress && body.length >= COMPRESS_MIN_BYTES && acceptsGzip(request);
    const etag = zipped ? gzipTag(one.etag) : one.etag;
    const sent: Record<string, string> = { ...headers, 'cache-control': 'no-cache', etag, ...(compress ? { vary: 'accept-encoding' } : {}) };
    if (sameTag(request, one.etag) || sameTag(request, gzipTag(one.etag))) return new Response(null, { status: 304, headers: sent });
    if (!zipped) return new Response(body, { headers: sent });
    one.gzip ??= Bun.gzipSync(body) as Uint8Array<ArrayBuffer>;
    return new Response(one.gzip, { headers: { ...sent, 'content-encoding': 'gzip' } });
  };
}

/**
 * How hard the runtime packs a page on its first ask, while the visitor
 * waits: level 4 makes a page's gzip a sixth faster than zlib's default 6
 * and only half a percent bigger (a 5 KB article: 1,561 bytes against 1,552).
 */
export const GZIP_LEVEL = 4;

/**
 * The gzip of files the same for everyone, by their ETag: made once, the
 * newest kept, up to `most` bytes of gzip in all. Given the bytes the site
 * keeps, not the page as text, so nothing is encoded again.
 */
export function gzipKept(most = 32 * 1024 * 1024): (etag: string, body: string | Uint8Array) => Uint8Array<ArrayBuffer> {
  const kept = new Map<string, Uint8Array<ArrayBuffer>>();
  let bytes = 0;
  return (etag, body) => {
    const found = kept.get(etag);
    if (found) {
      // Asked again: the last to go.
      kept.delete(etag);
      kept.set(etag, found);
      return found;
    }
    const made = Bun.gzipSync(body as string | Uint8Array<ArrayBuffer>, { level: GZIP_LEVEL }) as Uint8Array<ArrayBuffer>;
    kept.set(etag, made);
    bytes += made.length;
    for (const [tag, one] of kept) {
      if (bytes <= most) break;
      kept.delete(tag);
      bytes -= one.length;
    }
    return made;
  };
}
