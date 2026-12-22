/**
 * A code by e-mail (ADR 0138 d2, d3, d6): the owner offers it beside the
 * password or instead of it; a visitor signs in, or makes an account, with
 * eight digits or the link sent with them; wrong tries spend the code, and
 * nobody learns whether an address has an account.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-visitor-code-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com' });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

/** A browser of one visitor: it keeps its cookies by name, and follows nothing by itself. */
function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL('https://example.com').origin }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
        body: fields ? new URLSearchParams(fields).toString() : undefined,
      }),
    );
    const set = response.headers.get('set-cookie');
    if (set) {
      const [pair] = set.split(';');
      const [name, ...value] = (pair as string).split('=');
      if (/Max-Age=0/.test(set)) jar.delete(name as string);
      else jar.set(name as string, value.join('='));
    }
    return response;
  };
  return { go, cookie: () => jar.get('uhlaka_visitor') ?? '', jar };
}

const codeIn = (mail: Mail | undefined): string => {
  const found = /\n(\d{4}) (\d{4})\n/.exec(mail?.text ?? '');
  if (!found) throw new Error(`no code in ${mail?.text}`);
  return `${found[1]}${found[2]}`;
};
const linkIn = (mail: Mail | undefined): string => {
  const found = /https:\/\/example\.com(\/_\/account\/code\?k=[A-Za-z0-9_-]+)/.exec(mail?.text ?? '');
  if (!found) throw new Error(`no link in ${mail?.text}`);
  return found[1] as string;
};

