/**
 * Pictures of the library described by an extension (ADR 0119): the first
 * extension turned on that has an action on the media library, which saw the
 * site's pictures by the owner's leave when it was installed (ADR 0059 d3).
 *
 * The program sends only pictures without a description, at most twelve at a
 * time, and keeps what comes back only for a picture that still has none when
 * it answers: words a person wrote meanwhile are never replaced.
 */
import { mediaKindOf } from '../core/media.ts';
import { str } from '../core/util.ts';
import type { ExtensionHostApi } from './extensions.ts';
import type { MediaItem, Store } from './store.ts';

/** At most this many pictures go in one call, as on a block (ADR 0059 d2). */
export const DESCRIBE_BATCH = 12;
/** The longest description kept, as one typed in the library. */
const ALT_MAX = 300;

/** The extension and its action that describe the library's pictures; null when none is on. */
export async function describer(store: Store): Promise<{ extension: string; action: string; displayName: string } | null> {
  for (const installed of await store.extensions()) {
    if (!installed.enabled) continue;
    const action = installed.manifest.actions.find((a) => a.on === 'media' && a.pictures);
    if (action) return { extension: installed.manifest.name, action: action.name, displayName: installed.manifest.displayName };
  }
  return null;
}

/** A picture of the library that has no description. */
const undescribed = (item: MediaItem): boolean => item.kind === 'image' && !item.alt.trim();

/**
 * Describes the pictures named, of those that still have no description, in
 * calls of at most twelve. Gives back the names it kept a description for.
 */
export async function describePictures(store: Store, host: Pick<ExtensionHostApi, 'run'>, names: string[]): Promise<string[]> {
  const by = await describer(store);
  if (!by) return [];
  const asked = new Set(names.filter((name) => mediaKindOf(name) === 'image'));
  const pictures = (await store.media()).filter((item) => asked.has(item.name) && undescribed(item));
  const site = await store.site();
  const kept: string[] = [];
  for (let at = 0; at < pictures.length; at += DESCRIBE_BATCH) {
    const batch = pictures.slice(at, at + DESCRIBE_BATCH);
    const answer = (await host.run(by.extension, by.action, {
      pictures: batch.map((item) => ({ src: item.path, name: item.label || item.name, alt: '' })),
      language: site.language,
      site: { name: site.name, language: site.language, languages: site.languages },
    })) as { pictures?: unknown } | null;
    const given = Array.isArray(answer?.pictures) ? answer.pictures : [];
    // Read again: a description typed while the model was looking stays.
    const now = new Map((await store.media()).map((item) => [item.name, item]));
    for (const one of given) {
      if (!one || typeof one !== 'object') continue;
      const { src, alt } = one as { src?: unknown; alt?: unknown };
      const item = batch.find((b) => b.path === src);
      const words = str(alt, ALT_MAX).replace(/\s+/g, ' ').trim();
      const current = item ? now.get(item.name) : undefined;
      if (!item || !words || !current || !undescribed(current) || kept.includes(item.name)) continue;
      await store.setMediaTexts(item.name, { alt: words });
      kept.push(item.name);
    }
  }
  return kept;
}

/**
 * One step of "Describe every picture without a description": the next
 * twelve pictures without one, leaving out those already tried in this round
 * (a picture the model cannot look at stays without words, and is not asked
 * for again and again). Says how many are left after it.
 */
export async function describeNext(store: Store, host: Pick<ExtensionHostApi, 'run'>, skip: string[]): Promise<{ tried: string[]; described: string[]; left: number }> {
  const skipped = new Set(skip);
  const waiting = (await store.media()).filter((item) => undescribed(item) && !skipped.has(item.name));
  const tried = waiting.slice(0, DESCRIBE_BATCH).map((item) => item.name);
  const described = tried.length ? await describePictures(store, host, tried) : [];
  return { tried, described, left: Math.max(0, waiting.length - tried.length) };
}
