/**
 * Makes a key to sign extensions with (ADR 0096 d2):
 *
 *   bun tools/extension-key.ts <name> [folder]
 *
 * Writes `<name>.key.json` (the private half: keep it, never publish it) and
 * prints the public half and its fingerprint, which an owner sees when a site
 * is first given a package signed with it. Sign with
 * `bun tools/pack-extension.ts <folder> <out> --key <name>.key.json`.
 */
import { join } from 'node:path';
import { fingerprint, makeKey } from '../src/site/signature.ts';

export async function keyCommand(args: string[], say: (line: string) => void = console.log): Promise<string> {
  const [name, folder = '.'] = args;
  if (!name) throw new Error('usage: bun tools/extension-key.ts <name> [folder]');
  const made = makeKey(name);
  const file = join(folder, `${name}.key.json`);
  if (await Bun.file(file).exists()) throw new Error(`${file} exists already; a key is made once`);
  await Bun.write(file, `${JSON.stringify(made, null, 2)}\n`);
  say(`Key ${name} written to ${file}. Keep it private.`);
  say(`Public half: ${made.jwk.x}`);
  say(`Fingerprint: ${fingerprint(made.jwk.x)}`);
  return file;
}

if (import.meta.main) await keyCommand(Bun.argv.slice(2));
