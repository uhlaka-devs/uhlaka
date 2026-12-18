/**
 * A visitor's picture (ADR 0130): given in My account with a plain form, cut
 * square and kept small beside the account, never in the library; drawn
 * beside their name where they write and on their profile, with their
 * initial under it; taken away by them or by the owner; in their data, in a
 * backup, and gone with the account.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initialOf, pictureHref } from '../src/core/index.ts';
import { NO_PICTURE } from '../src/site/conversations.ts';
import type { Mail } from '../src/site/mail.ts';
import { PROFILE_SIDE, pictureSize, profilePicture } from '../src/site/media-files.ts';
import { MIGRATIONS } from '../src/site/migrations.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { publicId, Store } from '../src/site/store.ts';
import { BACKED_UP_VISITOR_TABLES, visitorSchema } from '../src/parts/visitors/schema.ts';
import { solidPng } from './fixtures/pictures.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-picture-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const SITE = 'https://example.com';

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: SITE, forms: '', types: [{ id: 'posts', name: 'Posts', singular: 'Post', path: 'blog', dated: true, comments: true, commentsBy: 'signed' }] });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  return store;
}

/** A browser of one visitor: it keeps its cookie, and follows nothing by itself. */
function browser(fetch: (request: Request) => Promise<Response>) {
  let cookie = '';
  const go = async (method: string, path: string, body?: Record<string, string> | FormData, headers: Record<string, string> = {}): Promise<Response> => {
    const form = body instanceof FormData;
    const response = await fetch(
      new Request(`${SITE}${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL(SITE).origin }), ...(cookie ? { cookie } : {}), ...(body && !form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
        body: body === undefined ? undefined : form ? body : new URLSearchParams(body).toString(),
      }),
    );
    const set = response.headers.get('set-cookie');
    if (set?.startsWith('uhlaka_visitor=')) cookie = /Max-Age=0/.test(set) ? '' : (set.split(';')[0] as string);
    return response;
  };
  return { go };
}

/** A visitor who signed up and confirmed their address, signed in in the browser returned. */
async function signedIn(runtime: ReturnType<typeof startRuntime>, sent: Mail[], name: string, email: string) {
  const tab = browser((r) => runtime.fetch(r));
  await tab.go('POST', '/_/account/signup', { name, email, password: 'long enough pass', consent: 'yes' });
  await runtime.chores(new Date());
  const link = /https:\/\/example\.com(\/_\/account\/link\?k=([A-Za-z0-9_-]+))/.exec(sent.findLast((m) => m.to === email)?.text ?? '');
  if (!link) throw new Error('no link');
  await tab.go('POST', '/_/account/link', { k: link[2] as string });
  return tab;
}

const withPicture = (bytes: Uint8Array, more: Record<string, string> = {}): FormData => {
  const form = new FormData();
  form.set('picture', new File([bytes as Uint8Array<ArrayBuffer>], 'me.png', { type: 'image/png' }));
  for (const [key, value] of Object.entries(more)) form.set(key, value);
  return form;
};

describe('the initial and the address', () => {
  test('the first letter of the name, a capital; a question mark for none', () => {
    expect(initialOf('ana')).toBe('A');
    expect(initialOf('  ștefan')).toBe('Ș');
    expect(initialOf('"Ion"')).toBe('I');
    expect(initialOf('')).toBe('?');
    expect(pictureHref('0123456789abcdef')).toBe('/_/people/0123456789abcdef/picture');
  });
});

describe('a picture made small', () => {
  test('is a square WebP of the side kept, whatever came', async () => {
    const made = await profilePicture(solidPng(900, 400));
    expect(made).not.toBeNull();
    expect(String.fromCharCode(...(made as Uint8Array).slice(8, 12))).toBe('WEBP');
    expect(await pictureSize(made as Uint8Array)).toEqual({ width: PROFILE_SIDE, height: PROFILE_SIDE });
  });

  test('what is not a picture is refused', async () => {
    expect(await profilePicture(new TextEncoder().encode('%PDF-1.4 not a picture'))).toBeNull();
    expect(await profilePicture(new Uint8Array())).toBeNull();
  });

  test('its table is made where the accounts were ever on, and backed up', async () => {
    expect(BACKED_UP_VISITOR_TABLES).toContain('visitor_pictures');
    expect(visitorSchema('postgres').join('\n')).toContain('bytes BYTEA');
    expect(visitorSchema('mysql').join('\n')).toContain('bytes MEDIUMBLOB');
    const step = MIGRATIONS.find((m) => m.to === 15);
    expect(step?.what).toContain('ADR 0130');
  });
});

describe('a visitor gives a picture', () => {
  test('in My account; shown beside their name, on their profile; taken away by them or the owner; gone with the account', async () => {
    const store = await site('give');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open', privacy: '' });
    try {
      const tab = await signedIn(runtime, sent, 'ana', 'ana@example.com');
      const page = await (await tab.go('GET', '/_/account')).text();
      expect(page).toContain('data-account-picture');
      expect(page).toContain('enctype="multipart/form-data"');
      expect(page).toContain('<span class="profile-picture" aria-hidden="true">A</span>');
      expect(page).not.toContain('Remove the picture');
      expect((await tab.go('GET', '/_/account/picture')).status).toBe(404);

      // Not a picture: said, nothing kept.
      const refused = await tab.go('POST', '/_/account/picture', withPicture(new TextEncoder().encode('just words')));
      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain('That is not a picture this site can read');
      // A form of another site is refused.
      expect((await tab.go('POST', '/_/account/picture', withPicture(solidPng(300, 300)), { origin: 'https://evil.example' })).status).toBe(403);

      const saved = await tab.go('POST', '/_/account/picture', withPicture(solidPng(800, 600)));
      expect(saved.status).toBe(303);
      expect(saved.headers.get('location')).toBe('/_/account?said=picture');
      const after = await (await tab.go('GET', '/_/account?said=picture')).text();
      expect(after).toContain('Your picture is saved.');
      expect(after).toMatch(/<img class="profile-picture" src="\/_\/account\/picture\?v=[^"]+"/);
      expect(after).toContain('Remove the picture');
      const own = await tab.go('GET', '/_/account/picture');
      expect(own.headers.get('content-type')).toBe('image/webp');
      expect(own.headers.get('cache-control')).toContain('private');

      // What they wrote carries their picture; anyone may see it, by their profile's id.
      const visitor = (await store.database().rows<{ id: string }>('SELECT id FROM visitors'))[0]?.id as string;
      const profile = publicId(visitor);
      const shown = await runtime.fetch(new Request(`${SITE}${pictureHref(profile)}`));
      expect(shown.headers.get('content-type')).toBe('image/webp');
      expect(shown.headers.get('cache-control')).toBe('public, max-age=300');
      expect(await pictureSize(new Uint8Array(await shown.arrayBuffer()))).toEqual({ width: PROFILE_SIDE, height: PROFILE_SIDE });
      // An id nobody has, or someone without a picture: the empty picture, the same either way.
      const none = await runtime.fetch(new Request(`${SITE}/_/people/0123456789abcdef/picture`));
      expect(none.headers.get('content-type')).toBe('image/svg+xml');
      expect(await none.text()).toBe(NO_PICTURE);

      // Their data holds it.
      const data = (await (await tab.go('GET', '/_/account/data')).json()) as { picture?: string };
      expect(data.picture).toStartWith('data:image/webp;base64,');

      // A backup carries it.
      const rows: string[] = [];
      for await (const { table, row } of store.backupRows()) if (table === 'visitor_pictures') rows.push(String(row.visitor_id), String(row.bytes instanceof Uint8Array));
      expect(rows).toEqual([visitor, 'true']);

      // The owner sees it in People → Visitors and may take it away.
      const editor = await startEditor(store, { listen: false, log: () => {} });
      const call = async (method: string, path: string) => editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token } }));
      const listed = (await (await call('GET', '/api/visitors')).json()) as { visitors: { id: string; picture?: string }[] };
      expect(listed.visitors[0]?.picture).toBe(profile);
      const taken = (await (await call('DELETE', `/api/visitors/picture?id=${visitor}`)).json()) as { visitors: { picture?: string }[] };
      expect(taken.visitors[0]?.picture).toBeUndefined();
      expect((await runtime.fetch(new Request(`${SITE}${pictureHref(profile)}`))).headers.get('content-type')).toBe('image/svg+xml');

      // They give another, then take it away themselves.
      expect((await tab.go('POST', '/_/account/picture', withPicture(solidPng(200, 200)))).status).toBe(303);
      const removed = await tab.go('POST', '/_/account/picture', (() => {
        const form = new FormData();
        form.set('remove', 'yes');
        return form;
      })());
      expect(removed.headers.get('location')).toBe('/_/account?said=unpictured');
      expect(await store.visitorPicture(visitor)).toBeNull();

      // Given again, it goes with the account.
      await tab.go('POST', '/_/account/picture', withPicture(solidPng(200, 200)));
      expect(await store.visitorPicture(visitor)).not.toBeNull();
      await tab.go('POST', '/_/account/delete', { current: 'long enough pass' });
      expect(await store.visitorPicture(visitor)).toBeNull();
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('while visitor accounts are off, every picture is the empty one', async () => {
    const store = await site('off');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      const answer = await runtime.fetch(new Request(`${SITE}/_/people/0123456789abcdef/picture`));
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toBe('image/svg+xml');
      expect(await store.hasTable('visitor_pictures')).toBe(false);
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});
