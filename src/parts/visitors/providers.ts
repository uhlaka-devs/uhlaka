/**
 * The providers a visitor may sign in with (ADR 0138 d5) and the owner's app
 * at each: only words and their cleaning, so the settings read them without
 * loading the sign-in itself (`oidc.ts`, ADR 0138 d10).
 */

export const PROVIDERS = ['google', 'apple', 'microsoft', 'facebook'] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export const PROVIDER_NAMES: Record<ProviderName, string> = { google: 'Google', apple: 'Apple', microsoft: 'Microsoft', facebook: 'Facebook' };

/**
 * The owner's app at a provider (ADR 0138 d5). `id` is the client id (Apple:
 * the Services ID); `secret` the client secret (Apple: the `.p8` key's text);
 * Apple also needs `team` and `key` (its Key ID); Microsoft may name a
 * `tenant` (default `common`: work, school and personal accounts).
 */
export interface ProviderApp {
  id: string;
  secret: string;
  team: string;
  key: string;
  tenant: string;
}
export const NO_APP: ProviderApp = { id: '', secret: '', team: '', key: '', tenant: '' };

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
  };
}
/** Whether the app has what its provider needs. */
export const appReady = (provider: ProviderName, app: ProviderApp): boolean =>
  Boolean(app.id && app.secret && (provider !== 'apple' || (app.team && app.key && app.secret.includes('PRIVATE KEY'))));

