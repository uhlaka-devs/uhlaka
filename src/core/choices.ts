/**
 * Where a link may lead on the site (ADR 0149 d3): the addresses offered as
 * a link's address is typed, in the formatting bar's link, a block's link
 * field and the menu's "Another address". The author picks a page, an entry,
 * a category or a pop-up by its name instead of knowing its address.
 */
import { typeIn } from './multilingual.ts';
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
  /** An entry in another of the site's languages (ADR 0154 d6): `{label}` is how it is named there, `{language}` the language's code. */
  inLanguage?: string;
}

/** How many entries of each type are offered, newest first: enough to find a recent one; an older one is typed. */
export const CHOICE_ENTRIES = 200;

const say = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);

/**
 * The places a link may lead, in the order they are offered: the pages, each
 * type's list and its entries with its categories, then the pop-ups. An
 * entry in the site's other languages is offered there too, by its own title
 * and at its own address (ADR 0154 d6), and so is one written only in another
 * language. A page in another language links within it by its own address,
 * which the author sees there.
 */
export function linkChoices(
  site: Site,
  pages: { slug: string; title: string; of?: string }[],
  entries: Record<string, { slug: string; title: string; date?: string; categories?: string[]; only?: string; translations?: { language: string; slug: string; title?: string }[] }[]>,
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
  /** Each entry in the site's other languages (ADR 0154 d6): by its title there, at its address there. */
  const others = (type: ReturnType<typeof contentTypes>[number], all: NonNullable<(typeof entries)[string]>): void => {
    const newest = [...all].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, CHOICE_ENTRIES);
    for (const entry of newest) {
      const places = (entry.only ? [{ language: entry.only, slug: entry.slug, title: entry.title }] : (entry.translations ?? []).filter((t) => site.languages.includes(t.language)).map((t) => ({ language: t.language, slug: t.slug.slice(t.slug.indexOf('/') + 1) || entry.slug, title: t.title || entry.title }))).filter((p) => site.languages.includes(p.language));
      for (const place of places) {
        const there = typeIn(site, type, place.language);
        const label = say(words.entry, { type: there.singular || there.name, name: place.title || place.slug });
        add(entryPath(there, place.slug), say(words.inLanguage ?? '{label} ({language})', { label, language: place.language }));
      }
    }
  };
  for (const page of pages) if (!page.of) add(pagePath(page.slug), say(words.page, { name: page.title || page.slug || '/' }));
  for (const type of contentTypes(site)) {
    const all = entries[type.id] ?? [];
    const own = all.filter((entry) => !entry.only);
    if (!all.length) continue;
    if (!own.length) {
      others(type, all);
      continue;
    }
    add(listPath(type), say(words.list, { type: type.name }));
    const newest = [...own].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, CHOICE_ENTRIES);
    for (const entry of newest) add(entryPath(type, entry.slug), say(words.entry, { type: type.singular || type.name, name: entry.title || entry.slug }));
    if (type.categories) {
      const names = [...new Set(own.flatMap((entry) => entry.categories ?? []))].sort((a, b) => a.localeCompare(b));
      for (const name of names) add(typeCategoryPath(type, name), say(words.category, { type: type.name, name }));
    }
    others(type, all);
  }
  for (const section of sections) if (section.popup) add(popupHref(section.slug), say(words.popup, { name: section.title }));
  return out;
}
