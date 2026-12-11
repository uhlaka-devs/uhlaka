/**
 * Conversations, step 1 (ADR 0120 d1): a type says who may write under its
 * entries (anyone, visitors signed in, members of chosen levels); a comment
 * may be answered, one level deep; a visitor signed in writes under their
 * account's name; the page holds the forms for them between marks the
 * server decides, and never a visitor's name.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeTypes, postsType, showWho } from '../src/core/index.ts';
import { runContentImport } from '../src/import/uhlaka.ts';
import { publishedSite } from '../src/site/export.ts';
import { type CommentWriter, mayComment, startForms } from '../src/site/forms.ts';
import type { Mail } from '../src/site/mail.ts';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/site/migrations.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import { exportContent } from '../src/site/transfer.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-conversations-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const SITE = 'https://example.com';

type Writers = { commentsBy?: 'signed' | 'members'; commentLevels?: string[] };

/** A site with a blog that takes comments from those `writers` names, and one published post. */
async function site(name: string, writers: Writers = {}): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: SITE, forms: '', types: [{ ...postsType(), comments: true, ...writers }] });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  await store.savePost({ slug: 'oak', title: 'On oak', date: '2026-11-01', blocks: [] });
  await store.publishPost('oak');
  return store;
}

const post = (fields: Record<string, string>) =>
  new Request('http://forms.local/comment', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE }, body: new URLSearchParams(fields).toString() });
const good = (more: Record<string, string> = {}): Record<string, string> => ({
  back: '/blog/oak/',
  type: 'posts',
  entry: 'oak',
  name: 'Ana Pop',
  email: 'ana@example.org',
  comment: 'Lovely grain.',
  consent: 'yes',
  website: '',
  ...more,
});
const sent = (response: Response): boolean => (response.headers.get('location') ?? '').endsWith('#comment-sent');
const ana: CommentWriter = { id: 'v-ana', name: 'Ana from her account', email: 'ana@example.org', levels: [] };
const ion: CommentWriter = { id: 'v-ion', name: 'Ion', email: 'ion@example.org', levels: ['gold'] };

describe('who may write, on a type', () => {
  test('is anyone unless the type says visitors signed in or members, and members of no level are those signed in', () => {
    const [anyone, signed, members, none, off] = normalizeTypes([
      { name: 'A', comments: true },
      { name: 'B', comments: true, commentsBy: 'signed', commentLevels: ['gold'] },
      { name: 'C', comments: true, commentsBy: 'members', commentLevels: ['Gold', 'gold', ''] },
      { name: 'D', comments: true, commentsBy: 'members', commentLevels: [] },
      { name: 'E', commentsBy: 'signed' },
    ]);
    expect(anyone?.commentsBy).toBeUndefined();
    expect(signed).toMatchObject({ commentsBy: 'signed' });
    expect(signed?.commentLevels).toBeUndefined();
    expect(members).toMatchObject({ commentsBy: 'members', commentLevels: ['gold'] });
    expect(none).toMatchObject({ commentsBy: 'signed' });
    expect(off && 'commentsBy' in off).toBe(false);
  });

  test('lets each writer in as the type says', () => {
    expect(mayComment({}, null)).toBe(true);
    expect(mayComment({ commentsBy: 'signed' }, null)).toBe(false);
    expect(mayComment({ commentsBy: 'signed' }, ana)).toBe(true);
    expect(mayComment({ commentsBy: 'members', commentLevels: ['gold'] }, ana)).toBe(false);
    expect(mayComment({ commentsBy: 'members', commentLevels: ['gold'] }, ion)).toBe(true);
  });
});

describe('a database made before replies', () => {
  test('is brought forward by a step that changes nothing that was there', async () => {
    const step = MIGRATIONS.find((m) => m.to === 12);
    expect(step?.what).toContain('ADR 0120');
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(12);
    await step?.up(undefined as never, undefined as never);
  });
});

