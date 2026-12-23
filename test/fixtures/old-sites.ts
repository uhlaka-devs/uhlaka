/**
 * Old sites as visitors get them (ADR 0161), small: the landmarks, classes
 * and addresses Wix, Squarespace and Shopify write, with words of our own.
 */
import type { SiteFetch } from '../../src/import/crawl.ts';

export type Answer = string | { status?: number; type?: string; body?: string | Uint8Array<ArrayBuffer>; to?: string; headers?: Record<string, string> };
export const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));

/** Answers from a list of addresses; any picture is one pixel; anything else is not there. */
export function fakeSite(answers: Record<string, Answer>): { fetch: SiteFetch; asked: string[]; agents: Set<string> } {
  const asked: string[] = [];
  const agents = new Set<string>();
  return {
    asked,
    agents,
    fetch: async (url, init) => {
      asked.push(url);
      agents.add(new Headers(init.headers).get('user-agent') ?? '');
      const found = answers[url];
      if (found === undefined) {
        const picture = /wixstatic|squarespace-cdn|\/cdn\/shop\//.test(url);
        return picture ? new Response(PNG, { headers: { 'content-type': 'image/png' } }) : new Response('not here', { status: 404 });
      }
      const a = typeof found === 'string' ? { body: found } : found;
      if (a.to) return new Response(null, { status: 301, headers: { location: a.to } });
      const body = a.body ?? '';
      const type = a.type ?? (typeof body === 'string' && body.startsWith('<?xml') ? 'application/xml' : 'text/html; charset=utf-8');
      return new Response(body, { status: a.status ?? 200, headers: { 'content-type': type, ...a.headers } });
    },
  };
}

const map = (...urls: string[]): string => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
const maps = (...urls: string[]): string => `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join('')}</sitemapindex>`;

const W = 'https://www.florile-anei.example';
const wixMenu = `<header id="SITE_HEADER"><div><a href="${W}"><img src="https://static.wixstatic.com/media/logo~mv2.png" alt="logo"></a>
<nav aria-label="Site"><ul>
<li><a data-testid="linkElement" href="${W}"><p>Acasă</p></a></li>
<li><a data-testid="linkElement" href="${W}/servicii"><p>Servicii</p></a><ul><li><a href="${W}/nunti"><p>Nunți</p></a></li></ul></li>
<li><a href="${W}/blog"><p>Blog</p></a></li>
<li><a href="${W}/product-page/buchet"><p>Buchetul lunii</p></a></li>
<li id="comp-1__more__"><p>More</p></li>
</ul></nav></div></header>`;
const wix = (path: string, title: string, main: string, head = '', lang = 'ro'): string => `<!DOCTYPE html><html lang="${lang}"><head>
<meta charset="utf-8"><meta name="generator" content="Wix.com Website Builder"><title>${title} | Florile Anei</title>
<meta property="og:site_name" content="Florile Anei"><meta property="og:image" content="https://static.wixstatic.com/media/share~mv2.jpg/v1/fill/w_980,h_600/share~mv2.jpg">
<link rel="canonical" href="${W}${path}">${head}
<script>window.viewerModel = {"a":"<h1>not a heading</h1>"}</script><style>.a{}</style></head>
<body><a class="skip-to-content-link" href="#main">Skip to Main Content</a><div id="SITE_CONTAINER">${wixMenu}
<main id="PAGES_CONTAINER"><div><section><div data-testid="mesh-container-content">${main}</div></section></div></main>
<footer id="SITE_FOOTER"><p>© 2026 Florile Anei</p><a href="${W}/confidentialitate">Confidențialitate</a></footer></div></body></html>`;
const rich = (html: string): string => `<div data-testid="richTextElement" class="wixui-rich-text">${html}</div>`;
const wow = (id: string, alt = ''): string => `<wow-image><img src="https://static.wixstatic.com/media/${id}~mv2.jpg/v1/fill/w_49,h_33,al_c,q_80,blur_2/${id}~mv2.jpg" alt="${alt}"></wow-image>`;
const both = `<link rel="alternate" hreflang="ro-ro" href="${W}/servicii"><link rel="alternate" hreflang="en-us" href="${W}/en/services"><link rel="alternate" hreflang="x-default" href="${W}/servicii">`;

