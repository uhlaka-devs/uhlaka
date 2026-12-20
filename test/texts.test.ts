/**
 * Text messages (ADR 0153 d2): an extension that sends them answers
 * `sms.send`, as a payment extension answers `checkout.payment`; another
 * extension sends one with `host.sms.send`, only to a number a visitor typed
 * into one of its blocks with the box for text messages ticked, or to the
 * owner's own; the shop sends one to a buyer who ticked its box at checkout,
 * each message off until the owner turns it on.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanBlockPost, EXTENSION_FORMAT, extensionAsks, normalizeShopSettings, parseExtension } from '../src/core/index.ts';
import { callingCode, cleanNumber } from '../src/site/extension-addresses.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-texts-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** The extension that sends: it keeps each message it was asked for, and fails one that says so. */
const TEXTER = JSON.stringify({
  format: EXTENSION_FORMAT,
  manifest: {
    name: 'texter',
    displayName: 'Texter',
    version: '1.0.0',
    egress: ['sms.example'],
    collections: [{ name: 'sent', label: 'Sent', fields: [{ key: 'to', label: 'To', kind: 'text' }, { key: 'text', label: 'Text', kind: 'longtext' }, { key: 'what', label: 'What', kind: 'text' }, { key: 'from', label: 'From', kind: 'text' }, { key: 'language', label: 'Language', kind: 'text' }] }],
    actions: [{ name: 'send', label: 'Send a text message', writes: ['sent'] }],
    answers: [{ question: 'sms.send', action: 'send' }],
  },
  code: `export const actions = {
    send: async (input, host) => {
      if (input.text.includes('fail')) return { sent: false, error: 'the provider said no' };
      await host.collections.insert('sent', { to: input.to, text: input.text, what: input.what, from: input.from, language: input.language });
      return { sent: true };
    },
  };`,
});

/** The extension that asks: a block with a number and the box, and actions that text. */
const ASKER_MANIFEST = {
  name: 'asker',
  displayName: 'Asker',
  version: '1.0.0',
  uses: ['sms'],
  actions: [
    { name: 'book', label: 'Book', uses: ['sms'] },
    { name: 'forget', label: 'Forget', uses: ['sms'] },
  ],
  routes: [
    { path: 'book', action: 'book', methods: ['POST'] },
    { path: 'forget', action: 'forget', methods: ['POST'] },
  ],
  blocks: [
    {
      name: 'book',
      label: 'Book',
      group: 'forms',
      route: 'book',
      fields: [
        { key: 'name', label: 'Name', kind: 'text', required: true },
        { key: 'phone', label: 'Phone', kind: 'phone', required: true },
        { key: 'texts', label: 'Send me a text message about my booking', kind: 'texts', required: true },
      ],
    },
  ],
};
const ASKER = JSON.stringify({
  format: EXTENSION_FORMAT,
  manifest: ASKER_MANIFEST,
  code: `export const actions = {
    book: async (input, host) => {
      const said = [];
      for (const [to, text] of [[input.fields.phone, 'Booked, ' + input.fields.name + '.\\nSee you.'], ['owner', 'A new booking'], ['0733 999 999', 'Not given'], [input.fields.phone, 'fail now']]) {
        try {
          await host.sms.send(to, text, 'booking.made');
          said.push('sent');
        } catch (error) {
          said.push(error.message);
        }
      }
      return { body: JSON.stringify(said) };
    },
    forget: async (input, host) => (await host.sms.forget(input.query.number), 'ok'),
  };`,
});