describe('replies, one level deep', () => {
  test('answer a comment shown under the same entry, and are drawn under it', async () => {
    const store = await site('replies');
    const forms = startForms(store, { listen: false, log: () => {} });
    expect(sent(await forms.fetch(post(good()), '1.1.1.1'))).toBe(true);
    const [first] = await store.comments();
    if (!first) throw new Error('no comment');
    // Not shown yet: nothing answers it.
    expect(sent(await forms.fetch(post(good({ parent: first.id, name: 'Ion', email: 'ion@example.org', comment: 'Linseed oil.' })), '1.1.1.2'))).toBe(false);
    await store.approveComment(first.id);
    expect(sent(await forms.fetch(post(good({ parent: first.id, name: 'Ion', email: 'ion@example.org', comment: 'Linseed oil.' })), '1.1.1.2'))).toBe(true);
    const reply = (await store.comments()).find((c) => c.parent === first.id);
    expect(reply).toMatchObject({ name: 'Ion', approved: false });
    // A reply to a reply, or to a comment under another entry, is refused.
    await store.approveComment(reply?.id ?? '');
    expect(sent(await forms.fetch(post(good({ parent: reply?.id ?? '' })), '1.1.1.3'))).toBe(false);
    expect(sent(await forms.fetch(post(good({ parent: 'nobody' })), '1.1.1.3'))).toBe(false);

    const html = String((await publishedSite(store)).get('blog/oak/index.html'));
    const replies = html.slice(html.indexOf('class="comment-replies"'));
    expect(replies).toContain('Linseed oil.');
    expect(html.indexOf('Lovely grain.')).toBeLessThan(html.indexOf('Linseed oil.'));
    // Each shown comment has its own form to answer it, which says whom.
    expect(html).toContain(`name="parent" value="${first.id}"`);
    expect(html).not.toContain(`name="parent" value="${reply?.id}"`);
    expect(html).toContain('<summary>Reply</summary>');

    // The shown comments keep their place; a reply to one that is gone is not shown, and goes with it.
    expect((await store.shownComments())['posts/oak']?.map((c) => c.parent ?? '')).toEqual(['', first.id]);
    await store.deleteComment(first.id);
    expect(await store.comments()).toEqual([]);
  });

  test('a reply waits while the comment it answers is hidden again, and is not shown alone', async () => {
    const store = await site('hidden');
    await store.addComment({ type: 'posts', entry: 'oak', name: 'Ana', email: 'ana@example.org', body: 'First', consent: 'yes' });
    const [first] = await store.comments();
    await store.approveComment(first?.id ?? '');
    const reply = await store.addComment({ type: 'posts', entry: 'oak', name: 'Ion', email: 'ion@example.org', body: 'Second', consent: 'yes', parent: first?.id ?? '' });
    await store.approveComment(reply.id);
    // Put back to waiting, as the store never does: a test's reach into its query.
    await (store as unknown as { run: (q: string, p: unknown[]) => Promise<void> }).run('UPDATE comments SET approved = 0 WHERE id = ?', [first?.id ?? '']);
    expect(await store.shownComments()).toEqual({});
  });

  test('travel in a content file, each under its comment in the new site', async () => {
    const store = await site('travel');
    const first = await store.addComment({ type: 'posts', entry: 'oak', name: 'Ana', email: 'ana@example.org', body: 'First', consent: 'yes' });
    await store.approveComment(first.id);
    const reply = await store.addComment({ type: 'posts', entry: 'oak', name: 'Ion', email: 'ion@example.org', body: 'Second', consent: 'yes', parent: first.id }, new Date(Date.now() + 1000));
    await store.approveComment(reply.id);
    const file = await exportContent(store);
    expect(file.comments).toEqual([
      expect.objectContaining({ body: 'First', id: first.id }),
      expect.objectContaining({ body: 'Second', parent: first.id }),
    ]);
    expect(file.comments[1] && 'id' in file.comments[1]).toBe(false);

    const other = await Store.open(join(dir, 'travel-new.db'));
    // A reply whose comment is not in the file is left out.
    await runContentImport(other, { ...file, comments: [...file.comments, { ...(file.comments[1] ?? { type: '', entry: '', name: '', body: '', at: '' }), parent: 'gone' }] }, { fresh: true });
    const arrived = await other.comments();
    expect(arrived).toHaveLength(2);
    const top = arrived.find((c) => c.body === 'First');
    expect(arrived.find((c) => c.body === 'Second')?.parent).toBe(top?.id);
  });
});

