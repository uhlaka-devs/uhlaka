/**
 * Signs a release (ADR 0098 d4), as the release workflow does once every file
 * is built and listed:
 *
 *   bun tools/sign-release.ts <folder> <tag> --key <file.key.json>
 *
 * Puts `# uhlaka <tag>` at the top of `<folder>/checksums.sha256`, so the
 * checksums of one release cannot pass for another's, and writes
 * `checksums.sha256.sig` beside it. The key is made once by the project's
 * owners with `bun tools/extension-key.ts uhlaka-release-2026` and kept as the
 * secret UHLAKA_RELEASE_KEY; its public half is in `RELEASE_KEYS`
 * (`src/site/update.ts`), `install.sh` and `install.ps1`.
 */
import { join } from 'node:path';
import { readKeyFile } from '../src/site/signature.ts';
import { RELEASE_KEYS, releaseLine, releaseProblem, SIGNATURE_FILE, signRelease } from '../src/site/update.ts';

export async function signCommand(args: string[], keys: Readonly<Record<string, string>> = RELEASE_KEYS, say: (line: string) => void = console.log): Promise<string> {
  const words = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--key');
  const keyAt = args.indexOf('--key');
  const [folder, tag] = words;
  const keyPath = keyAt >= 0 ? args[keyAt + 1] : '';
  if (!folder || !tag || !keyPath) throw new Error('usage: bun tools/sign-release.ts <folder> <tag> --key <file.key.json>');
  if (!/^v\d+\.\d+\.\d+/.test(tag)) throw new Error(`a release's tag is v and its version ("${tag}")`);
  if (!(await Bun.file(keyPath).exists()) || (await Bun.file(keyPath).size) === 0) throw new Error('no key file: the secret UHLAKA_RELEASE_KEY is not set (ADR 0098 d4)');
  const key = readKeyFile(await Bun.file(keyPath).json());
  if (keys[key.key] !== key.jwk.x) throw new Error(`the key ${key.key} is not one of the program's release keys (RELEASE_KEYS in src/site/update.ts): a release signed with it would not install`);
  const path = join(folder, 'checksums.sha256');
  const listed = (await Bun.file(path).text()).split('\n').filter((line) => line && !line.startsWith('#'));
  const checksums = `${[releaseLine(tag), ...listed].join('\n')}\n`;
  const signature = signRelease(checksums, key);
  // Checked as `uhlaka update` will check it, before anything is published.
  const problem = releaseProblem(checksums, signature, tag, keys);
  if (problem) throw new Error(problem);
  await Bun.write(path, checksums);
  await Bun.write(join(folder, SIGNATURE_FILE), signature);
  say(`Signed ${listed.length} files of ${tag} with ${key.key}.`);
  return signature;
}

if (import.meta.main) await signCommand(Bun.argv.slice(2));
