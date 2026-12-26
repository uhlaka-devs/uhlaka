/**
 * Signing in to an admin that others can reach (ADR 0022).
 *
 * On someone's own computer the editor is opened with the key it printed, as
 * before. Served at a public address it has accounts: the first owner comes
 * from a link printed when it starts, everyone else from a link the owner
 * makes, and each signs in with an address and a password. A session is a
 * secret in a cookie the page's script cannot read, sent only to this site.
 */
import { createHash } from 'node:crypto';
import { agentName, describe } from './activity.ts';
import { proposalNow } from './proposals.ts';
import { NAME } from '../core/index.ts';
import { languages } from './languages.ts';
import { retellStart, startAs } from './start.ts';
import { hasNothingOwn, readyCards } from './ready-sites.ts';
import { looksLikeBackupCode, newBackupCodes, newTotpSecret, otpauthUri, totpStep } from './totp.ts';
import { throttle } from './throttle.ts';
import { localShared, type Shared } from './shared.ts';
import { cleanEmail, cleanRole, type LinkKind, passwordProblem, type Role, type Store, type User } from './store.ts';
import { type AssertionAnswer, creationOptions, newChallenge, type RegistrationAnswer, requestOptions, verifyAssertion, verifyRegistration } from './webauthn.ts';
import { textAtMost } from './read-at-most.ts';

/** The most a call anyone may make sends: a sign-in, a passkey's answer, a link's form. */
const OPEN_BODY_MAX = 65_536;
const OPEN_ROUTES = ['POST /api/session', 'DELETE /api/session', 'POST /api/session/passkey/options', 'POST /api/session/passkey', 'GET /api/setup', 'POST /api/setup', 'POST /api/link', 'POST /api/link/use'];

export const SESSION_COOKIE = `${NAME}_session`;
/**
 * Said beside the session, and nothing more: someone signed in to the admin
 * uses this browser. `SameSite=Lax`, so it comes along when they arrive by a
 * link from another site, which the session does not; it lets nobody in, and
 * only keeps outside services' scripts off their pages (ADR 0156 d4).
 */
export const INSIDER_COOKIE = `${NAME}_insider`;
/**
 * A browser that signed someone in (ADR 0108 d1): a random secret of its own,
 * only its hash kept, by person. Sent only to the admin's calls.
 */
export const BROWSER_COOKIE = `${NAME}_browser`;
/** 400 days: the most a browser keeps a cookie. */
const BROWSER_SECONDS = 400 * 86_400;
const SESSION_SECONDS = 30 * 86_400;
const SETUP_HOURS = 1;
/** The shortest setup code taken (ADR 0087 d3): one that can be guessed would give the site away. */
export const SETUP_CODE_MIN = 16;
const INVITE_HOURS = 72;
/** How long who a session signs in is kept where the processes share it, before the database is asked again. */
const SESSION_KEPT_MS = 60_000;
/** How long the code may be typed after the password (ADR 0105 d3), and an app's new secret waits for its first code (d2). */
const TICKET_MS = 5 * 60 * 1000;
const NEW_SECRET_MS = 15 * 60 * 1000;
/** How long a passkey's question waits for its answer (ADR 0106 d1). */
const CHALLENGE_MS = 5 * 60 * 1000;
const hashed = (value: string): string => createHash('sha256').update(value).digest('hex');

/** The admin's public address: https, or http on this machine for trying it out. Nothing after the host. */
export function cleanPublicAddress(value: string): string {
  try {
    const url = new URL(value);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return '';
    if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) return '';
    return url.origin;
  } catch {
    return '';
  }
}

export const cookieOf = (request: Request, name = SESSION_COOKIE): string => {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
};

/**
 * What only the owner may do. An editor writes and publishes pages, posts and
 * entries, and uploads images; an author and a contributor are kept to their
 * own entries by the server's other check (ADR 0055).
 */
export function ownerOnly(method: string, path: string): boolean {
  if (path.startsWith('/api/import') || path.startsWith('/api/export/') || (path === '/api/messages' || path === '/api/messages/file') || path.startsWith('/api/users') || path.startsWith('/api/backups') || path.startsWith('/api/visitors') || path.startsWith('/api/mail') || path === '/api/upload' || path === '/api/upload/test' || path === '/api/upload/storage-test' || path === '/api/upload/sites' || path.startsWith('/api/media/storage') || path.startsWith('/api/webhooks') || path.startsWith('/api/security') || path.startsWith('/api/closed') || path === '/api/proposals/accept' || path === '/api/proposals/refuse' || path === '/api/proposals/back' || path === '/api/languages' || path.startsWith('/api/site-draft') || (path.startsWith('/api/ready-sites') && method !== 'GET')) return true;
  return (path === '/api/style' || path === '/api/style/publish' || path === '/api/theme' || path === '/api/theme/publish' || path === '/api/site' || path === '/api/redirects' || path === '/api/redirects/import' || path === '/api/not-found' || path === '/api/forms' || path === '/api/performance' || path === '/api/keys/origins' || path.startsWith('/api/fonts')) && method !== 'GET';
}