export const WIX: Record<string, Answer> = {
  'https://florile-anei.example/': { to: `${W}/` },
  [`${W}/`]: wix(
    '',
    'Florărie în Cluj',
    `${rich('<h1><span>Flori pentru zilele care contează</span></h1>')}${rich('<p><span>Buchete făcute în ziua livrării, în tot Clujul.</span></p>')}
    ${wow('hero', 'IMG_2041.jpg')}
    <div><a data-testid="linkElement" href="${W}/contact" class="StylableButton2545352419__link wixui-button__link"><span>Scrie-ne</span></a></div>
    ${rich('<h2>Ce facem</h2>')}${rich(`<p>Lucrăm cu <a href="${W}/servicii">flori de sezon</a>.</p><p>​Livrăm zilnic.</p>`)}
    <div class="pro-gallery">${['g1', 'g2', 'g3'].map((g) => `<a href="${W}/servicii">${wow(g, 'Buchet')}</a>`).join('')}</div>
    <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>`,
  ),
  [`${W}/servicii`]: wix('/servicii', 'Servicii', `${rich('<h1>Servicii</h1>')}${rich('<p>Nunți, botezuri, birouri.</p>')}`, both),
  [`${W}/en/services`]: wix('/en/services', 'Services', `${rich('<h1>Services</h1>')}${rich('<p>Weddings, christenings, offices.</p>')}`, both, 'en'),
  [`${W}/nunti`]: wix('/nunti', 'Nunți', rich('<h1>Nunți</h1><p>De la buchetul miresei la mese.</p>')),
  [`${W}/contact`]: wix('/contact', 'Contact', `${rich('<h1>Contact</h1>')}<form><input type="text" name="name"><input type="email" name="email"><textarea name="m"></textarea><button>Trimite</button></form>`),
  [`${W}/confidentialitate`]: wix('/confidentialitate', 'Confidențialitate', rich('<h1>Confidențialitate</h1><p>Ce date păstrăm.</p>')),
  [`${W}/blog`]: wix('/blog', 'Blog', rich('<p>Toate articolele</p>')),
  [`${W}/post/cum-tii-florile`]: wix(
    '/post/cum-tii-florile',
    'Cum ții florile proaspete',
    `<article><h1>Cum ții florile proaspete</h1><p>Schimbă apa la două zile.</p></article>`,
    `<meta property="og:type" content="article"><script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting","headline":"Cum ții florile proaspete","datePublished":"2025-03-08T09:00:00.000Z","keywords":"îngrijire, buchete"}</script>`,
  ).replace('media/share~mv2.jpg/v1', 'media/post~mv2.jpg/v1'),
  [`${W}/robots.txt`]: { type: 'text/plain', body: `User-agent: *\nAllow: /\nDisallow: *?lightbox=\n\nUser-agent: PetalBot\nDisallow: /\n\nSitemap: ${W}/sitemap.xml\n` },
  [`${W}/sitemap.xml`]: maps(`${W}/pages-sitemap.xml`, `${W}/blog-posts-sitemap.xml`, `${W}/store-products-sitemap.xml`),
  [`${W}/pages-sitemap.xml`]: map(W, `${W}/servicii`, `${W}/nunti`, `${W}/contact`, `${W}/blog`),
  [`${W}/blog-posts-sitemap.xml`]: map(`${W}/post/cum-tii-florile`),
  [`${W}/store-products-sitemap.xml`]: map(`${W}/product-page/buchet`, `${W}/product-page/ghiveci`),
};

