/**
 * A site that draws everything a visitor can be shown (ADR 0132 d1), for the
 * accessibility check: every ready-made part and every block of the content
 * schema but an extension's, a form with every kind of field, a pop-up, a
 * blog with comments and a community, visitor accounts, and the shop with a
 * product in two sizes, one to download, a coupon and two ways to deliver.
 * Run: `bun e2e/fixtures/everything.ts site.db <smtp port>` on a site
 * `uhlaka init --start=demo` made; the site's mail goes to that port on this machine.
 */
import { BLOCKS, paragraphs, PATTERNS, patternBlocks, postsType } from '../../src/core/index.ts';
import { startEditor } from '../../src/site/server.ts';
import { Store } from '../../src/site/store.ts';
import { solidPng } from '../../test/fixtures/pictures.ts';

const store = await Store.open(String(process.argv[2]));
const editor = await startEditor(store, { listen: false, log: () => {} });
const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
  const response = await editor.fetch(
    new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
  );
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json().catch(() => null);
};

try {
  const picture = async (tag: number, alt: string) => ({ src: (await store.addMedia(solidPng(1200, 800, tag), `picture-${tag}.png`, true)).path, alt });
  const pictures = await Promise.all([1, 2, 3, 4].map((n) => picture(n, `Oak table number ${n}, in the workshop`)));
  const [first, second] = pictures as [{ src: string; alt: string }, { src: string; alt: string }];

  // A blog whose posts take comments from anyone, and a type for conversations, written by those signed in.
  // The business's profiles in the header (ADR 0152 d7).
  const before = await store.site();
  await store.setSite({
    ...before,
    business: { ...before.business, profiles: ['https://instagram.com/atelier', 'https://www.linkedin.com/company/atelier'] },
    header: { ...before.header, social: true },
    types: [
      { ...postsType(), comments: true },
      { ...postsType(), id: 'questions', name: 'Questions', single: 'Question', slug: 'questions', comments: true, commentsBy: 'signed', topics: true },
    ],
  });
  await store.publishPost(
    (
      await store.savePost({
        slug: 'a-table-for-twelve',
        title: 'A table for twelve',
        date: '2026-10-02',
        categories: ['Projects'],
        excerpt: 'Three metres of oak, carried up four floors in two pieces.',
        cover: first,
        blocks: [{ type: 'text', content: { body: paragraphs('The brief was short: a table the whole family fits around.') } }],
      })
    ).slug,
  );
  const comment = await store.addComment({ type: 'posts', entry: 'a-table-for-twelve', name: 'Ana', email: 'ana@example.com', body: 'Beautiful work.', consent: 'yes' });
  await store.approveComment(comment.id);
  // A long conversation's summary a moderator approved (ADR 0120 d7), drawn above the comments.
  await store.addSummary('posts', 'a-table-for-twelve', '', 'Readers ask how it was carried up; the answer is in two pieces.', 'AI writing', 20);
  await store.setSummary('posts', 'a-table-for-twelve', '', { show: 'Readers ask how it was carried up; the answer is in two pieces.' });

  // A form with every kind of field, in two steps, with prices and its total (ADR 0143).
  await store.setForms([
    ...(await store.forms()),
    {
      name: 'everything',
      title: 'Everything',
      base: 1000,
      fields: [
        { id: 's1', kind: 'step', label: 'About you' },
        { id: 'name', kind: 'text', label: 'Name', required: true },
        { id: 'email', kind: 'email', label: 'Email', required: true },
        { id: 'phone', kind: 'phone', label: 'Phone' },
        { id: 'guests', kind: 'number', label: 'Guests' },
        { id: 'day', kind: 'date', label: 'Day' },
        { id: 's2', kind: 'step', label: 'What you need' },
        { id: 'room', kind: 'select', label: 'Room', options: ['Garden', 'Hall'] },
        { id: 'for', kind: 'radio', label: 'For', options: ['Dinner', 'Event'], required: true },
        { id: 'extras', kind: 'checkboxes', label: 'Extras', options: ['Flowers', 'Music'], prices: [2500, 0] },
        { id: 'tickets', kind: 'number', label: 'Tickets', unit: 1500 },
        { id: 'plan', kind: 'file', label: 'The plan', accept: ['pictures', 'pdf'], most: 2 },
        { id: 'note', kind: 'textarea', label: 'Anything else' },
      ],
    },
  ]);

  // A pop-up opened by a button.
  await store.saveSection({ slug: 'offer', title: 'Our offer', blocks: [{ type: 'text', content: { body: paragraphs('Ten percent off your first table.') } }], popup: { where: 'all', when: 'button', often: 'always', look: 'box' } });
  await store.publishSection('offer');

  // Every block of the content schema, filled the way an owner fills it.
  const filled: Record<string, Record<string, unknown>> = {
    hero: { eyebrow: 'Since 1998', title: 'Every block', subtitle: 'One page with each block the site draws.', image: second, action: { label: 'See the offer', href: '#popup-offer' }, secondaryAction: { label: 'Write to us', href: '/contact/' } },
    image: { image: first, caption: 'The workshop in the morning.' },
    form: { form: 'everything', title: 'Book a visit', intro: 'Tell us what you need.' },
    contact: { title: 'Get in touch', text: 'We answer within a day.', email: 'hello@example.com', phone: '+40 722 000 000', address: 'Str. Lemnului 1, Cluj' },
    buttons: { items: [{ action: { label: 'Get in touch', href: '/contact/' } }, { action: { label: 'See our work', href: '/about/' } }] },
    embed: { url: 'https://www.openstreetmap.org/?mlat=46.77&mlon=23.59#map=16/46.77/23.59', title: 'Where we are' },
    video: { video: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: 'How a table is made' },
    audio: { audio: 'https://soundcloud.com/forss/flickermood', title: 'The workshop, heard' },
    gallery: { title: 'Our work', images: pictures.map((image) => ({ image, caption: image.alt })) },
    countdown: { title: 'The offer ends soon', until: { at: '2099-01-01T00:00:00Z', zone: 'Europe/Bucharest' }, end: 'hide' },
    community: { title: 'Community', count: 10, start: true },
    entries: { title: 'Latest posts', source: 'posts', count: 3, more: 'See all', related: false },
    section: { section: 'offer' },
  };
  const skip = new Set(['extension', 'own', 'entry', 'section']);
  const every = Object.entries(BLOCKS)
    .filter(([type]) => !skip.has(type))
    .map(([type, def]) => {
      const children = 'children' in def && def.children ? def.children() : type === 'group' ? [{ type: 'text', content: { body: paragraphs('A group of two columns.') } }, { type: 'image', content: { image: second } }] : undefined;
      return { type, content: { ...def.create(), ...(filled[type] ?? {}), ...(type === 'group' ? { columns: '1-1' } : {}) }, ...(children ? { children } : {}) };
    });
  // The same, sliding: a carousel of pictures, testimonials and entries.
  every.push({ type: 'gallery', content: { ...filled.gallery, title: 'Our work, one by one', slide: true } });
  every.push({ type: 'testimonials', content: { ...BLOCKS.testimonials.create(), slide: true } });
  // A video of the library with captions and a playlist, and a playlist of sounds (ADR 0152 d6).
  const file = async (bytes: Uint8Array, name: string) => ({ src: (await store.addMedia(bytes, name, false)).path });
  const mp4 = (tag: number) => new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypisom'), 0, 0, 2, 0, ...new TextEncoder().encode('isomiso2'), tag]);
  const mp3 = (tag: number) => new Uint8Array([...new TextEncoder().encode('ID3'), 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, tag]);
  const [film, film2, sound, sound2] = await Promise.all([file(mp4(1), 'table.mp4'), file(mp4(2), 'chair.mp4'), file(mp3(1), 'saw.mp3'), file(mp3(2), 'plane.mp3')]);
  const captions = await file(new TextEncoder().encode('WEBVTT\n\n00:00.000 --> 00:02.000\nThe saw starts.\n'), 'table.vtt');
  every.push({ type: 'video', content: { ...BLOCKS.video.create(), video: film, title: 'The table, filmed', captions, playlist: [{ video: film2, title: 'The chair, filmed' }] } });
  every.push({ type: 'audio', content: { ...BLOCKS.audio.create(), audio: sound, title: 'The saw', playlist: [{ audio: sound2, title: 'The plane' }] } });
  // A whole category of documents, long enough for its search, order and pages (ADR 0169 d9).
  const forms = await store.addDocumentCategory('Forms');
  for (let n = 1; n <= 27; n++) await store.addDocument(new TextEncoder().encode(`%PDF-1.7\n% form ${n}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`), { label: `Request form ${n}.pdf`, category: forms.id });
  every.push({ type: 'files', content: { ...BLOCKS.files.create(), title: 'Every form', category: forms.id, sort: 'date-desc' } });
  await store.savePage({ slug: 'everything', title: 'Every block', description: 'Every block the site draws.', blocks: every, inMenu: true });
  await store.publish('everything');

  // Every ready-made part, as an owner adds them, on a page of its own.
  await store.savePage({ slug: 'ready-made', title: 'Ready-made parts', description: 'Every ready-made part.', blocks: PATTERNS.flatMap((p) => patternBlocks(p.id)), inMenu: true });
  await store.publish('ready-made');

  // What an owner may get wrong, for the site check's Accessibility part (ADR 0132 d4): kept out of the pages the browser test reads.
  await store.savePage({
    slug: 'owner-mistakes',
    title: 'Owner mistakes',
    description: 'What the site check points out.',
    blocks: [
      { type: 'hero', content: { title: 'Owner mistakes' } },
      { type: 'text', content: { body: [{ type: 'heading', level: 4, children: [{ text: 'Too deep' }] }, { type: 'paragraph', children: [{ text: 'Our prices are ' }, { text: 'here', href: '/about/' }] }] }, style: { color: { value: '#cccccc' }, background: { value: '#ffffff' } } },
    ],
  });
  await store.publish('owner-mistakes');

  // A community page for the conversations.
  await store.savePage({ slug: 'community', title: 'Community', description: 'Questions and answers.', blocks: [{ type: 'community', content: filled.community }] });
  await store.publish('community');

  // Visitor accounts, open to all, which needs a mail server.
  await call('PUT', '/api/mail', { host: '127.0.0.1', security: 'plain', port: Number(process.argv[3] ?? 2525), from: 'site@example.com' });
  await call('PUT', '/api/visitors', { on: true, signup: 'open', privacy: '/about/', ways: { password: true, code: true, passkey: true, google: true, facebook: true }, providers: { google: { id: 'google-app', secret: 'google-secret' }, facebook: { id: 'facebook-app', secret: 'facebook-secret' } } });

  // The shop: a product in two sizes, one to download, a gift card, two ways to deliver, two to pay, a coupon, two currencies.
  await call('PUT', '/api/shop', { on: true });
  await store.saveEntry('products', { title: 'Oak stool', excerpt: 'A stool for the kitchen.', cover: first, product: { price: '250', sale: '220', options: [{ name: 'Height', values: ['45 cm', '65 cm'] }], counted: true, sku: 'STOOL', vat: 21 } });
  await store.saveEntry('products', { title: 'Plans for a table', excerpt: 'Drawings to build it yourself.', product: { price: '40', delivered: false } });
  // A gift card of the buyer's own value (ADR 0135 d2): the value typed, and who it is for.
  await store.saveEntry('products', { title: 'Gift card', excerpt: 'For someone who loves wood.', product: { giftCard: true, giftOwn: { min: '50', max: '1000' } } });
  for (const slug of ['oak-stool', 'plans-for-a-table', 'gift-card']) await store.publishEntry('products', slug);
  await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'oak-stool', stock: { '45 cm': 500, '65 cm': 0 } });
  await call('PUT', '/api/shop', {
    on: true,
    transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' },
    cod: true,
    shipping: [
      { name: 'Courier', price: '20', free: '500' },
      { name: 'Pick up', price: '0', pickup: 'Str. Lemnului 1, Cluj' },
    ],
    terms: '/about/',
    // A second currency (ADR 0134 d1): every price drawn in both, and the switcher in the header.
    currencies: [{ code: 'EUR', rate: 0.2, rounding: '99' }],
  });
  await call('PUT', '/api/shop/coupons', { code: 'WELCOME', kind: 'percent', value: '10' });
} finally {
  editor.stop();
  await store.close();
}
