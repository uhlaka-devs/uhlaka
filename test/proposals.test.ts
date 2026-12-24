/**
 * Proposals (ADR 0166): changes to several pages, the menu and the style kept
 * apart from the site, seen at one link, accepted all at once by the owner or
 * refused, and taken back.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizePage, type Page, postsType, type SiteStyle } from '../src/core/index.ts';
import { inProposal, proposals, proposedStore } from '../src/site/proposals.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { localShared } from '../src/site/shared.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const PUBLIC = 'https://cms.example.com';
const hero = (title: string) => [{ type: 'hero', content: { title } }];
const recoloured = (): SiteStyle => {
  const style = structuredClone(plain) as unknown as SiteStyle;
  (style.tokens.color as Record<string, string>).accent = '#a1115c';
  return style;
};

let dir: string;
let store: Store;

const fresh = async (): Promise<void> => {
  dir = await mkdtemp(join(tmpdir(), 'uhlaka-proposals-'));
  store = await Store.open(join(dir, 'site.db'));
  await store.setSite({ name: 'S', url: 'https://example.com', footer: 'Old footer', types: [postsType()] });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.savePage({ slug: '', title: 'Home', blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'To ' }, { text: 'about', link: { href: '/about/' } }] }] } }] });
  await store.savePage({ slug: 'about', title: 'About', inMenu: true, blocks: hero('About us') });
  await store.savePage({ slug: 'old', title: 'Old', inMenu: true, blocks: hero('An old page') });
  await store.savePage({ slug: 'secret', title: 'Secret', blocks: hero('Only with the password') });
  await store.savePage({ slug: 'unready', title: 'Unready', inMenu: true, blocks: hero('Nobody sees this yet') });
  for (const slug of ['', 'about', 'old', 'secret']) await store.publish(slug);
  await store.lockPage('secret', 'open sesame');
};
const gone = async (): Promise<void> => {
  await store.close();
  await rm(dir, { recursive: true, force: true });
};

describe('a proposal, over the store', () => {
  const ana = { userId: 'ana' };
  let service: ReturnType<typeof proposals>;
  const all = async () => JSON.stringify([await store.pageRows(), await store.site(), await store.siteStyle(), await store.publishedSiteStyle()]);
  /** A proposal that changes a page, adds one, takes one away, and changes the footer and the style. */
  const written = async (): Promise<string> => {
    const { id } = await service.start({ title: 'A new look', note: 'Why' }, ana);
    const over = proposedStore(store, id);
    await over.savePage({ slug: 'about', title: 'About', inMenu: true, blocks: hero('Who we are now') });
    await over.savePage({ slug: 'services', title: 'Services', inMenu: true, blocks: hero('What we do') });
    await over.putInTrash('page', 'old');
    await over.setSite({ ...(await over.site()), footer: 'New footer', name: 'Another name' });
    await over.setSiteStyle(recoloured());
    return id;
  };

  beforeEach(async () => {
    await fresh();
    service = proposals(store, localShared());
  });
  afterEach(gone);

  test('changes nothing of the site or its drafts, and shows both together inside', async () => {
    const before = await all();
    const id = await written();
    expect(await all()).toBe(before);
    const over = proposedStore(store, id);
    expect((await over.pages()).map((p) => p.slug)).toEqual(['', 'about', 'secret', 'unready', 'services']);
    expect((await over.published()).map((p) => p.slug)).toEqual(['', 'about', 'secret', 'services']);
    expect((await over.draft('about'))?.blocks[0]?.content.title).toBe('Who we are now');
    // Only what frames the pages is part of a proposal: the site's name is not.
    expect([(await over.site()).footer, (await over.site()).name]).toEqual(['New footer', 'S']);
    expect((await over.siteStyle())?.tokens.color.accent).toBe('#a1115c');
    const { changes } = await service.read(id, ana);
    expect(changes.map((c) => [c.what, c.how, c.title])).toEqual([
      ['page:about', 'changed', 'About'],
      ['page:old', 'removed', 'Old'],
      ['page:services', 'new', 'Services'],
      ['site:footer', 'changed', ''],
      ['style', 'changed', ''],
    ]);
  });

  test('what is put back as the site has it is no longer a change', async () => {
    const id = await written();
    const over = proposedStore(store, id);
    await over.savePage((await store.draft('about')) as Page);
    await over.putInTrash('page', 'services');
    await over.savePage((await store.draft('old')) as Page);
    await over.setSite(await store.site());
    await over.setSiteStyle(plain);
    expect((await service.read(id, ana)).changes).toEqual([]);
    await expect(service.send(id, {}, ana)).rejects.toThrow('changes nothing');
  });

  test('refuses every other write where it would be made', async () => {
    const { id } = await service.start({ title: 'P' }, ana);
    const over = proposedStore(store, id);
    const before = await all();
    for (const write of [
      () => over.publish('about'),
      () => over.movePage('about', 'us'),
      () => over.saveSection({ slug: 'part', title: 'Part', blocks: [] }),
      () => over.saveEntry('posts', { title: 'A post', slug: 'a-post' }),
      () => over.setRedirects([{ from: '/a/', to: '/b/' }]),
      () => over.lockPage('about', 'a password'),
      () => over.setForms([]),
      () => over.publishSiteStyle(),
      () => over.setClosed({}),
      () => over.setProposal(id, { title: 'x' }, ['open']),
      () => over.changeAtOnce({ pages: [], meta: { site: {} } }),
    ]) await expect(write()).rejects.toThrow('not part of a proposal');
    await expect(over.putInTrash('page', '')).rejects.toThrow('home page');
    expect(await all()).toBe(before);
  });

  test('two people working in it do not lose each other\'s pages', async () => {
    const { id } = await service.start({ title: 'P' }, ana);
    const [one, two] = [proposedStore(store, id), proposedStore(store, id)];
    await Promise.all([one.pages(), two.pages()]);
    await one.savePage({ slug: 'one', title: 'One', blocks: [] });
    await two.savePage({ slug: 'two', title: 'Two', blocks: [] });
    expect((await service.read(id, ana)).changes.map((c) => c.name)).toEqual(['one', 'two']);
  });

  test('accepted: every change is on the site at once, and only those', async () => {
    const id = await written();
    const told: string[] = [];
    store.onEvent((event) => void told.push(`${event.name} ${(event.data as { slug?: string }).slug}`));
    const done = await service.accept(id, {}, 'olga');
    expect([done.state, done.decidedBy]).toEqual(['accepted', 'olga']);
    expect((await store.published()).map((p) => p.slug)).toEqual(['', 'about', 'secret', 'services']);
    expect((await store.published()).find((p) => p.slug === 'about')?.blocks[0]?.content.title).toBe('Who we are now');
    expect((await store.site()).footer).toBe('New footer');
    expect((await store.site()).name).toBe('S');
    expect((await store.publishedSiteStyle())?.tokens.color.accent).toBe('#a1115c');
    expect(await store.siteStyleChanged()).toBe(false);
    expect((await store.trash()).map((t) => t.slug)).toEqual(['old']);
    expect(told.sort()).toEqual(['page.published about', 'page.published services']);
    expect((await store.versions('page', 'about')).length).toBe(2);
    // What was being written on another page stays unpublished.
    expect((await store.pages()).find((p) => p.slug === 'unready')?.published).toBe(false);
    await expect(service.accept(id, {}, 'olga')).rejects.toThrow('already decided');
    await expect(proposedStore(store, id).savePage({ slug: 'late', title: 'Late', blocks: [] })).rejects.toThrow('was decided');
  });

  test('taken back: the site is exactly as it was', async () => {
    const id = await written();
    // Unpublished work on a page the proposal changes comes back too.
    await store.savePage({ slug: 'about', title: 'About', inMenu: true, blocks: hero('Half written') });
    const strip = async () => JSON.stringify([(await store.pageRows()).map(({ updated_at: _, ...row }) => row), await store.site(), await store.siteStyle(), await store.publishedSiteStyle()]);
    const before = await strip();
    await expect(service.accept(id, {}, 'olga')).rejects.toMatchObject({ status: 409, more: { clashes: [{ what: 'page:about', why: 'draft' }] } });
    expect(await strip()).toBe(before);
    await service.accept(id, { anyway: true }, 'olga');
    expect((await store.versions('page', 'about')).length).toBe(3);
    const back = await service.takeBack(id, {}, 'olga');
    expect(back.state).toBe('back');
    expect(await strip()).toBe(before);
    // The page it had added is in the trash, not lost.
    expect((await store.trash()).map((t) => t.slug)).toEqual(['services']);
    await expect(service.takeBack(id, {}, 'olga')).rejects.toThrow('only an accepted');
  });

  test('a page it removed and then deleted for good does not come back when it is taken back', async () => {
    const id = await written();
    await service.accept(id, {}, 'olga');
    for (const item of await store.trash()) await store.deleteForGood(item.id);
    // The proposal keeps no copy of it either.
    expect((JSON.parse((await store.proposal(id))!.put_back) as { pages: { slug: string; before: unknown }[] }).pages.find((p) => p.slug === 'old')?.before).toBeNull();
    const back = await service.takeBack(id, {}, 'olga');
    expect(back.state).toBe('back');
    expect((await store.published()).map((p) => p.slug)).not.toContain('old');
    expect((await store.pageRows()).map((p) => p.slug)).not.toContain('old');
  });

  test('names what changed on the site since, when accepting and when taking back', async () => {
    const id = await written();
    await store.savePage({ slug: 'about', title: 'About', inMenu: true, blocks: hero('Changed by hand') });
    await store.publish('about');
    await store.setSite({ ...(await store.site()), footer: 'By hand' });
    await expect(service.accept(id, {}, 'olga')).rejects.toMatchObject({ more: { clashes: [{ what: 'page:about', why: 'moved' }, { what: 'site:footer', why: 'moved' }] } });
    await service.accept(id, { anyway: true }, 'olga');
    await store.setSite({ ...(await store.site()), footer: 'By hand again' });
    await expect(service.takeBack(id, {}, 'olga')).rejects.toMatchObject({ more: { clashes: [{ what: 'site:footer', why: 'moved' }] } });
    // Another page made where a removed one was is never written over.
    await store.savePage({ slug: 'old', title: 'Another', blocks: [] });
    await expect(service.takeBack(id, { anyway: true }, 'olga')).rejects.toThrow('another page is at "/old/"');
  });

  test('is not accepted unseen, with an address already taken, or by two at once', async () => {
    const id = await written();
    const looked = (await service.read(id, ana)).updatedAt;
    await Bun.sleep(5);
    await proposedStore(store, id).savePage({ slug: 'more', title: 'More', blocks: [] });
    await expect(service.accept(id, { seen: looked }, 'olga')).rejects.toMatchObject({ more: { changed: true } });
    const both = await Promise.allSettled([service.accept(id, {}, 'olga'), service.accept(id, {}, 'olga')]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await store.setSite({ ...(await store.site()), languages: ['ro'] });
    const other = await service.start({ title: 'Q' }, ana);
    await proposedStore(store, other.id).savePage({ slug: 'ro/despre', title: 'Despre', blocks: [] });
    await store.translate('about', 'ro');
    await store.saveTranslation('about', 'ro', { ...normalizePage({ slug: 'ro/despre', title: 'Despre noi' }).page, blocks: (await store.locate('ro/about'))?.blocks });
    await expect(service.accept(other.id, {}, 'olga')).rejects.toThrow('already the address');
  });

  test('refused with a note, worked on again and sent again; forgotten 30 days after it was decided', async () => {
    const id = await written();
    await service.send(id, { note: 'Look' }, ana);
    expect(await store.proposalsWaiting()).toBe(1);
    expect((await service.refuse(id, { note: 'The colour is too strong' }, 'olga')).answer).toBe('The colour is too strong');
    await proposedStore(store, id).setSiteStyle(plain);
    expect((await service.read(id, ana)).state).toBe('open');
    await service.send(id, {}, ana);
    await service.refuse(id, {}, 'olga');
    await store.forgetOldProposals(new Date(Date.now() + 29 * 86_400_000));
    expect((await store.proposals()).length).toBe(1);
    await store.forgetOldProposals(new Date(Date.now() + 31 * 86_400_000));
    expect((await store.proposals()).length).toBe(0);
    expect(await store.proposalChanges(id)).toEqual([]);
  });

  test('a page in another language is proposed with its page', async () => {
    await store.setSite({ ...(await store.site()), languages: ['ro'] });
    const { id } = await service.start({ title: 'P' }, ana);
    const proposal = await service.read(id, ana);
    await inProposal(store, proposal, async () => {
      const over = proposedStore(store, id);
      await over.translate('about', 'ro');
      await over.saveTranslation('about', 'ro', { slug: 'ro/despre', title: 'Despre', blocks: (await over.locate('ro/about'))?.blocks });
    });
    expect((await store.published()).map((p) => p.slug)).not.toContain('ro/despre');
    await service.accept(id, {}, 'olga');
    expect((await store.published()).map((p) => p.slug)).toContain('ro/despre');
  });
});

