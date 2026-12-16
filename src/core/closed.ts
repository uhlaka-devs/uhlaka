/**
 * A site closed to visitors (ADR 0139): "coming soon" before it is launched,
 * or "under maintenance" for a while after. Visitors get one page, the page
 * of the site `closed` (ADR 0089 d5); people signed in to the admin, and
 * anyone holding the owner's link, see the site as it is.
 */
import { cleanMoment, type MomentValue } from './blocks.ts';
import { type Layout, READY_LAYOUTS } from './layout.ts';
import type { Site } from './page.ts';
import { isObject } from './util.ts';

export const CLOSED_HOWS = ['soon', 'maintenance'] as const;
export type ClosedHow = (typeof CLOSED_HOWS)[number];

export interface Closed {
  how: ClosedHow;
  /** When the site opens (d5): shown on the page, sent as `Retry-After`, and the clock opens the site then. Absent: closed until the owner opens it. */
  until?: MomentValue;
}

/** What the owner set, cleaned; null when the site is open to everyone. */
export function normalizeClosed(raw: unknown): Closed | null {
  if (!isObject(raw)) return null;
  const how = CLOSED_HOWS.find((one) => one === raw.how);
  if (!how) return null;
  const until = cleanMoment(raw.until);
  return { how, ...(until ? { until } : {}) };
}

/** The file the closed page is built as, in a language's folder (`''` for the main language, `ro/` for another). */
export const closedFile = (prefix: string): string => `${prefix}_closed.html`;

/** The mark in the built closed page's head that says how it is closed and until when: the runtime reads it, so an open site asks nothing more. */
export const CLOSED_META = 'uhlaka-closed';

/** The mark's value: `soon` or `maintenance`, then the instant it opens when there is one. */
export const closedMark = (closed: Closed): string => (closed.until ? `${closed.how} ${closed.until.at}` : closed.how);

/** What a built closed page says of itself; null for any other page. */
export function closedOf(html: string): Closed | null {
  const found = new RegExp(`<meta name="${CLOSED_META}" content="([a-z]+)(?: ([^"]+))?">`).exec(html);
  if (!found) return null;
  return normalizeClosed({ how: found[1], ...(found[2] ? { until: { at: found[2], zone: 'UTC' } } : {}) });
}

/** The seconds a 503 asks a robot to wait (d1): until the site opens, at least a minute; null without an end, or once it has passed. */
export function retryAfter(closed: Closed, now: number): number | null {
  if (!closed.until) return null;
  const left = Math.ceil((Date.parse(closed.until.at) - now) / 1000);
  return left > 0 ? Math.max(60, left) : null;
}

/** Whether the moment the site opens has come (d5): the clock then opens it. */
export const closedEnded = (closed: Closed, now: number): boolean => !!closed.until && Date.parse(closed.until.at) <= now;

/** The layout the closed page is drawn in (d2): no header, no footer. */
export const CLOSED_LAYOUT = 'uhlaka-closed';

/** The site as the closed page is drawn in it, for visitors and in the builder: its layout added, and no pop-ups. */
export function closedSite(site: Site): Site {
  const bare: Layout = { id: CLOSED_LAYOUT, name: 'Closed', header: false, footer: false, width: 'normal', sidebar: 'none', side: '', top: '', bottom: '' };
  return { ...site, layouts: [...(site.layouts ?? READY_LAYOUTS), bare], popups: [] };
}