describe('a code by e-mail', () => {
  test('the owner offers it only with a mail server, and one way always stays', async () => {
    const store = await site('admin');
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    try {
      expect((await call('PUT', '/api/visitors', { on: true, signup: 'invite' })).status).toBe(200);
      expect((await call('PUT', '/api/visitors', { ways: { code: true } })).status).toBe(409);
      // Both off: the password stays.
      const shown = (await (await call('PUT', '/api/visitors', { ways: { password: false } })).json()) as { settings: { ways: unknown } };
      expect(shown.settings.ways).toEqual({ password: true, code: false, passkey: false, google: false, apple: false, microsoft: false, facebook: false, openid: false });
      // Off, the code's pages are not there.
      const runtime = startRuntime(store, { listen: false, log: () => {} });
      expect((await runtime.fetch(new Request('https://example.com/_/account/code', { method: 'POST', headers: { origin: 'https://example.com' } }))).status).toBe(404);
      runtime.stop();
    } finally {
      editor.stop();
      await store.close();
    }
  });

  test('someone new makes an account with a code alone', async () => {
    const store = await site('new');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open', privacy: '/privacy/', ways: { password: false, code: true } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      const signIn = await (await tab.go('GET', '/_/account')).text();
      expect(signIn).toContain('action="/_/account/code"');
      expect(signIn).not.toContain('action="/_/account/signin"');
      expect(signIn).not.toContain('type="password"');
      expect(await (await tab.go('GET', '/_/account/signup')).text()).toContain('action="/_/account/code"');
      // Passwords are not offered: their forms lead back.
      expect((await tab.go('POST', '/_/account/signin', { email: 'a@example.com', current: 'x' })).status).toBe(303);

      const asked = await tab.go('POST', '/_/account/code', { email: 'Ana@Example.com' });
      expect(asked.status).toBe(200);
      const page = await asked.text();
      expect(page).toContain('data-account-code-sent');
      expect(page).toContain('autocomplete="one-time-code"');
      await runtime.chores(new Date());
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to).toBe('ana@example.com');
      const code = codeIn(sent.find((m) => m.subject.startsWith('Your code')));
      expect(sent[0]?.subject).toBe(`Your code for Atelier: ${code.slice(0, 4)} ${code.slice(4)}`);

      const wrong = code === '00000000' ? '11111111' : '00000000';
      expect((await tab.go('POST', '/_/account/code/check', { email: 'ana@example.com', code: wrong })).status).toBe(401);
      const right = await tab.go('POST', '/_/account/code/check', { email: 'ana@example.com', code });
      expect(right.status).toBe(200);
      const finish = await right.text();
      expect(finish).toContain('action="/_/account/code/finish"');
      const token = /name="t" value="([^"]+)"/.exec(finish)?.[1] as string;
      // Spent: the same code does not work twice.
      expect((await tab.go('POST', '/_/account/code/check', { email: 'ana@example.com', code })).status).toBe(401);

      expect((await tab.go('POST', '/_/account/code/finish', { t: token, name: 'Ana' })).status).toBe(400);
      const made = await tab.go('POST', '/_/account/code/finish', { t: token, name: 'Ana', consent: 'yes' });
      expect(made.status).toBe(303);
      expect(tab.cookie()).not.toBe('');
      expect((await tab.go('POST', '/_/account/code/finish', { t: token, name: 'Ana', consent: 'yes' })).status).toBe(410);

      const mine = await (await tab.go('GET', '/_/account')).text();
      expect(mine).toContain('Hello, Ana');
      // No password, and none offered: nothing to change; deleting asks for a ticked box.
      expect(mine).not.toContain('action="/_/account/password"');
      expect(mine).toContain('name="sure"');
      await runtime.chores(new Date());
      expect(sent.at(-1)?.subject).toBe('Welcome to Atelier');

      expect((await tab.go('POST', '/_/account/delete', {})).status).toBe(401);
      expect((await tab.go('POST', '/_/account/delete', { sure: 'yes' })).status).toBe(303);
      expect(tab.cookie()).toBe('');
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('an account signs in by the link, sets a password, and wrong tries spend a code', async () => {
    const store = await site('link');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'closed', ways: { password: true, code: true } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      const both = await (await tab.go('GET', '/_/account')).text();
      expect(both).toContain('action="/_/account/code"');
      expect(both).toContain('action="/_/account/signin"');

      // Nobody has this address and nobody new may sign up: the page is the same, and nothing is sent.
      expect((await tab.go('POST', '/_/account/code', { email: 'nobody@example.com' })).status).toBe(200);
      await runtime.chores(new Date());
      expect(sent).toHaveLength(0);

      // An account made by the owner's invitation, taken up by a code.
      const editor = await startEditor(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
      const invited = await editor.fetch(new Request('http://127.0.0.1:4321/api/visitors', { method: 'POST', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'bob@example.com', name: 'Bob' }) }));
      expect(invited.status).toBeLessThan(300);
      editor.stop();
      await runtime.chores(new Date());
      sent.length = 0;

      await tab.go('POST', '/_/account/code', { email: 'bob@example.com', back: '/shop/' });
      await runtime.chores(new Date());
      const link = linkIn(sent.find((m) => m.subject.startsWith('Your code')));
      // A mail program that opens the link signs nobody in.
      const look = await tab.go('GET', link);
      expect(look.status).toBe(200);
      expect(tab.cookie()).toBe('');
      const k = new URL(`https://example.com${link}`).searchParams.get('k') as string;
      const opened = await tab.go('POST', '/_/account/code/check', { k });
      expect(opened.status).toBe(303);
      expect(tab.cookie()).not.toBe('');
      expect((await tab.go('POST', '/_/account/code/check', { k })).status).toBe(410);
      // The code sent with the link is spent with it.
      expect((await tab.go('POST', '/_/account/code/check', { email: 'bob@example.com', code: codeIn(sent.find((m) => m.subject.startsWith('Your code'))) })).status).toBe(401);

      const mine = await (await tab.go('GET', '/_/account')).text();
      expect(mine).toContain('Set a password');
      expect((await tab.go('POST', '/_/account/password', { password: 'long enough pass' })).status).toBe(303);
      expect(await (await tab.go('GET', '/_/account')).text()).toContain('action="/_/account/delete"');
      await tab.go('POST', '/_/account/signout', {});
      expect((await tab.go('POST', '/_/account/signin', { email: 'bob@example.com', current: 'long enough pass' })).status).toBe(303);
      await tab.go('POST', '/_/account/signout', {});

      // Five wrong tries spend the code: the right one no longer works.
      sent.length = 0;
      await tab.go('POST', '/_/account/code', { email: 'bob@example.com' });
      await runtime.chores(new Date());
      const code = codeIn(sent.find((m) => m.subject.startsWith('Your code')));
      // Another browser cannot use it, and its wrong tries spend nothing of Bob's.
      const other = browser((r) => runtime.fetch(r));
      for (let i = 0; i < 6; i++) expect((await other.go('POST', '/_/account/code/check', { email: 'bob@example.com', code })).status).toBe(401);
      const own = await tab.go('POST', '/_/account/code/check', { email: 'bob@example.com', code });
      expect(own.status).toBe(303);
      await tab.go('POST', '/_/account/signout', {});
      sent.length = 0;
      await tab.go('POST', '/_/account/code', { email: 'bob@example.com' });
      await runtime.chores(new Date());
      const again = codeIn(sent.find((m) => m.subject.startsWith('Your code')));
      const miss = again === '00000000' ? '11111111' : '00000000';
      for (let i = 0; i < 5; i++) expect((await tab.go('POST', '/_/account/code/check', { email: 'bob@example.com', code: miss })).status).toBe(401);
      expect((await tab.go('POST', '/_/account/code/check', { email: 'bob@example.com', code: again })).status).toBe(401);
      expect(tab.cookie()).toBe('');
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});
