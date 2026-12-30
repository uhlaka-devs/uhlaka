/**
 * The owner's security screen (ADR 0133): how safe the site is, read from
 * what the site already keeps, as a list of checks. Each check says what it
 * found as values and short tags; the admin puts them in words, in its own
 * language. Nothing here changes anything: each check leads to the screen
 * where its fix is made.
 */
import { type ApiKey, keyEnded } from './api-keys.ts';
import { type LastBackup, normalizeBackupSettings } from './backup.ts';
import { ownerHostOf } from '../core/index.ts';
import { isShippedStats } from './shipped.ts';
import { UHLAKA_KEYS } from './signature.ts';
import type { Store, User } from './store.ts';
import { newer } from './update.ts';

/** Good; worth a look; needs doing. Only "needs doing" makes the site's health degraded (d3). */
export type CheckState = 'good' | 'look' | 'do';
export const CHECK_IDS = ['https', 'secondFactor', 'people', 'sessions', 'keys', 'extensions', 'backups', 'proxy', 'version'] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** One line under a check: a person, a key, an extension; `tags` say what is to be noticed about it. */
export interface CheckItem {
  name: string;
  tags: string[];
  /** A date that goes with it: when last seen, when it ends, the oldest session. */
  at?: string;
  /** A count that goes with it: sessions. */
  count?: number;
  /** Words to show as they are: a role, what an extension was given. */
  detail?: string[];
}

export interface SecurityCheck {
  id: CheckId;
  state: CheckState;
  /** Values the check's sentence names, by name. */
  facts: Record<string, string | number | boolean>;
  items: CheckItem[];
}

export interface SecurityReport {
  at: string;
  checks: SecurityCheck[];
  needs: number;
  looks: number;
}

/** How long without use before a person or a key is named (d2.3, d2.5). */
export const IDLE_DAYS = 90;
/** How many browsers signed in as an owner or an editor before it is worth a look (d2.4). */
export const SESSIONS_MANY = 3;
/** How old the last backup may be before it needs doing, by how often they are made. */
const BACKUP_LATE_MS = { day: 2 * 86_400_000, week: 8 * 86_400_000 } as const;
/** How long a proxy seen without trust is still told of (d2.8). */
const PROXY_SEEN_MS = 86_400_000;

export interface SecurityDeps {
  store: Store;
  /** The owner who asks: their own second factor is checked first. */
  me: User;
  /** The address people open (`UHLAKA_PUBLIC`). */
  publicAddress: string;
  /** Whether an admin request came over plain http from a proxy that did not say `X-Forwarded-Proto: https` (d2.1). */
  plainSeen: () => boolean;
  /** Whether this process keeps the site's backups. */
  backups: boolean;
  /** The last proxy not trusted that sent `X-Forwarded-For` (d2.8). */
  proxy: () => { peer: string; at: number } | null;
  /** This program's version, and the newest release, or null when it could not be asked. */
  version: string;
  latest: () => Promise<string | null>;
  now?: Date;
}

const ago = (at: string, now: Date): number => (at ? now.getTime() - Date.parse(at) : Number.POSITIVE_INFINITY);
const DAY = 86_400_000;
const nameOf = (u: Pick<User, 'name' | 'email'>): string => u.name || u.email;

