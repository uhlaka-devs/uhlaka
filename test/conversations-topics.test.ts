/**
 * Conversations, steps 2 and 3 (ADR 0120 d2, d3): a type lets visitors signed
 * in start a topic of their own, kept as an entry and held like a comment;
 * the Community block lists every conversation; a topic may be a question,
 * whose replies are voted and one marked as the answer, said to search
 * engines as a `QAPage`.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ContentType, normalizeTypes, showWho, visitorMarks } from '../src/core/index.ts';
import { publishedSite } from '../src/site/export.ts';
import { type CommentWriter, startForms } from '../src/site/forms.ts';
import { cleanFollow } from '../src/site/conversations.ts';
import { MIGRATIONS } from '../src/site/migrations.ts';
import { publicId, Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-topics-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const SITE = 'https://example.com';

const COMMUNITY: Partial<ContentType> = { id: 'community', name: 'Community', singular: 'Conversation', path: 'community', dated: true, categories: true, comments: true, commentsBy: 'signed', topics: true, topicCategories: ['Questions', 'Ideas'] };

/** A site with a Community type and a page that lists it. */
async function site(name: string, more: Record<string, unknown> = {}): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: SITE, forms: '', types: [COMMUNITY], ...more });
  await store.savePage({ slug: '', title: 'Home', blocks: [{ id: 'b_community00001', type: 'community', content: { title: 'Talk', count: 20, start: true } }] });
  await store.publish('');
  return store;
}

