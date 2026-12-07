/**
 * Deploy as static site, step 2 (ADR 0086 d3, d5): Cloudflare Pages and GitHub
 * Pages, each against a small stand-in for its API that keeps what it was sent.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudflareKey, gitBlobId, githubPagesAddress, slugOf } from '../src/site/hosts.ts';
import { Store } from '../src/site/store.ts';
import { uploads } from '../src/site/upload.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-hosts-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

let made = 0;
async function site(url = 'https://atelier-ana.ro'): Promise<Store> {
  const store = await Store.open(join(dir, `site-${++made}.db`));
  await store.setSite({ name: 'Atelier Ana', language: 'ro', url });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.publish((await store.savePage({ slug: '', title: 'Acasă', blocks: [{ id: 'a', type: 'text', content: { text: 'Bun venit' } }] })).slug);
  await store.publish((await store.savePage({ slug: 'despre', title: 'Despre', blocks: [] })).slug);
  return store;
}
const quiet = { log: () => {} };

/** Cloudflare Pages as far as Uhlaka speaks to it: accounts, projects, files by key, deployments. */
function fakeCloudflare() {
  const kept = new Map<string, { value: string; type: string }>();
  const deployments: { manifest: Record<string, string>; branch: string; redirects: boolean }[] = [];
  const uploaded: string[] = [];
  const projects = [{ name: 'atelier', subdomain: 'atelier-3x.pages.dev', production_branch: 'main' }];
  const fetcher = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const path = url.replace('https://api.cloudflare.com/client/v4', '');
    const auth = new Headers(init.headers).get('authorization');
    const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    if (path.startsWith('/pages/assets/')) {
      if (auth !== 'Bearer jwt-1') return Response.json({ success: false, errors: [{ message: 'bad jwt' }] }, { status: 401 });
      if (path === '/pages/assets/check-missing') return ok((body.hashes as string[]).filter((h) => !kept.has(h)));
      if (path === '/pages/assets/upload') {
        for (const f of body as { key: string; value: string; metadata: { contentType: string } }[]) {
          kept.set(f.key, { value: f.value, type: f.metadata.contentType });
          uploaded.push(f.key);
        }
        return ok(null);
      }
      if (path === '/pages/assets/upsert-hashes') return ok(true);
    }
    if (auth !== 'Bearer good') return Response.json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, { status: 403 });
    if (path === '/accounts?per_page=50') return ok([{ id: 'acc1', name: 'Ana' }]);
    if (path === '/accounts/acc1/pages/projects' && method === 'GET') return ok(projects);
    if (path === '/accounts/acc1/pages/projects' && method === 'POST') {
      if (projects.some((p) => p.name === body.name)) return Response.json({ success: false, errors: [{ message: 'taken' }] }, { status: 409 });
      const made = { name: body.name, subdomain: `${body.name}.pages.dev`, production_branch: body.production_branch };
      projects.push(made);
      return ok(made);
    }
    if (path === '/accounts/acc1/pages/projects/atelier') return ok(projects[0]);
    if (path === '/accounts/acc1/pages/projects/atelier/upload-token') return ok({ jwt: 'jwt-1' });
    if (path === '/accounts/acc1/pages/projects/atelier/deployments' && method === 'POST') {
      const form = init.body as FormData;
      deployments.push({ manifest: JSON.parse(String(form.get('manifest'))), branch: String(form.get('branch')), redirects: form.has('_redirects') });
      return ok({ id: 'dep1', url: 'https://abc.atelier-3x.pages.dev' });
    }
    return Response.json({ success: false, errors: [{ message: 'not found' }] }, { status: 404 });
  };
  return { fetcher, kept, deployments, uploaded, projects };
}

