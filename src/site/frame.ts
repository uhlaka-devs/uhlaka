/**
 * A page kept in two parts and joined when it is served (ADR 0113): the frame
 * of its layout in its language, and its own part. Joining is putting strings
 * one after the other; the bytes are those of the page drawn whole.
 */
import { ADDRESS_MARK, CRUMBS_END, CRUMBS_MARK, type HeadLines, HOME_MARK, LANGUAGES_END, LANGUAGES_MARK, MAIN_END, MAIN_MARK, NAME_MARK, type Splitting } from '../blocks/split.ts';
import { popupHere, type Popup } from '../core/index.ts';
import { SITE_SCRIPT_LINE } from './document.ts';
import { needsSiteScript } from './site-script.ts';

/** What every page of a layout shares in a language, with the places each page fills. */
export interface Frame {
  language: string;
  /** Its layout, and where each pop-up it holds is shown (ADR 0107 d4). */
  layout: string;
  popups: Record<string, Popup>;
  f0: string[];
  f1: string[];
  f2: string[];
  /** The body, marked: the menu's links and items, the pop-ups, the language switcher, the page's own part. */
  body: string;
  /** The site's small script, for what the frame itself holds (pop-ups aside: each says so). */
  needs: boolean;
  /** Whether the site shows breadcrumbs (ADR 0050 d4). */
  crumbs: boolean;
  /** The site's name and address, for the marks in each page's own part. */
  name: string;
  address: string;
}

/** What only one page holds. */
export interface PagePart {
  /** The path of its frame's row. */
  frame: string;
  /** Where the visitor is, as the menu compares it. */
  current: string;
  /** Where the site's name leads. */
  home: string;
  /** The addresses a pop-up chosen for pages goes by. */
  paths: string[];
  /** Lines put first in the head: a page behind a password or for members says so (ADR 0043, ADR 0064 d4). */
  pre: string[];
  p0: string[];
  p1: string[];
  css: string[];
  data: string[];
  languages: string;
  main: string;
  needs: boolean;
  /** Which of the site's name (`n`) and address (`u`) its pieces hold as marks; '' for none. */
  marks: string;
}

/** The start of a page's own part as it is kept: the server joins it with its frame. */
export const PART_START = '\u0000uhlaka-part\n';

/** Where a frame is kept: a path visitors cannot ask for (the runtime refuses a part starting with a dot). */
export const framePath = (language: string, layout: string, lists: boolean): string => `.frames/${language}/${layout}${lists ? '' : '.bare'}.json`;

const between = (text: string, start: string, end: string): string => {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  return a < 0 || b < 0 ? '' : text.slice(a + start.length, b);
};

const bodyOf = (whole: string): string => {
  const a = whole.indexOf('<body>\n') + '<body>\n'.length;
  // Svelte, run for development, puts a comment of its own before each mark (`<!--45h-->`): not part of the page.
  return whole.slice(a, whole.lastIndexOf('\n</body>')).replace(/<!--[a-z0-9]{1,10}-->(?=<!--u:|\uE002)/g, '');
};

/** A frame, from a page drawn in a frame's mode with nothing of its own. */
export function frameFrom(whole: string, head: HeadLines, layout: string, popups: { slug: string; popup: Popup }[], crumbs: boolean, name: string, address: string): Frame {
  const body = bodyOf(whole);
  const bare = body.replace(POPUPS, '');
  return { language: head.language, layout, popups: Object.fromEntries(popups.map((one) => [one.slug, one.popup])), f0: head.f0, f1: head.f1, f2: head.f2, body, needs: needsSiteScript(bare), crumbs, name, address };
}

