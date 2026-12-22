/**
 * Packs an extension's folder into the one file Uhlaka installs (ADR 0026):
 *
 *   bun tools/pack-extension.ts <folder> [out-folder] [--key <key-file>]
 *
 * The folder holds `manifest.json` and, when it has actions, `index.ts`,
 * which exports `actions`. The ready-made sites and styles the manifest names
 * by file (`"sites": ["sites/salon.uhlaka.json"]`, `"styles": [...]`) are
 * carried whole in the package's manifest (ADR 0123 p3, p4). The code is bundled into one module: nothing is
 * installed beside it. The package is checked as Uhlaka will check it.
 *
 * With `--key`, a file made by `tools/extension-key.ts`, the package is signed
 * (ADR 0096 d2): a released program installs only signed ones. A manifest that
 * does not say `uhlakaMaxVersion` gets the next major version of its minimum,
 * and 2.0.0 for a minimum in 0.x: beta 1 is 1.0.0, and what works with it works
 * until 2.0.0 (ADR 0096 d4, amended by ADR 0141 d1).
 */
import { join } from 'node:path';
import { EXTENSION_FORMAT, EXTENSION_FORMAT_3, EXTENSION_FORMAT_4, parseExtension } from '../src/core/index.ts';
import { readKeyFile, signPackage } from '../src/site/signature.ts';

/**
 * The first version of the program an extension is not said to work with, from
 * the first it works with (ADR 0096 d4): the next major one. A minimum in 0.x
 * gives 2.0.0, since the program goes from its last alpha (0.1.0-alpha.N) to
 * 1.0.0-beta.1 and keeps the extension contract until 2.0.0 (ADR 0141 d1).
 */
export function nextBreaking(min: string): string {
  const major = Number(min.split('-')[0]!.split('.')[0]) || 0;
  return `${Math.max(major, 1) + 1}.0.0`;
}

export async function packExtension(folder: string, out = folder, keyFile?: string): Promise<{ file: string; sha256: string }> {
  const given = await Bun.file(join(folder, 'manifest.json')).json();
  // Its ready-made sites and styles are named by file and carried whole, so the signature covers them (ADR 0123 p3, p4).
  const carried = async (key: 'sites' | 'styles') => (Array.isArray(given[key]) ? await Promise.all(given[key].map((one: unknown) => (typeof one === 'string' ? Bun.file(join(folder, one)).json() : one))) : undefined);
  const [sites, styles] = [await carried('sites'), await carried('styles')];
  const read = { ...given, ...(sites ? { sites } : {}), ...(styles ? { styles } : {}) };
  const manifest = read.uhlakaMaxVersion ? read : { ...read, uhlakaMaxVersion: nextBreaking(String(read.uhlakaMinVersion ?? '0.0.0')) };
  const entry = join(folder, 'index.ts');
  let code = '';
  if (await Bun.file(entry).exists()) {
    const built = await Bun.build({ entrypoints: [entry], target: 'bun', format: 'esm', minify: false });
    if (!built.success) throw new Error(built.logs.map(String).join('\n'));
    code = await (built.outputs[0] as Blob).text();
  }
  const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT, manifest, code });
  if (!pkg) throw new Error(problems.join('\n'));
  // Written in the oldest format that holds all it declares, so that a program not updated yet still installs it.
  const format = [EXTENSION_FORMAT_3, EXTENSION_FORMAT_4, EXTENSION_FORMAT].find((f) => JSON.stringify(parseExtension({ format: f, manifest, code }).pkg?.manifest) === JSON.stringify(pkg.manifest)) as string;
  const unsigned = { format, manifest, code };
  const raw = keyFile ? { ...unsigned, signature: signPackage(unsigned, readKeyFile(await Bun.file(keyFile).json())) } : unsigned;
  const text = `${JSON.stringify(raw)}\n`;
  const file = join(out, `${pkg.manifest.name}-${pkg.manifest.version}.uhlaka-extension`);
  await Bun.write(file, text);
  return { file, sha256: new Bun.CryptoHasher('sha256').update(text).digest('hex') };
}

/** The command: packs the folder given, and says the file and its SHA-256. */
export async function packCommand(args: string[], say: (line: string) => void = console.log): Promise<void> {
  const at = args.indexOf('--key');
  const keyFile = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !keyFile) throw new Error('--key names a key file');
  const [folder, out] = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
  if (!folder) throw new Error('usage: bun tools/pack-extension.ts <folder> [out-folder] [--key <key-file>]');
  const { file, sha256 } = await packExtension(folder, out, keyFile);
  say(`${sha256}  ${file}`);
}

if (import.meta.main) await packCommand(Bun.argv.slice(2));
