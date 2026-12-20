/**
 * Going back after an update (ADR 0098 d6 and d7).
 *
 * Before an existing site changes shape, the program backs it up as
 * `before-update-…` and notes what it did: the schema version the site was at,
 * the program that last opened it and the backup's name. `uhlaka rollback`
 * puts the program kept beside this one (`<program>.previous`, ADR 0045 d4)
 * back in place, and, when the site was changed by this update, puts that
 * backup back with the program it was made for, after a backup of the site as
 * it is now: what was written since the update is kept there, never thrown
 * away. Run twice, it goes forward again: the two programs swap places.
 */
import { existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { NAME } from '../core/index.ts';
import { backups, backupName } from './backup.ts';
import { KEY_OUTSIDE } from './migrations.ts';
import type { Store } from './store.ts';
import { isCompiled } from './update.ts';
import { VERSION } from './version.ts';

/** What the program noted before it changed the site's shape. */
export interface UpdateNote {
  /** The schema version before, and after. */
  from: number;
  to: number;
  /** The program that opened the site before this one, as it said its version; empty when unknown. */
  program: string;
  /** The program that made the change. */
  by: string;
  /** The backup made first, in the site's backups folder. */
  backup: string;
  at: string;
}

/** The backup made before an update changes the site (ADR 0098 d6): its kind, kept until someone deletes it. */
export const BEFORE_UPDATE = 'before-update';

/**
 * What `Store.open` runs before an existing site changes shape: a backup of
 * all of it, then a note of what is about to change. A backup that fails
 * stops the opening: the site is left as it was, and the program says why.
 */
export function backUpFirst(dir: string, log: (line: string) => void = console.log, now: () => Date = () => new Date()) {
  return async (store: Store, from: number, to: number): Promise<void> => {
    const program = await store.lastProgram();
    const made = await backups(store, { dir, log }).make(BEFORE_UPDATE, now());
    if (!made.ok) throw new Error(`the site was not changed: the backup before the update failed (${made.error}). Free some space, or fix the folder ${dir}, and start it again`);
    await store.setUpdateNote({ from, to, program, by: VERSION, backup: made.name, at: made.at });
    log(`Backed up the site to ${join(dir, made.name)} before bringing it from schema version ${from} to ${to}.`);
  };
}

export interface RollbackOptions {
  /** The site, opened, and its address as the previous program is given it; null when the program alone goes back. */
  store: Store | null;
  site?: string;
  /** Where its backups are. */
  dir: string;
  /** Do it: without this, only say what would be done when the site would be put back. */
  yes: boolean;
  /** This program's file. */
  executable?: string;
  compiled?: boolean;
  /** Asks a program file its version. */
  versionOf?: (file: string) => string;
  /**
   * Puts a backup back with the program now in place: the previous one, which
   * knows the shape it was made in. Gives whether it worked and what it said.
   */
  restoreWith?: (program: string, backup: string) => { ok: boolean; said: string };
  say?: (line: string) => void;
  now?: () => Date;
}

/** Runs a program with these words and gives what it said: how an older program is asked. */
function runProgram(file: string, words: string[]): { ok: boolean; said: string } {
  const done = Bun.spawnSync([file, ...words], { stdout: 'pipe', stderr: 'pipe', env: process.env });
  return { ok: done.exitCode === 0, said: `${done.stdout.toString()}${done.stderr.toString()}`.trim() };
}

export async function rollback(options: RollbackOptions): Promise<'program' | 'site' | 'asked'> {
  const say = options.say ?? console.log;
  if (!(options.compiled ?? isCompiled())) throw new Error('this runs from the sources; go back with git, or install the program (see the README)');
  const executable = options.executable ?? process.execPath;
  const previous = `${executable}.previous`;
  if (!existsSync(previous)) throw new Error(`there is no previous program to go back to (${previous}); it is kept by "${NAME} update"`);
  const versionOf = options.versionOf ?? ((file: string) => runProgram(file, ['version']).said.replace(new RegExp(`^${NAME}\\s+`), ''));
  const back = versionOf(previous) || 'the previous version';

  // The site goes back too when this update changed its shape and the previous program does not know the new one.
  const store = options.store;
  const note = store ? await store.updateNote() : null;
  const reshaped = !!store && !!note && (await store.schemaVersion()) > note.from;
  if (reshaped && note && !existsSync(join(options.dir, note.backup))) throw new Error(`the backup made before the update (${note.backup}) is not in ${options.dir}; put it back there first, then run this again`);
  if (reshaped && note && !options.yes) {
    say(`Going back to ${back} also puts the site back as it was on ${note.at.slice(0, 16).replace('T', ' ')} UTC, from ${note.backup}:`);
    say(`${back} cannot read the site in the shape ${VERSION} gave it (schema version ${await store?.schemaVersion()}; it knows ${note.from}).`);
    say('What was written since then is kept: the site as it is now is backed up first, and can be put back after updating again.');
    say(`Nothing was changed. Run "${NAME} rollback --yes" to do it.`);
    return 'asked';
  }

  let kept = '';
  if (reshaped && store) {
    const now = (options.now ?? (() => new Date()))();
    const made = await backups(store, { dir: options.dir, log: say }).make('before-rollback', now);
    if (!made.ok) throw new Error(`nothing was changed: the backup of the site as it is now failed (${made.error})`);
    kept = made.name;
  }

  // The two programs swap places, so going forward again is the same command.
  const aside = `${executable}.swap`;
  await rename(executable, aside);
  await rename(previous, executable);
  await rename(aside, previous);
  if (process.platform === 'darwin') Bun.spawnSync(['codesign', '--force', '--sign', '-', executable]);
  say(`${NAME} is now ${back} again; ${VERSION} is kept as ${previous}. Run "${NAME} rollback" again to go forward.`);
  if (!reshaped || !store || !note) {
    say(`The site was not changed by the update, so it stays as it is. Start it again to use ${back}; installed as a server: systemctl restart ${NAME}`);
    return 'program';
  }

  // A program from before schema 20 looks for the site's key for signing in in the database (ADR 0106, amended 2026-12-20).
  if (note.from < KEY_OUTSIDE) await store.keyForOlderProgram();
  // The tables go, so the previous program makes them in its own shape, then puts its backup back.
  await store.dropSiteTables(note.from);
  await store.close();
  const restoreWith = options.restoreWith ?? ((program: string, backup: string) => runProgram(program, ['restore', options.site ?? '', backup]));
  const done = restoreWith(executable, join(options.dir, note.backup));
  if (!done.ok) {
    throw new Error(
      `${back} could not put ${note.backup} back: ${done.said}\n` +
        `The site as it was before this command is in ${join(options.dir, kept)}. To go forward again: "${NAME} rollback" (the program), then "${NAME} restore <site> ${join(options.dir, kept)}".`,
    );
  }
  say(`The site is back as it was before the update, from ${note.backup}. What was written since is in ${kept}.`);
  say(`Start it again to use ${back}; installed as a server: systemctl restart ${NAME}`);
  return 'site';
}

/** The name a backup of this kind gets now: used by the tests to know it. */
export const rollbackBackupName = (now: Date): string => backupName('before-rollback', now);
