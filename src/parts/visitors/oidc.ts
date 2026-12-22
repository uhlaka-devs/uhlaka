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
 * Hardened on 2026-12-18 (ADR 0138, amended): each provider has its own
 * list of the algorithms its tokens may be signed with (`none` and every
 * HS* are refused whatever a list says); `azp` is checked when it is there
 * and required when the token names several audiences; and a provider that
 * publishes `/.well-known/openid-configuration` can be described from it
 * (`describeIssuer`), its keys kept and asked again for a key not yet seen,
 * so a provider of the same kind can be added later without new code.
 *
 * Each provider is one short description below; their quirks were checked
 * against the Arctic library's provider code (Pilcrow's, Lucia's author):
 * Apple takes no PKCE, sends its answer as a form (`form_post`) and wants a
 * secret the site signs itself from its `.p8` key; Microsoft's issuer names
 * the person's tenant; Facebook's code flow needs PKCE and `openid`, and its
 * token is fetched with GET.
 */

import { type ProviderApp, providerLabel, type ProviderName, PROVIDER_NAMES } from './providers.ts';

export { type ProviderApp, type ProviderName, PROVIDER_NAMES };

/** The four described here; `openid` is described from its issuer when it is used. */
export type KnownProvider = Exclude<ProviderName, 'openid'>;

/** What one provider answered, once its token is checked. */
export interface Identity {
  provider: ProviderName;
  subject: string;
  email: string;
  /** The provider vouches that the address is the person's (ADR 0138 d6). */
  verified: boolean;
  name: string;
}

/** The algorithms a token may be signed with, here: RSA (PKCS#1 v1.5 and PSS) and ECDSA, by public keys alone. */
export const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384'] as const;
export type Algorithm = (typeof ALGORITHMS)[number];
/** Never taken, whatever a provider's list says: no signature, or one made with a secret the site shares. */
const NEVER = /^(none|HS\d+)$/i;

/** One provider: where the visitor is sent, where the code is exchanged, its keys, and how its tokens are checked. */
export interface Description {
  /** Its name, in the errors the owner reads. */
  label: string;
  authorize: (app: ProviderApp) => string;
  token: (app: ProviderApp) => string;
  keys: string;
  /** Whether the token's issuer is this provider's. */
  issuer: (iss: string, claims: Record<string, unknown>, app: ProviderApp) => boolean;
  /** The algorithms its tokens may be signed with (the allow-list): any other is refused. */
  algorithms: readonly Algorithm[];
  scope: string;
  pkce: boolean;
  /** The provider sends its answer as a form (POST), not in the address. */
  formPost?: boolean;
  /** The token is asked for with GET, its fields in the address. */
  tokenGet?: boolean;
  /** Asks the person which of their accounts, every time. */
  selectAccount?: boolean;
  /** The client secret, when the site makes it (Apple's, signed with its `.p8` key). */
  secret?: (app: ProviderApp, now: number) => Promise<string>;
  /** Whether the provider vouches for the address, from the token's claims. */
  verified: (claims: Record<string, unknown>) => boolean;
}

