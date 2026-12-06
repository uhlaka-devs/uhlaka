/**
 * ADR 0113: a page kept apart from its frame and joined when it is served is
 * the page drawn whole, byte for byte, after every kind of change; and a
 * change only the frame shows draws the frames, not the pages.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SiteBuilder } from '../src/site/built.ts';
import { publishedSite } from '../src/site/export.ts';
import type { Store } from '../src/site/store.ts';
import { frameSite, MENU, text } from './frame-site.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-frame-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Every file the server serves is the one an export draws whole. */
async function same(store: Store, builder: SiteBuilder): Promise<string[]> {
  const whole = await publishedSite(store, true);
  const differ: string[] = [];
  for (const [path, contents] of whole) {
    if (typeof contents !== 'string') continue;
    const served = new TextDecoder().decode((await builder.file(path))?.body ?? new Uint8Array());
    if (served !== contents) { differ.push(path); if (differ.length === 1) { let i = 0; while (served[i] === contents[i]) i++; console.log(path, JSON.stringify(contents.slice(i - 60, i + 80)), JSON.stringify(served.slice(i - 60, i + 80))); } }
  }
  return differ;
}

describe('the page frame kept apart (ADR 0113)', () => {
  test('joined pages are the pages drawn whole, and a frame change draws only frames', async () => {
    const store = await frameSite(join(dir, 'site.db'));
    const builder = new SiteBuilder(store, { freshMs: 0 });
    try {
      const first = await builder.build();
      expect(await same(store, builder)).toEqual([]);
      const pages = (first?.files ?? 0) - 7;
      expect(pages).toBeGreaterThan(50);
      // A frame is a file of the site no visitor can ask for.
      expect(await builder.file('.frames/en/standard.json')).not.toBeNull();

      const site = async (change: Record<string, unknown>) => store.setSite({ ...(await store.site()), ...change });
      // Only the frames (seven), the two pages for an address that does not exist, and what names the site itself are drawn.
      const frameOnly: [string, () => Promise<unknown>][] = [
        ['a new name', () => site({ name: 'Atelier <Two> "&"' })],
        ['a new menu', () => site({ menu: [...MENU, { label: 'Fair', target: { kind: 'url', href: '/events/fair/' }, children: [] }] })],
        ['a new footer', () => site({ footer: 'Oak & pine' })],
        ['no breadcrumbs', () => site({ breadcrumbs: false })],
        ['breadcrumbs again', () => site({ breadcrumbs: undefined })],
        ['a new address', () => site({ url: 'https://other.example' })],
        ['a pop-up shown everywhere', async () => {
          await store.saveSection({ slug: 'offer', title: 'Offer', blocks: [text('Twenty percent off.')], popup: { where: 'all', when: 'now', often: 'visit', look: 'bar' } });
          await store.publishSection('offer');
        }],
      ];
      for (const [what, change] of frameOnly) {
        await change();
        const built = await builder.build();
        expect({ what, differ: await same(store, builder) }).toEqual({ what, differ: [] });
        expect({ what, few: (built?.drawn ?? 0) <= 16 }).toEqual({ what, few: true });
      }

      // A new post in the sidebar's list draws the frames that list it, not every page.
      await store.saveEntry('posts', { slug: 'post-7', title: 'Post 7', date: '2026-01-07', categories: ['Oak'], blocks: [text('Words of post 7.')] });
      await store.publishEntry('posts', 'post-7');
      const added = await builder.build();
      expect(await same(store, builder)).toEqual([]);
      expect(added?.drawn ?? 0).toBeLessThan(pages / 2);
    } finally {
      await store.close();
    }
  });
});
