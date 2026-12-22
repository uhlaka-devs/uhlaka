/**
 * A fake OpenID Connect provider (ADR 0138 d5) for the tests: it answers the
 * token and key addresses of Google, Apple, Microsoft and Facebook as they
 * do, signs `id_token`s with a key of its own, and checks what the site sends
 * (the code, PKCE's verifier, Apple's signed secret). A provider's change that
 * breaks the sign-in shows here first.
 */
import { createHash } from 'node:crypto';

const b64url = (bytes: Uint8Array | string): string => Buffer.from(bytes).toString('base64url');

export interface FakeProvider {
  fetch: typeof fetch;
  /** What the next code is exchanged for: the claims of the token (nonce, aud and iss are filled in). */
  next: (claims: Record<string, unknown>) => void;
  /** What the token addresses were sent. */
  asked: { url: string; method: string; fields: URLSearchParams }[];
  /** Signs a token with this provider's key, or another's. */
  sign: (claims: Record<string, unknown>, other?: boolean) => Promise<string>;
}

const ISSUERS: Record<string, string> = {
  google: 'https://accounts.google.com',
  apple: 'https://appleid.apple.com',
  facebook: 'https://www.facebook.com',
  other: 'https://id.example.org',
};
/** Any other provider (ADR 0138 a5): described by its discovery document only. */
export const OTHER_ISSUER = 'https://id.example.org';
const OTHER_DISCOVERY = {
  issuer: OTHER_ISSUER,
  authorization_endpoint: `${OTHER_ISSUER}/authorize`,
  token_endpoint: `${OTHER_ISSUER}/token`,
  jwks_uri: `${OTHER_ISSUER}/jwks`,
  id_token_signing_alg_values_supported: ['RS256'],
};
const KEYS = new Set([
  'https://www.googleapis.com/oauth2/v3/certs',
  'https://appleid.apple.com/auth/keys',
  'https://login.microsoftonline.com/common/discovery/v2.0/keys',
  'https://www.facebook.com/.well-known/oauth/openid/jwks/',
  `${OTHER_ISSUER}/jwks`,
]);
const providerOf = (url: URL): string | null => {
  if (url.href === 'https://oauth2.googleapis.com/token') return 'google';
  if (url.href === 'https://appleid.apple.com/auth/token') return 'apple';
  if (url.origin === 'https://graph.facebook.com' && url.pathname === '/oauth/access_token') return 'facebook';
  if (url.origin === 'https://login.microsoftonline.com' && url.pathname.endsWith('/oauth2/v2.0/token')) return 'microsoft';
  if (url.href === `${OTHER_ISSUER}/token`) return 'other';
  return null;
};

export async function fakeProvider(options: { appleKey?: CryptoKey } = {}): Promise<FakeProvider> {
  const pair = (): Promise<CryptoKeyPair> =>
    crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;
  const mine = await pair();
  const theirs = await pair();
  const jwk = { ...(await crypto.subtle.exportKey('jwk', mine.publicKey)), kid: 'fake-1', alg: 'RS256', use: 'sig' };
  const sign = async (claims: Record<string, unknown>, other = false): Promise<string> => {
    const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'fake-1', typ: 'JWT' }));
    const body = b64url(JSON.stringify(claims));
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (other ? theirs : mine).privateKey, new TextEncoder().encode(`${head}.${body}`)));
    return `${head}.${body}.${b64url(signature)}`;
  };
  let queued: Record<string, unknown> | null = null;
  const asked: FakeProvider['asked'] = [];
  const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (KEYS.has(url.href)) return json({ keys: [jwk] });
    if (url.href === `${OTHER_ISSUER}/.well-known/openid-configuration`) return json(OTHER_DISCOVERY);
    const provider = providerOf(url);
    if (!provider) return new Response('not found', { status: 404 });
    const method = init?.method ?? 'GET';
    const fields = method === 'GET' ? url.searchParams : new URLSearchParams(String(init?.body ?? ''));
    asked.push({ url: url.href, method, fields });
    if (fields.get('grant_type') !== 'authorization_code' || fields.get('code') !== 'the-code') return json({ error: 'invalid_grant', error_description: 'the code is wrong' }, 400);
    const claims = queued;
    queued = null;
    if (!claims) return json({ error: 'invalid_grant' }, 400);
    // PKCE: the verifier must be the one whose hash was sent first.
    if (claims.challenge && b64url(createHash('sha256').update(fields.get('code_verifier') ?? '').digest()) !== claims.challenge) return json({ error: 'invalid_grant', error_description: 'PKCE' }, 400);
    if (provider === 'apple') {
      // Apple's secret is a JWT the site signs with its .p8 key.
      const [head, body, signature] = (fields.get('client_secret') ?? '').split('.') as [string, string, string];
      const ok = options.appleKey && (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, options.appleKey, Buffer.from(signature, 'base64url'), new TextEncoder().encode(`${head}.${body}`)));
      const said = JSON.parse(Buffer.from(body ?? '', 'base64url').toString()) as Record<string, unknown>;
      if (!ok || said.aud !== 'https://appleid.apple.com' || said.sub !== fields.get('client_id')) return json({ error: 'invalid_client' }, 400);
    } else if (!fields.get('client_secret')) return json({ error: 'invalid_client' }, 401);
    const { challenge: _challenge, otherKey, ...rest } = claims;
    const now = Math.floor(Date.now() / 1000);
    const iss = provider === 'microsoft' ? `https://login.microsoftonline.com/${String(rest.tid)}/v2.0` : ISSUERS[provider];
    return json({ access_token: 'x', token_type: 'Bearer', id_token: await sign({ iss, aud: fields.get('client_id'), iat: now, exp: now + 600, ...rest }, otherKey === true) });
  };
  return {
    fetch: answer as typeof fetch,
    next: (claims) => {
      queued = claims;
    },
    asked,
    sign,
  };
}
