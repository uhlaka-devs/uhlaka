/** ADR 0090: ready-made templates, a named set of a template tab's choices, copied into a type in one click. */
import { describe, expect, test } from 'bun:test';
import { applyReadyEntry, applyReadyList, EXTENSION_FORMAT, parseExtension, cleanEntryExtras, cleanListTemplate, type ContentType, LIST_LOOKS, normalizeTypes, normalizeSite, READY_ENTRIES, READY_LISTS, readyEntryOf, readyListOf } from '../src/core/index.ts';
import { renderBlogList } from '../src/site/document.ts';
import type { Post } from '../src/core/index.ts';

const type = (raw: Record<string, unknown> = {}): ContentType => normalizeTypes([{ id: 'projects', name: 'Projects', path: 'projects', ...raw }])[0] as ContentType;
const ready = <T extends { id: string }>(all: readonly T[], id: string): T => all.find((r) => r.id === id) as T;

describe('ready-made templates (ADR 0090)', () => {
  test('the program brings seven for the list and five for the entry, named by look, the first of each the look a type has by default', () => {
    expect(READY_LISTS.map((r) => r.id)).toEqual(['classic', 'magazine', 'gallery', 'boxes', 'beside', 'titles', 'sections']);
    expect(READY_ENTRIES.map((r) => r.id)).toEqual(['reading', 'cover', 'showcase', 'plain', 'columns']);
    expect(readyListOf(type())?.id).toBe('classic');
  });

  test('every one is made only of choices a template already has, and keeps them through cleaning (d1)', () => {
    for (const r of READY_LISTS) expect(cleanListTemplate(r.list).list ?? {}).toEqual(r.list);
    for (const r of READY_ENTRIES) expect(cleanEntryExtras(r.entry).entry ?? {}).toEqual(r.entry);
  });

  test('the two new list looks are kept by a type, and offered with the others (d4)', () => {
    expect(LIST_LOOKS).toContain('magazine');
    expect(LIST_LOOKS).toContain('titles');
    expect(type({ list: { look: 'magazine' } }).list).toEqual({ look: 'magazine' });
    expect(type({ list: { look: 'titles' } }).list).toEqual({ look: 'titles' });
  });

  test('applying one replaces the tab\'s choices and nothing else; the type keeps no link to it (d2)', () => {
    const before = type({ list: { look: 'grid', more: true }, entry: { cover: 'behind', share: true, section: 'sign-up' }, layout: 'wide', dated: true });
    const magazine = applyReadyList(before, ready(READY_LISTS, 'magazine'));
    expect(magazine.list).toEqual({ look: 'magazine', excerpt: 'short' });
    expect(magazine.entry).toEqual(before.entry);
    expect(magazine.layout).toBe('wide');
    expect(Object.keys(magazine).sort()).toEqual(Object.keys(before).sort());
    expect(applyReadyList(before, ready(READY_LISTS, 'classic'))).not.toContainKey('list');

    const plain = applyReadyEntry(before, ready(READY_ENTRIES, 'plain'));
    expect(plain.entry).toEqual({ author: false, cover: 'none', section: 'sign-up' });
    expect(plain.list).toEqual(before.list);
  });

  test('the panel says which one the choices match, and none once any choice differs (d2)', () => {
    const t = applyReadyList(type(), ready(READY_LISTS, 'boxes'));
    expect(readyListOf(t)?.id).toBe('boxes');
    expect(readyListOf({ ...t, list: { ...t.list, more: undefined } as ContentType['list'] })).toBeUndefined();
    const e = applyReadyEntry(type({ entry: { section: 'call-us' } }), ready(READY_ENTRIES, 'cover'));
    expect(readyEntryOf(e)?.id).toBe('cover');
    expect(readyEntryOf({ ...e, entry: { ...e.entry, share: undefined } })).toBeUndefined();
    expect(readyEntryOf(type())).toBeUndefined();
  });

  test('the new looks are drawn by the base stylesheet, chosen by the list\'s own attribute', async () => {
    const site = normalizeSite({ name: 'S' });
    const posts = [{ slug: 'one', title: 'One', date: '2026-11-01', blocks: [], categories: [], tags: [] }] as unknown as Post[];
    expect(renderBlogList(site, { heading: 'P', path: '/projects/', posts }, [], type({ list: { look: 'titles', hide: ['picture', 'excerpt'] } }))).toContain('data-look="titles" data-hide="picture excerpt"');
    const base = await Bun.file(new URL('../src/blocks/base.css', import.meta.url)).text();
    for (const rule of ['.blog[data-look=magazine] .post-card:first-child{grid-column:1/-1}', '.blog[data-look=magazine] .posts{grid-template-columns:repeat(3', '.blog[data-look=titles] .post-card{display:flex']) expect(base).toContain(rule);
  });
});

