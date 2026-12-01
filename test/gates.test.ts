/**
 * The core stays pure (ADR 0001, "what Zveltio gives us"): no database, no
 * framework, no runtime API. Whatever becomes a shared package one day starts
 * here, and it can only be shared if it never learned where it runs.
 */
import { expect, test } from 'bun:test';
import { readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

const CORE = new URL('../src/core/', import.meta.url);
const VIEW = new URL('../src/view/', import.meta.url);

/** Every import of every file in the folder must match; nothing reaches the runtime. */
async function pure(folder: URL, allowed: RegExp, atLeast: number): Promise<void> {
  const files = (await readdir(folder)).filter((f) => f.endsWith('.ts'));
  expect(files.length).toBeGreaterThanOrEqual(atLeast);
  for (const file of files) {
    const source = await Bun.file(new URL(file, folder)).text();
    const imports = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    for (const spec of imports) expect(`${file} imports ${spec}`).toMatch(allowed);
    expect(`${file}: ${/\b(Bun|process|document|window)\.[A-Za-z]/.test(source)}`).toBe(`${file}: false`);
  }
}

test('core files import only each other, and the view format', () => pure(CORE, / imports (\.\/[a-z]+|\.\.\/view\/index)\.ts$/, 6));

// ADR 0031 d4: the view format stands on its own, so another front end can take it as it is.
test('the view format imports only itself', () => pure(VIEW, / imports \.\/[a-z]+\.ts$/, 3));

/** Every import of every code file under a folder of the repository, by file, as written. */
async function importsUnder(folder: string): Promise<{ file: string; spec: string }[]> {
  const root = resolve(import.meta.dir, '..');
  const files = (await readdir(join(root, folder), { recursive: true })).filter((f) => /\.(ts|svelte)$/.test(f));
  const found: { file: string; spec: string }[] = [];
  for (const file of files) {
    const source = await Bun.file(join(root, folder, file)).text();
    for (const m of source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) found.push({ file: join(folder, file), spec: m[1]! });
  }
  return found;
}

/** Where a relative import leads, from the repository's root; a package's name as it is. */
const leadsTo = (file: string, spec: string): string => (spec.startsWith('.') ? relative('.', join(dirname(file), spec)) : spec);

// ADR 0095: the extensions reach the program only through the SDK, so that they can move to a repository of their own.
test('the extensions import only themselves, the SDK and packages, never the program', async () => {
  // Only the statistics are here now; the others are in uhlaka-extensions (ADR 0096 d1), held to the same there.
  const found = await importsUnder('extensions');
  expect(found.length).toBeGreaterThan(0);
  for (const { file, spec } of found) {
    const to = leadsTo(file, spec);
    const fine = spec.startsWith('.') ? to.startsWith('extensions/') || to.startsWith('sdk/') : true;
    expect(`${file} imports ${spec}`).toBe(fine ? `${file} imports ${spec}` : `${file} imports ${spec}: only extensions/ and sdk/`);
  }
});

// ADR 0095 d1: the SDK is MIT and stands on its own.
test('the SDK imports only itself', async () => {
  for (const { file, spec } of await importsUnder('sdk')) expect(`${file} imports ${spec}`).toMatch(/ imports \.\/[a-z-]+\.ts$/);
});

// ADR 0095 d3: the program carries one extension, the statistics; it reads no other.
test('the program reads no extension but the statistics', async () => {
  const found = [...(await importsUnder('src')), ...(await importsUnder('tools'))].filter(({ file, spec }) => leadsTo(file, spec).startsWith('extensions/'));
  for (const { file, spec } of found) expect(`${file} imports ${leadsTo(file, spec)}`).toMatch(/ imports extensions\/stats\//);
  expect(found.length).toBeGreaterThan(0);
});