/** A page's own part, from the page drawn whole in a page's mode. */
export function partFrom(whole: string, split: Splitting, frame: string): PagePart {
  const body = bodyOf(whole);
  const head = split.head as HeadLines;
  const main = between(body, MAIN_MARK, MAIN_END);
  return {
    frame,
    current: split.current ?? '',
    home: split.home ?? '/',
    paths: split.paths ?? [],
    pre: [],
    p0: head.p0,
    p1: head.p1,
    css: head.css,
    data: head.data,
    languages: between(body, LANGUAGES_MARK, LANGUAGES_END),
    main,
    needs: needsSiteScript(main),
    marks: '',
  };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** What a kept part says of itself, before its `<main>`: the main is kept as it is, after one line of JSON, and served as its bytes. */
type PartHead = Omit<PagePart, 'main'> & {
  /** Where its breadcrumbs are in the bytes of its main: left out while the site shows none. */
  crumbs: [number, number] | null;
};

/** A page's own part as it is kept: a line of JSON, then its main as it is (ADR 0113 d3). */
export function encodePart(part: PagePart): string {
  let main = part.main;
  let crumbs: [number, number] | null = null;
  const a = main.indexOf(CRUMBS_MARK);
  const b = a < 0 ? -1 : main.indexOf(CRUMBS_END, a);
  if (b >= 0) {
    const before = main.slice(0, a);
    const inside = main.slice(a + CRUMBS_MARK.length, b);
    main = before + inside + main.slice(b + CRUMBS_END.length);
    const at = encoder.encode(before).length;
    crumbs = [at, at + encoder.encode(inside).length];
  }
  const { main: _main, ...rest } = part;
  // JSON writes no line break of its own: the first one ends it.
  return `${PART_START}${JSON.stringify({ ...rest, crumbs } satisfies PartHead)}\n${main}`;
}

/** A kept part: what it says of itself, and its main as bytes. Null for any other file. */
export type KeptPart = { head: PartHead; main: Uint8Array };
const START_BYTES = new TextEncoder().encode(PART_START);
export function partOf(body: Uint8Array): KeptPart | null {
  const start = START_BYTES.length;
  if (body.length < start) return null;
  for (let i = 0; i < start; i++) if (body[i] !== START_BYTES[i]) return null;
  const end = body.indexOf(10, start);
  if (end < 0) return null;
  return { head: JSON.parse(decoder.decode(body.subarray(start, end))) as PartHead, main: body.subarray(end + 1) };
}

const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const inJson = (v: string): string => JSON.stringify(v).slice(1, -1).replace(/</g, '\\u003c');

const NAME_URI = encodeURIComponent(NAME_MARK);
const ADDRESS_URI = encodeURIComponent(ADDRESS_MARK);

/** The site's name and address in a piece of a page's own part: written for HTML, for an address, or for JSON. */
function filled(text: string, frame: Frame, json = false): string {
  if (!text.includes(NAME_MARK) && !text.includes(ADDRESS_MARK) && !text.includes(NAME_URI) && !text.includes(ADDRESS_URI)) return text;
  if (json) return text.replaceAll(NAME_MARK, inJson(frame.name)).replaceAll(ADDRESS_MARK, inJson(frame.address));
  return text
    .replaceAll(NAME_URI, encodeURIComponent(frame.name))
    .replaceAll(ADDRESS_URI, encodeURIComponent(frame.address))
    .replaceAll(NAME_MARK, esc(frame.name))
    .replaceAll(ADDRESS_MARK, attr(frame.address));
}

/** Whether a page's own part names the site's name or address where search or its data reads it: such a page is drawn again when they change. */
export function marksIn(part: PagePart): string {
  const main = part.main;
  const title = part.p1[0] ?? '';
  return `${main.includes(NAME_MARK) || main.includes(NAME_URI) || title.includes(NAME_MARK) ? 'n' : ''}${main.includes(ADDRESS_MARK) || main.includes(ADDRESS_URI) ? 'u' : ''}`;
}

/** Which marks a page's own part holds anywhere (`n`, `u`): a part with none is joined without looking for them. */
export function allMarks(part: PagePart): string {
  const text = [part.main, part.languages, ...part.p0, ...part.p1, ...part.data].join('\n');
  return `${text.includes(NAME_MARK) || text.includes(NAME_URI) ? 'n' : ''}${text.includes(ADDRESS_MARK) || text.includes(ADDRESS_URI) ? 'u' : ''}`;
}

const POPUPS = /<!--u:p ([a-z0-9-]+?)-->([\s\S]*?)<!--u:\/p-->/g;
const SLOTS = new RegExp(`${HOME_MARK}|${MAIN_MARK}|${LANGUAGES_MARK}|<!--u:a (.*?)--><a ([^>]*)>|<!--u:s (.*?)--><summary>|<!--u:p ([a-z0-9-]+?)-->([\\s\\S]*?)<!--u:/p-->`, 'g');

/** A frame cut once into its pieces and its places (ADR 0113 d3): joining a page is then putting strings one after the other. */
type Piece = string | { home: true } | { main: true } | { languages: true } | { link: string; attrs: string } | { holds: string[] } | { popup: string; inside: string; shown: boolean };
const CUT = new WeakMap<Frame, Piece[]>();

function piecesOf(frame: Frame): Piece[] {
  let found = CUT.get(frame);
  if (found) return found;
  found = [];
  let at = 0;
  for (const match of frame.body.matchAll(SLOTS)) {
    const [whole, link, attrs, holds, popup, inside] = match;
    if (match.index > at) found.push(frame.body.slice(at, match.index));
    at = match.index + whole.length;
    if (whole === HOME_MARK) found.push({ home: true });
    else if (whole === MAIN_MARK) found.push({ main: true });
    else if (whole === LANGUAGES_MARK) found.push({ languages: true });
    else if (link !== undefined) found.push({ link: JSON.parse(link) as string, attrs: attrs as string });
    else if (holds !== undefined) found.push({ holds: JSON.parse(holds) as string[] });
    else found.push({ popup: popup as string, inside: inside as string, shown: (inside as string).includes(' data-popup="') });
  }
  if (at < frame.body.length) found.push(frame.body.slice(at));
  CUT.set(frame, found);
  return found;
}

/** The pieces of a frame as bytes, once: a link or an item of the menu both as it is and as where the visitor is. */
type BytePiece = Uint8Array | { home: true } | { main: true } | { languages: true } | { href: string; plain: Uint8Array; here: Uint8Array } | { holds: string[]; plain: Uint8Array; here: Uint8Array } | { popup: string; inside: Uint8Array; shown: boolean };
const BYTES = new WeakMap<Frame, BytePiece[]>();
const SUMMARY = encoder.encode('<summary>');
const SUMMARY_HERE = encoder.encode('<summary class="current">');

function bytesOf(frame: Frame): BytePiece[] {
  let found = BYTES.get(frame);
  if (!found) {
    found = piecesOf(frame).map((piece): BytePiece => {
      if (typeof piece === 'string') return encoder.encode(piece);
      if ('link' in piece) return { href: piece.link, plain: encoder.encode(`<a ${piece.attrs}>`), here: encoder.encode(`<a ${piece.attrs} aria-current="page">`) };
      if ('holds' in piece) return { holds: piece.holds, plain: SUMMARY, here: SUMMARY_HERE };
      if ('popup' in piece) return { popup: piece.popup, inside: encoder.encode(piece.inside), shown: piece.shown };
      return piece;
    });
    BYTES.set(frame, found);
  }
  return found;
}

/**
 * A page as visitors get it: its frame with what it holds put in each place,
 * as bytes. The page's main is not read: its bytes are put in as they were
 * kept, without their breadcrumbs while the site shows none.
 */
export function joinedBytes(frame: Frame, found: KeptPart): Uint8Array {
  const { head: part } = found;
  const main = found.main;
  const marked = part.marks !== '';
  const chunks: Uint8Array[] = [];
  let popups = false;
  const text = (value: string): void => {
    chunks.push(encoder.encode(value));
  };
  let mains = part.crumbs && !frame.crumbs ? [main.subarray(0, part.crumbs[0]), main.subarray(part.crumbs[1])] : [main];
  // The site's name or address in its main: rare, and read then.
  if (marked) mains = mains.map((one) => encoder.encode(filled(decoder.decode(one), frame)));
  const pieces = bytesOf(frame);
  const tail: Uint8Array[] = [];
  for (const piece of pieces) {
    if (piece instanceof Uint8Array) tail.push(piece);
    else if ('home' in piece) tail.push(encoder.encode(attr(part.home)));
    else if ('main' in piece) tail.push(...mains);
    else if ('languages' in piece) tail.push(encoder.encode(marked ? filled(part.languages, frame) : part.languages));
    else if ('href' in piece) tail.push(piece.href === part.current ? piece.here : piece.plain);
    else if ('holds' in piece) tail.push(piece.holds.includes(part.current) ? piece.here : piece.plain);
    else {
      const popup = frame.popups[piece.popup];
      if (popup && popupHere(popup, { paths: part.paths, layout: frame.layout })) {
        tail.push(piece.inside);
        // Only a pop-up itself carries `data-popup`; its link does not (ADR 0107 d4).
        if (piece.shown) popups = true;
      }
    }
  }
  const needs = frame.needs || part.needs || popups;
  const lines = [
    ...part.pre,
    ...frame.f0,
    ...(marked ? part.p0.map((line) => filled(line, frame)) : part.p0),
    ...frame.f1,
    ...(marked ? part.p1.map((line) => filled(line, frame)) : part.p1),
    ...frame.f2,
    ...part.css,
    ...(needs ? [SITE_SCRIPT_LINE] : []),
    ...(marked ? part.data.map((line) => filled(line, frame, true)) : part.data),
  ];
  text(`<!doctype html>\n<html lang="${esc(frame.language)}">\n<head>\n${lines.join('\n')}\n</head>\n<body>\n`);
  chunks.push(...tail);
  text('\n</body>\n</html>\n');
  let size = 0;
  for (const chunk of chunks) size += chunk.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** The same as text: the page drawn now, for search and its data. */
export const joined = (frame: Frame, part: PagePart): string => decoder.decode(joinedBytes(frame, partOf(encoder.encode(encodePart(part))) as KeptPart));
