/**
 * Conversations, step 7 (ADR 0120 d7, d8): with an extension that answers
 * (the AI extension), a post that looks wrong is held with the reason shown
 * to the moderator, a question about to be posted is shown those already
 * answered, and a long conversation gets a summary a moderator approves.
 * And a page with a conversation hears new replies without being reloaded.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ContentType, EXTENSION_FORMAT, extensionAsks, parseExtension, postsType } from '../src/core/index.ts';
import { conversationSummaries, moderate, moderation, SUMMARY_EVERY, SUMMARY_FROM } from '../src/site/conversations.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { type CommentWriter, startForms } from '../src/site/forms.ts';
import { liveComments } from '../src/site/live.ts';
import { MIGRATIONS } from '../src/site/migrations.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { needsSiteScript, SITE_SCRIPT } from '../src/site/site-script.ts';
import { CHECKER, Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-talk-ai-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const SITE = 'https://example.com';

const COMMUNITY: Partial<ContentType> = { id: 'community', name: 'Community', singular: 'Conversation', path: 'community', dated: true, comments: true, commentsBy: 'signed', topics: true };

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: SITE, forms: '', types: [COMMUNITY, { ...postsType(), comments: true }] });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  return store;
}

const ana: CommentWriter = { id: 'v-ana', name: 'Ana', email: 'ana@example.org', levels: [] };
const form = (path: string, fields: Record<string, string>) =>
  new Request(`http://forms.local${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE }, body: new URLSearchParams({ back: '/', ...fields }).toString() });

/** An extension that answers as the AI extension does, without a model. */
const CODE = `export const actions = {
  check: async (input) => input.words.includes('idiot') ? { answer: 'hold', reason: 'It insults someone.' } : input.words.includes('casino') ? { answer: 'spam', reason: 'It sells something.' } : input.words.includes('weird') ? { answer: 'maybe' } : 'none',
  similar: async (input) => ({ similar: input.questions.filter((q) => q.title.toLowerCase().includes('oak')).map((q) => q.id).concat(['not-given']) }),
  summary: async (input) => ({ summary: 'They agree: ' + input.comments.length + ' comments, ' + input.comments.filter((c) => c.answer).length + ' answer.' }),
};`;
const AI = {
  name: 'thinker',
  displayName: 'Thinker',
  version: '1.0.0',
  actions: [
    { name: 'check', label: 'Check' },
    { name: 'similar', label: 'Similar' },
    { name: 'summary', label: 'Summary' },
  ],
  answers: [
    { question: 'comment.check', action: 'check' },
    { question: 'conversation.similar', action: 'similar' },
    { question: 'conversation.summary', action: 'summary' },
  ],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest: AI, code: CODE });

describe('the questions about conversations', () => {
  test('are declared and shown before installing; a database is brought forward by a step that changes nothing', async () => {
    const { pkg, problems } = parseExtension(JSON.parse(PACKAGE));
    expect(problems).toEqual([]);
    expect(extensionAsks(pkg!.manifest).answers).toEqual(['comment.check', 'conversation.similar', 'conversation.summary']);
    const step = MIGRATIONS.find((m) => m.to === 17);
    expect(step?.what).toContain('ADR 0120 d7');
    await step?.up(undefined as never, undefined as never);
  });
});

