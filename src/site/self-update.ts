/**
 * The update button in the admin (ADR 0167). On a server installed by
 * install.sh the site runs as a user of its own that may not replace the
 * program or restart it, and must not be able to. So the button only asks:
 * the server writes a file in the site's own folder, systemd sees it
 * (`uhlaka-update.path`) and runs `uhlaka update` as root
 * (`uhlaka-update.service`), which takes the newest release only when it
 * carries Uhlaka's signature (ADR 0098 d4), then restarts the site. What the
 * file says is never read: asking can start an update to the newest signed
 * release, nothing else. How it went is written where root keeps it, for the
 * admin to read.
 *
 * Everywhere else (a container, Cloudflare, the sources, a computer) the
 * admin says how that installation is updated instead.
 */
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { NAME } from '../core/index.ts';

/** How this installation is updated: from the admin's button, or the words the admin shows instead. */
export type UpdateWay = 'button' | 'setup' | 'docker' | 'cloudflare' | 'sources' | 'computer';

export const SYSTEMD_DIR = '/etc/systemd/system';
/** The file systemd watches for, in the site's own folder: the only thing the site can do towards an update. */
export const REQUEST_FILE = 'update-requested';
/** Where root writes how the last update went: readable by the site, never writable by it. */
export const UPDATE_STATUS = `/var/lib/${NAME}-update/status.json`;

export interface UpdateStatus {
  state: 'running' | 'updated' | 'newest' | 'failed';
  at: string;
  /** The version that ran the update. */
  from: string;
  /** The version it put in place, when it did. */
  to?: string;
  /** Why it failed. */
  message?: string;
}

/** What the server knows of where it runs. */
export interface UpdateHere {
  cloudflare: boolean;
  /** Run as the single executable, not from the sources. */
  compiled: boolean;
  /** In a container (Docker, Podman). */
  container: boolean;
  /** The file to write to ask for an update, when `uhlaka-update.path` is installed; '' when not. */
  request: string;
  /** Started by systemd, as install.sh's service is. */
  systemd: boolean;
}

export function updateWay(here: UpdateHere): UpdateWay {
  if (here.cloudflare) return 'cloudflare';
  if (!here.compiled) return 'sources';
  if (here.container) return 'docker';
  if (here.request) return 'button';
  if (here.systemd) return 'setup';
  return 'computer';
}

/** A setting of a systemd unit (`Key=value`); the last one wins, as in systemd. */
export function unitValue(text: string, key: string): string {
  let value = '';
  for (const line of text.split('\n')) if (line.startsWith(`${key}=`)) value = line.slice(key.length + 1).trim();
  return value;
}

const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/** Where this server runs, as `updateWay` needs it. */
export function findUpdateHere(options: { cloudflare: boolean; compiled: boolean; dir?: string; env?: Record<string, string | undefined> }): UpdateHere {
  const dir = options.dir ?? SYSTEMD_DIR;
  const env = options.env ?? process.env;
  return {
    cloudflare: options.cloudflare,
    compiled: options.compiled,
    container: existsSync('/.dockerenv') || existsSync('/run/.containerenv'),
    request: unitValue(read(join(dir, `${NAME}-update.path`)), 'PathExists'),
    systemd: !!env.INVOCATION_ID,
  };
}

/**
 * The two units that let the admin's button update the program. `bin` is the
 * program, `home` the site's folder (its service's WorkingDirectory).
 * install.sh writes the same; a test holds the two together.
 */
export function updateUnits(bin: string, home: string): { path: string; service: string } {
  const request = `${home}/${REQUEST_FILE}`;
  return {
    path: `[Unit]
Description=Updates ${NAME} when its owner asks in the admin

[Path]
PathExists=${request}

[Install]
WantedBy=paths.target
`,
    service: `[Unit]
Description=Updates ${NAME} to its newest signed release, asked for in the admin

[Service]
Type=oneshot
ExecStartPre=rm -f ${request}
ExecStart=${bin} update --status=${UPDATE_STATUS} --restart=${NAME}
StateDirectory=${NAME}-update
StateDirectoryMode=0755
TimeoutStartSec=15min
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=${dirname(bin)} ${home}
`,
  };
}

/**
 * Installs the units beside install.sh's service, run as root by
 * `uhlaka update` (ADR 0167 d2): a server installed before the button gets
 * it with the next update made by hand. 'none' when there is no such service
 * here, 'kept' when they were already there as they should be.
 */
export async function installUpdateUnits(options: { bin: string; dir?: string; systemctl?: (args: string[]) => boolean }): Promise<'installed' | 'kept' | 'none'> {
  const dir = options.dir ?? SYSTEMD_DIR;
  const service = read(join(dir, `${NAME}.service`));
  if (!service) return 'none';
  const units = updateUnits(options.bin, unitValue(service, 'WorkingDirectory') || `/var/lib/${NAME}`);
  const files: [string, string][] = [
    [join(dir, `${NAME}-update.path`), units.path],
    [join(dir, `${NAME}-update.service`), units.service],
  ];
  if (files.every(([file, text]) => read(file) === text)) return 'kept';
  for (const [file, text] of files) await writeFile(file, text, { mode: 0o644 });
  const systemctl = options.systemctl ?? ((args: string[]) => Bun.spawnSync(['systemctl', ...args], { stdio: ['ignore', 'ignore', 'inherit'] }).exitCode === 0);
  systemctl(['daemon-reload']);
  if (!systemctl(['enable', '--now', `${NAME}-update.path`])) throw new Error(`systemd did not start ${NAME}-update.path`);
  return 'installed';
}

/** Writes how the update goes, whole or not at all, for the admin to read. */
export async function writeUpdateStatus(file: string, status: UpdateStatus): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const fresh = `${file}.new`;
  await writeFile(fresh, `${JSON.stringify(status)}\n`, { mode: 0o644 });
  await chmod(fresh, 0o644);
  await rename(fresh, file);
}

const STATES = new Set<UpdateStatus['state']>(['running', 'updated', 'newest', 'failed']);

/** How the last update went, or null when none was made or the file cannot be read. */
export async function readUpdateStatus(file: string): Promise<UpdateStatus | null> {
  try {
    const value = JSON.parse(await readFile(file, 'utf8')) as Partial<UpdateStatus>;
    if (!value || !STATES.has(value.state as UpdateStatus['state']) || typeof value.at !== 'string') return null;
    return {
      state: value.state as UpdateStatus['state'],
      at: value.at,
      from: String(value.from ?? ''),
      ...(value.to ? { to: String(value.to) } : {}),
      ...(value.message ? { message: String(value.message).slice(0, 500) } : {}),
    };
  } catch {
    return null;
  }
}

/** Asks systemd for an update: the file's words are only for a person who looks. */
export async function askForUpdate(request: string, now: Date = new Date()): Promise<void> {
  await writeFile(request, `asked in the admin at ${now.toISOString()}\n`);
}
