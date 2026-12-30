#!/usr/bin/env bun
/**
 * uhlaka: the command line. Installed, it is one executable (tools/build.ts).
 *
 *   uhlaka [--start=sample|empty|<ready-made site>]         the site here (site.db, made if new, asking how it starts) in the editor;
 *                                         with --public=URL or UHLAKA_PUBLIC, served with accounts
 *   uhlaka init <site.db> [--if-new] [--start=sample|empty|<ready-made site>] [--mode=served|files] [--from=<file.uhlaka-backup>]
 *                                         a new site with sample pages as drafts, or --start=empty with an empty
 *                                         home page (ADR 0107); dynamic unless --mode=files (ADR 0087);
 *                                         with --from, the site of an existing installation instead (ADR 0086 d10)
 *   uhlaka edit <site.db> [port]          open the visual editor in a browser
 *   uhlaka desktop <folder>              what the desktop app runs: the site in that folder of sites, made if new (ADR 0087 d2)
 *   uhlaka style <site.db> <style.json>   set and publish the site's style
 *   uhlaka export <site.db> <folder>      write the published site as static files
 *   uhlaka upload <site.db>               send what changed to the static host set in Deploy as static site (ADR 0086)
 *   uhlaka import <site.db> https://old.example --mine  bring in a public site by its address (Wix, Squarespace, Shopify and others)
 *   uhlaka import <site.db> <export.xml>  bring in a WordPress site, and a WooCommerce shop's products (add --no-images to skip copying images)
 *   uhlaka import <site.db> <documents.zip>  bring in a documents plugin's library (WP-Filebase), as a package (ADR 0169 d11)
 *   uhlaka forms <site.db> [port]         receive what visitors send through the site's forms (ADR 0019)
 *   uhlaka run <site.db> [--port=4323] [--host=127.0.0.1]
 *                                         serve the published site, and what cannot be static under /_/ (ADR 0038)
 *   uhlaka serve <site.db> --public=https://cms.example.com [--port=4321] [--host=127.0.0.1]
 *                                         the editor for others to reach, with accounts (ADR 0022)
 *   uhlaka reset-link <site.db> <email> --public=https://cms.example.com
 *                                         a one-time link to choose a new password, for an owner locked out
 *   uhlaka setup-link <site.db> --public=https://cms.example.com
 *                                         a new link for the first owner, while there is none
 *   uhlaka extension <site.db> install <file|name> [--yes]
 *                                         what an extension asks for, and with --yes, installed (ADR 0026);
 *                                         a name is fetched from the list of extensions (ADR 0096)
 *   uhlaka extension <site.db> list | available | on|off|remove <name>
 *   uhlaka backup <site.db> [folder]     the whole site in one file, now (ADR 0051)
 *   uhlaka restore <site.db> <file>      a backup put back, after a backup of what is there
 *   uhlaka mcp <site.db> [--allow=read,write,publish,media]
 *                                         an AI agent's MCP server, on standard input and output, as the owner (ADR 0103 d3)
 *   uhlaka mcp --site=https://cms.example.com
 *                                         the same for a served site's /api/mcp, with the key in UHLAKA_API_KEY (d4)
 *   uhlaka check-database <address>       whether a database answers, for the installer (ADR 0048)
 *   uhlaka update [--check]               the newest release, in place of this program, if its signature holds (ADR 0098)
 *   uhlaka update --admin-button          as root on a server: the admin's update button (ADR 0167); --status and --restart are its own
 *   uhlaka rollback [<site.db>] [--yes]   the program before the last update, and the site as it was then if the update changed it
 *   uhlaka version
 */
import { downloadsFolder } from './language-catalog.ts';
import { useDownloads } from './languages.ts';
import './old-env.ts';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { cloudflare, cloudflareSites } from './cloudflare.ts';
import { backupHeader, backupName, backups, backupsFolder, isBackupName, normalizeBackupSettings, readBackup } from './backup.ts';
import { fileBytes, sealedFile, unseal, writeAll } from './backup-crypt.ts';
import { fill, type Start, startOf } from './start.ts';
import { isZip, packagePreview, readDocumentsPackage, runDocumentsPackage } from '../import/filebase.ts';
import { fetchImage, runImport } from '../import/run.ts';
import { readOldSite, siteImages } from '../import/crawl.ts';
import { planOldSite } from '../import/oldsite.ts';
import { planImport } from '../import/wxr.ts';
import { wooAnswers } from '../import/woo.ts';
import { productsTypeFor } from '../parts/shop/gate.ts';
import { looksLikeCsv, planProducts } from '../import/products-csv.ts';
import { productsPlanner, shopImporter } from '../parts/shop/importer.ts';
import { exportedFiles, exportSite } from './export.ts';
import { isContentFile, readContentFile, runContentImport } from '../import/uhlaka.ts';
import { exportContent } from './transfer.ts';
import { DEFAULT_UPLOAD_SETTINGS, hostName, uploads } from './upload.ts';
import { zipFiles } from './zip.ts';
import { startForms } from './forms.ts';
import { startRuntime } from './runtime.ts';
import { openShared } from './shared.ts';
import { smtpMailer } from './mail.ts';
import { cleanPublicAddress, SETUP_CODE_MIN } from './accounts.ts';
import { startEditor } from './server.ts';
import { hasNothingOwn } from './ready-sites.ts';
import { DEFAULT_STYLE } from './shipped.ts';
import { databaseKind, shownAddress, Store } from './store.ts';
import { type ExtensionOffer, extensionHost } from './extensions.ts';
import type { Signer } from './signature.ts';
import { startConfined } from './extension-runner.ts';
import { installUpdateUnits, type UpdateStatus, writeUpdateStatus } from './self-update.ts';
import { isCompiled, newer, newerRelease, outsideRange, update } from './update.ts';
import { desktop, inputEnded } from './desktop.ts';
import { closeSiteFiles } from './site-files.ts';
import { backUpFirst, rollback } from './rollback.ts';
import { catalog } from './catalog.ts';
import { apiRequest, mcpBridge, mcpServer, serveLines } from './mcp.ts';
import { SCOPES, type Scope } from './api-keys.ts';
import { VERSION } from './version.ts';
import { NAME } from '../core/index.ts';

