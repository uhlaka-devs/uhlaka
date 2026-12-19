/**
 * Who sees a block, and when (ADR 0107 d6): kept on the block as `who`,
 * decided by language when the page is drawn, and by the visitor and the time
 * by the runtime for each visitor, so a block that should not be seen is not
 * in the HTML at all. A static export decides the dates when it is made and
 * leaves out what is for visitors signed in or members.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, hasWho, nextWhoChange, normalizeBlocks, normalizeSite, normalizeWho, parseSiteStyle, showWho, type SiteStyle, whoAsksVisitor, whoMarks } from '../src/core/index.ts';
import { renderPage, renderParts } from '../src/site/document.ts';
import { exportedFiles } from '../src/site/export.ts';
import { serverOnly } from '../src/site/check.ts';
import '../src/site/languages.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const dir = await mkdtemp(join(tmpdir(), 'uhlaka-who-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (words: string, who?: unknown) => ({ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] }, ...(who ? { who } : {}) });

describe('who sees a block, as data', () => {
  test('is cleaned: a closed list of people, levels for members only, a language, dates in order', () => {
    expect(normalizeWho({ people: 'members', levels: ['Gold', 'gold', ''], language: 'ro', from: '2026-12-01T10:00:00+02:00', until: '2026-12-24T00:00:00Z', zone: 'Europe/Bucharest' })).toEqual({
      people: 'members',
      levels: ['gold'],
      language: 'ro',
      from: '2026-12-01T08:00:00.000Z',
      until: '2026-12-24T00:00:00.000Z',
      zone: 'Europe/Bucharest',
    });
    expect(normalizeWho({ people: 'members', levels: [] })).toBeNull();
    expect(normalizeWho({ people: 'everyone', language: 'not a language!', from: 'soon' })).toBeNull();
    expect(normalizeWho({ from: '2026-12-24T00:00:00Z', until: '2026-12-01T00:00:00Z' })).toEqual({ from: '2026-12-24T00:00:00.000Z' });
    expect(normalizeWho({ people: 'guests', zone: 'Europe/Bucharest' })).toEqual({ people: 'guests' });
    const [block] = normalizeBlocks([text('Hi', { people: 'signed' })]).blocks;
    expect(block?.who).toEqual({ people: 'signed' });
  });

  test('is decided between its marks, the outer first; the next change is the nearest date to come', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    const a = whoMarks('b_a', { people: 'signed' });
    const b = whoMarks('b_b', { until: '2026-12-11T00:00:00.000Z' });
    const c = whoMarks('b_c', { people: 'members', levels: ['gold'] });
    const d = whoMarks('b_d', { people: 'guests', from: '2026-12-20T00:00:00.000Z' });
    const html = `<main>${a.open}[signed ${b.open}[soon gone]${b.close}]${a.close}${c.open}[gold]${c.close}${d.open}[later]${d.close}</main>`;
    expect(hasWho(html)).toBe(true);
    expect(whoAsksVisitor(html)).toBe(true);
    expect(whoAsksVisitor(`${b.open}x${b.close}`)).toBe(false);
    expect(showWho(html, { levels: null, now })).toBe('<main></main>');
    expect(showWho(html, { levels: [], now })).toBe('<main>[signed [soon gone]]</main>');
    expect(showWho(html, { levels: ['gold'], now: new Date('2026-12-12T00:00:00Z') })).toBe('<main>[signed ][gold]</main>');
    expect(showWho(html, { levels: null, now: new Date('2026-12-21T00:00:00Z') })).toBe('<main>[later]</main>');
    expect(nextWhoChange(html, now)?.toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(nextWhoChange(html, new Date('2027-01-01T00:00:00Z'))).toBeNull();
  });
});

describe('a block with a condition, drawn', () => {
  const blocks = normalizeBlocks([text('For members', { people: 'members', levels: ['gold'] }), text('Only in Romanian', { language: 'ro' }), text('For all')]).blocks as Block[];
  const page = { slug: 'club', title: 'Club', description: '', inMenu: true, blocks };

  test('on the site: between marks for the server, and not at all in another language', () => {
    const site = normalizeSite({ name: 'S', languages: ['ro'] });
    const html = renderPage(site, siteStyle, page, []);
    expect(html).toMatch(/<!--uhlaka:who b_\w+ members:gold - --->/);
    expect(html).toContain('For members');
    expect(html).not.toContain('Only in Romanian');
    // Nor in what the page says of itself to search engines.
    expect(html).toContain('<meta name="description" content="For all.">');
    expect(renderPage({ ...site, language: 'ro' }, siteStyle, page, [])).toContain('Only in Romanian');
  });

  test('in the editor: drawn, with who sees it in words, and no marks', () => {
    const site = { ...normalizeSite({ name: 'S', languages: ['ro'] }), levelNames: { gold: 'Gold' } };
    const body = renderParts(site, siteStyle, page, [], true).body;
    expect(body).toContain('data-who="Members: Gold"');
    expect(body).toContain('Only in Romanian');
    expect(body).not.toContain('uhlaka:who');
  });
});

describe('on the runtime and in a static export', () => {
  test('a visitor gets the page without what is not for them, kept by no cache; an export leaves out what is for some', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    try {
      await store.setSiteStyle(plain);
      await store.publishSiteStyle();
      await store.setSite({ name: 'Atelier', url: 'https://example.com' });
      await store.setVisitorSettings({ on: true, signup: 'open', levels: [{ id: 'gold', name: 'Gold' }] });
      await store.savePage({ slug: '', title: 'Home', blocks: [text('Home.')] });
      await store.publish('');
      const past = '2020-01-01T00:00:00Z';
      const future = '2099-01-01T00:00:00Z';
      await store.savePage({
        slug: 'club',
        title: 'Club',
        blocks: [text('Welcome, guest.', { people: 'guests' }), text('The gold recipe.', { people: 'members', levels: ['gold'] }), text('Sale is over.', { until: past }), text('Sale is on.', { from: past, until: future }), text('Open to all.')],
      });
      await store.publish('club');
      await store.savePage({ slug: 'dated', title: 'Dated', blocks: [text('Sale is on.', { until: future }), text('Open to all.')] });
      await store.publish('dated');
      const runtime = startRuntime(store, { listen: false, log: () => {}, cdnSeconds: 600 });
      try {
        const guest = await runtime.fetch(new Request('https://example.com/club/'));
        const html = await guest.text();
        expect(html).toContain('Welcome, guest.');
        expect(html).not.toContain('gold recipe');
        expect(html).not.toContain('Sale is over.');
        expect(html).toContain('Sale is on.');
        expect(html).not.toContain('uhlaka:who');
        expect(guest.headers.get('cache-control')).toBe('private, no-store');
        expect(guest.headers.get('etag')).toBeNull();

        // A member of the level, signed in.
        await runtime.fetch(new Request('https://example.com/_/account/signin'));
        const id = crypto.randomUUID();
        const db = store.database();
        await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', [id, 'ana@example.com', 'Ana', await Bun.password.hash('long enough pass', { algorithm: 'argon2id' }), 'en', new Date().toISOString(), new Date().toISOString()]);
        await db.run('INSERT INTO visitor_levels (visitor_id, level) VALUES (?, ?)', [id, 'gold']);
        const signed = await runtime.fetch(new Request('https://example.com/_/account/signin', { method: 'POST', headers: { origin: 'https://example.com', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email: 'ana@example.com', current: 'long enough pass', back: '/club/' }).toString() }));
        const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;
        const member = await (await runtime.fetch(new Request('https://example.com/club/', { headers: { cookie } }))).text();
        expect(member).toContain('The gold recipe.');
        expect(member).not.toContain('Welcome, guest.');

        // Only dates: the same for everyone, and a cache in between keeps it only until the next date.
        const dated = await runtime.fetch(new Request('https://example.com/dated/'));
        expect(await dated.text()).toContain('Sale is on.');
        expect(dated.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate, s-maxage=600');

        // Accounts turned off: everyone is a visitor not signed in, and the page still opens.
        await store.setVisitorSettings({ on: false, signup: 'open', levels: [{ id: 'gold', name: 'Gold' }] });
        const off = await runtime.fetch(new Request('https://example.com/club/', { headers: { cookie } }));
        expect(off.status).toBe(200);
        expect(await off.text()).toContain('Welcome, guest.');
      } finally {
        runtime.stop();
      }

      const files = await exportedFiles(store);
      const exported = String(files.get('club/index.html'));
      expect(exported).toContain('Welcome, guest.');
      expect(exported).not.toContain('gold recipe');
      expect(exported).not.toContain('Sale is over.');
      expect(exported).toContain('Sale is on.');
      expect(exported).not.toContain('uhlaka:who');
      // The site's public data holds nothing that is not the same for everyone.
      const data = String(files.get('club/index.json'));
      expect(data).not.toContain('gold recipe');
      expect(data).not.toContain('Welcome, guest.');
      expect(data).toContain('Open to all.');
      expect(serverOnly(new Map([['club/index.html', renderPage(await store.site(), siteStyle, { slug: 'club', title: 'C', description: '', inMenu: false, blocks: normalizeBlocks([text('x', { people: 'signed' })]).blocks }, [])]]))).toContain('who');
    } finally {
      await store.close();
    }
  });
});
