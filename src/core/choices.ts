/**
 * Where a link may lead on the site (ADR 0148 d3): the addresses offered as
 * a link's address is typed, in the formatting bar's link, a block's link
 * field and the menu's "Another address". The author picks a page, an entry,
 * a category or a pop-up by its name instead of knowing its address.
 */
import { contentTypes, pagePath, type Site } from './page.ts';
import { entryPath, listPath, typeCategoryPath } from './post.ts';
import { popupHref } from './popup.ts';

export interface LinkChoice {
  /** The address, as a link on the site writes it: `/about/`, `/blog/a-post/`, `#popup-offer`. */
  href: string;
  /** What it is, by name: "Page: About us". */
  label: string;
}

/** What each kind of place is called, in the admin's language: `{name}` is its title, `{type}` the type's name. */
export interface ChoiceWords {
  page: string;
  entry: string;
  list: string;
  category: string;
  popup: string;
}

/** How many entries of each type are offered, newest first: enough to find a recent one; an older one is typed. */
export const CHOICE_ENTRIES = 200;

const say = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);

/**
 * The places a link may lead, in the order they are offered: the pages, each
 * type's list and its entries with its categories, then the pop-ups. Only the
 * main language's: a page in another language links within it by its own
 * address, which the author sees there.
 */
export function linkChoices(
  site: Site,
  pages: { slug: string; title: string; of?: string }[],
  entries: Record<string, { slug: string; title: string; date?: string; categories?: string[]; only?: string }[]>,
  sections: { slug: string; title: string; popup?: unknown }[],
  words: ChoiceWords,
): LinkChoice[] {
  const out: LinkChoice[] = [];
  const seen = new Set<string>();
  const add = (href: string, label: string): void => {
    if (seen.has(href)) return;
    seen.add(href);
    out.push({ href, label });
  };
  for (const page of pages) if (!page.of) add(pagePath(page.slug), say(words.page, { name: page.title || page.slug || '/' }));
  for (const type of contentTypes(site)) {
    const own = (entries[type.id] ?? []).filter((entry) => !entry.only);
    if (!own.length) continue;
    add(listPath(type), say(words.list, { type: type.name }));
    const newest = [...own].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, CHOICE_ENTRIES);
    for (const entry of newest) add(entryPath(type, entry.slug), say(words.entry, { type: type.singular || type.name, name: entry.title || entry.slug }));
    if (type.categories) {
      const names = [...new Set(own.flatMap((entry) => entry.categories ?? []))].sort((a, b) => a.localeCompare(b));
      for (const name of names) add(typeCategoryPath(type, name), say(words.category, { type: type.name, name }));
    }
  }
  for (const section of sections) if (section.popup) add(popupHref(section.slug), say(words.popup, { name: section.title }));
  return out;
}