describe('a post an extension flags', () => {
  test('waits with its reason shown to the moderator, even from a trusted writer; nothing to say leaves it to the site', async () => {
    const store = await site('flag');
    await store.savePost({ slug: 'oak', title: 'On oak', date: '2026-11-01', blocks: [] });
    await store.publishPost('oak');
    const said: string[] = [];
    const host = extensionHost(store, { log: (l) => said.push(l) });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    const mails: string[] = [];
    const forms = startForms(store, { listen: false, log: () => {}, ask: host.ask, mailer: async (m) => void mails.push(m.text), to: 'owner@example.com' });
    const send = (name: string, words: string, n: number) => forms.fetch(form('/comment', { back: '/blog/oak/', type: 'posts', entry: 'oak', name, email: `${name.toLowerCase()}@example.org`, comment: words, consent: 'yes', website: '' }), `10.0.0.${n}`);
    try {
      await send('Ana', 'Lovely grain.', 1);
      const first = (await store.comments())[0]!;
      expect(first.approved).toBe(false);
      await store.approveComment(first.id);
      // Ana is trusted now; "none" leaves it so, and her next is shown at once.
      await send('Ana', 'More grain.', 2);
      expect((await store.comments()).find((c) => c.body === 'More grain.')?.approved).toBe(true);
      // Held, though trusted, with the reason beside it.
      await send('Ana', 'You idiot.', 3);
      const held = (await store.comments()).find((c) => c.body === 'You idiot.')!;
      expect(held.approved).toBe(false);
      expect((await store.reports())[held.id]).toEqual({ count: 1, reasons: ['Thinker: It insults someone.'] });
      expect(mails.at(-1)).toContain('Thinker: It insults someone.');
      // Spam is kept apart with its reason too.
      await send('Bot', 'Best casino.', 4);
      const spam = (await store.comments()).find((c) => c.name === 'Bot')!;
      expect(spam.spam).toBe(true);
      expect((await store.reports())[spam.id]?.reasons).toEqual(['Thinker: It sells something.']);
      // An answer the question does not take is said, and gone around.
      await send('Ana', 'A weird one.', 5);
      expect(said.some((l) => l.includes('did not answer comment.check') && l.includes('"maybe"'))).toBe(true);
      // Approved by the moderator, the flag is gone.
      await store.approveComment(held.id);
      expect((await store.reports())[held.id]).toBeUndefined();
      expect(CHECKER).toBe('@check');
    } finally {
      forms.stop();
      host.close();
    }
  });
});

describe('a question about to be posted', () => {
  test('is shown those already answered that ask the same, and posted when the visitor goes on', async () => {
    const store = await site('similar');
    // A question already answered, and one not answered.
    for (const [slug, title, answered] of [['oiling-oak', 'Oiling oak floors', true], ['oak-stain', 'Staining oak', false], ['pine', 'Pine or fir?', true]] as const) {
      await store.saveEntry('community', { slug, title, date: '2026-11-01', blocks: [] });
      await store.publishEntry('community', slug);
      await store.startConversation({ type: 'community', slug, visitor: 'v-ion', name: 'Ion', question: true });
      const reply = await store.addComment({ type: 'community', entry: slug, name: 'Maria', email: 'maria@example.org', body: 'Linseed, twice a year.', consent: 'x' }, new Date(), 'approve');
      if (answered) await store.setConversation('community', slug, { answer: reply.id });
    }
    const host = extensionHost(store, { log: () => {} });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    const asked: { questions: { id: string }[] }[] = [];
    const forms = startForms(store, {
      listen: false,
      log: () => {},
      visitor: async () => ana,
      ask: host.ask,
      similar: async (input) => (asked.push(input), host.similar(input)),
      page: async (_language, title, inside) => new Response(`<h1>${title}</h1>${inside}`, { headers: { 'content-type': 'text/html' } }),
    });
    const fields = { type: 'community', title: 'How often do I oil oak?', text: 'Which oil?', consent: 'yes', question: 'yes' };
    try {
      const shown = await forms.fetch(form('/topic', fields), '1.1.1.1');
      const html = await shown.text();
      expect(shown.status).toBe(200);
      expect(html).toContain('Already answered?');
      expect(html).toContain('href="/community/oiling-oak/"');
      // Only the questions answered are given; an id the extension invents is left out.
      expect(asked[0]?.questions.map((q) => q.id).sort()).toEqual(['oiling-oak', 'pine']);
      expect(html).not.toContain('oak-stain');
      expect(html).toContain('name="seen" value="yes"');
      expect(await store.waitingTopics()).toEqual([]);
      // Going on posts it, without asking again.
      const again = await forms.fetch(form('/topic', { ...fields, seen: 'yes' }), '1.1.1.2');
      expect(again.status).toBe(303);
      expect((await store.waitingTopics()).map((t) => t.title)).toEqual(['How often do I oil oak?']);
      expect(asked).toHaveLength(1);
      // A topic that is not a question is not held up.
      await forms.fetch(form('/topic', { ...fields, title: 'Oak is great', question: '' }), '1.1.1.3');
      expect(asked).toHaveLength(1);
    } finally {
      forms.stop();
      host.close();
    }
  });
});

