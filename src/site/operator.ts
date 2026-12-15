/**
 * What an operator's monitor asks (ADR 0110 d5, d4): `/_/health`, open to
 * anyone, says whether the site works, in a few words and no names; and
 * `/_/metrics`, behind an owner's key that may `metrics`, gives the numbers
 * in Prometheus's text format. Both answer on whatever host they are asked
 * at, so a monitor on the same machine reaches them by 127.0.0.1.
 */
import { normalizeBackupSettings, type LastBackup } from './backup.ts';
import type { ClockState } from './clock.ts';
import { METRICS, type Metrics } from './metrics.ts';
import type { SharedStatus } from './shared.ts';
import { ENDED, keyEnded } from './api-keys.ts';
import type { Store } from './store.ts';

export const HEALTH_PATH = '/_/health';
export const METRICS_PATH = '/_/metrics';

/** How long a site that keeps backups may go without one before health says so: a day's backup, and a day of slack. */
const BACKUP_LATE_MS = { day: 2 * 86_400_000, week: 8 * 86_400_000 } as const;
/** How long a process may run before a site that keeps backups and has none yet is said to need a look. */
const FIRST_BACKUP_MS = 3_600_000;
/** How many of the clock's ticks may pass unseen before health says it stopped. */
const CLOCK_TICKS_LATE = 3;

export interface Health {
  /** `ok`: everything works. `degraded`: the site is served, something beside it needs a look. `down`: the database does not answer. */
  status: 'ok' | 'degraded' | 'down';
  at: string;
  checks: {
    database: { ok: boolean; ms: number | null };
    /** Valkey when there is one; `local` when this process keeps what the processes would share (ADR 0044 d4). */
    shared: { ok: boolean; kind: SharedStatus['kind'] };
    /** The site's clock (ADR 0039): null where no clock runs in this process. */
    clock: { ok: boolean; secondsAgo: number | null } | null;
    /** How many extensions are on, and how many the program turned off after they crashed (ADR 0110 d2). */
    extensions: { ok: boolean; on: number; stopped: number };
    /** The last backup (ADR 0051): null where this process keeps none. */
    backup: { ok: boolean; hoursAgo: number | null; on: boolean } | null;
    /** The owner's security checks (ADR 0133 d3): how many need doing; null before they first ran. */
    security: { ok: boolean; needs: number } | null;
  };
}

export function operator(
  store: Store,
  deps: {
    shared: () => SharedStatus;
    /** The clock's state; on Cloudflare read from what every isolate shares, so it may be awaited (ADR 0116 d5). */
    clock: () => ClockState | null | Promise<ClockState | null>;
    /** Whether this process keeps the site's backups. */
    backups: () => boolean;
    metrics?: Metrics;
    now?: () => number;
  },
) {
  const metrics = deps.metrics ?? METRICS;
  const now = deps.now ?? Date.now;

  async function health(): Promise<Health> {
    const at = now();
    let ms: number | null = null;
    try {
      ms = await store.ping();
    } catch {
      ms = null;
    }
    const database = { ok: ms !== null, ms };
    const status = deps.shared();
    const shared = { ok: status.kind === 'local' || status.up, kind: status.kind };
    const ticking = await deps.clock();
    const clock =
      ticking && ticking.running
        ? {
            ok: ticking.ok && at - (ticking.lastAt ?? ticking.startedAt) <= ticking.every * CLOCK_TICKS_LATE,
            secondsAgo: ticking.lastAt === null ? null : Math.round((at - ticking.lastAt) / 1000),
          }
        : null;
    let extensions = { ok: true, on: 0, stopped: 0 };
    let backup: Health['checks']['backup'] = null;
    let security: Health['checks']['security'] = null;
    if (database.ok) {
      const found = await store.securityState().catch(() => null);
      if (found) security = { ok: found.needs === 0, needs: found.needs };
      try {
        const all = await store.extensions();
        const stopped = (await Promise.all(all.filter((e) => !e.enabled).map((e) => store.extensionStopped(e.manifest.name)))).filter((s) => s !== null).length;
        extensions = { ok: stopped === 0, on: all.filter((e) => e.enabled).length, stopped };
      } catch {
        extensions = { ok: false, on: 0, stopped: 0 };
      }
      if (deps.backups()) {
        const settings = normalizeBackupSettings(await store.backupSettings().catch(() => null));
        const last = ((await store.lastBackup().catch(() => null)) as LastBackup | null) ?? null;
        const age = last ? at - Date.parse(last.at) : null;
        backup = {
          on: settings.on,
          hoursAgo: age === null ? null : Math.round(age / 3_600_000),
          // Off is the owner's choice; on, the last one went well and is not late. None yet is fine in the first hour: the clock makes the first.
          ok: !settings.on || (last === null ? at - metrics.started < FIRST_BACKUP_MS : last.ok && age !== null && age <= BACKUP_LATE_MS[settings.every]),
        };
      }
    }
    const fine = shared.ok && (clock?.ok ?? true) && extensions.ok && (backup?.ok ?? true) && (security?.ok ?? true);
    return { status: !database.ok ? 'down' : fine ? 'ok' : 'degraded', at: new Date(at).toISOString(), checks: { database, shared, clock, extensions, backup, security } };
  }

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

  /** Answers `/_/health` and `/_/metrics`; null for any other address. */
  async function handle(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname !== HEALTH_PATH && url.pathname !== METRICS_PATH) return null;
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'asked with GET' }, 405, { allow: 'GET, HEAD' });
    if (url.pathname === HEALTH_PATH) {
      const said = await health();
      // A monitor reads the status code: 503 only when the site cannot be served.
      return json(said, said.status === 'down' ? 503 : 200);
    }
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    const found = token ? await store.apiKeyUser(token).catch(() => null) : null;
    const challenge = { 'www-authenticate': 'Bearer realm="uhlaka"' };
    if (!found) return json({ error: token ? 'this key is not one of the site\'s, or it was removed' : 'send a key that may read metrics: Authorization: Bearer uhk_… (made under Me → API keys)' }, 401, challenge);
    if (found.key.pausedAt) return json({ error: 'this key is paused: a person of the site resumes it under Me → AI agents' }, 403);
    if (keyEnded(found.key)) return json({ error: ENDED }, 401, challenge);
    if (found.user.role !== 'owner' || !found.key.scopes.includes('metrics')) return json({ error: 'only an owner\'s key that may read metrics reads them' }, 403);
    const waiting = await store.waitingWork().catch(() => ({ later: 0, mail: 0, webhooks: 0 }));
    return new Response(metrics.prometheus(waiting, now()), { headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }

  return { health, handle };
}

export type Operator = ReturnType<typeof operator>;
