/**
 * What the program gained for the newsletter (ADR 0115): an entry's title and
 * words in a message to an address a visitor gave (d2), where the reader
 * leaves said in the message and its headers (d3), and a screen in the
 * People group (d4).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, blocksMailText, EXTENSION_FORMAT, parseExtension } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { type Mail, mailText } from '../src/site/mail.ts';
import { mailSchema, openMailQueue } from '../src/site/mail-queue.ts';
import { MIGRATIONS } from '../src/site/migrations.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-newsletter-host-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `export const actions = {
  join: async () => ({ page: { title: 'Check your inbox', blocks: [] } }),
  send: async (input, host) => {
    const [issue] = await host.entries('issue');
    try {
      await host.mail.send(input.query.to, 'issue', { entry: issue.type + '/' + issue.slug, link: issue.address, unsubscribe: '/_/x/letters/leave?s=1&k=abc', name: 'Ana' });
      return 'sent';
    } catch (error) {
      return error.message;
    }
  },
  other: async (input, host) => {
    try {
      await host.mail.send(input.query.to, 'issue', { entry: input.query.entry, unsubscribe: input.query.leave });
      return 'sent';
    } catch (error) {
      return error.message;
    }
  },
  leave: async (input) => (input.method === 'POST' ? 'left:' + input.body : 'page'),
};`;

const manifest = {
  name: 'letters',
  displayName: 'Letters',
  version: '1.0.0',
  uses: ['mail', 'published'],
  collections: [{ name: 'subscribers', label: 'Subscribers', fields: [{ key: 'email', label: 'E-mail', kind: 'text' }] }],
  actions: [
    { name: 'join', label: 'Join' },
    { name: 'send', label: 'Send', uses: ['mail', 'published'] },
    { name: 'other', label: 'Other', uses: ['mail', 'published'] },
    { name: 'leave', label: 'Leave' },
  ],
  types: [{ trait: 'issue', name: 'Newsletter', singular: 'Issue', dated: true, fields: [{ key: 'keep', label: 'Publish only', kind: 'yesno' }] }],
  routes: [
    { path: 'join', action: 'join', methods: ['POST'] },
    { path: 'send', action: 'send', methods: ['GET'] },
    { path: 'other', action: 'other', methods: ['GET'] },
    { path: 'leave', action: 'leave', methods: ['GET', 'POST'] },
  ],
  blocks: [{ name: 'join', label: 'Sign up', group: 'forms', route: 'join', fields: [{ key: 'email', label: 'E-mail', kind: 'email', required: true }] }],
  mails: [{ name: 'issue', subject: '{title}', text: 'Hello {name},\n\n{text}\n\nOn the site: {link}\nLeave: {unsubscribe}' }],
  views: [{ spec: 'uhlaka.view/1', id: 'subscribers', title: 'Subscribers', place: 'people', type: 'list', collection: 'subscribers', fields: ['email'] }],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

const id = () => `b_${Math.random().toString(36).slice(2, 10)}`;
const para = (children: { text: string; href?: string }[]) => ({ type: 'paragraph', children });

describe('an entry as the text of an e-mail', () => {
  test('paragraphs apart, headings, lists, links with their address; hidden blocks and code left out', () => {
    const blocks = [
      { id: id(), type: 'text', content: { body: [{ type: 'heading', level: 2, children: [{ text: 'News' }] }, para([{ text: 'Read ' }, { text: 'the guide', href: '/guide/' }, { text: '.' }]), { type: 'list', ordered: false, items: [[{ text: 'one' }], [{ text: 'two' }]] }] } },
      { id: id(), type: 'text', who: { people: 'signed' }, content: { body: [para([{ text: 'Members only.' }])] } },
      { id: id(), type: 'image', content: { image: { src: '/media/a.jpg', alt: 'A clay bowl' } } },
    ] as unknown as Block[];
    expect(blocksMailText(blocks, 'https://example.com')).toBe('News\n\nRead the guide (https://example.com/guide/).\n\n- one\n- two\n\n[A clay bowl]');
    expect(blocksMailText(blocks, 'https://example.com', 12)).toBe('News\n\nRead…');
  });

  test('the headers that let a mail program unsubscribe, only for an https address', () => {
    const mail: Mail = { from: 'site@example.com', to: 'ana@example.com', subject: 'News', text: 'Hi', unsubscribe: 'https://example.com/_/x/letters/leave?s=1&k=abc' };
    const raw = mailText(mail);
    expect(raw).toContain('\r\nList-Unsubscribe: <https://example.com/_/x/letters/leave?s=1&k=abc>\r\n');
    expect(raw).toContain('\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n');
    expect(mailText({ ...mail, unsubscribe: 'http://example.com/x' })).not.toContain('List-Unsubscribe');
    expect(mailText({ ...mail, unsubscribe: 'https://example.com/x>\r\nBcc: a@b.c' })).not.toContain('List-Unsubscribe');
  });

  test('a screen in the People group', () => {
    const parsed = parseExtension(JSON.parse(PACKAGE));
    expect(parsed.problems).toEqual([]);
    expect(parsed.pkg!.manifest.views[0]).toMatchObject({ place: 'people', type: 'list' });
  });

  test('a queue made before keeps working: the step adds the column, and running it again does nothing', async () => {
    const store = await Store.open(join(dir, 'old-queue.db'));
    const db = store.database();
    await db.make([mailSchema('sqlite')[0]!.replace(", unsubscribe TEXT NOT NULL DEFAULT ''", '')]);
    expect(await store.hasColumn('mail_queue', 'unsubscribe')).toBe(false);
    const step = MIGRATIONS.find((m) => m.to === 11)!;
    await step.up(db, store);
    await step.up(db, store);
    expect(await store.hasColumn('mail_queue', 'unsubscribe')).toBe(true);
    const sent: Mail[] = [];
    const queue = await openMailQueue(store, { mailer: async (m) => void sent.push(m), from: 'site@example.com' }, () => {});
    await queue.queue('ana@example.com', 'x', { subject: 'S', text: 'T' });
    await queue.send(new Date(Date.now() + 1000));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.unsubscribe).toBeUndefined();
  });
});

describe('an issue sent to an address given', () => {
  test("its title and words in the message, where to leave in the text and the headers; another's entry refused", async () => {
    const store = await Store.open(join(dir, 'issue.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Studio', url: 'https://example.com', language: 'en', languages: [] });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const host = extensionHost(store);
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await host.enable('letters', true);
    host.close();
    const type = (await store.site()).types.find((t) => t.trait === 'letters/issue')!;
    await store.saveEntry(type.id, { title: 'December news', date: '2026-12-05', blocks: [{ id: id(), type: 'text', content: { body: [para([{ text: 'The kiln is fixed.' }])] } }] });
    await store.publishEntry(type.id, 'december-news');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (m: Mail) => void sent.push(m), from: 'site@example.com' });
    const send = (method: string, path: string, fields?: Record<string, string>) =>
      runtime.fetch(new Request(`https://example.com${path}`, { method, headers: fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}, body: fields ? new URLSearchParams(fields).toString() : undefined, redirect: 'manual' }));
    try {
      expect((await send('POST', '/_/x/letters/join', { block: 'join', back: '/', email: 'ana@example.com' })).status).toBe(200);
      expect(await (await send('GET', '/_/x/letters/send?to=ana@example.com')).text()).toBe('sent');
      // Sent by the site's clock, with neither visitor accounts nor the shop on.
      await runtime.chores(new Date(Date.now() + 1000));
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ to: 'ana@example.com', subject: 'December news', unsubscribe: 'https://example.com/_/x/letters/leave?s=1&k=abc' });
      expect(sent[0]!.text).toBe(`Hello Ana,\n\nThe kiln is fixed.\n\nOn the site: https://example.com/${type.path}/december-news/\nLeave: https://example.com/_/x/letters/leave?s=1&k=abc`);

      // Only its own types' entries, published; where to leave is a page of the site.
      expect(await (await send('GET', '/_/x/letters/other?to=ana@example.com&entry=posts/a-post')).text()).toBe('"posts/a-post" is not an entry of one of its types');
      expect(await (await send('GET', `/_/x/letters/other?to=ana@example.com&entry=${type.id}/nothing`)).text()).toBe(`"${type.id}/nothing" is not published`);
      expect(await (await send('GET', `/_/x/letters/other?to=ana@example.com&entry=${type.id}/december-news&leave=https://example.com/x`)).text()).toBe('where a reader leaves is a page of the site (/…)');

      // An entry not for everyone: its title, and no words.
      await store.setAudience('entry', `${type.id}/december-news`, { who: 'signed' });
      expect(await (await send('GET', '/_/x/letters/send?to=ana@example.com')).text()).toBe('sent');
      const more: Mail[] = [];
      await (await openMailQueue(store, { mailer: async (m) => void more.push(m), from: 'site@example.com' }, () => {})).send(new Date(Date.now() + 1000));
      expect(more[0]!.text).toStartWith('Hello Ana,\n\n\n\nOn the site:');

      // A mail program's one-click post reaches the route as it is.
      expect(await (await send('POST', '/_/x/letters/leave?s=1&k=abc', { 'List-Unsubscribe': 'One-Click' })).text()).toBe('left:List-Unsubscribe=One-Click');
    } finally {
      runtime.stop();
    }
  });
});