describe('a long conversation', () => {
  test('gets a summary that waits for a moderator, is shown at the top once approved, and is written again after more', async () => {
    const store = await site('summary');
    await store.savePost({ slug: 'oak', title: 'On oak', date: '2026-11-01', blocks: [] });
    await store.publishPost('oak');
    const host = extensionHost(store, { log: () => {} });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    const unheard = conversationSummaries(store, { answers: () => host.answers('conversation.summary'), summarize: host.summarize, log: () => {} });
    const settle = async () => {
      for (let i = 0; i < 50 && !(await store.conversationSummaries()).some((s) => s.waiting); i++) await Bun.sleep(40);
    };
    try {
      for (let n = 1; n < SUMMARY_FROM; n++) await store.addComment({ type: 'posts', entry: 'oak', name: `W${n}`, email: `w${n}@example.org`, body: `Point ${n}.`, consent: 'x' }, new Date(), 'approve');
      await Bun.sleep(100);
      expect(await store.conversationSummaries()).toEqual([]);
      await store.addComment({ type: 'posts', entry: 'oak', name: 'Last', email: 'last@example.org', body: 'And mine.', consent: 'x' }, new Date(), 'approve');
      await settle();
      const [waiting] = await store.conversationSummaries();
      expect(waiting).toMatchObject({ type: 'posts', slug: 'oak', language: '', shown: '', waiting: `They agree: ${SUMMARY_FROM} comments, 0 answer.`, by: 'Thinker', count: SUMMARY_FROM });
      // Nothing is shown until a moderator says so; the admin bar counts it.
      expect((await store.conversations())['posts/oak']?.summaries).toBeUndefined();
      expect((await store.waiting(false)).comments).toBe(1);
      expect(((await moderation(store)).summaries as { title: string }[])[0]?.title).toBe('On oak');
      await moderate(store, { do: 'summaryShow', type: 'posts', entry: 'oak', language: '', text: 'Most say: oil it.' });
      expect((await store.conversations())['posts/oak']?.summaries).toEqual({ '': 'Most say: oil it.' });
      const page = String((await import('../src/site/export.ts').then((m) => m.publishedSite(store, true))).get('blog/oak/index.html'));
      expect(page).toContain('class="comment-summary"');
      expect(page).toContain('Most say: oil it.');
      // More replies, but not enough: no new one; then enough.
      for (let n = 1; n < SUMMARY_EVERY; n++) await store.addComment({ type: 'posts', entry: 'oak', name: `M${n}`, email: `m${n}@example.org`, body: `More ${n}.`, consent: 'x' }, new Date(), 'approve');
      await Bun.sleep(100);
      expect((await store.conversationSummaries())[0]?.waiting).toBe('');
      await store.addComment({ type: 'posts', entry: 'oak', name: 'M10', email: 'm10@example.org', body: 'More 10.', consent: 'x' }, new Date(), 'approve');
      await settle();
      expect((await store.conversationSummaries())[0]).toMatchObject({ shown: 'Most say: oil it.', waiting: `They agree: ${SUMMARY_FROM + SUMMARY_EVERY} comments, 0 answer.` });
      // Dropped, the shown one stays; taken off, there is none.
      await moderate(store, { do: 'summaryDrop', type: 'posts', entry: 'oak', language: '' });
      expect((await store.conversations())['posts/oak']?.summaries).toEqual({ '': 'Most say: oil it.' });
      await moderate(store, { do: 'summaryHide', type: 'posts', entry: 'oak', language: '' });
      expect((await store.conversations())['posts/oak']?.summaries).toBeUndefined();
      await expect(moderate(store, { do: 'summaryShow', type: 'posts', entry: 'nope', language: '', text: 'x' })).rejects.toThrow('no such summary');
    } finally {
      unheard();
      host.close();
    }
  });
});

