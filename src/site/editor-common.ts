/**
 * What the editor's parts share at the top level (`server.ts`): the admin's
 * addresses, the security headers and the answers built with them, the
 * admin's and the preview's pages, the token compared in constant time, the
 * shape of a builder's call, what an import would bring, and the clock's
 * timing on Cloudflare, moved out of `server.ts` as they were; and what the
 * parts of `startEditor` share (`EditorCore`).
 */
import { counted } from './metrics.ts';
import { DISPLAY_NAME, type LanguagePack, EMBED_ORIGINS } from '../core/index.ts';
import { type ImportReport } from '../import/run.ts';
import { type ImportPlan } from '../import/wxr.ts';
import { type User } from './store.ts';
import type { SiteStyle } from '../core/index.ts';
import type { ShopGate } from '../parts/shop/gate.ts';
import type { accounts } from './accounts.ts';
import type { backups } from './backup.ts';
import type { catalog } from './catalog.ts';
import type { extensionHost } from './extensions.ts';
import type { languageCatalog } from './language-catalog.ts';
import type { Mailer } from './mail.ts';
import type { mediaStorage } from './media-storage.ts';
import type { proposals } from './proposals.ts';
import type { Runtime } from './runtime.ts';
import type { SecurityReport } from './security.ts';
import type { UpdateHere } from './self-update.ts';
import type { startEditor } from './server.ts';
import type { switchable } from './shared.ts';
import type { Store } from './store.ts';
import type { Listed as Release } from './update.ts';
import type { uploads } from './upload.ts';

/** The admin's own addresses; every other is the site's (ADR 0044). */
export const ADMIN_PATHS = new Set(['/admin', '/preview']);
export const CSP = `default-src 'self'; img-src 'self' http: https: data:; style-src 'self' 'unsafe-inline'; frame-src 'self' ${EMBED_ORIGINS.join(' ')}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`;
export const SECURITY = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };

export const html = (body: string): Response => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...SECURITY } });
export const text = (body: string, type: string): Response => new Response(body, { headers: { 'content-type': `${type}; charset=utf-8`, ...SECURITY } });
export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY } });

/** The admin's page, with the words of its language in it, read before the admin starts (ADR 0021). */
export const adminPage = (pack: LanguagePack | null): string => `<!doctype html>
<html lang="${(pack?.language ?? 'en').replace(/[^A-Za-z0-9-]/g, '')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${DISPLAY_NAME}</title>
<link rel="icon" href="/admin/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/admin/admin.css">
</head>
<body>
<div id="app"></div>
<script type="application/json" id="cms-language">${JSON.stringify(pack).replace(/</g, '\\u003c')}</script>
<script type="module" src="/admin/app.js"></script>
</body>
</html>
`;

export const previewPage = (language: string): string => `<!doctype html>
<html lang="${language.replace(/[^A-Za-z0-9-]/g, '')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/admin/site.css" id="cms-style">
<style id="cms-own"></style>
</head>
<body>
<div id="cms-root"></div>
<script type="module" src="/admin/frame.js"></script>
</body>
</html>
`;

export function sameToken(given: string | null, token: string): boolean {
  if (!given || given.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= given.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}
/** One of the builder's calls on what it edits, read once: `asked` is the `kind` it names (a page when left out). */
export interface ContentCall {
  request: Request;
  url: URL;
  me: User;
  body: Record<string, unknown>;
  /** `METHOD /path`. */
  route: string;
  slug: string;
  asked: string;
}

/** What an export file would bring, counted, for the owner to look at before anything is written. */
export interface ImportPreview {
  /** Where it came from: a WordPress export when left out, a Uhlaka content export (ADR 0057), a site read by its address (ADR 0161), or a documents plugin's package (ADR 0169 d11). */
  kind?: 'uhlaka' | 'address' | 'documents';
  /** What a documents plugin's package holds (ADR 0169 d11): only with `kind` `documents`. */
  library?: { categories: number; documents: number; limited: number; hidden: number };
  /** This site has nothing of its own yet, so the old one's settings are offered ticked (ADR 0161). */
  blank?: true;
  site: { name: string; url: string };
  pages: number;
  posts: number;
  /** A Uhlaka content export's sections and forms. */
  sections?: number;
  forms?: number;
  /** The kinds of entry asked for, as content types. */
  types: { id: string; name: string; count: number }[];
  /** Kinds a plugin or theme added that could be brought as content types. */
  others: { type: string; count: number }[];
  /** Categories of posts that could each become a content type (ADR 0016). */
  categories: { nicename: string; name: string; count: number }[];
  /** The site's own types a category or a kind may go into instead (ADR 0150). */
  into?: { id: string; name: string }[];
  /** What the file holds of a WooCommerce shop (ADR 0136), and what the shop here is: absent when it holds none. */
  woo?: { products: number; coupons: number; reviews: number; currency: string; type: string; on: boolean };
  /** What a CSV of products holds (ADR 0158): how many are new, how many the shop has, and what it says of those; and what the shop here is. */
  csv?: { products: number; here: number; prices: boolean; stock: boolean; currency: string; type: string; on: boolean };
  images: number;
  /** Documents the WordPress export links to or lists, to be copied into Media (ADR 0169 d10). */
  documents?: number;
  redirects: number;
  menu: boolean;
  notes: string[];
}

/** Where an import started from the admin has got to. */
export type ImportProgress =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number }
  /** A site is being read by its address (ADR 0161): nothing is written. */
  | { status: 'reading'; done: number; total: number }
  /** It was read, and waits for the owner to look at what would come. */
  | { status: 'read'; preview: ImportPreview }
  | { status: 'done'; report: ImportReport }
  | { status: 'failed'; error: string };

