/**
 * Pop-ups (ADR 0107 d4). A pop-up is a section (ADR 0033), written in the
 * builder like any other and translated by field; the section only adds
 * where it opens, when, how often and how it looks, each from a closed list.
 *
 * It is drawn into each public page it applies to as the browser's own
 * popover, with a close button, so a button can open it without any script.
 * The site's one script (`src/site/site-script.ts`) opens it by its "when"
 * and remembers "how often" on the visitor's device only.
 */
import type { Block } from './blocks.ts';
import type { Page } from './page.ts';
import { sectionBlocks } from './section.ts';
import { isObject, slugify } from './util.ts';

/** Every page; the pages drawn in one layout; the pages chosen by name. */
export const POPUP_WHERE = ['all', 'layout', 'pages'] as const;
/** On arrival at once, after 5 or 15 seconds; after half the page is scrolled; when the pointer leaves for the browser's bar; only when a button asks. */
export const POPUP_WHEN = ['now', '5s', '15s', 'half', 'leave', 'button'] as const;
/** Once each visit; once, then again after 7 or 30 days; every time. */
export const POPUP_OFTEN = ['visit', '7d', '30d', 'always'] as const;
/** A box in the middle; a bar at the bottom; a panel at the side. */
export const POPUP_LOOK = ['box', 'bar', 'side'] as const;

export type PopupWhere = (typeof POPUP_WHERE)[number];
export type PopupWhen = (typeof POPUP_WHEN)[number];
export type PopupOften = (typeof POPUP_OFTEN)[number];
export type PopupLook = (typeof POPUP_LOOK)[number];

/** How many pages a pop-up may be chosen for by name. */
export const MAX_POPUP_PAGES = 100;

/** A section shown as a pop-up: where, when, how often and how it looks. */
export interface Popup {
  where: PopupWhere;
  /** With `where: 'layout'`: the layout's id. */
  layout?: string;
  /** With `where: 'pages'`: the pages' addresses in the main language (`''` is the home page). */
  pages?: string[];
  when: PopupWhen;
  often: PopupOften;
  look: PopupLook;
}

/** What a section becomes when the owner first turns it into a pop-up: a box, on every page, after 5 seconds, once each visit. */
export const NEW_POPUP: Popup = { where: 'all', when: '5s', often: 'visit', look: 'box' };

const one = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback);

/** A pop-up's settings, cleaned; null when it is not one. Every choice outside its list falls back to the new pop-up's. */
export function cleanPopup(input: unknown): Popup | null {
  if (!isObject(input)) return null;
  const where = one(POPUP_WHERE, input.where, 'all');
  const layout = slugify(input.layout);
  const pages = Array.isArray(input.pages)
    ? [...new Set(input.pages.filter((p): p is string => typeof p === 'string').map((p) => p.split('/').map(slugify).filter(Boolean).join('/')))].slice(0, MAX_POPUP_PAGES)
    : [];
  return {
    where,
    ...(where === 'layout' && layout ? { layout } : {}),
    ...(where === 'pages' ? { pages } : {}),
    when: one(POPUP_WHEN, input.when, NEW_POPUP.when),
    often: one(POPUP_OFTEN, input.often, NEW_POPUP.often),
    look: one(POPUP_LOOK, input.look, NEW_POPUP.look),
  };
}

/** A pop-up as a page draws it: the section's name, its title and blocks in the page's language, and its settings. */
export interface ShownPopup {
  slug: string;
  title: string;
  popup: Popup;
  blocks: Block[];
}

/** A section met inside a pop-up draws nothing, as inside any section. */
const flat = (blocks: Block[]): Block[] => blocks.flatMap((b) => (b.type === 'section' ? [] : [b.children ? { ...b, children: flat(b.children) } : b]));

/** The sections shown as pop-ups, in this language, in the order they are kept. */
export function popupsOf(sections: readonly Page[], language: string): ShownPopup[] {
  return sections
    .filter((s): s is Page & { popup: Popup } => !!s.popup)
    .map((s) => ({ slug: s.slug, title: s.translations?.[language]?.title || s.title, popup: s.popup, blocks: flat(sectionBlocks(s, language)) }));
}

/** The id a pop-up has on a page, which a button names to open it. */
export const popupId = (slug: string): string => `popup-${slug}`;

/** The address a link holds to lead to a pop-up: what a button, a hero or the menu keeps. */
export const popupHref = (slug: string): string => `#${popupId(slug)}`;

/** The pop-up a link leads to, by its name; null for any other link. */
export const popupOfHref = (href: string | undefined | null): string | null => /^#popup-([a-z0-9][a-z0-9-]*)$/.exec(href ?? '')?.[1] ?? null;

/** Where a page is, as the pop-ups ask: its address and the main language's (a translation answers for its page), and its layout. */
export interface PopupPlace {
  /** The addresses this page answers to, as `/about/`; empty for a place that is not a page (a list, an entry). */
  paths: string[];
  layout: string;
}

/** Whether a pop-up is drawn on this page. */
export function popupHere(popup: Popup, place: PopupPlace): boolean {
  if (popup.where === 'all') return true;
  if (popup.where === 'layout') return !!popup.layout && popup.layout === place.layout;
  const chosen = new Set((popup.pages ?? []).map((slug) => (slug ? `/${slug}/` : '/')));
  return place.paths.some((p) => chosen.has(p));
}
