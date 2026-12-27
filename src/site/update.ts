/**
 * `uhlaka update`: the newest release from GitHub Releases, put in place of
 * the program that runs it. The release's `checksums.sha256` must carry
 * Uhlaka's signature (ADR 0098 d4) and name the version asked for, and the
 * file must match it, before anything is replaced; anything else is thrown
 * away, and the program stays as it was.
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { chmod, rename, rm } from 'node:fs/promises';
import { NAME, REPOSITORY } from '../core/index.ts';
import type { KeyFile } from './signature.ts';
import { VERSION } from './version.ts';

/**
 * The keys that sign the program's releases, by name (ADR 0098 d4): apart
 * from those that sign extensions (ADR 0096 d2), so neither can stand for the
 * other. Made on 2026-12-02 on its owners' computer; the private half is only
 * there and the secret UHLAKA_RELEASE_KEY. Fingerprint
 * 3f2e ddfc 6033 93dc 5a9f ee8b a529 f17b.
 */
export const RELEASE_KEYS: Readonly<Record<string, string>> = { 'uhlaka-release-2026': 'h1LqOghtQ3RZgDxFts4N0oe1F1IDEFi6EmWapj1Vv4c' };

/** The file beside `checksums.sha256` that signs it: the key's name, a space, the signature in base64. */
export const SIGNATURE_FILE = 'checksums.sha256.sig';

/** The line a release's checksums start with: which release they are, so the checksums of one cannot pass for another's. */
export const releaseLine = (tag: string): string => `# ${NAME} ${tag}`;

/** Signs a release's checksums (`tools/sign-release.ts`): the text of its signature file. */
export function signRelease(checksums: string, file: KeyFile): string {
  return `${file.key} ${sign(null, Buffer.from(checksums), createPrivateKey({ key: file.jwk, format: 'jwk' })).toString('base64')}\n`;
}

/**
 * Why a release's checksums are not to be trusted, or null: they carry no
 * signature, one by a key this program does not know, one that does not hold,
 * or they say they are another release's.
 */
export function releaseProblem(checksums: string, signature: string, tag: string, keys: Readonly<Record<string, string>> = RELEASE_KEYS): string | null {
  const [name = '', value = ''] = signature.trim().split(/\s+/);
  if (!name || !value) return `release ${tag} is not signed; nothing was changed`;
  const publicKey = keys[name];
  if (!publicKey) return `release ${tag} is signed with a key this program does not know (${name}); nothing was changed`;
  let holds = false;
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
    holds = verify(null, Buffer.from(checksums), key, Buffer.from(value, 'base64'));
  } catch {
    holds = false;
  }
  if (!holds) return `the signature of release ${tag} does not hold: its files were changed after it was signed; nothing was changed`;
  if (checksums.split('\n')[0]?.trim() !== releaseLine(tag)) return `the checksums signed are not those of release ${tag}; nothing was changed`;
  return null;
}

/** This computer's platform, as releases name it: `linux-x64`, `darwin-arm64`, `windows-x64`. */
export const platformName = (platform: string = process.platform, arch: string = process.arch): string => `${platform === 'win32' ? 'windows' : platform}-${arch}`;
/** The release file for a platform. */
export const releaseFile = (platform: string): string => `${NAME}-${platform}${platform.startsWith('windows') ? '.exe' : ''}`;

/** Run as the single executable, not from the sources: only then is there a file to replace. */
export const isCompiled = (main: string = Bun.main): boolean => main.includes('$bunfs') || main.includes('~BUN');

/**
 * Whether version `a` is newer than `b`, as semantic versions are ordered
 * (ADR 0045): 1.2.10 is newer than 1.2.9, and a release is newer than its
 * pre-releases, which follow one another: 0.1.0-alpha.1, 0.1.0-alpha.2,
 * 0.1.0-beta.1, 0.1.0.
 */
export function newer(a: string, b: string): boolean {
  const split = (v: string) => {
    const [core = '', ...pre] = v.replace(/^v/, '').split('-');
    return { core: core.split('.').map((n) => Number(n) || 0), pre: pre.join('-') };
  };
  const [x, y] = [split(a), split(b)];
  for (let i = 0; i < Math.max(x.core.length, y.core.length); i++) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return (x.core[i] ?? 0) > (y.core[i] ?? 0);
  if (x.pre === y.pre) return false;
  if (!x.pre || !y.pre) return !x.pre;
  const [p, q] = [x.pre.split('.'), y.pre.split('.')];
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    const [m, n] = [p[i], q[i]];
    if (m === n) continue;
    if (m === undefined || n === undefined) return n === undefined;
    const [mn, nn] = [/^\d+$/.test(m), /^\d+$/.test(n)];
    if (mn && nn) return Number(m) > Number(n);
    if (mn !== nn) return nn;
    return m > n;
  }
  return false;
}

/**
 * Why an extension does not work with this program (ADR 0096 d4), or null:
 * the program's version, without its pre-release, from `min` up to, not
 * including, `max`. A package made before ADR 0096 has no `max`.
 */
export function outsideRange(manifest: { uhlakaMinVersion: string; uhlakaMaxVersion: string }, version: string = VERSION): string | null {
  const core = version.split('-')[0] as string;
  if (newer(manifest.uhlakaMinVersion, core)) return `it needs version ${manifest.uhlakaMinVersion} of this program or newer; this is ${version} (update the program first)`;
  if (manifest.uhlakaMaxVersion && !newer(manifest.uhlakaMaxVersion, core)) return `it works with versions of this program before ${manifest.uhlakaMaxVersion}; this is ${version} (install a newer version of it)`;
  return null;
}

