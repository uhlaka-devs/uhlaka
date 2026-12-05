/**
 * The content types an extension brings (ADR 0089 d1): declared in its
 * manifest, named by the owner before they are made, made when it is turned
 * on and only when the site has no type with their trait.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT, EXTENSION_FORMAT_4, extensionAsks, missingTypes, parseExtension, typesToMake } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-xtypes-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const manifest = {
  name: 'courses',
  displayName: 'Courses',
  version: '1.0.0',
  types: [
    { trait: 'course', name: 'Courses', singular: 'Course', categories: true, fields: [], parts: [], columns: [] },
    { trait: 'lesson', name: 'Lessons', singular: 'Lesson' },
  ],
  messages: { ro: { Courses: 'Cursuri', Course: 'Curs', Lessons: 'Lecții', Lesson: 'Lecție' } },
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: '' });

describe('a manifest', () => {
  test('declares the types it brings, each by a trait and the names it proposes', () => {
    const { pkg, problems } = parseExtension(JSON.parse(PACKAGE));
    expect(problems).toEqual([]);
    expect(pkg!.manifest.types).toEqual([
      { trait: 'course', name: 'Courses', singular: 'Course', dated: false, categories: true, fields: [], parts: [], columns: [], guarded: false, sells: false, page: [] },
      { trait: 'lesson', name: 'Lessons', singular: 'Lesson', dated: false, categories: false, fields: [], parts: [], columns: [], guarded: false, sells: false, page: [] },
    ]);
    expect(extensionAsks(pkg!.manifest).types).toEqual(['Courses', 'Lessons']);
  });

  test('is refused with a trait that is not a key, twice the same, or a type with no name', () => {
    const bad = (types: unknown[]) => parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest, types }, code: '' }).problems;
    expect(bad([{ trait: 'Course!', name: 'Courses' }])[0]).toContain('trait');
    expect(bad([{ trait: 'course', name: 'A' }, { trait: 'course', name: 'B' }])[0]).toContain('two types');
    expect(bad([{ trait: 'course' }])[0]).toContain('name');
  });

  test('of an earlier format brings no type', () => {
    expect(parseExtension({ format: EXTENSION_FORMAT_4, manifest, code: '' }).pkg!.manifest.types).toEqual([]);
  });
});

describe('the types to make', () => {
  const m = parseExtension(JSON.parse(PACKAGE)).pkg!.manifest;
  test('take the owner\'s names, else the proposed ones, at an address nothing else has', () => {
    const made = typesToMake(m, [{ id: 'cursuri', name: 'Cursuri', singular: 'Curs', path: 'cursuri', dated: false, categories: false, feed: false, fields: [] }], { course: { name: 'Workshops', singular: 'Workshop' } }, (w) => w.toUpperCase(), (path) => path === 'workshops');
    expect(made.map((t) => `${t.id}:${t.name}:${t.singular}:${t.trait}:${t.categories}`)).toEqual(['workshops-2:Workshops:Workshop:courses/course:true', 'lessons:LESSONS:LESSON:courses/lesson:false']);
  });
  test('leave out a type the site already has, by its trait, whatever it is called', () => {
    const site = [{ id: 'modules', name: 'Modules', singular: 'Module', path: 'modules', dated: false, categories: false, feed: false, fields: [], trait: 'courses/lesson' }];
    expect(missingTypes(m, site).map((t) => t.trait)).toEqual(['course']);
    expect(typesToMake(m, site, {}, (w) => w, () => false).map((t) => t.name)).toEqual(['Courses']);
  });
});

describe('turning it on', () => {
  test('a new one that brings types is installed off; turned on, it makes them as named, once', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'Atelier', url: 'https://site.example', language: 'ro' });
    await store.savePage({ slug: 'lectii', title: 'Lecții', blocks: [] });
    const host = extensionHost(store);
    const offered = await host.offer(PACKAGE);
    const installed = await host.install(PACKAGE, offered.sha256);
    expect(installed.enabled).toBe(false);

    await host.enable('courses', true, { course: { name: 'Ateliere', singular: 'Atelier' } });
    expect((await store.extension('courses'))?.enabled).toBe(true);
    const types = (await store.site()).types;
    // The owner's name for one; the other in the site's language, beside the page that has its address.
    expect(types.map((t) => `${t.path}:${t.name}:${t.singular}:${t.trait}`)).toEqual(['ateliere:Ateliere:Atelier:courses/course', 'lectii-2:Lecții:Lecție:courses/lesson']);

    // Renamed by the owner, off and on again: nothing new is made.
    await store.setSite({ ...(await store.site()), types: types.map((t) => (t.trait === 'courses/lesson' ? { ...t, name: 'Module' } : t)) });
    await host.enable('courses', false);
    await host.enable('courses', true);
    expect((await store.site()).types.map((t) => t.name)).toEqual(['Ateliere', 'Module']);
    // A new version keeps it on.
    expect((await host.install(PACKAGE, offered.sha256)).enabled).toBe(true);
    host.close();
    await store.close();
  });
});
