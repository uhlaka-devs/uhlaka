/** `/favicon.ico` (ADR 0117 d1): the site's icon where tools ask for it without reading a page. */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizePage, normalizeSite, parseSiteStyle, type SiteStyle } from '../src/core/index.ts';
import { DEMO_PAGES, DEMO_SITE } from '../src/site/demo.ts';
import { buildSite } from '../src/site/export.ts';
import { FAVICON_SIDES, faviconOf, icoOf } from '../src/site/favicon.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = mkdtempSync(join(tmpdir(), 'uhlaka-favicon-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A 64-pixel PNG, made here. */
const png = async (): Promise<Uint8Array> => {
  const bmp = new Uint8Array(54 + 64 * 64 * 4);
  const view = new DataView(bmp.buffer);
  bmp.set([0x42, 0x4d]);
  view.setUint32(2, bmp.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, 64, true);
  view.setInt32(22, 64, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  bmp.fill(200, 54);
  return new Bun.Image(bmp).png().bytes();
};

/** The entries of an ICO: each side and where its PNG is. */
const entries = (ico: Uint8Array): { side: number; png: Uint8Array }[] => {
  const view = new DataView(ico.buffer, ico.byteOffset);
  expect(view.getUint16(0, true)).toBe(0);
  expect(view.getUint16(2, true)).toBe(1);
  return Array.from({ length: view.getUint16(4, true) }, (_, i) => {
    const at = 6 + 16 * i;
    const size = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    return { side: ico[at] as number, png: ico.subarray(offset, offset + size) };
  });
};

describe('/favicon.ico (ADR 0117 d1)', () => {
  test('an ICO of PNGs at 16, 32 and 48 pixels, made from the icon', async () => {
    const ico = await faviconOf(await png());
    expect(ico).not.toBeNull();
    const held = entries(ico as Uint8Array);
    expect(held.map((one) => one.side)).toEqual([...FAVICON_SIDES]);
    for (const one of held) {
      expect([...one.png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      const { width, height } = await new Bun.Image(one.png).metadata();
      expect([width, height]).toEqual([one.side, one.side]);
    }
  });

  test('what is not a picture makes none', async () => {
    expect(await faviconOf(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(entries(icoOf([]))).toEqual([]);
  });

  test('the static export carries it beside the pages; without an icon there is none', async () => {
    const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
    const site = normalizeSite({ ...DEMO_SITE, url: 'https://example.com' });
    const pages = DEMO_PAGES.map((p) => normalizePage(p).page);
    const bytes = await png();
    const icon = { src: '/media/0123456789abcdef0123456789abcdef.png', alt: '' };
    const files = await buildSite({ ...site, icon }, siteStyle, pages, async (name) => (name === '0123456789abcdef0123456789abcdef.png' ? bytes : null));
    expect(entries(files.get('favicon.ico') as Uint8Array).length).toBe(3);
    expect((await buildSite(site, siteStyle, pages)).has('favicon.ico')).toBe(false);
  });

  test('a served site answers it, with an ETag, and not found while there is no icon', async () => {
    const store = await Store.open(join(dir, 'served.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      const ask = (headers: Record<string, string> = {}) => runtime.fetch(new Request('https://example.com/favicon.ico', { headers }));
      expect((await ask()).status).toBe(404);
      const item = await store.addMedia(await png(), 'icon.png', true);
      await store.setSite({ ...(await store.site()), icon: { src: item.path, alt: '' } });
      const answer = await ask();
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toBe('image/x-icon');
      expect(entries(new Uint8Array(await answer.arrayBuffer())).length).toBe(3);
      expect((await ask({ 'if-none-match': answer.headers.get('etag') as string })).status).toBe(304);
    } finally {
      await runtime.stop?.();
    }
  });
});