const yes = (value: unknown): boolean => value === true || value === 'true';
const tenantOf = (app: ProviderApp): string => app.tenant || 'common';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DESCRIPTIONS: Record<KnownProvider, Description> = {
  google: {
    label: PROVIDER_NAMES.google,
    authorize: () => 'https://accounts.google.com/o/oauth2/v2/auth',
    token: () => 'https://oauth2.googleapis.com/token',
    keys: 'https://www.googleapis.com/oauth2/v3/certs',
    issuer: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
    algorithms: ['RS256'],
    scope: 'openid email profile',
    pkce: true,
    selectAccount: true,
    verified: (claims) => yes(claims.email_verified),
  },
  apple: {
    label: PROVIDER_NAMES.apple,
    authorize: () => 'https://appleid.apple.com/auth/authorize',
    token: () => 'https://appleid.apple.com/auth/token',
    keys: 'https://appleid.apple.com/auth/keys',
    issuer: (iss) => iss === 'https://appleid.apple.com',
    algorithms: ['RS256'],
    // Apple's scopes; asking for them is what makes it answer by form_post.
    scope: 'name email',
    pkce: false,
    formPost: true,
    secret: (app, now) => appleSecret(app, now),
    verified: (claims) => yes(claims.email_verified),
  },
  microsoft: {
    label: PROVIDER_NAMES.microsoft,
    authorize: (app) => `https://login.microsoftonline.com/${tenantOf(app)}/oauth2/v2.0/authorize`,
    token: (app) => `https://login.microsoftonline.com/${tenantOf(app)}/oauth2/v2.0/token`,
    keys: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
    // The issuer names the person's tenant; an app made for one tenant takes only that one.
    issuer: (iss, claims, app) => {
      const tid = typeof claims.tid === 'string' ? claims.tid : '';
      if (!GUID.test(tid) || iss !== `https://login.microsoftonline.com/${tid}/v2.0`) return false;
      return !GUID.test(app.tenant) || app.tenant.toLowerCase() === tid.toLowerCase();
    },
    algorithms: ['RS256'],
    scope: 'openid email profile',
    pkce: true,
    selectAccount: true,
    // Microsoft lets an organization type any address: only `xms_edov` (an optional claim the owner adds) vouches for it.
    verified: (claims) => yes(claims.xms_edov),
  },
  facebook: {
    label: PROVIDER_NAMES.facebook,
    authorize: () => 'https://www.facebook.com/dialog/oauth',
    token: () => 'https://graph.facebook.com/oauth/access_token',
    keys: 'https://www.facebook.com/.well-known/oauth/openid/jwks/',
    issuer: (iss) => iss === 'https://www.facebook.com',
    algorithms: ['RS256'],
    scope: 'openid email public_profile',
    pkce: true,
    tokenGet: true,
    // Never taken on its word: a code is always asked before an account is made or linked (ADR 0138 d6).
    verified: () => false,
  },
};

/** A provider's description, for the tests and for what is built on these four. */
export const describeProvider = (provider: KnownProvider): Description => DESCRIPTIONS[provider];

export const answersByForm = (provider: ProviderName): boolean => provider !== 'openid' && DESCRIPTIONS[provider].formPost === true;

/**
 * Any other provider (ADR 0131 d2, ADR 0138 a5): described from the owner's
 * issuer by its discovery document, every asymmetric algorithm it offers
 * allowed (never `none` or HS*), PKCE always, named as the owner named it.
 */
export const describeOther = (app: ProviderApp, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Description> =>
  describeIssuer(app.issuer, { label: providerLabel('openid', app), algorithms: ALGORITHMS, pkce: true }, fetcher, now);

/** The description of the provider named: one of the four, or the owner's other one, read from its issuer. */
export const descriptionOf = async (provider: ProviderName, app: ProviderApp, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Description> =>
  provider === 'openid' ? describeOther(app, fetcher, now) : DESCRIPTIONS[provider];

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
export const start = async (provider: ProviderName, app: ProviderApp, redirect: string, fetcher: typeof fetch = fetch): Promise<Started> => startWith(await descriptionOf(provider, app, fetcher), app, redirect);

/** The same, for any provider described. */
export async function startWith(d: Description, app: ProviderApp, redirect: string): Promise<Started> {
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
  if (d.selectAccount) url.searchParams.set('prompt', 'select_account');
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
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
}
const keysKept = new Map<string, { at: number; keys: Jwk[] }>();
const KEYS_MS = 3_600_000;
const KEYS_AGAIN_MS = 60_000;
async function keyFor(url: string, kid: string, fetcher: typeof fetch, now: number): Promise<Jwk | null> {
  const kept = keysKept.get(url);
  const found = kept && now - kept.at < KEYS_MS ? kept.keys.find((k) => k.kid === kid) : undefined;
  if (found) return found;
  // A key not yet seen: the provider may have turned its keys. Asked again, but not more than once a minute.
  if (kept && now - kept.at < KEYS_AGAIN_MS) return null;
  const response = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`the provider's keys could not be read (${response.status})`);
  const keys = ((await response.json()) as { keys?: Jwk[] }).keys ?? [];
  keysKept.set(url, { at: now, keys: Array.isArray(keys) ? keys : [] });
  return (Array.isArray(keys) ? keys : []).find((k) => k.kid === kid) ?? null;
}
/** Forgets the keys and the discovery documents kept (the tests change providers). */
export const forgetKeys = (): void => {
  keysKept.clear();
  discovered.clear();
};

const fromB64url = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64url'));
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** How WebCrypto reads a key and checks a signature, for each algorithm allowed. */
function verifier(alg: Algorithm, jwk: Jwk): { key: JsonWebKey; importAs: RsaHashedImportParams | EcKeyImportParams; verifyAs: AlgorithmIdentifier | RsaPssParams | EcdsaParams } | null {
  const bits = alg.slice(2);
  const hash = `SHA-${bits}`;
  if (alg.startsWith('ES')) {
    const curve = alg === 'ES256' ? 'P-256' : 'P-384';
    if (jwk.kty !== 'EC' || jwk.crv !== curve || !jwk.x || !jwk.y) return null;
    return { key: { kty: 'EC', crv: curve, x: jwk.x, y: jwk.y, ext: true }, importAs: { name: 'ECDSA', namedCurve: curve }, verifyAs: { name: 'ECDSA', hash } };
  }
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) return null;
  const key = { kty: 'RSA', n: jwk.n, e: jwk.e, ext: true };
  if (alg.startsWith('PS')) return { key, importAs: { name: 'RSA-PSS', hash }, verifyAs: { name: 'RSA-PSS', saltLength: Number(bits) / 8 } };
  return { key, importAs: { name: 'RSASSA-PKCS1-v1_5', hash }, verifyAs: 'RSASSA-PKCS1-v1_5' };
}

