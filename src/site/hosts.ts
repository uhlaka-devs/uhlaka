/**
 * Deploy as static site, step 2 (ADR 0086 d3, d5): Cloudflare Pages and
 * GitHub Pages, beside the folder and Netlify of upload.ts. Each sends only
 * what the host lacks, and the site changes there all at once.
 *
 * - **Cloudflare Pages** takes files by content, as Wrangler sends them: it
 *   says which of the files' keys it lacks, only those are sent, and a new
 *   deployment names every address with its key. A file gone is simply not in
 *   the next one. Cloudflare documents this through Wrangler, not the API
 *   itself (ADR 0086, "Known gaps"); Wrangler is not needed on the computer.
 * - **GitHub Pages** is a branch of a repository: the files new or changed
 *   become blobs, one commit on the branch holds the site, and GitHub serves it.
 *   The branch keeps the list of what Uhlaka put there, so a second computer
 *   sends only what changed too, and files that are not Uhlaka's stay.
 */
import { extname } from 'node:path';
import { TYPES } from './runtime.ts';
import { type Fetch, type Host, type HostSettings, SENT_FILE, UploadError, type UploadPlan } from './upload.ts';

/** A site, project or repository on a host, as the owner chooses one (d3, step 3). */
export interface HostSite {
  id: string;
  name: string;
  /** The host's own address for it. */
  address: string;
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** A name a host takes: lower case letters, digits and dashes. */
export const slugOf = (name: string, max = 50): string =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '') || 'uhlaka-site';

/** What a refusal says, in the host's words, as the kind of problem the admin names. */
function refused(status: number, detail: string): UploadError {
  if (status === 401 || status === 403) return new UploadError('key', detail);
  if (status === 404) return new UploadError('site', detail);
  return new UploadError('host', detail);
}

// ——— Cloudflare Pages ———

/** Cloudflare's API; UHLAKA_CLOUDFLARE_API puts a stand-in in its place, for the tests in a browser. */
const cloudflareBase = (): string => process.env.UHLAKA_CLOUDFLARE_API || 'https://api.cloudflare.com/client/v4';
/** The most Cloudflare Pages takes in one file (ADR 0086 d9 offers a storage of its own beyond it). */
export const CLOUDFLARE_FILE_MAX = 25 * 1024 * 1024;
/** One request of files: as Wrangler sends them, under 40 MiB and a thousand files. */
const CLOUDFLARE_BATCH_BYTES = 40 * 1024 * 1024;
const CLOUDFLARE_BATCH_FILES = 1000;
/** The lists a host reads, sent beside the files rather than as files (Cloudflare reads `_redirects` itself). */
const CLOUDFLARE_NOT_ASSETS = new Set(['_redirects', '.htaccess']);

/** A file's key on Cloudflare Pages: from its contents and its extension, 32 hex digits, as Wrangler makes them. */
export function cloudflareKey(path: string, bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha256')
    .update(base64(bytes) + extname(path).slice(1))
    .digest('hex')
    .slice(0, 32);
}

interface CloudflareProject {
  name: string;
  subdomain?: string;
  production_branch?: string;
}

/** Cloudflare's API, with an API token that may edit Cloudflare Pages. */
export function cloudflareApi(token: string, fetcher: Fetch = fetch) {
  async function call<T>(method: string, path: string, what: string, body?: unknown, bearer = token): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${cloudflareBase()}${path}`, {
        method,
        headers: { authorization: `Bearer ${bearer}`, ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
        ...(body instanceof FormData ? { body } : body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      throw new UploadError('network', `Cloudflare could not be reached: ${said(error)}`);
    }
    const answer = (await response.json().catch(() => ({}))) as { success?: boolean; result?: T; errors?: { message?: string }[] };
    if (!response.ok || answer.success === false) {
      const reason = (answer.errors ?? []).map((e) => e.message).filter(Boolean).join('; ');
      throw refused(response.status, `${what}: ${response.status}${reason ? ` ${reason}` : ''}`);
    }
    return answer.result as T;
  }
  const accounts = () => call<{ id: string; name: string }[]>('GET', '/accounts?per_page=50', 'Cloudflare refused the key');
  const projectOf = (account: string, p: CloudflareProject): HostSite => ({
    id: `${account}/${p.name}`,
    name: p.name,
    address: `https://${p.subdomain || `${p.name}.pages.dev`}`,
  });
  return {
    call,
    accounts,
    /** The projects of every account the key reaches. */
    sites: async (): Promise<HostSite[]> => {
      const all: HostSite[] = [];
      for (const account of await accounts()) {
        const projects = await call<CloudflareProject[]>('GET', `/accounts/${account.id}/pages/projects`, 'Cloudflare did not list the projects');
        all.push(...projects.map((p) => projectOf(account.id, p)));
      }
      return all;
    },
    /** A new project, named after the site, in the first account the key reaches. */
    create: async (name: string): Promise<HostSite> => {
      const [account] = await accounts();
      if (!account) throw new UploadError('key', 'the key reaches no Cloudflare account');
      const slug = slugOf(name, 50);
      const make = (n: string) => call<CloudflareProject>('POST', `/accounts/${account.id}/pages/projects`, 'Cloudflare did not make the project', { name: n, production_branch: 'main' });
      // A name the account already has: the same, with a few letters after it.
      const made = await make(slug).catch(() => make(`${slug}-${crypto.randomUUID().slice(0, 6)}`));
      return projectOf(account.id, made);
    },
    project: (account: string, name: string) => call<CloudflareProject>('GET', `/accounts/${account}/pages/projects/${name}`, 'Cloudflare has no such project for this key'),
  };
}

