import { describe, expect, test } from 'bun:test';
import { acceptsGzip, COMPRESS_MIN_BYTES, keptText, sameTag } from '../src/site/compress.ts';

const asking = (headers: Record<string, string>) => new Request('http://site.test/x', { headers });

describe('files kept by the browser and sent compressed', () => {
  test('gzip is sent only to a browser that takes it', () => {
    expect(acceptsGzip(asking({ 'accept-encoding': 'gzip, deflate, br' }))).toBe(true);
    expect(acceptsGzip(asking({ 'accept-encoding': 'br;q=1.0, GZIP;q=0.5' }))).toBe(true);
    expect(acceptsGzip(asking({ 'accept-encoding': '*' }))).toBe(true);
    expect(acceptsGzip(asking({ 'accept-encoding': 'gzip;q=0' }))).toBe(false);
    expect(acceptsGzip(asking({ 'accept-encoding': 'gzip;q=0.0, *' }))).toBe(false);
    expect(acceptsGzip(asking({ 'accept-encoding': '*;q=0' }))).toBe(false);
    expect(acceptsGzip(asking({ 'accept-encoding': 'identity' }))).toBe(false);
    expect(acceptsGzip(asking({}))).toBe(false);
  });

  test('an ETag is matched weak or strong, in a list, or by *', () => {
    expect(sameTag(asking({ 'if-none-match': '"a", W/"b"' }), '"b"')).toBe(true);
    expect(sameTag(asking({ 'if-none-match': '*' }), '"b"')).toBe(true);
    expect(sameTag(asking({ 'if-none-match': '"a"' }), '"b"')).toBe(false);
    expect(sameTag(asking({}), '"b"')).toBe(false);
  });

  test('a text is answered by its ETag, compressed once, and its new words get a new tag', async () => {
    const send = keptText();
    const body = 'x'.repeat(COMPRESS_MIN_BYTES * 4);
    const first = send(asking({ 'accept-encoding': 'gzip' }), 'a', body, { 'content-type': 'text/css' }, true);
    expect(first.headers.get('content-encoding')).toBe('gzip');
    expect(first.headers.get('content-type')).toBe('text/css');
    expect(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await first.arrayBuffer())))).toBe(body);
    const tag = first.headers.get('etag') as string;
    expect(send(asking({ 'if-none-match': tag }), 'a', body, {}, true).status).toBe(304);
    const changed = send(asking({ 'if-none-match': tag }), 'a', `${body}y`, {}, true);
    expect(changed.status).toBe(200);
    expect(changed.headers.get('etag')).not.toBe(tag);
    // Not compressed where it may not be (on Cloudflare), nor when it is too short to gain.
    expect(send(asking({ 'accept-encoding': 'gzip' }), 'b', body, {}, false).headers.get('content-encoding')).toBeNull();
    expect(send(asking({ 'accept-encoding': 'gzip' }), 'b', body, {}, false).headers.get('vary')).toBeNull();
    expect(send(asking({ 'accept-encoding': 'gzip' }), 'c', 'short', {}, true).headers.get('content-encoding')).toBeNull();
  });
});
