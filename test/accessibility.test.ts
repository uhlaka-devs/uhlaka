/**
 * What the owner wrote that makes a page harder to use (ADR 0132 d4), said
 * by the site check and never stopping anything; the accessibility statement
 * a new page may start from (d5); and the program's own markup that the
 * browser test (e2e/accessibility.cjs) holds to WCAG 2.1 AA: the skip link,
 * a carousel's name and place in the keyboard's order, and a refused form
 * that goes back to its page.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockContrast, parseSiteStyle, PAGE_STARTS, pageStartBlocks, PATTERN_WORDS, placeholderWords, exampleWordsIn, type SiteStyle } from '../src/core/index.ts';
import { checkAccess, describeCheck } from '../src/site/check.ts';
import { startForms } from '../src/site/forms.ts';
import { slideAttributes } from '../src/blocks/words.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-access-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const page = (main: string): string => `<!doctype html>\n<html lang="en">\n<head><title>A</title></head>\n<body><header><a href="/">Home</a></header><main id="main" tabindex="-1">${main}</main></body></html>`;

describe('what the owner wrote, checked (d4)', () => {
  test('a heading level skipped', () => {
    const files = new Map<string, string | Uint8Array>([
      ['index.html', page('<h1>Welcome</h1><h2>Us</h2><h3>Team</h3>')],
      ['about/index.html', page('<h2>About</h2><p>Words.</p>')],
      ['prices/index.html', page('<h1>Prices</h1><h3>Basic</h3><h2>More</h2><h4>Small</h4>')],
    ]);
    expect(checkAccess(files)).toEqual([
      { problem: 'skipped', pages: ['/prices/'], text: 'h1 → h3' },
      { problem: 'skipped', pages: ['/prices/'], text: 'h2 → h4' },
    ]);
  });

  test('a link that says only "here", in any interface language, and a link with no words', () => {
    const files = new Map<string, string | Uint8Array>([
      ['index.html', page('<h1>A</h1><p>Read <a href="/a/">here</a>, <a href="/b/">Click aici</a> or <a href="/c/">Read more…</a>.</p><a href="/d/"><svg></svg></a><a href="/e/"><img src="/x.png" alt="Our shop"></a><a href="/f/" aria-label="Cart"><svg></svg></a><a href="/g/">Our prices</a>')],
      ['old/index.html', '<meta http-equiv="refresh" content="0; url=/"><a href="/">here</a>'],
    ]);
    expect(checkAccess(files)).toEqual([
      { problem: 'empty', pages: ['/'] },
      { problem: 'vague', pages: ['/'], text: 'Click aici' },
      { problem: 'vague', pages: ['/'], text: 'here' },
      { problem: 'vague', pages: ['/'], text: 'Read more…' },
    ]);
  });

  test('only the main part is read: the header and footer are the program\'s', () => {
    expect(checkAccess(new Map([['index.html', '<html><body><header><a href="/">here</a><h3>x</h3></header><main><h1>A</h1></main></body></html>']]))).toEqual([]);
  });

  test('said in plain lines on the command line, as warnings', () => {
    const { problems, warnings } = describeCheck({ broken: [], unnamed: [], access: [{ problem: 'vague', pages: ['/'], text: 'here' }, { problem: 'contrast', pages: ['/about/'], text: '2.1' }] });
    expect(problems).toEqual([]);
    expect(warnings).toEqual(['/ has a link that says only "here"; say where it leads', '/about/ has a block whose own colours read at 2.1 : 1; text needs 4.5 : 1']);
  });

  test("a block's own colours, read against the style's where it leaves one out, in light and in dark", () => {
    const style = parseSiteStyle(plain).siteStyle as SiteStyle;
    expect(blockContrast(undefined, style)).toBeNull();
    expect(blockContrast({ paddingBlock: { token: 'md' } }, style)).toBeNull();
    // Black on white reads; pale grey on white does not.
    expect(blockContrast({ color: { value: '#000000' }, background: { value: '#ffffff' } }, style)).toBeNull();
    expect(blockContrast({ color: { value: '#cccccc' }, background: { value: '#ffffff' } }, style)).toBe(1.6);
    // Only a background: the style's own text is read on it, in each scheme; a white background under dark mode's light text fails.
    expect(blockContrast({ background: { value: '#ffffff' } }, style)).not.toBeNull();
    // A button's words on its own colour.
    expect(blockContrast({ buttonColor: { value: '#ffffff' }, buttonBackground: { value: '#eeeeee' } }, style)).toBe(1.1);
  });
});

describe('an accessibility statement (d5)', () => {
  test('a page may start from one: what the site does, then where to write', () => {
    expect(PAGE_STARTS.map((s) => s.id)).toContain('accessibility');
    const blocks = pageStartBlocks('accessibility');
    expect(blocks.map((b) => b.type)).toEqual(['text', 'group']);
    expect(JSON.stringify(blocks[0]?.content)).toContain(PATTERN_WORDS.a11yStandard);
  });

  test('its words may be published as they are', () => {
    expect(exampleWordsIn(pageStartBlocks('accessibility').slice(0, 1), placeholderWords())).toEqual([]);
  });
});

describe("the program's own markup", () => {
  test('a carousel is named and reached by Tab; nothing while it does not slide', () => {
    expect(slideAttributes(true, 'en', 'Our work')).toMatchObject({ tabindex: 0, 'aria-label': 'Our work' });
    expect(slideAttributes(true, 'en', '')).toMatchObject({ 'aria-label': 'Slides' });
    expect(slideAttributes(false, 'en', 'Our work')).toEqual({});
  });

  test('a form refused on a site without an address goes back to its page, not to a page of plain words', async () => {
    const store = await Store.open(join(dir, 'forms.db'));
    try {
      await store.setSite({ name: 'Atelier' });
      const forms = startForms(store, { listen: false, log: () => {} });
      const post = (headers: Record<string, string>) =>
        forms.fetch(new Request('http://127.0.0.1:4321/send', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: 'form=nothing&back=/contact/' }), '3.3.3.3');
      const back = await post({ origin: 'http://127.0.0.1:4321' });
      expect([back.status, back.headers.get('location')]).toEqual([303, 'http://127.0.0.1:4321/contact/#f-nothing-failed']);
      // Without an origin, the answer is still a line.
      expect(await (await post({})).text()).toBe('Not sent.\n');
      // An origin that is not an address is not followed.
      expect((await post({ origin: 'null' })).status).toBe(400);
    } finally {
      await store.close();
    }
  });
});
