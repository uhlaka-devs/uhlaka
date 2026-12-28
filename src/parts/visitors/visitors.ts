/**
 * Visitor accounts (ADR 0064 d1, d2, d5, d6): apart from the admin's people,
 * in tables, a cookie and pages of their own. Loaded only once the owner has
 * turned them on (`visitor-gate.ts`, ADR 0060 d3).
 *
 * A password is kept as its hash (argon2id), a session and a one-time link as
 * the hash of their secret, and wrong passwords are counted where the site's
 * processes share them, as for the admin (ADR 0022). Mail waits in a queue the
 * site's clock sends, so no request waits for a mail server.
 */
import { createHash } from 'node:crypto';
import { type AccountSection, type Audience, initialOf, languageName, mayView, NAME, type Site } from '../../core/index.ts';
import { profilePicture } from '../../site/media-files.ts';
import { openMailQueue } from '../../site/mail-queue.ts';
import { sectionHtml } from '../../site/visitor-parts.ts';
import { normalizeTemplates, renderTemplate, siteMailer, type TemplateName } from '../../site/site-mail.ts';
import { cleanEmail, PASSWORD_MIN, publicId, type Database, type Store, type User } from '../../site/store.ts';
import { SITE_SCRIPT_PATH } from '../../site/site-script.ts';
import { type AssertionAnswer, creationOptions, newChallenge, type RegistrationAnswer, requestOptions, verifyAssertion, verifyRegistration } from '../../site/webauthn.ts';
import { type Notice, escape, framed, parts } from './pages.ts';
import { type AccountsLent, anyProvider, normalizeVisitorSettings, shownVisitorSettings, type VisitorDeps, type Visitors, type VisitorSettings } from './gate.ts';
import { appReady, PROVIDER_NAMES, providerLabel, type ProviderName, PROVIDERS } from './providers.ts';
/** The sign-in with a provider (ADR 0138 d5), loaded only when one is used (d10). */
const oidc = (): Promise<typeof import('./oidc.ts')> => import('./oidc.ts');
import { visitorSchema } from './schema.ts';
import { throttle } from '../../site/throttle.ts';
import { sameOrigin } from '../../site/same-origin.ts';
import { formAtMost, textAtMost } from '../../site/read-at-most.ts';
import { addressGroup } from '../../site/client-address.ts';

export const VISITOR_COOKIE = `${NAME}_visitor`;
const SESSION_DAYS = 30;
/** How long a link sent by e-mail lasts (ADR 0064 d1). */
const LINK_HOURS = 24;
/** An account whose address is not confirmed in this time is deleted (ADR 0064 d6). */
const UNCONFIRMED_DAYS = 7;
const PASSWORD_MAX = 200;
/**
 * Messages asked for one address from one place, from one place for all, and
 * for one address from everywhere, in an hour: enough for a person, too few to
 * fill someone's mailbox, and a stranger elsewhere does not use up theirs.
 */
const MAILS_PER_ADDRESS = 3;
const MAILS_PER_VISITOR = 10;
const MAILS_PER_ADDRESS_ALL = 10;
const HOUR = 3_600_000;
/** How long signing in, or a password or code typed again, lets a visitor change their passkeys and their address. */
const PROVE_MS = 10 * 60_000;
const proofKey = (secret: string): string => `visitor-proved:${hashed(secret)}`;
/** A picture as it comes, at most (ADR 0130): what a phone's photo weighs; it is kept far smaller. */
export const PICTURE_MAX = 5 * 1024 * 1024;
/** Pictures one visitor may send in an hour: enough to try a few, too few to keep the server busy. */
const PICTURES_PER_HOUR = 20;
/** A code by e-mail (ADR 0138 d3): how long it works, and the wrong tries that spend it. */
const CODE_MS = 10 * 60_000;
const CODE_TRIES = 5;
/** Codes one address may be sent in an hour: each one is an e-mail its owner sees, and five tries at most. */
const CODES_PER_ADDRESS = 10;
/** The cookie that ties a code to the browser that asked for it (ADR 0138 d3), only under /_/account. */
const CODE_COOKIE = `${NAME}_code`;
/** How long someone new who proved their address by a code has to give their name. */
const FINISH_MS = 30 * 60_000;
/** Eight digits, each as likely as the others. */
const newCode = (): string => {
  const one = new Uint32Array(1);
  do crypto.getRandomValues(one);
  while ((one[0] as number) >= 4_200_000_000);
  return String((one[0] as number) % 100_000_000).padStart(8, '0');
};
/** Passkeys one visitor may keep (ADR 0138 d4), and how long a question to their device lasts. */
const PASSKEYS_MAX = 10;
const PASSKEY_MS = 5 * 60_000;
/** A passkey kept for a visitor: only its public key (ADR 0138 d4). */
interface VisitorPasskey {
  id: string;
  name: string;
  publicKey: string;
  alg: number;
  signCount: number;
  transports: string[];
  createdAt: string;
  usedAt: string | null;
}
/** How long a visitor may stay at a provider (ADR 0138 d5), and the cookie that ties its answer to this browser, only under /_/account/with. */
const PROVIDER_MS = 10 * 60_000;
const PROVIDER_COOKIE = `${NAME}_with`;
/** Someone a provider named, waiting for a code or their name (ADR 0138 d6). */
interface Pending {
  provider: ProviderName;
  subject: string;
  name: string;
}
const isProvider = (value: string): value is ProviderName => (PROVIDERS as readonly string[]).includes(value);
/** Messages extensions may send one visitor in an hour (ADR 0064 d7). */
const LENT_MAILS_PER_VISITOR = 10;

const hashed = (value: string): string => createHash('sha256').update(value).digest('hex');
const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
let decoy: Promise<string> | null = null;
const checkHash = async (password: string, hash: string): Promise<boolean> => {
  const against = hash || (await (decoy ??= Bun.password.hash(newSecret(), { algorithm: 'argon2id' })));
  return password.length <= PASSWORD_MAX && (await Bun.password.verify(password, against)) && hash !== '';
};

/** A visitor, as the owner's Settings and the visitor's own data show them (ADR 0064 d6). */
export interface Visitor {
  id: string;
  email: string;
  name: string;
  language: string;
  createdAt: string;
  confirmedAt: string | null;
  lastAt: string | null;
  /** Invited by the owner, and not yet taken up. */
  invited: boolean;
  /** The member levels held, by id (ADR 0064 d3). */
  levels: string[];
}

type Row = Record<string, unknown>;
type LinkKind = 'confirm' | 'reset' | 'invite' | 'email';
const asVisitor = (row: Row): Visitor => ({
  id: String(row.id),
  email: String(row.email),
  name: String(row.name),
  language: String(row.language),
  createdAt: String(row.created_at),
  confirmedAt: row.confirmed_at ? String(row.confirmed_at) : null,
  lastAt: row.last_at ? String(row.last_at) : null,
  invited: !row.confirmed_at && !String(row.password),
  levels: [],
});

