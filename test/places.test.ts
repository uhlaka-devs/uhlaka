/**
 * Places (ADR 0089 d2, d4, d8): an extension's screen names where it is drawn
 * in the admin, and its block the group of "Add a block" it is listed in. What
 * the format cannot say, an extension cannot do: the side menu has no group of
 * an extension, and no screen is reached only through Extensions.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BLOCK_GROUP_IDS, EXTENSION_FORMAT, EXTENSION_FORMAT_4, parseExtension } from '../src/core/index.ts';
import { listRows, VIEW_PLACES } from '../src/view/index.ts';
import { BLOCK_GROUPS } from '../src/admin/blockGroups.ts';

const read = (path: string): string => readFileSync(resolve(import.meta.dir, '..', path), 'utf8');

const manifest = {
  name: 'pay',
  version: '1.0.0',
  collections: [
    { name: 'settings', fields: [{ key: 'key', kind: 'secret' }] },
    { name: 'payments', fields: [{ key: 'order', kind: 'text' }, { key: 'amount', kind: 'number' }] },
  ],
  actions: [{ name: 'numbers', label: 'Numbers', reads: ['payments'] }],
  views: [
    { spec: 'uhlaka.view/1', id: 'pay.settings', title: 'Pay', place: 'settings.payments', type: 'form', collection: 'settings', singleton: true },
    { spec: 'uhlaka.view/1', id: 'pay.payments', title: 'Card payments', place: 'orders', type: 'list', collection: 'payments', filter: [{ field: 'order', op: 'eq', value: { $order: true } }] },
    { spec: 'uhlaka.view/1', id: 'pay.report', title: 'Payments', place: 'stats', type: 'report', action: 'numbers' },
  ],
};
const CODE = 'export const actions = {};';
const parse = (views: unknown[], format = EXTENSION_FORMAT) => parseExtension({ format, manifest: { ...manifest, views }, code: CODE });

describe('a screen names its place', () => {
  test('in the fifth format, each one, from a closed list', () => {
    const { pkg, problems } = parse(manifest.views);
    expect(problems).toEqual([]);
    expect(pkg!.manifest.views.map((v) => v.place)).toEqual(['settings.payments', 'orders', 'stats']);
    const [settings] = manifest.views;
    expect(parse([{ ...settings, place: undefined }]).problems).toEqual([`views[0]: "place" is where the screen shows: one of ${VIEW_PLACES.join(', ')}`]);
    expect(parse([{ ...settings, place: 'menu' }]).problems).toEqual([`views[0]: "place" is where the screen shows: one of ${VIEW_PLACES.join(', ')}`]);
    // A place is the screen's, not a tab's: inside, it is not part of the view.
    expect(parse([{ spec: 'uhlaka.view/1', id: 'pay.tabs', title: 'Tabs', place: 'settings', type: 'tabs', views: [{ type: 'list', title: 'A', collection: 'payments', place: 'stats' }, { type: 'list', title: 'B', collection: 'payments' }] }]).problems).toEqual([
      'views[0].views[0]: "place" is not part of uhlaka.view/1',
    ]);
  });

  test('on an order, a list of what is of that order, and nowhere else the order', () => {
    const [settings, payments] = manifest.views;
    const says = 'a screen placed in "orders" is a list whose filter names the order: {"field": "order", "op": "eq", "value": {"$order": true}}';
    expect(parse([{ ...payments, filter: undefined }]).problems).toEqual([`views[0]: ${says}`]);
    expect(parse([{ ...settings, place: 'orders' }]).problems).toEqual([`views[0]: ${says}`]);
    expect(parse([{ ...payments, place: 'settings' }]).problems).toEqual(['views[0].filter[0]: {"$order": true} is only for a screen placed in "orders"']);
  });

  test('the fourth format is still read: its screens go to Settings, a report to Statistics', () => {
    const old = manifest.views.map(({ place: _, ...v }) => v);
    const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT_4, manifest: { ...manifest, views: [old[0], old[2]] }, code: CODE });
    expect(problems).toEqual([]);
    expect(pkg!.manifest.views.map((v) => v.place)).toEqual(['settings', 'stats']);
    // It cannot name a place: that is the fifth format's.
    expect(parse(manifest.views.slice(0, 1), EXTENSION_FORMAT_4).problems).toEqual([`the screen "pay.settings": a place needs ${EXTENSION_FORMAT}`]);
  });

  test('a list on an order shows that order\'s rows, and none while no order is open', () => {
    const rows = [{ id: '1', order: 'a' }, { id: '2', order: 'b' }];
    const filter = [{ field: 'order', op: 'eq' as const, value: { $order: true as const } }];
    expect(listRows(rows, filter, undefined, { order: 'b' }).map((r) => r.id)).toEqual(['2']);
    expect(listRows(rows, filter, undefined)).toEqual([]);
  });
});

describe('the extensions we ship', () => {
  // The others are checked in uhlaka-extensions (ADR 0096 d1).
  test('the statistics put their screen where it belongs', () => {
    const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT, manifest: JSON.parse(read('extensions/stats/manifest.json')), code: CODE });
    expect(problems).toEqual([]);
    expect(Object.fromEntries(pkg!.manifest.views.map((v) => [v.id, v.place]))).toEqual({ 'stats.report': 'stats' });
  });

  test('the statistics the program carries are packed in the fifth format, in Statistics', () => {
    const packed = JSON.parse(read('extensions/stats/stats.uhlaka-extension'));
    expect(packed.format).toBe(EXTENSION_FORMAT);
    expect(packed.manifest.views[0].place).toBe('stats');
  });
});

describe('a block names its group', () => {
  test('the groups an extension may name are those of Add a block', () => {
    expect(BLOCK_GROUPS.map((g) => g.id)).toEqual([...BLOCK_GROUP_IDS]);
  });

  test('Add a block has no group of extensions', () => {
    expect(read('src/admin/App.svelte')).not.toMatch(/id: 'extensions'/);
    expect(read('src/admin/messages.ts')).not.toMatch(/extensions: "From extensions"/);
  });
});

describe('the admin', () => {
  // The side menu is a component of its own, out of App.svelte.
  const app = read('src/admin/NavRail.svelte');
  const nav = app.slice(app.indexOf('<nav class="rail"'), app.indexOf('</nav>'));

  test('the side menu has no group an extension added, only screens inside the Shop and People', () => {
    // Content types come first (ADR 0094): a button for the owner, a name for the others.
    const groups = [...nav.matchAll(/<(?:span|button)[^\n]*?class="group"[^\n]*?>\{([^}]+)\}<\/(?:span|button)>/g)].map((m) => m[1]);
    // The first two are the short menu of someone working in a proposal (ADR 0166 d3).
    expect(groups).toEqual(['t.nav.groups.content', 't.nav.groups.design', 't.nav.groups.types', 't.nav.groups.types', 't.nav.groups.content', 't.nav.groups.design', 't.nav.groups.people', 't.nav.groups.shop', 't.nav.groups.tools']);
    expect(nav.match(/class="group"/g)?.length).toBe(groups.length);
    // Nothing in the menu is drawn from what an extension declares, but its screens of the Shop and of People, inside those groups (ADR 0114 d6, ADR 0115 d4).
    const people = nav.slice(nav.indexOf('{t.nav.groups.people}'), nav.indexOf('{t.nav.groups.tools}'));
    expect(nav.replace(people, '')).not.toMatch(/extensions\b[^'"]*\.(views|blocks|map|flatMap)|\{#each [^}]*extension/);
    expect([...people.matchAll(/\{#each ([^ ]+)/g)].map((m) => m[1])).toEqual(['peopleScreens', 'shopScreens']);
    expect(people.indexOf('peopleScreens')).toBeLessThan(people.indexOf('{t.nav.groups.shop}'));
    expect(people.lastIndexOf('shopScreens')).toBeGreaterThan(people.indexOf('{t.nav.groups.shop}'));
    expect(app).toMatch(/const shopScreens = \$derived\([^\n]*doc\.place === 'shop'/);
    expect(app).toMatch(/const peopleScreens = \$derived\([^\n]*doc\.place === 'people'/);
  });

  test('Extensions opens no screen: it says where each one shows', () => {
    const screen = read('src/admin/Extensions.svelte');
    expect(screen).not.toContain('data-extension-view');
    expect(screen).toContain('data-extension-place');
  });

  test('a screen does not name the extension under its title', () => {
    expect(read('src/admin/ExtensionScreen.svelte')).not.toContain('displayName');
    expect(read('src/admin/PlacedViews.svelte')).not.toMatch(/\{extension\.displayName\}/);
  });

  test('each place draws the screens that name it', () => {
    expect(read('src/admin/SitePanel.svelte')).toContain('place="settings"');
    const shop = read('src/admin/ShopSettings.svelte');
    for (const place of ['settings.payments', 'settings.delivery', 'settings.invoices']) expect(shop).toContain(`place="${place}"`);
    expect(read('src/admin/Orders.svelte')).toContain('place="orders"');
    expect(read('src/admin/Stats.svelte')).toContain("v.place === 'stats'");
  });
});
