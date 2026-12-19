/**
 * The sections of My account (ADR 0089 d6, step 3): after the account
 * itself, the shop's orders and one section for each extension that shows
 * one, each a title and rows the site draws, asked by the visitor's id.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanAccountRows, EXTENSION_FORMAT, EXTENSION_FORMAT_4, parseExtension } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-account-sections-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

const CODE = `export const actions = {
  mine: async (input) => {
    if (input.language === 'fails') throw new Error('down');
    return {
      rows: [
        { title: 'Pottery for beginners', state: 'Lesson 3 of 8', progress: 37.6, href: '/courses/pottery/' },
        { title: '<b>Glazes</b>', state: 'Finished', progress: 100, href: 'https://evil.example/' },
        { title: '', state: 'no title' },
        { title: 'Kiln safety', progress: 400, href: '//evil.example/' },
      ],
      empty: 'No course yet.',
      colour: 'red',
    };
  },
  slow: async () => new Promise(() => {}),
};`;

const manifest = (name: string, action = 'mine') => ({
  name,
  displayName: name === 'courses' ? 'Courses' : 'Slow',
  version: '1.0.0',
  uses: ['members'],
  actions: [{ name: action, label: 'Mine', uses: ['members'] }],
  answers: [{ question: 'account.section', action, title: 'My courses' }],
  messages: { ro: { 'My courses': 'Cursurile mele' } },
});

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

describe('a section, declared and answered', () => {
  test('the fifth format answers account.section with a title, from an action that reads members', () => {
    const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT, manifest: manifest('courses'), code: CODE });
    expect(problems).toEqual([]);
    expect(pkg!.manifest.answers).toEqual([{ question: 'account.section', action: 'mine', methods: [], title: 'My courses' }]);
    expect(parseExtension({ format: EXTENSION_FORMAT_4, manifest: manifest('courses'), code: CODE }).problems.join()).toContain('("account.section")');
    const untitled = parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest('courses'), answers: [{ question: 'account.section', action: 'mine' }] }, code: CODE }).problems;
    expect(untitled).toContain('answering account.section, it names the section in "title" ("My courses")');
    const blind = parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest('courses'), actions: [{ name: 'mine', label: 'Mine' }] }, code: CODE }).problems;
    expect(blind).toContain('answering account.section runs "mine", which reads a visitor: it declares that it uses "members"');
  });

  test('its rows are words, a bar and a link on this site, and nothing else', () => {
    const { rows, empty } = cleanAccountRows({ rows: [{ title: ' A  b ', state: 'x', progress: 37.6, href: '/a/' }, { title: 'B', progress: -5, href: '//x' }, { title: 'C', href: 'javascript:alert(1)' }, { state: 'no title' }, 'nope'], empty: 'None.' });
    expect(rows).toEqual([
      { title: 'A b', state: 'x', progress: 38, href: '/a/' },
      { title: 'B', state: '', progress: 0, href: '' },
      { title: 'C', state: '', progress: null, href: '' },
    ]);
    expect(empty).toBe('None.');
    expect(cleanAccountRows('nope')).toEqual({ rows: [], empty: '' });
    expect(cleanAccountRows({ rows: Array.from({ length: 80 }, (_, i) => ({ title: `R${i}` })) }).rows).toHaveLength(50);
  });
});

describe('My account', () => {
  test('shows the shop\'s orders and each extension\'s section, drawn by the site; one that fails or is late is left out', async () => {
    const store = await site('sections');
    const host = extensionHost(store);
    for (const [name, action] of [['courses', 'mine'], ['slow', 'slow']] as const) {
      const pkg = JSON.stringify({ format: EXTENSION_FORMAT, manifest: manifest(name, action), code: CODE });
      await host.install(pkg, (await host.offer(pkg)).sha256);
    }
    host.close();
    const sent: Mail[] = [];
    const logged: string[] = [];
    const runtime = startRuntime(store, { listen: false, log: (line) => void logged.push(line), mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open' });
    let cookie = '';
    const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
      const response = await runtime.fetch(
        new Request(`https://example.com${path}`, { method, headers: { ...(method === 'POST' ? { origin: 'https://example.com' } : {}), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }),
      );
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0] as string;
      return response;
    };
    try {
      await go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /\/_\/account\/link\?k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      await go('POST', '/_/account/link', { k });
      const started = Date.now();
      const mine = await (await go('GET', '/_/account')).text();
      // The slow one is waited for two seconds at most.
      expect(Date.now() - started).toBeLessThan(5000);
      expect(mine).toContain('data-account-section="courses/section"');
      expect(mine).toContain('<h2>My courses</h2>');
      expect(mine).toContain('<a href="/courses/pottery/">Pottery for beginners</a> · <span class="account-state">Lesson 3 of 8</span> <progress class="account-progress" max="100" value="38">');
      expect(mine).toContain('&lt;b&gt;Glazes&lt;/b&gt;');
      expect(mine).not.toContain('evil.example');
      expect(mine).toContain('value="100"');
      expect(mine).not.toContain('slow/section');
      expect(logged.some((line) => line.includes('Slow did not answer account.section'))).toBe(true);
      // Its place is after the account itself and before the password.
      expect(mine.indexOf('My courses')).toBeGreaterThan(mine.indexOf('Hello, Ana'));
      expect(mine.indexOf('My courses')).toBeLessThan(mine.indexOf('Change the password'));
      // The shop is off: no orders section.
      expect(mine).not.toContain('data-my-orders');
    } finally {
      await store.close();
    }
  }, 15000);
});
