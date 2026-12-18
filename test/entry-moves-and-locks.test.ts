/**
 * An entry at another address and behind a password (ADR 0147 d1, d2), as a
 * page has been since ADR 0036 and ADR 0043: what visitors knew leads to the
 * new address, and the runtime asks for the password the way it does for a
 * page.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishedSite } from '../src/site/export.ts';
import { publishedFor } from '../src/site/extensions.ts';
import { lockCookie } from '../src/site/locks.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { entryLockKey, Store } from '../src/site/store.ts';
import { exportContent } from '../src/site/transfer.ts';
import { contentPreview } from '../src/import/uhlaka.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-entry-moves-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({
    name: 'Atelier',
    url: 'https://example.com',
    language: 'en',
    languages: ['en', 'ro'],
    types: [
      { name: 'Posts', id: 'posts', dated: true, feed: true, categories: true },
      { name: 'Projects', id: 'projects', fields: [{ key: 'like', label: 'Like', kind: 'entries', to: 'projects' }] },
      { name: 'Products', id: 'products', sells: true },
    ],
  });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  await store.saveEntry('posts', { slug: 'hello', title: 'Hello', date: '2026-01-01', blocks: [text('The secret recipe is love.')], translations: { ro: { title: 'Salut', fields: {} } } });
  await store.publishEntry('posts', 'hello');
  await store.saveEntry('posts', { slug: 'other', title: 'Other', date: '2026-01-02', blocks: [text('Open to all.')] });
  await store.publishEntry('posts', 'other');
  return store;
}

describe('an entry at another address', () => {
  test('takes what it had with it, and leaves a redirect from each language', async () => {
    const store = await site('move');
    try {
      await store.addComment({ type: 'posts', entry: 'hello', name: 'Ana', email: 'ana@example.com', body: 'Lovely.', consent: 'yes' });
      await store.lockEntry('posts', 'hello', 'open sesame');
      await store.saveEntry('projects', { slug: 'a', title: 'A', blocks: [] });
      await store.saveEntry('projects', { slug: 'b', title: 'B', blocks: [], fields: { like: ['a'] } });
      await store.publishEntry('projects', 'b');

      await expect(store.moveEntry('posts', 'nowhere', 'x')).rejects.toThrow('no entry "nowhere"');
      await expect(store.moveEntry('posts', 'hello', 'hello')).rejects.toThrow('an entry moves to another address');
      await expect(store.moveEntry('posts', 'hello', 'Other')).rejects.toThrow('another entry of "Posts" is at "other"');
      await expect(store.moveEntry('posts', 'hello', '2026')).rejects.toThrow('only digits');
      await store.saveEntry('products', { slug: 'chair', title: 'Chair', blocks: [], product: { price: 100 } });
      await expect(store.moveEntry('products', 'chair', 'seat')).rejects.toThrow('a product keeps its address');

      const moved = await store.moveEntry('posts', 'hello', 'Hi There');
      expect(moved.slug).toBe('hi-there');
      expect(await store.entryDraft('posts', 'hello')).toBeNull();
      expect((await store.publishedEntry('posts', 'hi-there'))?.title).toBe('Hello');
      expect(await store.lockedEntries()).toEqual(['posts/hi-there']);
      expect((await store.comments()).map((c) => c.entry)).toEqual(['hi-there']);
      const redirects = await store.redirects();
      expect(redirects).toContainEqual({ from: '/posts/hello/', to: '/posts/hi-there/' });
      expect(redirects).toContainEqual({ from: '/ro/posts/hello/', to: '/ro/posts/hi-there/' });

      // An entry that links to another follows it.
      await store.moveEntry('projects', 'a', 'alpha');
      expect((await store.entryDraft('projects', 'b'))?.fields.like).toEqual(['alpha']);
      expect((await store.publishedEntry('projects', 'b'))?.fields.like).toEqual(['alpha']);
      // A draft never published leaves no redirect.
      expect((await store.redirects()).some((r) => r.from.includes('/projects/a/'))).toBe(false);

      // Moved again, the first address leads straight to the last one.
      await store.moveEntry('posts', 'hi-there', 'greeting');
      expect(await store.redirects()).toContainEqual({ from: '/posts/hello/', to: '/posts/greeting/' });
      await store.deleteEntry('posts', 'greeting');
      expect(await store.lockedEntries()).toEqual([]);
    } finally {
      await store.close();
    }
  });

  test('through the editor, only for the owner and the editors', async () => {
    const store = await site('move-editor');
    const editor = await startEditor(store, { listen: false });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      const { status, data } = await call('POST', '/api/move', { kind: 'posts', from: 'hello', to: 'welcome' });
      expect(status).toBe(200);
      expect(data.page.slug).toBe('welcome');
      expect(data.redirects).toContainEqual({ from: '/posts/hello/', to: '/posts/welcome/' });
      expect(data.posts.map((p: { slug: string }) => p.slug)).toContain('welcome');
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('an entry behind a password', () => {
  test('keeps only the hash, beside the pages\' own', async () => {
    const store = await site('lock');
    try {
      await expect(store.lockEntry('posts', 'nowhere', 'secret')).rejects.toThrow('no entry "nowhere"');
      await expect(store.lockEntry('posts', 'hello', 'abc')).rejects.toThrow('a password has 4 to 200 characters');
      await expect(store.lockEntry('recipes', 'hello', 'secret')).rejects.toThrow('this site has no content type "recipes"');
      expect(await store.lockEntry('posts', 'hello', 'open sesame')).toEqual(['posts/hello']);
      // Named by its address in another language, it is the same entry.
      expect(await store.lockEntry('posts', 'ro/hello', 'open sesame')).toEqual(['posts/hello']);
      expect(await store.lockedPages()).toEqual([]);
      const key = await store.unlockPage(entryLockKey('posts', 'hello'), 'open sesame');
      expect(key).toBe(await store.pageKey(entryLockKey('posts', 'hello')));
      expect(await store.lockEntry('posts', 'hello', null)).toEqual([]);
    } finally {
      await store.close();
    }
  });

  test('is marked for the runtime in each language, named in its list without its words, and in no feed, data, sitemap or public list', async () => {
    const store = await site('lock-export');
    try {
      await store.lockEntry('posts', 'hello', 'open sesame');
      const files = await publishedSite(store);
      for (const path of ['posts/hello/index.html', 'ro/posts/hello/index.html']) {
        const html = String(files.get(path));
        expect(html).toContain('<meta name="uhlaka-locked" content="entry:posts/hello">');
        expect(html).toContain('<meta name="robots" content="noindex">');
      }
      const list = String(files.get('posts/index.html'));
      expect(list).toContain('/posts/hello/');
      expect(list).not.toContain('secret recipe');
      expect(list).toContain('Open to all.');
      expect(String(files.get('sitemap.xml'))).not.toContain('/posts/hello/');
      expect(String(files.get('posts/feed.xml'))).not.toContain('/posts/hello/');
      expect(String(files.get('posts/index.json'))).not.toContain('/posts/hello/');
      expect(files.has('posts/hello/index.json')).toBe(false);
      expect((await publishedFor(store)).map((p) => p.address)).not.toContain('/posts/hello/');
    } finally {
      await store.close();
    }
  });

  test('on the runtime asks for its password, and opens with the key it gives', async () => {
    const store = await site('lock-runtime');
    await store.lockEntry('posts', 'hello', 'open sesame');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const call = (path: string, init: RequestInit = {}) => runtime.fetch(new Request(`https://site.local${path}`, init), '4.4.4.4');
    try {
      const asked = await call('/posts/hello/');
      expect(asked.status).toBe(403);
      expect(await asked.text()).not.toContain('secret recipe');
      const right = await call('/_/unlock', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ back: '/posts/hello/', password: 'open sesame' }).toString() });
      expect([right.status, right.headers.get('location')]).toEqual([303, '/posts/hello/']);
      const cookie = String(right.headers.get('set-cookie'));
      expect(cookie).toStartWith(`${lockCookie(entryLockKey('posts', 'hello'))}=`);
      const opened = await call('/posts/hello/', { headers: { cookie: cookie.split(';')[0] as string } });
      expect(opened.status).toBe(200);
      expect(await opened.text()).toContain('The secret recipe is love.');
      expect(await (await call('/_/search?q=recipe')).text()).toContain('Nothing on this site matches');
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('through the editor, and in a content file without its password', async () => {
    const store = await site('lock-editor');
    const editor = await startEditor(store, { listen: false });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      expect((await call('POST', '/api/locks', { type: 'posts', slug: 'hello', password: 'open sesame' })).data).toEqual({ locked: [], entries: ['posts/hello'] });
      expect((await call('GET', '/api/locks')).data.entries).toEqual(['posts/hello']);
      const file = await exportContent(store);
      const doc = file.types.find((t) => t.type.id === 'posts')?.entries.find((e) => e.slug === 'hello');
      expect(doc?.locked).toBe(true);
      expect(JSON.stringify(file)).not.toContain('open sesame');
      expect(contentPreview(file).notes.join(' ')).toContain('One entry was behind a password there.');
      expect((await call('DELETE', '/api/locks?type=posts&slug=hello')).data.entries).toEqual([]);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});
