/**
 * The import's pieces before beta 1 (ADR 0150): a category or a kind brought
 * into a type the site has, the fields of Advanced Custom Fields, galleries,
 * and a WooCommerce shop's products in other languages.
 */
import { describe, expect, test } from 'bun:test';
import type { ContentType } from '../src/core/index.ts';
import { runImport } from '../src/import/run.ts';
import { wooAnswers } from '../src/import/woo.ts';
import { planImport } from '../src/import/wxr.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const TODAY = '2026-12-18';
const meta = (pairs: Record<string, string>): string =>
  Object.entries(pairs)
    .map(([k, v]) => `<wp:postmeta><wp:meta_key><![CDATA[${k}]]></wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`)
    .join('');
const item = (o: { id: number; type: string; title: string; name: string; body?: string; excerpt?: string; parent?: number; order?: number; meta?: Record<string, string>; extra?: string; link?: string; url?: string }): string => `
  <item>
    <title><![CDATA[${o.title}]]></title>
    <link>${o.link ?? `https://old.example/${o.name}/`}</link>
    <dc:creator><![CDATA[admin]]></dc:creator>
    <content:encoded><![CDATA[${o.body ?? ''}]]></content:encoded>
    <excerpt:encoded><![CDATA[${o.excerpt ?? ''}]]></excerpt:encoded>
    <wp:post_id>${o.id}</wp:post_id>
    <wp:post_date>2026-11-02 10:00:00</wp:post_date>
    <wp:post_name><![CDATA[${o.name}]]></wp:post_name>
    <wp:status>publish</wp:status>
    <wp:post_parent>${o.parent ?? 0}</wp:post_parent>
    <wp:menu_order>${o.order ?? 0}</wp:menu_order>
    <wp:post_type>${o.type}</wp:post_type>
    <wp:post_password></wp:post_password>
    ${o.url ? `<wp:attachment_url>${o.url}</wp:attachment_url>` : ''}
    ${o.extra ?? ''}
    ${meta(o.meta ?? {})}
  </item>`;
const wxr = (items: string[]): string => `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <title>Studio</title>
  <link>https://old.example</link>
  <description>Buildings</description>
  <language>en-US</language>
  <wp:wxr_version>1.2</wp:wxr_version>
  <wp:base_site_url>https://old.example</wp:base_site_url>
  <wp:base_blog_url>https://old.example</wp:base_blog_url>
  ${items.join('')}