const ana: CommentWriter = { id: 'v-ana', name: 'Ana', email: 'ana@example.org', levels: [] };
const ion: CommentWriter = { id: 'v-ion', name: 'Ion', email: 'ion@example.org', levels: [] };
const form = (path: string, fields: Record<string, string>) =>
  new Request(`http://forms.local${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE }, body: new URLSearchParams({ back: '/', ...fields }).toString() });
const at = (response: Response): string => (response.headers.get('location') ?? '').split('#')[1] ?? '';
const topic = (more: Record<string, string> = {}) => ({ type: 'community', title: 'How do I oil oak?', text: 'Which oil?\n\nAnd how often?', category: 'Questions', consent: 'yes', ...more });

describe('a type that lets visitors start topics', () => {
  test('is kept only where those who write are known, with its categories once', () => {
    const [kept, anyone, plainType] = normalizeTypes([
      { ...COMMUNITY, topicCategories: ['Ideas', 'ideas', '', 'Help'] },
      { name: 'Open', comments: true, topics: true },
      { name: 'Flat', comments: true, commentsBy: 'signed', topics: true, topicCategories: ['A'] },
    ]);
    expect(kept).toMatchObject({ topics: true, topicCategories: ['Ideas', 'Help'] });
    expect(anyone?.topics).toBeUndefined();
    // Without categories on the type, a topic has none.
    expect(plainType).toMatchObject({ topics: true });
    expect(plainType?.topicCategories).toBeUndefined();
  });

  test('a database is brought forward by a step that changes nothing', async () => {
    const step = MIGRATIONS.find((m) => m.to === 13);
    expect(step?.what).toContain('ADR 0120');
    await step?.up(undefined as never, undefined as never);
  });
});

describe('a topic a visitor starts', () => {
  test('is an entry waiting for approval, then shown at once once one of theirs was approved', async () => {
    const store = await site('topic');
    let who: CommentWriter | null = null;
    const mails: string[] = [];
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => who, mailer: async (m) => void mails.push(m.text), to: 'owner@example.com' });
    expect(at(await forms.fetch(form('/topic', topic()), '1.1.1.1'))).toBe('topic-failed');
    who = ana;
    // A category the type does not offer, no consent, or a title too long is refused.
    expect(at(await forms.fetch(form('/topic', topic({ category: 'Other' })), '1.1.1.1'))).toBe('topic-failed');
    expect(at(await forms.fetch(form('/topic', topic({ consent: '' })), '1.1.1.1'))).toBe('topic-failed');
    expect(at(await forms.fetch(form('/topic', topic({ title: 'x'.repeat(161) })), '1.1.1.1'))).toBe('topic-failed');
    expect(at(await forms.fetch(form('/topic', topic({ question: 'yes' })), '1.1.1.1'))).toBe('topic-sent');
    const [waiting] = await store.waitingTopics();
    expect(waiting).toMatchObject({ type: 'community', slug: 'how-do-i-oil-oak', title: 'How do I oil oak?', name: 'Ana', question: true });
    expect(waiting?.text).toContain('And how often?');
    expect(mails.at(-1)).toContain('waits for your approval');
    expect(await store.publishedEntry('community', 'how-do-i-oil-oak')).toBeNull();
    expect(await store.follows('v-ana')).toEqual(['entry:community/how-do-i-oil-oak']);

    await store.publishEntry('community', 'how-do-i-oil-oak');
    expect(await store.waitingTopics()).toEqual([]);
    const entry = await store.publishedEntry('community', 'how-do-i-oil-oak');
    expect(entry?.categories).toEqual(['Questions']);
    // The next is shown at once, at an address of its own.
    expect(at(await forms.fetch(form('/topic', topic({ title: 'How do I oil oak?' })), '1.1.1.1'))).toBe('topic-sent');
    expect(await store.publishedEntry('community', 'how-do-i-oil-oak-2')).not.toBeNull();
    expect(mails.at(-1)).toContain('It is shown already');
  });

  test('a site may want more approved posts before a visitor is trusted', async () => {
    const store = await site('trust', { conversationTrust: 2 });
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => ana });
    await forms.fetch(form('/topic', topic()), '1.1.1.2');
    await store.publishEntry('community', 'how-do-i-oil-oak');
    await forms.fetch(form('/topic', topic({ title: 'Second' })), '1.1.1.2');
    expect(await store.publishedEntry('community', 'second')).toBeNull();
  });

  test('is listed by the Community block, newest activity first, with its marks', async () => {
    const store = await site('listed');
    await store.saveEntry('community', { slug: 'older', title: 'Older one', date: '2026-01-01', blocks: [] });
    await store.publishEntry('community', 'older');
    await store.saveEntry('community', { slug: 'newer', title: 'Newer one', date: '2026-02-01', blocks: [] });
    await store.publishEntry('community', 'newer');
    await store.startConversation({ type: 'community', slug: 'older', visitor: 'v-ana', name: 'Ana', question: true });
    // A reply makes the older one the newest activity.
    const reply = await store.addComment({ type: 'community', entry: 'older', name: 'Ion', email: 'ion@example.org', body: 'Linseed.', consent: 'yes' }, new Date('2026-03-01'));
    await store.approveComment(reply.id);
    const html = String((await publishedSite(store, true)).get('index.html'));
    expect(html.indexOf('Older one')).toBeLessThan(html.indexOf('Newer one'));
    expect(html).toContain('Started by Ana');
    expect(html).toContain('Replies: 1');
    expect(html).toContain('data-answered="no"');
    expect(html).toContain('value="unanswered"');
    // The form to start one is for visitors signed in; a guest is asked to sign in.
    expect(html).toContain('action="/_/topic"');
    const guest = showWho(html, { levels: null, now: new Date() });
    expect(guest).not.toContain('action="/_/topic"');
    expect(guest).toContain('Visitors signed in may start a conversation.');
    // Pinned comes first.
    await store.setConversation('community', 'newer', { pinned: true });
    const pinned = String((await publishedSite(store, true)).get('index.html'));
    expect(pinned.indexOf('Newer one')).toBeLessThan(pinned.indexOf('Older one'));
    expect(pinned).toContain('Pinned');
  });

  test('goes with its entry, and with the account of who wrote it', async () => {
    const store = await site('gone');
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => ana });
    await forms.fetch(form('/topic', topic()), '1.1.1.3');
    expect(await store.conversation('community', 'how-do-i-oil-oak')).toMatchObject({ visitor: 'v-ana', by: 'Ana' });
    await store.forgetVisitorConversations('v-ana');
    expect(await store.entryDraft('community', 'how-do-i-oil-oak')).toBeNull();
    expect(await store.conversation('community', 'how-do-i-oil-oak')).toBeNull();
    expect(await store.follows('v-ana')).toEqual([]);
  });
});

describe('a question', () => {
  async function question(name: string) {
    const store = await site(name);
    await store.saveEntry('community', { slug: 'oil', title: 'Which oil?', date: '2026-01-01', blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'For oak.' }] }] } }] });
    await store.publishEntry('community', 'oil');
    await store.startConversation({ type: 'community', slug: 'oil', visitor: 'v-ana', name: 'Ana', question: true });
    const first = await store.addComment({ type: 'community', entry: 'oil', name: 'Ion', email: 'ion@example.org', body: 'Linseed.', consent: 'yes', visitor: 'v-ion' }, new Date('2026-01-02'));
    const second = await store.addComment({ type: 'community', entry: 'oil', name: 'Eva', email: 'eva@example.org', body: 'Tung oil.', consent: 'yes' }, new Date('2026-01-03'));
    await store.approveComment(first.id);
    await store.approveComment(second.id);
    return { store, first, second };
  }

  test('takes one vote from each visitor signed in, taken back with a second press, never for their own', async () => {
    const { store, first, second } = await question('votes');
    let who: CommentWriter | null = ana;
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => who });
    expect(at(await forms.fetch(form('/vote', { comment: second.id }), '2.2.2.1'))).toBe(`comment-${second.id}`);
    who = ion;
    await forms.fetch(form('/vote', { comment: second.id }), '2.2.2.1');
    expect(at(await forms.fetch(form('/vote', { comment: first.id }), '2.2.2.1'))).toBe('vote-failed');
    expect((await store.shownComments())['community/oil']?.find((c) => c.id === second.id)?.votes).toBe(2);
    await forms.fetch(form('/vote', { comment: second.id }), '2.2.2.1');
    expect((await store.shownComments())['community/oil']?.find((c) => c.id === second.id)?.votes).toBe(1);
    who = null;
    expect(at(await forms.fetch(form('/vote', { comment: second.id }), '2.2.2.1'))).toBe('vote-failed');
  });

  test('has its answer marked by the asker only, drawn first and said to search engines', async () => {
    const { store, first, second } = await question('answer');
    let who: CommentWriter | null = ion;
    const forms = startForms(store, { listen: false, log: () => {}, visitor: async () => who });
    expect(at(await forms.fetch(form('/answer', { comment: second.id }), '2.2.2.2'))).toBe('answer-failed');
    who = ana;
    await forms.fetch(form('/answer', { comment: second.id }), '2.2.2.2');
    expect((await store.conversation('community', 'oil'))?.answer).toBe(second.id);
    const html = String((await publishedSite(store, true)).get('community/oil/index.html'));
    expect(html.indexOf('Tung oil.')).toBeLessThan(html.indexOf('Linseed.'));
    expect(html).toContain('The answer');
    expect(html).toContain('"@type":"QAPage"');
    expect(html).toContain('"acceptedAnswer":{"@type":"Answer","text":"Tung oil."');
    expect(html).toContain('"suggestedAnswer":[{"@type":"Answer","text":"Linseed."');
    expect(html).not.toContain('"@type":"BlogPosting"');
    // Ion's name leads to his profile; the asker's "Mark as the answer" is for her alone.
    expect(html).toContain(`href="/_/people/${publicId('v-ion')}"`);
    // Beside it, his initial with his picture over it (ADR 0130); a page never says whether he gave one.
    expect(html).toContain(`<span class="profile-picture" aria-hidden="true">I<img src="/_/people/${publicId('v-ion')}/picture"`);
    const mark = visitorMarks(`answer-${first.id}`, publicId('v-ana')).open;
    expect(html).toContain(mark);
    expect(showWho(html, { levels: [], now: new Date(), profile: publicId('v-ion') })).not.toContain('action="/_/answer"');
    expect(showWho(html, { levels: [], now: new Date(), profile: publicId('v-ana') })).toContain('action="/_/answer"');
    // Pressed again, it is no longer the answer.
    await forms.fetch(form('/answer', { comment: second.id }), '2.2.2.2');
    expect((await store.conversation('community', 'oil'))?.answer).toBeUndefined();
    // A moderator's answer is checked: a comment shown under this entry.
    await expect(store.setConversation('community', 'oil', { answer: 'nobody' })).rejects.toThrow('the answer');
  });
});

describe('following', () => {
  test('is a conversation, a category or the whole community', () => {
    expect(cleanFollow('community')).toBe('community');
    expect(cleanFollow('entry:community/oil')).toBe('entry:community/oil');
    expect(cleanFollow('category:community/questions')).toBe('category:community/questions');
    expect(cleanFollow('entry:../x')).toBeNull();
  });
});
