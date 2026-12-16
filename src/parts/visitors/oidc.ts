/**
 * Signing in with Google, Apple, Microsoft and Facebook (ADR 0138 d1, d5):
 * OpenID Connect, written here with WebCrypto alone, so it runs the same on
 * Bun and on Cloudflare (ADR 0116). No library.
 *
 * The authorization-code flow: the visitor is sent to the provider with a
 * `state` (this browser's), a `nonce` (this sign-in's) and, where the
 * provider takes it, a PKCE challenge; the provider sends them back with a
 * code; the code is exchanged, server to server, for an `id_token`; its
 * signature is checked against the keys the provider publishes, then its
 * issuer, audience, time and nonce. Only who the person is at the provider
 * (`sub`), their address, whether the provider vouches for it, and their name
 * are read. No token is kept.
 *
 * Each provider is one short description below; their quirks were checked
 * against the Arctic library's provider code (Pilcrow's, Lucia's author):
 * Apple takes no PKCE, sends its answer as a form (`form_post`) and wants a
 * secret the site signs itself from its `.p8` key; Microsoft's issuer names
 * the person's tenant; Facebook's code flow needs PKCE and `openid`, and its
 * token is fetched with GET.
 */

import { type ProviderApp, type ProviderName, PROVIDER_NAMES } from './providers.ts';

export { type ProviderApp, type ProviderName, PROVIDER_NAMES };

/** What one provider answered, once its token is checked. */
export interface Identity {
  provider: ProviderName;
  subject: string;
  email: string;
  /** The provider vouches that the address is the person's (ADR 0138 d6). */
  verified: boolean;
  name: string;
}

interface Description {
  authorize: (app: ProviderApp) => string;
  token: (app: ProviderApp) => string;
  keys: string;
  /** Whether the token's issuer is this provider's. */
  issuer: (iss: string, claims: Record<string, unknown>, app: ProviderApp) => boolean;
  scope: string;
  pkce: boolean;
  /** The provider sends its answer as a form (POST), not in the address. */
  formPost?: boolean;
  /** The token is asked for with GET, its fields in the address. */
  tokenGet?: boolean;
  /** Whether the provider vouches for the address, from the token's claims. */
  verified: (claims: Record<string, unknown>) => boolean;
}

const yes = (value: unknown): boolean => value === true || value === 'true';
const tenantOf = (app: ProviderApp): string => app.tenant || 'common';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DESCRIPTIONS: Record<ProviderName, Description> = {
  google: {
    authorize: () => 'https://accounts.google.com/o/oauth2/v2/auth',
    token: () => 'https://oauth2.googleapis.com/token',
    keys: 'https://www.googleapis.com/oauth2/v3/certs',
    issuer: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
    scope: 'openid email profile',
    pkce: true,
    verified: (claims) => yes(claims.email_verified),
  },
  apple: {
    authorize: () => 'https://appleid.apple.com/auth/authorize',
    token: () => 'https://appleid.apple.com/auth/token',
    keys: 'https://appleid.apple.com/auth/keys',
    issuer: (iss) => iss === 'https://appleid.apple.com',
    // Apple's scopes; asking for them is what makes it answer by form_post.
    scope: 'name email',
    pkce: false,
    formPost: true,
    verified: (claims) => yes(claims.email_verified),
  },
  microsoft: {
    authorize: (app) => `https://login.microsoftonline.com/${tenantOf(app)}/oauth2/v2.0/authorize`,
    token: (app) => `https://login.microsoftonline.com/${tenantOf(app)}/oauth2/v2.0/token`,
    keys: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
    // The issuer names the person's tenant; an app made for one tenant takes only that one.
    issuer: (iss, claims, app) => {
      const tid = typeof claims.tid === 'string' ? claims.tid : '';
      if (!GUID.test(tid) || iss !== `https://login.microsoftonline.com/${tid}/v2.0`) return false;
      return !GUID.test(app.tenant) || app.tenant.toLowerCase() === tid.toLowerCase();
    },
    scope: 'openid email profile',
    pkce: true,
    // Microsoft lets an organization type any address: only `xms_edov` (an optional claim the owner adds) vouches for it.
    verified: (claims) => yes(claims.xms_edov),
  },
  facebook: {
    authorize: () => 'https://www.facebook.com/dialog/oauth',
    token: () => 'https://graph.facebook.com/oauth/access_token',
    keys: 'https://www.facebook.com/.well-known/oauth/openid/jwks/',
    issuer: (iss) => iss === 'https://www.facebook.com',
    scope: 'openid email public_profile',
    pkce: true,
    tokenGet: true,
    // Never taken on its word: a code is always asked before an account is made or linked (ADR 0138 d6).
    verified: () => false,
  },
};

export const answersByForm = (provider: ProviderName): boolean => DESCRIPTIONS[provider].formPost === true;

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const random = (): string => b64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async (text: string): Promise<string> => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

/** What one sign-in keeps while the visitor is at the provider. */
export interface Started {
  url: string;
  state: string;
  nonce: string;
  verifier: string;
}

/** The address the visitor is sent to, and what is kept to check the answer. */
export async function start(provider: ProviderName, app: ProviderApp, redirect: string): Promise<Started> {
  const d = DESCRIPTIONS[provider];
  const state = random();
  const nonce = random();
  const verifier = d.pkce ? random() : '';
  const url = new URL(d.authorize(app));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', app.id);
  url.searchParams.set('redirect_uri', redirect);
  url.searchParams.set('scope', d.scope);
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  if (d.formPost) url.searchParams.set('response_mode', 'form_post');
  if (d.pkce) {
    url.searchParams.set('code_challenge', await sha256(verifier));
    url.searchParams.set('code_challenge_method', 'S256');
  }
  if (provider === 'google' || provider === 'microsoft') url.searchParams.set('prompt', 'select_account');
  return { url: url.toString(), state, nonce, verifier };
}

