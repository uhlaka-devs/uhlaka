/**
 * Where an extension sent an invoice the site made, and what came back (ADR
 * 0122 d5): an extension that hears `invoice.made` says it with
 * `host.invoices.sent`; the order shows it beside the invoice, the newest word
 * replacing the last, and the accountant's list carries it.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { inflateRawSync } from 'node:zlib';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-invoices-sent-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** One file of a ZIP, by its name: the local header, then its bytes, deflated or kept. */
function fromZip(zip: Uint8Array, name: string): string {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let at = 0; at + 30 < zip.length && view.getUint32(at, true) === 0x04034b50; ) {
    const method = view.getUint16(at + 8, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extra = view.getUint16(at + 28, true);
    const start = at + 30 + nameLength + extra;
    if (new TextDecoder().decode(zip.subarray(at + 30, at + 30 + nameLength)) === name) {
      const bytes = zip.subarray(start, start + size);
      return new TextDecoder().decode(method === 8 ? inflateRawSync(bytes) : bytes);
    }
    at = start + size;
  }
  return '';
}

const SELLER = { name: 'Atelier SRL', street: 'Str. Lungă 12', town: 'Brașov', postcode: '500000', country: 'RO', vatId: 'RO12345678', email: 'facturi@atelier.ro' };

const CODE = `export const actions = {
  send: async (input, host) => {
    await host.invoices.sent(input.id, { place: 'e-Factura (ANAF)', state: 'sent', reference: '5012345678' });
    await host.collections.insert('sent', { invoice: input.id, number: input.number });
  },
  answer: async (input, host) => host.invoices.sent(input.invoice, input.said),
  blind: async (input, host) => host.invoices.sent(input.invoice, { place: 'x', state: 'sent' }),
};`;

const manifest = {
  name: 'efactura-test',
  displayName: 'e-Factura test',
  version: '1.0.0',
  uses: ['orders'],
  collections: [{ name: 'sent', label: 'Sent', fields: [{ key: 'invoice', label: 'Invoice', kind: 'text' }, { key: 'number', label: 'Number', kind: 'text' }] }],
  actions: [
    { name: 'send', label: 'Send', uses: ['orders'], writes: ['sent'] },
    { name: 'answer', label: 'Answer', uses: ['orders'] },
    { name: 'blind', label: 'Blind' },
  ],
  events: [{ on: 'invoice.made', action: 'send' }],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

describe('an invoice sent on by an extension', () => {
  test('said by the extension, shown on the order, replaced by its newer word, and in the accountant’s list', async () => {
    const store = await Store.open(join(dir, 'sent.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      return response;
    };
    const host = extensionHost(store);
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    host.close();
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      expect((await call('PUT', '/api/shop', { on: true, transfer: { on: true, holder: 'A', iban: 'RO49AAAA1B31007593840000', bank: 'B' }, shipping: [{ name: 'Courier', price: '20' }] })).status).toBe(200);
      expect((await call('PUT', '/api/shop', { seller: SELLER })).status).toBe(200);
      expect((await call('PUT', '/api/shop', { invoices: 'auto', maker: 'uhlaka' })).status).toBe(200);
      await store.saveEntry('products', { title: 'Mug', product: { price: '50', vat: 21 } });
      await store.publishEntry('products', 'mug');
      const go = (method: string, path: string, fields?: Record<string, string>, cookie = '') =>
        runtime.fetch(new Request(`https://example.com${path}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }));
      const added = await go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      const cookie = (added.headers.getSetCookie()[0] as string).split(';')[0] as string;
      const page = await (await go('GET', '/_/checkout', undefined, cookie)).text();
      const total = /name="total" value="(\d+)"/.exec(page)?.[1] as string;
      const buyer = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj-Napoca', county: 'Cluj', postcode: '400000', country: 'RO', shipping: 'm1', payment: 'transfer', terms: 'yes', total };
      expect((await go('POST', '/_/checkout', buyer, cookie)).status).toBe(303);
      const orders = (await (await call('GET', '/api/shop/orders')).json()) as { orders: { id: string }[] };
      const id = orders.orders[0]?.id as string;
      expect((await call('PUT', '/api/shop/orders', { id, state: 'paid' })).status).toBe(200);

      // The invoice is made, told, and the extension says where it sent it.
      let shown: { invoices: { list: { id: string; kind: string; state: string; sent: Record<string, unknown>[] }[] } } = { invoices: { list: [] } };
      for (let i = 0; i < 300 && !shown.invoices.list[0]?.sent.length; i++) {
        await Bun.sleep(20);
        shown = (await (await call('GET', `/api/shop/orders?id=${id}`)).json()) as typeof shown;
      }
      const invoice = shown.invoices.list[0];
      expect(invoice).toMatchObject({ kind: 'invoice', state: 'made' });
      expect(invoice?.sent).toEqual([{ extension: 'efactura-test', place: 'e-Factura (ANAF)', state: 'sent', reference: '5012345678', said: '', link: '', updatedAt: expect.any(String) }]);

      // Said again: replaced, not added; words on one line, a link only https.
      const ran = (action: string, input: unknown) => extensionHost(store).run('efactura-test', action, input);
      await ran('answer', { invoice: invoice?.id, said: { place: 'e-Factura (ANAF)', state: 'accepted', reference: '5012345678', said: 'ok\nsigned', link: 'https://efactura.example/5012345678' } });
      shown = (await (await call('GET', `/api/shop/orders?id=${id}`)).json()) as typeof shown;
      expect(shown.invoices.list[0]?.sent).toEqual([expect.objectContaining({ state: 'accepted', said: 'ok signed', link: 'https://efactura.example/5012345678' })]);

      await expect(ran('answer', { invoice: invoice?.id, said: { place: 'x', state: 'lost' } })).rejects.toThrow('an invoice sent on is sending, sent, accepted, refused, failed');
      await expect(ran('answer', { invoice: invoice?.id, said: { place: '', state: 'sent' } })).rejects.toThrow('say where the invoice was sent');
      await expect(ran('answer', { invoice: invoice?.id, said: { place: 'x', state: 'sent', link: 'javascript:alert(1)' } })).rejects.toThrow('a link is an https:// address');
      await expect(ran('answer', { invoice: 'nothing:invoice', said: { place: 'x', state: 'sent' } })).rejects.toThrow('there is no such invoice made by the site');
      // An action that did not declare the orders is refused.
      await expect(ran('blind', { invoice: invoice?.id })).rejects.toThrow('did not declare that it uses "orders"');

      // The accountant's list says where each went.
      const zip = await call('GET', '/api/shop/invoices.zip');
      const csv = fromZip(new Uint8Array(await zip.arrayBuffer()), 'invoices.csv');
      expect(csv.split('\r\n')[0]).toEndWith(',sent to');
      expect(csv).toContain('e-Factura (ANAF): accepted 5012345678');
    } finally {
      await runtime.stop?.();
      editor.stop?.();
    }
  });
});