describe('live replies', () => {
  test('a served page listens, and the site script is linked for it; a static one does not', async () => {
    const store = await site('live-page');
    await store.savePost({ slug: 'oak', title: 'On oak', date: '2026-11-01', blocks: [] });
    await store.publishPost('oak');
    const { publishedSite } = await import('../src/site/export.ts');
    const served = String((await publishedSite(store, true)).get('blog/oak/index.html'));
    expect(served).toContain('data-live="/_/live?e=posts/oak&amp;n=0"');
    expect(served).toContain('src="/assets/site.js"');
    const exported = String((await publishedSite(store, false)).get('blog/oak/index.html'));
    expect(exported).not.toContain('data-live');
    expect(needsSiteScript('<div data-live="/_/live?e=a/b&n=0">')).toBe(true);
    expect(SITE_SCRIPT).toContain('new EventSource(');
  });

  test('the stream says how many are shown once a comment is, and only for an entry that takes comments', async () => {
    const store = await site('live');
    await store.savePost({ slug: 'oak', title: 'On oak', date: '2026-11-01', blocks: [] });
    await store.publishPost('oak');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const decoder = new TextDecoder();
    try {
      expect((await runtime.fetch(new Request(`${SITE}/_/live?e=posts/nope&n=0`))).status).toBe(204);
      expect((await runtime.fetch(new Request(`${SITE}/_/live?e=Posts/<x>&n=0`))).status).toBe(400);
      const stop = new AbortController();
      const answer = await runtime.fetch(new Request(`${SITE}/_/live?e=posts/oak&n=0`, { signal: stop.signal }));
      expect(answer.headers.get('content-type')).toContain('text/event-stream');
      const reader = answer.body!.getReader();
      expect(decoder.decode((await reader.read()).value)).toContain('retry: ');
      await store.addComment({ type: 'posts', entry: 'oak', name: 'Ana', email: 'ana@example.org', body: 'Lovely.', consent: 'x' }, new Date(), 'approve');
      const told = await Promise.race([reader.read().then((r) => decoder.decode(r.value)), Bun.sleep(8000).then(() => 'nothing')]);
      expect(told).toBe('event: comments\ndata: 1\n\n');
      // The page the script then fetches has it.
      expect(await (await runtime.fetch(new Request(`${SITE}/blog/oak/`))).text()).toContain('Lovely.');
      stop.abort();
      await reader.cancel();
    } finally {
      runtime.stop();
    }
  }, 20_000);

  test('a page that listens after a comment was shown is told at once; one address may not hold too many', async () => {
    let shown = 3;
    const live = liveComments({ version: async () => 'v1', built: async () => {}, counts: async () => new Map([['posts/oak', shown]]), open: async () => true });
    const decoder = new TextDecoder();
    try {
      const answer = await live.answer(new Request(`${SITE}/_/live`), new URL(`${SITE}/_/live?e=posts/oak&n=1`), '9.9.9.9');
      const reader = answer.body!.getReader();
      let text = '';
      while (!text.includes('event: comments')) text += decoder.decode((await reader.read()).value);
      expect(text).toContain('data: 3');
      expect(live.size()).toBe(1);
      await reader.cancel();
      expect(live.size()).toBe(0);
      shown = 0;
      const many = await Promise.all(Array.from({ length: 21 }, () => live.answer(new Request(`${SITE}/_/live`), new URL(`${SITE}/_/live?e=posts/oak&n=0`), '8.8.8.8')));
      expect(many.filter((r) => r.status === 204)).toHaveLength(1);
      expect((await live.answer(new Request(`${SITE}/_/live`, { method: 'POST' }), new URL(`${SITE}/_/live?e=posts/oak`), '1.1.1.1')).status).toBe(405);
    } finally {
      live.stop();
    }
  });
});
