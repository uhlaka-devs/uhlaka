/**
 * The admin's address. Each screen has an address of its own, after the key
 * in the address's end: `#at=media`, `#at=edit/page/about`. Reloading keeps
 * the screen, Back goes to the one before, and a screen opens in a new tab.
 * The key stays where it is. This says which screen `#at=…` names, and the
 * address to write for the one showing. Pure, so every address the admin knows is tested here;
 * `App.svelte` does what the address asks, with the rights of whoever is in.
 */
import { DESIGN_PARTS, type DesignPart } from './siteStyleEdit.ts';
import type { View } from './views.ts';

/** The parameter of the hash that names the screen. */
export const AT = 'at';
/** The screens of the side menu an address may name as they are. */
export const SCREENS = new Set(['pages', 'sections', 'forms', 'layouts', 'media', 'trash', 'proposals', 'messages', 'orders', 'coupons', 'giftcards', 'reviews', 'backups', 'security', 'check', 'stats', 'comments', 'people', 'me', 'review', 'notes', 'types', 'import', 'export', 'deploy', 'extensions', 'ready']);

/** What is showing, as an address names it. */
export function hereOf(view: View, design: '' | DesignPart, page: { slug: string } | null, kind: string): string {
  return view !== 'edit' ? view : design ? `design/${design}` : page ? `edit/${kind}/${page.slug}` : 'pages';
}

/** The screen a hash names, if it names one. */
export function atOf(hash: string): string | null {
  return new URLSearchParams(hash.slice(1)).get(AT);
}

/**
 * The address to write for `at`, keeping the hash's other parameters; null
 * when the address says it already. `replace` when the address it replaces is
 * not one to go back to: the first, or one that only asked for something new
 * (from the bar over the site).
 */
export function addressFor(location: { pathname: string; search: string; hash: string }, at: string): { next: string; replace: boolean } | null {
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.get(AT) === at) return null;
  const replace = !params.has(AT) || (params.get(AT) ?? '').startsWith('new/');
  params.delete(AT);
  // Written by hand so the address reads as it is: `at=edit/page/about`, not `at=edit%2Fpage%2Fabout`.
  const rest = params.toString();
  return { next: `${location.pathname}${location.search}#${rest ? `${rest}&` : ''}${AT}=${encodeURIComponent(at).replaceAll('%2F', '/').replaceAll('%3A', ':')}`, replace };
}

/** What an address asks the admin to open. */
export type Asked =
  | { to: 'settings' }
  | { to: 'design'; part: DesignPart }
  | { to: 'edit'; kind: string; slug: string }
  | { to: 'notes'; kind: string; slug: string }
  | { to: 'new'; wanted: string; view: View }
  | { to: 'screen'; view: View };

/** What the admin knows when it reads an address. */
export interface AddressContext {
  /** The ids of the site's content types. */
  types: string[];
  /** The names of its extensions. */
  extensions: string[];
  /** Working in a proposal (ADR 0166 d3). */
  proposal: boolean;
  /** Whether Design is offered (ADR 0082). */
  designer: boolean;
  /** An owner or an editor. */
  staff: boolean;
}

/** What `at` asks for; null for an address it does not know, or not this person's. */
export function askedBy(at: string, context: AddressContext): Asked | null {
  // Only what a proposal holds has a screen while working in one (ADR 0166 d3).
  if (context.proposal && !/^(pages$|media$|new\/page$|edit\/page\/|design\/|style$|theme$)/.test(at)) return null;
  if (at === 'settings') return { to: 'settings' };
  if (at === 'theme' || at === 'style' || at.startsWith('design/')) {
    // `#at=theme` (before ADR 0082) and `#at=style` still lead to the style.
    const part = at === 'theme' || at === 'style' ? 'style' : at.slice('design/'.length);
    return context.designer && (DESIGN_PARTS as readonly string[]).includes(part) && !(context.proposal && part === 'templates') ? { to: 'design', part: part as DesignPart } : null;
  }
  if (at.startsWith('edit/')) {
    const rest = at.slice('edit/'.length);
    const cut = rest.indexOf('/');
    return { to: 'edit', kind: cut < 0 ? rest : rest.slice(0, cut), slug: cut < 0 ? '' : rest.slice(cut + 1) };
  }
  if (at.startsWith('notes/')) {
    // From the email that told of a note (ADR 0160 d3): its page, with the notes beside it.
    const [kind = '', ...rest] = at.slice('notes/'.length).split('/');
    return { to: 'notes', kind, slug: rest.join('/') };
  }
  if (at.startsWith('new/')) {
    // From the bar over the site (ADR 0075): the list, with the title of a new one asked at once.
    const wanted = at.slice('new/'.length);
    const listed = wanted === 'page' ? (context.staff ? 'pages' : '') : context.types.includes(wanted) ? `list:${wanted}` : '';
    return listed ? { to: 'new', wanted, view: listed as View } : null;
  }
  if (SCREENS.has(at) || (at.startsWith('list:') && context.types.some((id) => `list:${id}` === at)) || (at.startsWith('ext:') && context.extensions.some((name) => at.startsWith(`ext:${name}/`)))) return { to: 'screen', view: at as View };
  return null;
}