/** GitHub's list of releases: the program's and its extensions', in an order of GitHub's own. */
export const RELEASES = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`;

export interface Listed {
  tag_name?: string;
  draft?: boolean;
  name?: string;
  body?: string;
  html_url?: string;
}

/**
 * The program's newest release, a pre-release among them: while it is in
 * alpha or beta, those are all there is (ADR 0045). GitHub does not list
 * releases newest first (0.1.0-alpha.10 came after alpha.4), and an
 * extension's release (`ai-v1.2.0`) is in the same list, so the version is
 * compared, not the place.
 */
export function newestTag(list: Listed[]): string {
  return String(newestRelease(list)?.tag_name ?? '');
}

/** The program's newest release itself, with its notes (`body`): what the admin's update button says it fixes (ADR 0167 d3). */
export function newestRelease(list: Listed[]): Listed | null {
  let best: Listed | null = null;
  for (const one of list) {
    const tag = String(one?.tag_name ?? '');
    if (one?.draft || !/^v\d+\.\d+/.test(tag)) continue;
    if (!best || newer(tag, String(best.tag_name))) best = one;
  }
  return best;
}

/** The version of a release newer than this program, or '': asked without a word, for the desktop app's tray (ADR 0087 d2). */
export async function newerRelease(get: (url: string) => Promise<Response> = (url) => fetch(url, { headers: { 'user-agent': NAME, accept: 'application/vnd.github+json' } }), current: string = VERSION): Promise<string> {
  const response = await get(RELEASES);
  const list: unknown = response.ok ? await response.json() : [];
  const tag = newestTag(Array.isArray(list) ? (list as Listed[]) : []);
  return tag && newer(tag, current) ? tag.replace(/^v/, '') : '';
}

export interface UpdateOptions {
  /** Where the releases are: GitHub's, unless a test gives its own. */
  api?: string;
  downloads?: string;
  fetch?: (url: string) => Promise<Response>;
  /** The file to replace: this program. */
  executable?: string;
  platform?: string;
  current?: string;
  compiled?: boolean;
  /** Only say whether there is a newer one. */
  check?: boolean;
  /** The keys a release may be signed with: Uhlaka's, unless a test gives its own. */
  keys?: Readonly<Record<string, string>>;
  say?: (line: string) => void;
  /** Told the version put in place, once it is (the admin's update button writes it down, ADR 0167). */
  updated?: (version: string) => void;
}

export async function update(options: UpdateOptions = {}): Promise<'newest' | 'available' | 'updated'> {
  const say = options.say ?? console.log;
  const get = options.fetch ?? ((url: string) => fetch(url, { headers: { 'user-agent': NAME, accept: 'application/vnd.github+json' } }));
  const current = options.current ?? VERSION;
  const asked = async (url: string): Promise<Response> => {
    const response = await get(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response;
  };
  const list = (await (await asked(options.api ?? RELEASES)).json()) as Listed[];
  const tag = newestTag(Array.isArray(list) ? list : []);
  if (!tag) throw new Error('the newest release has no version');
  if (!newer(tag, current)) {
    say(`${NAME} ${current} is the newest.`);
    return 'newest';
  }
  if (options.check) {
    say(`${NAME} ${tag.replace(/^v/, '')} is out; this is ${current}. Run "${NAME} update" to have it.`);
    return 'available';
  }
  if (!(options.compiled ?? isCompiled())) throw new Error(`this runs from the sources; update them with git, or install the program (see the README)`);

  const file = releaseFile(options.platform ?? platformName());
  const base = `${options.downloads ?? `https://github.com/${REPOSITORY}/releases/download`}/${tag}`;
  const sums = await (await asked(`${base}/checksums.sha256`)).text();
  // Signed by Uhlaka, for this release (ADR 0098 d4): checked before the program is even downloaded.
  const signature = await get(`${base}/${SIGNATURE_FILE}`);
  const problem = releaseProblem(sums, signature.ok ? await signature.text() : '', tag, options.keys);
  if (problem) throw new Error(problem);
  const expected = sums.split('\n').find((line) => line.trim().endsWith(`  ${file}`))?.split(/\s+/)[0];
  if (!expected) throw new Error(`release ${tag} has nothing for ${file}`);
  const bytes = new Uint8Array(await (await asked(`${base}/${file}`)).arrayBuffer());
  const got = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
  if (got !== expected) throw new Error(`the download of ${file} does not match its checksum; nothing was changed`);

  const executable = options.executable ?? process.execPath;
  const fresh = `${executable}.new`;
  // The program it replaces is kept beside it, so going back is one rename (ADR 0045 d4).
  const old = `${executable}.previous`;
  await Bun.write(fresh, bytes);
  await chmod(fresh, 0o755);
  // A running program can be renamed, even on Windows, but not written over.
  await rm(old, { force: true });
  await rename(executable, old);
  await rename(fresh, executable);
  if ((options.platform ?? platformName()).startsWith('darwin')) Bun.spawnSync(['codesign', '--force', '--sign', '-', executable]);
  options.updated?.(tag.replace(/^v/, ''));
  say(`${NAME} is now ${tag.replace(/^v/, '')} (it was ${current}). Start it again to use it; installed as a server: systemctl restart ${NAME}`);
  say(`${current} is kept as ${old}; to go back, put it in place of ${executable}.`);
  return 'updated';
}
