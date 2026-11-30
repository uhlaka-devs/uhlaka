/**
 * Whether the site being edited is a static one (ADR 0086 d7), for the places
 * that say what a static host will not do where it is chosen: a page's
 * password, members only, Statistics, a type's comments, the header's search,
 * the blocks. App keeps it, from the upload status, and gives it to every
 * screen below it as a context; the rest only read it.
 */
import { getContext, setContext } from 'svelte';
import { type ServerOnly, serverBlock } from '../site/check.ts';

export interface StaticSite {
  /** The site is files on a host. */
  on: boolean;
  /** A form service elsewhere is set (a Uhlaka one or an outside one, ADR 0086 d6), so forms still work. */
  formsElsewhere: boolean;
  /** A Uhlaka form service elsewhere is set, so comments still work too; an outside service takes no comments. Absent: as formsElsewhere. */
  commentsElsewhere?: boolean;
}

const KEY = Symbol('static-site');

/** Given by App, while it is set up. */
export const giveStaticSite = (site: StaticSite): StaticSite => setContext(KEY, site);
/** Read by a screen, while it is set up; a screen drawn alone (as in a test) is on a dynamic site. */
export const staticSite = (): StaticSite => getContext<StaticSite | undefined>(KEY) ?? { on: false, formsElsewhere: false };

/** What this needs a server for, on a static site; null on a dynamic one, or when a form service answers it. */
export function needs(site: StaticSite, what: ServerOnly): ServerOnly | null {
  if (!site.on) return null;
  if (what === 'forms' && site.formsElsewhere) return null;
  if (what === 'comments' && (site.commentsElsewhere ?? site.formsElsewhere)) return null;
  return what;
}

/** What a block of this type needs a server for, on a static site (the check's own list). */
export const blockNeeds = (site: StaticSite, type: string): ServerOnly | null => (site.on ? serverBlock(type, { formsElsewhere: site.formsElsewhere }) : null);