export const preview = (plan: ImportPlan, shop?: { currency: string; type: string; on: boolean }, into: { id: string; name: string }[] = []): ImportPreview => ({
  site: { name: plan.site.name, url: plan.site.url },
  ...(plan.woo && shop ? { woo: { ...plan.woo, ...shop } } : {}),
  ...(plan.csv && shop ? { csv: { ...plan.csv, ...shop } } : {}),
  pages: plan.pages.length,
  posts: plan.posts.length,
  types: plan.types.map((type) => ({ id: type.id, name: type.name, count: plan.entries[type.id]?.length ?? 0 })),
  others: plan.others,
  categories: plan.categories,
  ...(into.length ? { into } : {}),
  images: plan.images.length,
  ...(plan.documents?.length ? { documents: plan.documents.length } : {}),
  redirects: plan.redirects.length,
  menu: plan.menu !== null,
  notes: plan.notes,
});

/** How often Cloudflare's cron trigger runs the clock, and where the last look is kept for every isolate (ADR 0116 d5). */
export const CRON_MS = 60_000;
export const CRON_LAST = 'clock:last-cron';

/**
 * What every part of the running editor shares (`startEditor`): the site's
 * store, the runtime, the people who sign in, the extensions, backups and
 * uploads, and the few readers each part of the admin's calls uses. Built
 * once when the editor starts; each part takes it whole and reads what it
 * needs.
 */
export interface EditorCore {
  /** The site's store as `startEditor` was given it, and as the admin's calls use it (a proposal's while one is open, ADR 0166). */
  siteStore: Store;
  store: Store;
  options: NonNullable<Parameters<typeof startEditor>[1]>;
  inBackground: <T>(work: Promise<T>) => Promise<T>;
  baseCss: string;
  token: string;
  publicAddress: string;
  fromEnvironment: string;
  keptAt: { dir: string | undefined; log: ((line: string) => void) | undefined };
  shared: ReturnType<typeof switchable>;
  mailEnvironment: { mailer: Mailer | null; from: string | undefined; platform: Mailer | null };
  spoken: ReturnType<typeof languageCatalog> | null;
  proposed: ReturnType<typeof proposals>;
  offeredLanguages: () => Promise<{ language: string; name: string; translated: number; reviewed: number }[]>;
  downloadLanguage: (language: string) => Promise<void>;
  people: ReturnType<typeof accounts> | null;
  LOCAL_OWNER: User;
  readyStyles: () => Promise<{ siteStyles: SiteStyle[]; siteStylesFrom: Record<string, string> }>;
  siteStyle: (tried?: unknown) => Promise<SiteStyle>;
  extensions: ReturnType<typeof extensionHost>;
  listed: ReturnType<typeof catalog>;
  uploaded: ReturnType<typeof uploads>;
  stored: ReturnType<typeof mediaStorage>;
  latestRelease: (looking?: boolean) => Promise<string | null>;
  releaseNotes: () => Promise<Release | null>;
  updateHere: () => UpdateHere;
  updateStatusFile: string;
  exampleSentences: () => Promise<string[]>;
  security: (me: User, looked?: boolean) => Promise<SecurityReport>;
  backed: ReturnType<typeof backups> | null;
  shop: ShopGate;
  site: Runtime;
  proposalLink: (id: string) => Promise<{ path: string; url: string; until: string }>;
}