describe('Cloudflare Pages', () => {
  test('a key is the contents and the extension, 32 hex digits', () => {
    const a = cloudflareKey('a.html', new TextEncoder().encode('x'));
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(cloudflareKey('b.html', new TextEncoder().encode('x'))).toBe(a);
    expect(cloudflareKey('a.css', new TextEncoder().encode('x'))).not.toBe(a);
  });

  test('only the files Cloudflare lacks are sent, and a deployment names every address', async () => {
    const store = await site();
    const fake = fakeCloudflare();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'cloudflare', token: 'good', siteId: 'acc1/atelier' } });
    const sender = uploads(store, { fetch: fake.fetcher, ...quiet });
    const first = await sender.upload('Ana');
    expect(first).toMatchObject({ ok: true, host: 'Cloudflare Pages', address: 'https://atelier-3x.pages.dev' });
    const manifest = fake.deployments[0]?.manifest ?? {};
    expect(Object.keys(manifest)).toContain('/despre/index.html');
    expect(fake.deployments[0]?.branch).toBe('main');
    const html = [...fake.kept.values()].find((f) => f.type.startsWith('text/html'));
    expect(html).toBeDefined();
    const firstSent = fake.uploaded.length;

    // One page changed: the deployment lists every file again, and only that page goes.
    await store.publish((await store.savePage({ slug: 'despre', title: 'Despre noi', blocks: [] })).slug);
    fake.uploaded.length = 0;
    expect((await sender.upload('Ana')).ok).toBe(true);
    expect(fake.uploaded.length).toBeGreaterThan(0);
    expect(fake.uploaded.length).toBeLessThan(firstSent);
    expect(fake.uploaded).toContain(fake.deployments[1]?.manifest['/despre/index.html'] as string);

    // A page taken down is not in the next deployment: gone from the site.
    await store.deletePage('despre');
    expect((await sender.upload('Ana')).ok).toBe(true);
    expect(Object.keys(fake.deployments[2]?.manifest ?? {})).not.toContain('/despre/index.html');
    await store.close();
  });

  test('the key tested names the account; the projects listed; a new one made with the site\'s name', async () => {
    const store = await site();
    const fake = fakeCloudflare();
    const { cloudflareHost } = await import('../src/site/hosts.ts');
    const host = cloudflareHost({ kind: 'cloudflare', token: 'good', siteId: '', siteName: '', address: '', folder: '', label: '', branch: '', protocol: '', server: '', port: 0, user: '', pin: '' }, fake.fetcher);
    expect(await host.test()).toBe('Ana');
    expect(await host.sites?.()).toEqual([{ id: 'acc1/atelier', name: 'atelier', address: 'https://atelier-3x.pages.dev' }]);
    expect(await host.create?.('Atelier Ana')).toEqual({ id: 'acc1/atelier-ana', name: 'atelier-ana', address: 'https://atelier-ana.pages.dev' });
    // A name the account has already: a few letters after it.
    expect((await host.create?.('Atelier Ana'))?.name).toMatch(/^atelier-ana-[0-9a-f]{6}$/);
    const refused = cloudflareHost({ kind: 'cloudflare', token: 'bad', siteId: '', siteName: '', address: '', folder: '', label: '', branch: '', protocol: '', server: '', port: 0, user: '', pin: '' }, fake.fetcher);
    await expect(refused.test()).rejects.toMatchObject({ problem: 'key' });
    await store.close();
  });
});

