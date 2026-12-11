/**
 * What the program gained for bookings (ADR 0114): an order an extension
 * makes for one product, paid the way the buyer chooses on its page (d2); a
 * message to an address a visitor typed into one of the extension's blocks,
 * and to no other (d3); buttons that post on a page a route answers (d4); a
 * time of day in a block's form (d5); a screen in the Shop group (d6); and
 * a selling entry's price for the extension's own types (d7).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanBlockPost, EXTENSION_FORMAT, parseExtension } from '../src/core/index.ts';
import { cleanPosts, postsHtml } from '../src/site/extension-addresses.ts';
import { extensionHost } from '../src/site/extensions.ts';
import type { Mail } from '../src/site/mail.ts';
import { openMailQueue } from '../src/site/mail-queue.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { checkViews } from '../src/view/index.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-booking-host-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `export const actions = {
  pay: async (input) => ({ redirect: 'https://pay.example/c/' + input.order.number }),
  book: async (input, host) => {
    const [service] = await host.entries('service');
    if (!input.fields.when) return { page: { title: 'Free times', blocks: [], posts: [{ label: '10:00', values: { block: 'book', back: '/', form: 'f1', name: input.fields.name, email: input.fields.email, when: '10:00' } }] } };
    await host.mail.send(input.fields.email, 'booked', { name: input.fields.name, link: '/' });
    if (service.price === null) return { page: { title: 'Booked', blocks: [] } };
    const made = await host.orders.make({ product: service.type + '/' + service.slug, detail: 'Saturday, ' + input.fields.when, name: input.fields.name, email: input.fields.email, phone: '0722 000 000' });
    return { status: 303, headers: { location: new URL(made.link).pathname } };
  },
  other: async (input, host) => {
    try {
      await host.mail.send('someone@else.example', 'booked', {});
      return 'sent';
    } catch (error) {
      return error.message;
    }
  },
  forget: async (input, host) => (await host.mail.forget(input.query.address), 'ok'),
  price: async (input, host) => JSON.stringify((await host.entries('service')).map((e) => [e.slug, e.price, e.currency])),
};`;

const manifest = {
  name: 'booker',
  displayName: 'Booker',
  version: '1.0.0',
  egress: ['pay.example'],
  uses: ['orders', 'mail', 'published'],
  collections: [{ name: 'bookings', label: 'Bookings', fields: [{ key: 'start', label: 'Start', kind: 'datetime' }, { key: 'name', label: 'Name', kind: 'text' }] }],
  actions: [
    { name: 'pay', label: 'Pay' },
    { name: 'book', label: 'Book', uses: ['orders', 'mail', 'published'] },
    { name: 'other', label: 'Other', uses: ['mail'] },
    { name: 'forget', label: 'Forget', uses: ['mail'] },
    { name: 'price', label: 'Price', uses: ['published'] },
  ],
  types: [{ trait: 'service', name: 'Services', sells: true, fields: [{ key: 'minutes', label: 'Minutes', kind: 'number' }] }],
  routes: [
    { path: 'book', action: 'book', methods: ['POST'] },
    { path: 'other', action: 'other', methods: ['POST'] },
    { path: 'forget', action: 'forget', methods: ['POST'] },
    { path: 'price', action: 'price', methods: ['GET'] },
  ],
  blocks: [
    {
      name: 'book',
      label: 'Book',
      group: 'forms',
      route: 'book',
      fields: [
        { key: 'name', label: 'Name', kind: 'text', required: true },
        { key: 'email', label: 'E-mail', kind: 'email', required: true },
        { key: 'when', label: 'Time', kind: 'time' },
      ],
    },
  ],
  mails: [{ name: 'booked', subject: 'Booked on {site}', text: 'Hello {name},\n\nSee you.\n\n{link}' }],
  answers: [{ question: 'checkout.payment', action: 'pay', methods: [{ id: 'card', label: 'Card' }] }],
  views: [{ spec: 'uhlaka.view/1', id: 'calendar', title: 'Bookings', place: 'shop', type: 'calendar', collection: 'bookings', date: 'start', name: 'name' }],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function told(store: Store, sent: Mail[]): Promise<void> {
  const mailer = async (mail: Mail) => void sent.push({ ...mail, subject: mail.subject.replace(/ /g, ' '), text: mail.text.replace(/ /g, ' ') });
  await (await openMailQueue(store, { mailer, from: 'site@example.com' }, () => {})).send(new Date(Date.now() + 1000));
}

async function site(name: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Salon', url: 'https://example.com', language: 'en', languages: [] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  const editor = await startEditor(store, { listen: false, log: () => {}, from: 'site@example.com' });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };
  await call('PUT', '/api/shop', { on: true, terms: '/terms/', transfer: { on: true, holder: 'Salon SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' }, cod: true, shipping: [{ id: 'm1', name: 'Courier', price: '0' }] });
  const host = extensionHost(store);
  await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
  await host.enable('booker', true);
  host.close();
  // The type the extension brings, as turning it on makes it.
  const types = (await store.site()).types;
  const service = types.find((t) => t.trait === 'booker/service');
  expect(service).toMatchObject({ sells: true });
  await store.saveEntry(service!.id, { title: 'Haircut', product: { price: '80', vat: 21 }, fields: { minutes: 30 } });
  await store.publishEntry(service!.id, 'haircut');
  const runtime = startRuntime(store, { listen: false, log: () => {}, from: 'site@example.com' });
  const send = (method: string, path: string, fields?: Record<string, string>) =>
    runtime.fetch(new Request(`https://example.com${path}`, { method, headers: fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}, body: fields ? new URLSearchParams(fields).toString() : undefined, redirect: 'manual' }));
  return { store, call, send, service: service!, stop: () => (runtime.stop(), editor.stop()) };
}

describe('the extension format for bookings', () => {
  test('a time of day in a block, a screen in the Shop group', () => {
    const parsed = parseExtension(JSON.parse(PACKAGE));
    expect(parsed.problems).toEqual([]);
    const block = parsed.pkg!.manifest.blocks[0]!;
    expect(block.fields.map((f) => f.kind)).toEqual(['text', 'email', 'time']);
    expect(cleanBlockPost(block, new URLSearchParams({ name: 'Ana', email: 'ana@example.com', when: '09:30' })).problems).toEqual([]);
    expect(cleanBlockPost(block, new URLSearchParams({ name: 'Ana', email: 'ana@example.com', when: '9.30' })).problems).toEqual(['when: not a time of day']);
    expect(cleanBlockPost(block, new URLSearchParams({ name: 'Ana', email: 'ana@example.com', when: '24:00' })).problems).toEqual(['when: not a time of day']);
    expect(parsed.pkg!.manifest.views[0]).toMatchObject({ place: 'shop', type: 'calendar' });
    expect(checkViews([{ ...manifest.views[0], place: 'nowhere' }], { collections: manifest.collections, actions: [] }).problems.join()).toContain('"place" is where the screen shows');
  });

  test('buttons that post: at most 24, each with at most 12 values of words; drawn as forms with no script', () => {
    const posts = cleanPosts([{ label: ' 10:00 ', values: { when: '10:00', n: 2, bad: { x: 1 }, 'no space': 'x' } }, { label: '' }, 'x', ...Array.from({ length: 30 }, (_, i) => ({ label: `B${i}`, values: {} }))]);
    expect(posts[0]).toEqual({ label: '10:00', values: { when: '10:00', n: '2' } });
    expect(posts.length).toBe(22);
    const html = postsHtml('/_/x/booker/book?l=ro', [{ label: '<b>', values: { a: '"x"' } }]);
    expect(html).toContain('<form method="post" action="/_/x/booker/book?l=ro"');
    expect(html).toContain('<input type="hidden" name="a" value="&quot;x&quot;">');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<script');
  });
});

describe('a booking paid through the shop', () => {
  test('a page of free times posts back; the address typed may be written to, no other; an order made is paid the way chosen', async () => {
    const { store, call, send, service, stop } = await site('book');
    try {
      // A selling entry's price, in the smallest unit, and the site's currency.
      expect(await (await send('GET', '/_/x/booker/price')).text()).toBe('[["haircut",8000,"RON"]]');

      // No time: a page with one button for each free time, which posts the block again.
      let answer = await send('POST', '/_/x/booker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana Pop', email: 'Ana@Example.com' });
      expect(answer.status).toBe(200);
      const page = await answer.text();
      expect(page).toContain('data-route-posts');
      expect(page).toContain('<form method="post" action="/_/x/booker/book"');
      expect(page).toContain('<input type="hidden" name="when" value="10:00">');

      // The time chosen: the visitor is told at the address they typed, and sent to the order made.
      answer = await send('POST', '/_/x/booker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana Pop', email: 'Ana@Example.com', when: '10:00' });
      expect(answer.status).toBe(303);
      const path = answer.headers.get('location')!;
      expect(path).toMatch(/^\/_\/order\/[A-Za-z0-9_-]{20,}$/);
      const sent: Mail[] = [];
      await told(store, sent);
      expect(sent.map((m) => [m.to, m.subject]).slice(0, 2)).toEqual([
        ['ana@example.com', 'Booked on Salon'],
        ['ana@example.com', 'Your order 1 on Salon'],
      ]);
      expect(sent[0]!.text).toContain('Hello Ana Pop,');
      expect(sent[1]!.text).toContain('1 × Haircut (Saturday, 10:00): RON 80.00');
      expect(sent[1]!.text).not.toContain('Shipping');

      // Any other address is refused; one forgotten is refused too.
      expect(await (await send('POST', '/_/x/booker/other', {})).text()).toBe('an address is written to only when a visitor gave it in one of its blocks');

      const orders = (await call('GET', '/api/shop/orders')).body.orders as { id: string }[];
      const order = async () => (await call('GET', `/api/shop/orders?id=${orders[0]!.id}`)).body.order as { state: string; total: number; data: { payment: string; transfer: unknown; shipping: { id: string }; lines: { product: string; detail?: string; quantity: number; price: number }[] } };
      let o = await order();
      expect(o).toMatchObject({ state: 'waiting', total: 8000, data: { payment: '', shipping: { id: '' }, lines: [{ product: `${service.id}/haircut`, detail: 'Saturday, 10:00', quantity: 1, price: 8000 }] } });

      // The order's page: the time under the line, and the ways to pay, without payment on delivery.
      let shown = (await (await send('GET', path)).text()).replace(/\u00a0/g, ' ');
      expect(shown).toContain('<small data-line-detail>Saturday, 10:00</small>');
      expect(shown).toContain('data-order-choose');
      expect(shown).toContain('value="transfer"');
      expect(shown).toContain('value="booker:card"');
      expect(shown).not.toContain('value="cod"');
      expect(shown).toContain('Choose how you pay RON 80.00.');
      expect(shown).not.toContain('Delivered to');

      // A way that is not offered changes nothing; the card sends the buyer to the provider.
      expect((await send('POST', `${path}/pay`, { payment: 'cod' })).status).toBe(303);
      expect((await order()).data.payment).toBe('');
      answer = await send('POST', `${path}/pay`, { payment: 'booker:card' });
      expect(answer.status).toBe(303);
      expect(answer.headers.get('location')).toBe('https://pay.example/c/1');
      o = await order();
      expect(o.data.payment).toBe('booker:card');
      shown = await (await send('GET', path)).text();
      expect(shown).not.toContain('data-order-choose');
      expect(shown).toContain('data-order-pay-now');

      // Forgotten, the address is no longer kept.
      expect((await store.extensionRows('booker', '~addresses')).map((r) => r.address)).toEqual(['ana@example.com']);
      expect(await (await send('POST', '/_/x/booker/forget?address=Ana@example.com', {})).text()).toBe('ok');
      expect(await store.extensionRows('booker', '~addresses')).toEqual([]);
    } finally {
      stop();
    }
  });

  test('by transfer: the account is shown; a product with no price is not made an order', async () => {
    const { store, call, send, service, stop } = await site('transfer');
    try {
      const answer = await send('POST', '/_/x/booker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana', email: 'ana@example.com', when: '10:00' });
      const path = answer.headers.get('location')!;
      expect((await send('POST', `${path}/pay`, { payment: 'transfer' })).headers.get('location')).toBe(path);
      const shown = await (await send('GET', path)).text();
      expect(shown).toContain('RO49AAAA1B31007593840000');
      expect(shown).not.toContain('data-order-choose');
      // No price: free, and no order.
      await store.saveEntry(service.id, { title: 'Haircut', product: { price: '' }, fields: { minutes: 30 } });
      await store.publishEntry(service.id, 'haircut');
      const free = await send('POST', '/_/x/booker/book', { block: 'book', back: '/', form: 'f1', name: 'Ion', email: 'ion@example.com', when: '11:00' });
      expect(free.status).toBe(200);
      expect((await call('GET', '/api/shop/orders')).body.orders).toHaveLength(1);
    } finally {
      stop();
    }
  });
});
