/**
 * What the editor answers to callers other than the admin: keys and their
 * limits, webhooks, the public API (`/api/v1`), a session for the admin, and
 * MCP over HTTP. Part of `startEditor`, moved here with its text unchanged; it
 * takes what it shares with the other parts from `parts`.
 */
import { counted, METRICS } from './metrics.ts';
import { contentTypes, POSTS_TYPE } from '../core/index.ts';
import { readPreviewToken } from './preview.ts';
import { packFor } from './languages.ts';
import { proposals } from './proposals.ts';
import { changes, sameOrigin } from './same-origin.ts';
import { accounts, cookieOf, hasSecondFactor } from './accounts.ts';
import { type ApiLimitNumbers, apiLimits, DEFAULT_LIMITS } from './api-limits.ts';
import { apiV1, PAUSED } from './api-v1.ts';
import { type ApiKey, ENDED, keyEnded, SCOPES } from './api-keys.ts';
import { apiRequest, mcpServer } from './mcp.ts';
import { WEBHOOK_EVENTS, webhooks } from './webhooks.ts';
import { VERSION } from './version.ts';
import { barHtml, barLinks, barWords, withBar } from './admin-bar.ts';
import { type User, writesAll } from './store.ts';
import { html, text, json, sameToken, preview } from './editor-common.ts';
import type { EditorCore } from './editor-common.ts';
import type { EditorContentParts } from './editor-content.ts';
import type { EditorExtensionParts } from './editor-extensions.ts';
import type { EditorCallParts } from './editor-calls.ts';