const Q = 'https://www.atelier-lut.example';
const sq = (title: string, main: string, head = ''): string => `<!doctype html><html lang="en-US"><head><title>${title} — Atelier Lut</title><meta property="og:site_name" content="Atelier Lut">${head}
<script>Static.SQUARESPACE_CONTEXT = {}</script></head><body><header id="header" class="header"><div class="header-nav"><nav class="header-nav-list">
<div class="header-nav-item header-nav-item--folder"><a class="header-nav-folder-title" href="/work">Work</a><div class="header-nav-folder-content"><div><a href="/bowls">Bowls</a></div><div><a href="/tiles">Tiles</a></div></div></div>
<div class="header-nav-item"><a href="/about">About</a></div><div class="header-nav-item"><a href="/cart">Cart</a></div></nav></div></header>
<main id="page" class="container" role="main">${main}</main><footer class="sections" id="footer-sections"><p>Footer words</p></footer></body></html>`;
export const SQUARESPACE: Record<string, Answer> = {
  [`${Q}/`]: sq('Home', `<section><div class="sqs-block html-block"><div class="sqs-html-content"><h1>Clay, by hand</h1><p>Bowls and tiles.</p></div></div>
  <div class="sqs-block button-block"><a href="/about" class="sqs-block-button-element">About us</a></div>
  <div class="sqs-block image-block"><noscript><img src="x.jpg"></noscript><img data-src="https://images.squarespace-cdn.com/content/v1/abc/kiln.jpg" data-image="https://images.squarespace-cdn.com/content/v1/abc/kiln.jpg" alt="The kiln"></div>
  <div class="sqs-video-wrapper" data-html="&lt;iframe src=&quot;//www.youtube.com/embed/dQw4w9WgXcQ&quot;&gt;&lt;/iframe&gt;"></div>
  <details><summary>Do you ship?</summary><p>Yes, across Europe.</p></details><details><summary>Do you teach?</summary><p>On Saturdays.</p></details></section>`),
  [`${Q}/about`]: sq('About', '<h2>About us</h2><p>Two potters.</p>'),
  [`${Q}/bowls`]: sq('Bowls', '<h1>Bowls</h1><ul><li>Small</li><li>Large</li></ul>'),
  [`${Q}/tiles`]: sq('Tiles', '<h1>Tiles</h1><p>Glazed twice.</p>'),
  [`${Q}/shop/p/blue-bowl`]: sq('Blue bowl', '<h1>Blue bowl</h1>', '<meta property="og:type" content="product">'),
  [`${Q}/robots.txt`]: { type: 'text/plain', body: `User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nDisallow: /config\nDisallow: /account$\nDisallow: /tiles\n\nSitemap: ${Q}/sitemap.xml` },
  [`${Q}/sitemap.xml`]: map(`${Q}/`, `${Q}/about`, `${Q}/bowls`, `${Q}/tiles`, `${Q}/shop/p/blue-bowl`),
};

const S = 'https://ceai.myshopify.com';
const shop = (title: string, main: string): string => `<!doctype html><html class="no-js" lang="en"><head><title>${title} – Ceai</title><meta property="og:site_name" content="Ceai"><script>var Shopify = Shopify || {}; Shopify.shop = "ceai.myshopify.com";</script></head>
<body><div id="shopify-section-header"><header class="header"><nav><ul><li><a href="/">Home</a></li><li><a href="/collections/all">Catalog</a></li><li><details><summary>More</summary><ul><li><a href="/pages/our-story">Our story</a></li></ul></details></li><li><a href="/blogs/news">News</a></li></ul></nav></header></div>
<main id="MainContent" role="main">${main}</main></body></html>`;
export const SHOPIFY: Record<string, Answer> = {
  [`${S}/`]: shop('Ceai', `<h2>Tea from small gardens</h2><img srcset="//ceai.myshopify.com/cdn/shop/files/garden_300x300.jpg?v=1 300w, //ceai.myshopify.com/cdn/shop/files/garden_900x.jpg?v=1 900w" alt="A garden"><a class="button" href="/collections/all">Shop all</a><a href="/products/green">Green</a>`),
  [`${S}/pages/our-story`]: shop('Our story', '<h1>Our story</h1><div class="rte"><p>We began in 2014.</p></div>'),
  [`${S}/blogs/news`]: shop('News', '<h1>News</h1><a href="/blogs/news/first-flush">First flush</a>'),
  [`${S}/blogs/news/first-flush`]: shop('First flush', '<article><h1>First flush</h1><time datetime="2026-04-02T08:00:00Z">April 2</time><p>It is here.</p></article>'),
  [`${S}/sitemap.xml`]: maps(`${S}/sitemap_products_1.xml?from=1&amp;to=2`, `${S}/sitemap_pages_1.xml`, `${S}/sitemap_blogs_1.xml`),
  [`${S}/sitemap_products_1.xml?from=1&to=2`]: map(`${S}/products/green`, `${S}/products/black`),
  [`${S}/sitemap_pages_1.xml`]: map(`${S}/pages/our-story`),
  [`${S}/sitemap_blogs_1.xml`]: map(`${S}/blogs/news`, `${S}/blogs/news/first-flush`),
};
