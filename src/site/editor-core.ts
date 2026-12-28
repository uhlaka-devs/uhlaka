/**
 * What every part of the running editor shares (`startEditor`): the site's
 * store, the runtime, the people who sign in, the extensions, backups and
 * uploads, and the few readers each part of the admin's calls uses. Built
 * once when the editor starts; each part takes it whole and reads what it
 * needs.
 */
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
import type { Store, User } from './store.ts';
import type { Listed as Release } from './update.ts';
import type { uploads } from './upload.ts';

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
  latestRelease: () => Promise<string | null>;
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
