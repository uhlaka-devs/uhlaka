/**
 * The site's menu as a document (ADR 0008): a short tree of items the owner
 * arranges. What it holds is content, like the logo: it stays when the style
 * changes. How it is drawn is the style's.
 *
 * An item points at a page or the blog by name, not by address. So its label
 * can follow the page's title, and an item whose page is gone is left out of
 * the menu instead of leading nowhere (`navigation.ts`).
 */
import { POSTS_TYPE } from './types.ts';
import { isId, isObject, newId, safeHref, slugify, str } from './util.ts';

export type MenuTarget =
  | { kind: 'page'; slug: string }
  /** The list of a content type the owner added. */
  | { kind: 'type'; id: string }
  | { kind: 'url'; href: string }
  /** The visitor's account (ADR 0064 d4): signing in, or the account; drawn only while accounts are on. */
  | { kind: 'account' }
  /** A heading that only opens what is under it. */
  | { kind: 'none' };

export interface MenuNode {
  id: string;
  /** What the item says. Empty means "the title of what it points at". */
  label: string;
  target: MenuTarget;
  children: MenuNode[];
}

/** Top items, the items under one, and the links under those: three levels. */
export const MENU_DEPTH = 3;
export const MENU_MAX_ITEMS = 12;

function cleanTarget(raw: unknown): MenuTarget {
  if (!isObject(raw)) return { kind: 'none' };
  if (raw.kind === 'page') return { kind: 'page', slug: slugify(raw.slug) };
  // The blog was a target of its own before ADR 0025; it is a type now.
  if (raw.kind === 'blog') return { kind: 'type', id: POSTS_TYPE };
  if (raw.kind === 'type' && slugify(raw.id)) return { kind: 'type', id: slugify(raw.id) };
  // Kept while the address is still being typed; an item with no address is not drawn.
  if (raw.kind === 'url') return { kind: 'url', href: safeHref(raw.href) };
  if (raw.kind === 'account') return { kind: 'account' };
  return { kind: 'none' };
}

/**
 * Untrusted input as a clean menu. `null` (or anything that is not a list)
 * means the owner has not arranged a menu, and the site makes one from its
 * pages.
 */
export function normalizeMenu(input: unknown): MenuNode[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<string>();
  const walk = (list: unknown, depth: number): MenuNode[] =>
    (Array.isArray(list) ? list : [])
      .filter(isObject)
      .slice(0, MENU_MAX_ITEMS)
      .map((raw) => {
        const id = isId(raw.id) && !seen.has(raw.id) ? raw.id : newId();
        seen.add(id);
        return {
          id,
          label: str(raw.label, 60).replace(/\s+/g, ' ').trim(),
          target: cleanTarget(raw.target),
          children: depth < MENU_DEPTH ? walk(raw.children, depth + 1) : [],
        };
      });
  return walk(input, 1);
}

/** How many levels a menu item takes with what is under it: 1 alone, 2 with sub-items, 3 with their links. */
const levelsOf = (node: MenuNode): number => 1 + Math.max(0, ...node.children.map(levelsOf));

/** The level an item's children sit at (the top is 1), by the item's id; null at the top; undefined when there is no such item. */
function levelUnder(nodes: MenuNode[], id: string | null, level = 1): number | undefined {
  if (id === null) return 1;
  for (const node of nodes) {
    if (node.id === id) return level + 1;
    const found = levelUnder(node.children, id, level + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * A menu item dragged to another place (ADR 0149 d3): under `parent` (an
 * item's id, or null for the top), at `index` among the items already there
 * with it taken out. Refused (null) when the place is inside the item
 * itself, would be deeper than {@link MENU_DEPTH}, or already holds
 * {@link MENU_MAX_ITEMS}.
 */
export function moveMenuNode(nodes: MenuNode[], id: string, parent: string | null, index: number): MenuNode[] | null {
  let moved: MenuNode | null = null;
  const without = (list: MenuNode[]): MenuNode[] =>
    list.flatMap((node) => {
      if (node.id === id) {
        moved = node;
        return [];
      }
      return [{ ...node, children: without(node.children) }];
    });
  const rest = without(nodes);
  const node = moved as MenuNode | null;
  if (!node) return null;
  if (parent !== null && (parent === id || levelUnder(node.children, parent) !== undefined)) return null;
  const level = levelUnder(rest, parent);
  if (level === undefined || level + levelsOf(node) - 1 > MENU_DEPTH) return null;
  const into = (list: MenuNode[], under: string | null): MenuNode[] | null => {
    if (under === null) {
      if (list.length >= MENU_MAX_ITEMS) return null;
      const at = Math.max(0, Math.min(list.length, Math.round(index)));
      return [...list.slice(0, at), node, ...list.slice(at)];
    }
    let done = false;
    let refused = false;
    const out = list.map((n) => {
      if (done || refused) return n;
      if (n.id === under) {
        const children = into(n.children, null);
        done = true;
        if (!children) refused = true;
        return children ? { ...n, children } : n;
      }
      const children = into(n.children, under);
      if (children && children !== n.children) {
        done = true;
        return { ...n, children };
      }
      if (children === null) refused = true;
      return n;
    });
    return refused ? null : done ? out : list;
  };
  const placed = into(rest, parent);
  return placed && placed !== rest ? placed : parent === null ? placed : null;
}
