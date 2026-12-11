/**
 * A site that uses everything a page's frame holds (ADR 0113): two languages,
 * a menu with a group, a layout with a sidebar that lists the latest posts, a
 * pop-up for every page and one for a single page, a link to a pop-up in the
 * menu and in a page, the header's search and the scheme switch, a page behind
 * a password, a type for events with data for search engines, and entries.
 */
import { postsType } from '../src/core/index.ts';
import { Store } from '../src/site/store.ts';
import studio from '../styles/studio.json';

const TABLES = ['meta', 'pages', 'sections', 'entries', 'versions', 'built_files', 'built_state', 'search_docs'];

export const text = (words: string) => ({ id: `b_${Bun.hash(words).toString(16)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] } });

export const MENU = [
  { label: '', target: { kind: 'page', slug: '' }, children: [] },
  { label: 'More', target: { kind: 'none' }, children: [
    { label: '', target: { kind: 'page', slug: 'about' }, children: [] },
    { label: '', target: { kind: 'type', id: 'posts' }, children: [] },
  ] },
  { label: 'News', target: { kind: 'url', href: '#popup-news' }, children: [] },
  { label: '', target: { kind: 'page', slug: 'contact' }, children: [] },
];

export async function frameSite(address: string): Promise<Store> {
  const old = await Store.open(address);
  for (const table of TABLES) await old.rawForTests(`DROP TABLE IF EXISTS ${table}`);
  await old.close();
  const store = await Store.open(address);
  const posts = { ...postsType(), layout: 'side', translations: { ro: { name: 'Jurnal', singular: 'Articol', path: 'jurnal' } } };
  const events = { id: 'events', name: 'Events', singular: 'Event', path: 'events', dated: true, schema: 'event' };
  await store.setSite({
    name: 'Atelier & Co',
    url: 'https://example.com',
    languages: ['ro'],
    types: [posts, events],
    layouts: [{ id: 'side', name: 'Side', sidebar: 'right', side: 'latest' }],
    menu: MENU,
    header: { search: true },
    footer: 'Made of oak',
    footerLinks: [{ label: 'Privacy', href: '/about/' }],
    translations: { ro: { footer: 'Din stejar', action: null, footerLinks: [] } },
  });
  await store.setSiteStyle(studio);
  await store.publishSiteStyle();
  await store.saveSection({ slug: 'latest', title: 'Latest', blocks: [{ id: 'b_side', type: 'entries', content: { title: 'Latest', source: 'posts', count: 3 } }] });
  await store.publishSection('latest');
  await store.saveSection({ slug: 'news', title: 'News', blocks: [text('Our news letter.')], popup: { where: 'all', when: 'button', often: 'always', look: 'box' } });
  await store.publishSection('news');
  await store.saveSection({ slug: 'offer', title: 'Offer', blocks: [text('Ten percent off.')], popup: { where: 'pages', pages: ['about'], when: 'now', often: 'visit', look: 'bar' } });
  await store.publishSection('offer');
  await store.savePage({ slug: '', title: 'Home', blocks: [{ id: 'b_home', type: 'entries', content: { title: 'Latest', source: 'posts', count: 3 } }, { id: 'b_news', type: 'button', content: { label: 'Our news', href: '#popup-news' } }] });
  await store.publish('');
  await store.savePage({ slug: 'about', title: 'About', layout: 'side', blocks: [text('We make tables out of oak.')] });
  await store.publish('about');
  await store.savePage({ slug: 'contact', title: 'Contact', blocks: [text('Write to us.')] });
  await store.publish('contact');
  await store.savePage({ slug: 'ro', title: 'Acasă', blocks: [text('Bun venit.')] });
  await store.publish('ro');
  await store.savePage({ slug: 'ro/despre', title: 'Despre', blocks: [text('Facem mese.')] });
  await store.publish('ro/despre');
  for (let i = 1; i <= 6; i++) {
    await store.saveEntry('posts', { slug: `post-${i}`, title: `Post ${i}`, date: `2026-01-0${i}`, categories: ['Oak'], blocks: [text(`Words of post ${i}.`)], ...(i === 1 ? { translations: { ro: { slug: 'articol-1', title: 'Articol 1' } } } : {}) });
    await store.publishEntry('posts', `post-${i}`);
  }
  await store.saveEntry('events', { slug: 'fair', title: 'The fair', date: '2026-03-01', blocks: [text('Come along.')] });
  await store.publishEntry('events', 'fair');
  return store;
}
