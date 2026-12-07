/**
 * Products that renew (ADR 0112): a trait marks a number field as the months
 * after which an entry, sold, is bought again; the shop sells it one at a
 * time and tells the payment extension so; an extension that uses the
 * orders makes the renewal, taken by itself by the way that paid the earlier
 * order (`checkout.again`), or sent to the buyer to pay.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT, MAX_RENEW_MONTHS, normalizeSite, parseExtension, renewsOf, typesToMake, withTraits } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import type { Mail } from '../src/site/mail.ts';
import { openMailQueue } from '../src/site/mail-queue.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-renewals-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `export const actions = {
  pay: async (input, host) => {
    await host.collections.insert('asked', { order: input.order.id, renews: JSON.stringify(input.order.lines.map((l) => l.renews ?? 0)) });
    return { redirect: 'https://pay.example/c/' + input.order.number };
  },
  again: async (input) => ({ paid: input.order.buyer.name === 'Card Kept' && typeof input.earlier === 'string' && input.method === 'card' }),
  hook: async (input, host) => (await host.orders.paid(JSON.parse(input.body).order), 'ok'),
  renew: async (input, host) => {
    const asked = JSON.parse(input.body);
    try {
      return JSON.stringify(await host.orders.again(asked.order, asked.product));
    } catch (error) {
      return { status: 409, body: error.message };
    }
  },
};`;

const manifest = {
  name: 'payer',
  displayName: 'Payer',
  version: '1.0.0',
  egress: ['pay.example'],
  uses: ['orders'],
  collections: [{ name: 'asked', label: 'Asked', fields: [{ key: 'order', label: 'Order', kind: 'text' }, { key: 'renews', label: 'Renews', kind: 'text' }] }],
  actions: [
    { name: 'pay', label: 'Pay', writes: ['asked'] },
    { name: 'again', label: 'Again' },
    { name: 'hook', label: 'Hook', uses: ['orders'] },
    { name: 'renew', label: 'Renew', uses: ['orders'] },
  ],
  routes: [
    { path: 'hook', action: 'hook', methods: ['POST'] },
    { path: 'renew', action: 'renew', methods: ['POST'] },
  ],
  answers: [
    { question: 'checkout.payment', action: 'pay', methods: [{ id: 'card', label: 'Card' }] },
    { question: 'checkout.again', action: 'again' },
  ],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const buyer = { email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj-Napoca', county: 'Cluj', postcode: '400000', terms: 'yes', shipping: 'm1', payment: 'payer:card' };

async function shop(name: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Club', url: 'https://example.com', language: 'en', languages: [] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  const sent: Mail[] = [];
  const mailer = async (mail: Mail) => void sent.push({ ...mail, subject: mail.subject.replace(/ /g, ' '), text: mail.text.replace(/ /g, ' ') });
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer, from: 'site@example.com' });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };
  await call('PUT', '/api/shop', { on: true, terms: '/terms/', shipping: [{ id: 'm1', name: 'By e-mail', price: '0' }] });
  // A trait marks "Months" as when an entry renews, as a subscriptions extension would.
  const site = await store.site();
  await store.setSite({ ...site, types: site.types.map((t) => (t.id === 'products' ? { ...t, fields: [...t.fields, { key: 'months', label: 'Months', kind: 'number', trait: 'plans/plan', renews: true }] } : t)) });
  await store.saveEntry('products', { title: 'Monthly', product: { price: '30', vat: 21 }, fields: { months: 1 } });
  await store.publishEntry('products', 'monthly');
  await store.saveEntry('products', { title: 'Mug', product: { price: '50', vat: 21 } });
  await store.publishEntry('products', 'mug');
  const host = extensionHost(store);
  await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
  host.close();
  const runtime = startRuntime(store, { listen: false, log: () => {}, mailer, from: 'site@example.com' });
  const tab = (() => {
    let cart = '';
    return async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
      const response = await runtime.fetch(new Request(`https://example.com${path}`, { method, headers: { ...(cart ? { cookie: cart } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }));
      // The cart's own cookie; the count beside it (ADR 0117 d4) is the browser's.
      const set = response.headers.getSetCookie().find((one) => one.startsWith('uhlaka_cart='));
      if (set) cart = set.split(';')[0] as string;
      return response;
    };
  })();
  const post = (path: string, body: unknown) => runtime.fetch(new Request(`https://example.com${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  /** Buys a cart as `name`, paid at the provider: the order's id. */
  const buy = async (name: string, lines: Record<string, string>[]): Promise<string> => {
    for (const line of lines) await tab('POST', '/_/cart', line);
    const page = await (await tab('GET', '/_/checkout')).text();
    const total = /name="total" value="(\d+)"/.exec(page)?.[1] as string;
    expect((await tab('POST', '/_/checkout', { ...buyer, name, total })).status).toBe(303);
    const orders = (await call('GET', '/api/shop/orders')).body.orders as { id: string; number: number }[];
    const id = (orders.find((o) => o.number === Math.max(...orders.map((x) => x.number))) as { id: string }).id;
    expect(await (await post('/_/x/payer/hook', { order: id })).text()).toBe('ok');
    return id;
  };
  const order = async (id: string) => (await call('GET', `/api/shop/orders?id=${id}`)).body.order as { number: number; state: string; total: number; data: { renews?: string; payment: string; lines: { product: string; quantity: number; renews?: number; price: number }[] } };
  return { store, call, sent, tab, post, buy, order, stop: () => (runtime.stop(), editor.stop()) };
}