const USAGE = `A site is a SQLite file (site.db) or a database address (postgres://... or mysql://...).

Usage:
  ${NAME} [--start=sample|empty|<ready-made site>]
                              the site in this folder (site.db, made if new) in the editor
  ${NAME} --public=https://cms.example.com [--port=4321] [--host=127.0.0.1]
                              the same, served for others, with accounts
  ${NAME} init <site.db> [--if-new] [--start=sample|empty|<ready-made site>] [--mode=served|files] [--from=<file.uhlaka-backup>]
  ${NAME} edit <site.db> [port]
  ${NAME} serve <site.db> --public=https://cms.example.com [--port=4321] [--host=127.0.0.1]
  ${NAME} setup-link <site.db> --public=https://cms.example.com
  ${NAME} reset-link <site.db> <email> --public=https://cms.example.com
  ${NAME} style <site.db> <style.json>
  ${NAME} export <site.db> <folder | site.zip>
  ${NAME} export <site.db> <content.uhlaka.json> [--parts=pages,sections,forms,design,type:posts,shop,visitors,orders]
  ${NAME} upload <site.db>
  ${NAME} forms <site.db> [port]
  ${NAME} run <site.db> [--port=4323] [--host=127.0.0.1]
  ${NAME} import <site.db> <export.xml> [--no-images] [--types=portfolio,team] [--categories=projects,work:portfolio]
      [--no-shop] [--currency=EUR] [--prices=without] [--weight=kg|g|lb|oz]   (a WooCommerce shop, ADR 0136)
  ${NAME} import <site.db> https://old.example --mine [--no-images]
  ${NAME} import <site.db> <products.csv> [--update=prices,stock] [--no-images] [--currency=EUR] [--prices=without] [--weight=kg|g|lb|oz]   (ADR 0158)
  ${NAME} import <site.db> <content.uhlaka.json> [--replace=docs,posts]
  ${NAME} import <site.db> <documents.zip>   (a documents plugin's library as a package, ADR 0169 d11)
  ${NAME} extension <site.db> list | available
  ${NAME} extension <site.db> install <file | name> [--yes]
  ${NAME} extension <site.db> on|off|remove <name>
  ${NAME} backup <site.db> [folder]
  ${NAME} restore <site.db> <file.uhlaka-backup>
  ${NAME} mcp <site.db> [--allow=read,write,publish,media]
  ${NAME} mcp --site=https://cms.example.com      (the key in UHLAKA_API_KEY)
  ${NAME} check-database <postgres://... | mysql://...>
  ${NAME} update [--check] [--admin-button]   (--admin-button, as root: the admin's Security screen may update it)
  ${NAME} cloudflare [name] [--account=<id>] [--skip-plan-check]   (the site on Cloudflare: made, or sent this version)
  ${NAME} cloudflare domain <host> [name]
  ${NAME} rollback [<site.db>] [--yes]
  ${NAME} version

UHLAKA_SITE and UHLAKA_PUBLIC stand for the site and the public address when they are not given,
and UHLAKA_START for how a new site starts: sample (its sample pages, as drafts, the default) or empty.
UHLAKA_SETUP_CODE (16 characters or more) opens the first page at the site's own address, while the site has no owner.
Backups are kept in UHLAKA_BACKUPS, or in "backups" beside the site's file.
An encrypted copy is put back with its passphrase in UHLAKA_BACKUP_PASSPHRASE.
The media library's files are kept in UHLAKA_MEDIA, or in "<site>-media" beside the site's file
(for PostgreSQL or MySQL, "media/<kind>-<database>" in the folder the program runs in), unless
the owner moved them to an S3 storage.`;


/** What is said once a new site is made, for each start. */
const madeLine = (shown: string, start: Start, pages: number): string =>
  start === 'empty'
    ? `Created ${shown} with an empty home page; add pages, and ready-made parts, in the editor.`
    : start.startsWith('ready:')
      ? `Created ${shown} from the ready-made site "${start.slice(6)}", with ${pages} pages as drafts; put your own words and pictures in them, then publish, in the editor.`
      : `Created ${shown} with ${pages} sample pages, as drafts; put your own words in them, then publish, or remove them, in the editor.`;

/**
 * The start of a new site, asked in a terminal as SvelteKit's `sv create`
 * asks (the sample pages, the first, by default); given with --start or
 * UHLAKA_START, or the default, when nobody is there to answer.
 */
async function askStart(given: string): Promise<Start> {
  if (given || !process.stdin.isTTY || !process.stdout.isTTY) return startOf(given);
  console.log('How should the new site start?\n  1) With sample pages: a home, about, services and contact page to put your own words in\n  2) Empty: one home page with nothing on it');
  process.stdout.write('Choose 1-2 [1]: ');
  for await (const line of console) return startOf(line.trim() === '2' ? 'empty' : 'sample');
  return 'sample';
}


/**
 * Makes a new site from an existing installation's backup (ADR 0086 d10).
 * The way visitors reach it is this installation's: the kind is set before,
 * and a backup never carries it. False when the site already holds one.
 */
async function bring(store: Store, mode: 'served' | 'files', file: string): Promise<boolean> {
  if (!(await store.isEmpty())) return false;
  await store.setUploadSettings({ ...DEFAULT_UPLOAD_SETTINGS, reach: mode });
  await store.restoreRows(readBackup(file), (await backupHeader(file)).schema);
  return true;
}

/** The address the image is given when nobody says another (docker/Dockerfile). */
const IMAGE_PUBLIC = 'http://localhost:4321';

