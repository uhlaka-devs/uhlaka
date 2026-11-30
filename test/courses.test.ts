/**
 * Courses, the extension, with the program (ADR 0089 step 6): its manifest
 * read as the program reads it, its package installed and turned on, the two
 * types made with their fields and parts, the lessons for those enrolled,
 * and a learner who starts a course, marks its lessons done and finds it in
 * My account. Its own code is tested beside it, in `extensions/courses/test/`.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import manifest from '../extensions/courses/manifest.json';
import { EXTENSION_FORMAT, extensionAsks, parseExtension, traitPartShown } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../themes/plain.json';
import { packExtension } from '../tools/pack-extension.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-courses-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('the manifest', () => {
  test('is read whole, in the fifth format, and says where it shows', async () => {
    const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT, manifest, code: 'export const actions = {};' });
    expect(problems).toEqual([]);
    const m = pkg!.manifest;
    expect(m.types.map((t) => [t.trait, t.guarded, t.fields.map((f) => f.key), t.parts.map((p) => p.id)])).toEqual([
      ['course', false, ['lessons', 'bought'], ['progress', 'lessons']],
      ['lesson', true, ['course', 'minutes'], ['where', 'around']],
    ]);
    expect(m.blocks.map((b) => [b.name, b.group])).toEqual([
      ['enrol', 'learning'],
      ['done', 'learning'],
      ['mine', 'learning'],
    ]);
    expect(extensionAsks(m)).toMatchObject({ types: ['Courses', 'Lessons'], routes: ['/_/x/courses/enrol', '/_/x/courses/done'], answers: ['access.check', 'account.section'] });
  });
});

describe('the lessons\' part, filled from one side only', () => {
  test('a course with no lessons named lists those that name it; a lesson with no course has the one that lists it', () => {
    const lessons = { id: 'lessons', name: 'Lessons', singular: 'Lesson', path: 'lessons', dated: false, categories: false, feed: false, fields: [{ key: 'course', label: 'Course', kind: 'entries' as const, to: 'courses' }] };
    const courses = { id: 'courses', name: 'Courses', singular: 'Course', path: 'courses', dated: false, categories: false, feed: false, fields: [{ key: 'lessons', label: 'Lessons', kind: 'entries' as const, to: 'lessons', many: true as const }] };
    const post = (slug: string, fields: Record<string, unknown>) => ({ slug, title: slug, date: '', description: '', blocks: [], fields }) as never;
    const lists = {
      lessons: { type: lessons, entries: [post('a', { course: ['empty'] }), post('b', {}), post('c', {})] },
      courses: { type: courses, entries: [post('full', { lessons: ['c', 'b'] }), post('empty', {})] },
    };
    expect(traitPartShown({ shows: 'links', field: 'lessons' }, courses, post('empty', {}), lists)?.entries.map((e) => e.slug)).toEqual(['a']);
    const around = traitPartShown({ shows: 'siblings', field: 'course' }, lessons, post('b', {}), lists);
    expect([around?.previous?.slug, around?.next?.slug]).toEqual(['c', undefined]);
  });
});

describe('a site with courses', () => {
  test('a learner starts a course, marks its lessons done, and finds it in My account', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setTheme(plain);
    await store.publishTheme();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
    await store.setVisitorSettings({ on: true, signup: 'open' });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const { file } = await packExtension('extensions/courses', dir);
    const pkg = await Bun.file(file).text();
    const host = extensionHost(store);
    await host.install(pkg, (await host.offer(pkg)).sha256);
    await host.enable('courses', true, { course: { name: 'Workshops', singular: 'Workshop' } });
    host.close();

    // The two types, named by the owner or as proposed, with the trait's fields and parts; the lessons for those enrolled.
    const types = (await store.site()).types;
    const workshops = types.find((t) => t.trait === 'courses/course')!;
    const lessons = types.find((t) => t.trait === 'courses/lesson')!;
    expect([workshops.path, lessons.path]).toEqual(['workshops', 'lessons']);
    expect(lessons.fields.map((f) => [f.key, f.kind, f.to])).toEqual([
      ['course', 'entries', 'workshops'],
      ['minutes', 'number', undefined],
    ]);
    expect((await store.audiences()).types[lessons.id]).toEqual({ who: 'extension', extension: 'courses' });
    expect((await store.audiences()).types[workshops.id]).toBeUndefined();

    const done = { id: 'b_done', type: 'extension', content: { block: 'courses/done', title: '', intro: '' } };
    for (const [slug, title] of [['clay', 'Clay'], ['wheel', 'The wheel']] as const) {
      await store.saveEntry(lessons.id, { slug, title, blocks: [done], fields: {} });
      await store.publishEntry(lessons.id, slug);
    }
    await store.saveEntry(workshops.id, { slug: 'pottery', title: 'Pottery', fields: { lessons: ['clay', 'wheel'] }, blocks: [{ id: 'b_start', type: 'extension', content: { block: 'courses/enrol', title: '', intro: '' } }] });
    await store.publishEntry(workshops.id, 'pottery');

    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    let cookie = '';
    const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
      const response = await runtime.fetch(
        new Request(`https://example.com${path}`, { method, redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }),
      );
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0] as string;
      return response;
    };
    try {
      // The course is for everyone, with its lessons listed and the button to start; a lesson asks to sign in.
      const course = await (await go('GET', '/workshops/pottery/')).text();
      expect(course).toContain('<a href="/lessons/clay/">');
      expect(course).toContain('data-extension-block="courses/enrol"');
      expect((await go('GET', '/lessons/clay/')).status).toBe(403);
      const asked = await go('POST', '/_/x/courses/enrol', { back: '/workshops/pottery/', block: 'enrol', form: 'b_start' });
      expect(asked.status).toBe(200);
      expect(await asked.text()).toContain('Sign in first');

      await go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /\/_\/account\/link\?k=([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      await go('POST', '/_/account/link', { k });

      // Started: straight to the first lesson, and told by e-mail.
      const started = await go('POST', '/_/x/courses/enrol', { back: '/workshops/pottery/', block: 'enrol', form: 'b_start' });
      expect([started.status, started.headers.get('location')]).toEqual([303, '/lessons/clay/']);
      const clay = await go('GET', '/lessons/clay/');
      expect(clay.status).toBe(200);
      const lesson = await clay.text();
      expect(lesson).toContain('Lesson 1 of 2');
      expect(lesson).toContain('rel="next" href="/lessons/wheel/"');
      expect(lesson).toContain('data-extension-block="courses/done"');
      expect(lesson).toContain('<input type="hidden" name="back" value="/lessons/clay/"');

      const marked = await go('POST', '/_/x/courses/done', { back: '/lessons/clay/', block: 'done', form: 'b_done' });
      expect(marked.headers.get('location')).toBe('/lessons/wheel/');
      expect(await (await go('GET', '/lessons/clay/')).text()).toContain('This lesson is done');
      const last = await go('POST', '/_/x/courses/done', { back: '/lessons/wheel/', block: 'done', form: 'b_done' });
      expect(last.headers.get('location')).toBe('/lessons/wheel/#f-b_done-sent');

      const account = await (await go('GET', '/_/account')).text();
      expect(account).toContain('<h2>My courses</h2>');
      expect(account).toContain('<a href="/workshops/pottery/">Pottery</a> · <span class="account-state">Finished</span>');
      await runtime.chores(new Date());
      expect(sent.map((m) => m.subject)).toEqual(expect.arrayContaining(['You are enrolled on Atelier', 'You finished a course on Atelier']));
    } finally {
      await store.close();
    }
  }, 30000);
});
