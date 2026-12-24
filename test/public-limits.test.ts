/** Asks of the shop and the search from one place are limited, as the forms are (ADR 0022): far above what a person does. */
import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-limits-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

test('orders and the e-mails a visitor asks for, a cart\'s changes and searches: each limited per place', async () => {
  const store = await Store.open(join(dir, 'site.db'));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com' });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  const runtime = startRuntime(store, { listen: false, log: () => {} });
  try {
    const post = (path: string, ip: string) =>
      runtime.fetch(new Request(`https://example.com${path}`, { method: 'POST', headers: { origin: 'https://example.com', 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=x' }), ip);
    const statuses = async (path: string, ip: string, times: number) => {
      const out: number[] = [];
      for (let i = 0; i < times; i++) out.push((await post(path, ip)).status);
      return out;
    };
    // Ten orders from one place in ten minutes; the eleventh waits. Another place, and another network, are not held.
    expect((await statuses('/_/checkout', '203.0.113.7', 10)).includes(429)).toBe(false);
    expect((await post('/_/checkout', '203.0.113.7')).status).toBe(429);
    expect((await post('/_/stock', '203.0.113.7')).status).toBe(429);
    expect((await post('/_/checkout', '198.51.100.9')).status).not.toBe(429);
    // This computer itself is not counted: a proxy here that does not say who it forwards is every visitor.
    expect((await statuses('/_/checkout', '127.0.0.1', 12)).includes(429)).toBe(false);
    // An IPv6 network counts as one place.
    await statuses('/_/checkout/remind', '2001:db8:1:2::1', 10);
    expect((await post('/_/checkout', '2001:db8:1:2::99')).status).toBe(429);
    // A cart changes far more often before it is held.
    expect((await statuses('/_/cart', '192.0.2.4', 200)).includes(429)).toBe(false);
    expect((await post('/_/cart', '192.0.2.4')).status).toBe(429);
    const searched: number[] = [];
    for (let i = 0; i < 121; i++) searched.push((await runtime.fetch(new Request('https://example.com/_/search?q=a'), '192.0.2.5')).status);
    expect(searched.slice(0, 120).includes(429)).toBe(false);
    expect(searched.at(-1)).toBe(429);
  } finally {
    runtime.stop();
    await store.close();
  }
});
