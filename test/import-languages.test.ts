/** Translations brought from WordPress, as Polylang and WPML's export keep them (ADR 0117 d7). */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runImport } from '../src/import/run.ts';
import { planImport } from '../src/import/wxr.ts';
import { publishedSite } from '../src/site/export.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-import-languages-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const item = (o: { id: number; type: string; title: string; name: string; link: string; body: string; lang: string; group?: string; wpml?: boolean }) => `
  <item>
    <title><![CDATA[${o.title}]]></title>
    <link>${o.link}</link>
    <dc:creator><![CDATA[admin]]></dc:creator>
    <content:encoded><![CDATA[<p>${o.body}</p>]]></content:encoded>
    <excerpt:encoded><![CDATA[]]></excerpt:encoded>
    <wp:post_id>${o.id}</wp:post_id>
    <wp:post_date>2026-11-0${o.id % 9 || 1} 10:00:00</wp:post_date>
    <wp:post_name><![CDATA[${o.name}]]></wp:post_name>
    <wp:status>publish</wp:status>
    <wp:post_parent>0</wp:post_parent>
    <wp:menu_order>0</wp:menu_order>
    <wp:post_type>${o.type}</wp:post_type>
    <wp:post_password></wp:post_password>
    ${
      o.wpml
        ? `<wp:postmeta><wp:meta_key>_wpml_import_language_code</wp:meta_key><wp:meta_value><![CDATA[${o.lang}]]></wp:meta_value></wp:postmeta>${o.group ? `<wp:postmeta><wp:meta_key>_wpml_import_translation_group</wp:meta_key><wp:meta_value><![CDATA[${o.group}]]></wp:meta_value></wp:postmeta>` : ''}`
        : `<category domain="language" nicename="${o.lang}"><![CDATA[${o.lang}]]></category>${o.group ? `<category domain="post_translations" nicename="${o.group}"><![CDATA[${o.group}]]></category>` : ''}`
    }
  </item>`;

const wxr = (wpml: boolean) => `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <title>Atelier</title>
  <link>https://old.example</link>
  <description>Wood</description>
  <language>en-US</language>
  <wp:wxr_version>1.2</wp:wxr_version>
  <wp:base_site_url>https://old.example</wp:base_site_url>
  <wp:base_blog_url>https://old.example</wp:base_blog_url>
  ${[
    item({ id: 1, type: 'page', title: 'Home', name: 'home', link: 'https://old.example/', body: 'Welcome.', lang: 'en', group: 'pll_home', wpml }),
    item({ id: 2, type: 'page', title: 'Acasă', name: 'acasa', link: 'https://old.example/ro/', body: 'Bun venit.', lang: 'ro', group: 'pll_home', wpml }),
    item({ id: 3, type: 'page', title: 'About', name: 'about', link: 'https://old.example/about/', body: 'We are a workshop. <a href="https://old.example/ro/despre/">Română</a>', lang: 'en', group: 'pll_about', wpml }),
    item({ id: 4, type: 'page', title: 'Despre', name: 'despre', link: 'https://old.example/ro/despre/', body: 'Suntem un atelier.', lang: 'ro', group: 'pll_about', wpml }),
    item({ id: 5, type: 'post', title: 'An oak table', name: 'oak-table', link: 'https://old.example/2026/11/oak-table/', body: 'It was old.', lang: 'en', group: 'pll_table', wpml }),
    item({ id: 6, type: 'post', title: 'O masă de stejar', name: 'masa-de-stejar', link: 'https://old.example/ro/2026/11/masa-de-stejar/', body: 'Era veche.', lang: 'ro', group: 'pll_table', wpml }),
    item({ id: 7, type: 'post', title: 'Târgul de Crăciun', name: 'targ', link: 'https://old.example/ro/2026/11/targ/', body: 'Doar în română.', lang: 'ro', wpml }),
  ].join('')}
</channel>
</rss>`;

describe('translations from WordPress (ADR 0117 d7)', () => {
  for (const wpml of [false, true]) {
    test(`${wpml ? 'WPML' : 'Polylang'}: each translation beside what it translates, one only in Romanian alone, the old addresses kept`, () => {
      const plan = planImport(wxr(wpml), '2026-12-07');
      expect(plan.site).toMatchObject({ language: 'en', languages: ['ro'] });
      expect(plan.pages.map((p) => p.slug).sort()).toEqual(['', 'about']);
      const about = plan.pages.find((p) => p.slug === 'about');
      expect(about?.translations?.ro).toMatchObject({ slug: 'despre', title: 'Despre' });
      expect(JSON.stringify(about?.translations?.ro?.blocks)).toContain('Suntem un atelier.');
      // A link to the Romanian page leads to it here.
      expect(JSON.stringify(about?.blocks)).toContain('/ro/despre/');
      expect(plan.pages.find((p) => p.slug === '')?.translations?.ro).toMatchObject({ slug: '', title: 'Acasă' });
      expect(plan.posts.map((p) => p.slug).sort()).toEqual(['oak-table', 'targ']);
      expect(plan.posts.find((p) => p.slug === 'oak-table')?.translations?.ro).toMatchObject({ slug: 'masa-de-stejar', title: 'O masă de stejar' });
      expect(plan.posts.find((p) => p.slug === 'targ')?.only).toBe('ro');
      expect(plan.redirects).toContainEqual({ from: '/ro/2026/11/masa-de-stejar/', to: '/ro/blog/masa-de-stejar/' });
      expect(plan.notes.join(' ')).toContain('3 in ro');
    });
  }

  test('a site with one language reads as before', () => {
    const one = wxr(false).replace(/<category domain="(language|post_translations)"[^>]*><!\[CDATA\[[^\]]*\]\]><\/category>/g, '');
    const plan = planImport(one, '2026-12-07');
    expect(plan.site.languages).toBeUndefined();
    expect(plan.posts.every((p) => !p.translations && !p.only)).toBe(true);
  });

  test('a new site takes the languages and draws each translation; an existing one in English only leaves Romanian out, and says so', async () => {
    const store = await Store.open(join(dir, 'new.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    const report = await runImport(store, planImport(wxr(false), '2026-12-07'), { fetchImage: null, fresh: true });
    expect((await store.site()).languages).toEqual(['ro']);
    const files = await publishedSite(store);
    expect(String(files.get('ro/despre/index.html'))).toContain('Suntem un atelier.');
    expect(String(files.get('ro/blog/masa-de-stejar/index.html'))).toContain('Era veche.');
    expect(String(files.get('ro/blog/targ/index.html'))).toContain('Doar în română.');
    expect(files.has('blog/targ/index.html')).toBe(false);
    expect(report.notes.join(' ')).toContain('Translations came over');
    await store.close();

    const other = await Store.open(join(dir, 'old.db'));
    await other.setSiteStyle(plain);
    await other.publishSiteStyle();
    await other.setSite({ name: 'Mine', language: 'en' });
    await other.savePage({ slug: '', title: 'Home', blocks: [] });
    const kept = await runImport(other, planImport(wxr(false), '2026-12-07'), { fetchImage: null, fresh: false });
    expect((await other.site()).languages).toEqual([]);
    expect(await other.postDraft('targ')).toBeNull();
    expect(kept.notes.join(' ')).toContain('This site is not in ro');
    await other.close();
  });
});