/** What the site's queue holds, as its clock would send it. */
async function told(store: Store, sent: Mail[]): Promise<void> {
  const mailer = async (mail: Mail) => void sent.push({ ...mail, subject: mail.subject.replace(/\u00a0/g, ' '), text: mail.text.replace(/\u00a0/g, ' ') });
  await (await openMailQueue(store, { mailer, from: 'site@example.com' }, () => {})).send(new Date(Date.now() + 1000));
}

describe('products that renew', () => {
  test('a trait marks one number field as when its entries renew; a payment extension may answer checkout.again', () => {
    const plan = (fields: unknown[]) => parseExtension({ format: EXTENSION_FORMAT, manifest: { name: 'plans', displayName: 'Plans', version: '1.0.0', types: [{ trait: 'plan', name: 'Plans', fields }] }, code: 'export const actions = {};' });
    const good = plan([{ key: 'months', label: 'Renews every … months', kind: 'number', renews: true }]);
    expect(good.problems).toEqual([]);
    expect(good.pkg!.manifest.types[0]!.fields[0]).toEqual({ key: 'months', label: 'Renews every … months', kind: 'number', renews: true });
    expect(plan([{ key: 'every', label: 'Every', kind: 'text', renews: true }]).problems).toEqual(['types.plan.fields.every: the months after which an entry renews are a number']);
    expect(plan([{ key: 'a', label: 'A', kind: 'number', renews: true }, { key: 'b', label: 'B', kind: 'number', renews: true }]).problems).toEqual(['types.plan.fields.b: one field of a type says when its entries renew']);
    // The trait's mark carries over to the site's type, and is kept there.
    const site = normalizeSite({ name: 'S', types: [{ id: 'plans', name: 'Plans', singular: 'Plan', path: 'plans', trait: 'plans/plan', fields: [] }] });
    const [type] = withTraits(good.pkg!.manifest, site.types);
    expect(type!.fields).toEqual([{ key: 'months', label: 'Renews every … months', kind: 'number', trait: 'plans/plan', renews: true }]);
    expect(normalizeSite({ ...site, types: [type] }).types[0]!.fields[0]!.renews).toBe(true);
    // A type that sells is made selling, said to search engines as products.
    const sold = parseExtension({ format: EXTENSION_FORMAT, manifest: { name: 'plans', displayName: 'Plans', version: '1.0.0', types: [{ trait: 'plan', name: 'Plans', sells: true, fields: [] }] }, code: 'export const actions = {};' }).pkg!.manifest;
    expect(typesToMake(sold, [], {}, (w) => w, () => false)).toMatchObject([{ id: 'plans', trait: 'plans/plan', sells: true, schema: 'product' }]);
    expect(typesToMake(good.pkg!.manifest, [], {}, (w) => w, () => false)[0]!.sells).toBeUndefined();
    // The owner's own field cannot be marked so.
    expect(normalizeSite({ name: 'S', types: [{ id: 'x', name: 'X', path: 'x', fields: [{ key: 'm', label: 'M', kind: 'number', renews: true }] }] }).types[0]!.fields[0]!.renews).toBeUndefined();
    const again = parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest, answers: [{ question: 'checkout.again', action: 'again' }] }, code: CODE }).problems;
    expect(again).toContain('answering checkout.again, it takes a payment again the way it took the first: it answers checkout.payment too');
  });

  test('every how many months: a whole number from 1 to 36, else bought once', () => {
    const type = { fields: [{ key: 'months', label: 'M', kind: 'number' as const, renews: true as const }] };
    expect(renewsOf(type, { months: 1 })).toBe(1);
    expect(renewsOf(type, { months: '12' })).toBe(12);
    expect(renewsOf(type, { months: MAX_RENEW_MONTHS + 1 })).toBeNull();
    expect(renewsOf(type, { months: 1.5 })).toBeNull();
    expect(renewsOf(type, { months: 0 })).toBeNull();
    expect(renewsOf(type, {})).toBeNull();
    expect(renewsOf({ fields: [{ key: 'months', label: 'M', kind: 'number' }] }, { months: 1 })).toBeNull();
  });

  test('bought one at a time, the payment extension told; renewed by the card kept, or sent to the buyer to pay', async () => {
    const { store, sent, tab, buy, order, post, stop } = await shop('renew');
    try {
      await tab('POST', '/_/cart', { product: 'products/monthly', quantity: '2' });
      expect(await (await tab('GET', '/_/cart')).text()).toContain('<small data-renews="1">Renews every month</small>');
      const first = await buy('Card Kept', [
        { product: 'products/monthly', quantity: '3' },
        { product: 'products/mug', quantity: '2' },
      ]);
      let o = await order(first);
      expect(o.data.lines.map((l) => [l.product, l.quantity, l.renews])).toEqual([
        ['products/monthly', 1, 1],
        ['products/mug', 2, undefined],
      ]);
      expect(o.total).toBe(3000 + 2 * 5000);
      expect(o.state).toBe('paid');
      // The provider was told which line renews, and every how many months.
      expect((await store.extensionRows('payer', 'asked')).map((r) => r.renews)).toEqual(['[1,0]']);

      // Renewed: a new order for the plan alone, at its price now, taken by the card kept.
      await store.saveEntry('products', { title: 'Monthly', product: { price: '35', vat: 21 }, fields: { months: 1 } });
      await store.publishEntry('products', 'monthly');
      await told(store, sent);
      sent.length = 0;
      let answer = await post('/_/x/payer/renew', { order: first, product: 'products/monthly' });
      expect(answer.status).toBe(200);
      const renewal = JSON.parse(await answer.text()) as { id: string; state: string; number: number };
      expect(renewal).toMatchObject({ state: 'paid', renews: first });
      o = await order(renewal.id);
      expect(o.data.renews).toBe(first);
      expect(o.data.payment).toBe('payer:card');
      expect(o.data.lines).toMatchObject([{ product: 'products/monthly', quantity: 1, price: 3500, renews: 1 }]);
      expect(o.total).toBe(3500);
      await told(store, sent);
      expect(sent.map((m) => m.subject)).toEqual([`Order ${renewal.number} is paid`]);

      // A line that does not renew, an order not paid, an unknown one: refused.
      expect((await post('/_/x/payer/renew', { order: first, product: 'products/mug' })).status).toBe(409);
      expect(await (await post('/_/x/payer/renew', { order: 'nope', product: 'products/monthly' })).text()).toContain('there is no such order');

      // Another buyer, whose card the provider cannot take again: the order waits, and the buyer is sent it to pay.
      const other = await buy('Ion Pop', [{ product: 'products/monthly', quantity: '1' }]);
      await told(store, sent);
      sent.length = 0;
      answer = await post('/_/x/payer/renew', { order: other, product: 'products/monthly' });
      const waiting = JSON.parse(await answer.text()) as { id: string; state: string; number: number };
      expect(waiting.state).toBe('waiting');
      await told(store, sent);
      expect(sent.map((m) => m.subject)).toEqual([`Time to renew: order ${waiting.number} on Club`]);
      expect(sent[0]!.text).toContain('/_/order/');
      expect(sent[0]!.to).toBe('ana@example.com');
      // Said in the message and on the order's page: it renews, and has no delivery.
      expect(sent[0]!.text).toContain('1 × Monthly (renews every month): RON 35.00');
      expect(sent[0]!.text).not.toContain('Shipping');
      const page = await (await tab('GET', new URL(/https:\/\/\S+/.exec(sent[0]!.text)![0]).pathname)).text();
      expect(page).toContain('<small data-renews="1">Renews every month</small>');
      expect(page).not.toContain('Shipping');
      expect((await post('/_/x/payer/renew', { order: waiting.id, product: 'products/monthly' })).status).toBe(409);
    } finally {
      stop();
    }
  });
});
