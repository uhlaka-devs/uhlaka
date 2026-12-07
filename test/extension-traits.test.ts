/**
 * What an extension's traits add to the types that carry them (ADR 0089
 * step 4): fields on the entries, in a section of their own; parts of the
 * entry the site draws, where the owner puts them; columns on the admin's
 * list, answered by an action.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cleanColumnValues,
  type ContentType,
  EXTENSION_FORMAT,
  normalizeBlocks,
  normalizePost,
  normalizeSite,
  normalizeTypes,
  parseExtension,
  parseSiteStyle,
  type Post,
  type SiteStyle,
  traitPartShown,
  withTraits,
} from '../src/core/index.ts';
import { renderPost } from '../src/site/document.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-traits-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;

const CODE = `export const actions = {
  learners: async (input) => ({ values: Object.fromEntries(input.entries.map((slug, i) => [slug, i === 0 ? 12 : '<b>none</b>'])) }),
  late: async () => new Promise(() => {}),
};`;

const manifest = {
  name: 'courses',
  displayName: 'Courses',
  version: '1.0.0',
  actions: [
    { name: 'learners', label: 'Learners' },
    { name: 'late', label: 'Late' },
  ],
  types: [
    {
      trait: 'course',
      name: 'Courses',
      singular: 'Course',
      fields: [
        { key: 'lessons', label: 'Lessons', kind: 'entries', to: 'lesson', many: true },
        { key: 'level', label: 'Level', kind: 'choice', options: ['Beginner', 'Advanced'] },
      ],
      parts: [{ id: 'lessons', label: 'The lessons of this course', shows: 'links', field: 'lessons', place: 'after' }],
      columns: [
        { id: 'learners', label: 'Learners', action: 'learners' },
        { id: 'late', label: 'Late', action: 'late' },
      ],
    },
    {
      trait: 'lesson',
      name: 'Lessons',
      singular: 'Lesson',
      fields: [
        { key: 'course', label: 'Course', kind: 'entries', to: 'course' },
        { key: 'minutes', label: 'Minutes', kind: 'number' },
      ],
      parts: [{ id: 'around', label: 'Previous and next lesson', shows: 'siblings', field: 'course', place: 'after' }],
    },
  ],
  messages: { ro: { 'The lessons of this course': 'Lecțiile acestui curs', Level: 'Nivel', Beginner: 'Începător', Advanced: 'Avansat', Learners: 'Cursanți' } },
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });
const parsed = () => parseExtension(JSON.parse(PACKAGE));

describe('a manifest', () => {
  test('gives a trait fields, parts of the entry and columns, each checked', () => {
    const { pkg, problems } = parsed();
    expect(problems).toEqual([]);
    const [course, lesson] = pkg!.manifest.types;
    expect(course!.fields.map((f) => f.key)).toEqual(['lessons', 'level']);
    expect(course!.fields[0]).toEqual({ key: 'lessons', label: 'Lessons', kind: 'entries', to: 'lesson', many: true });
    expect(course!.parts).toEqual([{ id: 'lessons', label: 'The lessons of this course', shows: 'links', field: 'lessons', place: 'after' }]);
    expect(course!.columns.map((c) => c.id)).toEqual(['learners', 'late']);
    expect(lesson!.parts[0]!.shows).toBe('siblings');
  });

  test('refuses a field, a part or a column whose place does not exist', () => {
    const bad = {
      ...manifest,
      actions: [...manifest.actions, { name: 'shown', label: 'Shown', on: 'page' }],
      types: [
        {
          trait: 'course',
          name: 'Courses',
          fields: [
            { key: 'Bad Key', label: 'X', kind: 'text' },
            { key: 'pic', label: 'Picture', kind: 'image' },
            { key: 'note', label: 'Note', kind: 'text' },
            { key: 'note', label: 'Again', kind: 'text' },
            { key: 'nowhere', label: 'Nowhere', kind: 'entries', to: 'forum' },
            { key: 'many', label: 'Many', kind: 'entries', to: 'course', many: true },
          ],
          parts: [
            { id: 'p', shows: 'cards', field: 'many' },
            { id: 'q', shows: 'links', field: 'note' },
            { id: 'r', shows: 'siblings', field: 'many' },
            { id: 's', shows: 'links', field: 'many', place: 'sideways' },
          ],
          columns: [
            { id: 'c', label: 'C', action: 'missing' },
            { id: 'd', label: 'D', action: 'shown' },
            { id: 'e', action: 'learners' },
          ],
        },
      ],
    };
    const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT, manifest: bad, code: CODE });
    const said = problems.join('\n');
    expect(said).toContain('("Bad Key")');
    expect(said).toContain('("pic")');
    expect(said).toContain('types.course.fields.note: two fields have this key');
    expect(said).toContain('types.course.nowhere: a link leads to one of its types, by its trait ("forum")');
    expect(said).toContain('("p")');
    expect(said).toContain('("q")');
    expect(said).toContain('types.course.parts.r: the previous and the next are of the one entry');
    expect(said).toContain('("c")');
    expect(said).toContain('("d")');
    expect(pkg).toBeNull();
    // What is fine of it is kept as it is: an unknown place is "after", a column with no label is named by its id.
    const fine = parseExtension({ format: EXTENSION_FORMAT, manifest: { ...bad, types: [{ ...bad.types[0], fields: bad.types[0]!.fields.slice(5), parts: bad.types[0]!.parts.slice(3), columns: bad.types[0]!.columns.slice(2) }] }, code: CODE });
    expect(fine.problems).toEqual([]);
    expect(fine.pkg!.manifest.types[0]!.parts[0]!.place).toBe('after');
    expect(fine.pkg!.manifest.types[0]!.columns[0]!.label).toBe('e');
  });
});

describe('a type with the trait', () => {
  const types = (): ContentType[] =>
    normalizeTypes([
      { name: 'Cursuri', singular: 'Curs', trait: 'courses/course', fields: [{ key: 'level', label: 'Mine', kind: 'text' }] },
      { name: 'Lecții', singular: 'Lecție', trait: 'courses/lesson', fields: [] },
      { name: 'Posts', singular: 'Post', fields: [] },
    ]);

  test('gains the fields it lacks, marked, a link leading to the type of the other trait', () => {
    const made = withTraits(parsed().pkg!.manifest, types(), (w) => (w === 'Lessons' ? 'Lecții' : w));
    const [course, lesson, posts] = made;
    // The owner's "level" stays the owner's.
    expect(course!.fields).toEqual([
      { key: 'level', label: 'Mine', kind: 'text' },
      { key: 'lessons', label: 'Lecții', kind: 'entries', to: 'lectii', many: true, trait: 'courses/course' },
    ]);
    expect(lesson!.fields.map((f) => [f.key, f.to, f.trait])).toEqual([
      ['course', 'cursuri', 'courses/lesson'],
      ['minutes', undefined, 'courses/lesson'],
    ]);
    expect(posts).toEqual(types()[2]!);
    expect(course!.parts).toEqual([{ id: 'lessons', label: 'The lessons of this course', shows: 'links', field: 'lessons', place: 'after', trait: 'courses/course' }]);
    // Again, nothing changes; and the place the owner chose is kept.
    expect(withTraits(parsed().pkg!.manifest, made)).toEqual(made);
    const moved = made.map((t) => (t.parts ? { ...t, parts: t.parts.map((p) => ({ ...p, place: 'before' as const })) } : t));
    expect(withTraits(parsed().pkg!.manifest, moved)[0]!.parts![0]!.place).toBe('before');
  });

  test('keeps the marks and the parts when saved, and drops a part whose field is gone', () => {
    const made = withTraits(parsed().pkg!.manifest, types());
    const again = normalizeTypes(JSON.parse(JSON.stringify(made)));
    expect(again[0]!.fields[1]!.trait).toBe('courses/course');
    expect(again[0]!.parts).toEqual(made[0]!.parts);
    const without = normalizeTypes(made.map((t, i) => (i === 0 ? { ...t, fields: t.fields.filter((f) => f.key !== 'lessons') } : t)));
    expect(without[0]!.parts).toBeUndefined();
    // A part that names no link, or a place not in the list, is cleaned.
    const odd = normalizeTypes([{ ...made[0], parts: [{ ...made[0]!.parts![0], place: 'nowhere' }, { ...made[0]!.parts![0] }, { id: 'x', shows: 'links', field: 'level', trait: 'courses/course' }] }, made[1]]);
    expect(odd[0]!.parts).toEqual([{ ...made[0]!.parts![0]!, place: 'after' }]);
  });
});

describe('the parts of the entry', () => {
  const site = normalizeSite({ name: 'S', url: 'https://example.com', language: 'en', types: withTraits(parsed().pkg!.manifest, normalizeTypes([
    { name: 'Courses', singular: 'Course', trait: 'courses/course', fields: [] },
    { name: 'Lessons', singular: 'Lesson', trait: 'courses/lesson', fields: [] },
  ])) });
  const [courses, lessons] = site.types as [ContentType, ContentType];
  const entry = (of: ContentType, over: Record<string, unknown>): Post => normalizePost({ blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: `Body of ${String(over.title)}` }] }] } }], ...over }, '2026-01-01', of).post;
  const pottery = entry(courses, { title: 'Pottery', fields: { lessons: ['clay', 'wheel', 'kiln'] } });
  const glaze = entry(courses, { title: 'Glaze', fields: {} });
  const clay = entry(lessons, { title: 'Clay', fields: { course: ['pottery'] } });
  const wheel = entry(lessons, { title: 'Wheel', fields: { course: ['pottery'] } });
  const kiln = entry(lessons, { title: 'Kiln', fields: { course: ['pottery'] } });
  const lone = entry(lessons, { title: 'Lone', fields: {} });
  // The lessons are listed in another order than the course keeps them.
  const lists = { courses: { type: courses, entries: [pottery, glaze] }, lessons: { type: lessons, entries: [kiln, wheel, clay, lone] } };
  const body = (html: string): string => html.slice(html.indexOf('<body'));

  test('a list of what a link leads to; the previous and the next in the order the course keeps', () => {
    const part = (type: ContentType) => type.parts![0]!;
    expect(traitPartShown(part(courses), courses, pottery, lists)!.entries.map((e) => e.slug)).toEqual(['clay', 'wheel', 'kiln']);
    expect(traitPartShown(part(courses), courses, glaze, lists)).toBeNull();
    const middle = traitPartShown(part(lessons), lessons, wheel, lists)!;
    expect([middle.previous?.slug, middle.next?.slug]).toEqual(['clay', 'kiln']);
    const first = traitPartShown(part(lessons), lessons, clay, lists)!;
    expect([first.previous, first.next?.slug]).toEqual([null, 'wheel']);
    expect(traitPartShown(part(lessons), lessons, lone, lists)).toBeNull();
    // With no field that keeps an order on the course, the lessons' own list order.
    const loose = { ...courses, fields: [] };
    const looseLists = { ...lists, courses: { type: loose, entries: [pottery] } };
    const plain = traitPartShown(part(lessons), lessons, wheel, looseLists)!;
    expect([plain.previous?.slug, plain.next?.slug]).toEqual(['kiln', 'clay']);
    expect(traitPartShown({ shows: 'links', field: 'nothing' }, courses, pottery, lists)).toBeNull();
  });

  test('drawn on the default page where the owner puts them, or where the type\'s page does', () => {
    const after = body(renderPost(site, siteStyle, pottery, [], courses, lists));
    expect(after).toContain('data-entry-part="trait:lessons"');
    expect(after).toContain('<h2>The lessons of this course</h2>');
    expect(after.indexOf('Body of Pottery')).toBeLessThan(after.indexOf('trait:lessons'));
    expect(after).toContain('href="/lessons/clay/"');
    // The field the part is drawn from is not listed again among the entry's fields.
    expect(after).not.toContain('data-field="lessons"');
    const before = body(renderPost(site, siteStyle, pottery, [], { ...courses, parts: courses.parts!.map((p) => ({ ...p, place: 'before' as const })) }, lists));
    expect(before.indexOf('trait:lessons')).toBeLessThan(before.indexOf('Body of Pottery'));
    const off = body(renderPost(site, siteStyle, pottery, [], { ...courses, parts: courses.parts!.map((p) => ({ ...p, place: 'off' as const })) }, lists));
    expect(off).not.toContain('trait:lessons');
    expect(off).toContain('data-field="lessons"');
    const around = body(renderPost(site, siteStyle, wheel, [], lessons, lists));
    expect(around).toMatch(/<nav class="b post-around" aria-label="Previous and next lesson" data-entry-part="trait:around">/);
    expect(around).toContain('rel="prev" href="/lessons/clay/"');
    expect(around).toContain('rel="next" href="/lessons/kiln/"');
    // On the type's own page, the part is a part of the entry like the others, unwrapped.
    const page = normalizeBlocks([
      { type: 'entry', content: { part: 'trait:around' } },
      { type: 'entry', content: { part: 'trait:lessons' } },
      { type: 'entry', content: { part: 'body' } },
    ]).blocks;
    expect(page[0]!.content.part).toBe('trait:around');
    const designed = body(renderPost(site, siteStyle, wheel, [], lessons, lists, page));
    expect(designed).toContain('<nav class="post-around-in" aria-label="Previous and next lesson" data-entry-part="trait:around">');
    expect(designed.indexOf('trait:around')).toBeLessThan(designed.indexOf('Body of Wheel'));
    expect(body(renderPost(site, siteStyle, pottery, [], courses, lists, page))).toContain('<div class="entry-related" data-entry-part="trait:lessons">');
  });
});

describe('a site', () => {
  test('turning the extension on gives its types their fields; saved without them, they come back', async () => {
    const store = await Store.open(join(dir, 'fields.db'));
    await store.setSiteStyle(plain);
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'ro' });
    const host = extensionHost(store);
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await host.enable('courses', true);
    const [course, lesson] = (await store.site()).types;
    expect(course!.fields.map((f) => [f.key, f.label, f.trait])).toEqual([
      ['lessons', 'Lessons', 'courses/course'],
      ['level', 'Nivel', 'courses/course'],
    ]);
    expect(course!.fields[0]!.to).toBe(lesson!.id);
    expect(course!.fields[1]!.options).toEqual(['Începător', 'Avansat']);
    expect(course!.parts![0]!.label).toBe('Lecțiile acestui curs');
    host.close();
    const editor: EditorServer = await startEditor(store, { listen: false });
    try {
      const site = await store.site();
      const call = (path: string, init: RequestInit = {}) => editor.fetch(new Request(`http://127.0.0.1:${editor.port}${path}`, { ...init, headers: { 'x-uhlaka-token': editor.token, host: `127.0.0.1:${editor.port}`, 'content-type': 'application/json' } }));
      const saved = await call('/api/site', { method: 'PUT', body: JSON.stringify({ site: { ...site, types: site.types.map((t) => ({ ...t, fields: [], parts: [{ ...(t.parts?.[0] ?? {}), place: 'before' }] })) } }) });
      expect(await saved.text()).toContain('"site"');
      const back = (await store.site()).types[0]!;
      expect(back.fields.map((f) => f.key)).toEqual(['lessons', 'level']);
      // The fields were gone for a moment, and the part with them: it comes back where the extension puts it.
      expect(back.parts![0]!.place).toBe('after');
      const columns = await call(`/api/columns?type=${course!.id}&entries=pottery,glaze&l=ro`);
      const got = (await columns.json()) as { columns: { id: string; label: string; values: Record<string, string> }[] };
      expect(got.columns.map((c) => [c.id, c.label])).toEqual([
        ['courses/learners', 'Cursanți'],
        ['courses/late', 'Late'],
      ]);
      expect(got.columns[0]!.values).toEqual({ pottery: '12', glaze: '<b>none</b>' });
      expect(got.columns[1]!.values).toEqual({});
      expect((await call('/api/columns?type=nothing')).status).toBe(404);
      // A type that carries no trait has no columns.
      expect(((await (await call(`/api/columns?type=${lesson!.id}&entries=a`)).json()) as { columns: unknown[] }).columns).toEqual([]);
    } finally {
      editor.stop();
      await store.close();
    }
  }, 15000);

  test('a column\'s values are short words for the entries asked about, nothing else', () => {
    expect(cleanColumnValues({ values: { a: 3, b: ' x ', c: 'y', d: Number.NaN, e: { no: 1 } } }, ['a', 'b', 'd', 'e'])).toEqual({ a: '3', b: 'x' });
    expect(cleanColumnValues({ values: { a: 'z'.repeat(80) } }, ['a']).a).toHaveLength(40);
    expect(cleanColumnValues(null, ['a'])).toEqual({});
  });
});
