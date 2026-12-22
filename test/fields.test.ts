/**
 * Fields with rules, a repeating group, and lists filtered and ordered by a
 * field (ADR 0109): kept by the core, checked when an entry is published by
 * any road, drawn by the site, and answered by the public API from the table
 * of field values.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  checkEntryFields,
  type ContentType,
  entriesIn,
  entryIn,
  entryTranslationFrom,
  fieldApplies,
  fieldValueRows,
  normalizeBlocks,
  normalizePost,
  normalizeSite,
  normalizeTypes,
  parseSiteStyle,
  type Post,
  queryEntries,
  setListToday,
  type SiteStyle,
  typeById,
} from '../src/core/index.ts';
import { newDay } from '../src/site/clock.ts';
import { buildSite, listsNameToday } from '../src/site/export.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const EVENTS = {
  name: 'Events',
  singular: 'Event',
  fields: [
    { label: 'Kind', kind: 'choice', options: ['Talk', 'Concert'] },
    { label: 'Code', kind: 'text', required: true, format: 'code', unique: true, max: 12 },
    { label: 'Price', kind: 'number', min: 0, max: 500 },
    { label: 'Day', kind: 'date' },
    { label: 'Free', kind: 'yesno' },
    { label: 'Band', kind: 'text', required: true, when: { field: 'kind', is: 'Concert' } },
    { label: 'Contact', kind: 'text', format: 'email' },
    {
      label: 'Sessions',
      kind: 'group',
      min: 1,
      max: 3,
      fields: [
        { label: 'Room', kind: 'text', required: true },
        { label: 'Seats', kind: 'number', max: 100 },
        { label: 'Speaker', kind: 'entries' },
      ],
    },
  ],
};
const site = normalizeSite({ name: 'S', url: 'https://example.com', language: 'en', languages: ['ro'], types: [EVENTS] });
const events = typeById(site, 'events') as ContentType;
const entry = (over: Record<string, unknown>): Post => normalizePost({ blocks: [], ...over }, '2026-01-01', events).post;

describe('a field keeps its rules', () => {
  test('only the rules its kind can keep, and "shown only when" a choice or a yes-or-no holds a value', () => {
    expect(events.fields.find((f) => f.key === 'code')).toEqual({ key: 'code', label: 'Code', kind: 'text', required: true, max: 12, format: 'code', unique: true });
    expect(events.fields.find((f) => f.key === 'band')?.when).toEqual({ field: 'kind', is: 'Concert' });
    const odd = normalizeTypes([
      {
        name: 'Odd',
        fields: [
          { label: 'Flag', kind: 'yesno', format: 'email', min: 3, unique: true, required: true },
          { label: 'Note', kind: 'longtext', min: 9000, max: 2, format: 'email' },
          { label: 'Gone', kind: 'text', when: { field: 'nowhere', is: 'x' } },
          { label: 'Wrong value', kind: 'text', when: { field: 'flag', is: 'maybe' } },
          { label: 'Chained', kind: 'text', when: { field: 'flag', is: 'yes' } },
          { label: 'On chained', kind: 'text', when: { field: 'chained', is: 'x' } },
          { label: 'Empty group', kind: 'group', fields: [] },
        ],
      },
    ])[0] as ContentType;
    expect(odd.fields.map((f) => f.key)).toEqual(['flag', 'note', 'gone', 'wrong_value', 'chained', 'on_chained']);
    // A yes-or-no is only required; a long text's fewest is cut to its limit and a longest under it dropped.
    expect(odd.fields[0]).toEqual({ key: 'flag', label: 'Flag', kind: 'yesno', required: true });
    expect(odd.fields[1]).toEqual({ key: 'note', label: 'Note', kind: 'longtext', min: 2000 });
    expect(odd.fields.filter((f) => f.when).map((f) => f.key)).toEqual(['chained']);
  });

  test('in another language, a group\'s words are written item by item; the rest is the main entry\'s', () => {
    const main = entry({ title: 'A', slug: 'a', fields: { sessions: [{ room: 'Hall', seats: 40 }, { room: 'Garden' }] } });
    const written = { ...main, fields: { ...main.fields, sessions: [{ room: 'Sala', seats: 99 }, { room: 'Garden' }] } };
    const { translation } = entryTranslationFrom(events, main, { slug: '', title: '', description: '', excerpt: '', fields: {}, values: {}, blocks: null }, written);
    expect(translation.values).toEqual({ 'sessions.0.room': 'Sala' });
    const kept = normalizePost({ ...main, translations: { ro: translation } }, '2026-01-01', events).post;
    expect(kept.translations?.ro?.values).toEqual({ 'sessions.0.room': 'Sala' });
    expect(entryIn(site, events, kept, 'ro')?.fields.sessions).toEqual([{ room: 'Sala', seats: 40, speaker: '' }, { room: 'Garden', seats: null, speaker: '' }]);
    // The main entry is left as it was.
    expect((kept.fields.sessions as { room: string }[])[0]?.room).toBe('Hall');
  });

  test('a group holds one level of simple fields; its items are cleaned as each of its fields', () => {
    const group = events.fields.find((f) => f.key === 'sessions');
    expect(group?.fields?.map((f) => [f.key, f.kind])).toEqual([['room', 'text'], ['seats', 'number'], ['speaker', 'text']]);
    const post = entry({ title: 'A', fields: { sessions: [{ room: ' Hall\nA ', seats: '40', junk: 1 }, 'x'] } });
    expect(post.fields.sessions).toEqual([{ room: 'Hall A', seats: 40, speaker: '' }, { room: '', seats: null, speaker: '' }]);
  });
});

describe('an entry is checked when it is published', () => {
  test('required, the fewest and most, the format, a group\'s items, and nothing out of play', () => {
    const ok = { kind: 'Talk', code: 'T-1', price: 10, sessions: [{ room: 'Hall' }] };
    expect(checkEntryFields(events, entry({ title: 'A', fields: ok }).fields)).toEqual([]);
    const bad = entry({ title: 'A', fields: { kind: 'Concert', code: 'no spaces', price: 900, contact: 'nobody', sessions: [{ room: '', seats: 200 }, {}, {}, {}] } }).fields;
    expect(checkEntryFields(events, bad).map((i) => [i.path, i.rule])).toEqual([
      ['code', 'format'],
      ['price', 'max'],
      ['band', 'required'],
      ['contact', 'format'],
      ['sessions', 'max'],
      ['sessions.0.room', 'required'],
      ['sessions.0.seats', 'max'],
      ['sessions.1.room', 'required'],
      ['sessions.2.room', 'required'],
      ['sessions.3.room', 'required'],
    ]);
    expect(checkEntryFields(events, entry({ title: 'A', fields: { code: 'X' } }).fields).map((i) => i.message)).toEqual(['"Sessions" must be filled in']);
    // The band is asked only of a concert.
    expect(fieldApplies(events, events.fields.find((f) => f.key === 'band')!, { kind: 'Talk' })).toBe(false);
    // Unique, when the caller says another holds it.
    expect(checkEntryFields(events, entry({ title: 'A', fields: ok }).fields, (f) => f.key === 'code').map((i) => i.message)).toEqual(['"Code" is already used by another entry']);
  });
});

describe('a rule that compares two fields (ADR 0154 d8)', () => {
  const [tour] = normalizeTypes([
    {
      id: 'tours',
      name: 'Tours',
      fields: [
        { key: 'starts', label: 'Starts', kind: 'date' },
        { key: 'ends', label: 'Ends', kind: 'date', notBefore: 'starts' },
        { key: 'low', label: 'From', kind: 'number' },
        { key: 'high', label: 'Up to', kind: 'number', notBefore: 'low' },
        { key: 'wrong', label: 'Wrong', kind: 'number', notBefore: 'starts' },
        { key: 'self', label: 'Self', kind: 'date', notBefore: 'self' },
        { key: 'name', label: 'Name', kind: 'text', notBefore: 'low' },
      ],
    },
  ]) as ContentType[];
  test('kept only for a number or a date naming another field of its kind', () => {
    expect(tour!.fields.filter((f) => f.notBefore).map((f) => [f.key, f.notBefore])).toEqual([
      ['ends', 'starts'],
      ['high', 'low'],
    ]);
  });
  test('an end before its start, a highest below the lowest; nothing while either is empty', () => {
    expect(checkEntryFields(tour!, { starts: '2027-05-10', ends: '2027-05-10', low: 10, high: 10 })).toEqual([]);
    const issues = checkEntryFields(tour!, { starts: '2027-05-10', ends: '2027-05-09', low: 10, high: 9 });
    expect(issues.map((i) => [i.path, i.rule, i.limit])).toEqual([
      ['ends', 'notBefore', 'Starts'],
      ['high', 'notBefore', 'From'],
    ]);
    expect(issues[0]?.message).toBe('"Ends" must not be before "Starts"');
    expect(checkEntryFields(tour!, { ends: '2027-05-09', high: 1 })).toEqual([]);
  });
});

describe('a list kept and ordered by a field', () => {
  const talk = entry({ title: 'Talk', slug: 'talk', fields: { kind: 'Talk', code: 'T', price: 10, day: '2026-03-01', free: false } });
  const gig = entry({ title: 'Gig', slug: 'gig', fields: { kind: 'Concert', code: 'G', price: 40, day: '2026-02-01', band: 'Él' } });
  const open = entry({ title: 'Open', slug: 'open', fields: { kind: 'Talk', code: 'O', day: '2026-01-15', free: true } });
  const all = [gig, open, talk];

  test('conditions on a choice, a number, a date and a yes-or-no; an order with the empty ones last', () => {
    const slugs = (posts: Post[]) => posts.map((p) => p.slug);
    expect(slugs(queryEntries(events, all, [{ field: 'kind', op: 'is', value: 'talk' }]))).toEqual(['open', 'talk']);
    expect(slugs(queryEntries(events, all, [{ field: 'price', op: 'from', value: '20' }]))).toEqual(['gig']);
    expect(slugs(queryEntries(events, all, [{ field: 'day', op: 'to', value: '2026-02-01' }, { field: 'kind', op: 'not', value: 'Concert' }]))).toEqual(['open']);
    expect(slugs(queryEntries(events, all, [{ field: 'free', op: 'is', value: 'yes' }]))).toEqual(['open']);
    expect(slugs(queryEntries(events, all, [{ field: 'price', op: 'empty', value: '' }]))).toEqual(['open']);
    expect(slugs(queryEntries(events, all, [], { field: 'price', desc: true }))).toEqual(['gig', 'talk', 'open']);
    expect(slugs(queryEntries(events, all, [], { field: 'day' }))).toEqual(['open', 'gig', 'talk']);
    // A field gone, or one no list orders by, changes nothing.
    expect(slugs(queryEntries(events, all, [{ field: 'nothing', op: 'is', value: 'x' }], { field: 'sessions' }))).toEqual(['gig', 'open', 'talk']);
    // Text is compared without case or accents.
    expect(slugs(queryEntries(events, all, [{ field: 'band', op: 'is', value: 'EL' }]))).toEqual(['gig']);
    expect(fieldValueRows(events, gig.fields)).toEqual([
      { field: 'kind', text: 'concert', num: null },
      { field: 'code', text: 'g', num: null },
      { field: 'price', text: '', num: 40 },
      { field: 'day', text: '2026-02-01', num: null },
      { field: 'band', text: 'el', num: null },
    ]);
  });

  test('in another language, by what the main entry holds', () => {
    const local = normalizeSite({ ...site, types: [{ ...EVENTS, translations: { ro: { name: 'Evenimente', singular: 'Eveniment', path: 'evenimente', words: { Talk: 'Discuție' } } } }] });
    const type = typeById(local, 'events') as ContentType;
    const translated = { ...talk, translations: { ro: { slug: 'discutie', title: 'Discuție', description: '', excerpt: '', fields: {}, values: {}, blocks: null } } };
    const there = entriesIn(local, type, [translated], 'ro');
    expect(there[0]?.fields.kind).toBe('Discuție');
    expect(queryEntries(type, there, [{ field: 'kind', op: 'is', value: 'Talk' }]).length).toBe(1);
  });

  test('the site draws a block\'s list and a type\'s list kept and ordered so', async () => {
    const types = [{ ...EVENTS, list: { where: [{ field: 'kind', op: 'is', value: 'Talk' }], order: { field: 'day' } } }];
    const listed = normalizeSite({ name: 'S', url: 'https://example.com', types });
    const blocks = normalizeBlocks([{ type: 'entries', content: { title: 'Dearest', source: 'events', count: 2, more: '', where: [{ field: 'price', op: 'set' }], order: 'price', desc: true } }]).blocks;
    const files = await buildSite(listed, siteStyle, [{ slug: '', title: 'Home', description: '', inMenu: true, blocks }], () => null, { events: all });
    const home = files.get('index.html') as string;
    expect(home.indexOf('/events/gig/')).toBeLessThan(home.indexOf('/events/talk/'));
    expect(home).not.toContain('/events/open/');
    const list = files.get('events/index.html') as string;
    expect(list.indexOf('/events/open/')).toBeLessThan(list.indexOf('/events/talk/'));
    expect(list).not.toContain('/events/gig/');
    // Left off the list, it keeps its own page.
    expect(files.has('events/gig/index.html')).toBe(true);
  });

  test('"today" in a date condition is the day the list is drawn: what is still to come, or what is past', () => {
    const slugs = (posts: Post[]) => posts.map((p) => p.slug);
    const soon = [{ field: 'day', op: 'from' as const, value: 'today' }];
    expect(slugs(queryEntries(events, all, soon, { field: 'day' }, '2026-02-01'))).toEqual(['gig', 'talk']);
    expect(slugs(queryEntries(events, all, soon, { field: 'day' }, '2026-02-02'))).toEqual(['talk']);
    expect(slugs(queryEntries(events, all, [{ field: 'day', op: 'to', value: 'today' }], undefined, '2026-02-02'))).toEqual(['gig', 'open']);
    // On a field that is not a date, "today" is only a word, compared as any other.
    expect(slugs(queryEntries(events, all, [{ field: 'kind', op: 'is', value: 'today' }], undefined, '2026-02-02'))).toEqual([]);
  });

  test('the site draws a list kept by "today" for the day set, and the page\'s inputs change with the day', async () => {
    const blocks = normalizeBlocks([{ type: 'entries', content: { title: 'Coming', source: 'events', count: 5, more: '', where: [{ field: 'day', op: 'from', value: 'today' }], order: 'day' } }]).blocks;
    const draw = async (day: string) => {
      setListToday(day);
      try {
        return (await buildSite(site, siteStyle, [{ slug: '', title: 'Home', description: '', inMenu: true, blocks }], () => null, { events: all })).get('index.html') as string;
      } finally {
        setListToday(null);
      }
    };
    const before = await draw('2026-01-20');
    expect(before).toContain('/events/gig/');
    expect(before).not.toContain('/events/open/');
    const after = await draw('2026-02-15');
    expect(after).not.toContain('/events/gig/');
    expect(after).toContain('/events/talk/');
  });

  test('an entry draws its group\'s items and leaves out a field not in play', async () => {
    const shown = entry({ title: 'Talk', slug: 'talk', fields: { kind: 'Talk', code: 'T', band: 'Hidden band', sessions: [{ room: 'Hall A', seats: 40 }, { room: '' }] } });
    const files = await buildSite(site, siteStyle, [{ slug: '', title: 'Home', description: '', inMenu: true, blocks: [] }], () => null, { events: [shown] });
    const page = files.get('events/talk/index.html') as string;
    expect(page).toContain('class="entry-group"');
    expect(page).toContain('Hall A');
    expect(page).not.toContain('Hidden band');
  });
});

describe('the site keeps the rules and the table of field values', () => {
  let store: Store;
  let editor: EditorServer;
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await editor.fetch(new Request(`http://127.0.0.1:${editor.port}${path}`, { ...init, headers: { 'x-uhlaka-token': editor.token, host: `127.0.0.1:${editor.port}`, 'content-type': 'application/json' } }));
    return { status: response.status, data: (await response.json()) as Record<string, unknown> };
  };
  beforeEach(async () => {
    store = await Store.open(':memory:');
    await store.setSite({ name: 'S', url: 'https://example.com', types: [EVENTS] });
    await store.setSiteStyle(plain);
    editor = await startEditor(store, { listen: false });
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
  });

  test('a draft is kept whatever it holds; publishing it is refused until its fields keep their rules', async () => {
    await store.saveEntry('events', { title: 'Gig', fields: { kind: 'Concert', code: 'G' } });
    const refused = await call('/api/publish', { method: 'POST', body: JSON.stringify({ kind: 'events', slug: 'gig' }) });
    expect(refused.status).toBe(422);
    expect((refused.data.fields as { path: string }[]).map((i) => i.path)).toEqual(['band', 'sessions']);
    expect(await store.publishedEntry('events', 'gig')).toBeNull();
    await store.saveEntry('events', { title: 'Gig', fields: { kind: 'Concert', code: 'G', band: 'X', sessions: [{ room: 'Hall' }] } });
    expect((await call('/api/publish', { method: 'POST', body: JSON.stringify({ kind: 'events', slug: 'gig' }) })).status).toBe(200);
    // The same code on another entry is refused, through the public API too.
    await store.saveEntry('events', { title: 'Copy', fields: { kind: 'Talk', code: 'g', sessions: [{ room: 'Hall' }] } });
    const copy = await call('/api/v1/types/events/entry/publish', { method: 'POST', body: JSON.stringify({ slug: 'copy' }) });
    expect(copy.status).toBe(422);
    expect(copy.data.fields).toEqual([expect.objectContaining({ path: 'code', rule: 'unique' })]);
    // Publishing the same entry again is not a clash with itself.
    await expect(store.publishEntry('events', 'gig')).resolves.toBeUndefined();
  });

  test('the clock draws the site again on a new day only while something keeps a list by "today"', async () => {
    const day = (iso: string) => new Date(iso);
    // The first look only notes the day.
    expect(await newDay(store, day('2026-03-01T10:00:00Z'))).toBe(false);
    expect(await store.listsDay()).toBe('2026-03-01');
    const version = await store.siteVersion();
    // A new day, but nothing names "today": nothing is drawn again.
    expect(await listsNameToday(store)).toBe(false);
    expect(await newDay(store, day('2026-03-02T10:00:00Z'))).toBe(false);
    expect(await store.siteVersion()).toBe(version);
    // A type's list kept by "today": the next day draws it again, once.
    const now = await store.site();
    await store.setSite({ ...now, types: now.types.map((t) => (t.id === 'events' ? { ...t, list: { where: [{ field: 'day', op: 'from', value: 'today' }] } } : t)) });
    expect(await listsNameToday(store)).toBe(true);
    const kept = await store.siteVersion();
    expect(await newDay(store, day('2026-03-02T23:00:00Z'))).toBe(false);
    expect(await newDay(store, day('2026-03-03T00:30:00Z'))).toBe(true);
    expect(await store.siteVersion()).not.toBe(kept);
    // The day is the owner's: past midnight in Bucharest, not yet in UTC.
    await store.setStatsZone('Europe/Bucharest');
    expect(await newDay(store, day('2026-03-03T22:30:00Z'))).toBe(true);
    expect(await store.listsDay()).toBe('2026-03-04');
  });

  test('a scheduled entry that breaks its rules stays a draft', async () => {
    await store.saveEntry('events', { title: 'Later', fields: { code: 'L' } });
    await store.schedule('events', 'later', '2026-01-01T00:00:00.000Z', new Date('2025-12-01T00:00:00.000Z'));
    expect(await store.publishDue(new Date('2026-02-01T00:00:00.000Z'))).toEqual([]);
    expect(await store.publishedEntry('events', 'later')).toBeNull();
  });

  test('the public API keeps and orders entries from the table of field values, kept as entries come and go', async () => {
    const add = async (title: string, fields: Record<string, unknown>) => {
      await store.saveEntry('events', { title, fields: { sessions: [{ room: 'R' }], ...fields } });
      await store.publishEntry('events', title.toLowerCase());
    };
    await add('Talk', { kind: 'Talk', code: 'T', price: 10, day: '2026-03-01' });
    await add('Gig', { kind: 'Concert', code: 'G', price: 40, day: '2026-02-01', band: 'Él' });
    await add('Open', { kind: 'Talk', code: 'O', day: '2026-01-15' });
    const slugs = async (query: string) => ((await call(`/api/v1/types/events/entries?${query}`)).data.entries as { slug: string }[]).map((e) => e.slug);
    expect(await slugs('where=kind:is:talk')).toEqual(['open', 'talk']);
    expect(await slugs('where=price:from:20')).toEqual(['gig']);
    expect(await slugs('where=day:to:2026-02-01;kind:not:Concert')).toEqual(['open']);
    expect(await slugs('where=price:empty:')).toEqual(['open']);
    expect(await slugs('where=band:is:el')).toEqual(['gig']);
    expect(await slugs('order=-price')).toEqual(['gig', 'talk', 'open']);
    expect(await slugs('order=day')).toEqual(['open', 'gig', 'talk']);
    // The same answer as the site's own lists.
    const published = await store.publishedEntries('events');
    expect(queryEntries(events, published, [{ field: 'kind', op: 'is', value: 'talk' }]).map((p) => p.slug)).toEqual(await slugs('where=kind:is:talk'));
    await store.deleteEntry('events', 'gig');
    expect(await slugs('where=price:from:20')).toEqual([]);
    // A field renamed out of the type: its values go with it.
    await store.setSite({ name: 'S', url: 'https://example.com', types: [{ ...EVENTS, fields: EVENTS.fields.filter((f) => f.label !== 'Price') }] });
    expect(await slugs('where=price:empty:')).toEqual(['open', 'talk']);
    // Made again from what is published, the table answers the same.
    await store.refreshEntryValues();
    expect(await slugs('order=day')).toEqual(['open', 'talk']);
  });
});
