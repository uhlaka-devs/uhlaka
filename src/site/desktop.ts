/**
 * `uhlaka desktop <folder>`: what the desktop app runs (ADR 0087 d2). The app
 * itself (`desktop/`, a small launcher in Go) holds this program, starts it
 * with the folder the sites live in, and draws the icon in the tray; the site
 * is made, opened and served here.
 *
 * The two speak by lines: each one this writes for the launcher starts with
 * `@uhlaka-desktop ` and holds one JSON object; every other line is the
 * program's own log. When the launcher goes away, in whatever way, its end of
 * the standard input closes, and the program stops with it.
 */
import { existsSync, mkdirSync, read, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { en } from '../admin/messages.ts';
import { packFor } from './languages.ts';
import type { Store } from './store.ts';

export const DESKTOP_LINE = '@uhlaka-desktop ';

/** What the launcher is told: the site is open, there is a newer release, or it could not start. */
export type DesktopMessage =
  | { ready: { url: string; folder: string; words: Record<string, string> } }
  | { update: { version: string; label: string } }
  | { failed: string };

export const desktopLine = (message: DesktopMessage): string => `${DESKTOP_LINE}${JSON.stringify(message)}`;

/** The folder of a first site; its owner may rename it. */
const FIRST_SITE = 'my-site';

/**
 * The site the app opens, in the folder of sites (`Documents/Uhlaka`): the
 * first one it made, or, when its owner renamed it, the first by name of
 * those there. A folder is a site when it holds `site.db`.
 */
export function siteFolder(sites: string): string {
  const holds = (name: string): boolean => existsSync(join(sites, name, 'site.db'));
  if (holds(FIRST_SITE)) return join(sites, FIRST_SITE);
  const found = existsSync(sites)
    ? readdirSync(sites, { withFileTypes: true })
        .filter((one) => one.isDirectory() && holds(one.name))
        .map((one) => one.name)
        .sort()[0]
    : undefined;
  return join(sites, found ?? FIRST_SITE);
}

/** The usual port when it is free, so the address stays the same from day to day; else one that is. */
export async function freePort(usual = 4321): Promise<number> {
  const tried = (port: number): Promise<number> =>
    new Promise((resolve) => {
      const server = createServer();
      server.once('error', () => resolve(0));
      server.listen(port, '127.0.0.1', () => {
        const got = (server.address() as { port: number }).port;
        server.close(() => resolve(got));
      });
    });
  return (await tried(usual)) || tried(0);
}

/** The tray's words, in the language of the site's admin. */
export function trayWords(language: string): Record<keyof typeof en.desktop, string> {
  const messages = packFor(language)?.messages ?? {};
  return Object.fromEntries(Object.entries(en.desktop).map(([key, english]) => [key, typeof messages[`admin.desktop.${key}`] === 'string' ? messages[`admin.desktop.${key}`] : english])) as Record<keyof typeof en.desktop, string>;
}

/**
 * Resolves when an input ends. The launcher writes nothing to it: it closes it
 * to stop the site, or by going away. Read as a file, in the background:
 * on Windows, Bun's stream of the standard input ended at once on the pipe the
 * launcher gives, and the site with it.
 */
export function inputEnded(fd: number): Promise<void> {
  const buffer = Buffer.alloc(64);
  return new Promise((resolve) => {
    const next = (): void =>
      read(fd, buffer, 0, buffer.length, null, (error, count) => {
        if (!error && count > 0) return next();
        // A pipe whose other end is closed is an end, said as an error on Windows (EOF, EPIPE).
        console.error(`the app asked the site to stop${error ? ` (${error.message})` : ''}`);
        resolve();
      });
    next();
  });
}

const UPDATE_EVERY_MS = 24 * 60 * 60 * 1000;

export interface DesktopOptions {
  sites: string;
  /** Opens the site's file, made if new, as a static site. */
  open: (file: string) => Promise<Store>;
  /** Starts the editor on it. */
  start: (store: Store, file: string, port: number) => Promise<{ url: string; stop: () => void }>;
  /** The version of a newer release, or ''. */
  newerRelease: () => Promise<string>;
  /** Resolves when the launcher is gone. */
  gone: Promise<void>;
  tell?: (line: string) => void;
}

/** Runs the site for the launcher, until it is stopped or the launcher is gone. */
export async function desktop(options: DesktopOptions): Promise<{ stop: () => Promise<void>; ended: Promise<void> }> {
  const tell = (message: DesktopMessage): void => (options.tell ?? console.log)(desktopLine(message));
  try {
    const folder = siteFolder(options.sites);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'site.db');
    const store = await options.open(file);
    const editor = await options.start(store, file, await freePort());
    const site = await store.site();
    const words = trayWords(site.adminLanguage || site.language);
    tell({ ready: { url: editor.url, folder, words } });
    // Said once for each newer release; what cannot be asked now is asked again tomorrow.
    let said = '';
    const look = async (): Promise<void> => {
      const version = await options.newerRelease().catch(() => '');
      if (version && version !== said) tell({ update: { version, label: words.update.replace('{version}', version) } });
      said = version || said;
    };
    void look();
    const timer = setInterval(() => void look(), UPDATE_EVERY_MS);
    let ending: Promise<void> | null = null;
    const stop = (): Promise<void> =>
      (ending ??= (async () => {
        clearInterval(timer);
        editor.stop();
        await store.close();
      })());
    return { stop, ended: options.gone.then(stop) };
  } catch (error) {
    tell({ failed: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}