/** What the admin may know about the person signed in. */
export const shown = (user: User): { id: string; email: string; name: string; role: Role; bio: string; picture: string; bar: boolean; twoFactor: boolean; passkeys: number } => ({
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role,
  bio: user.bio ?? '',
  picture: user.picture ?? '',
  bar: user.bar !== false,
  twoFactor: user.twoFactor === true,
  passkeys: user.passkeys ?? 0,
});

/** Whether someone has a second factor (ADR 0106 d4): a code from an app, or a passkey. */
export const hasSecondFactor = (user: User): boolean => user.twoFactor === true || (user.passkeys ?? 0) > 0;

/**
 * The calls someone may still make while the site requires a second factor
 * they do not have yet (ADR 0106 d4): setting one up, and signing out.
 */
export const allowedBeforeSecondFactor = (method: string, path: string): boolean =>
  path === '/api/me/two-factor' || path.startsWith('/api/me/two-factor/') || path === '/api/me/passkeys' || path === '/api/me/sessions' || path.startsWith('/api/me/sessions/') || (path === '/api/session' && method === 'DELETE');

/** Who the request came from, as a session and the activity log keep it. */
export interface Caller {
  address: string;
  agent: string;
  /** The browser's own secret, when it has one (ADR 0108 d1). */
  browser?: string;
}
export const callerOf = (request: Request, address = ''): Caller => ({ address: address.slice(0, 64), agent: agentName(request.headers.get('user-agent') ?? ''), browser: cookieOf(request, BROWSER_COOKIE) });

/** What the server does for the accounts beyond them: telling someone of a sign-in from a new browser (ADR 0108 d1). */
export interface AccountsOptions {
  newBrowser?: (user: User, caller: Caller, at: Date) => Promise<void>;
  /** The languages the community translates that this installation could download (ADR 0137 d4), offered on the first page. */
  offeredLanguages?: () => Promise<{ language: string; name: string; reviewed: number }[]>;
  /** Downloads one of them, before the site is set to it. */
  downloadLanguage?: (language: string) => Promise<void>;
  /** The code a one-click platform made for this site (ADR 0087 d3), asked on the first page while there is no owner. */
  setupCode?: string;
}