describe('ready-made templates an extension brings (ADR 0090 d5)', () => {
  const manifest = (templates: unknown) => ({
    name: 'courses',
    displayName: 'Courses',
    version: '1.0.0',
    types: [
      {
        trait: 'course',
        name: 'Courses',
        fields: [{ key: 'lessons', label: 'Lessons', kind: 'entries', to: 'course', many: true }],
        parts: [{ id: 'lessons', label: 'Lessons', shows: 'links', field: 'lessons' }],
        templates,
      },
    ],
  });
  const parsed = (templates: unknown) => parseExtension({ format: EXTENSION_FORMAT, manifest: manifest(templates), code: 'export const actions = {};' });

  test('only the choices of d1 are kept, an unknown one dropped; the places of its own parts only', () => {
    const { pkg, problems } = parsed({
      list: [{ id: 'catalogue', name: 'Catalogue', line: 'Boxes', list: { look: 'cards', more: true, where: [{ field: 'x', is: 'y' }], order: { field: 'x' }, colour: 'red' } }],
      entry: [{ id: 'syllabus', name: 'Syllabus first', entry: { cover: 'above', section: 'sign-up', css: 'x' }, parts: { lessons: 'before', other: 'after', bad: 'nowhere' } }],
    });
    expect(problems).toEqual([]);
    expect(pkg!.manifest.types[0]!.templates).toEqual({
      list: [{ id: 'catalogue', name: 'Catalogue', line: 'Boxes', list: { look: 'cards', more: true } }],
      entry: [{ id: 'syllabus', name: 'Syllabus first', line: '', entry: { cover: 'above' }, parts: { lessons: 'before' } }],
    });
    // None given, none kept: the manifest is as before.
    expect('templates' in parsed(undefined).pkg!.manifest.types[0]!).toBe(false);
    expect('templates' in parsed({ list: [], entry: [] }).pkg!.manifest.types[0]!).toBe(false);
  });

  test('each has an id and a name, unique; at most four of a tab', () => {
    expect(parsed('no').problems).toEqual(['types.course.templates: an object with "list" and "entry"']);
    const { problems, pkg } = parsed({ list: [{ id: 'Bad', name: 'x' }, { id: 'a' }, { id: 'b', name: 'B' }, { id: 'b', name: 'Again' }, 'x'] });
    expect(problems).toEqual([
      'types.course.templates.list: at most 4',
      'types.course.templates.list: a ready-made template has an id of lower case letters, digits and _, unique, and a name ("Bad")',
      'types.course.templates.list: a ready-made template has an id of lower case letters, digits and _, unique, and a name ("a")',
      'types.course.templates.list: a ready-made template has an id of lower case letters, digits and _, unique, and a name ("b")',
    ]);
    expect(pkg).toBeNull();
  });

  test('applied, an entry template places the trait\'s parts; "In use" finds it, or the program\'s when the parts are elsewhere', () => {
    const course: ContentType = { ...type({ trait: 'courses/course' }), parts: [{ id: 'lessons', label: 'Lessons', shows: 'links', field: 'lessons', place: 'after', trait: 'courses/course' }] };
    const syllabus = { id: 'courses:syllabus', entry: { cover: 'above' as const, author: false as const, nextPrev: true as const }, parts: { lessons: 'before' as const } };
    const applied = applyReadyEntry(course, syllabus);
    expect(applied.parts?.[0]?.place).toBe('before');
    expect(readyEntryOf(applied, [syllabus])?.id).toBe('courses:syllabus');
    // The same choices with the part after are the program's Showcase.
    expect(readyEntryOf({ ...applied, parts: course.parts }, [syllabus])?.id).toBe('showcase');
    // A type without the part: nothing to place.
    expect(applyReadyEntry(type(), syllabus).parts).toBeUndefined();
    const catalogue = { id: 'courses:catalogue', list: { look: 'cards' as const, more: true as const } };
    expect(readyListOf(applyReadyList(course, catalogue), [catalogue])?.id).toBe('courses:catalogue');
  });
});