/** Apple's client secret: a JWT the site signs with its `.p8` key (ES256), good for five minutes. */
export async function appleSecret(app: ProviderApp, now = Date.now()): Promise<string> {
  const der = Buffer.from(app.secret.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const at = Math.floor(now / 1000);
  const head = b64url(new TextEncoder().encode(JSON.stringify({ alg: 'ES256', kid: app.key, typ: 'JWT' })));
  const body = b64url(new TextEncoder().encode(JSON.stringify({ iss: app.team, iat: at, exp: at + 300, aud: 'https://appleid.apple.com', sub: app.id })));
  // WebCrypto signs ECDSA as r‖s, which is what a JWT wants.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(signature)}`;
}

/** The providers' published keys, kept an hour; asked again, at most once a minute, for a key not yet seen. */
interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
  alg?: string;
}
const keysKept = new Map<string, { at: number; keys: Jwk[] }>();
const KEYS_MS = 3_600_000;
const KEYS_AGAIN_MS = 60_000;
async function keyFor(url: string, kid: string, fetcher: typeof fetch, now: number): Promise<Jwk | null> {
  const kept = keysKept.get(url);
  const found = kept && now - kept.at < KEYS_MS ? kept.keys.find((k) => k.kid === kid) : undefined;
  if (found) return found;
  if (kept && now - kept.at < KEYS_AGAIN_MS) return null;
  const response = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`the provider's keys could not be read (${response.status})`);
  const keys = ((await response.json()) as { keys?: Jwk[] }).keys ?? [];
  keysKept.set(url, { at: now, keys });
  return keys.find((k) => k.kid === kid) ?? null;
}
/** Forgets the keys kept (the tests change providers). */
export const forgetKeys = (): void => keysKept.clear();

const fromB64url = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64url'));
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Checks an `id_token` (RS256) and returns its claims; any doubt is an error. */
export async function verifyIdToken(
  provider: ProviderName,
  app: ProviderApp,
  token: string,
  nonce: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<Record<string, unknown>> {
  if (!JWT.test(token) || token.length > 16_000) throw new Error('the provider sent no valid token');
  const [head, body, signature] = token.split('.') as [string, string, string];
  const header = JSON.parse(Buffer.from(head, 'base64url').toString()) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error(`the token is signed with ${String(header.alg)}, not RS256`);
  const d = DESCRIPTIONS[provider];
  const jwk = await keyFor(d.keys, header.kid, fetcher, now);
  if (!jwk || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw new Error('the token is signed with a key the provider does not publish');
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(signature), new TextEncoder().encode(`${head}.${body}`)))) throw new Error('the token\'s signature is wrong');
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
  const at = now / 1000;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!d.issuer(String(claims.iss ?? ''), claims, app)) throw new Error(`the token comes from ${String(claims.iss)}, not from ${PROVIDER_NAMES[provider]}`);
  if (!audience.includes(app.id)) throw new Error('the token is for another app');
  // A minute's leeway for clocks.
  if (typeof claims.exp !== 'number' || claims.exp < at - 60) throw new Error('the token has run out');
  if (typeof claims.iat === 'number' && claims.iat > at + 60) throw new Error('the token is from the future');
  if (claims.nonce !== nonce) throw new Error('the token is not for this sign-in');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw new Error('the token names nobody');
  return claims;
}

/** The code exchanged for the token, server to server, and the person read from it. */
export async function finish(
  provider: ProviderName,
  app: ProviderApp,
  redirect: string,
  code: string,
  kept: { nonce: string; verifier: string },
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<Identity> {
  const d = DESCRIPTIONS[provider];
  const fields = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: app.id, client_secret: provider === 'apple' ? await appleSecret(app, now) : app.secret });
  if (d.pkce) fields.set('code_verifier', kept.verifier);
  const tokenUrl = d.token(app);
  const response = await fetcher(d.tokenGet ? `${tokenUrl}?${fields}` : tokenUrl, {
    method: d.tokenGet ? 'GET' : 'POST',
    headers: { accept: 'application/json', ...(d.tokenGet ? {} : { 'content-type': 'application/x-www-form-urlencoded' }) },
    ...(d.tokenGet ? {} : { body: fields.toString() }),
    signal: AbortSignal.timeout(10_000),
  });
  const answer = (await response.json().catch(() => ({}))) as { id_token?: unknown; error?: unknown; error_description?: unknown; error_message?: unknown };
  if (!response.ok || typeof answer.id_token !== 'string') {
    const said = [answer.error, answer.error_description ?? (answer.error as { message?: unknown } | undefined)?.message].filter((x) => typeof x === 'string').join(': ');
    throw new Error(`${PROVIDER_NAMES[provider]} refused the code (${response.status})${said ? `: ${said.slice(0, 300)}` : ''}`);
  }
  const claims = await verifyIdToken(provider, app, answer.id_token, kept.nonce, fetcher, now);
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase().slice(0, 254) : '';
  const name = typeof claims.name === 'string' ? claims.name : [claims.given_name, claims.family_name].filter((x) => typeof x === 'string').join(' ');
  return { provider, subject: String(claims.sub), email, verified: Boolean(email) && d.verified(claims), name: name.trim().slice(0, 120) };
}

/** Apple sends the name only the first time, beside the code, in a field of its form (`user`). */
export function appleName(user: string): string {
  try {
    const parsed = JSON.parse(user) as { name?: { firstName?: unknown; lastName?: unknown } };
    return [parsed.name?.firstName, parsed.name?.lastName].filter((x) => typeof x === 'string').join(' ').trim().slice(0, 120);
  } catch {
    return '';
  }
}
