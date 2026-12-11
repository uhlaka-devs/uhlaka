import { describe, expect, test } from 'bun:test';
import { normalizePage, normalizeSite, parseSiteStyle, type SiteStyle } from '../src/core/index.ts';
import { DEMO_PAGES, DEMO_SITE } from '../src/site/demo.ts';
import { buildSite } from '../src/site/export.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const site = normalizeSite({ ...DEMO_SITE, url: 'https://example.com' });
const pages = DEMO_PAGES.map((p) => normalizePage(p).page);
const icon = { src: '/media/0123456789abcdef0123456789abcdef.png', alt: '' };

describe('the icon of the site (ADR 0091)', () => {
  test('a picture is kept; anything else is not', () => {
    expect(normalizeSite({ name: 'S', icon }).icon).toEqual(icon);
    expect(normalizeSite({ name: 'S', icon: 'icon.png' }).icon).toBeUndefined();
    expect(normalizeSite({ name: 'S', icon: { src: 'javascript:alert(1)', alt: '' } }).icon).toBeUndefined();
  });

  test('every page names it for the tab and for a phone\'s home screen, and the export carries it', async () => {
    const media = async (name: string) => (name === '0123456789abcdef0123456789abcdef.png' ? new Uint8Array([1]) : null);
    const files = await buildSite({ ...site, icon }, siteStyle, pages, media);
    for (const path of ['index.html', 'about/index.html']) {
      const html = String(files.get(path));
      expect(html).toContain('<link rel="icon" href="/media/0123456789abcdef0123456789abcdef.png" type="image/png">');
      expect(html).toContain('<link rel="apple-touch-icon" href="/media/0123456789abcdef0123456789abcdef.png">');
    }
    expect(files.has('media/0123456789abcdef0123456789abcdef.png')).toBe(true);
  });

  test('without one, nothing is named', async () => {
    const files = await buildSite(site, siteStyle, pages);
    expect(String(files.get('index.html'))).not.toContain('rel="icon"');
    expect(String(files.get('index.html'))).not.toContain('apple-touch-icon');
  });

  test('a site that names an icon it does not have is not exported quietly', async () => {
    await expect(buildSite({ ...site, icon }, siteStyle, pages, async () => null)).rejects.toThrow('the icon of the site');
  });
});