export async function securityReport(deps: SecurityDeps): Promise<SecurityReport> {
  const { store, me } = deps;
  const now = deps.now ?? new Date();
  const checks: SecurityCheck[] = [];
  const users = (await store.users()).filter((u) => u.active);
  const byId = new Map(users.map((u) => [u.id, u]));
  const hasFactor = (u: User): boolean => u.twoFactor === true || (u.passkeys ?? 0) > 0;

  // d2.1: the site's address is https, and the proxy says so.
  {
    let host = '';
    try {
      host = new URL(deps.publicAddress).hostname;
    } catch {
      host = '';
    }
    const secure = deps.publicAddress.startsWith('https://');
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    const plain = secure && deps.plainSeen();
    checks.push({ id: 'https', state: secure ? (plain ? 'look' : 'good') : local ? 'look' : 'do', facts: { address: deps.publicAddress, secure, local, plain }, items: [] });
  }

  // d2.2: a second factor, the owner's first; whether the site requires one; who has none.
  {
    const required = await store.secondFactorRequired();
    const without = users.filter((u) => !hasFactor(u));
    const mine = hasFactor(me);
    checks.push({
      id: 'secondFactor',
      state: !mine ? 'do' : !required || without.length ? 'look' : 'good',
      facts: { mine, required, without: without.length },
      items: without.map((u) => ({ name: nameOf(u), tags: u.id === me.id ? ['you', u.role] : [u.role] })),
    });
  }

  // d2.3: who may change everything, and who has not been seen for a long time.
  {
    const seen = await store.lastSeen();
    const strong = users.filter((u) => u.role === 'owner' || u.role === 'editor');
    const idle = users.filter((u) => u.id !== me.id && ago(seen.get(u.id) ?? u.createdAt, now) > IDLE_DAYS * DAY);
    const items: CheckItem[] = [];
    for (const u of strong) items.push({ name: nameOf(u), tags: [u.role, ...(idle.includes(u) ? ['idle'] : [])], ...(seen.get(u.id) ? { at: seen.get(u.id) } : {}) });
    for (const u of idle) if (!strong.includes(u)) items.push({ name: nameOf(u), tags: [u.role, 'idle'], ...(seen.get(u.id) ? { at: seen.get(u.id) } : {}) });
    checks.push({
      id: 'people',
      state: idle.length ? 'look' : 'good',
      facts: { owners: users.filter((u) => u.role === 'owner').length, editors: users.filter((u) => u.role === 'editor').length, idle: idle.length, days: IDLE_DAYS },
      items,
    });
  }

  // d2.4: the browsers signed in as each owner and editor.
  {
    const items: CheckItem[] = [];
    for (const u of users.filter((one) => one.role === 'owner' || one.role === 'editor')) {
      const sessions = await store.sessions(u.id, now);
      if (!sessions.length) continue;
      const oldest = sessions.map((one) => one.createdAt).filter(Boolean).sort()[0] ?? '';
      items.push({ name: nameOf(u), tags: sessions.length > SESSIONS_MANY ? ['many'] : [], count: sessions.length, ...(oldest ? { at: oldest } : {}) });
    }
    const many = items.filter((i) => i.tags.includes('many')).length;
    checks.push({ id: 'sessions', state: many ? 'look' : 'good', facts: { many, most: SESSIONS_MANY }, items });
  }

  // d2.5: the API keys: whose, what they may do, when last used; idle ones and those that publish named.
  {
    const keys = await store.apiKeys();
    const idle = (k: ApiKey): boolean => !k.pausedAt && !keyEnded(k, now) && ago(k.usedAt || k.createdAt, now) > IDLE_DAYS * DAY;
    const items = keys.map((k) => {
      const person = byId.get(k.userId);
      const tags = [
        ...(k.pausedAt ? ['paused'] : []),
        ...(keyEnded(k, now) ? ['ended'] : []),
        ...(idle(k) ? ['idle'] : []),
        ...(k.scopes.includes('publish') && !k.review ? ['publishes'] : []),
        ...(!k.endsAt ? ['noEnd'] : []),
      ];
      return { name: k.name, tags, detail: [person ? nameOf(person) : '', ...k.scopes], ...(k.endsAt ? { at: k.endsAt } : k.usedAt ? { at: k.usedAt } : {}) };
    });
    const idleCount = keys.filter(idle).length;
    checks.push({ id: 'keys', state: idleCount ? 'look' : 'good', facts: { keys: keys.length, idle: idleCount, publish: keys.filter((k) => k.scopes.includes('publish') && !k.review).length, days: IDLE_DAYS }, items });
  }

  // d2.6: the extensions that are on, who signed each, and what each was given. The statistics the program carries are its own, with no signature to look for.
  {
    const on = (await store.extensions()).filter((e) => e.enabled);
    const carried = new Set<string>();
    for (const e of on) if (e.signature === null && isShippedStats((await store.extensionPackageText(e.manifest.name).catch(() => null)) ?? '')) carried.add(e.manifest.name);
    // The address its owner chose (ADR 0170 r6), as it is now.
    const chosen = new Map<string, string>();
    for (const e of on) {
      const owned = e.manifest.ownerHost;
      if (!owned) continue;
      const row = (await store.extensionRows(e.manifest.name, owned.collection)).find((r) => typeof r[owned.field] === 'string' && r[owned.field] !== '');
      const host = ownerHostOf(row?.[owned.field]);
      if (host) chosen.set(e.manifest.name, host);
    }
    const items = on.map((e) => {
      const ours = e.signature !== null && UHLAKA_KEYS[e.signature.key] === e.signature.publicKey;
      const signed = carried.has(e.manifest.name) ? 'program' : ours ? 'uhlaka' : e.signature ? 'byHand' : 'unsigned';
      return { name: e.manifest.displayName || e.manifest.name, tags: [signed], detail: [e.manifest.publisher, ...e.manifest.egress.map((h) => `net:${h}`), ...(chosen.has(e.manifest.name) ? [`net:${chosen.get(e.manifest.name)} (owner)`] : []), ...e.manifest.uses.map((u) => `uses:${u}`)] };
    });
    const others = items.filter((i) => !i.tags.includes('uhlaka') && !i.tags.includes('program')).length;
    checks.push({ id: 'extensions', state: others ? 'look' : 'good', facts: { on: on.length, others }, items });
  }

  // d2.7: the last backup, and whether a copy left the server, sealed.
  {
    const settings = normalizeBackupSettings(await store.backupSettings().catch(() => null));
    const last = ((await store.lastBackup().catch(() => null)) as LastBackup | null) ?? null;
    // None yet is a new site's: worth a look, not a failure (health says the same, ADR 0110).
    const late = last !== null && (!last.ok || ago(last.at, now) > BACKUP_LATE_MS[settings.every]);
    const elsewhere = settings.s3 !== null || settings.folder !== '';
    const sealed = elsewhere && settings.passphrase !== '';
    const state: CheckState = !deps.backups || !settings.on || late ? 'do' : !last || !elsewhere || !sealed ? 'look' : 'good';
    checks.push({ id: 'backups', state, facts: { kept: deps.backups, on: settings.on, last: last?.at ?? '', ok: last?.ok ?? false, elsewhere, sealed }, items: [] });
  }

  // d2.8: a proxy in front that the site does not believe, so every visitor counts as it.
  {
    const seen = deps.proxy();
    const recent = seen !== null && now.getTime() - seen.at <= PROXY_SEEN_MS;
    checks.push({ id: 'proxy', state: recent ? 'look' : 'good', facts: recent && seen ? { peer: seen.peer, at: new Date(seen.at).toISOString() } : {}, items: [] });
  }

  // d2.9: the program's version, and whether a newer one is out.
  {
    const latest = await deps.latest().catch(() => null);
    const behind = latest !== null && newer(latest, deps.version);
    checks.push({ id: 'version', state: behind ? 'look' : 'good', facts: { version: deps.version, latest: latest ? latest.replace(/^v/, '') : '' }, items: [] });
  }

  const needs = checks.filter((c) => c.state === 'do').length;
  const looks = checks.filter((c) => c.state === 'look').length;
  return { at: now.toISOString(), checks, needs, looks };
}

/** What the admin's dot compares (d3): which checks are not good, and how. A change shows the dot again. */
export const reportSignature = (report: SecurityReport): string =>
  report.checks
    .filter((c) => c.state !== 'good')
    .map((c) => `${c.id}:${c.state}`)
    .join(',');