export function editorPublicParts(parts: EditorCore & EditorContentParts & EditorExtensionParts & EditorCallParts) {
  const { api, insideProposal, LOCAL_OWNER, noted, notTheirs, options, people, proposalLink, proposed, publicAddress, shared, site, siteStore, store, token } = parts;

  /**
   * A page of the site, with the admin bar over it for a person signed in
   * (ADR 0075). Only a request that carries a session is asked about: a
   * visitor's page is the one the runtime made, untouched, with its headers.
   * A page with the bar is that person's alone, so no cache keeps it.
   */
  async function barred(request: Request, url: URL, ip: string): Promise<Response> {
    if (!people || !cookieOf(request)) return site.fetch(request, ip);
    const user = await people.user(request).catch(() => null);
    // Someone signed in sees the site while it is closed to visitors (ADR 0139 d3), with the bar or without it.
    const seeing = user ? { person: true } : {};
    if (request.method !== 'GET') return site.fetch(request, ip, seeing);
    // Someone who turned the bar off sees the site as a visitor does.
    if (!user || user.bar === false) return site.fetch(request, ip, seeing);
    // The page the browser kept is the one without the bar: it is not told the page is the same (ADR 0099 d5).
    const headers = new Headers(request.headers);
    headers.delete('if-none-match');
    // Asked as plain text, since the bar is put into it; Bun's server sends it as it is.
    headers.delete('accept-encoding');
    const asked = new Request(request, { headers });
    const answered = await site.fetch(asked, ip, seeing);
    if (!(answered.headers.get('content-type') ?? '').startsWith('text/html') || ![200, 403, 404].includes(answered.status)) return answered;
    const current = await store.site();
    const language = current.adminLanguage || current.language;
    const words = barWords(packFor(language));
    const target = await site.editTarget(url.pathname);
    const facts = {
      target,
      author: target && target.kind !== 'page' ? await store.entryAuthor(target.kind, target.main).catch(() => null) : null,
      me: user.id,
      posts: contentTypes(current).find((type) => type.id === POSTS_TYPE) ?? null,
      changed: target ? await store.draftChanged(target.kind, target.main).catch(() => false) : false,
    };
    // What waits is the owner's and the editors' to see to.
    // The orders are the owner's, and the editors' when the owner lets them (ADR 0065).
    const shopNow = await site.shop.settings();
    const orders = shopNow.on && (user.role === 'owner' || (user.role === 'editor' && shopNow.editors === true));
    const waiting = writesAll(user.role) ? await store.waiting(orders).catch(() => ({ comments: 0, review: 0, orders: 0 })) : { comments: 0, review: 0, orders: 0 };
    const notes = await noted.waiting(user).catch(() => 0);
    const person = { name: user.name || user.email, role: user.role };
    const closed = (await store.closed())?.how;
    const bar = barHtml(person, barLinks(person, facts, words, language), { ...waiting, notes }, words, language, `${url.pathname}${url.search}`, closed);
    const sent = new Headers(answered.headers);
    sent.delete('content-length');
    sent.delete('etag');
    sent.set('cache-control', 'private, no-store');
    return new Response(withBar(await answered.text(), bar), { status: answered.status, headers: sent });
  }

  /**
   * Me → API keys (ADR 0101 d2): each person makes and removes their own; the
   * owner sees everyone's and may remove any. The secret is in the answer
   * that makes it, and nowhere after. The sites whose pages may call the API
   * from a browser are the owner's to set (d4).
   */
  async function keysApi(request: Request, url: URL, me: User, address = ''): Promise<Response> {
    if (!people) return json({ error: 'keys are for a served admin, with accounts' }, 404);
    const owner = me.role === 'owner';
    if (url.pathname === '/api/keys/origins') {
      if (request.method === 'GET') return json({ origins: await store.apiOrigins(), preview: await store.apiPreviewUrl(), limits: await store.apiLimits(), defaults: DEFAULT_LIMITS });
      if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      // The front end's preview address (ADR 0104 d3), checked first: a wrong one changes nothing.
      const preview = 'preview' in body ? await store.setApiPreviewUrl(body.preview) : await store.apiPreviewUrl();
      // How often the API may be called (ADR 0140 d4): kept within bounds; left out, as it was.
      const limits = 'limits' in body ? await store.setApiLimits(body.limits) : await store.apiLimits();
      limitsRead = null;
      return json({ origins: await store.setApiOrigins(body.origins), preview, limits, defaults: DEFAULT_LIMITS });
    }
    const listed = async () => {
      const keys = await store.apiKeys(owner ? undefined : me.id);
      const users = new Map((await store.users()).map((u) => [u.id, u]));
      // As whom each acts (ADR 0108 d3): its person's role, or a contributor's when it sends for review (ADR 0101 d3).
      return {
        keys: keys.map((key) => {
          const person = users.get(key.userId);
          return { ...key, mine: key.userId === me.id, role: key.review ? 'contributor' : (person?.role ?? ''), ...(owner ? { person: person ? person.name || person.email : '' } : {}) };
        }),
      };
    };
    // A key of the person's own, or any, for the owner.
    const reachable = async (id: string) => {
      const key = await store.apiKey(id);
      return key && (owner || key.userId === me.id) ? key : null;
    };
    if (url.pathname === '/api/keys/pause' && request.method === 'POST') {
      // Paused or resumed (ADR 0108 d3): refused at once while paused; nothing else of it changes.
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const key = await reachable(String(body.id ?? ''));
      if (!key) return json({ error: 'no such key' }, 404);
      const paused = body.paused === true;
      await store.pauseApiKey(key.id, paused);
      await store.addActivity({ userId: me.id, who: me.name || me.email, action: paused ? 'key.paused' : 'key.resumed', target: key.name, via: '', address: address.slice(0, 64) }).catch(() => {});
      return json(await listed());
    }
    if (url.pathname === '/api/keys/activity' && request.method === 'GET') {
      // What a key did lately (ADR 0108 d3): its lines in the log, for its person or the owner. The address stays with People → Activity.
      const key = await reachable(url.searchParams.get('id') ?? '');
      if (!key) return json({ error: 'no such key' }, 404);
      const lines = await store.activity({ userId: key.userId, via: key.name, limit: Number(url.searchParams.get('limit') ?? 10) || 10 });
      return json({ activity: lines.map(({ address: _a, ...line }) => line) });
    }
    if (url.pathname !== '/api/keys') return json({ error: 'not found' }, 404);
    if (request.method === 'GET') return json(await listed());
    if (request.method === 'POST') {
      const made = await store.makeApiKey(me.id, await request.json().catch(() => ({})));
      return json({ secret: made.secret, key: made.key, ...(await listed()) });
    }
    if (request.method === 'DELETE') {
      if (!(await store.deleteApiKey(url.searchParams.get('id') ?? '', owner ? undefined : me.id))) return json({ error: 'no such key' }, 404);
      return json(await listed());
    }
    return json({ error: 'not found' }, 404);
  }

  /** The owner's webhooks (ADR 0102): sent what happens here, signed, sent again until taken. */
  const hooks = webhooks(siteStore, { fetch: options.webhookFetch, site: async () => (await store.site()).url || publicAddress || '', log: options.log });

  async function webhooksApi(request: Request, url: URL): Promise<Response> {
    const body = request.method === 'GET' || request.method === 'DELETE' ? {} : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
    const id = url.searchParams.get('id') ?? String(body.id ?? '');
    const listed = async () => ({ hooks: await Promise.all((await hooks.list()).map(async (hook) => ({ ...hook, deliveries: await hooks.deliveries(hook.id) }))), events: WEBHOOK_EVENTS });
    const route = `${request.method} ${url.pathname}`;
    switch (route) {
      case 'GET /api/webhooks':
        return json(await listed());
      case 'POST /api/webhooks': {
        const made = await hooks.make(body);
        return json({ secret: made.secret, hook: made.hook, ...(await listed()) });
      }
      case 'PUT /api/webhooks':
        await hooks.change(id, body);
        return json(await listed());
      case 'DELETE /api/webhooks':
        if (!(await hooks.remove(id))) return json({ error: 'no such webhook' }, 404);
        return json(await listed());
      case 'POST /api/webhooks/test': {
        // A ping, to this webhook only, whatever it listens to: the receiver is tried before anything real is sent.
        const [sent] = await hooks.queue({ name: 'ping', data: { webhook: id } }, id);
        if (!sent) return json({ error: 'no such webhook' }, 404);
        return json({ delivery: sent, ...(await listed()) });
      }
      case 'POST /api/webhooks/again':
        return json({ delivery: await hooks.again(id), ...(await listed()) });
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** The owner's numbers for the API's counts (ADR 0140 d4), read again every few seconds so another process's change reaches this one. */
  let limitsRead: { at: number; numbers: Promise<ApiLimitNumbers> } | null = null;

  function limitNumbers(): Promise<ApiLimitNumbers> {
    if (!limitsRead || Date.now() - limitsRead.at > 10_000) limitsRead = { at: Date.now(), numbers: store.apiLimits().catch(() => DEFAULT_LIMITS) };
    return limitsRead.numbers;
  }

  /**
   * The public API (ADR 0101), with what a browser on another site may do:
   * only the owner's sites are let in (d4), and a session cookie is never
   * read, so no page can act as someone signed in.
   */
  const v1 = apiV1({
    store,
    version: VERSION,
    accounts: people !== null,
    // A preview token (ADR 0098 d3) opens that one draft through the API too, for a front end of the site's own (ADR 0104 d3).
    previewed: async (token) => readPreviewToken(await store.previewSecret(), token),
    draft: (request, url) => api(request, url, LOCAL_OWNER),
    // How often it may be called (ADR 0140), counted where the processes share their counts.
    limit: apiLimits(shared, { numbers: limitNumbers }).count,
    limited: (by) => METRICS.apiLimited(by),
    proposals: {
      of: proposed,
      link: proposalLink,
      inside: insideProposal,
      record: (request, url, me, key, run) => (people ? people.record(request, url, me, run, { via: key.id === 'session' ? '' : key.name }) : run()),
    },
    admin: async (request, url, me, key) => {
      if (notTheirs(request.method, url.pathname, me)) return json({ error: 'only the owner may do this' }, 403);
      // Written in the activity log (ADR 0106 d2), with the key's name when a program or an agent made it.
      const via = key && key.id !== 'session' ? key.name : '';
      return people ? people.record(request, url, me, () => api(request, url, me, via), { via }) : api(request, url, me, via);
    },
  });

  /**
   * The admin's own page calling the public API (ADR 0104 d1): no key, but the
   * session and the header only the admin's page sends, from the site's own
   * origin; on one's own computer, the token from the address. It acts as the
   * person, with every scope: their role, checked by the admin's calls, is
   * the limit. A key, when one is sent, is read instead; anything else is a
   * program or a page of another site, which only reads what is published.
   */
  async function adminSession(request: Request, origin: string | null, own: string): Promise<{ user: User; key: ApiKey } | Response | null> {
    if (request.headers.get('authorization')) return null;
    const asKey = (user: User): { user: User; key: ApiKey } => ({ user, key: { id: 'session', userId: user.id, name: 'the admin', scopes: [...SCOPES], review: false, createdAt: '', usedAt: '' } });
    if (people) {
      if (request.headers.get('x-uhlaka-request') !== '1') return null;
      if (origin && origin !== own) return json({ error: 'wrong origin' }, 403);
      // A change made with the session comes from the admin's own page, exactly (ADR 0106, amended 2026-12-18).
      if (changes(request.method) && !sameOrigin(request, [own])) return json({ error: 'wrong origin' }, 403);
      const user = await people.user(request);
      if (user && !hasSecondFactor(user) && (await store.secondFactorRequired())) return json({ error: 'this site requires two-factor sign-in or a passkey: set one up in Me first', secondFactor: true }, 403);
      return user ? asKey(user) : json({ error: 'sign in first', signIn: true }, 401);
    }
    const given = request.headers.get('x-uhlaka-token');
    if (given === null) return null;
    return sameToken(given, token) ? asKey(LOCAL_OWNER) : json({ error: 'no token' }, 401);
  }

  async function publicApi(request: Request, url: URL, ip: string): Promise<Response> {
    const origin = request.headers.get('origin');
    const own = people ? publicAddress : `http://${request.headers.get('host') ?? url.host}`;
    const origins = origin && origin !== own ? await store.apiOrigins() : [];
    const allowed = !origin || origin === own || origins.includes('*') || origins.includes(origin);
    const cors: Record<string, string> = origin && allowed && origin !== own ? { 'access-control-allow-origin': origin, vary: 'origin', 'access-control-expose-headers': 'etag, retry-after, ratelimit, ratelimit-policy' } : {};
    if (request.method === 'OPTIONS') {
      if (!allowed) return json({ error: 'this site\'s owner has not let pages of that site call its API' }, 403);
      return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, PUT, POST', 'access-control-allow-headers': 'authorization, content-type, if-none-match', 'access-control-max-age': '600' } });
    }
    if (!allowed) return json({ error: 'this site\'s owner has not let pages of that site call its API' }, 403);
    let response: Response;
    try {
      const session = await adminSession(request, origin, own);
      if (session instanceof Response) return session;
      // The admin's own page, working in a proposal, says which in a header (ADR 0166 d3).
      const within = session ? request.headers.get('x-uhlaka-proposal') : null;
      const handled = () => v1.handle(request, url, session ?? undefined, ip);
      response = session && within ? await insideProposal(within, session.user, {}, handled) : await handled();
    } catch (error) {
      response = json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  }

  /**
   * MCP over HTTP (ADR 0103 d2): an AI agent's messages, with a key, answered
   * by the public API's own calls as the key's person. Only POST, answered
   * with JSON: nothing is pushed to the agent, so no stream is kept open.
   * A page of another site is refused, whoever it lists (d2).
   */
  async function mcpHttp(request: Request, url: URL): Promise<Response> {
    const origin = request.headers.get('origin');
    if (origin && origin !== (people ? publicAddress : `http://${request.headers.get('host') ?? url.host}`)) return json({ error: 'wrong origin' }, 403);
    if (!people) return json({ error: 'MCP over the network is for a site served with accounts; on this computer, start: uhlaka mcp <site.db>' }, 404);
    if (request.method !== 'POST') return new Response(JSON.stringify({ error: 'MCP here is POST only' }), { status: 405, headers: { allow: 'POST', 'content-type': 'application/json; charset=utf-8' } });
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    const found = token ? await store.apiKeyUser(token) : null;
    if (!found) return new Response(JSON.stringify({ error: token ? 'this key is not one of the site\'s, or it was removed' : 'send a key: Authorization: Bearer uhk_… (made under Me → API keys)' }), { status: 401, headers: { 'www-authenticate': 'Bearer realm="uhlaka"', 'content-type': 'application/json; charset=utf-8' } });
    if (found.key.pausedAt) return json({ error: PAUSED }, 403);
    if (keyEnded(found.key)) return json({ error: ENDED }, 401);
    let message: unknown;
    try {
      message = await request.json();
    } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'not JSON' } }, 400);
    }
    const server = mcpServer({ version: VERSION, caller: { scopes: found.key.scopes, review: found.key.review }, call: (call) => {
        const asked = apiRequest(publicAddress, call);
        return v1.handle(asked, new URL(asked.url), found);
      },
    });
    const answered = await server.answer(message);
    return answered === null ? new Response(null, { status: 202 }) : json(answered);
  }

  return { barred, keysApi, hooks, webhooksApi, v1, publicApi, mcpHttp };
}

export type EditorPublicParts = ReturnType<typeof editorPublicParts>;