export function accounts(store: Store, publicAddress: string, shared: Shared = localShared(), options: AccountsOptions = {}) {
  const secure = publicAddress.startsWith('https:');
  /** The community's languages not here yet, or none while the list cannot be reached. */
  const offered = async () => {
    const have = new Set(languages().map((l) => l.language));
    return ((await options.offeredLanguages?.().catch(() => [])) ?? []).filter((l) => !have.has(l.language)).map((l) => ({ ...l, download: true }));
  };
  const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
  const cookie = (secret: string, seconds: number): string =>
    `${SESSION_COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  const insider = (seconds: number): string => `${INSIDER_COOKIE}=${seconds ? '1' : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  /** A line of the activity log (ADR 0106 d2). Never in the way: a log that cannot be written does not stop the work. */
  const log = async (user: User | null, action: string, target: string, caller: Caller, via = ''): Promise<void> => {
    await store.addActivity({ userId: user?.id ?? '', who: user ? user.name || user.email : '', action, target, via, address: caller.address }).catch(() => {});
  };
  const startSession = async (user: User, how: string, caller: Caller): Promise<Response> => {
    const at = new Date();
    const secret = await store.startSession(user.id, at, { how, agent: caller.agent, address: caller.address });
    await log(user, 'signed-in', how, caller);
    const response = json({ me: shown(user) });
    response.headers.append('set-cookie', cookie(secret, SESSION_SECONDS));
    response.headers.append('set-cookie', insider(SESSION_SECONDS));
    // The browser is remembered for this person (ADR 0108 d1). One they had not used, when they had used another, is told to them by email.
    const browser = /^[A-Za-z0-9_-]{43}$/.test(caller.browser ?? '') ? (caller.browser as string) : Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    try {
      const seen = await store.knownBrowser(user.id, browser, at);
      if (!seen.known && !seen.first) await options.newBrowser?.(user, caller, at);
    } catch {
      // Never in the way of signing in.
    }
    response.headers.append('set-cookie', `${BROWSER_COOKIE}=${browser}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${BROWSER_SECONDS}${secure ? '; Secure' : ''}`);
    return response;
  };
  /**
   * The password was right. With a second factor, no session yet (ADR 0105
   * d3, ADR 0106 d1): a ticket for five minutes, only its hash kept, and the
   * page asks for a code, or for one of the person's passkeys.
   */
  const signedIn = async (user: User, how: string, caller: Caller): Promise<Response> => {
    if (!hasSecondFactor(user)) return startSession(user, how, caller);
    const ticket = crypto.randomUUID();
    await shared.set(`2fa-ticket:${hashed(ticket)}`, user.id, TICKET_MS);
    return json({ twoFactor: true, ticket, code: user.twoFactor === true, passkey: (user.passkeys ?? 0) > 0 });
  };
  const rpId = new URL(publicAddress).hostname;
  const required = (): Promise<boolean> => store.secondFactorRequired();

  /** Whether a code from someone's app, or one of their backup codes, is right; each is taken once (d1, d2). */
  const codeIsRight = async (user: User, typed: string): Promise<boolean> => {
    const kept = await store.twoFactor(user.id);
    if (!kept) return false;
    const step = totpStep(kept.secret, typed);
    if (step !== null) return store.useTwoFactorStep(user.id, step);
    return looksLikeBackupCode(typed) && store.useBackupCode(user.id, typed);
  };
  /** A code asked of someone signed in (turning it off, new backup codes): wrong ones counted with their wrong passwords. */
  const checkCode = async (user: User, typed: string, from: string): Promise<Response | null> => {
    if (await tooMany(user.email, from)) return json({ error: 'too many wrong codes; wait a quarter of an hour' }, 429);
    if (await codeIsRight(user, typed)) return null;
    await failed(user.email, from);
    return json({ error: 'that code is not right' }, 400);
  };
  const linkUrl = (secret: string): string => `${publicAddress}/admin/#link=${secret}`;
  const hasOwner = async (): Promise<boolean> => (await store.users()).some((u) => u.role === 'owner' && u.active);

  /** The setup code (ADR 0087 d3), or '' when none was given or it is too short to be safe. */
  const setupCode = (options.setupCode ?? '').trim().length >= SETUP_CODE_MIN ? (options.setupCode ?? '').trim() : '';
  /** Once the site has had an owner the code is not looked at again by this process: asked at each request before that. */
  let owned = false;
  const asksCode = async (): Promise<boolean> => {
    if (!setupCode || owned) return false;
    owned = await hasOwner();
    return !owned;
  };

  // Wrong passwords, codes and passkeys are counted where the site's processes share them (ADR 0044 d4), by hashes:
  // for one account from one place, and from one place for all (ADR 0106, amended 2026-12-18). Nobody can lock another out.
  const tries = throttle(shared, 'tries');
  const tooMany = (email: string, from: string): Promise<boolean> => tries.blocked(email, from);
  const failed = (email: string, from: string): Promise<void> => tries.failed(email, from);
  const forgetTries = (email: string, from: string): Promise<void> => tries.clear(email, from);

  /**
   * Who a session signs in is kept for a minute under the people's generation:
   * signing out, a link used and any change to the people start a new one, so
   * nothing kept outlives what it was made from.
   */
  const generation = async (): Promise<string> => (await shared.get('people:generation')) ?? '0';
  const changed = async (): Promise<void> => shared.set('people:generation', crypto.randomUUID(), SESSION_SECONDS * 1000);
  const sessionUser = async (secret: string): Promise<User | null> => {
    if (!secret) return null;
    const key = `session:${await generation()}:${hashed(secret)}`;
    const kept = await shared.get(key);
    if (kept !== null) return JSON.parse(kept) as User;
    const user = await store.sessionUser(secret);
    if (user) {
      await shared.set(key, JSON.stringify(user), SESSION_KEPT_MS);
      // When it was last used, for the person's list of sessions (ADR 0106 d3): to the minute, as this is asked again.
      await store.sessionSeen(secret).catch(() => {});
    }
    return user;
  };

  return {
    /** A link for the first owner, while the site has none; printed when the server starts. */
    /**
     * The link that makes the first owner. `given` is a secret the installer
     * chose and kept (ADR 0116 d9): every isolate of a Worker gives the same
     * link, rather than each making one that undoes the others'.
     */
    async setupLink(given = ''): Promise<string> {
      if (await hasOwner()) return '';
      if (given) return linkUrl(await store.keepLink('setup', '', given, SETUP_HOURS));
      return linkUrl(await store.makeLink('setup', '', SETUP_HOURS));
    },

    /** Whether the first page is opened with the platform's setup code (ADR 0087 d3): one was given, and nobody owns the site yet. */
    asksCode,

    /** Ends the request's session, from the admin bar's form (ADR 0075): what to set so the browser forgets it. */
    async signOut(request: Request, address = ''): Promise<string[]> {
      const secret = cookieOf(request);
      if (secret) {
        const user = await sessionUser(secret);
        if (user) await log(user, 'signed-out', '', callerOf(request, address));
        await store.endSession(secret);
        await changed();
      }
      return [cookie('', 0), insider(0)];
    },

    /** The person a request's session signs in, or null. */
    user: (request: Request): Promise<User | null> => sessionUser(cookieOf(request)),

    /** The calls anyone may make: signing in and out, and a link's form. Null when the path is not one of them. */
    async open(request: Request, url: URL, address = ''): Promise<Response | null> {
      const caller = callerOf(request, address);
      const route = `${request.method} ${url.pathname}`;
      // Only its own calls' bodies are read: a body is read once, and the rest are for the admin's calls.
      if (!OPEN_ROUTES.includes(route)) return null;
      // Read before anyone is signed in: held to a size, a body sent in chunks too.
      const sent = request.method === 'POST' ? await textAtMost(request, OPEN_BODY_MAX) : '';
      if (sent === null) return json({ error: 'too large' }, 413);
      const body = (() => {
        try {
          const parsed: unknown = sent ? JSON.parse(sent) : {};
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
        } catch {
          return {};
        }
      })();
      const text = (key: string): string => (typeof body[key] === 'string' ? (body[key] as string) : '');
      switch (route) {
        case 'POST /api/session': {
          if (text('ticket')) {
            // The second step (ADR 0105 d3): the ticket from the password, and a code.
            const key = `2fa-ticket:${hashed(text('ticket'))}`;
            const id = await shared.get(key);
            const user = id ? await store.user(id) : null;
            if (!user?.active) return json({ error: 'that took too long; sign in again', signIn: true }, 401);
            if (!hasSecondFactor(user)) {
              await shared.del(key);
              return startSession(user, 'password', caller);
            }
            if (await tooMany(user.email, caller.address)) {
              await shared.del(key);
              return json({ error: 'too many wrong codes; wait a quarter of an hour', signIn: true }, 429);
            }
            if (!(await codeIsRight(user, text('code')))) {
              await failed(user.email, caller.address);
              await log(user, 'sign-in-failed', 'code', caller);
              return json({ error: 'that code is not right', twoFactor: true }, 401);
            }
            await shared.del(key);
            await forgetTries(user.email, caller.address);
            return startSession(user, 'code', caller);
          }
          const email = text('email').trim().toLowerCase();
          if (await tooMany(email, caller.address)) return json({ error: 'too many wrong passwords; wait a quarter of an hour', signIn: true }, 429);
          const user = await store.checkPassword(email, text('password'));
          if (!user) {
            await failed(email, caller.address);
            // Written only for an address that has an account here: what a stranger types is not kept.
            const known = (await store.users()).find((u) => u.email === email);
            if (known) await log(known, 'sign-in-failed', 'password', caller);
            return json({ error: 'that address and password do not match', signIn: true }, 401);
          }
          // With a second factor, the wrong tries are forgotten only once it is right too.
          if (!hasSecondFactor(user)) await forgetTries(email, caller.address);
          return signedIn(user, 'password', caller);
        }
        case 'DELETE /api/session': {
          const user = await sessionUser(cookieOf(request));
          if (user) await log(user, 'signed-out', '', caller);
          await store.endSession(cookieOf(request));
          await changed();
          const out = json({ signedOut: true });
          for (const line of [cookie('', 0), insider(0)]) out.headers.append('set-cookie', line);
          return out;
        }
        case 'POST /api/session/passkey/options': {
          // A passkey's question (ADR 0106 d1): alone, any passkey of this site's, with the fingerprint, face or PIN;
          // after a password, one of that person's.
          let userId = '';
          if (text('ticket')) {
            userId = (await shared.get(`2fa-ticket:${hashed(text('ticket'))}`)) ?? '';
            if (!userId) return json({ error: 'that took too long; sign in again', signIn: true }, 401);
          }
          const challenge = newChallenge();
          await shared.set(`passkey-sign:${challenge}`, userId || '-', CHALLENGE_MS);
          const allow = userId ? await store.passkeys(userId) : [];
          return json({ options: requestOptions(rpId, challenge, allow, userId ? 'preferred' : 'required') });
        }
        case 'POST /api/session/passkey':
          return this.passkeySignIn(body.response as AssertionAnswer, text('ticket'), caller);
        case 'GET /api/setup':
          return json({ code: await asksCode() });
        case 'POST /api/setup': {
          // The setup code (ADR 0087 d3) opens the first page as the link in the logs does, and leaves that link working.
          if (!(await asksCode())) return json({ error: 'this site has an owner already; sign in' }, 410);
          if (await tooMany('setup-code', caller.address)) return json({ error: 'too many wrong codes; wait a quarter of an hour' }, 429);
          if (hashed(text('code').trim()) !== hashed(setupCode)) {
            await failed('setup-code', caller.address);
            return json({ error: 'that code is not right' }, 400);
          }
          await forgetTries('setup-code', caller.address);
          return json({ secret: await store.keepLink('setup', '', newChallenge(), SETUP_HOURS) });
        }
        case 'POST /api/link': {
          const link = await store.link(text('secret'));
          if (!link || (link.kind === 'setup' && (await hasOwner()))) return json({ error: 'this link has been used or has run out' }, 410);
          if (link.kind !== 'setup') return json({ kind: link.kind, email: link.user?.email ?? '', name: link.user?.name ?? '' });
          // The first page of a new site (ADR 0048 d4): its name and language are chosen here, with the owner's account.
          const site = await store.site();
          return json({ kind: link.kind, email: '', name: '', site: { name: site.name, language: site.adminLanguage || site.language }, languages: [...languages().map((l) => ({ language: l.language, name: l.name, reviewed: l.reviewed })), ...(await offered())], ready: (await hasNothingOwn(store)) ? await readyCards(store, site.adminLanguage || site.language) : [] });
        }
        default: {
          // POST /api/link/use, the last of OPEN_ROUTES.
          const link = await store.link(text('secret'));
          if (!link) return json({ error: 'this link has been used or has run out' }, 410);
          return this.useLink(link.kind, link.user, text('secret'), text('name'), text('email'), text('password'), { siteName: text('siteName'), language: text('language'), ready: text('ready') }, caller);
        }
      }
    },

    async useLink(kind: LinkKind, user: User | null, secret: string, name: string, email: string, password: string, first: { siteName?: string; language?: string; ready?: string } = {}, caller: Caller = { address: '', agent: '' }): Promise<Response> {
      // What was typed is checked before the link is spent, so a short password can be tried again.
      const siteName = (first.siteName ?? '').trim().slice(0, 120);
      // A language of the community's list is downloaded first (ADR 0137 d4); the first page is the owner's.
      if (kind === 'setup' && first.language && !languages().some((l) => l.language === first.language) && (await offered()).some((l) => l.language === first.language))
        await options.downloadLanguage?.(first.language).catch(() => undefined);
      const language = first.language && languages().some((l) => l.language === first.language) ? first.language : '';
      const problem =
        passwordProblem(password) ||
        (kind === 'setup' && !cleanEmail(email) ? 'that is not an email address' : '') ||
        (kind === 'setup' && first.language !== undefined && first.language !== '' && !language ? 'that language is not one this program has' : '');
      if (problem) return json({ error: problem }, 400);
      if (kind === 'setup' ? await hasOwner() : !user) return json({ error: 'this link has been used or has run out' }, 410);
      // Spending it is the database's one answer: two requests with the same link do not both get in.
      if (!(await store.link(secret, true))) return json({ error: 'this link has been used or has run out' }, 410);
      let who: User;
      if (kind === 'setup') {
        who = await store.addUser({ email, name, role: 'owner', password });
        // The site's name and language, as the first page asked (ADR 0048 d4); left as they were when not given.
        if (siteName || language) {
          const site = await store.site();
          await store.setSite({ ...site, ...(siteName ? { name: siteName } : {}), ...(language ? { language, adminLanguage: language } : {}) });
          // The sample pages, made before in English, are told again in the language chosen while nobody has changed them.
          if (language) await retellStart(store, language);
        }
        // What the site is for (ADR 0123 q2): a ready-made site, or an empty home page, in place of the sample pages nobody has changed.
        if (first.ready) await startAs(store, first.ready).catch(() => undefined);
      }
      else {
        await store.setPassword((user as User).id, password, kind === 'invite' ? name : undefined);
        // A password set again by a link: whoever had it may have made keys too, so each key is paused until its person resumes it (ADR 0108 d3).
        if (kind === 'reset') for (const key of await store.apiKeys((user as User).id)) if (!key.pausedAt) await store.pauseApiKey(key.id, true);
        who = (await store.user((user as User).id)) as User;
      }
      await changed();
      return signedIn(who, 'link', caller);
    },

    /**
     * Signing in with a passkey (ADR 0106 d1): the answer to a question this
     * server asked in the last five minutes, used once, signed by a passkey
     * kept here. With a ticket, it is the second step after a password, and
     * the passkey must be that person's.
     */
    async passkeySignIn(answer: AssertionAnswer | undefined, ticket: string, caller: Caller): Promise<Response> {
      if (!answer || typeof answer !== 'object' || typeof answer.id !== 'string' || typeof answer.clientDataJSON !== 'string') return json({ error: 'that is not a passkey\'s answer' }, 400);
      let challenge = '';
      try {
        challenge = String((JSON.parse(Buffer.from(answer.clientDataJSON, 'base64url').toString()) as { challenge?: unknown }).challenge ?? '').replace(/=+$/, '');
      } catch {
        return json({ error: 'that is not a passkey\'s answer' }, 400);
      }
      // Read and forgotten in one step: of two answers to one question at once, only one goes on (a synced passkey's count stays 0).
      const asked = challenge ? await shared.take(`passkey-sign:${challenge}`) : null;
      if (!asked) return json({ error: 'that took too long; try again' }, 400);
      const ticketKey = ticket ? `2fa-ticket:${hashed(ticket)}` : '';
      const ticketUser = ticketKey ? await shared.get(ticketKey) : null;
      if (ticket && (!ticketUser || ticketUser !== asked)) return json({ error: 'that took too long; sign in again', signIn: true }, 401);
      if (!ticket && asked !== '-') return json({ error: 'that took too long; try again' }, 400);
      const kept = await store.passkey(answer.id.replace(/=+$/, ''));
      const user = kept ? await store.user(kept.userId) : null;
      if (!kept || !user?.active || (ticketUser && kept.userId !== ticketUser)) return json({ error: 'this passkey is not one of this site\'s; sign in with your password' }, 401);
      if (await tooMany(user.email, caller.address)) return json({ error: 'too many wrong tries; wait a quarter of an hour', signIn: true }, 429);
      try {
        const count = verifyAssertion(answer, { challenge, origin: publicAddress, rpId, userVerified: !ticket }, kept);
        await store.passkeyUsed(kept.id, count);
      } catch (error) {
        await failed(user.email, caller.address);
        await log(user, 'sign-in-failed', 'passkey', caller);
        return json({ error: error instanceof Error ? error.message : String(error) }, 401);
      }
      if (ticketKey) await shared.del(ticketKey);
      await forgetTries(user.email, caller.address);
      return startSession(user, 'passkey', caller);
    },

    /**
     * Whether a link is the first owner's, still open: the first page may then
     * import a site instead of starting one (ADR 0086 d10).
     */
    async setupOpen(secret: string): Promise<boolean> {
      const link = secret ? await store.link(secret) : null;
      return link?.kind === 'setup' && !(await hasOwner());
    },

    /**
     * After a site was imported on the first page (ADR 0086 d10). A site that
     * came with its owner spends the link, and signs in who gave the old
     * installation's owner sign-in; a site that came without one (made on a
     * computer, where nobody signs in) keeps the link, and the page goes on to
     * make the owner's account, its name and language already the site's.
     */
    async afterImport(secret: string, signIn: { email: string; password: string } | null): Promise<Response> {
      const site = await store.site();
      const about = { imported: true, site: { name: site.name, language: site.adminLanguage || site.language } };
      if (!(await hasOwner())) return json({ ...about, owner: false });
      await store.link(secret, true);
      await changed();
      const who = signIn ? await store.checkPassword(signIn.email.toLowerCase(), signIn.password) : null;
      if (who?.role === 'owner' && who.active && !hasSecondFactor(who)) {
        const out = json({ ...about, owner: true, me: shown(who) });
        for (const line of [cookie(await store.startSession(who.id, new Date(), { how: 'import' }), SESSION_SECONDS), insider(SESSION_SECONDS)]) out.headers.append('set-cookie', line);
        return out;
      }
      return json({ ...about, owner: true });
    },

    /** Who a session signs in is asked of the database again: a name changed shows at once. */
    changed,

    /**
     * Me → Two-factor (ADR 0105 d2), for the person signed in:
     * GET whether it is on and how many backup codes are left; POST a new
     * secret to show; PUT the first code, which turns it on; POST `off` and
     * `codes`, each with a code.
     */
    async twoFactor(request: Request, url: URL, me: User, address = ''): Promise<Response> {
      const caller = callerOf(request, address);
      const body = request.method === 'POST' || request.method === 'PUT' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
      const code = typeof body.code === 'string' ? body.code : '';
      const pending = `2fa-new:${me.id}`;
      const status = async (extra: Record<string, unknown> = {}) => {
        const now = (await store.user(me.id)) as User;
        return json({ on: now.twoFactor === true, codesLeft: now.twoFactor ? await store.backupCodesLeft(me.id) : 0, me: shown(now), ...extra });
      };
      const newCodes = async (): Promise<string[]> => {
        const codes = newBackupCodes();
        await store.setBackupCodes(me.id, codes);
        return codes;
      };
      const route = `${request.method} ${url.pathname}`;
      if (route === 'GET /api/me/two-factor') return status();
      if (route === 'POST /api/me/two-factor') {
        if (me.twoFactor) return json({ error: 'two-factor is already on' }, 400);
        const secret = newTotpSecret();
        await shared.set(pending, secret, NEW_SECRET_MS);
        const site = await store.site();
        return json({ secret, uri: otpauthUri(site.name || new URL(publicAddress).host, me.email, secret) });
      }
      if (route === 'PUT /api/me/two-factor') {
        if (me.twoFactor) return json({ error: 'two-factor is already on' }, 400);
        const secret = await shared.get(pending);
        if (!secret) return json({ error: 'that took too long; start again' }, 400);
        if (await tooMany(me.email, caller.address)) return json({ error: 'too many wrong codes; wait a quarter of an hour' }, 429);
        const step = totpStep(secret, code);
        if (step === null) {
          await failed(me.email, caller.address);
          return json({ error: 'that code is not right; type the one the app shows now' }, 400);
        }
        const codes = newBackupCodes();
        await store.setTwoFactor(me.id, secret, step, codes);
        await shared.del(pending);
        // Signed out everywhere else (d2): a session someone else had does not keep them in.
        await store.endOtherSessions(me.id, cookieOf(request));
        await changed();
        await log(me, 'two-factor.on', '', caller);
        return status({ backupCodes: codes });
      }
      if (route === 'POST /api/me/two-factor/off' || route === 'POST /api/me/two-factor/codes') {
        if (!me.twoFactor) return json({ error: 'two-factor is not on' }, 400);
        const off = !url.pathname.endsWith('/codes');
        // A site that requires a second factor keeps the last one (ADR 0106 d4).
        if (off && !me.passkeys && (await required())) return json({ error: 'this site requires a second factor: add a passkey before you turn this off' }, 400);
        const refused = await checkCode(me, code, caller.address);
        if (refused) return refused;
        if (!off) {
          await log(me, 'two-factor.codes', '', caller);
          return status({ backupCodes: await newCodes() });
        }
        await store.deleteTwoFactor(me.id);
        await changed();
        await log(me, 'two-factor.off', '', caller);
        return status();
      }
      return json({ error: 'not found' }, 404);
    },

    /**
     * Me → Passkeys (ADR 0106 d1): GET one's passkeys; POST the question for
     * a new one; PUT its answer and a name, which keeps it; DELETE one.
     */
    async passkeys(request: Request, url: URL, me: User, address = ''): Promise<Response> {
      const caller = callerOf(request, address);
      const body = request.method === 'POST' || request.method === 'PUT' || request.method === 'DELETE' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
      // Adding or removing one asks for the password again: a browser left signed in does not give a lasting way in.
      const confirmed = async (): Promise<Response | null> => {
        if (await tooMany(me.email, caller.address)) return json({ error: 'too many wrong passwords; wait a quarter of an hour' }, 429);
        if (typeof body.password === 'string' && (await store.checkPassword(me.email, body.password))) return null;
        await failed(me.email, caller.address);
        return json({ error: 'type your password to confirm it is you', password: true }, 403);
      };
      const listed = async (extra: Record<string, unknown> = {}) => {
        const now = (await store.user(me.id)) as User;
        const keys = await store.passkeys(me.id);
        return json({ passkeys: keys.map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt, usedAt: k.usedAt })), me: shown(now), ...extra });
      };
      const pending = `passkey-new:${me.id}`;
      switch (request.method) {
        case 'GET':
          return listed();
        case 'POST': {
          const refused = await confirmed();
          if (refused) return refused;
          const challenge = newChallenge();
          await shared.set(pending, challenge, CHALLENGE_MS);
          const site = await store.site();
          return json({ options: creationOptions({ id: rpId, name: site.name || rpId }, me, challenge, await store.passkeys(me.id)) });
        }
        case 'PUT': {
          const challenge = await shared.take(pending);
          if (!challenge) return json({ error: 'that took too long; start again' }, 400);
          let made: ReturnType<typeof verifyRegistration>;
          try {
            made = verifyRegistration(body.response as RegistrationAnswer, { challenge, origin: publicAddress, rpId });
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : String(error) }, 400);
          }
          const name = typeof body.name === 'string' && body.name.trim() ? body.name : callerOf(request).agent || 'Passkey';
          await store.addPasskey(me.id, { ...made, name });
          await changed();
          await log(me, 'passkey.added', name.trim().slice(0, 80), caller);
          return listed();
        }
        case 'DELETE': {
          const refused = await confirmed();
          if (refused) return refused;
          const id = url.searchParams.get('id') ?? '';
          const keys = await store.passkeys(me.id);
          const gone = keys.find((k) => k.id === id);
          if (!gone) return json({ error: 'you have no such passkey' }, 404);
          if (keys.length === 1 && !me.twoFactor && (await required())) return json({ error: 'this site requires a second factor: turn on codes from an app, or add another passkey, before you remove this one' }, 400);
          await store.removePasskey(me.id, id);
          await changed();
          await log(me, 'passkey.removed', gone.name, caller);
          return listed();
        }
        default:
          return json({ error: 'not found' }, 404);
      }
    },

    /**
     * Me → Sessions (ADR 0106 d3): GET where one is signed in; DELETE one by
     * its id; POST `/api/me/sessions/others` signs out everywhere else.
     */
    async sessions(request: Request, url: URL, me: User, address = ''): Promise<Response> {
      const caller = callerOf(request, address);
      const own = store.sessionId(cookieOf(request));
      const listed = async (extra: Record<string, unknown> = {}) => json({ sessions: (await store.sessions(me.id)).map(({ expiresAt: _e, ...s }) => ({ ...s, current: s.id === own })), ...extra });
      const route = `${request.method} ${url.pathname}`;
      if (route === 'GET /api/me/sessions') return listed();
      if (route === 'POST /api/me/sessions/others') {
        const ended = await store.endOtherSessions(me.id, cookieOf(request));
        await changed();
        await log(me, 'sessions.ended', String(ended), caller);
        return listed({ ended });
      }
      if (route === 'DELETE /api/me/sessions') {
        const id = url.searchParams.get('id') ?? '';
        if (id === own) return json({ error: 'to end this one, sign out' }, 400);
        if (!(await store.endSessionById(me.id, id))) return json({ error: 'you have no such session' }, 404);
        await changed();
        await log(me, 'sessions.ended', '1', caller);
        return listed({ ended: 1 });
      }
      return json({ error: 'not found' }, 404);
    },

    /**
     * A change made through the admin's calls or the public API, written in
     * the activity log once it succeeded (ADR 0106 d2). `via` is the key's
     * name when a program or an agent made it.
     */
    async record(request: Request, url: URL, me: User, run: () => Promise<Response>, options: { address?: string; via?: string } = {}): Promise<Response> {
      if (request.method === 'GET' || request.method === 'HEAD') return run();
      let body: Record<string, unknown> | null = null;
      if ((request.headers.get('content-type') ?? '').includes('json')) {
        const read = await request.clone().json().catch(() => null);
        body = read && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : null;
      }
      const did = describe(request.method, url, body);
      // Work inside a proposal is said of the proposal: nothing of the site changed (ADR 0166). Named before it runs, for it may be deleting it.
      const within = proposalNow();
      const named = within ? within.title : did?.action.startsWith('proposal.') && did.target ? ((await store.proposal(did.target))?.title ?? did.target) : did?.target;
      const response = await run();
      if (response.status < 400) {
        const what = did && (within ? { action: 'proposal.saved', target: named ?? '' } : { ...did, target: named ?? '' });
        if (what) await log(me, what.action, what.target, callerOf(request, options.address), options.via ?? '');
      }
      return response;
    },

    /** The owner's calls about people: who has an account, inviting, links, roles, removing. Each change starts a new generation of sessions kept. */
    async people(request: Request, url: URL, me: User, address = ''): Promise<Response> {
      const answer = await people(request, url, me, callerOf(request, address));
      if (request.method !== 'GET') await changed();
      return answer;
    },
  };

  async function people(request: Request, url: URL, me: User, caller: Caller): Promise<Response> {
    const body = request.method === 'POST' || request.method === 'PUT' ? ((await request.json()) as Record<string, unknown>) : {};
    const listed = async () => ({ users: await store.users(), me: shown(me), secondFactorRequired: await required() });
    if (url.pathname === '/api/users/activity' && request.method === 'GET') {
      // The activity log (ADR 0106 d2), for the owner: everyone's, or one person's, a page at a time.
      const q = url.searchParams;
      return json({ activity: await store.activity({ userId: q.get('user') ?? '', before: q.get('before') ?? '', limit: Number(q.get('limit') ?? 50) || 50 }) });
    }
    if (url.pathname === '/api/users/second-factor' && request.method === 'PUT') {
      // Everyone must have a second factor (ADR 0106 d4); the owner who turns it on has one already.
      const on = body.on === true;
      if (on && !hasSecondFactor((await store.user(me.id)) as User)) return json({ error: 'turn on two-factor sign-in or add a passkey for yourself first, in Me' }, 400);
      await store.setSecondFactorRequired(on);
      await log(me, on ? 'second-factor.required' : 'second-factor.optional', '', caller);
      return json(await listed());
    }
    if (url.pathname === '/api/users/sign-out' && request.method === 'POST') {
      // Someone signed out everywhere (ADR 0106 d3): a lost laptop, someone leaving.
      const user = await store.user(String(body.id ?? ''));
      if (!user) return json({ error: 'nobody has that account' }, 404);
      if (user.id === me.id) return json({ error: 'sign yourself out elsewhere in Me' }, 400);
      const ended = await store.endAllSessions(user.id);
      await log(me, 'sessions.ended', `${user.name || user.email}: ${ended}`, caller);
      return json({ ended, ...(await listed()) });
    }
    if (url.pathname === '/api/users/link' && request.method === 'POST') {
      const user = await store.user(String(body.id ?? ''));
      if (!user) return json({ error: 'nobody has that account' }, 404);
      return json({ link: linkUrl(await store.makeLink(user.active ? 'reset' : 'invite', user.id, INVITE_HOURS)), ...(await listed()) });
    }
    if (url.pathname === '/api/users/two-factor/off' && request.method === 'POST') {
      // For someone who lost their phone and their codes (ADR 0105 d4); one's own is turned off with a code, in Me.
      const user = await store.user(String(body.id ?? ''));
      if (!user) return json({ error: 'nobody has that account' }, 404);
      if (user.id === me.id) return json({ error: 'turn your own off in Me, with a code' }, 400);
      // Their passkeys go too (ADR 0106 d1): a lost phone may hold both.
      await store.deleteTwoFactor(user.id);
      for (const key of await store.passkeys(user.id)) await store.removePasskey(user.id, key.id);
      await log(me, 'two-factor.off', user.name || user.email, caller);
      return json(await listed());
    }
    if (url.pathname !== '/api/users') return json({ error: 'not found' }, 404);
    switch (request.method) {
      case 'GET':
        return json(await listed());
      case 'POST': {
        const user = await store.addUser({ email: String(body.email ?? ''), role: cleanRole(body.role) });
        return json({ link: linkUrl(await store.makeLink('invite', user.id, INVITE_HOURS)), ...(await listed()) });
      }
      case 'PUT':
        await store.setRole(String(body.id ?? ''), cleanRole(body.role));
        return json(await listed());
      case 'DELETE':
        // What they wrote passes to the owner removing them, or to whom the owner chose (ADR 0055 d5).
        await store.removeUser(url.searchParams.get('id') ?? '', url.searchParams.get('to') || me.id);
        return json(await listed());
      default:
        return json({ error: 'not found' }, 404);
    }
  }
}
