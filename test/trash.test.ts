/**
 * The trash (ADR 0155): what is deleted from the admin is kept 30 days and
 * put back as it was, on every place the program names a page or an entry.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, trashKey } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-trash-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const comment = { type: 'posts', entry: 'hello', name: 'Ana', email: 'ana@example.com', body: 'Lovely.', consent: 'yes' };

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', types: [{ name: 'Posts', id: 'posts', dated: true }] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.savePage({ slug: 'about', title: 'About', blocks: [text('Us.')] });
  await store.publish('about');
  await store.saveEntry('posts', { slug: 'hello', title: 'Hello', date: '2026-01-01', blocks: [text('Hi.')] });
  await store.publishEntry('posts', 'hello');
  return store;
}

describe('the trash', () => {
  test('a page comes back as it was: draft, published, versions, password', async () => {
    const store = await site('page');
    try {
      await store.savePage({ slug: 'about', title: 'About us', blocks: [text('Changed.')] });
      await store.lockPage('about', 'open sesame');
      const versions = await store.versions('page', 'about');
      expect(versions.length).toBeGreaterThan(0);
      const item = await store.putInTrash('page', 'about');
      expect((await store.pages()).some((p) => p.slug === 'about')).toBe(false);
      expect(await store.versions('page', 'about')).toEqual([]);
      expect(await store.trash()).toEqual([item]);
      expect(item).toMatchObject({ kind: 'page', slug: 'about', title: 'About us', published: true });

      expect(await store.putBack(item.id)).toEqual({ kind: 'page', slug: 'about' });
      expect(await store.trash()).toEqual([]);
      expect(await store.versions('page', 'about')).toEqual(versions);
      expect((await store.pages()).find((p) => p.slug === 'about')).toMatchObject({ title: 'About us', published: true });
      expect((await store.published()).find((p) => p.slug === 'about')?.title).toBe('About');
      expect((await store.lockedPages()).includes('about')).toBe(true);
      await expect(store.putInTrash('page', '')).rejects.toThrow('home page');
      await expect(store.putInTrash('page', 'nowhere')).rejects.toThrow('no page "nowhere"');
    } finally {
      await store.close();
    }
  });

  test('an address taken since is refused, and nothing is lost', async () => {
    const store = await site('taken');
    try {
      const page = await store.putInTrash('page', 'about');
      const entry = await store.putInTrash('posts', 'hello');
      await store.savePage({ slug: 'about', title: 'New', blocks: [] });
      await store.saveEntry('posts', { slug: 'hello', title: 'New', date: '2026-02-01', blocks: [] });
      await expect(store.putBack(page.id)).rejects.toThrow('another page is at "/about/" now');
      await expect(store.putBack(entry.id)).rejects.toThrow('another entry of "Posts" is at "hello" now');
      expect(await store.trash()).toHaveLength(2);
      const settings = await store.site();
      await store.deleteEntry('posts', 'hello');
      await store.setSite({ ...settings, types: [] });
      await expect(store.putBack(entry.id)).rejects.toThrow('is gone');
    } finally {
      await store.close();
    }
  });

  test('an entry keeps its comments, out of sight while it is there, and within reach of an erasure', async () => {
    const store = await site('entry');
    try {
      await store.addComment(comment);
      await store.lockEntry('posts', 'hello', 'open sesame');
      expect(await store.comments()).toHaveLength(1);
      const item = await store.putInTrash('posts', 'hello');
      expect(await store.comments()).toEqual([]);
      expect(await store.comments('ana@example.com')).toHaveLength(1);
      await store.putBack(item.id);
      expect((await store.comments())[0]).toMatchObject({ entry: 'hello', body: 'Lovely.' });
      expect((await store.lockedEntries()).includes('posts/hello')).toBe(true);

      const again = await store.putInTrash('posts', 'hello');
      await store.deleteCommentsFrom('ana@example.com');
      await store.putBack(again.id);
      expect(await store.comments()).toEqual([]);
    } finally {
      await store.close();
    }
  });

  test('a picture it shows counts as used, and is replaced there too', async () => {
    const store = await site('media');
    try {
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
      const old = await store.addMedia(png, 'old.png');
      const now = await store.addMedia(Uint8Array.from([...png, 0]), 'new.png');
      await store.savePage({ slug: 'about', title: 'About', blocks: [{ type: 'image', content: { image: { src: old.path, alt: 'A door' } } }] });
      const item = await store.putInTrash('page', 'about');
      expect(await store.mediaUsedBy(old.name)).toEqual(['"About", in the trash']);
      await expect(store.deleteMedia(old.name)).rejects.toThrow('in the trash');
      await store.replaceMedia(old.name, now.name);
      await store.putBack(item.id);
      expect(JSON.stringify(await store.draft('about'))).toContain(now.path);
    } finally {
      await store.close();
    }
  });

  test('after 30 days, or by hand, it goes for good with what was beside it', async () => {
    const store = await site('gone');
    try {
      await store.addComment(comment);
      const now = new Date('2026-12-22T10:00:00Z');
      const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
      await store.putInTrash('posts', 'hello', '', days(31));
      const page = await store.putInTrash('page', 'about', '', days(29));
      await store.forgetOldTrash(now);
      expect((await store.trash()).map((i) => i.id)).toEqual([page.id]);
      expect(await store.comments('ana@example.com')).toEqual([]);
      await store.deleteForGood(page.id);
      expect(await store.trash()).toEqual([]);
      expect(await store.versions('page', trashKey(page.id))).toEqual([]);
    } finally {
      await store.close();
    }
  });

  test('a section shown on a page is not deleted; one that is not comes back', async () => {
    const store = await site('section');
    try {
      await store.saveSection({ slug: 'call', title: 'Call us', blocks: [text('Now.')] });
      const item = await store.putInTrash('section', 'call');
      await store.putBack(item.id);
      expect((await store.draftSections()).map((s) => s.slug)).toEqual(['call']);
      await store.savePage({ slug: 'about', title: 'About', blocks: [{ id: 'b_section1', type: 'section', content: { section: 'call' } }] });
      await expect(store.putInTrash('section', 'call')).rejects.toThrow('take it off there first');
      expect(await store.trash()).toEqual([]);
    } finally {
      await store.close();
    }
  });
});