/** Checks an `id_token` from one of the four and returns its claims; any doubt is an error. */
export const verifyIdToken = (provider: KnownProvider, app: ProviderApp, token: string, nonce: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Record<string, unknown>> =>
  verifyWith(DESCRIPTIONS[provider], app, token, nonce, fetcher, now);

/**
 * Checks an `id_token` against a provider's description: the algorithm is
 * on its list (never `none`, never HS*), the key is one it publishes and fits
 * the algorithm, the signature is right; then the issuer, the audience and
 * `azp`, the time and the nonce, and who it names.
 */
export async function verifyWith(d: Description, app: ProviderApp, token: string, nonce: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Record<string, unknown>> {
  if (!JWT.test(token) || token.length > 16_000) throw new Error('the provider sent no valid token');
  const [head, body, signature] = token.split('.') as [string, string, string];
  let header: { alg?: unknown; kid?: unknown };
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString()) as { alg?: unknown; kid?: unknown };
  } catch {
    throw new Error('the provider sent no valid token');
  }
  const alg = String(header.alg);
  if (NEVER.test(alg) || !(d.algorithms as readonly string[]).includes(alg)) throw new Error(`the token is signed with ${alg}, which ${d.label} is not allowed here (${d.algorithms.join(', ')})`);
  if (typeof header.kid !== 'string' || !header.kid) throw new Error('the token does not say which key signed it');
  const jwk = await keyFor(d.keys, header.kid, fetcher, now);
  const how = jwk && (!jwk.use || jwk.use === 'sig') && (!jwk.alg || jwk.alg === alg) ? verifier(alg as Algorithm, jwk) : null;
  if (!how) throw new Error('the token is signed with a key the provider does not publish');
  const key = await crypto.subtle.importKey('jwk', how.key, how.importAs, false, ['verify']);
  if (!(await crypto.subtle.verify(how.verifyAs, key, fromB64url(signature), new TextEncoder().encode(`${head}.${body}`)))) throw new Error('the token\'s signature is wrong');
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
  const at = now / 1000;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!d.issuer(String(claims.iss ?? ''), claims, app)) throw new Error(`the token comes from ${String(claims.iss)}, not from ${d.label}`);
  if (!audience.includes(app.id)) throw new Error('the token is for another app');
  // OpenID Connect Core 3.1.3.7: with several audiences, the party it was given to must be named, and be this app.
  if (audience.length > 1 && typeof claims.azp !== 'string') throw new Error('the token names several apps, and not which one asked for it');
  if (claims.azp !== undefined && claims.azp !== app.id) throw new Error('the token was asked for by another app');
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
  const who = await finishWith(await descriptionOf(provider, app, fetcher, now), app, redirect, code, kept, fetcher, now);
  // Another provider's `sub` is only unique at its issuer: kept as a hash of both, so a person at a new issuer is never someone at
  // the old one, and it fits the 255 characters every database keeps.
  return { provider, ...who, subject: provider === 'openid' ? `iss:${await sha256(`${app.issuer}\n${who.subject}`)}` : who.subject };
}