describe('a type for visitors signed in', () => {
  test('takes a comment only from one, under their account name, held until one of theirs is approved', async () => {
    const store = await site('signed', { commentsBy: 'signed' });
    let who: CommentWriter | null = null;
    const mails: string[] = [];
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => who, mailer: async (m) => void mails.push(m.subject), to: 'owner@example.com' });
    expect(sent(await forms.fetch(post(good()), '3.3.3.3'))).toBe(false);
    who = ana;
    expect(sent(await forms.fetch(post(good({ name: 'Someone else', email: 'not@example.org' })), '3.3.3.3'))).toBe(true);
    const [kept] = await store.comments();
    expect(kept).toMatchObject({ name: 'Ana from her account', email: 'ana@example.org', visitor: 'v-ana', approved: false });
    expect(kept?.consent).toContain("account's name");
    expect(await store.visitorApproved('v-ana')).toBe(false);
    await store.approveComment(kept?.id ?? '');
    expect(await store.visitorApproved('v-ana')).toBe(true);
    // The next is shown at once; the owner was told of a reply as a reply.
    expect(sent(await forms.fetch(post(good({ parent: kept?.id ?? '', comment: 'And more.' })), '3.3.3.3'))).toBe(true);
    expect((await store.comments()).find((c) => c.body === 'And more.')?.approved).toBe(true);
    expect(mails.at(-1)).toContain('a reply from Ana from her account');
    // A visitor's comments go with their address.
    expect(await store.deleteCommentsFrom('ana@example.org')).toBe(2);
  });

  test('draws the forms for them only, between marks, and a line to sign in for the others', async () => {
    const store = await site('marks', { commentsBy: 'signed' });
    const first = await store.addComment({ type: 'posts', entry: 'oak', name: 'Ana', email: 'ana@example.org', body: 'First', consent: 'yes' });
    await store.approveComment(first.id);
    const served = String((await publishedSite(store, true)).get('blog/oak/index.html'));
    expect(served).toContain('<!--uhlaka:who comment-new signed - --->');
    expect(served).toContain(`<!--uhlaka:who reply-${first.id} signed - --->`);
    expect(served).toContain('<!--uhlaka:who comment-guest guests - --->');
    expect(served).not.toContain('name="email"');
    const guest = showWho(served, { levels: null, now: new Date() });
    expect(guest).not.toContain('id="comment-text-new"');
    expect(guest).toContain('Visitors signed in may write here.');
    expect(guest).toContain('href="/_/account"');
    const signedIn = showWho(served, { levels: [], now: new Date() });
    expect(signedIn).toContain('id="comment-text-new"');
    expect(signedIn).not.toContain('Visitors signed in may write here.');
  });

  test('for members, by their levels', async () => {
    const store = await site('members', { commentsBy: 'members', commentLevels: ['gold'] });
    let who: CommentWriter | null = ana;
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => who });
    expect(sent(await forms.fetch(post(good()), '4.4.4.4'))).toBe(false);
    who = ion;
    expect(sent(await forms.fetch(post(good()), '4.4.4.4'))).toBe(true);
    const served = String((await publishedSite(store, true)).get('blog/oak/index.html'));
    expect(served).toContain('<!--uhlaka:who comment-new members:gold - --->');
    expect(served).toContain('Members may write here.');
  });
});

describe('through the site served', () => {
  test('a visitor who signs in sees the form and writes under their account; a guest is asked to sign in', async () => {
    const store = await site('served', { commentsBy: 'signed' });
    await store.setVisitorSettings({ on: true, signup: 'open' });
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    let cookie = '';
    const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
      const response = await runtime.fetch(
        new Request(`${SITE}${path}`, {
          method,
          headers: { origin: SITE, ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
          body: fields ? new URLSearchParams(fields).toString() : undefined,
        }),
      );
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0] as string;
      return response;
    };
    try {
      const guest = await (await go('GET', '/blog/oak/')).text();
      expect(guest).toContain('Visitors signed in may write here.');
      expect(guest).not.toContain('id="comment-text-new"');
      expect((await go('POST', '/_/comment', good())).headers.get('location')).toEndWith('#comment-failed');

      await go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /\/_\/account\/link\?k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      await go('POST', '/_/account/link', { k });
      const signedIn = await (await go('GET', '/blog/oak/')).text();
      expect(signedIn).toContain('id="comment-text-new"');
      expect(signedIn).not.toContain('Visitors signed in may write here.');
      expect((await go('POST', '/_/comment', good({ name: '', email: '' }))).headers.get('location')).toEndWith('#comment-sent');
      const [kept] = await store.comments();
      expect(kept).toMatchObject({ name: 'Ana', email: 'ana@example.com', approved: false });
      expect(kept?.visitor).toBeTruthy();
    } finally {
      runtime.stop();
    }
  });
});