/**
 * The address people open, from the environment: UHLAKA_PUBLIC, or, while that
 * is not set (or is only the image's own default), the one a ready platform
 * gives the service it runs (ADR 0087 d3): Render's and Railway's.
 */
export function publicFrom(env: Record<string, string | undefined>): string {
  const given = env.UHLAKA_PUBLIC ?? '';
  if (given && given !== IMAGE_PUBLIC) return given;
  return env.RENDER_EXTERNAL_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '') || given;
}

/** What an extension asks for, said before it is installed. */
/** Who signed a package (ADR 0096 d2), in one line. */
export function signedLine(signer: Signer): string {
  switch (signer.by) {
    case 'uhlaka':
      return `Signed by Uhlaka (key ${signer.key}, ${signer.fingerprint}).`;
    case 'trusted':
      return `Signed by ${signer.publisher}, whose key you trusted (${signer.key}, ${signer.fingerprint}).`;
    case 'new':
      return `Signed by a key this site does not know yet: ${signer.key}, ${signer.fingerprint}. Install it only if you got it from its author; installing it trusts this key.`;
    case 'program':
      return 'It comes with this program.';
    default:
      return 'Not signed: accepted only because this program runs from its sources.';
  }
}

export function describeOffer(offer: ExtensionOffer): string {
  const { manifest, asks } = offer;
  const lines = [`${manifest.displayName} ${manifest.version}${manifest.publisher ? ` by ${manifest.publisher}` : ''}${offer.replaces ? ` (replaces ${offer.replaces})` : ''}`];
  if (manifest.description) lines.push(manifest.description);
  lines.push(`SHA-256 ${offer.sha256}`, signedLine(offer.signer), 'It asks to:');
  if (asks.collections.length) lines.push(`  keep its own ${asks.collections.join(', ')}`);
  if (asks.people) lines.push('  take a list of people from another service, and write to each once to ask if they agree');
  if (asks.secrets.length) lines.push(`  hold secrets: ${asks.secrets.join(', ')}`);
  lines.push(asks.egress.length ? `  call ${asks.egress.join(', ')}` : '  call nothing outside this program');
  if (asks.ownerHost) lines.push(`  call an address you choose, typed in "${asks.ownerHost}"`);
  for (const point of asks.points) lines.push(`  offer "${point.action}" on ${point.on === 'page' ? 'a page' : 'a block'} in the editor`);
  if (asks.routes.length) lines.push(`  answer visitors at ${asks.routes.join(', ')}`);
  for (const job of asks.jobs) lines.push(`  do "${job.action}" every ${job.everyMinutes === 1 ? 'minute' : `${job.everyMinutes} minutes`}`);
  if (asks.events.length) lines.push(`  be told when: ${asks.events.join(', ')}`);
  if (asks.pictures.length) lines.push(`  see the site's pictures, for: ${asks.pictures.join(', ')}`);
  if (asks.answers.length) lines.push(`  be asked, and waited for: ${asks.answers.join(', ')}`);
  if (asks.uses.length) lines.push(`  read the site's data: ${asks.uses.join(', ')}`);
  if (asks.mails?.length) lines.push(`  send visitors these messages: ${asks.mails.join(', ')}`);
  if (offer.accountsOff) lines.push('It works with visitor accounts, which are off: it does that part once they are turned on.');
  if (offer.shopOff) lines.push('It works with the shop, which is off: it does that part once the shop is turned on.');
  return lines.join('\n');
}

/** How the owner is told of a message or a comment: a mail server's address, as a database is given. */
const mail = () => ({ mailer: smtpMailer(process.env.UHLAKA_SMTP), to: process.env.UHLAKA_MAIL_TO ?? '', from: process.env.UHLAKA_MAIL_FROM });