/** The same, for any provider described. */
export async function finishWith(
  d: Description,
  app: ProviderApp,
  redirect: string,
  code: string,
  kept: { nonce: string; verifier: string },
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<Omit<Identity, 'provider'>> {
  const fields = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: app.id, client_secret: d.secret ? await d.secret(app, now) : app.secret });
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
    throw new Error(`${d.label} refused the code (${response.status})${said ? `: ${said.slice(0, 300)}` : ''}`);
  }
  const claims = await verifyWith(d, app, answer.id_token, kept.nonce, fetcher, now);
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase().slice(0, 254) : '';
  const name = typeof claims.name === 'string' ? claims.name : [claims.given_name, claims.family_name].filter((x) => typeof x === 'string').join(' ');
  return { subject: String(claims.sub), email, verified: Boolean(email) && d.verified(claims), name: name.trim().slice(0, 120) };
}

/**
 * OpenID Connect Discovery 1.0: what a provider publishes at
 * `<issuer>/.well-known/openid-configuration`, kept a day.
 */
export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  id_token_signing_alg_values_supported?: string[];
  scopes_supported?: string[];
}
const discovered = new Map<string, { at: number; doc: Discovery }>();
const DISCOVERY_MS = 86_400_000;
const https = (value: unknown): value is string => {
  try {
    return typeof value === 'string' && new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

/** A provider's discovery document, checked: the issuer it says is the one asked, exactly, and every address is https. */
export async function discover(issuer: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Discovery> {
  if (!https(issuer)) throw new Error('an issuer is an https:// address');
  const kept = discovered.get(issuer);
  if (kept && now - kept.at < DISCOVERY_MS) return kept.doc;
  const response = await fetcher(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`the provider's configuration could not be read (${response.status})`);
  const doc = (await response.json().catch(() => ({}))) as Partial<Discovery>;
  // Discovery 4.3: the issuer in the document must be the one the configuration was asked of.
  if (doc.issuer !== issuer) throw new Error(`the configuration is for ${String(doc.issuer)}, not ${issuer}`);
  if (!https(doc.authorization_endpoint) || !https(doc.token_endpoint) || !https(doc.jwks_uri)) throw new Error('the configuration does not give its addresses as https://');
  const checked: Discovery = { ...(doc as Discovery) };
  discovered.set(issuer, { at: now, doc: checked });
  return checked;
}

/**
 * A provider described from its discovery document alone: its addresses,
 * its keys, and the algorithms both it signs with and this site allows
 * (RS256 unless others are given; never `none` or HS*). The token's issuer
 * must be the issuer, exactly; an address is vouched for by `email_verified`.
 */
export async function describeIssuer(
  issuer: string,
  options: { label?: string; algorithms?: readonly Algorithm[]; scope?: string; pkce?: boolean } = {},
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<Description> {
  const doc = await discover(issuer, fetcher, now);
  const wanted = (options.algorithms ?? ['RS256']).filter((a) => (ALGORITHMS as readonly string[]).includes(a) && !NEVER.test(a));
  const offered = Array.isArray(doc.id_token_signing_alg_values_supported) ? doc.id_token_signing_alg_values_supported : ['RS256'];
  const algorithms = wanted.filter((a) => offered.includes(a));
  if (!algorithms.length) throw new Error(`${issuer} signs its tokens with ${offered.join(', ') || 'nothing'}, none of which is allowed here`);
  return {
    label: options.label ?? new URL(issuer).host,
    authorize: () => doc.authorization_endpoint,
    token: () => doc.token_endpoint,
    keys: doc.jwks_uri,
    issuer: (iss) => iss === doc.issuer,
    algorithms,
    scope: options.scope ?? 'openid email profile',
    pkce: options.pkce ?? true,
    verified: (claims) => yes(claims.email_verified),
  };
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
