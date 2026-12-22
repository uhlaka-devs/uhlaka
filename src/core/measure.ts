/**
 * The outside services a site may turn on (ADR 0156): statistics, adverts and
 * a chat, from this list only. The owner gives an id, never code; the site
 * writes the rest itself, asks the visitor first, and says to the browser
 * which addresses each of them may be reached at.
 */

export interface SiteServices {
  /** Google Analytics: `G-…`. */
  analytics?: string;
  /** Google Ads: `AW-…`, and the label of the conversion an order counts as. */
  ads?: string;
  adsLabel?: string;
  /** Meta's pixel: its number. */
  meta?: string;
  /** Crisp's chat: the website id. */
  crisp?: string;
  /** tawk.to's chat: `<property>/<widget>`, as in its direct chat link. */
  tawk?: string;
}

const SHAPES: Record<keyof SiteServices, RegExp> = {
  analytics: /^G-[A-Z0-9]{4,20}$/,
  ads: /^AW-\d{6,15}$/,
  adsLabel: /^[A-Za-z0-9_-]{6,50}$/,
  meta: /^\d{8,20}$/,
  crisp: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  tawk: /^[0-9a-f]{24}\/[A-Za-z0-9]{1,40}$/,
};

/** An id as its service writes it, or '' when it is not one. A tawk.to link is taken whole; so is `AW-…/label`, for either of its parts. */
export function serviceId(kind: keyof SiteServices, value: unknown): string {
  if (typeof value !== 'string') return '';
  let id = value.trim();
  if (kind === 'tawk') id = id.replace(/^https:\/\/tawk\.to\/chat\//, '').replace(/\/$/, '');
  else if (kind === 'ads') id = (id.split('/')[0] ?? '').toUpperCase();
  else if (kind === 'adsLabel') id = id.split('/').pop() ?? '';
  else if (kind === 'analytics') id = id.toUpperCase();
  else if (kind === 'crisp') id = id.toLowerCase();
  return SHAPES[kind].test(id) ? id : '';
}

/** The services as they are kept; undefined when none is on. One chat at most; a label only with its Google Ads id. */
export function cleanServices(raw: unknown): SiteServices | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const given = raw as Record<string, unknown>;
  const kept: SiteServices = {};
  for (const kind of Object.keys(SHAPES) as (keyof SiteServices)[]) {
    const id = serviceId(kind, given[kind]);
    if (id) kept[kind] = id;
  }
  if (!kept.ads) delete kept.adsLabel;
  if (kept.crisp) delete kept.tawk;
  return Object.keys(kept).length ? kept : undefined;
}

/** Whether the visitor has to be asked: a chat alone is asked for by whoever opens it. */
export const measures = (services: SiteServices | undefined): boolean => !!(services?.analytics || services?.ads || services?.meta);

/** Google answers advert requests from its address in the visitor's country, and a policy cannot say "any ending": the ones of Europe. */
const GOOGLE_ENDINGS = 'at be bg ch com.cy cz de dk ee es fi fr gr hr hu ie is it li lt lu lv com.mt nl no pl pt ro se si sk co.uk'.split(' ');

export interface ServiceOrigins {
  script: string[];
  connect: string[];
  frame: string[];
}

/** Where the services that are on may be reached, as each documents it (Google's and Meta's content policy guides, read 2026-12-22). */
export function serviceOrigins(services: SiteServices): ServiceOrigins {
  const script = new Set<string>();
  const connect = new Set<string>();
  const frame = new Set<string>();
  const all = (set: Set<string>, ...list: string[]): void => list.forEach((one) => set.add(one));
  const tag = 'https://www.googletagmanager.com';
  if (services.analytics) {
    all(script, tag);
    all(connect, tag, 'https://*.google-analytics.com', 'https://*.google.com');
  }
  if (services.ads) {
    all(script, tag, 'https://www.googleadservices.com', 'https://www.google.com');
    all(connect, tag, 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net', 'https://ad.doubleclick.net', 'https://pagead2.googlesyndication.com', 'https://www.google.com', ...GOOGLE_ENDINGS.map((end) => `https://www.google.${end}`));
    all(frame, tag);
  }
  if (services.meta) {
    all(script, 'https://connect.facebook.net');
    all(connect, 'https://connect.facebook.net', 'https://www.facebook.com');
  }
  if (services.crisp) all(frame, 'https://go.crisp.chat');
  return { script: [...script], connect: [...connect], frame: [...frame] };
}
