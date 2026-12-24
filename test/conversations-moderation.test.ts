/**
 * Conversations, steps 4 to 6 (ADR 0120 d9, d4, d5, d6): the moderation
 * screen (reports, hide, reply as the site, close, pin, the answer, into
 * content); profiles, badges, following, notices and the digest; reactions.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ContentType, showWho } from '../src/core/index.ts';
import { conversationNotices, moderate, moderation, noticesSection, noticeToken, sendDigests, talkPage } from '../src/site/conversations.ts';
import { publishedSite } from '../src/site/export.ts';
import { type CommentWriter, startForms } from '../src/site/forms.ts';
import { badgesOf, publicId, Store } from '../src/site/store.ts';
import { startRuntime } from '../src/site/runtime.ts';
import type { Mail } from '../src/site/mail.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-moderation-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const SITE = 'https://example.com';
const COMMUNITY: Partial<ContentType> = { id: 'community', name: 'Community', singular: 'Conversation', path: 'community', dated: true, categories: true, comments: true, commentsBy: 'signed', topics: true, topicCategories: ['Questions'] };

async function site(name: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: SITE, forms: '', types: [COMMUNITY] });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  await store.saveEntry('community', { slug: 'oil', title: 'Which oil?', date: '2026-01-01', categories: ['Questions'], blocks: [] });
  await store.publishEntry('community', 'oil');
  await store.startConversation({ type: 'community', slug: 'oil', visitor: 'v-ana', name: 'Ana', question: true });
  const first = await store.addComment({ type: 'community', entry: 'oil', name: 'Ion', email: 'ion@example.org', body: 'Linseed oil.', consent: 'yes', visitor: 'v-ion' }, new Date('2026-01-02'));
  await store.approveComment(first.id);
  return { store, first };
}

const ana: CommentWriter = { id: 'v-ana', name: 'Ana', email: 'ana@example.org', levels: [] };
const form = (path: string, fields: Record<string, string>) =>
  new Request(`http://forms.local${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE }, body: new URLSearchParams({ back: '/community/oil/', ...fields }).toString() });
const at = (response: Response): string => (response.headers.get('location') ?? '').split('#')[1] ?? '';

describe('the moderation screen', () => {
  test('shows what was reported first, keeps it or hides it', async () => {
    const { store, first } = await site('reports');
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => null });
    expect(at(await forms.fetch(form('/report', { comment: first.id, reason: 'Rude' }), '9.9.9.1'))).toBe('report-sent');
    expect(at(await forms.fetch(form('/report', { comment: first.id }), '9.9.9.2'))).toBe('report-sent');
    // Once from each.
    await forms.fetch(form('/report', { comment: first.id }), '9.9.9.2');
    expect(at(await forms.fetch(form('/report', { comment: 'nobody' }), '9.9.9.3'))).toBe('report-failed');
    expect((await moderation(store)).reports).toEqual({ [first.id]: { count: 2, reasons: ['Rude'] } });
    expect((await store.waiting(false)).comments).toBe(1);
    await moderate(store, { do: 'keep', comment: first.id });
    expect((await store.reports())[first.id]).toBeUndefined();
    await moderate(store, { do: 'hide', comment: first.id });
    expect((await store.comment(first.id))?.hidden).toBe(true);
    expect(await store.shownComments()).toEqual({});
    // Approved again, it is shown again.
    await store.approveComment(first.id);
    expect((await store.shownComments())['community/oil']).toHaveLength(1);
  });

  test('replies as the site, closes, pins and marks the answer', async () => {
    const { store, first } = await site('acts');
    const { made } = (await moderate(store, { do: 'reply', comment: first.id, text: 'Thank you, Ion.' })) as { made: { reply: string } };
    const reply = await store.comment(made.reply);
    expect(reply).toMatchObject({ approved: true, parent: first.id, name: 'Atelier', visitor: '@site' });
    await moderate(store, { do: 'answer', type: 'community', entry: 'oil', comment: first.id });
    await moderate(store, { do: 'pin', type: 'community', entry: 'oil' });
    await moderate(store, { do: 'close', type: 'community', entry: 'oil' });
    expect(await store.conversation('community', 'oil')).toMatchObject({ answer: first.id, pinned: true, closed: true });
    const html = String((await publishedSite(store, true)).get('community/oil/index.html'));
    expect(html).toContain('The site</span>');
    expect(html).toContain('This conversation is closed');
    expect(html).not.toContain('id="comment-text-new"');
    // A closed conversation takes no comment.
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => ana });
    expect(at(await forms.fetch(form('/comment', { type: 'community', entry: 'oil', comment: 'More', consent: 'yes' }), '9.9.9.4'))).toBe('comment-failed');
    await moderate(store, { do: 'open', type: 'community', entry: 'oil' });
    expect((await store.conversation('community', 'oil'))?.closed).toBeUndefined();
    await expect(moderate(store, { do: 'nothing' })).rejects.toThrow();
    await expect(moderate(store, { do: 'reply', comment: first.id, text: '' })).rejects.toThrow();
  });

  test('approves or deletes a topic, and sets when writers are trusted', async () => {
    const { store } = await site('topics');
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => ({ ...ana, id: 'v-new' }) });
    await forms.fetch(form('/topic', { type: 'community', title: 'Sanding', text: 'How fine?', category: 'Questions', consent: 'yes' }), '9.9.9.5');
    await forms.fetch(form('/topic', { type: 'community', title: 'Waxing', text: 'Which wax?', category: 'Questions', consent: 'yes' }), '9.9.9.5');
    expect((await moderation(store)).topics).toHaveLength(2);
    await moderate(store, { do: 'approveTopic', type: 'community', entry: 'sanding' });
    await moderate(store, { do: 'deleteTopic', type: 'community', entry: 'waxing' });
    expect((await moderation(store)).topics).toEqual([]);
    expect(await store.publishedEntry('community', 'sanding')).not.toBeNull();
    await expect(moderate(store, { do: 'deleteTopic', type: 'community', entry: 'oil-none' })).rejects.toThrow();
    await moderate(store, { do: 'trust', trust: 3 });
    expect((await moderation(store)).trust).toBe(3);
    await moderate(store, { do: 'trust', trust: 1 });
    expect((await store.site()).conversationTrust).toBeUndefined();
    await expect(moderate(store, { do: 'trust', trust: 50 })).rejects.toThrow();
  });

  test('turns a reply into a question of a page, or a draft entry linking back', async () => {
    const { store, first } = await site('content');
    await store.savePage({ slug: 'help', title: 'Help', blocks: [] });
    await moderate(store, { do: 'faq', comment: first.id, page: 'help' });
    await moderate(store, { do: 'faq', comment: first.id, page: 'help' });
    const page = await store.draft('help');
    const faqs = page?.blocks.filter((b) => b.type === 'faq') ?? [];
    expect(faqs).toHaveLength(1);
    expect(faqs[0]?.content.items).toEqual([
      { question: 'Which oil?', answer: 'Linseed oil.' },
      { question: 'Which oil?', answer: 'Linseed oil.' },
    ]);
    const { made } = (await moderate(store, { do: 'draft', comment: first.id, to: 'community' })) as { made: { slug: string } };
    const draft = await store.entryDraft('community', made.slug);
    expect(draft?.title).toBe('Which oil?');
    expect(JSON.stringify(draft?.blocks)).toContain(`${SITE}/community/oil/#comment-${first.id}`);
    await expect(moderate(store, { do: 'faq', comment: first.id, page: 'nowhere' })).rejects.toThrow('no such page');
    await expect(moderate(store, { do: 'draft', comment: first.id, to: 'nowhere' })).rejects.toThrow('no such type');
  });
});

describe('reactions', () => {
  test('one of each per visitor signed in, on a comment or the entry, counted for everyone', async () => {
    const { store, first } = await site('reactions');
    let who: CommentWriter | null = ana;
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => who });
    expect(at(await forms.fetch(form('/react', { target: first.id, reaction: 'love' }), '8.8.8.1'))).toBe(`comment-${first.id}`);
    expect(at(await forms.fetch(form('/react', { target: 'community/oil', reaction: 'like' }), '8.8.8.1'))).toBe('reactions');
    expect(at(await forms.fetch(form('/react', { target: first.id, reaction: 'angry' }), '8.8.8.1'))).toBe('react-failed');
    expect(at(await forms.fetch(form('/react', { target: 'community/none', reaction: 'like' }), '8.8.8.1'))).toBe('react-failed');
    who = { ...ana, id: 'v-ion' };
    await forms.fetch(form('/react', { target: first.id, reaction: 'love' }), '8.8.8.1');
    expect((await store.shownComments())['community/oil']?.[0]?.reactions).toEqual({ love: 2 });
    // Pressed again, taken back.
    await forms.fetch(form('/react', { target: first.id, reaction: 'love' }), '8.8.8.1');
    expect((await store.shownComments())['community/oil']?.[0]?.reactions).toEqual({ love: 1 });
    expect((await store.conversations())['community/oil']?.reactions).toEqual({ like: 1 });
    who = null;
    expect(at(await forms.fetch(form('/react', { target: first.id, reaction: 'love' }), '8.8.8.1'))).toBe('react-failed');
    const html = String((await publishedSite(store, true)).get('community/oil/index.html'));
    expect(html).toContain('action="/_/react"');
    const guest = showWho(html, { levels: null, now: new Date() });
    expect(guest).not.toContain('action="/_/react"');
    expect(guest).toContain('❤️ 1');
  });
});

describe('profiles, badges, following and notices', () => {
  test('badges are facts: a level, bought it, moderator', () => {
    const badges = { levels: new Map([['v-ana', ['Gold']]]), moderators: new Set(['v-ana']), bought: new Set(['v-ana shop/chair']) };
    expect(badgesOf(badges, 'v-ana', 'shop/chair').badges).toEqual(['bought', 'moderator', 'member:Gold']);
    expect(badgesOf(badges, 'v-ion', 'shop/chair').badges).toBeUndefined();
  });

  test('a comment that waited tells its writer once it is approved, in their language (ADR 0152 d3)', async () => {
    const { store } = await site('approved-mail');
    const queued: { to: string; what: string; subject: string; text: string; unsubscribe?: string }[] = [];
    const deps = { member: async () => null, queue: async (to: string, what: string, message: { subject: string; text: string; unsubscribe?: string }) => void queued.push({ to, what, ...message }), log: () => {} };
    const off = conversationNotices(store, deps);
    try {
      const held = await store.addComment({ type: 'community', entry: 'oil', name: 'Mara', email: 'mara@example.org', body: 'Tung oil.', consent: 'yes' });
      expect(held.approved).toBe(false);
      await Bun.sleep(30);
      expect(queued).toEqual([]);
      await store.approveComment(held.id);
      await Bun.sleep(50);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({ to: 'mara@example.org', what: 'comment', subject: 'Atelier: Your comment on “Which oil?” is published' });
      expect(queued[0]?.text).toContain(`Hello Mara,`);
      expect(queued[0]?.text).toContain(`${SITE}/community/oil/#comment-${held.id}`);
      // Approved once, told once; a comment shown at once tells nobody of itself.
      await store.approveComment(held.id);
      await store.addComment({ type: 'community', entry: 'oil', name: 'Mara', email: 'mara@example.org', body: 'And wax.', consent: 'yes' });
      await Bun.sleep(50);
      expect(queued).toHaveLength(1);
      // A reply by the site is nobody's to be told of.
      const site = await store.addComment({ type: 'community', entry: 'oil', name: 'Atelier', email: '', body: 'Thanks.', consent: '', visitor: '@site' });
      await store.approveComment(site.id);
      await Bun.sleep(50);
      expect(queued).toHaveLength(1);
    } finally {
      off();
      await store.close();
    }
  });

  test('a reply shown tells those who follow, never its writer; a digest gathers the rest', async () => {
    const { store } = await site('notices');
    const queued: { to: string; subject: string; text: string; unsubscribe?: string }[] = [];
    const deps = {
      member: async (id: string) => (id === 'gone' ? null : { email: `${id}@example.org`, name: id, language: 'en' }),
      queue: async (to: string, _what: string, message: { subject: string; text: string; unsubscribe?: string }) => void queued.push({ to, ...message }),
      log: () => {},
    };
    const off = conversationNotices(store, deps);
    try {
      await store.setFollow('v-ana', 'entry:community/oil', true);
      await store.setFollow('v-eva', 'entry:community/oil', true);
      await store.setNoticeMail('v-eva', 'daily');
      const reply = await store.addComment({ type: 'community', entry: 'oil', name: 'Ion', email: 'ion@example.org', body: 'Or tung.', consent: 'yes', visitor: 'v-ion' });
      await store.approveComment(reply.id);
      await Bun.sleep(50);
      expect((await store.notices('v-ana'))[0]).toMatchObject({ title: 'Ion replied in “Which oil?”', href: `/community/oil/#comment-${reply.id}`, seen: false });
      expect(await store.notices('v-ion')).toEqual([]);
      // Ion follows what he wrote.
      expect(await store.follows('v-ion')).toContain('entry:community/oil');
      // Ana is told at once; Eva waits for her digest.
      expect(queued.map((q) => q.to)).toEqual(['v-ana@example.org']);
      expect(queued[0]?.unsubscribe).toContain('/_/notices/off?v=v-ana&t=');
      await sendDigests(store, deps, new Date());
      expect(queued.at(-1)).toMatchObject({ to: 'v-eva@example.org', subject: 'Atelier: what is new where you follow' });
      expect(queued.at(-1)?.text).toContain('Ion replied');
      // Not again the same day.
      await sendDigests(store, deps, new Date());
      expect(queued).toHaveLength(2);

      // The asker marks Ion's reply as the answer: Eva and Ion hear of it, Ana, who marked it, does not (ADR 0124 d6).
      const before = (await store.notices('v-ana')).length;
      await store.setConversation('community', 'oil', { answer: reply.id, by: 'asker' });
      await Bun.sleep(50);
      expect((await store.notices('v-ion'))[0]).toMatchObject({ title: '“Which oil?” has its answer, from Ion', href: `/community/oil/#comment-${reply.id}` });
      expect((await store.notices('v-eva'))[0]?.title).toBe('“Which oil?” has its answer, from Ion');
      expect(await store.notices('v-ana')).toHaveLength(before);

      // A new topic tells those who follow the community or its category.
      await store.setFollow('v-eva', 'community', true);
      await store.setNoticeMail('v-eva', 'now');
      await store.saveEntry('community', { slug: 'wax', title: 'Wax?', date: '2026-02-01', categories: ['Questions'], blocks: [] });
      await store.startConversation({ type: 'community', slug: 'wax', visitor: 'v-ion', name: 'Ion' });
      await store.publishEntry('community', 'wax');
      await Bun.sleep(50);
      expect((await store.notices('v-eva'))[0]?.title).toBe('A new conversation: “Wax?”');
      expect(await store.unseenNotices('v-eva')).toBe(3);
      const section = await noticesSection(store, 'v-eva', 'en');
      expect(section.rows[0]?.state).toBe('New');
      expect(section.rows.at(-1)?.href).toBe(`/_/people/${publicId('v-eva')}`);
    } finally {
      off();
    }
  });

  test('the pages: a public profile, the notices, and a link that stops the e-mails', async () => {
    const { store } = await site('pages');
    let me: { id: string } | null = null;
    const deps = { frame: async () => '<html lang="en"><head><title>x · Atelier</title></head><body><main>frame</main></body></html>', headers: {}, visitor: async () => me, member: async (id: string) => (id === 'v-ion' ? { name: 'Ion', language: 'en' } : null) };
    const get = (path: string, init: RequestInit = {}) => talkPage(store, new Request(`${SITE}${path}`, init), new URL(`${SITE}${path}`), deps);
    expect(await get('/_/elsewhere')).toBeNull();
    const profile = await (await get(`/_/people/${publicId('v-ion')}`))?.text();
    expect(profile).toContain('<title>Ion · Atelier</title>');
    expect(profile).toContain('Linseed oil.');
    expect(profile).not.toContain('ion@example.org');
    // His initial, and his picture over it (ADR 0130).
    expect(profile).toContain(`<span class="profile-picture profile-picture-large" aria-hidden="true">I<img src="/_/people/${publicId('v-ion')}/picture"`);
    expect((await get(`/_/people/${publicId('v-nobody')}`))?.status).toBe(404);

    expect((await get('/_/notices'))?.status).toBe(303);
    me = { id: 'v-ion' };
    await store.addNotice('v-ion', { what: 'community', title: 'Something new', href: '/community/oil/' });
    const page = await get('/_/notices');
    expect(await page?.text()).toContain('Something new');
    expect(page?.headers.get('set-cookie')).toContain('uhlaka_notices=0');
    expect(await store.unseenNotices('v-ion')).toBe(0);
    await get('/_/notices', { method: 'POST', body: 'mail=weekly&unfollow=entry%3Acommunity%2Foil' });
    expect((await store.noticeMail('v-ion')).mail).toBe('weekly');

    const token = noticeToken(await store.previewSecret(), 'v-ion');
    expect((await get(`/_/notices/off?v=v-ion&t=wrong`))?.status).toBe(404);
    expect((await get(`/_/notices/off?v=v-ion&t=${token}`))?.status).toBe(200);
    expect((await store.noticeMail('v-ion')).mail).toBe('weekly');
    await get(`/_/notices/off?v=v-ion&t=${token}`, { method: 'POST' });
    expect((await store.noticeMail('v-ion')).mail).toBe('off');
  });

  test('through the site served: what a visitor did goes with their data and their account', async () => {
    const { store } = await site('served');
    await store.setVisitorSettings({ on: true, signup: 'open' });
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    let cookie = '';
    const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
      const response = await runtime.fetch(new Request(`${SITE}${path}`, { method, headers: { origin: SITE, ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }));
      const set = response.headers.get('set-cookie');
      if (set?.startsWith('uhlaka_visitor')) cookie = set.split(';')[0] as string;
      return response;
    };
    try {
      await go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /\/_\/account\/link\?k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      await go('POST', '/_/account/link', { k });
      expect((await go('POST', '/_/topic', { back: '/', type: 'community', title: 'Planing', text: 'By hand?', category: 'Questions', consent: 'yes' })).headers.get('location')).toEndWith('#topic-sent');
      expect((await go('POST', '/_/follow', { back: '/', what: 'community', on: 'yes' })).headers.get('location')).toEndWith('#follow-sent');
      // Only what they may read: not an entry that is not published, nor one for members they are not.
      await store.saveEntry('community', { title: 'Secret' });
      await store.publishEntry('community', 'secret');
      await store.setAudience('entry', 'community/secret', { who: 'members', levels: ['gold'] });
      expect((await go('POST', '/_/follow', { back: '/', what: 'entry:community/secret', on: 'yes' })).headers.get('location')).toEndWith('#follow-failed');
      expect((await go('POST', '/_/follow', { back: '/', what: 'entry:community/nothing', on: 'yes' })).headers.get('location')).toEndWith('#follow-failed');
      await store.setAudience('entry', 'community/secret', null);
      expect((await go('POST', '/_/follow', { back: '/', what: 'entry:community/secret', on: 'yes' })).headers.get('location')).toEndWith('#follow-sent');
      expect((await go('POST', '/_/follow', { back: '/', what: 'entry:community/secret', on: 'no' })).headers.get('location')).toEndWith('#follow-sent');
      const account = await (await go('GET', '/_/account')).text();
      expect(account).toContain('data-account-section="conversations/notices"');
      const data = JSON.parse(await (await go('GET', '/_/account/data')).text()) as { extensions?: { conversations?: { topics: unknown[]; follows: string[] } } };
      expect(data.extensions?.conversations?.topics).toHaveLength(1);
      expect(data.extensions?.conversations?.follows).toContain('community');
      expect((await go('GET', '/_/notices')).status).toBe(200);
      await go('POST', '/_/account/delete', { current: 'long enough pass' });
      // Erased with the account: the topic, what they followed.
      expect(await store.waitingTopics()).toEqual([]);
      expect(await store.entryDraft('community', 'planing')).toBeNull();
    } finally {
      runtime.stop();
    }
  });
});
