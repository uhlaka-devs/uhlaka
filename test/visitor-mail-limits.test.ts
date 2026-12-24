/** The e-mails a visitor may ask for an address: counted per place, so a stranger elsewhere does not use up the owner's (audit of 2026-12-24). */
import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-visitor-mails-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const SITE = 'https://example.com';

test('three a place an hour for one address, ten from everywhere', async () => {
  const store = await Store.open(join(dir, 'site.db'));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: SITE });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  await store.setVisitorSettings({ on: true, signup: 'open' });
  const sent: Mail[] = [];
  const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
  try {
    let cookie = '';
    const go = async (path: string, fields: Record<string, string>, ip: string): Promise<Response> => {
      const response = await runtime.fetch(new Request(`${SITE}${path}`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(fields).toString() }), ip);
      const set = response.headers.get('set-cookie');
      if (set?.startsWith('uhlaka_visitor')) cookie = set.split(';')[0] as string;
      return response;
    };
    await go('/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' }, '192.0.2.1');
    await runtime.chores(new Date());
    const k = /\/_\/account\/link\?k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
    await go('/_/account/link', { k }, '192.0.2.1');
    cookie = '';
    const resets = async () => {
      await runtime.chores(new Date());
      return sent.filter((m) => m.to === 'ana@example.com' && /\/_\/account\/(link|reset)\?k=/.test(m.text) && m !== sent[0]).length;
    };
    // A stranger asks five times from one place: three are sent.
    for (let i = 0; i < 5; i++) await go('/_/account/forgot', { email: 'ana@example.com' }, '203.0.113.7');
    expect(await resets()).toBe(3);
    // Ana, elsewhere, still gets hers.
    await go('/_/account/forgot', { email: 'ana@example.com' }, '198.51.100.9');
    expect(await resets()).toBe(4);
    // From many places, the address gets ten an hour at most: the confirmation at sign-up was the first.
    for (let i = 10; i < 30; i++) await go('/_/account/forgot', { email: 'ana@example.com' }, `198.18.0.${i}`);
    expect(await resets()).toBe(9);
  } finally {
    await runtime.stop?.();
    await store.close();
  }
});