describe('proposals, on a served site', () => {
  let editor: EditorServer;
  const cookies: Record<string, string> = {};
  const call = async (who: string, method: string, path: string, body?: unknown, proposal = '') => {
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', cookie: cookies[who] ?? '', ...(proposal ? { 'x-uhlaka-proposal': proposal } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    // biome-ignore lint/suspicious/noExplicitAny: answers read by name in each test
    return { status: response.status, data: (await response.json()) as any };
  };
  const program = async (key: string, method: string, path: string, body?: unknown) => {
    const response = await editor.fetch(new Request(`${PUBLIC}/api/v1${path}`, { method, headers: { host: 'cms.example.com', authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    // biome-ignore lint/suspicious/noExplicitAny: answers read by name in each test
    return { status: response.status, data: (await response.json()) as any };
  };
  const keyFor = async (who: string, scopes: string[], review = false): Promise<string> => String((await call(who, 'POST', '/api/keys', { name: `${who} ${scopes.join()} ${review}`, scopes, review })).data.secret);
  const open = async (path: string) => {
    const response = await editor.fetch(new Request(`${PUBLIC}${path}`, { headers: { host: 'cms.example.com' }, redirect: 'manual' }));
    return { status: response.status, headers: response.headers, html: await response.text() };
  };

  beforeEach(async () => {
    await fresh();
    editor = await startEditor(store, { listen: false, public: PUBLIC, log: () => {} });
    for (const [who, role] of [['olga', 'owner'], ['ana', 'editor'], ['dan', 'author']] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role, password: 'a long enough password' });
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
  });
  afterEach(async () => {
    editor.stop();
    await gone();
  });

  test('an editor works in one with the admin\'s own calls, and the owner accepts it', async () => {
    const id = (await call('ana', 'POST', '/api/proposals', { title: 'A new look' })).data.proposal.id as string;
    const inside = (method: string, path: string, body?: unknown) => call('ana', method, path, body, id);
    // The style and the settings are the owner's, except inside a proposal, where they change nothing yet.
    expect((await call('ana', 'PUT', '/api/site', { site: {} })).status).toBe(403);
    expect((await inside('PUT', '/api/site', { site: { ...(await store.site()), footer: 'New footer' } })).status).toBe(200);
    expect((await inside('PUT', '/api/style', { style: recoloured() })).status).toBe(200);
    const page = await inside('GET', '/api/page?slug=about');
    const saved = await inside('PUT', '/api/page', { page: { ...page.data.page, blocks: hero('Who we are now') }, revision: page.data.revision });
    expect(saved.status).toBe(200);
    // Someone else saved it in the same proposal: said, as for a draft.
    expect((await inside('PUT', '/api/page', { page: page.data.page, revision: page.data.revision })).status).toBe(409);
    expect((await inside('PUT', '/api/v1/page', { page: { slug: 'services', title: 'Services', inMenu: true, blocks: hero('What we do') } })).status).toBe(201);
    expect((await inside('DELETE', '/api/page?slug=old')).status).toBe(200);
    const state = (await inside('GET', '/api/state')).data;
    expect([state.proposal.title, state.site.footer, state.siteStyle.tokens.color.accent]).toEqual(['A new look', 'New footer', '#a1115c']);
    expect(state.pages.map((p: { slug: string }) => p.slug)).toEqual(['', 'about', 'secret', 'unready', 'services']);
    for (const [method, path, body] of [
      ['POST', '/api/publish', { slug: 'about' }],
      ['POST', '/api/move', { from: 'about', to: 'us' }],
      ['PUT', '/api/page', { kind: 'posts', page: { title: 'A post', slug: 'a-post' } }],
      ['PUT', '/api/page', { kind: 'template:posts', page: { blocks: [] } }],
      ['POST', '/api/style/publish', {}],
      ['PUT', '/api/forms', { forms: [] }],
      ['POST', '/api/keys', { name: 'x', scopes: ['read'] }],
    ] as const) expect([path, [403, 409].includes((await inside(method, path, body)).status)]).toEqual([path, true]);
    // Outside, nothing changed.
    const outside = (await call('olga', 'GET', '/api/state')).data;
    expect([outside.proposal, outside.site.footer, outside.siteStyleChanged, outside.pages.length]).toEqual([null, 'Old footer', false, 5]);

    expect((await call('ana', 'POST', '/api/proposals/send', { id })).status).toBe(200);
    expect((await call('olga', 'GET', '/api/state')).data.proposalsWaiting).toBe(1);
    for (const what of ['accept', 'refuse', 'back']) expect((await call('ana', 'POST', `/api/proposals/${what}`, { id })).status).toBe(403);
    expect((await call('dan', 'GET', '/api/proposals')).status).toBe(403);
    expect((await call('dan', 'GET', '/api/state', undefined, id)).status).toBe(403);
    const list = (await call('olga', 'GET', '/api/proposals')).data;
    expect([list.waiting, list.proposals[0].by, list.proposals[0].changes.length]).toEqual([1, 'ana', 5]);
    expect((await call('olga', 'POST', '/api/proposals/accept', { id, seen: list.proposals[0].updatedAt })).status).toBe(200);
    await editor.draw();
    const live = await open('/services/');
    expect(live.html).toContain('What we do');
    expect(live.html).toContain('New footer');
    expect((await open('/old/')).status).toBe(404);
    expect((await inside('GET', '/api/state')).status).toBe(409);
    const log = (await store.activity({ limit: 20 })).filter((l) => l.action.startsWith('proposal')).map((l) => `${l.who} ${l.action} ${l.target}`);
    expect(log[0]).toBe('olga proposal.published A new look');
    expect(log).toContain('ana proposal.saved A new look');
    expect((await store.activity({ limit: 50 })).some((l) => l.action === 'settings.saved' || l.action === 'page.saved')).toBe(false);

    expect((await call('olga', 'POST', '/api/proposals/back', { id })).status).toBe(200);
    await editor.draw();
    expect((await open('/old/')).html).toContain('An old page');
    expect((await open('/services/')).status).toBe(404);
    expect((await open('/')).html).toContain('Old footer');
  });

  test('is seen whole at one link, by anyone who has it', async () => {
    const id = (await call('ana', 'POST', '/api/proposals', { title: 'A <new> look' })).data.proposal.id as string;
    await call('ana', 'PUT', '/api/page', { page: { slug: 'services', title: 'Services', inMenu: true, blocks: hero('What we do') } }, id);
    await call('ana', 'DELETE', '/api/page?slug=old', undefined, id);
    await call('ana', 'PUT', '/api/style', { style: recoloured() }, id);
    const { path } = (await call('ana', 'POST', '/api/proposals/link', { id })).data as { path: string };
    const home = await open(path);
    expect(home.status).toBe(200);
    expect(home.headers.get('cache-control')).toBe('private, no-store');
    expect(home.headers.get('x-robots-tag')).toContain('noindex');
    expect(home.headers.get('referrer-policy')).toBe('no-referrer');
    expect(home.html).toContain('A &lt;new&gt; look');
    expect(home.html).toContain('#a1115c');
    expect(home.html).not.toContain('/assets/site.css');
    // Its links stay in the preview, the new page in the menu, the removed one out of it, and no draft of anyone's.
    expect(home.html).toContain(`href="${path}about/"`);
    expect(home.html).toContain(`href="${path}services/"`);
    expect(home.html).not.toContain(`href="${path}old/"`);
    expect(home.html).not.toContain('Unready');
    expect((await open(`${path}services/`)).html).toContain('What we do');
    expect((await open(`${path}old/`)).status).toBe(404);
    expect((await open(`${path}unready/`)).status).toBe(404);
    // A page behind a password is asked for on the site itself.
    const locked = await open(`${path}secret/`);
    expect([locked.status, locked.headers.get('location')]).toEqual([302, '/secret/']);
    expect((await open(`${path.slice(0, -2)}x/`)).status).toBe(404);
    // The page's own preview link takes no path after it.
    const one = (await call('ana', 'POST', '/api/preview', { kind: 'page', slug: 'about' })).data.path as string;
    expect((await open(one)).status).toBe(200);
    expect((await open(`${one}/old/`)).status).toBe(404);
    await call('olga', 'POST', '/api/proposals/accept', { id });
    expect((await open(`${path}services/`)).headers.get('location')).toBe('/services/');
  });

  test('an agent proposes through the API, and never accepts', async () => {
    const key = await keyFor('olga', ['read', 'write', 'publish']);
    const started = await program(key, 'POST', '/proposals', { title: 'From an agent', note: 'Clearer' });
    expect(started.status).toBe(201);
    const id = started.data.proposal.id as string;
    expect(started.data.proposal.preview).toStartWith(`${PUBLIC}/_/preview/`);
    const read = await program(key, 'GET', `/page?slug=about&proposal=${id}`);
    expect((await program(key, 'PUT', `/proposals/${id}/page`, { page: { ...read.data.page, title: 'About us' }, revision: read.data.revision })).status).toBe(200);
    expect((await program(key, 'PUT', `/proposals/${id}/page`, { page: { slug: 'old' }, remove: true })).data).toEqual({ removed: 'old' });
    expect((await program(key, 'PUT', `/proposals/${id}`, { settings: { url: 'https://evil.example' } })).status).toBe(400);
    const look = await program(key, 'PUT', `/proposals/${id}`, { settings: { footer: 'Agent footer' }, style: recoloured() });
    expect([look.status, look.data.settings.footer, look.data.proposal.changes.length]).toEqual([200, 'Agent footer', 4]);
    expect((await program(key, 'GET', `/pages?proposal=${id}`)).data.pages.map((p: { slug: string }) => p.slug)).not.toContain('old');
    expect((await program(key, 'POST', `/proposals/${id}/send`, {})).data.proposal.state).toBe('sent');
    // The public API has no way to accept one, and takes a proposal nowhere else.
    for (const what of ['accept', 'back', 'refuse']) expect((await program(key, 'POST', `/proposals/${id}/${what}`, {})).status).toBe(404);
    expect((await program(key, 'POST', `/page/publish?proposal=${id}`, { slug: 'about' })).status).toBe(400);
    expect((await store.site()).footer).toBe('Old footer');
    const line = (await store.activity({ limit: 20 })).find((l) => l.action === 'proposal.saved');
    expect([line?.via, line?.target]).toEqual(['olga read,write,publish false', 'From an agent']);
  });

  test('a key that sends for review proposes too, and reaches only its own', async () => {
    const other = (await call('olga', 'POST', '/api/proposals', { title: 'The owner\'s' })).data.proposal.id as string;
    const key = await keyFor('olga', ['read', 'write'], true);
    expect((await program(key, 'PUT', '/page', { page: { slug: 'about', title: 'About' } })).status).toBe(403);
    const id = (await program(key, 'POST', '/proposals', { title: 'Mine' })).data.proposal.id as string;
    expect((await program(key, 'PUT', `/proposals/${id}/page`, { page: { slug: 'new', title: 'New', blocks: [] } })).status).toBe(201);
    expect((await program(key, 'GET', '/proposals')).data.proposals.map((p: { title: string }) => p.title)).toEqual(['Mine']);
    for (const path of [`/proposals/${other}`, `/pages?proposal=${other}`]) expect((await program(key, 'GET', path)).status).toBe(404);
    const author = await keyFor('dan', ['read', 'write']);
    expect((await program(author, 'POST', '/proposals', { title: 'No' })).status).toBe(403);
    const reader = await keyFor('ana', ['read']);
    expect((await program(reader, 'POST', '/proposals', { title: 'No' })).status).toBe(403);
    expect((await program(reader, 'PUT', `/proposals/${id}/page`, { page: { slug: 'x', title: 'X' } })).status).toBe(403);
    expect((await editor.fetch(new Request(`${PUBLIC}/api/v1/pages?proposal=${id}`, { headers: { host: 'cms.example.com' } }))).status).toBe(401);
  });
});
