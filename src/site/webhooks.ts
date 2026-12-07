/**
 * Webhooks (ADR 0102): what happens in the site, sent to addresses the owner
 * lists, signed so the receiver knows it came from here, and sent again
 * until it is taken.
 *
 * Each event a webhook listens to becomes a delivery kept in the database,
 * so a delivery outlives a restart and any process of the site may send it.
 * A delivery is sent at once, then again after 1 minute, 5 minutes, 30
 * minutes, 2 hours and 6 hours; after the sixth try it is given up. A 2xx
 * answer takes it. What was sent is kept 30 days, for the owner to read.
 *
 * The body is JSON, signed as Zveltio signs its own: `X-Uhlaka-Signature:
 * sha256=<hex HMAC-SHA256 of the body with the webhook's secret>`. A webhook
 * reaches only public addresses, the address that was checked, and never
 * follows a redirect, as an extension's `host.fetch` (ADR 0076 d7).
 */
import { createHmac } from 'node:crypto';
import { NAME } from '../core/index.ts';
import { publicFetch } from './public-address.ts';
import type { SiteEvent, Store } from './store.ts';

/** What a webhook may listen to: what happens to the site's content, its visitors' words, accounts and orders. Never a page served or a search: those are every visitor's. */
export const WEBHOOK_EVENTS = [
  'page.published',
  'entry.published',
  'comment.created',
  'comment.approved',
  'message.received',
  'account.made',
  'account.removed',
  'member.changed',
  'order.made',
  'order.paid',
  'order.sent',
  'order.refunded',
  'invoice.made',
  'invoice.cancelled',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** After how long each try is made again: the first is at once. */
export const RETRY_AFTER_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000] as const;
export const TRIES = RETRY_AFTER_MS.length + 1;
/** How long what was sent is kept. */
export const KEPT_DAYS = 30;
export const WEBHOOKS_MAX = 20;
const TIMEOUT_MS = 10_000;

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  createdAt: string;
}

export interface Delivery {
  id: string;
  hookId: string;
  event: string;
  tries: number;
  /** Waiting to be sent, taken (2xx), or given up after the last try. */
  state: 'waiting' | 'sent' | 'failed';
  /** The receiver's last answer; 0 for none. */
  code: number;
  error: string;
  createdAt: string;
  nextAt: string;
  doneAt: string;
}

type Send = (url: string, init: RequestInit) => Promise<Response>;

const newId = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64url');

