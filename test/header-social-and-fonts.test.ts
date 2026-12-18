/** ADR 0152 d7: social links in the header, the picture behind a page that is not boxed, and the Han faces in the page's language. */
import { describe, expect, test } from 'bun:test';
import { charsOf, cleanBusiness, facesUsed, fontStack, hanOrder, normalizeSite, organizationData, parseSiteStyle, profileName, type SiteStyle, siteStyleCss } from '../src/core/index.ts';
import { renderBlogList } from '../src/site/document.ts';
import { SHIPPED_FACES } from '../src/site/shipped.ts';
import plain from '../styles/plain.json';

const list = { heading: 'Blog', path: '/blog/', posts: [] };
const withMenu = { pages: [{ slug: 'about', title: 'About' }] };

describe('the business\'s profiles', () => {
  test('https addresses only, each once, at most ten', () => {
    const many = Array.from({ length: 12 }, (_, i) => `https://example${i}.com/me`);
    expect(cleanBusiness({ profiles: ['https://instagram.com/cafe', 'http://facebook.com/cafe', 'javascript:alert(1)', 'https://instagram.com/cafe', ' https://www.facebook.com/cafe ', 'https://x.com/"a'] })?.profiles).toEqual(['https://instagram.com/cafe', 'https://www.facebook.com/cafe']);
    expect(cleanBusiness({ profiles: many })?.profiles).toHaveLength(10);
    expect(cleanBusiness({ profiles: 'https://x.com/a' })).toBeUndefined();
  });

  test('named by their service, else by their host', () => {
    expect(profileName('https://www.instagram.com/cafe')).toBe('Instagram');
    expect(profileName('https://m.facebook.com/cafe')).toBe('Facebook');
    expect(profileName('https://twitter.com/cafe')).toBe('X');
    expect(profileName('https://ro.linkedin.com/company/cafe')).toBe('LinkedIn');
    expect(profileName('https://cafe.example.org/')).toBe('cafe.example.org');
    expect(profileName('not an address')).toBe('not an address');
  });

  test('search engines learn them as the same business', () => {
    const site = normalizeSite({ name: 'Cafe', url: 'https://cafe.ro', business: { profiles: ['https://instagram.com/cafe'] } });
    expect(organizationData(site).sameAs).toEqual(['https://instagram.com/cafe']);
    expect(organizationData(normalizeSite({ name: 'Cafe', url: 'https://cafe.ro' })).sameAs).toBeUndefined();
  });

  test('the header draws them only when it is told to and there are some', () => {
    const business = { profiles: ['https://instagram.com/cafe', 'https://cafe.example.org/'] };
    const on = renderBlogList(normalizeSite({ name: 'Cafe', business, header: { social: true } }), list, []);
    expect(on).toContain('<nav class="site-social" aria-label="Find us elsewhere">');
    expect(on).toContain('<a href="https://instagram.com/cafe" rel="me noopener">Instagram</a>');
    expect(on).toContain('>cafe.example.org</a>');
    expect(renderBlogList(normalizeSite({ name: 'Cafe', business }), list, [])).not.toContain('site-social');
    expect(renderBlogList(normalizeSite({ name: 'Cafe', header: { social: true } }), list, [])).not.toContain('site-social');
    expect(normalizeSite({ header: { social: 'yes' } }).header).toBeUndefined();
    // With a menu, a phone finds them in the menu's panel; a wide screen beside the tools.
    const menu = renderBlogList(normalizeSite({ name: 'Cafe', business, header: { social: true }, action: { label: 'Book', href: '/book' } }), list, []);
    expect(menu).toContain('class="site-social social-phone"');
    expect(menu).toContain('class="site-social social-wide"');
  });
});

describe('the picture behind a page that is not boxed', () => {
  test('shown faintly under the page\'s colour; around the box when it is boxed', () => {
    const style = (page: Record<string, unknown>) => siteStyleCss(parseSiteStyle({ ...plain, layout: { page } }).siteStyle as SiteStyle);
    const open = style({});
    expect(open).toContain('body:has(.site-backdrop){background-color:transparent}');
    expect(open).toContain('.site-backdrop::after{content:"";position:absolute;inset:0;background-color:color-mix(in srgb,var(--t-color-background) 88%,transparent)}');
    const boxed = style({ boxed: true });
    expect(boxed).not.toContain('.site-backdrop::after');
    expect(boxed).toContain('.site-backdrop{display:block}');
  });
});

describe('Han characters in the page\'s language', () => {
  test('each language its own order; the others simplified Chinese\'s', () => {
    expect(hanOrder('ja').startsWith('"Noto Sans JP"')).toBe(true);
    expect(hanOrder('ko').startsWith('"Noto Sans KR"')).toBe(true);
    expect(hanOrder('zh-Hant').startsWith('"Noto Sans TC"')).toBe(true);
    expect(hanOrder('zh-TW').startsWith('"Noto Sans TC"')).toBe(true);
    expect(hanOrder('zh').startsWith('"Noto Sans SC"')).toBe(true);
    expect(hanOrder('ro').startsWith('"Noto Sans SC"')).toBe(true);
  });

  test('the stack follows the page\'s language, and a Japanese site carries the Japanese face', () => {
    expect(fontStack('inter')).toContain('var(--t-han, "Noto Sans SC", "Noto Sans TC", "Noto Sans JP", "Noto Sans KR")');
    const css = siteStyleCss(parseSiteStyle(plain).siteStyle as SiteStyle);
    expect(css).toContain(':root:lang(ja){--t-han:"Noto Sans JP"');
    expect(css).toContain(':root:lang(ko){--t-han:"Noto Sans KR"');
    const stacks = [`:root{--t-font-body:${fontStack('figtree')}}`];
    const kana = charsOf(['こんにちは、日本']);
    expect(facesUsed(stacks, SHIPPED_FACES, kana, ['ja']).some((f) => f.file.startsWith('noto-sans-jp-'))).toBe(true);
    expect(facesUsed(stacks, SHIPPED_FACES, kana, ['en']).some((f) => f.file.startsWith('noto-sans-jp-'))).toBe(false);
  });
});