</channel>
</rss>`;

// PHP's serialize(), for the fields' settings.
const php = (value: unknown): string => {
  if (typeof value === 'number') return `i:${value};`;
  if (typeof value === 'string') return `s:${new TextEncoder().encode(value).length}:"${value}";`;
  if (Array.isArray(value)) return `a:${value.length}:{${value.map((v, i) => `i:${i};${php(v)}`).join('')}}`;
  const entries = Object.entries(value as Record<string, unknown>);
  return `a:${entries.length}:{${entries.map(([k, v]) => `${php(k)}${php(v)}`).join('')}}`;
};
const field = (id: number, key: string, name: string, label: string, settings: Record<string, unknown>, parent = 100, order = 0): string =>
  item({ id, type: 'acf-field', title: label, name: key, excerpt: name, body: php(settings), parent, order });

const pictures = [
  item({ id: 50, type: 'attachment', title: 'Front', name: 'front', url: 'https://old.example/wp-content/uploads/front.jpg', meta: { _wp_attachment_image_alt: 'The front' } }),
  item({ id: 51, type: 'attachment', title: 'Side', name: 'side', url: 'https://old.example/wp-content/uploads/side.jpg', meta: { _wp_attachment_image_alt: 'The side' } }),
  item({ id: 52, type: 'attachment', title: 'Plans', name: 'plans', url: 'https://old.example/wp-content/uploads/plans.pdf' }),
];
const defined = [
  item({ id: 100, type: 'acf-field-group', title: 'Project', name: 'group_1' }),
  field(101, 'field_client', 'client', 'Client', { type: 'text' }),
  field(102, 'field_kind', 'kind', 'Kind', { type: 'select', choices: { house: 'A house', school: 'A school' } }),
  field(103, 'field_photo', 'photo', 'Main photo', { type: 'image' }),
  field(104, 'field_done', 'done', 'Finished on', { type: 'date_picker' }),
  field(105, 'field_award', 'award', 'Won an award', { type: 'true_false' }),
  field(106, 'field_team', 'team', 'Team', { type: 'repeater' }),
  field(107, 'field_team_name', 'name', 'Name', { type: 'text' }, 106, 0),
  field(108, 'field_team_role', 'role', 'Role', { type: 'text' }, 106, 1),
  field(109, 'field_shots', 'shots', 'Shots', { type: 'gallery' }),
  field(110, 'field_related', 'related', 'Related', { type: 'relationship' }),
  field(111, 'field_map', 'map', 'Where', { type: 'google_map' }),
  field(112, 'field_plans', 'plans', 'Plans', { type: 'file' }),
];
const values = (o: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => [[k, v], [`_${k}`, `field_${k.replace(/_\d+_/, '_')}`]]));
const projects = [
  item({
    id: 10,
    type: 'project',
    title: 'Oak House',
    name: 'oak-house',
    body: '<p>A house of oak.</p>',
    meta: values({ client: 'The Popescus', kind: 'house', photo: '50', done: '20240315', award: '1', team: '2', team_0_name: 'Ana', team_0_role: 'Architect', team_1_name: 'Ion', team_1_role: 'Builder', shots: php(['50', '51']), related: php(['11']), map: 'a:0:{}', plans: '52' }),
  }),
  item({ id: 11, type: 'project', title: 'Hill School', name: 'hill-school', body: '<p>A school.</p>', meta: values({ client: 'The town', kind: 'school', award: '0', related: php(['10']) }) }),
];

describe('Advanced Custom Fields (ADR 0150)', () => {
  test("its fields become the type's own, each value as its kind; what has no field is named", () => {
    const plan = planImport(wxr([...pictures, ...defined, ...projects]), TODAY, { types: ['project'] });
    const type = plan.types.find((t) => t.id === 'project') as ContentType;
    expect(type.fields.map((f) => [f.key, f.kind])).toEqual([
      ['client', 'text'], ['kind', 'choice'], ['photo', 'image'], ['done', 'date'], ['award', 'yesno'], ['team', 'group'], ['shots', 'group'], ['related', 'entries'], ['plans', 'file'],
    ]);
    expect(type.fields.find((f) => f.key === 'kind')?.options).toEqual(['A house', 'A school']);
    expect(type.fields.find((f) => f.key === 'related')).toMatchObject({ to: 'project', many: true });
    const oak = plan.entries.project?.find((e) => e.slug === 'oak-house');
    expect(oak?.fields).toEqual({
      client: 'The Popescus',
      kind: 'A house',
      photo: { src: 'https://old.example/wp-content/uploads/front.jpg', alt: 'The front' },
      done: '2024-03-15',
      award: true,
      team: [{ name: 'Ana', role: 'Architect' }, { name: 'Ion', role: 'Builder' }],
      shots: [{ picture: { src: 'https://old.example/wp-content/uploads/front.jpg', alt: 'The front' } }, { picture: { src: 'https://old.example/wp-content/uploads/side.jpg', alt: 'The side' } }],
      related: ['hill-school'],
      plans: { src: 'https://old.example/wp-content/uploads/plans.pdf', label: 'Plans' },
    });
    expect(plan.entries.project?.find((e) => e.slug === 'hill-school')?.fields).toMatchObject({ award: false, related: ['oak-house'] });
    expect(plan.images).toContain('https://old.example/wp-content/uploads/side.jpg');
    // The file is a document: the import copies it into the library (ADR 0169 d10).
    expect(plan.documents).toEqual([{ url: 'https://old.example/wp-content/uploads/plans.pdf', title: 'Plans' }]);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('Project (Client, Kind');
    expect(notes).toContain('(a map): Where');
    // ACF's own records are not offered as content.
    expect(plan.others.map((o) => o.type)).not.toContain('acf-field');
  });

  test("a field's file that is a document is copied, and the field leads to its fixed address (ADR 0169 d10)", async () => {
    const plan = planImport(wxr([...pictures, ...defined, ...projects]), TODAY, { types: ['project'] });
    const store = await Store.open(':memory:');
    await store.setSiteStyle(plain);
    const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
    const report = await runImport(store, plan, { fetchImage: async (url) => (url.endsWith('.pdf') ? new TextEncoder().encode('%PDF-1.4\n%%EOF\n') : PNG), fresh: false });
    expect(report.documents).toBe(1);
    expect((await store.entryDraft('project', 'oak-house'))?.fields?.plans).toEqual({ src: '/media/documents/plans.pdf', label: 'Plans' });
    await store.close();
  });

  test('without its definitions, the fields are read from their values', () => {
    const plan = planImport(wxr([...pictures, ...projects]), TODAY, { types: ['project'] });
    const type = plan.types.find((t) => t.id === 'project') as ContentType;
    const kinds = Object.fromEntries(type.fields.map((f) => [f.key, f.kind]));
    expect(kinds).toMatchObject({ client: 'text', photo: 'image', done: 'date', award: 'yesno', team: 'group', shots: 'group', plans: 'file' });
    expect(type.fields.find((f) => f.key === 'client')?.label).toBe('Client');
    expect(plan.entries.project?.find((e) => e.slug === 'oak-house')?.fields).toMatchObject({ done: '2024-03-15', team: [{ name: 'Ana', role: 'Architect' }, { name: 'Ion', role: 'Builder' }] });
  });

  test('a category brought into a type the site has: its fields joined to those the type has, the rest added, and written', async () => {
    const work: ContentType = { id: 'work', name: 'Work', singular: 'Work', path: 'work', dated: false, categories: true, feed: false, fields: [{ key: 'client', label: 'Client', kind: 'text' }] };
    const posts = [
      item({ id: 20, type: 'post', title: 'Oak House', name: 'oak-house', body: '<p>Oak.</p>', link: 'https://old.example/2026/11/oak-house/', extra: '<category domain="category" nicename="projects"><![CDATA[Projects]]></category><category domain="category" nicename="wood"><![CDATA[Wood]]></category>', meta: values({ client: 'The Popescus', year: '2024' }) }),
      item({ id: 21, type: 'post', title: 'News', name: 'news', body: '<p>Hello.</p>', link: 'https://old.example/2026/11/news/' }),
    ];
    const plan = planImport(wxr(['<wp:category><wp:term_id>3</wp:term_id><wp:category_nicename><![CDATA[projects]]></wp:category_nicename><wp:category_parent><![CDATA[]]></wp:category_parent><wp:cat_name><![CDATA[Projects]]></wp:cat_name></wp:category>', ...posts]), TODAY, { categories: ['projects:work'], siteTypes: [work] });
    expect(plan.types).toEqual([]);
    expect(plan.into).toEqual([{ id: 'work', fields: [{ key: 'year', label: 'Year', kind: 'number' }] }]);
    expect(plan.entries.work?.[0]).toMatchObject({ slug: 'oak-house', categories: ['Wood'], fields: { client: 'The Popescus', year: 2024 } });
    expect(plan.posts.map((p) => p.slug)).toEqual(['news']);
    expect(plan.redirects).toContainEqual({ from: '/2026/11/oak-house/', to: '/work/oak-house/' });
    expect(plan.redirects).toContainEqual({ from: '/category/projects/', to: '/work/' });

    const store = await Store.open(':memory:');
    await store.setSiteStyle(plain);
    await store.setSite({ ...(await store.site()), types: [...(await store.site()).types, work] });
    const report = await runImport(store, plan, { fetchImage: null, fresh: false });
    expect(report.entries).toBe(1);
    expect((await store.site()).types.find((t) => t.id === 'work')?.fields.map((f) => f.key)).toEqual(['client', 'year']);
    expect((await store.entryDraft('work', 'oak-house'))?.fields).toEqual({ client: 'The Popescus', year: 2024 });
  });

  test('a kind brought into a type the site has; one already made by an earlier import takes the entries', () => {
    const people: ContentType = { id: 'people', name: 'People', singular: 'Person', path: 'people', dated: false, categories: false, feed: false, fields: [] };
    const plan = planImport(wxr(projects), TODAY, { types: ['project:people'], siteTypes: [people] });
    expect(plan.types).toEqual([]);
    expect(plan.entries.people?.map((e) => e.slug)).toEqual(['oak-house', 'hill-school']);
    // `related` links to entries of the type they went into.
    expect(plan.into?.[0]?.fields.find((f) => f.key === 'related')).toMatchObject({ kind: 'entries', to: 'people' });
    const again = planImport(wxr(projects), TODAY, { types: ['project'], siteTypes: [{ ...people, id: 'project', name: 'Project', path: 'project' }] });
    expect(again.types).toEqual([]);
    expect(again.entries.project).toHaveLength(2);
  });

  test('every other kind ACF has; more than a type holds is named; a translation keeps its own words', () => {
    const more = [
      item({ id: 300, type: 'acf-field-group', title: 'More', name: 'group_2' }),
      field(301, 'field_about', 'about', 'About', { type: 'textarea' }, 300),
      field(302, 'field_story', 'story', 'Story', { type: 'wysiwyg' }, 300),
      field(303, 'field_site', 'site', 'Site', { type: 'url' }, 300),
      field(304, 'field_press', 'press', 'Press', { type: 'link' }, 300),
      field(305, 'field_home', 'home', 'Home page', { type: 'page_link' }, 300),
      field(306, 'field_tools', 'tools', 'Tools', { type: 'checkbox', choices: { saw: 'Saw', axe: 'Axe' } }, 300),
      field(307, 'field_size', 'size', 'Size', { type: 'select', multiple: 1, choices: { s: 'Small', l: 'Large' } }, 300),
      field(308, 'field_mixed', 'mixed', 'Mixed', { type: 'post_object' }, 300),
      field(309, 'field_rows', 'rows', 'Rows', { type: 'repeater' }, 300),
      field(310, 'field_rows_link', 'link', 'Link', { type: 'relationship' }, 309),
      field(311, 'field_rows_note', 'note', 'Note', { type: 'number' }, 309, 1),
      field(312, 'field_empty', 'empty', 'Empty', { type: 'repeater' }, 300),
      field(313, 'field_empty_map', 'map', 'Map', { type: 'google_map' }, 312),
      field(314, 'field_box', 'box', 'Box', { type: 'group' }, 300),
      field(315, 'field_box_width', 'width', 'Width', { type: 'number' }, 314),
      field(316, 'field_when', 'when', 'When', { type: 'date_time_picker' }, 300),
      field(317, 'field_gone', 'gone', 'Gone', { type: 'relationship' }, 300),
      field(318, 'field_extra', 'extra', 'Extra', { type: 'text' }, 300),
      field(319, 'field_last', 'last', 'Last', { type: 'text' }, 300),
    ];
    const page = item({ id: 70, type: 'page', title: 'Home', name: 'home-page' });
    const post = item({ id: 71, type: 'post', title: 'A post', name: 'a-post' });
    const own = (lang: string, group: string) => ({ _wpml_import_language_code: lang, _wpml_import_translation_group: group });
    const entries = [
      item({
        id: 80,
        type: 'work',
        title: 'Barn',
        name: 'barn',
        meta: {
          ...own('en', 'w1'),
          _box: 'field_box',
          box: '',
          ...values({ about: 'Old\nbarn', story: '<p>One</p><p>Two <b>three</b></p>', site: 'https://barn.example/', press: php({ title: 'In the news', url: 'https://news.example/barn' }), home: '70', tools: php(['saw', 'axe']), size: php(['s']), mixed: '70', rows: '1', rows_0_link: php(['81']), rows_0_note: '5', empty: '0', box_width: '30', when: '2024-05-01 18:30:00', gone: php(['81', '999']), extra: 'More', last: 'Cut' }),
        },
      }),
      item({ id: 81, type: 'work', title: 'Mill', name: 'mill', meta: { ...own('en', 'w2'), ...values({ mixed: '71', about: 'A mill' }) } }),
      item({ id: 82, type: 'work', title: 'Hambar', name: 'hambar', meta: { ...own('ro', 'w1'), ...values({ about: 'Hambar\nvechi' }) } }),
    ];
    const plan = planImport(wxr([page, post, ...more, ...entries]), TODAY, { types: ['work'] });
    const type = plan.types.find((t) => t.id === 'work') as ContentType;
    expect(type.fields).toHaveLength(12);
    expect(Object.fromEntries(type.fields.map((f) => [f.key, f.kind]))).toMatchObject({ about: 'longtext', story: 'longtext', site: 'link', press: 'link', home: 'link', tools: 'text', size: 'text', rows: 'group', box_width: 'number', when: 'date', gone: 'entries' });
    const barn = plan.entries.work?.find((e) => e.slug === 'barn');
    expect(barn?.fields).toMatchObject({
      about: 'Old\nbarn',
      story: 'One\nTwo three',
      site: { label: 'barn.example', href: 'https://barn.example/' },
      press: { label: 'In the news', href: 'https://news.example/barn' },
      home: { label: 'Home', href: '/home-page/' },
      extra: 'More',
      tools: 'Saw, Axe',
      size: 'Small',
      rows: [{ note: 5 }],
      box_width: 30,
      when: '2024-05-01',
      gone: ['mill'],
    });
    expect(barn?.translations?.ro?.values).toEqual({ about: 'Hambar\nvechi' });
    const notes = plan.notes.join('\n');
    expect(notes).toContain('Mixed');
    expect(notes).toContain('Rows: Link');
    expect(notes).toContain('(a list without fields that can come): Empty');
    expect(notes).toContain('Last (Work)');
    expect(notes).toContain('the hours were left out: When');
    expect(notes).toContain('only those that came are linked: Gone');
  });

  test('read from values: links, addresses, long text and choices', () => {
    const entries = [
      item({ id: 90, type: 'work', title: 'One', name: 'one', meta: values({ press: php({ url: 'https://n.example/' }), site: 'https://one.example', story: '<p>Hi</p>', long: 'a\nb', count: '12', at: '2024-01-02 10:00:00', tags: php({ a: 'x' }) }) }),
    ];
    const type = planImport(wxr(entries), TODAY, { types: ['work'] }).types[0] as ContentType;
    expect(Object.fromEntries(type.fields.map((f) => [f.key, f.kind]))).toEqual({ press: 'link', site: 'link', story: 'longtext', long: 'longtext', count: 'number', at: 'date', tags: 'text' });
  });

  test("a page's or a post's fields are named, since they have no fields here", () => {
    const post = item({ id: 30, type: 'post', title: 'Hello', name: 'hello', meta: values({ mood: 'happy' }) });
    expect(planImport(wxr([post]), TODAY).notes.join('\n')).toContain('Pages and posts have no fields of their own here');
  });
});

describe('galleries (ADR 0150)', () => {
  test("a block editor's gallery is a gallery block, with each picture's caption and its own", () => {
    const page = item({
      id: 40,
      type: 'page',
      title: 'Work',
      name: 'work',
      body: '<!-- wp:gallery --><figure class="wp-block-gallery has-nested-images"><figure class="wp-block-image"><img src="https://old.example/wp-content/uploads/front.jpg" alt="Front"/><figcaption>The front</figcaption></figure><figure class="wp-block-image"><img src="https://old.example/wp-content/uploads/side.jpg" alt="Side"/></figure><figcaption class="blocks-gallery-caption">Oak House</figcaption></figure><!-- /wp:gallery -->',
    });
    const plan = planImport(wxr([...pictures, page]), TODAY);
    const gallery = plan.pages.find((p) => p.slug === 'work')?.blocks.find((b) => b.type === 'gallery');
    expect(gallery?.content).toEqual({
      title: '',
      intro: 'Oak House',
      images: [
        { image: { src: 'https://old.example/wp-content/uploads/front.jpg', alt: 'Front' }, caption: 'The front' },
        { image: { src: 'https://old.example/wp-content/uploads/side.jpg', alt: 'Side' }, caption: '' },
      ],
    });
  });

  test('a shortcode inside a paragraph is a gallery too; more than 48 pictures go on in the next block', () => {
    const many = Array.from({ length: 50 }, (_, i) => item({ id: 200 + i, type: 'attachment', title: `P${i}`, name: `p${i}`, url: `https://old.example/wp-content/uploads/p${i}.jpg` }));
    const page = item({ id: 41, type: 'page', title: 'All', name: 'all', body: `<p>Look [gallery ids="${many.map((_, i) => 200 + i).join(',')}"] at these.</p>` });
    const blocks = planImport(wxr([...many, page]), TODAY).pages.find((p) => p.slug === 'all')?.blocks ?? [];
    const galleries = blocks.filter((b) => b.type === 'gallery').map((b) => (b.content as { images: unknown[] }).images.length);
    expect(galleries).toEqual([48, 2]);
  });
});