/** The signature of a body, as the header carries it. */
export const signature = (secret: string, body: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** Only `https://`, with no user or password in it. */
export function cleanHookUrl(value: unknown): string {
  try {
    const url = new URL(String(value ?? '').trim());
    if (url.protocol !== 'https:') return '';
    if (url.username || url.password || url.hash) return '';
    return url.href.slice(0, 2000);
  } catch {
    return '';
  }
}

export const cleanEvents = (input: unknown): WebhookEvent[] => {
  const asked = new Set(Array.isArray(input) ? input.map(String) : []);
  return WEBHOOK_EVENTS.filter((event) => asked.has(event));
};

export function webhooks(store: Store, options: { fetch?: Send; site?: () => Promise<string>; now?: () => Date; log?: (line: string) => void } = {}) {
  const db = store.database();
  const send: Send = options.fetch ?? publicFetch();
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((line: string) => console.log(line));

  const hookOf = (row: Record<string, unknown>): Webhook => ({
    id: String(row.id),
    url: String(row.url),
    events: cleanEvents(String(row.events).split(' ')),
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
  });
  const deliveryOf = (row: Record<string, unknown>): Delivery => ({
    id: String(row.id),
    hookId: String(row.hook_id),
    event: String(row.event),
    tries: Number(row.tries),
    state: String(row.state) as Delivery['state'],
    code: Number(row.code),
    error: String(row.error),
    createdAt: String(row.created_at),
    nextAt: String(row.next_at),
    doneAt: row.done_at ? String(row.done_at) : '',
  });

  async function list(): Promise<Webhook[]> {
    return (await db.rows('SELECT id, url, events, active, created_at FROM webhooks ORDER BY created_at, id')).map(hookOf);
  }

  /** One try of a delivery: sent, and what came back kept. */
  async function attempt(row: Record<string, unknown>): Promise<Delivery> {
    const id = String(row.id);
    const hooks = await db.rows('SELECT id, url, secret, active FROM webhooks WHERE id = ?', [String(row.hook_id)]);
    const hook = hooks[0];
    const at = now();
    const tries = Number(row.tries) + 1;
    let code = 0;
    let error = '';
    if (!hook) error = 'the webhook was removed';
    else {
      const body = String(row.body);
      try {
        const answered = await send(String(hook.url), {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            'user-agent': `${NAME}-webhooks`,
            'x-uhlaka-event': String(row.event),
            'x-uhlaka-delivery': id,
            'x-uhlaka-signature': signature(String(hook.secret), body),
          },
          body,
        });
        code = answered.status;
        if (code < 200 || code > 299) error = `answered ${code}`;
        await answered.body?.cancel().catch(() => {});
      } catch (failed) {
        error = failed instanceof Error ? failed.message : String(failed);
      }
    }
    const taken = !error;
    const last = !hook || tries >= TRIES;
    const state = taken ? 'sent' : last ? 'failed' : 'waiting';
    const next = taken || last ? at : new Date(at.getTime() + (RETRY_AFTER_MS[tries - 1] ?? 0));
    await db.run('UPDATE webhook_deliveries SET tries = ?, state = ?, code = ?, error = ?, next_at = ?, done_at = ? WHERE id = ?', [tries, state, code, error.slice(0, 500), next.toISOString(), state === 'waiting' ? null : at.toISOString(), id]);
    if (state === 'failed' && hook) log(`A webhook gave up on ${String(row.event)} for ${String(hook.url)}: ${error}`);
    return deliveryOf({ ...row, tries, state, code, error: error.slice(0, 500), next_at: next.toISOString(), done_at: state === 'waiting' ? null : at.toISOString() });
  }

  /**
   * Takes a delivery for this process: only one process moves its next try
   * forward, and only that one sends it.
   */
  async function claim(row: Record<string, unknown>): Promise<boolean> {
    const hold = new Date(now().getTime() + TIMEOUT_MS * 3).toISOString();
    return (await db.changed('UPDATE webhook_deliveries SET next_at = ? WHERE id = ? AND next_at = ? AND state = ?', [hold, String(row.id), String(row.next_at), 'waiting'])) === 1;
  }

  async function fresh(id: string): Promise<Record<string, unknown> | null> {
    return (await db.rows('SELECT id, hook_id, event, body, tries, next_at, state, code, error, created_at, done_at FROM webhook_deliveries WHERE id = ?', [id]))[0] ?? null;
  }

  return {
    list,

    async make(input: unknown): Promise<{ hook: Webhook; secret: string }> {
      const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      const url = cleanHookUrl(raw.url);
      if (!url) throw new Error('a webhook is an https:// address');
      const events = cleanEvents(raw.events);
      if (!events.length) throw new Error('a webhook listens to at least one event');
      if ((await list()).length >= WEBHOOKS_MAX) throw new Error(`a site has at most ${WEBHOOKS_MAX} webhooks; remove one first`);
      const id = newId();
      const secret = `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url')}`;
      const at = now().toISOString();
      await db.run('INSERT INTO webhooks (id, url, events, secret, active, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, url, events.join(' '), secret, 1, at]);
      return { hook: { id, url, events, active: true, createdAt: at }, secret };
    },

    /** Its address, what it listens to, and whether it is on; the secret stays as it was. */
    async change(id: string, input: unknown): Promise<Webhook> {
      const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      const found = (await list()).find((h) => h.id === id);
      if (!found) throw new Error('no such webhook');
      const url = raw.url === undefined ? found.url : cleanHookUrl(raw.url);
      if (!url) throw new Error('a webhook is an https:// address');
      const events = raw.events === undefined ? found.events : cleanEvents(raw.events);
      if (!events.length) throw new Error('a webhook listens to at least one event');
      const active = typeof raw.active === 'boolean' ? raw.active : found.active;
      await db.run('UPDATE webhooks SET url = ?, events = ?, active = ? WHERE id = ?', [url, events.join(' '), active ? 1 : 0, id]);
      return { ...found, url, events, active };
    },

    async remove(id: string): Promise<boolean> {
      const gone = (await db.changed('DELETE FROM webhooks WHERE id = ?', [id])) === 1;
      if (gone) await db.run('DELETE FROM webhook_deliveries WHERE hook_id = ?', [id]);
      return gone;
    },

    /** What was sent to a webhook lately, newest first. */
    async deliveries(hookId: string, limit = 20): Promise<Delivery[]> {
      const rows = await db.rows('SELECT id, hook_id, event, body, tries, next_at, state, code, error, created_at, done_at FROM webhook_deliveries WHERE hook_id = ? ORDER BY created_at DESC, id', [hookId]);
      return rows.slice(0, limit).map(deliveryOf);
    },

    /** Something that happened: one delivery for each webhook on that listens to it, sent at once. */
    async queue(event: SiteEvent | { name: string; data: Record<string, unknown> }, only?: string): Promise<Delivery[]> {
      // A page served or a search made is never sent: asked of nothing, so a visitor's page costs nothing more.
      if (!only && !(WEBHOOK_EVENTS as readonly string[]).includes(event.name)) return [];
      const hooks = (await list()).filter((h) => (only ? h.id === only : h.active && h.events.includes(event.name as WebhookEvent)));
      if (!hooks.length) return [];
      const at = now().toISOString();
      const site = options.site ? await options.site() : '';
      const made: Delivery[] = [];
      for (const hook of hooks) {
        const id = newId();
        const body = JSON.stringify({ id, event: event.name, at, site, data: event.data });
        await db.run('INSERT INTO webhook_deliveries (id, hook_id, event, body, tries, next_at, state, code, error, created_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, hook.id, event.name, body, 0, at, 'waiting', 0, '', at, null]);
        const row = await fresh(id);
        if (row && (await claim(row))) made.push(await attempt((await fresh(id)) as Record<string, unknown>));
      }
      return made;
    },

    /** Sends what is due again, and forgets what is older than it is kept. */
    async tick(): Promise<number> {
      const at = now();
      const due = await db.rows('SELECT id, hook_id, event, body, tries, next_at, state, code, error, created_at, done_at FROM webhook_deliveries WHERE state = ? AND next_at <= ? ORDER BY next_at', ['waiting', at.toISOString()]);
      let sent = 0;
      for (const row of due.slice(0, 100)) {
        if (!(await claim(row))) continue;
        await attempt((await fresh(String(row.id))) as Record<string, unknown>);
        sent++;
      }
      await db.run('DELETE FROM webhook_deliveries WHERE state <> ? AND created_at < ?', ['waiting', new Date(at.getTime() - KEPT_DAYS * 86_400_000).toISOString()]);
      return sent;
    },

    /** Sends a delivery again now, whatever came of it before: from the owner's list. */
    async again(id: string): Promise<Delivery> {
      const row = await fresh(id);
      if (!row) throw new Error('no such delivery');
      await db.run('UPDATE webhook_deliveries SET state = ?, tries = ? WHERE id = ?', ['waiting', Math.min(Number(row.tries), TRIES - 1), id]);
      const now_ = await fresh(id);
      if (!now_ || !(await claim(now_))) throw new Error('it is being sent already');
      return attempt((await fresh(id)) as Record<string, unknown>);
    },
  };
}

export type Webhooks = ReturnType<typeof webhooks>;
