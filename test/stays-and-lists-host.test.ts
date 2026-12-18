/**
 * What the program gained for stays, people's calendars and the newsletter in
 * HTML (ADR 0147): an order an extension makes for several nights, with a
 * coupon (d1, d2); a paid order given back whole when an extension asks, by
 * the way that paid (d3); block fields drawn from the page's entry and a
 * calendar by person, over a stay's days (d4); an issue drawn in HTML beside
 * its text, in the site's look, sent as `multipart/alternative` (d5).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, blockFieldShown, blocksMailHtml, cleanBlockPost, EXTENSION_FORMAT, fromOptions, issueHtml, mailLook, parseExtension, parseSiteStyle, PLAIN_LOOK } from '../src/core/index.ts';
import type { Refunder } from '../src/parts/shop/pages.ts';
import { productsTypeFor } from '../src/parts/shop/gate.ts';
import { openShop } from '../src/parts/shop/shop.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { type Mail, mailText } from '../src/site/mail.ts';
import { mailSchema, openMailQueue } from '../src/site/mail-queue.ts';
import { MIGRATIONS } from '../src/site/migrations.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import { calendarPeople, checkViews, monthOf } from '../src/view/index.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-stays-lists-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const id = () => `b_${Math.random().toString(36).slice(2, 10)}`;

describe('block fields drawn from the page’s entry', () => {
  const manifest = {
    name: 'stays',
    displayName: 'Stays',
    version: '1.0.0',
    uses: ['published'],
    actions: [{ name: 'book', label: 'Book' }],
    types: [{ trait: 'service', name: 'Services', sells: true, fields: [{ key: 'by', label: 'Booked by', kind: 'choice', options: ['time', 'night'] }, { key: 'who', label: 'People', kind: 'longtext' }] }],
    routes: [{ path: 'book', action: 'book', methods: ['POST'] }],
    blocks: [
      {
        name: 'book',
        label: 'Book',
        group: 'forms',
        route: 'book',
        fields: [
          { key: 'date', label: 'Day', kind: 'date', required: true },
          { key: 'time', label: 'Time', kind: 'time', when: { field: 'by', is: ['', 'time'] } },
          { key: 'until', label: 'Leave on', kind: 'date', required: true, when: { field: 'by', is: 'night' } },
          { key: 'who', label: 'With', kind: 'select', from: 'who' },
        ],
      },
    ],
  };

  test('a choice from an entry’s lines, and a field only on some entries’ pages; the server never needs either', () => {
    const parsed = parseExtension({ format: EXTENSION_FORMAT, manifest, code: 'export const actions = {}' });
    expect(parsed.problems).toEqual([]);
    const [date, time, until, who] = parsed.pkg!.manifest.blocks[0]!.fields;
    expect(time).toMatchObject({ when: { field: 'by', is: ['', 'time'] } });
    expect(until).toMatchObject({ required: true, when: { field: 'by', is: ['night'] } });
    expect(who).toMatchObject({ kind: 'select', from: 'who', options: [] });
    expect(date!.when).toBeUndefined();

    // Drawn by the entry's fields.
    expect(blockFieldShown(time!, {})).toBe(true);
    expect(blockFieldShown(time!, { by: 'night' })).toBe(false);
    expect(blockFieldShown(until!, { by: 'night' })).toBe(true);
    expect(blockFieldShown(until!, null)).toBe(false);
    expect(blockFieldShown(who!, { who: 'Ana\n\n Maria \nAna' })).toBe(true);
    expect(blockFieldShown(who!, { who: '' })).toBe(false);
    expect(fromOptions('Ana\n\n Maria \nAna')).toEqual(['Ana', 'Maria']);

    // The page asks for a field drawn on some pages; the server takes it empty, and any one line from the entry.
    const block = parsed.pkg!.manifest.blocks[0]!;
    expect(cleanBlockPost(block, new URLSearchParams({ date: '2026-12-20' }))).toEqual({ fields: { date: '2026-12-20', time: null, until: null, who: null }, problems: [] });
    expect(cleanBlockPost(block, new URLSearchParams({ date: '2026-12-20', until: '2026-12-23', who: 'Room  2' })).fields).toMatchObject({ until: '2026-12-23', who: 'Room 2' });
    expect(cleanBlockPost(block, new URLSearchParams({ date: '2026-12-20', until: 'soon' })).problems).toEqual(['until: not a date']);
  });

  test('"from" only on a choice, "when" with a field and a value', () => {
    const bad = (field: Record<string, unknown>) =>
      parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest, blocks: [{ ...manifest.blocks[0], fields: [field] }] }, code: 'export const actions = {}' }).problems.join('; ');
    expect(bad({ key: 'x', label: 'X', kind: 'text', from: 'who' })).toContain('"from" names a field of the entry, on a choice');
    expect(bad({ key: 'x', label: 'X', kind: 'select' })).toContain('a choice needs its options');
    expect(bad({ key: 'x', label: 'X', kind: 'text', when: { field: 'by' } })).toContain('"when" is');
  });
});

describe('a calendar by person, a stay over its days', () => {
  const collections = [{ name: 'bookings', label: 'Bookings', fields: [{ key: 'start', label: 'Starts', kind: 'datetime' }, { key: 'end', label: 'Ends', kind: 'datetime' }, { key: 'who', label: 'Person or room', kind: 'text' }, { key: 'label', label: 'Booking', kind: 'text' }] }];
  const view = { spec: 'uhlaka.view/1', id: 'calendar', title: 'Bookings', place: 'shop', type: 'calendar', collection: 'bookings', date: 'start', name: 'label', until: 'end', by: 'who' };

  test('checked against the collection', () => {
    expect(checkViews([view], { collections, actions: [] }).problems).toEqual([]);
    expect(checkViews([{ ...view, until: 'who' }], { collections, actions: [] }).problems.join()).toContain('is not a date or a date and time');
    expect(checkViews([{ ...view, by: 'nobody' }], { collections, actions: [] }).problems.length).toBeGreaterThan(0);
  });

  test('a stay is drawn from the day it arrives to the day it leaves, across months; each person’s calendar apart', () => {
    const rows = [
      { id: 'a', start: '2026-12-30T14:00', end: '2027-01-02T11:00', who: 'Room 2', label: 'Ana' },
      { id: 'b', start: '2026-12-31T10:00', end: '2026-12-31T11:00', who: 'Ana', label: 'Ion' },
      { id: 'c', start: '2026-12-05T10:00', end: '', who: '', label: 'Old' },
    ];
    const december = monthOf('2026-12', rows, 'start', 'end');
    expect(Object.fromEntries(Object.entries(december.on).map(([day, r]) => [day, r.map((x) => x.id)]))).toEqual({ '2026-12-05': ['c'], '2026-12-30': ['a'], '2026-12-31': ['a', 'b'] });
    const january = monthOf('2027-01', rows, 'start', 'end');
    expect(Object.keys(january.on)).toEqual(['2027-01-01', '2027-01-02']);
    // Without `until`, as before: only its first day.
    expect(Object.keys(monthOf('2027-01', rows, 'start').on)).toEqual([]);
    expect(calendarPeople(rows, 'who')).toEqual(['Ana', 'Room 2']);
  });
});

describe('an issue drawn in HTML', () => {
  const blocks = [
    { id: id(), type: 'text', content: { body: [{ type: 'heading', level: 2, children: [{ text: 'Kiln <fixed>' }] }, { type: 'paragraph', children: [{ text: 'Read ' }, { text: 'more', href: '/blog/kiln/', marks: ['bold'] }] }, { type: 'list', ordered: false, items: [[{ text: 'one' }], [{ text: 'two' }]] }] } },
    { id: id(), type: 'image', content: { image: { src: '/media/kiln.webp', alt: 'The kiln "open"' } } },
    { id: id(), type: 'text', who: { people: 'signed' }, content: { body: [{ type: 'paragraph', children: [{ text: 'Members only' }] }] } },
    { id: id(), type: 'code', content: { code: 'rm -rf /', language: 'sh' } },
  ] as unknown as Block[];

  test('the words, links made whole, pictures with their alt; hidden blocks and code left out; nothing unescaped', () => {
    const html = blocksMailHtml(blocks, PLAIN_LOOK, 'https://example.com');
    expect(html).toContain('>Kiln &lt;fixed&gt;</h2>');
    expect(html).toContain('<a href="https://example.com/blog/kiln/" style="color:#18181b;text-decoration:underline"><strong>more</strong></a>');
    expect(html).toContain('<li style="margin:0 0 6px">one</li>');
    expect(html).toContain('<img src="https://example.com/media/kiln.webp" alt="The kiln &quot;open&quot;"');
    expect(html).not.toContain('Members only');
    expect(html).not.toContain('rm -rf');
    expect(html).not.toContain('<script');
  });

  test('in the colours and type of the published style, light; a site without one is plain', () => {
    const { siteStyle } = parseSiteStyle(plain);
    const look = mailLook(siteStyle);
    expect(look.primary).toBe(siteStyle!.tokens.color.primary);
    expect(look.text).toBe(siteStyle!.tokens.color.text);
    expect(mailLook(null)).toEqual(PLAIN_LOOK);
    const page = issueHtml({ site: 'Studio & Co', title: 'December', body: '<p>x</p>', link: 'https://example.com/news/december/', unsubscribe: 'https://example.com/_/x/n/leave?s=1&k=a', language: 'en', look, words: { read: 'Read it on the site', why: 'You receive this because you signed up for the newsletter of {site}.', leave: 'Leave the newsletter' } });
    expect(page).toStartWith('<!DOCTYPE html><html lang="en">');
    expect(page).toContain('Studio &amp; Co');
    expect(page).toContain('href="https://example.com/news/december/"');
    expect(page).toContain('href="https://example.com/_/x/n/leave?s=1&amp;k=a"');
    expect(page).toContain('signed up for the newsletter of Studio &amp; Co.');
  });

  test('sent as multipart/alternative, the text first; a message without HTML stays plain text', () => {
    const plainOne = mailText({ from: 'site@example.com', to: 'ana@example.com', subject: 'Hi', text: 'Hello' }, new Date('2026-12-18T10:00:00Z'), 'one');
    expect(plainOne).toContain('Content-Type: text/plain; charset=utf-8');
    expect(plainOne).not.toContain('multipart');
    const both = mailText({ from: 'site@example.com', to: 'ana@example.com', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' }, new Date('2026-12-18T10:00:00Z'), 'two-3');
    expect(both).toContain('Content-Type: multipart/alternative; boundary="=_uhlaka_two3"');
    const text = both.indexOf('Content-Type: text/plain');
    const html = both.indexOf('Content-Type: text/html');
    expect(text).toBeGreaterThan(0);
    expect(html).toBeGreaterThan(text);
    expect(both).toContain(Buffer.from('<p>Hello</p>').toString('base64'));
    expect(both.trimEnd()).toEndWith('--=_uhlaka_two3--');
  });

  test('the queue keeps the HTML: a queue made before gains the column, and running the step again does nothing', async () => {
    const store = await Store.open(join(dir, 'queue.db'));
    const db = store.database();
    const old = mailSchema('sqlite')[0]!.replace(", html TEXT NOT NULL DEFAULT ''", '');
    await db.run(old);
    const step = MIGRATIONS.find((m) => m.to === 18)!;
    expect(step.what).toContain('HTML');
    await step.up(db, store);
    await step.up(db, store);
    expect(await store.hasColumn('mail_queue', 'html')).toBe(true);
    const sent: Mail[] = [];
    const queue = await openMailQueue(store, { mailer: async (m) => void sent.push(m), from: 'site@example.com' }, () => {});
    await queue.queue('ana@example.com', 'issue', { subject: 'December', text: 'Hello', html: '<p>Hello</p>' });
    await queue.queue('ion@example.com', 'confirm', { subject: 'Confirm', text: 'Press' });
    await queue.send(new Date(Date.now() + 1000));
    expect(sent.map((m) => [m.to, m.html ?? null])).toEqual([
      ['ana@example.com', '<p>Hello</p>'],
      ['ion@example.com', null],
    ]);
  });

  test('an extension asks for it by `html: true`, only with an entry of its own; the program draws it', async () => {
    const CODE = `export const actions = {
  send: async (input, host) => {
    const [issue] = await host.entries('issue');
    try {
      await host.mail.send(input.query.to, 'issue', { entry: input.query.none ? undefined : issue.type + '/' + issue.slug, link: issue.address, unsubscribe: '/_/x/letters/leave?s=1&k=abc', html: true });
      return 'sent';
    } catch (error) {
      return error.message;
    }
  },
  join: async () => null,
};`;
    const manifest = {
      name: 'letters',
      displayName: 'Letters',
      version: '1.0.0',
      uses: ['mail', 'published'],
      actions: [{ name: 'send', label: 'Send', uses: ['mail', 'published'] }, { name: 'join', label: 'Join' }],
      types: [{ trait: 'issue', name: 'Newsletter', singular: 'Issue', dated: true, fields: [] }],
      routes: [{ path: 'send', action: 'send', methods: ['GET'] }, { path: 'join', action: 'join', methods: ['POST'] }],
      blocks: [{ name: 'join', label: 'Sign up', group: 'forms', route: 'join', fields: [{ key: 'email', label: 'E-mail', kind: 'email', required: true }] }],
      mails: [{ name: 'issue', subject: '{title}', text: '{text}\n\n{link}\n{unsubscribe}' }],
    };
    const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });
    const store = await Store.open(join(dir, 'html-issue.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Studio', url: 'https://example.com', language: 'en', languages: [] });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const host = extensionHost(store);
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await host.enable('letters', true);
    host.close();
    const type = (await store.site()).types.find((t) => t.trait === 'letters/issue')!;
    await store.saveEntry(type.id, { title: 'December news', date: '2026-12-05', blocks: [{ id: id(), type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'The kiln is fixed.' }] }] } }] });
    await store.publishEntry(type.id, 'december-news');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (m: Mail) => void sent.push(m), from: 'site@example.com' });
    const send = (method: string, path: string, fields?: Record<string, string>) =>
      runtime.fetch(new Request(`https://example.com${path}`, { method, headers: fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}, body: fields ? new URLSearchParams(fields).toString() : undefined, redirect: 'manual' }));
    try {
      expect((await send('POST', '/_/x/letters/join', { block: 'join', back: '/', email: 'ana@example.com' })).status).toBeLessThan(400);
      expect(await (await send('GET', '/_/x/letters/send?to=ana@example.com&none=1')).text()).toBe('a message is drawn in HTML only from an entry of its own types');
      expect(await (await send('GET', '/_/x/letters/send?to=ana@example.com')).text()).toBe('sent');
      await runtime.chores(new Date(Date.now() + 1000));
      expect(sent).toHaveLength(1);
      expect(sent[0]!.text).toStartWith('The kiln is fixed.');
      expect(sent[0]!.html).toContain('<h1 style="');
      expect(sent[0]!.html).toContain('December news</h1>');
      expect(sent[0]!.html).toContain('The kiln is fixed.');
      expect(sent[0]!.html).toContain(`href="https://example.com/${type.path}/december-news/"`);
      expect(sent[0]!.html).toContain('Leave the newsletter');
    } finally {
      runtime.stop();
    }
  });
});

describe('an order for several nights, with a coupon, and given back when an extension asks', () => {
  async function shopWith(name: string, refunder?: Refunder) {
    const store = await Store.open(join(dir, `${name}.db`));
    await store.setSite({ name: 'Inn', url: 'https://example.com', language: 'en', languages: [] });
    await store.setShopSettings({ ...(await store.shopSettings()), on: true } as Awaited<ReturnType<Store['shopSettings']>>);
    const type = await productsTypeFor(store);
    const site = await store.site();
    await store.setSite({ ...site, types: [...site.types, type] });
    await store.saveEntry(type.id, { title: 'Double room', product: { price: '300', vat: 9 } });
    await store.publishEntry(type.id, 'double-room');
    const shop = await openShop(store, () => null, refunder ? () => refunder : () => null);
    await store.database().run("INSERT INTO shop_coupons (code, kind, value, ends, uses, used, minimum, created_at) VALUES ('WINTER', 'percent', 10, '', 1, 0, NULL, '2026-12-18')");
    return { store, shop };
  }

  test('three nights at the price of one, a coupon taken once, a bad one refused and nothing made', async () => {
    const { store, shop } = await shopWith('nights');
    const coupons = await store.database().rows<{ code: string }>('SELECT code FROM shop_coupons');
    expect(coupons.map((c) => c.code)).toEqual(['WINTER']);
    const made = await shop.lent.make({ product: 'products/double-room', detail: 'Arrive Sat 20 December, leave Tue 23 December (3 nights)', name: 'Ana Pop', email: 'ana@example.com', quantity: 3, coupon: 'winter' });
    expect(made.lines[0]).toMatchObject({ quantity: 3, price: 30000 });
    expect(made.totals).toMatchObject({ subtotal: 90000, coupon: 'WINTER', discount: 9000, total: 81000 });
    // Used up: refused, and no order made.
    await expect(shop.lent.make({ product: 'products/double-room', name: 'Ion', email: 'ion@example.com', quantity: 1, coupon: 'WINTER' })).rejects.toThrow('coupon: it has been used up');
    await expect(shop.lent.make({ product: 'products/double-room', name: 'Ion', email: 'ion@example.com', coupon: 'NOPE' })).rejects.toThrow('coupon: there is no such coupon, or it has ended');
    await expect(shop.lent.make({ product: 'products/double-room', name: 'Ion', email: 'ion@example.com', quantity: 0 })).rejects.toThrow('counts 1 to 366');
    await expect(shop.lent.make({ product: 'products/double-room', name: 'Ion', email: 'ion@example.com', quantity: 2.5 })).rejects.toThrow('counts 1 to 366');
    expect((await store.database().rows('SELECT id FROM shop_orders')).length).toBe(1);
  });

  test('given back whole by the way that paid; refused for a transfer, and `refundable` says so first', async () => {
    const asked: unknown[] = [];
    const refunder: Refunder = { can: async (way) => way === 'pay:card', refund: async (_way, ask) => (asked.push(ask.refund), 're_1') };
    const { store, shop } = await shopWith('refund', refunder);
    const made = await shop.lent.make({ product: 'products/double-room', name: 'Ana Pop', email: 'ana@example.com', quantity: 2 });
    // Paid by transfer: nothing given back by itself.
    await store.database().run("UPDATE shop_orders SET data = json_set(data, '$.payment', 'transfer') WHERE id = ?", [made.id]);
    await shop.lent.paid(made.id);
    expect((await shop.lent.get(made.id))?.refundable).toBe(false);
    await expect(shop.lent.refund(made.id, 'Bookings', 'Cancelled by the visitor')).rejects.toThrow('give the money back yourself');
    // Paid by a card whose extension gives money back.
    await store.database().run("UPDATE shop_orders SET data = json_set(data, '$.payment', 'pay:card') WHERE id = ?", [made.id]);
    expect((await shop.lent.get(made.id))?.refundable).toBe(true);
    const back = await shop.lent.refund(made.id, 'Bookings', 'Cancelled by the visitor');
    expect(back.state).toBe('refunded');
    expect(asked).toEqual([{ id: '1', amount: 60000, currency: 'RON', reason: 'Cancelled by the visitor' }]);
    expect((await shop.lent.get(made.id))?.refundable).toBe(false);
    await expect(shop.lent.refund(made.id, 'Bookings', '')).rejects.toThrow('money is given back only on an order that was paid and stands');
  });
});