export async function openVisitors(store: Store, deps: VisitorDeps): Promise<Visitors> {
  const db: Database = store.database();
  await db.make(visitorSchema(db.kind));
  const { shared, log } = deps;
  const one = async (query: string, params: unknown[]): Promise<Row | null> => (await db.rows<Row>(query, params))[0] ?? null;

  // The accounts' rows.
  const levelsOf = async (id: string): Promise<string[]> => (await db.rows<Row>('SELECT level FROM visitor_levels WHERE visitor_id = ? ORDER BY level', [id])).map((r) => String(r.level));
  const withLevels = async (row: Row): Promise<Visitor & { password: string }> => ({ ...asVisitor(row), password: String(row.password), levels: await levelsOf(String(row.id)) });
  const byEmail = async (email: string): Promise<(Visitor & { password: string }) | null> => {
    const row = await one('SELECT * FROM visitors WHERE email = ?', [email]);
    return row ? withLevels(row) : null;
  };
  const byId = async (id: string): Promise<(Visitor & { password: string }) | null> => {
    const row = id ? await one('SELECT * FROM visitors WHERE id = ?', [id]) : null;
    return row ? withLevels(row) : null;
  };
  /**
   * What extensions are told of a member's levels (ADR 0064 d7): only of an
   * account whose address is confirmed, and only when something changed.
   */
  const changed = async (id: string, before: string[], after: string[]): Promise<void> => {
    const added = after.filter((l) => !before.includes(l));
    const removed = before.filter((l) => !after.includes(l));
    if (!added.length && !removed.length) return;
    if (!(await one('SELECT id FROM visitors WHERE id = ? AND confirmed_at IS NOT NULL', [id]))) return;
    store.tell('member.changed', { id, levels: after, added, removed });
  };
  /**
   * The levels a visitor holds, given and taken at once (ADR 0064 d3): only
   * levels the owner named. Told to extensions, unless the account is being
   * made, which tells its levels with it.
   */
  const setLevels = async (id: string, levels: string[], tell = true): Promise<string[]> => {
    const known = new Set(normalizeVisitorSettings(await store.visitorSettings()).levels.map((l) => l.id));
    const before = await levelsOf(id);
    await db.run('DELETE FROM visitor_levels WHERE visitor_id = ?', [id]);
    for (const level of new Set(levels)) if (known.has(level)) await db.run('INSERT INTO visitor_levels (visitor_id, level) VALUES (?, ?)', [id, level]);
    const after = await levelsOf(id);
    if (tell) await changed(id, before, after);
    return after;
  };
  /** A new account receives the level the owner chose for new accounts, if any; then extensions are told it was made. */
  const welcomed = async (id: string, how: 'password' | 'code' | ProviderName = 'password'): Promise<void> => {
    const { welcome } = normalizeVisitorSettings(await store.visitorSettings());
    if (welcome) await setLevels(id, [...(await levelsOf(id)), welcome], false);
    // How the account was made (ADR 0138 d9).
    store.tell('account.made', { id, levels: await levelsOf(id), how });
  };
  // The providers a visitor signs in with (ADR 0138 d5, d7): which, and since when; never a token.
  const identitiesOf = async (id: string): Promise<{ provider: ProviderName; subject: string; addedAt: string }[]> =>
    (await db.rows<Row>('SELECT provider, subject, added_at FROM visitor_identities WHERE visitor_id = ? ORDER BY added_at', [id]))
      .filter((r) => isProvider(String(r.provider)))
      .map((r) => ({ provider: String(r.provider) as ProviderName, subject: String(r.subject), addedAt: String(r.added_at) }));
  const identitiesShown = async (id: string): Promise<{ signsInWith?: { provider: string; addedAt: string }[] }> => {
    const linked = await identitiesOf(id);
    return linked.length ? { signsInWith: linked.map((l) => ({ provider: PROVIDER_NAMES[l.provider], addedAt: l.addedAt })) } : {};
  };
  /** Links a provider's person to an account, unless they are linked already (to it or another). */
  const linkIdentity = async (id: string, pending: Pending): Promise<boolean> => {
    if (await one('SELECT visitor_id FROM visitor_identities WHERE provider = ? AND subject = ?', [pending.provider, pending.subject])) return false;
    await db.run('INSERT INTO visitor_identities (provider, subject, visitor_id, added_at) VALUES (?, ?, ?, ?)', [pending.provider, pending.subject, id, new Date().toISOString()]);
    return true;
  };
  // Passkeys (ADR 0138 d4).
  const asPasskey = (row: Row): VisitorPasskey => ({
    id: String(row.credential),
    name: String(row.label),
    publicKey: String(row.public_key),
    alg: Number(row.alg),
    signCount: Number(row.sign_count),
    transports: String(row.transports).split(' ').filter(Boolean),
    createdAt: String(row.created_at),
    usedAt: row.used_at ? String(row.used_at) : null,
  });
  const passkeysOf = async (id: string): Promise<VisitorPasskey[]> => (await db.rows<Row>('SELECT * FROM visitor_passkeys WHERE visitor_id = ? ORDER BY created_at', [id])).map(asPasskey);
  /** What a visitor's data says of their passkeys: names and days, never a key. */
  const passkeysShown = async (id: string): Promise<{ passkeys?: { name: string; createdAt: string; usedAt: string | null }[] }> => {
    const keys = await passkeysOf(id);
    return keys.length ? { passkeys: keys.map((k) => ({ name: k.name, createdAt: k.createdAt, usedAt: k.usedAt })) } : {};
  };
  const remove = async (id: string): Promise<void> => {
    const was = await byId(id);
    await db.run('DELETE FROM visitor_passkeys WHERE visitor_id = ?', [id]);
    await db.run('DELETE FROM visitor_identities WHERE visitor_id = ?', [id]);
    await db.run('DELETE FROM visitor_levels WHERE visitor_id = ?', [id]);
    await db.run('DELETE FROM visitor_sessions WHERE visitor_id = ?', [id]);
    await db.run('DELETE FROM visitor_links WHERE visitor_id = ?', [id]);
    await store.setVisitorPicture(id, null);
    await db.run('DELETE FROM visitors WHERE id = ?', [id]);
    await deps.forget?.(id);
    // An account never confirmed was never told as made.
    if (was?.confirmedAt) store.tell('account.removed', { id, levels: was.levels });
  };

  // Sessions: the secret in the visitor's cookie, its hash here.
  const startSession = async (id: string, now = new Date()): Promise<string> => {
    const secret = newSecret();
    await db.run('INSERT INTO visitor_sessions (id, visitor_id, expires_at) VALUES (?, ?, ?)', [hashed(secret), id, new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString()]);
    await db.run('UPDATE visitors SET last_at = ? WHERE id = ?', [now.toISOString().slice(0, 10), id]);
    // Just signed in, so it is them: passkeys and the address may be changed for a while without asking again.
    await shared.set(proofKey(secret), '1', PROVE_MS);
    return secret;
  };
  /** Whether the session on this request proved lately that it is its visitor (signed in, or a password or a code typed again). */
  const provedHere = async (request: Request): Promise<boolean> => {
    const secret = cookieOf(request);
    return secret !== '' && (await shared.get(proofKey(secret))) !== null;
  };
  const sessionVisitor = async (secret: string, now = new Date()): Promise<(Visitor & { password: string }) | null> => {
    if (!secret) return null;
    const row = await one('SELECT visitor_id, expires_at FROM visitor_sessions WHERE id = ?', [hashed(secret)]);
    if (!row) return null;
    if (String(row.expires_at) <= now.toISOString()) {
      await db.run('DELETE FROM visitor_sessions WHERE id = ?', [hashed(secret)]);
      return null;
    }
    return byId(String(row.visitor_id));
  };

  // One-time links, sent by e-mail.
  const makeLink = async (kind: LinkKind, id: string, data: unknown = {}, now = new Date()): Promise<string> => {
    const secret = newSecret();
    await db.run('INSERT INTO visitor_links (id, kind, visitor_id, data, expires_at) VALUES (?, ?, ?, ?, ?)', [hashed(secret), kind, id, JSON.stringify(data), new Date(now.getTime() + LINK_HOURS * HOUR).toISOString()]);
    return secret;
  };
  /** A link that has not run out; spent, it is the database's one answer, so two requests do not both use it. */
  const link = async (secret: string, spend = false, now = new Date()): Promise<{ kind: LinkKind; visitor: Visitor & { password: string }; data: Record<string, unknown> } | null> => {
    if (!secret || secret.length > 100) return null;
    const row = await one('SELECT kind, visitor_id, data, expires_at FROM visitor_links WHERE id = ?', [hashed(secret)]);
    if (!row || String(row.expires_at) <= now.toISOString()) return null;
    const visitor = await byId(String(row.visitor_id));
    if (!visitor) return null;
    if (spend && (await db.changed('DELETE FROM visitor_links WHERE id = ?', [hashed(secret)])) !== 1) return null;
    return { kind: String(row.kind) as LinkKind, visitor, data: JSON.parse(String(row.data)) as Record<string, unknown> };
  };

  // The site's queue (ADR 0064 d5), shared with the shop (ADR 0065 d7).
  const siteOf = (): Promise<Site> => store.site();
  const mails = await openMailQueue(store, deps.mail, log);
  const queue = mails.queue;
  const enqueue = async (to: string, what: TemplateName, language: string, values: { name: string; link: string; code?: string; email?: string }): Promise<void> => {
    const site = await siteOf();
    await queue(to, what, renderTemplate(normalizeTemplates(await store.mailTemplates()), what, language, { ...values, site: site.name }));
  };

  /** What the clock does: forget what has run out, delete accounts never confirmed (ADR 0064 d6). The queue is sent by the runtime. */
  const chores = async (now: Date): Promise<void> => {
    const at = now.toISOString();
    await db.run('DELETE FROM visitor_sessions WHERE expires_at <= ?', [at]);
    await db.run('DELETE FROM visitor_links WHERE expires_at <= ?', [at]);
    const old = await db.rows<Row>('SELECT id FROM visitors WHERE confirmed_at IS NULL AND created_at <= ?', [new Date(now.getTime() - UNCONFIRMED_DAYS * 86_400_000).toISOString()]);
    for (const row of old) await remove(String(row.id));
  };

  // Limits, counted where the processes share them, by the address's hash: never the address itself, nor kept.
  // Wrong passwords, as for the admin (ADR 0138, amended 2026-12-18): for one account from one place, and from one place for all.
  const tries = throttle(shared, 'visitor-tries');
  const tooMany = (email: string, ip: string): Promise<boolean> => tries.blocked(email, ip);
  const failed = (email: string, ip: string): Promise<void> => tries.failed(email, ip);
  const mayMail = async (email: string, ip: string): Promise<boolean> =>
    (await shared.hit(`visitor-mail:${hashed(`${email} ${addressGroup(ip || 'unknown')}`)}`, HOUR)) <= MAILS_PER_ADDRESS &&
    (await shared.hit(`visitor-mail-from:${hashed(addressGroup(ip || 'unknown'))}`, HOUR)) <= MAILS_PER_VISITOR &&
    (await shared.hit(`visitor-mail-all:${hashed(email)}`, HOUR)) <= MAILS_PER_ADDRESS_ALL;

  // What a visitor's browser is told.
  const cookieOf = (request: Request, name = VISITOR_COOKIE): string => {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
      const [key, ...rest] = part.trim().split('=');
      if (key === name) return rest.join('=');
    }
    return '';
  };
  /** A code's own cookie: sent back only to the account's pages, and gone in ten minutes. */
  const codeCookie = (secure: boolean, secret: string, seconds: number): string =>
    `${CODE_COOKIE}=${secret}; Path=/_/account; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  const secureOf = (request: Request, url: URL): boolean => url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const cookie = (secure: boolean, secret: string, seconds: number): string =>
    `${VISITOR_COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  const page = (body: string, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', ...deps.headers, ...headers } });
  const plain = (words: string, status: number): Response => new Response(`${words}\n`, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  /** Where a link in a message leads: the site's own address, or the one the visitor came to. */
  const baseOf = (site: Site, url: URL): string => {
    try {
      const own = new URL(site.url);
      if (own.protocol === 'https:' || own.protocol === 'http:') return own.origin;
    } catch {
      // No address set: the one asked.
    }
    return url.origin;
  };

  /** The language a page is drawn in: the one asked for, the visitor's, or the site's. */
  const languageOf = (site: Site, asked: string, visitor: Visitor | null): string => {
    const all = [site.language, ...site.languages];
    if (all.includes(asked)) return asked;
    if (visitor && all.includes(visitor.language)) return visitor.language;
    return site.language;
  };

  /** A path inside the site, to go back to after signing in; anything else is the account. */
  const backOf = (value: string): string => (/^\/(?!\/)[^\s\\]*$/.test(value) && !value.startsWith('/_/account') ? value : '');

  async function fetch(request: Request, url: URL, ip: string): Promise<Response> {
    const visit = await visitOf(request, url, ip);
    if (visit instanceof Response) return visit;
    if (visit.route.startsWith('/_/account/with/')) return visit.withProvider(visit.route.slice('/_/account/with/'.length));
    const page = ACCOUNT_PAGES.get(visit.route);
    return page ? page(visit) : plain('not found', 404);
  }

  /**
   * What every page of My account reads first: who is signed in, the form
   * sent, the language and the frame, and the helpers that draw and answer.
   * A response when the request ends here.
   */
  async function visitOf(request: Request, url: URL, ip: string) {
    const route = url.pathname.replace(/\/+$/, '') || '/_/account';
    const site = await siteOf();
    const settings = normalizeVisitorSettings(await store.visitorSettings());
    const secret = cookieOf(request);
    const me = await sessionVisitor(secret);
    const post = request.method === 'POST';
    let fields = new URLSearchParams();
    /** A picture sent from My account (ADR 0130), the one form that carries a file; or the ask to take it away. */
    let sent: { bytes: Uint8Array | null; remove: boolean } | null = null;
    if (post) {
      // A form of another site cannot send here (ADR 0138, amended 2026-12-18): its Origin, or else its Referer, must be the
      // site's own address, or the address this request came to, exactly; the cookie's SameSite=Lax is the second wall.
      // Apple answers with a form posted from its own site (ADR 0138 d5): that answer is checked by its state and this browser's cookie instead.
      const answer = /^\/_\/account\/with\/[a-z]+$/.test(route);
      if (!answer && !sameOrigin(request, [baseOf(site, url), `${secureOf(request, url) ? 'https' : 'http'}://${url.host}`])) return plain('a form of another site', 403);
      if (route === '/_/account/picture') {
        sent = { bytes: null, remove: false };
        const length = Number(request.headers.get('content-length') ?? 0);
        // A browser says how long the form is; one that says nothing is read, and its file still held to the limit.
        if (me && length <= PICTURE_MAX + 65_536 && (request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
          const given = await formAtMost(request, PICTURE_MAX + 65_536);
          const file = given?.get('picture');
          sent = { bytes: file instanceof Blob && file.size > 0 && file.size <= PICTURE_MAX ? new Uint8Array(await file.arrayBuffer()) : null, remove: given?.get('remove') === 'yes' };
          const asked = given?.get('l');
          if (typeof asked === 'string') fields.set('l', asked.slice(0, 20));
        }
      } else {
        const sent = await textAtMost(request, 16_384);
        if (sent === null) return plain('too large', 413);
        fields = new URLSearchParams(sent);
      }
    } else if (request.method !== 'GET' && request.method !== 'HEAD') return plain('not found', 404);
    const field = (name: string, max = 500): string => (fields.get(name) ?? '').slice(0, max);
    const language = languageOf(site, url.searchParams.get('l') ?? field('l'), me);
    const query = language === site.language ? '' : `?l=${encodeURIComponent(language)}`;
    const { said, at, field: field_, form, name, email, password, consent, link: linkTo } = parts(language, query);
    const frame = await deps.frame(language);
    if (frame === null) return plain('nothing is published yet', 404);
    /** A page with a passkey's form carries the site's script, which asks the browser for it (ADR 0138 d4). */
    const withScript = (html: string): string =>
      settings.ways.passkey && html.includes('data-passkey=') && !html.includes(`src="${SITE_SCRIPT_PATH}"`) ? html.replace('</head>', `<script src="${SITE_SCRIPT_PATH}" defer></script>\n</head>`) : html;
    const draw = (title: string, inside: string, notice?: Notice, status = 200, headers: Record<string, string> = {}): Response =>
      page(withScript(framed(frame, title, inside, notice)), status, headers);
    /** Where a page goes after a form: the account (or `back`), with what was done said there. */
    const to = (path: string, saidKey = '', headers: Record<string, string> = {}): Response => {
      const params = new URLSearchParams();
      if (language !== site.language) params.set('l', language);
      if (saidKey) params.set('said', saidKey);
      const search = params.toString();
      return new Response(null, { status: 303, headers: { location: `${path}${search ? `${path.includes('?') ? '&' : '?'}${search}` : ''}`, 'cache-control': 'no-store', ...headers } });
    };
    const secure = secureOf(request, url);
    const signIn = async (visitor: Visitor, back = '', notice = ''): Promise<Response> =>
      to(back || '/_/account', back ? '' : notice, { 'set-cookie': cookie(secure, await startSession(visitor.id), SESSION_DAYS * 86_400) });
    const mailReady = async (): Promise<boolean> => (await siteMailer(store, deps.mail)) !== null;
    /**
     * An address proved by a code or its link (ADR 0138 d3): its account is
     * signed in; one waiting for confirmation, or invited, is confirmed by it;
     * someone new, where anyone may sign up, gives their name first.
     */
    const proved = async (address: string, back: string, headers: Record<string, string> = {}, pending?: Pending): Promise<Response> => {
      const visitor = await byEmail(address);
      // A provider waiting on this address is linked once the address is proved (ADR 0138 d6).
      if (visitor?.confirmedAt) {
        if (pending) await linkIdentity(visitor.id, pending);
        return signIn(visitor, back);
      }
      if (visitor?.name) return welcome(visitor, address, visitor.name, back, pending);
      if (!visitor && settings.signup !== 'open') return signupForm();
      const token = newSecret();
      await shared.set(`visitor-code-new:${hashed(token)}`, JSON.stringify({ email: address, back, ...(pending ? { pending } : {}) }), FINISH_MS);
      return finishPage(token, undefined, pending?.name ?? '', 200, headers);
    };
    /** An account confirmed by a code: made, or one that waited; then welcomed, as a link confirms one (ADR 0064 d1). */
    const welcome = async (visitor: Visitor | null, address: string, named: string, back: string, pending?: Pending): Promise<Response> => {
      const id = visitor?.id ?? crypto.randomUUID();
      const now = new Date().toISOString();
      if (visitor) await db.run('UPDATE visitors SET name = ?, confirmed_at = ? WHERE id = ?', [named, now, id]);
      else await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', [id, address, named, '', language, now, now]);
      await db.run("DELETE FROM visitor_links WHERE visitor_id = ? AND kind IN ('confirm', 'invite')", [id]);
      if (pending) await linkIdentity(id, pending);
      await welcomed(id, pending?.provider ?? 'code');
      const made = (await byId(id)) as Visitor;
      await enqueue(address, 'welcome', made.language, { name: named, link: `${base}/_/account` });
      return to(back || '/_/account', back ? '' : 'confirmed', { 'set-cookie': cookie(secure, await startSession(id), SESSION_DAYS * 86_400) });
    };
    const base = baseOf(site, url);
    const linkUrl = (secret: string): string => `${base}/_/account/link?k=${secret}${language === site.language ? '' : `&l=${encodeURIComponent(language)}`}`;

    // What was done, said on the page a form led to.
    const NOTICES: Record<string, string> = {
      saved: said.accountSaved,
      confirmed: said.accountConfirmed,
      password: said.accountPasswordChanged,
      out: said.accountSignedOut,
      deleted: said.accountDeleted,
      picture: said.accountPictureSaved,
      unpictured: said.accountPictureRemoved,
      passkey: said.accountPasskeySaved,
      unpasskeyed: said.accountPasskeyRemoved,
      proved: said.accountProveDone,
      linked: said.accountWithSaved,
      unlinked: said.accountWithRemoved,
    };
    const shownNotice = (): Notice | undefined => {
      const words = NOTICES[url.searchParams.get('said') ?? ''];
      return words ? { text: words } : undefined;
    };

    /** The form that asks for a code by e-mail (ADR 0138 d3). */
    const codeForm = (typed = '', back = ''): string => `<p class="lead">${escape(said.accountCodeHint)}</p>` + form('/code', email(typed, settings.ways.passkey ? 'username webauthn' : 'username'), said.accountCodeSend, back ? { back } : {});
    const signInForm = async (notice?: Notice, typed = '', back = '', status = 200): Promise<Response> => {
      const { ways } = settings;
      const signupLink = settings.signup === 'open' && ways.password ? `<p>${escape(said.accountNoAccount)} ${linkTo('/signup', said.accountSignUp)}</p>` : '';
      // The ways the owner offers, in one column (ADR 0138 d2): the code first, then the password.
      return draw(
        said.accountSignIn,
        providerButtons(back) +
          (ways.code ? codeForm(typed, back) : '') +
          (ways.password
            ? (ways.code ? `<h2>${escape(said.accountWithPassword)}</h2>` : '') +
              form('/signin', email(typed, settings.ways.passkey ? 'username webauthn' : 'username') + password(said.accountPassword, 'current-password'), said.accountSignIn, back ? { back } : {}) +
              `<p>${linkTo('/forgot', said.accountForgot)}</p>`
            : '') +
          (await passkeyForm(back)) +
          signupLink,
        notice,
        status,
      );
    };
    /** "Continue with Google" and the others the owner offers (ADR 0138 d2), on top: plain forms. */
    const providerButtons = (back = '', linking = false): string => {
      const on = PROVIDERS.filter((p) => settings.ways[p]);
      if (!on.length) return '';
      return (
        `<div class="account-providers" data-account-providers>` +
        on.map((p) => form(`/with/${p}/start`, '', said[linking ? 'accountWithConnect' : 'accountWith'].replace('{provider}', providerLabel(p, settings.providers[p])), { ...(back ? { back } : {}), ...(linking ? { link: 'yes' } : {}) }).replace('class="button"', `class="button quiet" data-provider="${p}"`)).join('') +
        `</div>`
      );
    };
    /** Where a passkey belongs: the site's host, and the address its pages are opened at. */
    const origin = new URL(base).origin;
    const rpId = new URL(base).hostname;
    /**
     * "Sign in with a passkey" (ADR 0138 d4): a form the site's script sends
     * with the browser's answer to a question asked here, kept five minutes and
     * used once. Without script it stays hidden, and the other ways stay.
     */
    const passkeyForm = async (back = ''): Promise<string> => {
      if (!settings.ways.passkey) return '';
      const challenge = newChallenge();
      await shared.set(`visitor-passkey-sign:${challenge}`, '1', PASSKEY_MS);
      const options = requestOptions(rpId, challenge, [], 'required');
      return (
        `<form class="form" method="post" action="${at('/passkey')}" accept-charset="utf-8" data-passkey="get" data-options="${escape(JSON.stringify(options))}" hidden>` +
        `<input type="hidden" name="answer" value="">${back ? `<input type="hidden" name="back" value="${escape(back)}">` : ''}` +
        `<p><button class="button quiet" type="submit">${escape(said.accountPasskeySignIn)}</button></p></form>`
      );
    };
    /** My account → Passkeys: those kept, each with Remove, and a form that adds one, sent by the site's script. */
    const passkeysPart = async (visitor: Visitor): Promise<string> => {
      if (!settings.ways.passkey) return '';
      const keys = await passkeysOf(visitor.id);
      const day = (at: string): string => at.slice(0, 10);
      const list = keys.length
        ? `<ul data-account-passkeys>${keys
            .map(
              (k) =>
                `<li>${escape(k.name)} <small>${escape(said.accountPasskeyAdded.replace('{date}', day(k.createdAt)))}${k.usedAt ? ` · ${escape(said.accountPasskeyUsed.replace('{date}', day(k.usedAt)))}` : ''}</small>` +
                form('/passkeys/remove', '', said.accountPasskeyRemove, { id: k.id }).replace('class="button"', 'class="button quiet"') +
                '</li>',
            )
            .join('')}</ul>`
        : `<p data-account-passkeys>${escape(said.accountPasskeyNone)}</p>`;
      let add = '';
      if (keys.length < PASSKEYS_MAX && !(await provedHere(request))) add = `<p><a class="button" href="${at('')}${query ? '&amp;' : '?'}prove=1#prove">${escape(said.accountProveToAdd)}</a></p>`;
      else if (keys.length < PASSKEYS_MAX) {
        const challenge = newChallenge();
        await shared.set(`visitor-passkey-new:${visitor.id}`, challenge, PASSKEY_MS);
        const options = creationOptions({ id: rpId, name: site.name || rpId }, { id: visitor.id, email: visitor.email, name: visitor.name }, challenge, keys);
        add =
          `<form class="form" method="post" action="${at('/passkeys')}" accept-charset="utf-8" data-passkey="make" data-options="${escape(JSON.stringify(options))}" hidden>` +
          `<input type="hidden" name="answer" value="">` +
          field_(said.accountPasskeyName, 'name', 'text', 'maxlength="80" autocomplete="off"') +
          `<p><button class="button" type="submit">${escape(said.accountPasskeyAdd)}</button></p></form>`;
      }
      return `<h2>${escape(said.accountPasskeys)}</h2><p>${escape(said.accountPasskeysHint)}</p>${list}${add}`;
    };
    /** My account → Ways you sign in (ADR 0138 d6): the providers linked, each removable while another way remains, and those to link. */
    const waysPart = async (visitor: Visitor): Promise<string> => {
      const linked = await identitiesOf(visitor.id);
      const offered = PROVIDERS.filter((p) => settings.ways[p]);
      if (!linked.length && !offered.length) return '';
      const list = linked.length
        ? `<ul data-account-ways>${linked
            .map(
              (l) =>
                `<li>${escape(providerLabel(l.provider, settings.providers[l.provider]))} <small>${escape(said.accountWithLinked.replace('{date}', l.addedAt.slice(0, 10)))}</small>` +
                form('/with/remove', '', said.accountWithRemove, { provider: l.provider, subject: l.subject }).replace('class="button"', 'class="button quiet"') +
                '</li>',
            )
            .join('')}</ul>`
        : '';
      const unlinked = offered.filter((p) => !linked.some((l) => l.provider === p));
      const more = unlinked.length ? providerButtons('', true).replace(/<form[^]*?<\/form>/g, (f) => (unlinked.some((p) => f.includes(`data-provider="${p}"`)) ? f : '')) : '';
      return `<h2>${escape(said.accountWays)}</h2><p>${escape(said.accountWaysHint)}</p>${list}${more}`;
    };
    /**
     * A code sent so a provider's person may be linked to an address
     * (ADR 0138 d6): an attempt as d3's, carrying who is waiting.
     */
    const sendCode = async (address: string, back: string, pending: Pending): Promise<Response> => {
      if (!(await mailReady())) return signInForm({ text: said.accountNoMail, failed: true }, address, back, 503);
      const visitor = await byEmail(address);
      const attempt = newSecret();
      if ((await shared.hit(`visitor-code-mail:${hashed(address)}`, HOUR)) <= CODES_PER_ADDRESS && (await shared.hit(`visitor-mail-from:${hashed(ip || 'unknown')}`, HOUR)) <= MAILS_PER_VISITOR) {
        const code = newCode();
        const k = newSecret();
        const ends = Date.now() + CODE_MS;
        await shared.set(`visitor-code:${hashed(attempt)}`, JSON.stringify({ email: address, code: hashed(`${attempt}:${code}`), tries: 0, ends, link: hashed(k), pending }), CODE_MS);
        await shared.set(`visitor-code-link:${hashed(k)}`, JSON.stringify({ email: address, back, attempt: hashed(attempt), pending }), CODE_MS);
        const params = new URLSearchParams({ k });
        if (language !== site.language) params.set('l', language);
        await enqueue(address, 'signInCode', visitor?.language ?? language, { name: visitor?.name ?? '', code: `${code.slice(0, 4)} ${code.slice(4)}`, link: `${base}/_/account/code?${params}` });
      }
      return codePage(address, back, undefined, 200, { 'set-cookie': codeCookie(secure, attempt, CODE_MS / 1000) }, pending.provider);
    };
    /** The cookie that ties a provider's answer to this browser: sent back on Apple's posted form too, so SameSite=None over https. */
    const withCookie = (state: string, seconds: number): string =>
      `${PROVIDER_COOKIE}=${state}; Path=/_/account/with; HttpOnly; Max-Age=${seconds}${secure ? '; SameSite=None; Secure' : '; SameSite=Lax'}`;
    /** What a provider answered (ADR 0138 d5, d6): signed in, linked, or a code or a name asked first. */
    const withProvider = async (rest: string): Promise<Response> => {
      const [first = '', second = ''] = rest.split('/');
      if (first === 'remove') {
        if (!me || !post) return to('/_/account');
        const provider = field('provider', 20);
        const linked = await identitiesOf(me.id);
        const others = linked.filter((l) => !(l.provider === provider && l.subject === field('subject', 255)));
        // Another way must remain (ADR 0138 d6): a password offered, a code, a passkey, or another provider.
        const remains = (hasPassword(me) && settings.ways.password) || settings.ways.code || (settings.ways.passkey && (await passkeysOf(me.id)).length > 0) || others.some((l) => settings.ways[l.provider]);
        if (!remains) return accountPage(me, { text: said.accountWithLast, failed: true }, 409);
        await db.run('DELETE FROM visitor_identities WHERE visitor_id = ? AND provider = ? AND subject = ?', [me.id, provider, field('subject', 255)]);
        return to('/_/account', 'unlinked');
      }
      if (first === 'address') {
        // Someone the provider named without an address (Facebook may): they type one, and a code proves it.
        if (!post) return to('/_/account');
        const t = field('t', 100);
        const raw = t ? await shared.get(`visitor-with-who:${hashed(t)}`) : null;
        if (!raw) return draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
        const { pending, back } = JSON.parse(raw) as { pending: Pending; back: string };
        const address = cleanEmail(field('email', 300));
        if (!address) return addressPage(t, pending.provider, { text: said.accountInvalid, failed: true }, 400);
        if (!(await shared.take(`visitor-with-who:${hashed(t)}`))) return draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
        if (!(await byEmail(address)) && settings.signup !== 'open') return signInForm({ text: said.accountWithNoAccount, failed: true }, '', back, 403);
        return sendCode(address, backOf(back), pending);
      }
      if (!isProvider(first)) return plain('not found', 404);
      const provider = first;
      const app = settings.providers[provider];
      const trying = second === 'try';
      // "Try it" works once the app is filled in, before the way is offered (ADR 0138 d5); the rest only while it is.
      if (!appReady(provider, app) || (second === 'start' && !settings.ways[provider])) return plain('not found', 404);
      const redirect = `${base}/_/account/with/${provider}`;
      const named = providerLabel(provider, app);
      if (second === 'start' || trying) {
        if (!trying && !post) return to('/_/account');
        const linking = !trying && Boolean(me) && field('link') === 'yes';
        if (me && !linking && !trying) return to('/_/account');
        // Another way to sign in is a way back in: connected only once it is them, as a passkey is.
        if (me && linking && !(await provedHere(request))) return accountPage(me, { text: said.accountProveFirst, failed: true }, 403, true);
        const started = await (await oidc()).start(provider, app, redirect, deps.signInFetch ?? globalThis.fetch).catch((problem: unknown) => problem as Error);
        if (started instanceof Error) {
          log(`visitor sign-in with ${named} failed: ${started.message}`);
          return trying
            ? draw(said.accountWithTry.replace('{provider}', named), `<p class="lead" data-account-tried="no">${escape(said.accountWithBroken.replace('{provider}', named).replace('{error}', started.message))}</p>`, undefined, 400)
            : draw(said.accountSignIn, '', { text: said.accountWithFailed.replace('{provider}', named), failed: true }, 400);
        }
        await shared.set(`visitor-with:${hashed(started.state)}`, JSON.stringify({ provider, nonce: started.nonce, verifier: started.verifier, back: backOf(field('back')), visitor: linking ? me?.id : '', trying, language }), PROVIDER_MS);
        return new Response(null, { status: 303, headers: { location: started.url, 'cache-control': 'no-store', 'set-cookie': withCookie(started.state, PROVIDER_MS / 1000) } });
      }
      if (second) return plain('not found', 404);
      // The answer: in the address, or posted (Apple).
      const given = (key: string, max = 2000): string => (post ? field(key, max) : (url.searchParams.get(key) ?? '').slice(0, max));
      const state = given('state', 200);
      const cookieState = cookieOf(request, PROVIDER_COOKIE).slice(0, 200);
      // Read and forgotten in one step: an answer with the same state that comes twice, even at once, goes on only once.
      const raw = state && state === cookieState ? await shared.take(`visitor-with:${hashed(state)}`) : null;
      const clear = { 'set-cookie': withCookie('', 0) };
      const kept = raw ? (JSON.parse(raw) as { provider: string; nonce: string; verifier: string; back: string; visitor: string; trying: boolean }) : null;
      const failed = (why: string): Response => {
        log(`visitor sign-in with ${named} failed: ${why}`);
        if (kept?.trying) return draw(said.accountWithTry.replace('{provider}', named), `<p class="lead" data-account-tried="no">${escape(said.accountWithBroken.replace('{provider}', named).replace('{error}', why))}</p>`, undefined, 400, clear);
        return draw(said.accountSignIn, '', { text: said.accountWithFailed.replace('{provider}', named), failed: true }, 400, clear);
      };
      if (!kept || kept.provider !== provider) return failed('the answer came to another browser, or too late');
      if (!kept.trying && !settings.ways[provider]) return failed('this way is no longer offered');
      const error = given('error', 200);
      if (error) return failed(`${error}${given('error_description', 300) ? `: ${given('error_description', 300)}` : ''}`);
      const code = given('code', 2000);
      if (!code) return failed('no code came back');
      let who: Awaited<ReturnType<Awaited<ReturnType<typeof oidc>>['finish']>>;
      try {
        who = await (await oidc()).finish(provider, app, redirect, code, kept, deps.signInFetch ?? globalThis.fetch);
      } catch (problem) {
        return failed(problem instanceof Error ? problem.message : String(problem));
      }
      if (kept.trying) return draw(said.accountWithTry.replace('{provider}', named), `<p class="lead" data-account-tried="yes">${escape(said.accountWithWorks.replace('{provider}', named).replace('{email}', who.email || who.subject))}</p>`, undefined, 200, clear);
      // Apple gives the name only the first time, beside the code.
      const name = who.name || (provider === 'apple' ? (await oidc()).appleName(given('user', 2000)) : '');
      const pending: Pending = { provider, subject: who.subject, name };
      const known = await one('SELECT visitor_id FROM visitor_identities WHERE provider = ? AND subject = ?', [provider, who.subject]);
      const back = backOf(kept.back);
      if (kept.visitor) {
        // Linking, from My account, for the visitor who asked.
        if (!me || me.id !== kept.visitor) return to('/_/account', '', clear);
        if (known && String(known.visitor_id) !== me.id) return accountPage(me, { text: said.accountWithTaken.replace('{provider}', named), failed: true }, 409);
        if (!known) await linkIdentity(me.id, pending);
        return to('/_/account', 'linked', clear);
      }
      const owner = known ? await byId(String(known.visitor_id)) : null;
      if (owner?.confirmedAt) return signIn(owner, back);
      if (!who.email) {
        const t = newSecret();
        await shared.set(`visitor-with-who:${hashed(t)}`, JSON.stringify({ pending, back }), FINISH_MS);
        return addressPage(t, provider, undefined, 200, clear);
      }
      const visitor = await byEmail(who.email);
      // A new address the provider vouches for: only the name and the consent are asked (ADR 0138 d6).
      if (!visitor && who.verified) {
        if (settings.signup !== 'open') return signInForm({ text: said.accountWithNoAccount, failed: true }, '', back, 403);
        const token = newSecret();
        await shared.set(`visitor-code-new:${hashed(token)}`, JSON.stringify({ email: who.email, back, pending }), FINISH_MS);
        return finishPage(token, undefined, name, 200, clear);
      }
      if (!visitor && settings.signup !== 'open') return signInForm({ text: said.accountWithNoAccount, failed: true }, '', back, 403);
      // An address that has an account, or one not vouched for: never on the provider's word alone, a code first.
      return sendCode(who.email, back, pending);
    };
    /** Asks the address a provider did not give. */
    const addressPage = (t: string, provider: ProviderName, notice?: Notice, status = 200, headers: Record<string, string> = {}): Response =>
      draw(said.accountSignIn, `<p class="lead">${escape(said.accountWithAddress.replace('{provider}', providerLabel(provider, settings.providers[provider])))}</p>` + form('/with/address', email(), said.accountCodeSend, { t }), notice, status, headers);
    /** The page that asks for the code just sent. */
    const codePage = (address: string, back = '', notice?: Notice, status = 200, headers: Record<string, string> = {}, provider?: ProviderName): Response =>
      draw(
        said.accountSignIn,
        `<p class="lead" data-account-code-sent>${escape(provider ? said.accountWithCode.replace('{provider}', providerLabel(provider, settings.providers[provider])).replace('{email}', address) : said.accountCodeSent.replace('{email}', address))}</p>` +
          form('/code/check', field_(said.accountCode, 'code', 'text', 'inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{8,9}" maxlength="9" required'), said.accountCodeCheck, { email: address, ...(back ? { back } : {}) }) +
          (provider || !settings.ways.code ? '' : form('/code', '', said.accountCodeAgain, { email: address, ...(back ? { back } : {}) })),
        notice,
        status,
        headers,
      );
    /** Someone new who proved their address: their name and the consent, and the account is made. */
    const finishPage = (token: string, notice?: Notice, typed = '', status = 200, headers: Record<string, string> = {}): Response =>
      draw(said.accountFinish, `<p class="lead">${escape(said.accountFinishHint)}</p>` + form('/code/finish', name(typed) + consent(settings.privacy), said.accountMake, { t: token }), notice, status, headers);
    const signupForm = (notice?: Notice, typed: { name?: string; email?: string } = {}, status = 200): Response => {
      if (settings.signup !== 'open') return draw(said.accountSignUp, `<p class="lead">${escape(settings.signup === 'invite' ? said.accountInviteOnly : said.accountClosed)}</p><p>${linkTo('', said.accountSignIn)}</p>`, undefined, 403);
      // Without passwords, an account is made by a code: the name is asked once the address is proved (ADR 0138 d3).
      if (!settings.ways.password) return draw(said.accountSignUp, codeForm(typed.email) + `<p>${escape(said.accountHaveAccount)} ${linkTo('', said.accountSignIn)}</p>`, notice, status);
      return draw(
        said.accountSignUp,
        form('/signup', name(typed.name) + email(typed.email) + password(said.accountPassword, 'new-password') + consent(settings.privacy), said.accountMake) +
          `<p>${escape(said.accountHaveAccount)} ${linkTo('', said.accountSignIn)}</p>`,
        notice,
        status,
      );
    };
    /** My account, in the page the owner designed around it (ADR 0089 d5). */
    const accountPage = async (visitor: Visitor, notice?: Notice, status = 200, proving = false, codeSent = false): Promise<Response> => {
      // The sections after the account itself (ADR 0089 d6): the shop's orders, then each extension's.
      const sections = deps.sections ? (await deps.sections(visitor.id, language)).map(sectionPart).join('') : '';
      return page(
        withScript(framed(
          (await deps.frame(language, 'account')) ?? frame,
          said.account,
          `<p class="lead">${escape(said.accountHello.replace('{name}', visitor.name || visitor.email))}</p>` +
            (proving ? await provePart(visitor, codeSent) : '') +
            form('/profile', name(visitor.name) + email(visitor.email), said.accountSave) +
            (await picturePart(visitor)) +
            levelsPart(visitor) +
            sections +
            passwordPart(visitor) +
            (await passkeysPart(visitor)) +
            (await waysPart(visitor)) +
            `<h2>${escape(said.accountDownload)}</h2><p><a class="button" href="/_/account/data" download>${escape(said.accountDownload)}</a></p>` +
            `<h2>${escape(said.accountDelete)}</h2><p>${escape(said.accountDeleteHint)}</p>` +
            form('/delete', hasPassword(visitor) ? password(said.accountCurrentPassword, 'current-password') : sure(), said.accountDelete) +
            form('/signout', '', said.accountSignOut),
          notice,
        )),
        status,
      );
    };
    /** Confirm it is you: the password again, or a code sent to the address, for one without a password. */
    const provePart = async (visitor: Visitor, codeSent: boolean): Promise<string> => {
      const kept = await byId(visitor.id);
      const inside = kept && hasPassword(kept)
        ? form('/prove', password(said.accountProvePassword, 'current-password'), said.accountProveCheck)
        : codeSent
          ? form('/prove', field_(said.accountProveCode, 'code', 'text', 'inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{8,9}" maxlength="9" required'), said.accountProveCheck)
          : `<p>${escape(said.accountProveSendHint.replace('{email}', visitor.email))}</p>` + form('/prove', '', said.accountProveSend, { send: 'yes' });
      return `<section id="prove" data-account-prove><h2>${escape(said.accountProve)}</h2><p>${escape(said.accountProveHint)}</p>${inside}</section>`;
    };
    /**
     * The visitor's picture (ADR 0130): the one they gave, or their initial;
     * a form that sends a file, and one that takes the picture away. Plain
     * forms: the server cuts and shrinks it.
     */
    const picturePart = async (visitor: Visitor): Promise<string> => {
      const kept = await store.visitorPicture(visitor.id);
      const shown = kept
        ? `<img class="profile-picture" src="${at('/picture')}${query ? '&amp;' : '?'}v=${encodeURIComponent(kept.at)}" alt="" role="presentation" width="96" height="96">`
        : `<span class="profile-picture" aria-hidden="true">${escape(initialOf(visitor.name || visitor.email))}</span>`;
      const hidden = language === site.language ? '' : `<input type="hidden" name="l" value="${escape(language)}">`;
      return (
        `<h2>${escape(said.accountPicture)}</h2>` +
        `<div class="account-picture" data-account-picture>${shown}<p>${escape(kept ? said.accountPictureHint : `${said.accountPictureNone} ${said.accountPictureHint}`)}</p></div>` +
        `<form class="form" method="post" action="${at('/picture')}" enctype="multipart/form-data" accept-charset="utf-8">${hidden}` +
        `<p class="form-field"><label for="account-picture-file">${escape(said.accountPictureFile)}</label><input id="account-picture-file" name="picture" type="file" accept="image/png,image/jpeg,image/webp,image/gif" required></p>` +
        `<p><button class="button" type="submit">${escape(said.accountPictureSave)}</button></p></form>` +
        (kept
          ? `<form class="form" method="post" action="${at('/picture')}" enctype="multipart/form-data">${hidden}<input type="hidden" name="remove" value="yes"><p><button class="button quiet" type="submit">${escape(said.accountPictureRemove)}</button></p></form>`
          : '')
      );
    };
    /** An account made by a code has no password until its visitor sets one (ADR 0138 d6). */
    const hasPassword = (visitor: Visitor): boolean => (visitor as Visitor & { password?: string }).password !== '';
    const passwordPart = (visitor: Visitor): string => {
      if (hasPassword(visitor)) return `<h2>${escape(said.accountChangePassword)}</h2>` + form('/password', password(said.accountCurrentPassword, 'current-password') + password(said.accountNewPassword, 'new-password'), said.accountChangePassword);
      // Without passwords offered, there is none to set.
      if (!settings.ways.password) return '';
      return `<h2>${escape(said.accountSetPassword)}</h2><p>${escape(said.accountSetPasswordHint)}</p>` + form('/password', password(said.accountNewPassword, 'new-password'), said.accountSetPassword);
    };
    /** Deleting an account without a password: a box ticked, by the visitor signed in. */
    const sure = (): string => `<p class="form-field"><label><input type="checkbox" name="sure" value="yes" required> ${escape(said.accountDeleteSure)}</label></p>`;
    /** A section of My account (ADR 0089 d6), drawn by the site from its rows. */
    const sectionPart = (section: AccountSection): string => sectionHtml(section, said.accountSectionEmpty, section.id === 'shop/orders' ? ' data-my-orders' : '');
    /** The levels held, by the names the owner gave them; nothing while the site has none. */
    const levelsPart = (visitor: Visitor): string => {
      if (!settings.levels.length) return '';
      const held = settings.levels.filter((l) => visitor.levels.includes(l.id));
      const list = held.length ? `<ul data-account-levels>${held.map((l) => `<li>${escape(l.name)}</li>`).join('')}</ul>` : `<p data-account-levels>${escape(said.accountNoLevels)}</p>`;
      return `<h2>${escape(said.accountLevels)}</h2>${list}`;
    };
    const passwordProblem = (value: string): string => (value.length < PASSWORD_MIN || value.length > PASSWORD_MAX ? said.accountShortPassword : '');
    return { request, url, ip, route, site, settings, secret, me, post, fields, sent, field, language, query, said, at, field_, form, name, email, password, consent, linkTo, frame, withScript, draw, to, secure, signIn, mailReady, proved, welcome, base, linkUrl, NOTICES, shownNotice, codeForm, signInForm, providerButtons, origin, rpId, passkeyForm, passkeysPart, waysPart, sendCode, withCookie, withProvider, addressPage, codePage, finishPage, signupForm, accountPage, provePart, picturePart, hasPassword, passwordPart, sure, sectionPart, levelsPart, passwordProblem };
  }
  /** One request to a page of My account, read by `visitOf`. */
  type Visit = Exclude<Awaited<ReturnType<typeof visitOf>>, Response>;

  /** `/_/account`. */
  async function accountHome(visit: Visit): Promise<Response> {
    const { request, url, me, post, shownNotice, signInForm, accountPage } = visit;
    if (post) return plain('not found', 404);
    if (me) return accountPage(me, shownNotice(), 200, url.searchParams.has('prove') && !(await provedHere(request)));
    return signInForm(shownNotice(), '', backOf(url.searchParams.get('back') ?? ''));
  }

  /** `/_/account/signin`. */
  async function accountSignin(visit: Visit): Promise<Response> {
    const { ip, settings, post, field, language, said, name, email, password, to, signIn, linkUrl, signInForm } = visit;
    if (!post || !settings.ways.password) return to('/_/account');
    const address = cleanEmail(field('email', 300));
    const back = backOf(field('back'));
    if (await tooMany(address, ip)) return signInForm({ text: said.accountTooMany, failed: true }, address, back, 429);
    const visitor = address ? await byEmail(address) : null;
    const given = field('current', PASSWORD_MAX + 1);
    if (visitor?.confirmedAt && (await checkHash(given, visitor.password))) {
      await tries.clear(address, ip);
      return signIn(visitor, back);
    }
    await failed(address, ip);
    // An address not yet confirmed, with the password it was signed up with: the link goes again.
    if (visitor && !visitor.confirmedAt) {
      const pending = await db.rows<Row>("SELECT data FROM visitor_links WHERE visitor_id = ? AND kind = 'confirm' ORDER BY expires_at DESC LIMIT 3", [visitor.id]);
      for (const row of pending) {
        const data = JSON.parse(String(row.data)) as { password?: string; name?: string; language?: string };
        if (data.password && (await checkHash(given, data.password))) {
          if (await mayMail(address, ip)) await enqueue(address, 'confirm', data.language ?? language, { name: data.name ?? '', link: linkUrl(await makeLink('confirm', visitor.id, data)) });
          return signInForm({ text: said.accountNotConfirmed, failed: true }, address, back, 403);
        }
      }
    }
    return signInForm({ text: said.accountWrong, failed: true }, address, back, 401);
  }

  /** `/_/account/signup`. */
  async function accountSignup(visit: Visit): Promise<Response> {
    const { ip, settings, me, post, fields, field, language, said, name, email, password, consent, draw, to, mailReady, linkUrl, signupForm, passwordProblem } = visit;
    if (me) return to('/_/account');
    if (!post || settings.signup !== 'open' || !settings.ways.password) return signupForm();
    const typed = { name: field('name', 120).trim(), email: field('email', 300).trim() };
    const address = cleanEmail(typed.email);
    const chosen = field('password', PASSWORD_MAX + 1);
    if (!typed.name || !address || fields.get('consent') !== 'yes') return signupForm({ text: said.accountInvalid, failed: true }, typed, 400);
    const weak = passwordProblem(chosen);
    if (weak) return signupForm({ text: weak, failed: true }, typed, 400);
    if (!(await mailReady())) return signupForm({ text: said.accountNoMail, failed: true }, typed, 503);
    const checkMail = (): Response => draw(said.accountSignUp, `<p class="lead" data-account-check-mail>${escape(said.accountCheckMail.replace('{email}', address))}</p>`);
    // Whether the address has an account is never said: the page is the same either way.
    if (!(await mayMail(address, ip))) return checkMail();
    let visitor = await byEmail(address);
    if (visitor?.confirmedAt || visitor?.invited) return checkMail();
    const id = visitor?.id ?? crypto.randomUUID();
    if (!visitor) {
      await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)', [id, address, typed.name, '', language, new Date().toISOString()]);
      visitor = await byId(id);
    }
    // The password, the name and the language go with the link: whoever opens it, from that mailbox, takes the account as they asked for it.
    const data = { password: await Bun.password.hash(chosen, { algorithm: 'argon2id' }), name: typed.name, language };
    await enqueue(address, 'confirm', language, { name: typed.name, link: linkUrl(await makeLink('confirm', id, data)) });
    return checkMail();
  }

  /** `/_/account/forgot`. */
  async function accountForgot(visit: Visit): Promise<Response> {
    const { ip, settings, post, sent, field, said, form, name, email, linkTo, draw, to, mailReady, linkUrl } = visit;
    if (!settings.ways.password) return to('/_/account');
    const hint = `<p class="lead">${escape(said.accountForgotHint)}</p>`;
    const forgotForm = (notice?: Notice): Response => draw(said.accountForgot, hint + form('/forgot', email(), said.accountForgotSend) + `<p>${linkTo('', said.accountSignIn)}</p>`, notice);
    if (!(await mailReady())) return draw(said.accountForgot, `<p class="lead">${escape(said.accountNoMail)}</p>`, undefined, 503);
    if (!post) return forgotForm();
    const address = cleanEmail(field('email', 300));
    const visitor = address ? await byEmail(address) : null;
    if (visitor?.confirmedAt && (await mayMail(address, ip))) await enqueue(address, 'reset', visitor.language, { name: visitor.name, link: linkUrl(await makeLink('reset', visitor.id)) });
    return draw(said.accountForgot, `<p class="lead" data-account-forgot-sent>${escape(said.accountForgotSent)}</p><p>${linkTo('', said.accountSignIn)}</p>`);
  }

  /** `/_/account/link`. */
  async function accountLink(visit: Visit): Promise<Response> {
    const { url, ip, site, settings, post, fields, field, language, said, form, name, email, password, consent, linkTo, draw, to, signIn, welcome, base, passwordProblem } = visit;
    const k = (url.searchParams.get('k') ?? field('k', 100)).slice(0, 100);
    const found = await link(k);
    const gone = (): Response => draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
    if (!found) return gone();
    const hidden = { k, ...(language === site.language ? {} : { l: language }) };
    if (found.kind === 'confirm' || found.kind === 'email') {
      if (!post) return draw(said.accountConfirm, `<p class="lead">${escape(said.accountConfirmHint)}</p>` + form('/link', '', said.accountConfirmButton, hidden));
      const spent = await link(k, true);
      if (!spent) return gone();
      const { visitor, data } = spent;
      if (spent.kind === 'email') {
        const address = cleanEmail(String(data.email ?? ''));
        if (!address || (await byEmail(address))) return gone();
        await db.run('UPDATE visitors SET email = ? WHERE id = ?', [address, visitor.id]);
        // The old address is told, so a change they did not make does not go unseen.
        if (visitor.email && visitor.email !== address) await enqueue(visitor.email, 'addressChanged', visitor.language, { name: visitor.name, email: address, link: `${base}/_/account` });
        return to('/_/account', 'saved');
      }
      if (visitor.confirmedAt) return gone();
      const kept = { name: String(data.name ?? visitor.name).slice(0, 120), language: String(data.language ?? visitor.language).slice(0, 20) };
      await db.run('UPDATE visitors SET password = ?, name = ?, language = ?, confirmed_at = ? WHERE id = ?', [String(data.password ?? ''), kept.name, kept.language, new Date().toISOString(), visitor.id]);
      await db.run("DELETE FROM visitor_links WHERE visitor_id = ? AND kind = 'confirm'", [visitor.id]);
      await welcomed(visitor.id);
      await enqueue(visitor.email, 'welcome', kept.language, { name: kept.name, link: `${base}/_/account` });
      return signIn(visitor, '', 'confirmed');
    }
    const isInvite = found.kind === 'invite';
    const title = isInvite ? said.accountJoin : said.accountChoosePassword;
    const choose = (notice?: Notice, status = 200): Response =>
      draw(
        title,
        (isInvite ? `<p class="lead">${escape(said.accountJoinHint)}</p>` : '') +
          form('/link', (isInvite ? name(found.visitor.name) : '') + password(said.accountNewPassword, 'new-password') + (isInvite ? consent(settings.privacy) : ''), isInvite ? said.accountMake : said.accountChoosePassword, hidden),
        notice,
        status,
      );
    if (!post) return choose();
    const chosen = field('password', PASSWORD_MAX + 1);
    const named = field('name', 120).trim();
    const weak = passwordProblem(chosen);
    if (weak) return choose({ text: weak, failed: true }, 400);
    if (isInvite && (!named || fields.get('consent') !== 'yes')) return choose({ text: said.accountInvalid, failed: true }, 400);
    const spent = await link(k, true);
    if (!spent) return gone();
    const hash = await Bun.password.hash(chosen, { algorithm: 'argon2id' });
    await db.run('DELETE FROM visitor_sessions WHERE visitor_id = ?', [spent.visitor.id]);
    if (isInvite) {
      await db.run('UPDATE visitors SET password = ?, name = ?, language = ?, confirmed_at = ? WHERE id = ?', [hash, named, language, new Date().toISOString(), spent.visitor.id]);
      await welcomed(spent.visitor.id);
      await enqueue(spent.visitor.email, 'welcome', language, { name: named, link: `${base}/_/account` });
    } else await db.run('UPDATE visitors SET password = ? WHERE id = ?', [hash, spent.visitor.id]);
    await tries.clear(spent.visitor.email, ip);
    return signIn(spent.visitor, '', isInvite ? 'confirmed' : 'password');
  }

  /** `/_/account/code`. */
  async function accountCode(visit: Visit): Promise<Response> {
    const { url, ip, site, settings, me, post, field, language, said, at, form, name, email, linkTo, draw, to, secure, mailReady, base, signInForm, codePage } = visit;
    // A code by e-mail (ADR 0138 d3): asked for, then its link opened.
    // Its link also comes with the code a provider's sign-in asks for (ADR 0138 d6).
    if (!settings.ways.code && !(anyProvider(settings.ways) && !post)) return plain('not found', 404);
    if (me) return to('/_/account');
    if (!post) {
      const k = (url.searchParams.get('k') ?? '').slice(0, 100);
      if (!k || !(await shared.get(`visitor-code-link:${hashed(k)}`))) return draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
      // A click: mail programs that open links to look at them do not sign anyone in.
      return draw(said.accountCodeLink.replace('{site}', site.name), `<p class="lead">${escape(said.accountCodeLinkHint)}</p>` + form('/code/check', '', said.accountCodeCheck, { k }));
    }
    const address = cleanEmail(field('email', 300));
    const back = backOf(field('back'));
    if (!address) return signInForm({ text: said.accountInvalid, failed: true }, '', back, 400);
    if (!(await mailReady())) return signInForm({ text: said.accountNoMail, failed: true }, address, back, 503);
    const visitor = await byEmail(address);
    // Only to an account, or to someone new where anyone may sign up; the page is the same either way.
    // Each ask is an attempt of its own, tied to this browser by a cookie: a code works only where it was asked for,
    // and wrong tries spend only that attempt, so nobody can keep another from signing in (ADR 0138 d3).
    const attempt = newSecret();
    if (
      (visitor || settings.signup === 'open') &&
      (await shared.hit(`visitor-code-mail:${hashed(address)}`, HOUR)) <= CODES_PER_ADDRESS &&
      (await shared.hit(`visitor-mail-from:${hashed(ip || 'unknown')}`, HOUR)) <= MAILS_PER_VISITOR
    ) {
      const code = newCode();
      const k = newSecret();
      const ends = Date.now() + CODE_MS;
      await shared.set(`visitor-code:${hashed(attempt)}`, JSON.stringify({ email: address, code: hashed(`${attempt}:${code}`), tries: 0, ends, link: hashed(k) }), CODE_MS);
      await shared.set(`visitor-code-link:${hashed(k)}`, JSON.stringify({ email: address, back, attempt: hashed(attempt) }), CODE_MS);
      const params = new URLSearchParams({ k });
      if (language !== site.language) params.set('l', language);
      await enqueue(address, 'signInCode', visitor?.language ?? language, { name: visitor?.name ?? '', code: `${code.slice(0, 4)} ${code.slice(4)}`, link: `${base}/_/account/code?${params}` });
    }
    return codePage(address, back, undefined, 200, { 'set-cookie': codeCookie(secure, attempt, CODE_MS / 1000) });
  }

  /** `/_/account/code/check`. */
  async function accountCodeCheck(visit: Visit): Promise<Response> {
    const { request, settings, post, field, said, at, email, linkTo, draw, to, secure, proved, codePage } = visit;
    // Also the code a provider's sign-in asks for (ADR 0138 d6).
    if (!settings.ways.code && !anyProvider(settings.ways)) return plain('not found', 404);
    if (!post) return to('/_/account');
    const k = field('k', 100);
    if (k) {
      const raw = await shared.take(`visitor-code-link:${hashed(k)}`);
      if (!raw) return draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
      const { email: address, back, attempt, pending } = JSON.parse(raw) as { email: string; back: string; attempt: string; pending?: Pending };
      await shared.del(`visitor-code:${attempt}`);
      // A provider waiting on the address is linked only in the browser that started it (ADR 0138 d6); elsewhere the link signs in, and links nothing.
      const here = hashed(cookieOf(request, CODE_COOKIE).slice(0, 100)) === attempt;
      return proved(address, backOf(back), here ? { 'set-cookie': codeCookie(secure, '', 0) } : {}, here ? pending : undefined);
    }
    const address = cleanEmail(field('email', 300));
    const back = backOf(field('back'));
    if (!address) return to('/_/account');
    const attempt = cookieOf(request, CODE_COOKIE).slice(0, 100);
    const key = `visitor-code:${hashed(attempt)}`;
    // Taken while it is checked, and put back after a wrong try: two tries at once never both use it.
    const raw = attempt ? await shared.take(key) : null;
    const kept = raw ? (JSON.parse(raw) as { email: string; code: string; tries: number; ends: number; link: string; pending?: Pending }) : null;
    const given = field('code', 20).replace(/\s+/g, '');
    if (kept && kept.email === address && kept.ends > Date.now() && /^\d{8}$/.test(given) && hashed(`${attempt}:${given}`) === kept.code) {
      await shared.del(`visitor-code-link:${kept.link}`);
      return proved(address, back, { 'set-cookie': codeCookie(secure, '', 0) }, kept.pending);
    }
    // Wrong tries are counted on the attempt: the fifth spends it.
    if (kept) {
      const tries = kept.tries + 1;
      if (tries >= CODE_TRIES || kept.ends <= Date.now()) await shared.del(`visitor-code-link:${kept.link}`);
      else await shared.set(key, JSON.stringify({ ...kept, tries }), kept.ends - Date.now());
    }
    return codePage(address, back, { text: said.accountCodeWrong, failed: true }, 401, {}, kept?.pending?.provider);
  }

  /** `/_/account/code/finish`. */
  async function accountCodeFinish(visit: Visit): Promise<Response> {
    const { settings, post, fields, field, said, name, email, consent, linkTo, draw, to, signIn, welcome, finishPage, signupForm } = visit;
    if (!settings.ways.code && !anyProvider(settings.ways)) return plain('not found', 404);
    if (!post) return to('/_/account');
    const t = field('t', 100);
    const raw = t ? await shared.get(`visitor-code-new:${hashed(t)}`) : null;
    if (!raw) return draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
    const { email: address, back, pending } = JSON.parse(raw) as { email: string; back: string; pending?: Pending };
    const named = field('name', 120).trim();
    if (!named || fields.get('consent') !== 'yes') return finishPage(t, { text: said.accountInvalid, failed: true }, named, 400);
    if (!(await shared.take(`visitor-code-new:${hashed(t)}`))) return draw(said.accountLinkGone, `<p>${linkTo('', said.accountSignIn)}</p>`, undefined, 410);
    const visitor = await byEmail(address);
    if (visitor?.confirmedAt) {
      if (pending) await linkIdentity(visitor.id, pending);
      return signIn(visitor, backOf(back));
    }
    if (!visitor && settings.signup !== 'open') return signupForm();
    return welcome(visitor, address, named, backOf(back), pending);
  }

  /** `/_/account/passkey`. */
  async function accountPasskey(visit: Visit): Promise<Response> {
    const { settings, post, field, said, at, to, signIn, signInForm, origin, rpId } = visit;
    // Signing in with a passkey alone (ADR 0138 d4): the person verified, so no other step.
    if (!settings.ways.passkey) return plain('not found', 404);
    if (!post) return to('/_/account');
    const back = backOf(field('back'));
    const refused = async (): Promise<Response> => signInForm({ text: said.accountPasskeyFailed, failed: true }, '', back, 401);
    let answer: AssertionAnswer;
    let challenge = '';
    try {
      answer = JSON.parse(field('answer', 16_000)) as AssertionAnswer;
      challenge = String((JSON.parse(Buffer.from(String(answer.clientDataJSON), 'base64url').toString()) as { challenge?: unknown }).challenge ?? '').replace(/=+$/, '');
    } catch {
      return refused();
    }
    // Read and forgotten in one step: of two answers to one question at once, only one signs in.
    if (!challenge || typeof answer.id !== 'string' || !(await shared.take(`visitor-passkey-sign:${challenge}`))) return refused();
    const row = await one('SELECT * FROM visitor_passkeys WHERE credential = ?', [answer.id.replace(/=+$/, '').slice(0, 255)]);
    const kept = row ? asPasskey(row) : null;
    const visitor = row ? await byId(String(row.visitor_id)) : null;
    if (!kept || !visitor?.confirmedAt) return refused();
    try {
      const count = verifyAssertion(answer, { challenge, origin, rpId, userVerified: true }, kept);
      await db.run('UPDATE visitor_passkeys SET sign_count = ?, used_at = ? WHERE credential = ?', [count, new Date().toISOString(), kept.id]);
    } catch {
      return refused();
    }
    return signIn(visitor, back);
  }

  /** `/_/account/prove`. */
  async function accountProve(visit: Visit): Promise<Response> {
    const { request, ip, me, post, fields, sent, field, said, name, email, password, to, mailReady, proved, base, accountPage, hasPassword } = visit;
    // Confirm it is you (audit of 2026-12-24): the password, or a code sent to the address for one who has none.
    if (!me || !post) return to('/_/account');
    const kept = await byId(me.id);
    if (!kept) return to('/_/account');
    const secret = cookieOf(request);
    const wrong = (sent = false): Promise<Response> => accountPage(me, { text: said.accountProveWrong, failed: true }, 400, true, sent);
    if (await tooMany(me.email, ip)) return accountPage(me, { text: said.accountTooMany, failed: true }, 429, true);
    if (hasPassword(kept)) {
      if (!(await checkHash(field('current', PASSWORD_MAX + 1), kept.password))) {
        await failed(me.email, ip);
        return wrong();
      }
    } else if (fields.get('send') === 'yes') {
      if (!(await mailReady())) return accountPage(me, { text: said.accountNoMail, failed: true }, 503, true);
      const code = newCode();
      await shared.set(`visitor-prove-code:${hashed(secret)}`, hashed(code), CODE_MS);
      if (await mayMail(me.email, ip)) await enqueue(me.email, 'proveCode', me.language, { name: me.name, code: `${code.slice(0, 4)} ${code.slice(4)}`, link: `${base}/_/account` });
      return accountPage(me, { text: said.accountCodeSent.replace('{email}', me.email) }, 200, true, true);
    } else {
      const typed = field('code', 20).replace(/\D/g, '');
      const key = `visitor-prove-code:${hashed(secret)}`;
      const expected = await shared.get(key);
      if (!expected || typed.length !== 8 || hashed(typed) !== expected) {
        await failed(me.email, ip);
        return wrong(expected !== null);
      }
      await shared.del(key);
    }
    await shared.set(proofKey(secret), '1', PROVE_MS);
    return to('/_/account', 'proved');
  }

  /** `/_/account/passkeys`. */
  async function accountPasskeys(visit: Visit): Promise<Response> {
    const { request, settings, me, post, field, said, name, to, origin, rpId, accountPage } = visit;
    // Adding a passkey, by a visitor signed in (ADR 0138 d4).
    if (!settings.ways.passkey) return plain('not found', 404);
    if (!me || !post) return to('/_/account');
    if (!(await provedHere(request))) return accountPage(me, { text: said.accountProveFirst, failed: true }, 403, true);
    const challenge = await shared.take(`visitor-passkey-new:${me.id}`);
    const keys = await passkeysOf(me.id);
    if (keys.length >= PASSKEYS_MAX) return accountPage(me, { text: said.accountPasskeyTooMany, failed: true }, 400);
    let made: ReturnType<typeof verifyRegistration>;
    try {
      if (!challenge) throw new Error('too late');
      made = verifyRegistration(JSON.parse(field('answer', 16_000)) as RegistrationAnswer, { challenge, origin, rpId });
    } catch {
      return accountPage(me, { text: said.accountPasskeyFailed, failed: true }, 400);
    }
    if (await one('SELECT credential FROM visitor_passkeys WHERE credential = ?', [made.id])) return accountPage(me, { text: said.accountPasskeyFailed, failed: true }, 400);
    const named = field('name', 80).trim() || said.accountPasskeys;
    await db.run('INSERT INTO visitor_passkeys (credential, visitor_id, label, public_key, alg, sign_count, transports, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)', [
      made.id,
      me.id,
      named,
      made.publicKey,
      made.alg,
      made.signCount,
      made.transports.join(' '),
      new Date().toISOString(),
    ]);
    return to('/_/account', 'passkey');
  }

  /** `/_/account/passkeys/remove`. */
  async function accountPasskeysRemove(visit: Visit): Promise<Response> {
    const { request, me, post, field, said, to, accountPage } = visit;
    if (!me || !post) return to('/_/account');
    if (!(await provedHere(request))) return accountPage(me, { text: said.accountProveFirst, failed: true }, 403, true);
    await db.run('DELETE FROM visitor_passkeys WHERE credential = ? AND visitor_id = ?', [field('id', 255), me.id]);
    return to('/_/account', 'unpasskeyed');
  }

  /** `/_/account/picture`. */
  async function accountPicture(visit: Visit): Promise<Response> {
    const { me, post, sent, said, to, accountPage } = visit;
    if (!me) return to('/_/account');
    if (!post) {
      // Their own picture, for My account: theirs only, never kept by a cache.
      const kept = await store.visitorPicture(me.id);
      return kept ? new Response(kept.bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/webp', 'cache-control': 'private, max-age=3600' } }) : plain('not found', 404);
    }
    if (sent?.remove) {
      await store.setVisitorPicture(me.id, null);
      return to('/_/account', 'unpictured');
    }
    if ((await shared.hit(`visitor-picture:${me.id}`, HOUR)) > PICTURES_PER_HOUR) return accountPage(me, { text: said.accountTooMany, failed: true }, 429);
    const made = sent?.bytes ? await profilePicture(sent.bytes) : null;
    if (!made) return accountPage(me, { text: said.accountPictureBad, failed: true }, 400);
    await store.setVisitorPicture(me.id, made);
    return to('/_/account', 'picture');
  }

  /** `/_/account/data`. */
  async function accountData(visit: Visit): Promise<Response> {
    const { me, password, to } = visit;
    if (!me) return to('/_/account');
    const { password: _hidden, invited: _invited, ...account } = me;
    // Their picture, as it is kept (ADR 0130).
    const picture = await store.visitorPicture(me.id);
    const mine = { ...(picture ? { ...account, picture: `data:image/webp;base64,${Buffer.from(picture.bytes).toString('base64')}` } : account), ...(await passkeysShown(me.id)), ...(await identitiesShown(me.id)) };
    // With what each extension keeps of them: their courses, their bookings (ADR 0089 step 6).
    const kept = (await deps.data?.(me.id)) ?? {};
    return new Response(JSON.stringify(Object.keys(kept).length ? { ...mine, extensions: kept } : mine, null, 2), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'content-disposition': 'attachment; filename="my-account.json"' },
    });
  }

  /** `/_/account/profile`. */
  async function accountProfile(visit: Visit): Promise<Response> {
    const { request, ip, me, post, sent, field, said, name, email, to, mailReady, linkUrl, accountPage } = visit;
    if (!me || !post) return to('/_/account');
    const named = field('name', 120).trim();
    const address = cleanEmail(field('email', 300));
    if (!named || !address) return accountPage(me, { text: said.accountInvalid, failed: true }, 400);
    await db.run('UPDATE visitors SET name = ? WHERE id = ?', [named, me.id]);
    if (address === me.email) return to('/_/account', 'saved');
    // A new address only once it is them (audit of 2026-12-24): the name is kept either way.
    if (!(await provedHere(request))) return accountPage({ ...me, name: named }, { text: said.accountProveFirst, failed: true }, 403, true);
    // A new address is confirmed by a link sent to it; whether another account has it is never said.
    if (!(await mailReady())) return accountPage({ ...me, name: named }, { text: said.accountNoMail, failed: true }, 503);
    if (!(await byEmail(address)) && (await mayMail(address, ip))) await enqueue(address, 'confirm', me.language, { name: named, link: linkUrl(await makeLink('email', me.id, { email: address })) });
    return accountPage({ ...me, name: named }, { text: said.accountEmailSent.replace('{email}', address) });
  }

  /** `/_/account/password`. */
  async function accountPassword(visit: Visit): Promise<Response> {
    const { request, ip, settings, me, post, field, said, password, to, secure, accountPage, hasPassword, passwordProblem } = visit;
    if (!me || !post) return to('/_/account');
    if (await tooMany(me.email, ip)) return accountPage(me, { text: said.accountTooMany, failed: true }, 429);
    // One without a password sets a first one, while passwords are offered (ADR 0138 d6).
    if (!hasPassword(me) && !settings.ways.password) return to('/_/account');
    // A first password is a way to sign in, and would then confirm it is them: set only once it is them.
    if (!hasPassword(me) && !(await provedHere(request))) return accountPage(me, { text: said.accountProveFirst, failed: true }, 403, true);
    if (hasPassword(me) && !(await checkHash(field('current', PASSWORD_MAX + 1), me.password))) {
      await failed(me.email, ip);
      return accountPage(me, { text: said.accountWrong, failed: true }, 401);
    }
    const chosen = field('password', PASSWORD_MAX + 1);
    const weak = passwordProblem(chosen);
    if (weak) return accountPage(me, { text: weak, failed: true }, 400);
    await db.run('UPDATE visitors SET password = ? WHERE id = ?', [await Bun.password.hash(chosen, { algorithm: 'argon2id' }), me.id]);
    // Signed out everywhere else; signed in here again.
    await db.run('DELETE FROM visitor_sessions WHERE visitor_id = ?', [me.id]);
    return to('/_/account', 'password', { 'set-cookie': cookie(secure, await startSession(me.id), SESSION_DAYS * 86_400) });
  }

  /** `/_/account/delete`. */
  async function accountDelete(visit: Visit): Promise<Response> {
    const { ip, me, post, fields, field, said, name, to, secure, accountPage, hasPassword, sure } = visit;
    if (!me || !post) return to('/_/account');
    if (await tooMany(me.email, ip)) return accountPage(me, { text: said.accountTooMany, failed: true }, 429);
    if (!hasPassword(me) ? fields.get('sure') !== 'yes' : !(await checkHash(field('current', PASSWORD_MAX + 1), me.password))) {
      await failed(me.email, ip);
      return accountPage(me, { text: said.accountWrong, failed: true }, 401);
    }
    await enqueue(me.email, 'deleted', me.language, { name: me.name, link: '' });
    await remove(me.id);
    return to('/_/account', 'deleted', { 'set-cookie': cookie(secure, '', 0) });
  }

  /** `/_/account/signout`. */
  async function accountSignout(visit: Visit): Promise<Response> {
    const { secret, post, to, secure } = visit;
    if (!post) return to('/_/account');
    if (secret) await db.run('DELETE FROM visitor_sessions WHERE id = ?', [hashed(secret)]);
    return to('/_/account', 'out', { 'set-cookie': cookie(secure, '', 0) });
  }

  /** Each page of My account, by its address. */
  const ACCOUNT_PAGES = new Map<string, (visit: Visit) => Promise<Response>>([
    ['/_/account', accountHome],
    ['/_/account/signin', accountSignin],
    ['/_/account/signup', accountSignup],
    ['/_/account/forgot', accountForgot],
    ['/_/account/link', accountLink],
    ['/_/account/code', accountCode],
    ['/_/account/code/check', accountCodeCheck],
    ['/_/account/code/finish', accountCodeFinish],
    ['/_/account/passkey', accountPasskey],
    ['/_/account/prove', accountProve],
    ['/_/account/passkeys', accountPasskeys],
    ['/_/account/passkeys/remove', accountPasskeysRemove],
    ['/_/account/picture', accountPicture],
    ['/_/account/data', accountData],
    ['/_/account/profile', accountProfile],
    ['/_/account/password', accountPassword],
    ['/_/account/delete', accountDelete],
    ['/_/account/signout', accountSignout],
  ]);

  const json = (data: unknown, status = 200): Response =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

  /** The address the admin was last opened at, for a site without its own address yet. */
  let adminOrigin = '';
  /** Settings → Visitor accounts: who has an account, inviting, their data, removing, and what could not be sent. */
  const listed = async (settings?: VisitorSettings) => ({
    settings: shownVisitorSettings(settings ?? normalizeVisitorSettings(await store.visitorSettings())),
    // Where each provider sends visitors back: the address the owner gives it (ADR 0138 d5).
    // The site's own address, or the one the admin is opened at, which serves the site too.
    ...(await (async () => {
      try {
        const own = new URL((await siteOf()).url);
        if (own.protocol === 'https:' || own.protocol === 'http:') return { returnTo: `${own.origin}/_/account/with/`, siteAddress: true };
      } catch {
        // No address set.
      }
      return { returnTo: adminOrigin ? `${adminOrigin}/_/account/with/` : '', siteAddress: false };
    })()),
    mail: (await siteMailer(store, deps.mail)) !== null,
    visitors: await (async () => {
      const held = new Map<string, string[]>();
      for (const r of await db.rows<Row>('SELECT visitor_id, level FROM visitor_levels ORDER BY level')) held.set(String(r.visitor_id), [...(held.get(String(r.visitor_id)) ?? []), String(r.level)]);
      const pictured = await store.visitorsWithPictures();
      // Whether each gave a picture, and where it is served (ADR 0130), so the owner sees it and may take it away.
      return (await db.rows<Row>('SELECT * FROM visitors ORDER BY created_at DESC, email')).map((r) => ({
        ...asVisitor(r),
        levels: held.get(String(r.id)) ?? [],
        ...(pictured.has(String(r.id)) ? { picture: publicId(String(r.id)) } : {}),
      }));
    })(),
    waiting: await mails.waiting(),
    failed: await mails.failed(),
  });

  async function admin(request: Request, url: URL, _me: User, body: Record<string, unknown>): Promise<Response> {
    adminOrigin = url.origin;
    const route = `${request.method} ${url.pathname}`;
    const id = url.searchParams.get('id') ?? String(body.id ?? '');
    switch (route) {
      case 'GET /api/visitors':
        return json(await listed());
      case 'PUT /api/visitors': {
        // A level the owner took away is taken from everyone who held it.
        const known = normalizeVisitorSettings(await store.visitorSettings()).levels.map((l) => l.id);
        const gone = known.length ? `WHERE level NOT IN (${known.map(() => '?').join(', ')})` : '';
        const held = new Set((await db.rows<Row>(`SELECT DISTINCT visitor_id FROM visitor_levels ${gone}`, known)).map((r) => String(r.visitor_id)));
        const before = new Map<string, string[]>();
        for (const visitorId of held) before.set(visitorId, await levelsOf(visitorId));
        await db.run(`DELETE FROM visitor_levels ${gone}`, known);
        // Each member who lost a level is told of, as when the owner takes it from them (ADR 0064 d7).
        for (const [visitorId, had] of before) await changed(visitorId, had, await levelsOf(visitorId));
        return json(await listed());
      }
      case 'PUT /api/visitors/levels': {
        // The owner gives and takes a visitor's levels (ADR 0064 d3).
        const visitor = await byId(id);
        if (!visitor) return json({ error: 'nobody has that account' }, 404);
        await setLevels(visitor.id, Array.isArray(body.levels) ? body.levels.map(String) : []);
        return json(await listed());
      }
      case 'POST /api/visitors': {
        // An invitation (ADR 0064 d2): the owner gives the address, the visitor chooses the rest from the link.
        const address = cleanEmail(String(body.email ?? ''));
        if (!address) return json({ error: 'that is not an email address' }, 400);
        if (await byEmail(address)) return json({ error: 'someone already has an account with that address' }, 409);
        if ((await siteMailer(store, deps.mail)) === null) return json({ error: 'an invitation is sent by e-mail: set a mail server in Settings → E-mail first' }, 409);
        const site = await siteOf();
        const language = [site.language, ...site.languages].includes(String(body.language ?? '')) ? String(body.language) : site.language;
        const visitorId = crypto.randomUUID();
        await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)', [visitorId, address, String(body.name ?? '').trim().slice(0, 120), '', language, new Date().toISOString()]);
        const secret = await makeLink('invite', visitorId);
        const linkUrl = `${baseOf(site, url)}/_/account/link?k=${secret}${language === site.language ? '' : `&l=${encodeURIComponent(language)}`}`;
        await enqueue(address, 'invite', language, { name: '', link: linkUrl });
        return json(await listed());
      }
      case 'DELETE /api/visitors': {
        const visitor = await byId(id);
        if (!visitor) return json({ error: 'nobody has that account' }, 404);
        if (visitor.confirmedAt) await enqueue(visitor.email, 'deleted', visitor.language, { name: visitor.name, link: '' });
        await remove(visitor.id);
        return json(await listed());
      }
      case 'DELETE /api/visitors/picture': {
        // A picture the owner finds unfit (ADR 0130): taken away; the visitor may give another.
        const visitor = await byId(id);
        if (!visitor) return json({ error: 'nobody has that account' }, 404);
        await store.setVisitorPicture(visitor.id, null);
        return json(await listed());
      }
      case 'GET /api/visitors/data': {
        // What a visitor may download themselves, for the owner to give them (ADR 0064 d6).
        const visitor = await byId(id);
        if (!visitor) return json({ error: 'nobody has that account' }, 404);
        const { password: _hidden, invited: _invited, ...account } = visitor;
        const picture = await store.visitorPicture(visitor.id);
        const data = { ...(picture ? { ...account, picture: `data:image/webp;base64,${Buffer.from(picture.bytes).toString('base64')}` } : account), ...(await passkeysShown(visitor.id)), ...(await identitiesShown(visitor.id)) };
        const kept = (await deps.data?.(visitor.id)) ?? {};
        return json({ visitor: Object.keys(kept).length ? { ...data, extensions: kept } : data, language: languageName(visitor.language) });
      }
      case 'GET /api/visitors/sections': {
        // What a visitor has, as My account shows it to them: the shop's orders, their courses (ADR 0089 d2, People → Visitors).
        const visitor = await byId(id);
        if (!visitor) return json({ error: 'nobody has that account' }, 404);
        const asked = (url.searchParams.get('l') ?? '').toLowerCase();
        return json({ sections: deps.sections ? await deps.sections(visitor.id, /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(asked) ? asked : visitor.language) : [] });
      }
      case 'POST /api/visitors/retry':
        await mails.retry(id);
        return json(await listed());
      case 'DELETE /api/visitors/failed':
        await mails.drop(id);
        return json(await listed());
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** A page for visitors signed in, or for members (ADR 0064 d4): null when this visitor may see it. */
  async function guard(request: Request, url: URL, audience: Audience, asked: string): Promise<Response | null> {
    const me = await sessionVisitor(cookieOf(request));
    if (me && mayView(audience, me.levels)) return null;
    // Those an extension lets in (ADR 0089 d7): asked of it, for this visitor and this entry.
    if (me && audience.who === 'extension' && (await deps.access?.(audience.extension, me.id, audience.entry ?? '').catch(() => false))) return null;
    const site = await siteOf();
    const settings = normalizeVisitorSettings(await store.visitorSettings());
    const language = languageOf(site, asked, null);
    const query = language === site.language ? '' : `?l=${encodeURIComponent(language)}`;
    const { said, form, email, password, link: linkTo } = parts(language, query);
    const frame = await deps.frame(language);
    if (frame === null) return plain('nothing is published yet', 404);
    let inside: string;
    if (me) inside = `<p class="lead" data-members-level>${escape(audience.who === 'extension' ? said.membersAccess : said.membersLevel)}</p><p>${linkTo('', said.myAccount)}</p>`;
    else {
      const back = backOf(url.pathname) || '/';
      const signupLink = settings.signup === 'open' ? `<p>${escape(said.accountNoAccount)} ${linkTo('/signup', said.accountSignUp)}</p>` : '';
      inside =
        `<p class="lead" data-members-sign-in>${escape(audience.who === 'signed' ? said.membersSigned : said.membersSignIn)}</p>` +
        form('/signin', email('', 'username') + password(said.accountPassword, 'current-password'), said.accountSignIn, { back }) +
        `<p>${linkTo('/forgot', said.accountForgot)}</p>${signupLink}`;
    }
    return page(framed(frame, said.members, inside), 403);
  }

  /** A member as an extension reads them (ADR 0064 d7): only an account whose address is confirmed. */
  const member = (visitor: (Visitor & { password: string }) | null) =>
    visitor?.confirmedAt ? { id: visitor.id, name: visitor.name, email: visitor.email, language: visitor.language, levels: visitor.levels } : null;
  const confirmed = async (id: unknown): Promise<Visitor & { password: string }> => {
    const visitor = typeof id === 'string' && id.length <= 100 ? await byId(id) : null;
    if (!visitor?.confirmedAt) throw new Error('no member has that id');
    return visitor;
  };
  const named = async (level: unknown): Promise<string> => {
    const found = normalizeVisitorSettings(await store.visitorSettings()).levels.find((l) => l.id === level);
    if (!found) throw new Error(`"${String(level).slice(0, 40)}" is not one of the levels the owner named`);
    return found.id;
  };

  /** What extensions are lent (ADR 0064 d7), each call checked here as well as by the host. */
  const lent: AccountsLent = {
    get: async (id) => member(typeof id === 'string' && id.length <= 100 ? await byId(id) : null),
    find: async (email) => member(cleanEmail(String(email).slice(0, 300)) ? await byEmail(cleanEmail(String(email).slice(0, 300))) : null),
    levels: async () => normalizeVisitorSettings(await store.visitorSettings()).levels,
    give: async (id, level) => {
      const visitor = await confirmed(id);
      return setLevels(visitor.id, [...visitor.levels, await named(level)]);
    },
    take: async (id, level) => {
      const visitor = await confirmed(id);
      const taken = await named(level);
      return setLevels(visitor.id, visitor.levels.filter((l) => l !== taken));
    },
    send: async (id, mail, link) => {
      const visitor = await confirmed(id);
      // Enough for what a visitor needs to hear from a site; too few to fill their mailbox.
      if ((await shared.hit(`visitor-mail-lent:${visitor.id}`, HOUR)) > LENT_MAILS_PER_VISITOR) throw new Error(`a visitor is sent at most ${LENT_MAILS_PER_VISITOR} messages an hour by extensions`);
      const site = await siteOf();
      if (mail === 'welcome') return enqueue(visitor.email, 'welcome', visitor.language, { name: visitor.name, link });
      const words = mail.words(visitor.language);
      const values: Record<string, string> = { name: visitor.name, link, site: site.name };
      const fill = (text: string): string => text.replace(/\{(name|link|site)\}/g, (_whole, key: string) => values[key] as string);
      await queue(visitor.email, mail.what, { subject: fill(words.subject).replace(/[\r\n]+/g, ' ').slice(0, 300), text: fill(words.text) });
    },
    visitor: async (request) => {
      const me = await sessionVisitor(cookieOf(request));
      return me ? { id: me.id, levels: me.levels } : null;
    },
  };

  return { fetch, chores, admin, guard, lent };
}
