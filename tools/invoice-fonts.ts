/**
 * The typeface the invoices' PDF is drawn in (ADR 0122 d2): Noto Sans, regular
 * and bold, as TrueType, cut down to Latin with its extensions, Greek,
 * Cyrillic and the signs an invoice uses, without hinting. Written into
 * `src/parts/shop/invoice-fonts.ts` as base64, so the program carries it on a
 * server and on Cloudflare alike.
 *
 *   bun tools/invoice-fonts.ts
 *
 * Needs `pyftsubset` (from the Python package fonttools) on the computer that
 * runs it; it is not a dependency of the program. Noto Sans is under the SIL
 * Open Font License (fonts/OFL-noto-sans.txt), which lets a PDF embed it.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const UNICODES = 'U+0020-007E,U+00A0-024F,U+0259,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0370-03FF,U+0400-045F,U+0490-0491,U+1E00-1EFF,U+2010-2027,U+2030-203A,U+2044,U+20A0-20C0,U+2116,U+2122,U+2212';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** Cuts the TrueType file `from` down to UNICODES, into `to`. */
type Subset = (from: string, to: string) => void;

/** The TrueType files a Google Fonts stylesheet names, in its order (regular, then bold). */
export function ttfUrls(css: string): string[] {
  return [...css.matchAll(/url\((https:[^)]+\.ttf)\)/g)].map((m) => m[1] as string);
}

/** The module the program reads the two faces from, each as base64 in lines of 120. */
export function invoiceFontsModule(regular: string, bold: string): string {
  const wrap = (b64: string): string => (b64.match(/.{1,120}/g) ?? []).map((l) => `  '${l}'`).join(' +\n');
  return (
    `// Written by tools/invoice-fonts.ts: do not edit. Noto Sans (SIL Open Font License, fonts/OFL-noto-sans.txt), regular and bold, cut down for invoices (ADR 0122 d2).\n` +
    `export const NOTO_SANS_REGULAR =\n${wrap(regular)};\n\nexport const NOTO_SANS_BOLD =\n${wrap(bold)};\n`
  );
}

/** pyftsubset, with the options the invoices need. */
export const pyftsubset: Subset = (from, to) => {
  const run = Bun.spawnSync(['pyftsubset', from, `--unicodes=${UNICODES}`, '--no-hinting', '--layout-features=', '--drop-tables+=GSUB,GPOS,GDEF,STAT,MVAR,HVAR,DSIG', '--name-IDs=*', `--output-file=${to}`]);
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
};

/** Fetches Noto Sans regular and bold, cuts them down and writes the module to `out`. */
export async function makeInvoiceFonts(out: string, options: { fetch?: Fetch; subset?: Subset } = {}): Promise<void> {
  const get = options.fetch ?? fetch;
  const subset = options.subset ?? pyftsubset;
  const css = await (await get('https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;700', { headers: { 'user-agent': 'Mozilla/4.0' } })).text();
  const urls = ttfUrls(css);
  if (urls.length !== 2) throw new Error(`Google Fonts gave ${urls.length} TrueType files, not 2`);
  const dir = await mkdtemp(join(tmpdir(), 'uhlaka-invoice-fonts-'));
  const cut: string[] = [];
  try {
    for (const [i, url] of urls.entries()) {
      const whole = join(dir, `${i}.ttf`);
      await writeFile(whole, new Uint8Array(await (await get(url)).arrayBuffer()));
      const to = join(dir, `${i}-cut.ttf`);
      subset(whole, to);
      cut.push(Buffer.from(await readFile(to)).toString('base64'));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  await writeFile(out, invoiceFontsModule(cut[0] as string, cut[1] as string));
}

if (import.meta.main) {
  const out = resolve(import.meta.dir, '../src/parts/shop/invoice-fonts.ts');
  await makeInvoiceFonts(out);
  console.log(`Wrote ${out}`);
}