const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string, packages: string[]) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Salon', url: 'https://example.com', language: 'en', languages: [] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  const editor = await startEditor(store, { listen: false, log: () => {} });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };
  const host = extensionHost(store);
  for (const pkg of packages) await host.install(pkg, (await host.offer(pkg)).sha256);
  host.close();
  const logged: string[] = [];
  const runtime = startRuntime(store, { listen: false, log: (line) => void logged.push(line) });
  const send = (method: string, path: string, fields?: Record<string, string>) =>
    runtime.fetch(new Request(`https://example.com${path}`, { method, headers: fields ? { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://example.com' } : { origin: 'https://example.com' }, body: fields ? new URLSearchParams(fields).toString() : undefined, redirect: 'manual' }));
  const sent = async () => (await store.extensionRows('texter', 'sent')).map((r) => ({ to: r.to, text: r.text, what: r.what, from: r.from })).sort((a, b) => `${a.to}${a.text}`.localeCompare(`${b.to}${b.text}`));
  return { store, call, send, runtime, sent, logged, stop: () => (runtime.stop(), editor.stop()) };
}

describe('the format for text messages', () => {
  test('a number in international form: written with + or 00, or with one 0 in the site’s country', () => {
    expect(cleanNumber('0722 123 456', '40')).toBe('+40722123456');
    expect(cleanNumber('+40 (722) 123-456', '40')).toBe('+40722123456');
    expect(cleanNumber('0040722123456', '40')).toBe('+40722123456');
    expect(cleanNumber('0151 2345678', '49')).toBe('+491512345678');
    expect(cleanNumber('722123456', '40')).toBe('');
    expect(cleanNumber('+40 72', '40')).toBe('');
    expect(cleanNumber('call me', '40')).toBe('');
    expect(callingCode('ro')).toBe('40');
    expect(callingCode('DE')).toBe('49');
    expect(callingCode(undefined)).toBe('40');
  });

  test('the box is never needed nor ticked by default; it goes with a phone field, in an extension that declares "sms"', () => {
    const parsed = parseExtension(JSON.parse(ASKER));
    expect(parsed.problems).toEqual([]);
    const block = parsed.pkg!.manifest.blocks[0]!;
    expect(block.fields.find((f) => f.kind === 'texts')).toMatchObject({ required: false });
    expect(cleanBlockPost(block, new URLSearchParams({ name: 'Ana', phone: '0722 123 456' }))).toEqual({ fields: { name: 'Ana', phone: '0722 123 456', texts: false }, problems: [] });
    expect(cleanBlockPost(block, new URLSearchParams({ name: 'Ana', phone: '0722 123 456', texts: 'yes' })).fields.texts).toBe(true);

    const problems = (manifest: unknown) => parseExtension({ format: EXTENSION_FORMAT, manifest, code: 'export const actions = {};' }).problems;
    const withBlock = (fields: unknown[], uses = ['sms']) => ({ ...ASKER_MANIFEST, uses, actions: ASKER_MANIFEST.actions.map((a) => ({ ...a, uses })), blocks: [{ ...ASKER_MANIFEST.blocks[0], fields }] });
    expect(problems(withBlock([{ key: 'texts', label: 'Text me', kind: 'texts' }]))).toContain('book: a box for text messages goes with a phone field in the same block');
    expect(problems(withBlock([{ key: 'phone', label: 'Phone', kind: 'phone' }, { key: 'a', label: 'A', kind: 'texts' }, { key: 'b', label: 'B', kind: 'texts' }]))).toContain('book: a block has one box for text messages');
    expect(problems(withBlock([{ key: 'phone', label: 'Phone', kind: 'phone' }, { key: 'a', label: 'A', kind: 'texts' }], []))).toContain('book: a box for text messages is for an extension that declares "sms" in "uses"');

    // The extension that sends answers sms.send, and does not ask for texts itself.
    const texter = parseExtension(JSON.parse(TEXTER));
    expect(texter.problems).toEqual([]);
    expect(extensionAsks(texter.pkg!.manifest)).toMatchObject({ texts: true, answers: ['sms.send'] });
    const both = JSON.parse(TEXTER);
    both.manifest.uses = ['sms'];
    expect(parseExtension(both).problems).toContain('answering sms.send, it sends text messages itself: it does not declare "sms" in "uses"');
  });

  test('the shop’s texts are off until the owner turns each on', () => {
    expect(normalizeShopSettings({}).texts).toEqual({ paid: false, sent: false, ready: false, owner: false });
    expect(normalizeShopSettings({ texts: { paid: true, sent: 'yes', owner: true } }).texts).toEqual({ paid: true, sent: false, ready: false, owner: true });
  });
});

describe('an extension that texts a visitor', () => {
  test('only a number typed with the box ticked, or the owner; through the extension that sends; a failure is in the log', async () => {
    const { store, send, sent, logged, stop } = await site('asker', [TEXTER, ASKER]);
    try {
      // The box is drawn while an extension that sends is on.
      expect(Object.values(await store.extensionBlocks()).find((d) => d.extension === 'asker')?.block.fields.map((f) => f.kind)).toEqual(['text', 'phone', 'texts']);

      // Without the box ticked, the number is not kept: nothing reaches it.
      let answer = await send('POST', '/_/x/asker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana', phone: '0722 123 456' });
      let said = JSON.parse(await answer.text()) as string[];
      expect(said[0]).toBe('a number is texted only when a visitor gave it in one of its blocks, with the box for text messages ticked');
      expect(said[1]).toBe('sent');

      // With the box: to that number, in international form, on one line; to no other.
      answer = await send('POST', '/_/x/asker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana', phone: '0722 123 456', texts: 'yes' });
      said = JSON.parse(await answer.text()) as string[];
      expect(said[0]).toBe('sent');
      expect(said[1]).toBe('sent');
      expect(said[2]).toBe('a number is texted only when a visitor gave it in one of its blocks, with the box for text messages ticked');
      expect(said[3]).toBe('Texter: the provider said no');
      expect(logged.some((l) => l === 'Texter did not send a text message (booking.made, from asker): the provider said no')).toBe(true);
      expect(await sent()).toEqual([
        { to: '+40722123456', text: 'Booked, Ana. See you.', what: 'booking.made', from: 'asker' },
        { to: 'owner', text: 'A new booking', what: 'booking.made', from: 'asker' },
        { to: 'owner', text: 'A new booking', what: 'booking.made', from: 'asker' },
      ]);

      // At most five an hour to one number: the second visit counted two, the third two more, the fourth's second is the sixth.
      await send('POST', '/_/x/asker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana', phone: '0722123456', texts: 'yes' });
      answer = await send('POST', '/_/x/asker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana', phone: '0722123456', texts: 'yes' });
      said = JSON.parse(await answer.text()) as string[];
      expect(said[0]).toBe('sent');
      expect(said[3]).toBe('a number is sent at most 5 text messages an hour by an extension');

      // Forgotten, it is not texted again.
      await send('POST', '/_/x/asker/forget?number=%2B40722123456', {});
      expect(await store.extensionRows('asker', '~numbers')).toEqual([]);
    } finally {
      stop();
    }
  });

  test('with no extension that sends, the box is not drawn and a text says why', async () => {
    const { store, send, stop } = await site('alone', [ASKER]);
    try {
      expect(Object.values(await store.extensionBlocks()).find((d) => d.extension === 'asker')?.block.fields.map((f) => f.kind)).toEqual(['text', 'phone']);
      const answer = await send('POST', '/_/x/asker/book', { block: 'book', back: '/', form: 'f1', name: 'Ana', phone: '0722 123 456', texts: 'yes' });
      const said = JSON.parse(await answer.text()) as string[];
      expect(said[1]).toBe('no extension that is on sends text messages');
    } finally {
      stop();
    }
  });
});

