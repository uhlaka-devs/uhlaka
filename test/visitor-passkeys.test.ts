/**
 * Passkeys for visitors (ADR 0138 d4): added in My account, used alone to
 * sign in, each question used once; the pages carry the site's script only
 * while passkeys are offered, and the forms work by themselves otherwise.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';
import { Authenticator, PUBLIC } from './authenticator.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-visitor-passkeys-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: PUBLIC });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL(PUBLIC).origin }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
        body: fields ? new URLSearchParams(fields).toString() : undefined,
      }),
    );
    const set = response.headers.get('set-cookie');
    if (set) {
      const [name, ...value] = (set.split(';')[0] as string).split('=');
      if (/Max-Age=0/.test(set)) jar.delete(name as string);
      else jar.set(name as string, value.join('='));
    }
    return response;
  };
  return { go, signedIn: () => jar.has('uhlaka_visitor') };
}

/** The question in a passkey's form, as the page gives it to the site's script. */
const optionsIn = (page: string, kind: 'get' | 'make'): { challenge: string } => {
  const found = new RegExp(`data-passkey="${kind}" data-options="([^"]+)"`).exec(page);
  if (!found) throw new Error(`no ${kind} form`);
  return JSON.parse((found[1] as string).replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as { challenge: string };
};

describe('passkeys for visitors', () => {
  test('added in My account, then used alone to sign in; each question once', async () => {
    const store = await site('passkeys');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, passkey: true } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      await tab.go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      expect((await tab.go('POST', '/_/account/link', { k })).status).toBe(303);

      const mine = await (await tab.go('GET', '/_/account')).text();
      expect(mine).toContain('src="/assets/site.js"');
      expect(mine).toContain('You have no passkey yet.');
      const device = new Authenticator();
      const made = device.create(optionsIn(mine, 'make').challenge);
      // The question goes once: a second form must ask again.
      expect((await tab.go('POST', '/_/account/passkeys', { answer: JSON.stringify(made), name: 'My phone' })).status).toBe(303);
      expect((await tab.go('POST', '/_/account/passkeys', { answer: JSON.stringify(made), name: 'Again' })).status).toBe(400);
      const listed = await (await tab.go('GET', '/_/account?said=passkey')).text();
      expect(listed).toContain('My phone');
      expect(listed).toContain('Your passkey is added.');

      const data = (await (await tab.go('GET', '/_/account/data')).json()) as { passkeys?: { name: string }[] };
      expect(data.passkeys?.map((p) => p.name)).toEqual(['My phone']);
      expect(JSON.stringify(data)).not.toContain('publicKey');

      await tab.go('POST', '/_/account/signout', {});
      const signIn = await (await tab.go('GET', '/_/account')).text();
      expect(signIn).toContain('autocomplete="username webauthn"');
      const asked = optionsIn(signIn, 'get');
      // From another site, or without the person verified: refused.
      expect((await tab.go('POST', '/_/account/passkey', { answer: JSON.stringify(device.get(asked.challenge, { origin: 'https://evil.example' })) })).status).toBe(401);
      const again = optionsIn(await (await tab.go('GET', '/_/account')).text(), 'get');
      expect((await tab.go('POST', '/_/account/passkey', { answer: JSON.stringify(device.get(again.challenge, { flags: 0x01 })) })).status).toBe(401);
      expect(tab.signedIn()).toBe(false);

      const fresh = optionsIn(await (await tab.go('GET', '/_/account')).text(), 'get');
      const answer = JSON.stringify(device.get(fresh.challenge));
      const ok = await tab.go('POST', '/_/account/passkey', { answer, back: '/' });
      expect(ok.status).toBe(303);
      expect(ok.headers.get('location')).toBe('/');
      expect(tab.signedIn()).toBe(true);
      // The same answer twice: its question was spent.
      await tab.go('POST', '/_/account/signout', {});
      expect((await tab.go('POST', '/_/account/passkey', { answer })).status).toBe(401);

      // Removed from My account, it signs nobody in.
      const back = optionsIn(await (await tab.go('GET', '/_/account')).text(), 'get');
      expect((await tab.go('POST', '/_/account/passkey', { answer: JSON.stringify(device.get(back.challenge)) })).status).toBe(303);
      expect((await tab.go('POST', '/_/account/passkeys/remove', { id: made.id })).status).toBe(303);
      expect(await (await tab.go('GET', '/_/account')).text()).toContain('You have no passkey yet.');
      await tab.go('POST', '/_/account/signout', {});
      const last = optionsIn(await (await tab.go('GET', '/_/account')).text(), 'get');
      expect((await tab.go('POST', '/_/account/passkey', { answer: JSON.stringify(device.get(last.challenge)) })).status).toBe(401);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('not offered: no form, no script, and the address is not there', async () => {
    const store = await site('off');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await store.setVisitorSettings({ on: true, signup: 'invite' });
    try {
      const page = await (await runtime.fetch(new Request(`${PUBLIC}/_/account`))).text();
      expect(page).not.toContain('data-passkey');
      expect(page).not.toContain('src="/assets/site.js"');
      expect((await runtime.fetch(new Request(`${PUBLIC}/_/account/passkey`, { method: 'POST', headers: { origin: PUBLIC } }))).status).toBe(404);
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});
