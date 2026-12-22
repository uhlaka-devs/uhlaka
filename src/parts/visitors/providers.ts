/**
 * The providers a visitor may sign in with (ADR 0138 d5) and the owner's app
 * at each: only words and their cleaning, so the settings read them without
 * loading the sign-in itself (`oidc.ts`, ADR 0138 d10).
 */

export const PROVIDERS = ['google', 'apple', 'microsoft', 'facebook', 'openid'] as const;
export type ProviderName = (typeof PROVIDERS)[number];
/** Their names; `openid`, any other provider (ADR 0131 d2, ADR 0138 a5), is named by the owner (`label`), else by its issuer's host. */
export const PROVIDER_NAMES: Record<ProviderName, string> = { google: 'Google', apple: 'Apple', microsoft: 'Microsoft', facebook: 'Facebook', openid: 'OpenID Connect' };

/**
 * The owner's app at a provider (ADR 0138 d5). `id` is the client id (Apple:
 * the Services ID); `secret` the client secret (Apple: the `.p8` key's text);
 * Apple also needs `team` and `key` (its Key ID); Microsoft may name a
 * `tenant` (default `common`: work, school and personal accounts). Any other
 * provider (`openid`) is its `issuer`, an https:// address whose
 * `/.well-known/openid-configuration` describes it, and the `label` its
 * button shows.
 */
export interface ProviderApp {
  id: string;
  secret: string;
  team: string;
  key: string;
  tenant: string;
  issuer: string;
  label: string;
}
export const NO_APP: ProviderApp = { id: '', secret: '', team: '', key: '', tenant: '', issuer: '', label: '' };

/** An issuer as typed: an https:// address with a host, no query or fragment, without a trailing slash; else empty. */
export function issuerOf(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().slice(0, 300) : '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || !url.hostname || url.search || url.hash || url.username || url.password) return '';
    return text.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** The name a visitor sees on the button and in messages. */
export function providerLabel(provider: ProviderName, app: ProviderApp): string {
  if (provider !== 'openid') return PROVIDER_NAMES[provider];
  if (app.label) return app.label;
  try {
    return new URL(app.issuer).hostname || PROVIDER_NAMES.openid;
  } catch {
    return PROVIDER_NAMES.openid;
  }
}

const clean = (value: unknown, max: number, pattern = /^[\x21-\x7e]*$/): string => {
  const text = typeof value === 'string' ? value.trim().slice(0, max) : '';
  return pattern.test(text) ? text : '';
};
export function normalizeApp(input: unknown): ProviderApp {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    id: clean(raw.id, 300),
    // A .p8 key has lines and spaces; a secret is one line.
    secret: clean(raw.secret, 4000, /^[\x20-\x7e\r\n]*$/),
    team: clean(raw.team, 40, /^[A-Za-z0-9]*$/),
    key: clean(raw.key, 40, /^[A-Za-z0-9]*$/),
    tenant: clean(raw.tenant, 100, /^[A-Za-z0-9.-]*$/),
    issuer: issuerOf(raw.issuer),
    // Shown on a button and in messages: words, no markup.
    label: typeof raw.label === 'string' ? raw.label.replace(/[\u0000-\u001f<>"&]/g, '').trim().slice(0, 40) : '',
  };
}
/** Whether the app has what its provider needs. */
export const appReady = (provider: ProviderName, app: ProviderApp): boolean =>
  Boolean(app.id && app.secret && (provider !== 'apple' || (app.team && app.key && app.secret.includes('PRIVATE KEY'))) && (provider !== 'openid' || app.issuer));

