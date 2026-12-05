/**
 * A page drawn in two parts (ADR 0113): its frame, the same for every page of
 * a layout in a language, and its own part. While a page or a frame is drawn
 * for a site the server keeps, `SPLIT.now` says which, and the frame marks
 * the places a page fills when it is served. Drawing is synchronous, so one
 * value at a time is enough; anything else (the editor, an export) draws
 * whole pages, with no marks.
 */

export interface Splitting {
  /** A page's own part, or a frame. */
  mode: 'page' | 'frame';
  /** What the page drawn named as where the visitor is: the menu marks it. */
  current?: string;
  /** Where the site's name leads in this page's language. */
  home?: string;
  /** The addresses a pop-up chosen for pages goes by (ADR 0107 d4): the page's own, and its translations'. */
  paths?: string[];
  /** The lines of the head, in groups: the frame's (`f`), the page's own, its styles and its data for search engines. */
  head?: HeadLines;
}

export interface HeadLines {
  language: string;
  f0: string[];
  p0: string[];
  f1: string[];
  p1: string[];
  f2: string[];
  css: string[];
  data: string[];
}

export const SPLIT: { now: Splitting | null } = { now: null };

/** Where a page's own words go inside `<main>`, and where its language switcher goes. */
export const MAIN_MARK = '<!--u:m-->';
export const MAIN_END = '<!--u:/m-->';
export const LANGUAGES_MARK = '<!--u:l-->';
export const LANGUAGES_END = '<!--u:/l-->';
/** Around a page's breadcrumbs: shown only while the site shows them. */
export const CRUMBS_MARK = '<!--u:b-->';
export const CRUMBS_END = '<!--u:/b-->';
/** JSON that a comment can hold. */
const inComment = (value: unknown): string => JSON.stringify(value).replace(/>/g, '\\u003e').replace(/-/g, '\\u002d');
/** Before a link of the menu, with where it leads: the page there is where the visitor is. */
export const linkMark = (href: string): string => `<!--u:a ${inComment(href)}-->`;
/** Before an item of the menu that holds others: the hrefs it holds. */
export const holdsMark = (hrefs: string[]): string => `<!--u:s ${inComment(hrefs)}-->`;
/** Around what is drawn only when a page shows a pop-up: its link, and the pop-up itself. */
export const popupMark = (slug: string): string => `<!--u:p ${slug}-->`;
export const POPUP_END = '<!--u:/p-->';
/** In place of the site's name, and of its address, in a page's own part: filled from the frame when it is served. */
export const NAME_MARK = '\uE000';
export const ADDRESS_MARK = '\uE001';
/** In place of where the site's name leads, in a frame. */
export const HOME_MARK = '\uE002';
