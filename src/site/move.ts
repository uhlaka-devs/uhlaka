/**
 * Import from an existing Uhlaka installation (ADR 0086 d10): the old
 * installation's address and its owner's sign-in. The new installation signs
 * in there as the owner, asks for a backup ("Back up now", which stays among
 * the old installation's backups, made by hand), downloads it into its own
 * backups folder as brought from elsewhere, and signs out. Putting it back is
 * the backups' own work (ADR 0051 d5).
 *
 * Only the calls every installation with backups already answers are used, so
 * a site moves from an older version too. The password is sent to the old
 * installation only, and kept nowhere.
 */
import { cleanPublicAddress } from './accounts.ts';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** What the new installation is given to reach the old one. */
export interface MoveFrom {
  address: string;
  email: string;
  password: string;
}

export const cleanMoveFrom = (input: unknown): MoveFrom => {
  const given = (input ?? {}) as Record<string, unknown>;
  const text = (key: string): string => (typeof given[key] === 'string' ? (given[key] as string) : '');
  return { address: text('address').trim(), email: text('email').trim(), password: text('password') };
};

/**
 * The old installation's address, as a served Uhlaka has one: https, or http
 * on this machine. A path after the host (the admin's, copied from the
 * browser) is let go.
 */
export function oldAddress(value: string): string {
  const typed = value.trim();
  const withScheme = /^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`;
  try {
    const url = new URL(withScheme);
    if (url.username || url.password) return '';
    return cleanPublicAddress(url.origin);
  } catch {
    return '';
  }
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Downloads a backup of the old installation and hands it to `keep`, which
 * writes it among this installation's backups and gives back the file's name.
 * An error says what went wrong in words for the owner.
 */
export async function fetchBackup(from: MoveFrom, keep: (file: Response) => Promise<string>, fetcher: Fetch = fetch): Promise<string> {
  const address = oldAddress(from.address);
  if (!address) throw new Error('give the old installation\'s address, as https://example.com');
  if (!from.email || !from.password) throw new Error('give the email address and password of the old installation\'s owner');
  // The old installation refuses a change that does not say it comes from its own address (ADR 0106, amended 2026-12-18).
  const headers = { 'x-uhlaka-request': '1', origin: address };
  const ask = async (method: string, path: string, init: { body?: unknown; cookie?: string } = {}): Promise<Response> => {
    try {
      return await fetcher(`${address}${path}`, {
        method,
        redirect: 'manual',
        headers: { ...headers, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...(init.cookie ? { cookie: init.cookie } : {}) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (error) {
      throw new Error(`nothing answers at ${address}: ${said(error)}`);
    }
  };
  const read = async (response: Response): Promise<Record<string, unknown>> => {
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw new Error(`no Uhlaka answers at ${address}`);
    return (await response.json().catch(() => ({}))) as Record<string, unknown>;
  };

  const signIn = await ask('POST', '/api/session', { body: { email: from.email, password: from.password } });
  const signed = await read(signIn);
  if (!signIn.ok) {
    if (signIn.status === 401) throw new Error('the old installation does not know that email address and password');
    throw new Error(`the old installation said: ${String(signed.error ?? signIn.status)}`);
  }
  const me = signed.me as { role?: string } | undefined;
  // The session's cookie, as the old installation named it (an older one may name it otherwise).
  const cookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  try {
    if (me?.role !== 'owner') throw new Error('only the owner of the old installation can move its site');
    const made = await ask('POST', '/api/backups', { cookie });
    const shown = await read(made);
    if (!made.ok) throw new Error(`the old installation could not make a backup: ${String(shown.error ?? made.status)}`);
    const last = shown.last as { ok?: boolean; name?: string; error?: string } | null;
    if (!last?.ok || !last.name) throw new Error(`the old installation could not make a backup: ${last?.error || 'it gave no file'}`);
    const file = await ask('GET', `/api/backups/file?name=${encodeURIComponent(last.name)}`, { cookie });
    if (!file.ok || !file.body) throw new Error(`the old installation did not give its backup (${file.status})`);
    return await keep(file);
  } finally {
    // Signed out at once: the new installation keeps no session there.
    await ask('DELETE', '/api/session', { cookie }).catch(() => {});
  }
}