/** A repository on GitHub, as far as Uhlaka speaks to it: refs, commits, trees and blobs, kept in memory. */
function fakeGithub(options: { pages?: 'on' | 'off' | 'refused'; existing?: Record<string, string> } = {}) {
  const blobs = new Map<string, Uint8Array>();
  const trees = new Map<string, Map<string, string>>();
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const refs = new Map<string, string>();
  let pages = options.pages ?? 'off';
  let n = 0;
  const posted: string[] = [];
  const blob = (bytes: Uint8Array): string => {
    const id = gitBlobId(bytes);
    blobs.set(id, bytes);
    return id;
  };
  if (options.existing) {
    const files = new Map(Object.entries(options.existing).map(([path, text]) => [path, blob(new TextEncoder().encode(text))]));
    trees.set('t0', files);
    commits.set('c0', { tree: 't0', parents: [], message: 'by hand' });
    refs.set('gh-pages', 'c0');
  }
  const fetcher = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const path = url.replace('https://api.github.com', '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    if (new Headers(init.headers).get('authorization') !== 'Bearer good') return Response.json({ message: 'Bad credentials' }, { status: 401 });
    const repo = '/repos/ana/site';
    if (path === '/user') return Response.json({ login: 'ana', name: 'Ana' });
    if (path.startsWith('/user/repos?')) return Response.json([{ full_name: 'ana/site', permissions: { push: true } }, { full_name: 'ion/other', permissions: { push: false } }]);
    if (path === repo) return Response.json({ full_name: 'ana/site', permissions: { push: true } });
    if (path === `${repo}/git/ref/heads/gh-pages`) return refs.has('gh-pages') ? Response.json({ object: { sha: refs.get('gh-pages') } }) : Response.json({ message: 'Not Found' }, { status: 404 });
    if (path.startsWith(`${repo}/git/commits/`) && method === 'GET') return Response.json({ tree: { sha: commits.get(path.split('/').pop() as string)?.tree } });
    if (path.startsWith(`${repo}/git/trees/`) && method === 'GET') {
      const id = (path.split('/').pop() as string).split('?')[0] as string;
      return Response.json({ tree: [...(trees.get(id) ?? [])].map(([p, sha]) => ({ path: p, type: 'blob', sha })) });
    }
    if (path.startsWith(`${repo}/git/blobs/`) && method === 'GET') return Response.json({ content: Buffer.from(blobs.get(path.split('/').pop() as string) ?? new Uint8Array()).toString('base64') });
    if (path === `${repo}/git/blobs` && method === 'POST') {
      posted.push(body.content);
      return Response.json({ sha: blob(new Uint8Array(Buffer.from(body.content, 'base64'))) });
    }
    if (path === `${repo}/git/trees` && method === 'POST') {
      const files = new Map(body.base_tree ? trees.get(body.base_tree) : []);
      for (const e of body.tree as { path: string; sha: string | null }[]) {
        if (e.sha === null) {
          if (!files.has(e.path)) return Response.json({ message: 'no such path' }, { status: 422 });
          files.delete(e.path);
        } else if (!blobs.has(e.sha)) return Response.json({ message: 'no such blob' }, { status: 422 });
        else files.set(e.path, e.sha);
      }
      const id = `t${++n}`;
      trees.set(id, files);
      return Response.json({ sha: id });
    }
    if (path === `${repo}/git/commits` && method === 'POST') {
      const id = `c${++n}`;
      commits.set(id, body);
      return Response.json({ sha: id });
    }
    if (path === `${repo}/git/refs` && method === 'POST') {
      refs.set(String(body.ref).replace('refs/heads/', ''), body.sha);
      return Response.json({});
    }
    if (path === `${repo}/git/refs/heads/gh-pages` && method === 'PATCH') {
      refs.set('gh-pages', body.sha);
      return Response.json({});
    }
    if (path === `${repo}/pages` && method === 'GET') return pages === 'on' ? Response.json({ html_url: 'https://ana.github.io/site/' }) : Response.json({ message: 'Not Found' }, { status: 404 });
    if (path === `${repo}/pages` && method === 'POST') {
      if (pages === 'refused') return Response.json({ message: 'Resource not accessible by personal access token' }, { status: 403 });
      pages = 'on';
      return Response.json({ html_url: 'https://ana.github.io/site/' });
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  };
  /** What the branch holds now: address → text. */
  const branch = (): Map<string, string> => {
    const tree = trees.get(commits.get(refs.get('gh-pages') as string)?.tree as string) ?? new Map();
    return new Map([...tree].map(([p, sha]) => [p, new TextDecoder().decode(blobs.get(sha))]));
  };
  return { fetcher, branch, posted, commits };
}

const github = { kind: 'github', token: 'good', siteId: 'ana/site' };

describe('GitHub Pages', () => {
  test('a file\'s id is git\'s; the address is the owner\'s, under the repository\'s name unless it is the owner\'s own', () => {
    expect(gitBlobId(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(githubPagesAddress('Ana/site')).toBe('https://ana.github.io/site');
    expect(githubPagesAddress('Ana/ana.github.io')).toBe('https://ana.github.io');
    expect(slugOf('Atelier Ană!')).toBe('atelier-ana');
  });

  test('a commit on the branch holds the site, Pages is turned on, and the domain is written for it', async () => {
    const store = await site();
    const fake = fakeGithub();
    await store.setUploadSettings({ reach: 'files', host: github });
    const sender = uploads(store, { fetch: fake.fetcher, ...quiet });
    expect(await sender.upload('Ana')).toMatchObject({ ok: true, host: 'GitHub Pages', address: 'https://ana.github.io/site' });
    const files = fake.branch();
    expect(files.get('despre/index.html')).toContain('Despre');
    expect(files.get('.nojekyll')).toBe('');
    expect(files.get('CNAME')).toBe('atelier-ana.ro\n');
    expect(files.has('.uhlaka-upload.json')).toBe(true);
    const firstPosted = fake.posted.length;

    // One page changed: only it becomes a blob, beside the list of what was sent.
    await store.publish((await store.savePage({ slug: 'despre', title: 'Despre noi', blocks: [] })).slug);
    fake.posted.length = 0;
    expect((await sender.upload('Ana')).ok).toBe(true);
    expect(fake.posted.length).toBeLessThan(firstPosted);
    expect(fake.branch().get('despre/index.html')).toContain('Despre noi');
    await store.close();
  });

  test('a second computer sends only what changed, and files not Uhlaka\'s stay', async () => {
    const fake = fakeGithub({ pages: 'on', existing: { 'README.md': '# made by hand' } });
    const one = await site('https://ana.github.io/site');
    await one.setUploadSettings({ reach: 'files', host: github });
    expect((await uploads(one, { fetch: fake.fetcher, ...quiet }).upload('Ana')).ok).toBe(true);
    expect(fake.branch().has('CNAME')).toBe(false);
    const firstPosted = fake.posted.length;
    await one.close();

    // Another computer, the same site, never uploaded from: the branch's own list says what is there.
    const two = await site('https://ana.github.io/site');
    await two.setUploadSettings({ reach: 'files', host: github });
    await two.deletePage('despre');
    fake.posted.length = 0;
    const sender = uploads(two, { fetch: fake.fetcher, ...quiet });
    expect((await sender.status()).pending?.removed).toBeGreaterThan(0);
    expect(await sender.upload('Ion')).toMatchObject({ ok: true, address: 'https://ana.github.io/site' });
    expect(fake.posted.length).toBeLessThan(firstPosted / 2);
    const files = fake.branch();
    expect(files.has('despre/index.html')).toBe(false);
    expect(files.get('README.md')).toBe('# made by hand');
    await two.close();
  });

  test('a key without Pages leaves the files on the branch, and says where to turn it on', async () => {
    const store = await site();
    const fake = fakeGithub({ pages: 'refused' });
    await store.setUploadSettings({ reach: 'files', host: github });
    const done = await uploads(store, { fetch: fake.fetcher, ...quiet }).upload('Ana');
    expect(done).toMatchObject({ ok: false, problem: 'site' });
    expect(done.error).toContain('Settings → Pages');
    expect(fake.branch().has('index.html')).toBe(true);
    await store.close();
  });

  test('the key tested names the account; the repositories it may write to are listed', async () => {
    const fake = fakeGithub();
    const { githubHost } = await import('../src/site/hosts.ts');
    const host = githubHost({ kind: 'github', token: 'good', siteId: 'ana/site', siteName: '', address: '', folder: '', label: '', branch: '', protocol: '', server: '', port: 0, user: '', pin: '' }, fake.fetcher);
    expect(await host.test()).toBe('Ana');
    expect(await host.sites?.()).toEqual([{ id: 'ana/site', name: 'ana/site', address: 'https://ana.github.io/site' }]);
    const refused = githubHost({ kind: 'github', token: 'bad', siteId: '', siteName: '', address: '', folder: '', label: '', branch: '', protocol: '', server: '', port: 0, user: '', pin: '' }, fake.fetcher);
    await expect(refused.test()).rejects.toMatchObject({ problem: 'key' });
  });
});
