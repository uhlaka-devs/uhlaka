/**
 * The program's words on the community's translation platform (ADR 0137 d2):
 * what `uhlaka-languages` runs, from a checkout of `uhlaka` at a release.
 *
 *   bun tools/languages.ts source <out.json>
 *       English, every message of `src/admin/messages.ts` and `src/blocks/words.ts`,
 *       as Weblate's i18next v4 JSON: flat keys, a message that depends on a
 *       number as `<key>_one`, `<key>_other` (the CLDR forms).
 *   bun tools/languages.ts to-platform <pack.json> <out.json>
 *       A pack (ADR 0021 d1) in the same form, to start a language from it
 *       (Romanian, moved onto the platform for review).
 *   bun tools/languages.ts pack <platform.json> <language> <name> <out.json> [--reviewed=0.42]
 *       Back from the platform to a pack, checked against English as the
 *       program checks it (what does not fit is left out and named), with
 *       `$reviewed`, how much people reviewed (d7). Prints how much is translated.
 *   bun tools/languages.ts sign <file> --key <file.key.json>
 *       The signature a list (`languages.json`) gives for a file (d4), as JSON.
 *
 * A message's places stay `{count}`, as the program writes them: Weblate's
 * project checks them with the flag `placeholders:r"\{\w+\}"`.
 */
import { type Catalog, flattenCatalog, isPlural, type Message, packCoverage, parsePack, type Plural } from '../src/core/index.ts';
import { ENGLISH } from '../src/site/languages.ts';
import { signPack } from '../src/site/language-catalog.ts';
import { readKeyFile, UHLAKA_KEYS } from '../src/site/signature.ts';

const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
const SUFFIX = new RegExp(`^(.+)_(${FORMS.join('|')})$`);

/** Messages by key, in the platform's form: a plural becomes one key per form. */
export function toPlatform(messages: Record<string, Message>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, message] of Object.entries(messages)) {
    if (typeof message === 'string') out[key] = message;
    else for (const form of FORMS) if (message[form] !== undefined) out[`${key}_${form}`] = message[form] as string;
  }
  return out;
}

/** A file the platform wrote nested (`{ "admin": { "nav": { … } } }`) read as flat keys, as one written flat is. */
export function flatKeys(value: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) Object.assign(out, flatKeys(inner as Record<string, unknown>, path));
    else out[path] = inner;
  }
  return out;
}

/** The platform's form back to messages, by English: a key English has as a plural gathers its forms again. */
export function fromPlatform(given: Record<string, unknown>, english: Record<string, Message> = flattenCatalog(ENGLISH)): Record<string, Message> {
  const flat = flatKeys(given);
  const out: Record<string, Message> = {};
  const plurals: Record<string, Partial<Plural>> = {};
  for (const [key, value] of Object.entries(flat)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const match = SUFFIX.exec(key);
    if (match && isPlural(english[match[1] as string])) {
      (plurals[match[1] as string] ??= {})[match[2] as (typeof FORMS)[number]] = value;
      continue;
    }
    out[key] = value;
  }
  for (const [key, forms] of Object.entries(plurals)) if (forms.other) out[key] = forms as Plural;
  return out;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export async function languagesCommand(args: string[], say: (line: string) => void = console.log): Promise<void> {
  const flags = args.filter((a) => a.startsWith('--'));
  const keyAt = args.indexOf('--key');
  const words = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--key');
  const [command, ...rest] = words;
  if (command === 'source' && rest[0]) {
    const english = toPlatform(flattenCatalog(ENGLISH));
    await Bun.write(rest[0], json(english));
    say(`Wrote ${Object.keys(flattenCatalog(ENGLISH)).length} English messages to ${rest[0]}.`);
    return;
  }
  if (command === 'to-platform' && rest[0] && rest[1]) {
    const { pack, issues } = parsePack(await Bun.file(rest[0]).json(), ENGLISH);
    if (!pack) throw new Error(`${rest[0]} is not a language pack: ${issues[0]?.message ?? ''}`);
    await Bun.write(rest[1], json(toPlatform(pack.messages)));
    say(`Wrote ${Object.keys(pack.messages).length} messages of ${pack.language} to ${rest[1]}.`);
    return;
  }
  if (command === 'pack' && rest.length >= 4) {
    const [from, language, name, to] = rest as [string, string, string, string];
    const reviewedFlag = flags.find((f) => f.startsWith('--reviewed='));
    const reviewed = reviewedFlag ? Math.min(1, Math.max(0, Number(reviewedFlag.slice('--reviewed='.length)) || 0)) : undefined;
    const messages = fromPlatform(await Bun.file(from).json());
    const { pack, issues } = parsePack({ $language: language, $name: name, ...messages }, ENGLISH);
    if (!pack) throw new Error(issues[0]?.message ?? 'not a pack');
    for (const issue of issues) say(`  left out: ${issue.key}: ${issue.message}`);
    const sorted = Object.fromEntries(Object.keys(flattenCatalog(ENGLISH)).flatMap((key) => (pack.messages[key] !== undefined ? [[key, pack.messages[key]]] : [])));
    await Bun.write(to, json({ $language: pack.language, $name: pack.name, ...(reviewed !== undefined ? { $reviewed: Math.round(reviewed * 1000) / 1000 } : {}), ...sorted }));
    say(`${pack.name}: ${Math.floor(packCoverage(pack, ENGLISH as Catalog) * 1000) / 10}% translated, ${issues.length} left out.`);
    return;
  }
  if (command === 'sign' && rest[0] && keyAt >= 0) {
    const key = readKeyFile(await Bun.file(args[keyAt + 1] as string).json());
    if (UHLAKA_KEYS[key.key] !== key.jwk.x) throw new Error(`the key ${key.key} is not one of Uhlaka's (UHLAKA_KEYS in src/site/signature.ts): a pack signed with it would not be taken`);
    const text = await Bun.file(rest[0]).text();
    say(JSON.stringify({ sha256: new Bun.CryptoHasher('sha256').update(text).digest('hex'), ...signPack(text, key) }));
    return;
  }
  throw new Error('usage: bun tools/languages.ts source <out.json> | to-platform <pack.json> <out.json> | pack <platform.json> <language> <name> <out.json> [--reviewed=0.5] | sign <file> --key <file.key.json>');
}

if (import.meta.main) await languagesCommand(Bun.argv.slice(2));
