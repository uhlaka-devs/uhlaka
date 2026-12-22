/**
 * The language packs this installation has (ADR 0021): the ones that ship
 * (`languages/`, inside the program), and any in the folder UHLAKA_LANGUAGES
 * names, read when the program starts. Each is checked against English before it is used; what
 * does not fit is left out, and said once on the console.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Catalog, EXTENSION_WORDS_MAX, type LanguagePack, packCoverage, placeholderWords, parsePack } from '../core/index.ts';
import { en as admin } from '../admin/messages.ts';
import { en as site, useSitePacks } from '../blocks/words.ts';
import { SHIPPED_LANGUAGES } from './shipped.ts';

/** Every word Uhlaka says, in English: what every pack is checked against, and what a pack leaves out falls back to. */
export const ENGLISH = { admin, site } as unknown as Catalog;

export interface LanguageInfo {
  language: string;
  name: string;
  /** How much of English the pack says, from 0 to 1. */
  coverage: number;
  /**
   * How much of it people reviewed, from 0 to 1 (ADR 0137 d7): a pack the
   * community's platform made says so in `$reviewed`; English, Romanian and a
   * pack without it are the team's, reviewed.
   */
  reviewed: number;
}

/** How much of a pack people reviewed, as its `$reviewed` says; 1 when it does not say. */
const reviewedOf = (raw: unknown): number => {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).$reviewed : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
};

/**
 * The packs that ship, then those in these folders, checked. A later pack of
 * a language replaces an earlier one's.
 */
export function readLanguages(folders: string[], shipped: Record<string, unknown> = SHIPPED_LANGUAGES): { packs: LanguagePack[]; problems: string[]; reviewed: Map<string, number> } {
  const found = new Map<string, LanguagePack>();
  const reviewed = new Map<string, number>();
  const problems: string[] = [];
  const take = (file: string, raw: unknown): void => {
    const { pack, issues } = parsePack(raw, ENGLISH);
    for (const issue of issues) problems.push(`${file}: ${issue.key ? `${issue.key}: ` : ''}${issue.message}`);
    if (pack) {
      found.set(pack.language, pack);
      reviewed.set(pack.language, reviewedOf(raw));
    }
  };
  for (const file of Object.keys(shipped).sort()) take(file, shipped[file]);
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    // `<language>~<extension>.json` is an extension's words (ADR 0137 d5), read by extensionPacks.
    for (const file of readdirSync(folder).filter((f) => f.endsWith('.json') && !f.includes('~') && f !== 'downloaded.json').sort()) {
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(join(folder, file), 'utf8'));
      } catch (error) {
        problems.push(`${file}: not JSON (${error instanceof Error ? error.message : String(error)})`);
        continue;
      }
      take(file, raw);
    }
  }
  return { packs: [...found.values()], problems, reviewed };
}

/**
 * The words of extensions in a folder of downloaded languages (ADR 0137 d5):
 * `<language>~<extension>.json`, `{ "$language", "$extension", "<English>": "<words>" }`,
 * by extension, then language. Cut as a package's own `messages` are.
 */
export function extensionPacks(folder: string): Map<string, Record<string, Record<string, string>>> {
  const out = new Map<string, Record<string, Record<string, string>>>();
  if (!folder || !existsSync(folder)) return out;
  for (const file of readdirSync(folder).filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*~[a-z0-9][a-z0-9-]{0,39}\.json$/.test(f)).sort()) {
    const [language = '', name = ''] = file.slice(0, -'.json'.length).split('~');
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(folder, file), 'utf8'));
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const words: Record<string, string> = {};
    for (const [english, said] of Object.entries(raw as Record<string, unknown>).slice(0, 400))
      if (!english.startsWith('$') && typeof said === 'string' && said.trim()) words[english.slice(0, EXTENSION_WORDS_MAX)] = said.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, EXTENSION_WORDS_MAX);
    out.set(name, { ...(out.get(name) ?? {}), [language]: words });
  }
  return out;
}

const own = [process.env.UHLAKA_LANGUAGES ?? ''].filter(Boolean);
/** The folder of downloaded languages (ADR 0137 d4), once the server names it. */
let downloads = '';
let loaded = readLanguages(own);
let extensionWords = new Map<string, Record<string, Record<string, string>>>();
const sayProblems = (problems: string[]): void => {
  if (problems.length) console.error(`Language packs: ${problems.length} messages were left out.\n${problems.map((p) => `  ${p}`).join('\n')}`);
};
sayProblems(loaded.problems);
useSitePacks(loaded.packs);

/**
 * Reads the packs again, with those downloaded into this folder (ADR 0137
 * d4): the shipped first, then the downloaded, then UHLAKA_LANGUAGES's, which
 * still wins for a language it names. Called when the server starts and after
 * each download.
 */
export function useDownloads(folder: string): void {
  downloads = folder;
  loaded = readLanguages([folder, ...own]);
  extensionWords = extensionPacks(folder);
  sayProblems(loaded.problems.filter((p) => !p.endsWith('English has no such message')));
  useSitePacks(loaded.packs);
}

/** The folder downloaded languages are kept in, or '' when this installation downloads none. */
export const downloadsIn = (): string => downloads;

/** The words a downloaded pack gives an extension, by language: they come before what its package carries (ADR 0137 d5). */
export const extensionPackWords = (name: string): Record<string, Record<string, string>> => extensionWords.get(name) ?? {};

/** The pack for a language, by its code or the language it belongs to (`pt` for `pt-BR`), or null for English. */
export function packFor(language: string): LanguagePack | null {
  return loaded.packs.find((p) => p.language === language) ?? loaded.packs.find((p) => p.language === language.split('-')[0]) ?? null;
}

/** The languages the admin and the site can be in: English, then every pack. */
export const languages = (): LanguageInfo[] => [
  { language: 'en', name: 'English', coverage: 1, reviewed: 1 },
  ...loaded.packs
    .map((pack) => ({ language: pack.language, name: pack.name, coverage: packCoverage(pack, ENGLISH), reviewed: loaded.reviewed.get(pack.language) ?? 1 }))
    .sort((a, b) => a.name.localeCompare(b.name)),
];

/** The example words of the ready-made parts in English and in every pack, for the check before publishing (ADR 0107 d1). */
export const patternExamples = (): string[] => [
  ...placeholderWords(),
  ...loaded.packs.flatMap((pack) =>
    placeholderWords(Object.fromEntries(Object.entries(pack.messages).filter(([key, value]) => key.startsWith('admin.patterns.words.') && typeof value === 'string').map(([key, value]) => [key.slice('admin.patterns.words.'.length), value as string]))),
  ),
];