describe("a WooCommerce shop's products in other languages (ADR 0150)", () => {
  const PRODUCTS: ContentType = { id: 'products', name: 'Products', singular: 'Product', path: 'products', dated: false, categories: true, feed: false, fields: [], schema: 'product', sells: true };
  const product = (o: { id: number; title: string; name: string; body: string; lang: string; group?: string; price?: string; wpml: boolean; review?: string }) =>
    item({
      id: o.id,
      type: 'product',
      title: o.title,
      name: o.name,
      body: o.body,
      link: `https://old.example/${o.lang === 'en' ? '' : `${o.lang}/`}product/${o.name}/`,
      extra: `<category domain="product_type" nicename="simple"><![CDATA[simple]]></category>${
        o.wpml ? '' : `<category domain="language" nicename="${o.lang}"><![CDATA[${o.lang}]]></category>${o.group ? `<category domain="post_translations" nicename="${o.group}"><![CDATA[${o.group}]]></category>` : ''}`
      }${o.review ? `<wp:comment><wp:comment_id>9</wp:comment_id><wp:comment_author><![CDATA[Maria]]></wp:comment_author><wp:comment_date>2026-11-03 10:00:00</wp:comment_date><wp:comment_content><![CDATA[${o.review}]]></wp:comment_content><wp:comment_approved>1</wp:comment_approved><wp:comment_type>review</wp:comment_type><wp:comment_parent>0</wp:comment_parent><wp:commentmeta><wp:meta_key>rating</wp:meta_key><wp:meta_value>5</wp:meta_value></wp:commentmeta></wp:comment>` : ''}`,
      meta: { _regular_price: o.price ?? '20', _price: o.price ?? '20', _product_attributes: php({ material: { name: 'Material', value: o.lang === 'en' ? 'Clay' : 'Lut', is_visible: 1, is_variation: 0, is_taxonomy: 0, position: 0 } }), ...(o.wpml ? { _wpml_import_language_code: o.lang, ...(o.group ? { _wpml_import_translation_group: o.group } : {}) } : {}) },
    });
  const file = (wpml: boolean) =>
    wxr([
      product({ id: 60, title: 'Blue mug', name: 'blue-mug', body: '<p>A blue mug.</p>', lang: 'en', group: 'g1', wpml }),
      product({ id: 61, title: 'Cană albastră', name: 'cana-albastra', body: '<p>O cană albastră.</p>', lang: 'ro', group: 'g1', price: '99', wpml, review: 'Foarte frumoasă.' }),
      product({ id: 62, title: 'Ulcior', name: 'ulcior', body: '<p>Doar în română.</p>', lang: 'ro', wpml }),
    ]);

  for (const wpml of [false, true]) {
    test(`${wpml ? 'WPML' : 'Polylang'}: each translation beside its product, one only in Romanian alone, its reviews the product's`, () => {
      const plan = planImport(file(wpml), TODAY, { shop: { type: PRODUCTS, answers: wooAnswers({}, 'RON') } });
      const products = plan.shop?.products ?? [];
      expect(products.map((p) => p.slug).sort()).toEqual(['blue-mug', 'ulcior']);
      const mug = products.find((p) => p.slug === 'blue-mug');
      expect(mug?.product.price).toBe(2000);
      expect(mug?.translations?.ro).toMatchObject({ slug: 'cana-albastra', title: 'Cană albastră' });
      const words = JSON.stringify(mug?.translations?.ro?.blocks);
      expect(words).toContain('O cană albastră.');
      // Its own table of attributes, in its language.
      expect(words).toContain('Lut');
      expect(products.find((p) => p.slug === 'ulcior')?.only).toBe('ro');
      expect(plan.shop?.reviews).toEqual([expect.objectContaining({ product: 'blue-mug', body: 'Foarte frumoasă.' })]);
      expect(plan.redirects).toContainEqual({ from: '/ro/product/cana-albastra/', to: '/ro/products/cana-albastra/' });
      expect(plan.notes.join('\n')).not.toContain('Products in other languages were not brought');
    });
  }
});