/** The account and the project, from the id chosen in step 3. */
const accountAndProject = (siteId: string): [string, string] => {
  const [account = '', project = ''] = siteId.split('/');
  return [account, project];
};

export function cloudflareHost(settings: HostSettings, fetcher: Fetch = fetch): Host {
  const api = cloudflareApi(settings.token, fetcher);
  return {
    test: async () => {
      if (!settings.token) throw new UploadError('key', 'give the key first');
      const accounts = await api.accounts();
      if (!accounts.length) throw new UploadError('key', 'the key reaches no Cloudflare account; give it Account → Cloudflare Pages → Edit');
      if (settings.siteId) await api.project(...accountAndProject(settings.siteId));
      return accounts.map((a) => a.name).join(', ');
    },
    holds: async () => null,
    sites: () => api.sites(),
    create: (name) => api.create(name),
    send: async (plan: UploadPlan, progress) => {
      if (!settings.token) throw new UploadError('key', 'give the key first');
      const [account, name] = accountAndProject(settings.siteId);
      if (!account || !name) throw new UploadError('site', 'choose the Cloudflare Pages project first');
      const project = await api.project(account, name);
      const keys = new Map<string, string>();
      for (const [path, bytes] of plan.files) {
        if (CLOUDFLARE_NOT_ASSETS.has(path)) continue;
        if (bytes.length > CLOUDFLARE_FILE_MAX) throw new UploadError('host', `${path} is larger than the 25 MiB Cloudflare Pages takes in one file`);
        keys.set(path, cloudflareKey(path, bytes));
      }
      const { jwt } = await api.call<{ jwt: string }>('GET', `/accounts/${account}/pages/projects/${name}/upload-token`, 'Cloudflare did not let Uhlaka upload');
      const all = [...new Set(keys.values())];
      const missing = new Set(await api.call<string[]>('POST', '/pages/assets/check-missing', 'Cloudflare did not say which files it lacks', { hashes: all }, jwt));
      // One file for each key Cloudflare lacks, pages last, in batches as Wrangler sends them.
      const going = new Map<string, string>();
      for (const path of [...plan.changed, ...keys.keys()]) {
        const key = keys.get(path);
        if (key && missing.has(key) && !going.has(key)) going.set(key, path);
      }
      let batch: { key: string; value: string; metadata: { contentType: string }; base64: true }[] = [];
      let bytes = 0;
      let sent = 0;
      const flush = async (): Promise<void> => {
        if (!batch.length) return;
        await api.call('POST', '/pages/assets/upload', 'Cloudflare did not take the files', batch, jwt);
        sent += batch.length;
        progress(sent);
        batch = [];
        bytes = 0;
      };
      for (const [key, path] of going) {
        const content = plan.files.get(path) as Uint8Array;
        if (batch.length >= CLOUDFLARE_BATCH_FILES || (batch.length && bytes + content.length > CLOUDFLARE_BATCH_BYTES)) await flush();
        batch.push({ key, value: base64(content), metadata: { contentType: TYPES[extname(path).slice(1)] ?? 'application/octet-stream' }, base64: true });
        bytes += content.length;
      }
      await flush();
      await api.call('POST', '/pages/assets/upsert-hashes', 'Cloudflare did not keep the files', { hashes: all }, jwt);
      // The deployment names every address: one not in it is gone from the site.
      const form = new FormData();
      form.append('manifest', JSON.stringify(Object.fromEntries([...keys].map(([path, key]) => [`/${path}`, key]))));
      form.append('branch', project.production_branch || 'main');
      const redirects = plan.files.get('_redirects');
      if (redirects) form.append('_redirects', new File([redirects as BlobPart], '_redirects'));
      await api.call('POST', `/accounts/${account}/pages/projects/${name}/deployments`, 'Cloudflare did not publish the upload', form);
      return { address: `https://${project.subdomain || `${name}.pages.dev`}` };
    },
  };
}