/** Where the site's processes share what they keep (ADR 0044 d4): Valkey from UHLAKA_VALKEY_URL, and a folder beside a site that is a file. */
const kept = (dbPath: string) => ({
  valkey: process.env.UHLAKA_VALKEY_URL ?? '',
  cacheDir: databaseKind(dbPath) === 'sqlite' ? join(dirname(dbPath.replace(/^sqlite:\/\//i, '')), '.uhlaka-cache') : undefined,
  backups: backupsFolder(dbPath),
  languageDownloads: downloadsFolder(dbPath),
});

/**
 * Opens a site. One an older program made is backed up into its backups
 * folder before it is brought to this program's shape (ADR 0098 d6).
 */
const openSite = (address: string): Promise<Store> => {
  // Closed to every other user first, where extensions' code runs as users of their own (ADR 0076 d7).
  closeSiteFiles(address);
  return Store.open(address, { beforeMigrating: backUpFirst(backupsFolder(address)), log: (line) => console.log(line) });
};

/** Runs one command. A command that starts a server gives it back, so a test can stop it. */
export async function main(args: string[]): Promise<{ stop: () => void } | undefined> {
  const flags = args.filter((a) => a.startsWith('--'));
  const words = args.filter((a) => !a.startsWith('--'));
  const option = (name: string): string => flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';
  if (flags.includes('--help') || words[0] === 'help') {
    console.log(USAGE);
    return undefined;
  }
  // Without a command: the site here, made if new, edited on this computer or served for others.
  if (!words.length) {
    const site = process.env.UHLAKA_SITE || 'site.db';
    const served = option('public') || publicFrom(process.env);
    const store = await openSite(site);
    // Asked only of a site that is not there yet.
    const start = (await store.isEmpty()) ? await askStart(option('start') || process.env.UHLAKA_START || '') : 'sample';
    // On one's own computer a new site is static; served for others, dynamic (ADR 0087 d5).
    const pages = await fill(store, served ? 'served' : 'files', start);
    if (pages !== null) console.log(madeLine(shownAddress(site), start, pages));
    await store.close();
    return main(served ? ['serve', site, `--public=${served}`, ...flags.filter((f) => !f.startsWith('--public='))] : ['edit', site, ...(option('port') ? [option('port')] : [])]);
  }
  const [command, dbPath, extra] = words;
  // A site is a SQLite file by default, or a database server's address (ADR 0013). Its password is never printed.
  const shown = dbPath ? shownAddress(dbPath) : '';
  const missing = (): boolean => !!dbPath && databaseKind(dbPath) === 'sqlite' && !existsSync(dbPath.replace(/^sqlite:\/\//i, ''));
  if (command === 'check-database' && dbPath) {
    // The installer asks this before it writes anything (ADR 0048 d2): the database answers, and the site's tables can be made in it.
    const store = await openSite(dbPath).catch((error: unknown) => {
      throw new Error(`${shown} does not answer: ${error instanceof Error ? error.message : String(error)}`);
    });
    await store.close();
    console.log(`${shown} answers; the site can live there.`);
    return;
  }
  if (command === 'init' && dbPath) {
    // --if-new: an installer runs it every time, and a site that is there is left as it is.
    const ifNew = flags.includes('--if-new');
    // --mode: the kind of site (ADR 0087 d5); dynamic by default, as the installer's server and Docker make it.
    const mode = option('mode') || 'served';
    if (mode !== 'served' && mode !== 'files') throw new Error('--mode is served or files');
    if (databaseKind(dbPath) === 'sqlite' && !missing() && !ifNew) throw new Error(`${shown} already exists`);
    // --from: the site of an existing installation, from its backup (ADR 0086 d10); the kind is still this one's.
    const from = option('from');
    if (from) await backupHeader(from);
    // --start: the sample pages (the default) or an empty site (ADR 0107, 2026-12-04).
    const start = startOf(option('start') || process.env.UHLAKA_START || '');
    const store = await openSite(dbPath);
    const pages = from ? ((await bring(store, mode, from)) ? 0 : null) : await fill(store, mode, start);
    const made = pages !== null;
    await store.close();
    if (made && from) console.log(`Created ${shown} from ${basename(from)}.`);
    else if (made) console.log(madeLine(shown, start, pages ?? 0));
    else if (ifNew) console.log(`${shown} already holds a site; it was left as it is.`);
    else throw new Error(`${shown} already holds a site`);
    return;
  }
  if (command === 'extension' && dbPath && extra) {
    if (missing()) throw new Error(`${shown} does not exist`);
    const store = await openSite(dbPath);
    const host = extensionHost(store);
    try {
      const what = words[3] ?? '';
      if (extra === 'list') {
        const all = await store.extensions();
        console.log(all.length ? all.map((e) => `${e.manifest.name} ${e.manifest.version}${e.enabled ? '' : ' (off)'}`).join('\n') : 'No extensions are installed.');
      } else if (extra === 'available') {
        // The list of extensions (ADR 0096 d3), with what is installed here.
        const entries = await catalog().entries();
        if (!entries) throw new Error('the list of extensions cannot be reached now');
        const installed = new Map((await store.extensions()).map((e) => [e.manifest.name, e.manifest.version]));
        for (const e of entries) {
          const here = installed.get(e.name);
          console.log(`${e.name} ${e.version}${here ? (newer(e.version, here) ? ` (installed ${here}: update with "install ${e.name}")` : ' (installed)') : ''}${outsideRange(e) ? ' (not for this version of the program)' : ''}`);
        }
      } else if (extra === 'install' && what) {
        // A file, or the name of an extension on the list (ADR 0096 d3).
        const text = (await Bun.file(what).exists()) || /[\/\\.]/.test(what) ? await Bun.file(what).text() : (await catalog().file(what)).text;
        const offer = await host.offer(text);
        console.log(describeOffer(offer));
        if (!flags.includes('--yes')) {
          console.log('Nothing was installed. Run this again with --yes to accept what it asks for.');
          return;
        }
        await host.install(text, offer.sha256);
        console.log(`Installed ${offer.manifest.displayName} ${offer.manifest.version}.`);
      } else if ((extra === 'remove' || extra === 'on' || extra === 'off') && what) {
        if (!(await store.extension(what))) throw new Error(`no extension "${what}" is installed`);
        if (extra === 'remove') await host.uninstall(what);
        else await host.enable(what, extra === 'on');
        console.log(extra === 'remove' ? `Removed ${what} and what it kept.` : `${what} is ${extra}.`);
      } else throw new Error(`unknown: extension ${extra}; see ${NAME} help`);
    } finally {
      host.close();
      await store.close();
    }
    return;
  }
  if ((command === 'backup' || command === 'restore') && dbPath) {
    if (missing()) throw new Error(`${shown} does not exist`);
    if (command === 'restore' && !extra) throw new Error(`give the backup file: ${NAME} restore <site.db> <file.uhlaka-backup>`);
    const store = await openSite(dbPath);
    try {
      if (command === 'backup') {
        const dir = extra ? resolve(extra) : backupsFolder(dbPath);
        // Made by hand: kept until someone deletes it, whatever the number kept (ADR 0051).
        const done = await backups(store, { dir, log: () => {} }).make('manual');
        if (!done.ok) throw new Error(`the backup could not be made: ${done.error}`);
        console.log(`Backed up ${shown} to ${join(dir, done.name)} (${Math.ceil(done.size / 1024)} KB).${done.sent === 'yes' ? ' A copy was sent to S3.' : done.sent === 'failed' ? ` It was not sent to S3: ${done.sendError}` : ''}`);
      } else {
        const file = resolve(extra as string);
        if (!existsSync(file)) throw new Error(`${extra} does not exist`);
        // A file from elsewhere is put back from the site's own folder, as the admin does, after a backup of what is there.
        const dir = backupsFolder(dbPath);
        let name = basename(file);
        if (await sealedFile(file)) {
          // An encrypted copy (ADR 0117 d2): opened with UHLAKA_BACKUP_PASSPHRASE, or the passphrase this site has saved.
          const passphrase = process.env.UHLAKA_BACKUP_PASSPHRASE || normalizeBackupSettings(await store.backupSettings()).passphrase;
          mkdirSync(dir, { recursive: true });
          name = backupName('uploaded', new Date());
          await writeAll(join(dir, name), unseal(fileBytes(file), passphrase));
          try {
            await backupHeader(join(dir, name));
          } catch (error) {
            rmSync(join(dir, name), { force: true });
            throw error;
          }
        } else await backupHeader(file);
        if (name === basename(file) && (dirname(file) !== dir || !isBackupName(name))) {
          mkdirSync(dir, { recursive: true });
          name = backupName('uploaded', new Date());
          copyFileSync(file, join(dir, name));
        }
        const count = await backups(store, { dir, log: (line) => console.log(line) }).restore(name);
        console.log(`Put back ${count} rows into ${shown}.`);
      }
    } finally {
      await store.close();
    }
    return;
  }
  if (command === 'upload' && dbPath) {
    // Deploy as static site (ADR 0086 d1): what changed since the last upload, sent to the host set in Deploy as static site.
    if (missing()) throw new Error(`${shown} does not exist`);
    const store = await openSite(dbPath);
    try {
      const sender = uploads(store, { log: () => {} });
      const set = await sender.settings();
      if (!set.host) throw new Error('no static host is set: choose one in the editor, under Deploy as static site');
      console.log(`Uploading ${shown} to ${hostName(set.host)}…`);
      const done = await sender.upload('');
      if (!done.ok) throw new Error(`the site was not uploaded: ${done.error}`);
      console.log(`Uploaded: ${done.files} files, ${done.changed} changed, ${done.removed} removed. The site is at ${done.address}.`);
    } finally {
      await store.close();
    }
    return;
  }
  if (command === 'mcp') {
    // An AI agent's server (ADR 0103): what it reads and writes are lines of standard input and output, so nothing else is printed there.
    const write = (line: string): void => void process.stdout.write(`${line}\n`);
    const site = option('site');
    if (site) {
      const key = process.env.UHLAKA_API_KEY ?? '';
      if (!/^https?:\/\//.test(site)) throw new Error('give the served site\'s address, like --site=https://cms.example.com');
      if (!key) throw new Error('give a key made under Me → API keys in UHLAKA_API_KEY');
      await serveLines(mcpBridge(site, key).answer, Bun.stdin.stream(), write);
      return undefined;
    }
    const address = dbPath || process.env.UHLAKA_SITE || '';
    if (!address) throw new Error(`give the site: ${NAME} mcp <site.db>, or ${NAME} mcp --site=https://cms.example.com`);
    if (missing() || (!dbPath && databaseKind(address) === 'sqlite' && !existsSync(address.replace(/^sqlite:\/\//i, '')))) throw new Error(`${shownAddress(address)} does not exist`);
    const asked = option('allow') ? option('allow').split(',').map((s) => s.trim()) : [...SCOPES];
    const unknown = asked.filter((s) => !(SCOPES as readonly string[]).includes(s));
    if (unknown.length) throw new Error(`--allow takes ${SCOPES.join(', ')}; not ${unknown.join(', ')}`);
    const scopes = asked as Scope[];
    closeSiteFiles(address);
    const store = await Store.open(address, { beforeMigrating: backUpFirst(backupsFolder(address)), log: (line) => console.error(line) });
    const editor = await startEditor(store, { ...kept(address), listen: false, log: (line) => console.error(line) });
    console.error(`MCP for ${shownAddress(address)}, as its owner${scopes.length < SCOPES.length ? `, allowed: ${scopes.join(', ') || 'reading what is published'}` : ''}. It stops when the agent closes it.`);
    try {
      const server = mcpServer({ version: VERSION, caller: { scopes, review: false }, call: (call) => editor.asOwner(apiRequest('http://127.0.0.1', call), scopes) });
      await serveLines(server.answer, Bun.stdin.stream(), write);
    } finally {
      editor.stop();
      await store.close().catch(() => {});
    }
    return undefined;
  }
  if (command === 'version') {
    console.log(`${NAME} ${VERSION}`);
    return;
  }
  if (command === 'update') {
    // A server installed by install.sh gets the admin's update button (ADR 0167 d2) from the first update made as root.
    const root = process.getuid?.() === 0;
    if (flags.includes('--admin-button') || (root && !flags.includes('--check') && !option('status') && isCompiled())) {
      if (!root) throw new Error(`run it as root: sudo ${NAME} update --admin-button`);
      const done = await installUpdateUnits({ bin: process.execPath });
      if (done === 'installed') console.log(`The admin's Security screen can now update ${NAME}: it asks ${NAME}-update.path, which runs "${NAME} update" as root and restarts the site.`);
      else if (done === 'none' && flags.includes('--admin-button')) throw new Error(`there is no ${NAME}.service here: the button is for a server installed by install.sh`);
      if (flags.includes('--admin-button')) return;
    }
    // Asked for in the admin (ADR 0167): how it goes is written for the admin, and the site restarted once updated.
    const status = option('status');
    const restart = option('restart');
    const said = (state: UpdateStatus['state'], more: Partial<UpdateStatus> = {}) => (status ? writeUpdateStatus(status, { state, at: new Date().toISOString(), from: VERSION, ...more }) : Promise.resolve());
    await said('running');
    let to = '';
    let done: Awaited<ReturnType<typeof update>>;
    try {
      done = await update({ check: flags.includes('--check'), updated: (version) => (to = version) });
    } catch (error) {
      await said('failed', { message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    await said(done === 'updated' ? 'updated' : 'newest', to ? { to } : {});
    if (done === 'updated' && restart) {
      const restarted = Bun.spawnSync(['systemctl', 'restart', restart], { stdio: ['ignore', 'inherit', 'inherit'] });
      if (restarted.exitCode !== 0) {
        await said('failed', { to, message: `${to} is installed, but systemctl restart ${restart} failed: run it on the server` });
        throw new Error(`systemctl restart ${restart} failed`);
      }
      return;
    }
    // The sites this computer made on Cloudflare get the new version too (ADR 0116 d9), sent by the program just installed.
    if (done === 'updated') {
      for (const name of await cloudflareSites()) Bun.spawnSync([process.execPath, 'cloudflare', name], { stdio: ['inherit', 'inherit', 'inherit'] });
    }
    return;
  }
  if (command === 'cloudflare') {
    // The installer's Cloudflare step (ADR 0116 d9): signed in in the browser, then everything made on the owner's account.
    if (dbPath === 'domain') {
      if (!extra) throw new Error(`give the domain: ${NAME} cloudflare domain www.example.com [name]`);
      await cloudflare(words[3] || 'uhlaka', { domain: extra.replace(/^https?:\/\//, '').replace(/\/.*$/, ''), account: option('account'), skipPlanCheck: flags.includes('--skip-plan-check') });
      return;
    }
    await cloudflare(dbPath || 'uhlaka', { account: option('account'), skipPlanCheck: flags.includes('--skip-plan-check') });
    return;
  }
  if (command === 'rollback') {
    // The program kept by the last update, and the site as it was before it, when the update changed it (ADR 0098 d7).
    const site = dbPath || process.env.UHLAKA_SITE || '';
    const there = !!site && !(databaseKind(site) === 'sqlite' && !existsSync(site.replace(/^sqlite:\/\//i, '')));
    const store = there ? await openSite(site) : null;
    try {
      await rollback({ store, site, dir: backupsFolder(site || 'site.db'), yes: flags.includes('--yes') });
    } finally {
      await store?.close().catch(() => {});
    }
    return;
  }
  if (command === 'edit' && dbPath) {
    if (missing()) throw new Error(`${shown} does not exist`);
    const editor = await startEditor(await openSite(dbPath), { ...mail(), ...kept(dbPath), siteFile: databaseKind(dbPath) === 'sqlite' ? resolve(dbPath.replace(/^sqlite:\/\//i, '')) : dbPath, ...(extra ? { port: Number(extra) } : {}) });
    console.log(
      `Editing ${shown}. Open this address (it carries the key to the editor):\n\n  ${editor.url}\n\n` +
        `The site, as visitors see it, is at http://127.0.0.1:${editor.port}/, with its forms, comments and search.\nPress Ctrl+C to stop.`,
    );
    return editor;
  }
  if (command === 'desktop' && dbPath) {
    return desktop({
      sites: dbPath,
      open: async (file) => {
        const store = await openSite(file);
        // On one's own computer, a new site is static (ADR 0087 d5).
        await fill(store, 'files', startOf(process.env.UHLAKA_START || ''));
        return store;
      },
      start: (store, file, port) => startEditor(store, { ...mail(), ...kept(file), siteFile: resolve(file), port }),
      // From the sources there is nothing to replace, and nothing to offer.
      newerRelease: async () => (isCompiled() ? newerRelease() : ''),
      gone: inputEnded(0),
    });
  }
  if (command === 'import' && dbPath && extra) {
    // A site read by its address (ADR 0161), read whole before the database is opened.
    const moved = /^https?:\/\//i.test(extra);
    if (moved && !flags.includes('--mine')) throw new Error('add --mine to say that the site is yours, or that its owner asked you to move it');
    if (!moved && !existsSync(extra)) throw new Error(`${extra} does not exist`);
    if (moved) console.log(`Reading ${extra}...`);
    const old = moved
      ? planOldSite(
          await readOldSite(extra, {
            onPage: (done, total) => {
              if (done % 25 === 0) console.log(`  ${done} of ${total} pages found so far`);
            },
          }),
          new Date().toISOString().slice(0, 10),
        )
      : null;
    // A package of a documents plugin (ADR 0169 d11), of any size: read whole before the site is opened.
    const raw = old ? null : new Uint8Array(await Bun.file(extra).arrayBuffer());
    if (raw && isZip(raw)) {
      const pkg = readDocumentsPackage(raw);
      const store = await openSite(dbPath);
      try {
        console.log(`Storing ${pkg.files.length} documents in ${pkg.categories.length} categories...`);
        const report = await runDocumentsPackage(store, pkg, {
          onFile: (done, total) => {
            if (done % 100 === 0) console.log(`  ${done} of ${total}`);
          },
        });
        console.log(`Imported ${report.documents} documents and ${report.categories} categories into ${shown}.${report.versions ? ` ${report.versions} documents took a new version.` : ''}${report.filled ? ` ${report.filled} lists of documents were filled in the pages.` : ''} ${report.redirects} old download addresses lead to them.`);
        const notes = [...packagePreview(pkg).notes.filter((n) => !n.startsWith('The list names')), ...report.notes];
        if (notes.length) console.log(`\nWhat to know:\n${notes.map((n) => `  - ${n}`).join('\n')}`);
        console.log(`\nNext: ${NAME} edit ${shown}`);
      } finally {
        await store.close();
      }
      return;
    }
    // Read and understood before anything is written: a file that is not an export creates nothing.
    const listed = (flag: string): string[] => flags.find((f) => f.startsWith(`${flag}=`))?.slice(flag.length + 1).split(',').map((name) => name.trim()).filter(Boolean) ?? [];
    const text = raw ? new TextDecoder().decode(raw) : '';
    // A Uhlaka content export goes into a new site or one that has content (ADR 0057 d2).
    const content = isContentFile(text) ? readContentFile(text) : null;
    const store = await openSite(dbPath);
    try {
      // A WooCommerce shop's products come too, unless --no-shop (ADR 0136), with what the owner said of the old shop.
      const given = (flag: string): string | null => flags.find((f) => f.startsWith(`${flag}=`))?.slice(flag.length + 1) ?? null;
      const shop = content || flags.includes('--no-shop')
        ? null
        : { type: await productsTypeFor(store), answers: wooAnswers({ currency: given('--currency'), prices: given('--prices'), weight: given('--weight') }, (await store.site()).business?.currency || 'RON') };
      const csv = !content && !old && looksLikeCsv(text);
      const plan = content
        ? null
        : old ?? (csv
          ? planProducts(text, await productsPlanner(store, { currency: given('--currency'), prices: given('--prices'), weight: given('--weight') }))
          : planImport(text, new Date().toISOString().slice(0, 10), { types: listed('--types'), categories: listed('--categories'), shop, siteTypes: (await store.site()).types }));
      const fresh = await store.isEmpty();
      if (content) {
        if (fresh) {
          await store.setSiteStyle(DEFAULT_STYLE);
          await store.publishSiteStyle();
        }
        if (content.media.length) console.log(`Storing ${content.media.length} files...`);
        const report = await runContentImport(store, content, { fresh, replace: listed('--replace') });
        console.log(`Imported ${report.pages} pages, ${report.posts} posts${report.entries ? ` and ${report.entries} entries of other types` : ''} into ${shown} (${report.drafts} of them as drafts), with ${report.images} files.${report.updated ? ` ${report.updated === 1 ? 'One entry already there' : `${report.updated} entries already there`} took the file's version.` : ''}${report.menu ? ' The menu came over too.' : ''}`);
        if (report.notes.length) console.log(`\nWhat to know:\n${report.notes.map((n) => `  - ${n}`).join('\n')}`);
        console.log(`\nNext: ${NAME} edit ${shown}`);
        return;
      }
      if (!plan) return;
      if (fresh) {
        await store.setSiteStyle(DEFAULT_STYLE);
        await store.publishSiteStyle();
      }
      const copy = !flags.includes('--no-images');
      if (copy && plan.images.length + (plan.documents?.length ?? 0)) console.log(`Copying ${plan.images.length} images${plan.documents?.length ? ` and ${plan.documents.length} documents` : ''} from the old site...`);
      const report = await runImport(store, plan, {
        ...(old ? { starter: await hasNothingOwn(store) } : {}),
        fetchImage: copy ? (old ? siteImages() : fetchImage) : null,
        fresh,
        shop: shopImporter(store),
        ...(csv ? { change: { prices: listed('--update').includes('prices'), stock: listed('--update').includes('stock') } } : {}),
        onImage: (done, total) => {
          if (done % 25 === 0 && done < total) console.log(`  ${done} of ${total}`);
        },
      });
      if (csv) {
        console.log(`Imported ${report.products ?? 0} products into ${shown}, with ${report.images} images. ${report.changed ?? 0} already there were changed.`);
        if (report.notes.length) console.log(`\nWhat to know:\n${report.notes.map((n) => `  - ${n}`).join('\n')}`);
        return;
      }
      console.log(
        `Imported ${report.pages} pages, ${report.posts} posts${report.entries ? ` and ${report.entries} entries of other types` : ''} into ${shown} (${report.drafts} of them as drafts), with ${report.images} images${report.documents ? ` and ${report.documents} documents` : ''}.` +
          `${report.menu ? ' The menu came over too.' : ''}${report.redirects ? ` ${report.redirects} old addresses now lead to their new ones.` : ''}` +
          `${report.products || report.coupons || report.reviews ? ` From the shop: ${report.products ?? 0} products, ${report.coupons ?? 0} coupons and ${report.reviews ?? 0} reviews.` : ''}`,
      );
      if (report.notes.length) console.log(`\nWhat to know:\n${report.notes.map((n) => `  - ${n}`).join('\n')}`);
      console.log(`\nNext: ${NAME} edit ${shown}`);
    } finally {
      await store.close();
    }
    return;
  }
  if (command === 'forms' && dbPath) {
    if (missing()) throw new Error(`${shown} does not exist`);
    // Where the owner is told of a message, and through which mail server: the same way a database is given, as an address.
    const mailer = smtpMailer(process.env.UHLAKA_SMTP);
    const to = process.env.UHLAKA_MAIL_TO ?? '';
    const store = await openSite(dbPath);
    const checks = extensionHost(store);
    const forms = startForms(store, { port: extra ? Number(extra) : 4322, hostname: process.env.UHLAKA_FORMS_HOST ?? '127.0.0.1', mailer, to, from: process.env.UHLAKA_MAIL_FROM, ask: checks.ask });
    console.log(
      `Receiving forms for ${shown} at ${forms.url}/send.
` +
        `${mailer && to ? `Each message is also sent to ${to}.` : 'Messages are kept and shown in the admin. Set UHLAKA_SMTP and UHLAKA_MAIL_TO to be told by email.'}
` +
        'Put the public address of this service in Settings, then export the site again.',
    );
    return forms;
  }
  if (command === 'run' && dbPath) {
    if (missing()) throw new Error(`${shown} does not exist`);
    const mailer = smtpMailer(process.env.UHLAKA_SMTP);
    const to = process.env.UHLAKA_MAIL_TO ?? '';
    const store = await openSite(dbPath);
    const { valkey, cacheDir, languageDownloads } = kept(dbPath);
    // The languages the editor downloaded (ADR 0137 d4), read again each hour: that process downloads them, this one serves them.
    useDownloads(languageDownloads);
    setInterval(() => useDownloads(languageDownloads), 60 * 60_000).unref?.();
    const shared = openShared(valkey || (await store.valkeyAddress()), { dir: cacheDir });
    const runtime = startRuntime(store, { port: option('port') ? Number(option('port')) : 4323, hostname: option('host') || '127.0.0.1', mailer, to, from: process.env.UHLAKA_MAIL_FROM, shared });
    const stop = runtime.stop;
    runtime.stop = () => {
      stop();
      shared.close();
    };
    console.log(
      `Serving the published site of ${shown} at ${runtime.url}, and its forms at ${runtime.url}/_/send.\n` +
        `${mailer && to ? `Each message is also sent to ${to}.` : 'Messages are kept and shown in the admin. Set UHLAKA_SMTP and UHLAKA_MAIL_TO to be told by email.'}\n` +
        'A publication shows within a second. The editor serves the site this way too; this command serves it without the editor.',
    );
    return runtime;
  }
  if (command === 'serve' && dbPath) {
    if (missing()) throw new Error(`${shown} does not exist`);
    if (!option('public')) throw new Error('give the address people will open, like --public=https://cms.example.com');
    const store = await openSite(dbPath);
    // The code a one-click platform made (ADR 0087 d3): the site's address asks for it while nobody owns the site.
    const setupCode = (process.env.UHLAKA_SETUP_CODE ?? '').trim();
    if (setupCode && setupCode.length < SETUP_CODE_MIN) console.log(`UHLAKA_SETUP_CODE is not used: it must be at least ${SETUP_CODE_MIN} characters, so that nobody guesses it.`);
    const editor = await startEditor(store, { ...mail(), ...kept(dbPath), setupCode, public: option('public'), port: option('port') ? Number(option('port')) : 4321, hostname: option('host') || '127.0.0.1' });
    console.log(
      `Serving ${shown} on port ${editor.port}: the site at ${option('public').replace(/\/+$/, '')}/, its editor at ${editor.url}\n\n` +
        (editor.setupUrl
          ? `Nobody has an account yet. Open this link within the hour to make the owner's account; it works once. Started again, the editor prints a new one.\n\n  ${editor.setupUrl}\n${setupCode.length >= SETUP_CODE_MIN ? `\nOr open the site's address and type the setup code (UHLAKA_SETUP_CODE, in the platform's settings of this service).\n` : ''}`
          : 'Sign in there with your account.\n'),
    );
    return editor;
  }
  if (command === 'setup-link' && dbPath) {
    if (missing()) throw new Error(`${shown} does not exist`);
    const address = cleanPublicAddress(option('public'));
    if (!address) throw new Error('give the address of the admin, like --public=https://cms.example.com');
    const store = await openSite(dbPath);
    try {
      if ((await store.users()).some((u) => u.role === 'owner' && u.active)) throw new Error(`${shown} has an owner; they invite others from People`);
      // A new link replaces the one the server printed when it started.
      console.log(`Open this link within the hour to make the owner's account; it works once:\n\n  ${address}/admin/#link=${await store.makeLink('setup', '', 1)}`);
    } finally {
      await store.close();
    }
    return undefined;
  }
  if (command === 'reset-link' && dbPath && extra) {
    if (missing()) throw new Error(`${shown} does not exist`);
    const address = cleanPublicAddress(option('public'));
    if (!address) throw new Error('give the address of the admin, like --public=https://cms.example.com');
    const store = await openSite(dbPath);
    try {
      const user = (await store.users()).find((u) => u.email === extra.trim().toLowerCase());
      if (!user) throw new Error(`nobody has an account with ${extra}`);
      // Whoever runs the server is the way back for someone who lost their phone and their codes (ADR 0105 d4).
      if (user.twoFactor) {
        await store.deleteTwoFactor(user.id);
        console.log(`Two-factor sign-in is now off for ${user.email}; they can turn it on again in Me.`);
      }
      if (user.passkeys) {
        // A lost phone may hold their passkeys too (ADR 0106 d1).
        for (const key of await store.passkeys(user.id)) await store.removePasskey(user.id, key.id);
        console.log(`Their passkeys (${user.passkeys}) are removed; they can add new ones in Me.`);
      }
      console.log(`Open this link within 3 days to choose a new password for ${user.email}; it works once:\n\n  ${address}/admin/#link=${await store.makeLink(user.active ? 'reset' : 'invite', user.id, 72)}`);
    } finally {
      await store.close();
    }
    return undefined;
  }
  if ((command === 'style' || command === 'theme' || command === 'export') && dbPath && extra) {
    if (missing()) throw new Error(`${shown} does not exist`);
    const store = await openSite(dbPath);
    try {
      if (command === 'style' || command === 'theme') {
        // `theme` is the command's name before ADR 0121, still taken.
        await store.setSiteStyle(await Bun.file(extra).json());
        console.log(`Style is now "${(await store.publishSiteStyle()).name}".`);
      } else if (extra.endsWith('.json')) {
        // The content in one open file, to bring into another site (ADR 0057 d1).
        const parts = option('parts').split(',').map((p) => p.trim()).filter(Boolean);
        const file = await exportContent(store, parts);
        await Bun.write(extra, JSON.stringify(file));
        console.log(`Wrote the content of ${shown} to ${extra}: ${file.pages?.length ?? 0} pages, ${file.types.reduce((n, t) => n + t.entries.length, 0)} entries, ${file.media.length} files.`);
      } else if (extra.endsWith('.zip')) {
        const files = await exportedFiles(store, (line) => console.log(`Note: ${line}`));
        await Bun.write(extra, zipFiles(files));
        console.log(`Wrote ${files.size} files into ${extra}.`);
      } else {
        const files = await exportSite(store, extra, (line) => console.log(`Note: ${line}`));
        console.log(`Wrote ${files.length} files to ${extra}.`);
      }
    } finally {
      await store.close();
    }
    return;
  }
  console.log(USAGE);
  process.exitCode = 1;
  return undefined;
}

// In the single executable this file is always the one that runs. Asked too, because on Windows Bun 1.4 says
// `import.meta.main` is false there, and the program ended without a word (every release up to 0.1.0-alpha.17).
const isMain = import.meta.main || isCompiled();
if (isMain && Bun.argv[2] === '__extension-runner') startConfined();
else if (isMain) {
  const ran = main(Bun.argv.slice(2));
  // The desktop app's site ends with the app (ADR 0087 d2), whatever else still waits.
  void ran.then((server) => server && 'ended' in server && (server.ended as Promise<void>).then(() => process.exit(0))).catch(() => {});
  ran.catch((error: unknown) => {
    console.error(`${NAME}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