function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`https://example.com${path}`, { method, headers: { ...(method === 'GET' ? {} : { origin: 'https://example.com' }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined, redirect: 'manual' }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [name, ...value] = (pair as string).split('=');
      if (/Max-Age=0/.test(set)) jar.delete(name as string);
      else jar.set(name as string, value.join('='));
    }
    return response;
  };
  return { go, read: async (method: string, path: string, fields?: Record<string, string>) => (await (await go(method, path, fields)).text()).replace(/ /g, ' ') };
}

describe('the shop’s text messages', () => {
  test('a box at checkout while one is on; to the buyer who ticked it when paid and sent, to the owner when it comes', async () => {
    const { store, call, runtime, sent, stop } = await site('shop', [TEXTER]);
    try {
      await call('PUT', '/api/shop', { on: true, terms: '/terms/', transfer: { on: true, holder: 'Salon SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' }, shipping: [{ id: 'm1', name: 'Courier', price: '0' }] });
      await store.saveEntry('products', { title: 'Mug', product: { price: '50', vat: 21 } });
      await store.publishEntry('products', 'mug');
      const buy = async (texts: boolean): Promise<string> => {
        const tab = browser((r) => runtime.fetch(r));
        await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
        const page = await tab.read('GET', '/_/checkout');
        const total = /name="total" value="(\d+)"/.exec(page)?.[1] as string;
        const answer = await tab.go('POST', '/_/checkout', { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 123 456', street: 'Str. Mare 2', town: 'Cluj-Napoca', county: 'Cluj', postcode: '400000', terms: 'yes', shipping: 'm1', payment: 'transfer', total, ...(texts ? { texts: 'yes' } : {}) });
        expect(answer.status).toBe(303);
        return page;
      };

      // Every text off: no box, nothing sent.
      expect(await buy(false)).not.toContain('data-checkout-texts');
      await call('PUT', '/api/shop', { texts: { paid: true, sent: true, ready: true, owner: true } });
      const page = await buy(true);
      expect(page).toContain('data-checkout-texts');
      expect(page).toContain('Send me a text message about my order');
      expect(page).not.toMatch(/name="texts" value="yes" checked/);
      await buy(false);

      const orders = (await call('GET', '/api/shop/orders')).body.orders as { id: string; number: number }[];
      const asked = orders.find((o) => o.number === 2)!;
      const not = orders.find((o) => o.number === 3)!;
      for (const o of [asked, not]) {
        expect((await call('PUT', '/api/shop/orders', { id: o.id, state: 'paid' })).status).toBe(200);
        expect((await call('PUT', '/api/shop/orders', { id: o.id, state: 'sent', tracking: 'AWB77' })).status).toBe(200);
      }
      const all = await sent();
      expect(all.filter((m) => m.to === 'owner').map((m) => m.what)).toEqual(['order.new', 'order.new']);
      const buyer = all.filter((m) => m.to !== 'owner').sort((a, b) => String(a.what).localeCompare(String(b.what)));
      expect(buyer.map((m) => [m.to, m.what, m.from])).toEqual([
        ['+40722123456', 'order.paid', 'shop'],
        ['+40722123456', 'order.sent', 'shop'],
      ]);
      expect(buyer.find((m) => m.what === 'order.sent')?.text).toMatch(/^Salon: order 2 is on its way\. Tracking: AWB77\. https:\/\/example\.com\/_\/order\//);
    } finally {
      stop();
    }
  });
});
