/**
 * What depends on the visitor (ADR 0089 step 5): parts of an entry and blocks
 * an extension fills for the visitor signed in, put in by the runtime in the
 * answer to them alone; and "Who sees it" given to an extension, which says
 * for each visitor and entry whether they may see it ("those enrolled").
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audienceFromWord, audienceWord, EXTENSION_FORMAT, mayView, normalizeAudience, parseExtension, visitorMark, visitorMarkOf, VISITOR_MARKS } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import { fillVisitorParts } from '../src/site/visitor-parts.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-visitor-parts-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `export const actions = {
  progress: async (input) => ({ rows: [{ title: 'Your progress on ' + input.entry, progress: 40 }] }),
  mine: async (input) => ({ rows: [{ title: 'Pottery', state: 'Lesson 2 of 5', href: '/courses/pottery/' }], who: input.visitor }),
  enrolled: async (input) => ({ allowed: input.entry === 'clay' }),
};`;

const manifest = {
  name: 'courses',
  displayName: 'Courses',
  version: '1.0.0',
  uses: ['members'],
  actions: [
    { name: 'progress', label: 'Progress', uses: ['members'] },
    { name: 'mine', label: 'Mine', uses: ['members'] },
    { name: 'enrolled', label: 'Enrolled', uses: ['members'] },
  ],
  types: [
    { trait: 'course', name: 'Courses', singular: 'Course' },
    { trait: 'lesson', name: 'Lessons', singular: 'Lesson', parts: [{ id: 'progress', label: 'Your progress', shows: 'visitor', action: 'progress' }] },
  ],
  blocks: [{ name: 'mine', label: 'Courses of this visitor', group: 'lists', shows: 'visitor', action: 'mine' }],
  answers: [{ question: 'access.check', action: 'enrolled', title: 'Those enrolled in this course' }],
  messages: { ro: { 'Those enrolled in this course': 'Cei înscriși la acest curs' } },
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

describe('the manifest', () => {
  test('a part or a block for the visitor names an action that reads members; access.check names its choice', () => {
    const { pkg, problems } = parseExtension(JSON.parse(PACKAGE));
    expect(problems).toEqual([]);
    expect(pkg!.manifest.types[1]!.parts).toEqual([{ id: 'progress', label: 'Your progress', shows: 'visitor', field: '', place: 'after', action: 'progress' }]);
    expect(pkg!.manifest.blocks[0]).toMatchObject({ name: 'mine', visitor: 'mine', route: '' });
    expect(pkg!.manifest.answers).toEqual([{ question: 'access.check', action: 'enrolled', methods: [], title: 'Those enrolled in this course' }]);
    const blind = { ...manifest, actions: manifest.actions.map((a) => ({ name: a.name, label: a.label })) };
    const said = parseExtension({ format: EXTENSION_FORMAT, manifest: blind, code: CODE }).problems.join('\n');
    expect(said).toContain('types.lesson.parts: a part for the visitor has an id and one of its actions, which uses "members" ("progress")');
    expect(said).toContain('the block "mine" is for the visitor: it names one of its actions, which uses "members" ("mine")');
    expect(said).toContain('answering access.check runs "enrolled", which reads a visitor');
    const untitled = parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest, answers: [{ question: 'access.check', action: 'enrolled' }] }, code: CODE }).problems;
    expect(untitled).toContain('answering access.check, it names the choice of "Who sees it" in "title" ("Those enrolled in this course")');
    const groupless = parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest, blocks: [{ ...manifest.blocks[0], group: 'nowhere' }] }, code: CODE }).problems.join();
    expect(groupless).toContain('the block "mine" names its group');
  });
});

describe('an audience and a mark', () => {
  test('an extension\'s audience names it, and carries the entry it is asked about in a built page', () => {
    expect(normalizeAudience({ who: 'extension', extension: 'courses', entry: 'x/y' })).toEqual({ who: 'extension', extension: 'courses' });
    expect(normalizeAudience({ who: 'extension', extension: 'Not a name' })).toBeNull();
    const word = audienceWord({ who: 'extension', extension: 'courses', entry: 'lessons/clay' });
    expect(word).toBe('extension:courses lessons/clay');
    expect(audienceFromWord(word)).toEqual({ who: 'extension', extension: 'courses', entry: 'lessons/clay' });
    expect(audienceFromWord('extension:courses')).toEqual({ who: 'extension', extension: 'courses' });
    expect(audienceFromWord('extension:courses ../x')).toEqual({ who: 'extension', extension: 'courses' });
    expect(mayView({ who: 'extension', extension: 'courses' }, ['gold'])).toBe(false);
  });

  test('a mark says the extension, the part or block, and the entry; one that is not well made is left alone', async () => {
    const mark = visitorMark('courses', 'part:progress', 'lessons/clay');
    expect(visitorMarkOf(mark)).toEqual({ extension: 'courses', what: 'part:progress', entry: 'lessons/clay' });
    expect(visitorMarkOf(visitorMark('courses', 'block:mine'))).toEqual({ extension: 'courses', what: 'block:mine', entry: '' });
    expect(visitorMarkOf('<!--uhlaka:visitor courses/other:x ->')).toBeNull();
    const html = `<p>${mark}</p><p>${mark}</p><p>${visitorMark('courses', 'block:mine')}</p>`;
    const asked: string[] = [];
    const filled = await fillVisitorParts(
      html,
      async (extension, what, entry) => {
        asked.push(`${extension} ${what} ${entry}`);
        if (what === 'block:mine') throw new Error('down');
        return { id: `${extension}/${what}`, title: 'Your progress', rows: [{ title: '<i>x</i>', state: '', progress: 40, href: '' }], empty: '' };
      },
      'Nothing.',
    );
    // Asked once for the same mark, drawn in both places; one that fails is drawn as nothing.
    expect(asked.sort()).toEqual(['courses block:mine ', 'courses part:progress lessons/clay']);
    expect(filled.match(/data-visitor-part/g)).toHaveLength(2);
    expect(filled).toContain('<span>&lt;i&gt;x&lt;/i&gt;</span> <progress class="account-progress" max="100" value="40">');
    expect(filled).not.toMatch(VISITOR_MARKS);
  });
});

describe('a site', () => {
  test('fills what is for the visitor only for them, and asks the extension who may see an entry', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
    const host = extensionHost(store);
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await host.enable('courses', true);
    host.close();
    const lessons = (await store.site()).types.find((t) => t.trait === 'courses/lesson')!;
    expect(lessons.parts).toEqual([{ id: 'progress', label: 'Your progress', shows: 'visitor', field: '', place: 'after', trait: 'courses/lesson' }]);
    await store.savePage({ slug: '', title: 'Home', blocks: [{ id: 'b_mine', type: 'extension', content: { block: 'courses/mine', title: 'My courses', intro: '' } }] });
    await store.publish('');
    for (const slug of ['clay', 'wheel', 'open']) {
      await store.saveEntry(lessons.id, { slug, title: slug, blocks: [] });
      await store.publishEntry(lessons.id, slug);
    }
    await store.setVisitorSettings({ on: true, signup: 'open' });
    for (const slug of ['clay', 'wheel']) await store.setAudience('entry', `${lessons.id}/${slug}`, { who: 'extension', extension: 'courses' });
    // Only on what has one of its traits, while it answers.
    await expect(store.setAudience('page', 'about', { who: 'extension', extension: 'courses' })).rejects.toThrow();
    await expect(store.setAudience('type', lessons.id, { who: 'extension', extension: 'forum' })).rejects.toThrow('"forum" decides who sees only entries of the types it brought');

    const sent: Mail[] = [];
    const logged: string[] = [];
    const runtime = startRuntime(store, { listen: false, log: (line) => void logged.push(line), mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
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
      // Nobody signed in: the marks are taken out, and nothing is asked.
      const anonymous = await go('GET', `/${lessons.path}/open/`);
      const page = await anonymous.text();
      expect(page).not.toContain('uhlaka:visitor');
      expect(page).toContain('class="b visitor-part"');
      expect(page).not.toContain('data-visitor-part');
      expect((await go('GET', `/${lessons.path}/clay/`)).status).toBe(403);

      await go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /\/_\/account\/link\?k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      await go('POST', '/_/account/link', { k });

      const mine = await go('GET', `/${lessons.path}/open/`);
      expect(mine.headers.get('cache-control')).toBe('private, no-store');
      const html = await mine.text();
      expect(html).toContain('data-account-section="courses/part:progress" data-visitor-part><h2>Your progress</h2>');
      expect(html).toContain('Your progress on open');
      const home = await (await go('GET', '/')).text();
      expect(home).toContain('<a href="/courses/pottery/">Pottery</a> · <span class="account-state">Lesson 2 of 5</span>');
      // The extension lets her see the clay lesson, not the wheel.
      const clay = await go('GET', `/${lessons.path}/clay/`);
      expect(clay.status).toBe(200);
      const wheel = await go('GET', `/${lessons.path}/wheel/`);
      expect(wheel.status).toBe(403);
      expect(await wheel.text()).toContain('Your account does not have access to this page yet.');
      // Turned off, the extension decides nothing more: the entry is for those signed in, and nothing is filled.
      await store.enableExtension('courses', false);
      expect((await go('GET', `/${lessons.path}/wheel/`)).status).toBe(200);
      expect(await (await go('GET', `/${lessons.path}/open/`)).text()).not.toContain('data-visitor-part');
    } finally {
      await store.close();
    }
  }, 20000);
});