// ——— GitHub Pages ———

/** GitHub's API; UHLAKA_GITHUB_API puts a stand-in in its place, for the tests in a browser. */
const githubBase = (): string => process.env.UHLAKA_GITHUB_API || 'https://api.github.com';
/** The branch GitHub Pages serves when the owner names none. */
export const GITHUB_BRANCH = 'gh-pages';
/** An empty file that tells GitHub Pages to serve the files as they are, those whose name starts with `_` too. */
const NO_JEKYLL = '.nojekyll';

/** A file's id in git, which is what GitHub's tree says each file is: SHA-1 of "blob <size>\0" and the bytes. */
export function gitBlobId(bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** The address GitHub Pages serves a repository at, before a domain of the owner's. */
export function githubPagesAddress(fullName: string): string {
  const [owner = '', repo = ''] = fullName.split('/');
  const user = owner.toLowerCase();
  return repo.toLowerCase() === `${user}.github.io` ? `https://${user}.github.io` : `https://${user}.github.io/${repo}`;
}

/** GitHub's API, with a token that may write the repository's contents. */
export function githubApi(token: string, fetcher: Fetch = fetch) {
  async function raw(method: string, path: string, body?: unknown): Promise<Response> {
    try {
      return await fetcher(`${githubBase()}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'uhlaka',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      throw new UploadError('network', `GitHub could not be reached: ${said(error)}`);
    }
  }
  async function call<T>(method: string, path: string, what: string, body?: unknown): Promise<T> {
    const response = await raw(method, path, body);
    if (!response.ok) {
      const answer = (await response.json().catch(() => ({}))) as { message?: string };
      throw refused(response.status, `${what}: ${response.status}${answer.message ? ` ${answer.message}` : ''}`);
    }
    return (await response.json()) as T;
  }
  const site = (r: { full_name: string }): HostSite => ({ id: r.full_name, name: r.full_name, address: githubPagesAddress(r.full_name) });
  return {
    raw,
    call,
    user: () => call<{ login: string; name?: string }>('GET', '/user', 'GitHub refused the key'),
    /** The repositories the token may write to. */
    sites: async (): Promise<HostSite[]> => {
      const repos = await call<{ full_name: string; permissions?: { push?: boolean } }[]>('GET', '/user/repos?per_page=100&sort=updated', 'GitHub did not list the repositories');
      return repos.filter((r) => r.permissions?.push !== false).map(site);
    },
    /** A new repository, named after the site: a token for one repository cannot, and says so. */
    create: async (name: string): Promise<HostSite> => site(await call<{ full_name: string }>('POST', '/user/repos', 'GitHub did not make the repository', { name: slugOf(name, 90), auto_init: false })),
  };
}

type TreeEntry = { path: string; mode: string; type: string; sha: string | null };

export function githubHost(settings: HostSettings, fetcher: Fetch = fetch): Host {
  const api = githubApi(settings.token, fetcher);
  const repo = settings.siteId;
  const branch = settings.branch || GITHUB_BRANCH;
  const ref = `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`;

  /** The branch as it is: its last commit, its tree, and what is in it, or nothing when it is not there yet. */
  async function current(): Promise<{ commit: string; tree: string; files: Map<string, string> } | null> {
    const at = await api.raw('GET', ref);
    if (at.status === 404) return null;
    if (!at.ok) throw refused(at.status, `GitHub did not show the branch ${branch}: ${at.status}`);
    const commit = ((await at.json()) as { object: { sha: string } }).object.sha;
    const tree = (await api.call<{ tree: { sha: string } }>('GET', `/repos/${repo}/git/commits/${commit}`, 'GitHub did not show the branch')).tree.sha;
    const listed = await api.call<{ tree: { path: string; type: string; sha: string }[] }>('GET', `/repos/${repo}/git/trees/${tree}?recursive=1`, 'GitHub did not list the branch');
    return { commit, tree, files: new Map(listed.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha])) };
  }

  return {
    hash: gitBlobId,
    extras: (site) => {
      const files = new Map<string, string>([[NO_JEKYLL, '']]);
      // The site's own domain, as GitHub Pages reads it from the branch.
      const domain = /^https?:\/\/([^/:]+)/.exec(site.url)?.[1] ?? '';
      if (domain && !domain.endsWith('.github.io')) files.set('CNAME', `${domain}\n`);
      return files;
    },
    test: async () => {
      if (!settings.token) throw new UploadError('key', 'give the key first');
      const user = await api.user();
      if (repo) {
        const found = await api.call<{ permissions?: { push?: boolean } }>('GET', `/repos/${repo}`, 'GitHub has no such repository for this key');
        if (found.permissions?.push === false) throw new UploadError('key', `the key may not write to ${repo}: give it Contents, Read and write`);
      }
      return user.name || user.login;
    },
    /** What Uhlaka put on the branch, from the list it keeps there. */
    holds: async () => {
      if (!repo) return null;
      const now = await current();
      const listed = now?.files.get(SENT_FILE);
      if (!listed) return null;
      const blob = await api.call<{ content: string }>('GET', `/repos/${repo}/git/blobs/${listed}`, 'GitHub did not show the list of what was sent');
      const kept = JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8')) as { files?: Record<string, unknown> };
      return Object.fromEntries(Object.entries(kept.files ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
    },
    sites: () => api.sites(),
    create: (name) => api.create(name),
    send: async (plan, progress) => {
      if (!settings.token) throw new UploadError('key', 'give the key first');
      if (!repo) throw new UploadError('site', 'choose the GitHub repository first');
      const now = await current();
      // Each file new or changed becomes a blob; the same bytes at two addresses go once.
      const made = new Set(now ? now.files.values() : []);
      let sent = 0;
      for (const path of plan.changed) {
        const id = plan.hashes[path] as string;
        if (!made.has(id)) {
          await api.call('POST', `/repos/${repo}/git/blobs`, `GitHub did not take ${path}`, { content: base64(plan.files.get(path) as Uint8Array), encoding: 'base64' });
          made.add(id);
        }
        progress(++sent);
      }
      const list = new TextEncoder().encode(JSON.stringify({ made: 'by Uhlaka: what it put on this branch, so that the next upload sends only what changed', files: plan.hashes }));
      const listId = (await api.call<{ sha: string }>('POST', `/repos/${repo}/git/blobs`, 'GitHub did not take the list of what was sent', { content: base64(list), encoding: 'base64' })).sha;
      // Over the branch as it is: Uhlaka's files changed and removed, the others left where they are.
      const entries: TreeEntry[] = [
        ...plan.changed.map((path) => ({ path, mode: '100644', type: 'blob', sha: plan.hashes[path] as string })),
        ...plan.removed.filter((path) => now?.files.has(path)).map((path) => ({ path, mode: '100644', type: 'blob', sha: null })),
        { path: SENT_FILE, mode: '100644', type: 'blob', sha: listId },
      ];
      const tree = await api.call<{ sha: string }>('POST', `/repos/${repo}/git/trees`, 'GitHub did not take the site', { ...(now ? { base_tree: now.tree } : {}), tree: entries });
      const commit = await api.call<{ sha: string }>('POST', `/repos/${repo}/git/commits`, 'GitHub did not take the site', {
        message: `Uhlaka: ${plan.changed.length} changed, ${plan.removed.length} removed`,
        tree: tree.sha,
        parents: now ? [now.commit] : [],
      });
      if (now) await api.call('PATCH', `/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, `GitHub did not move the branch ${branch}`, { sha: commit.sha });
      else await api.call('POST', `/repos/${repo}/git/refs`, `GitHub did not make the branch ${branch}`, { ref: `refs/heads/${branch}`, sha: commit.sha });
      // GitHub Pages turned on for the branch when it is not yet; a key without Pages leaves it to the owner.
      const pages = await api.raw('GET', `/repos/${repo}/pages`);
      if (pages.ok) return { address: String(((await pages.json()) as { html_url?: string }).html_url || githubPagesAddress(repo)).replace(/\/+$/, '') };
      const on = await api.raw('POST', `/repos/${repo}/pages`, { source: { branch, path: '/' } });
      if (on.ok) return { address: String(((await on.json()) as { html_url?: string }).html_url || githubPagesAddress(repo)).replace(/\/+$/, '') };
      throw new UploadError('site', `the files are on the branch ${branch}, but GitHub Pages is not on for ${repo}: turn it on in the repository's Settings → Pages, from the branch ${branch}`);
    },
  };
}
