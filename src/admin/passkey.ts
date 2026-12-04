/**
 * Passkeys in the browser (ADR 0106 d1): the server's questions, in
 * Base64url, turned into what `navigator.credentials` takes, and its answers
 * turned back. Written here rather than with the browser's newer
 * `parseCreationOptionsFromJSON`, which not every browser has yet.
 */
import type { PasskeyCreation, PasskeyRequest } from './api.ts';

const bytes = (text: string): ArrayBuffer => {
  const plain = atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '='));
  const out = new Uint8Array(plain.length);
  for (let i = 0; i < plain.length; i++) out[i] = plain.charCodeAt(i);
  return out.buffer;
};
const text = (buffer: ArrayBuffer | ArrayBufferView): string => {
  const view = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let plain = '';
  for (const byte of view) plain += String.fromCharCode(byte);
  return btoa(plain).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Whether this browser can use passkeys at all. */
export const passkeysWork = (): boolean => typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && typeof navigator.credentials?.create === 'function';

/** Asks the browser to make a passkey; its answer, ready for the server. */
export async function makePasskey(options: PasskeyCreation): Promise<unknown> {
  const made = (await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: bytes(options.challenge),
      user: { ...options.user, id: bytes(options.user.id) },
      excludeCredentials: options.excludeCredentials.map((c) => ({ ...c, id: bytes(c.id), transports: c.transports as AuthenticatorTransport[] | undefined })),
    },
  })) as PublicKeyCredential | null;
  if (!made) throw new Error('no passkey was made');
  const response = made.response as AuthenticatorAttestationResponse;
  return {
    id: made.id,
    clientDataJSON: text(response.clientDataJSON),
    attestationObject: text(response.attestationObject),
    transports: typeof response.getTransports === 'function' ? response.getTransports() : [],
  };
}

/** Asks the browser to sign with a passkey; its answer, ready for the server. */
export async function usePasskey(options: PasskeyRequest): Promise<unknown> {
  const used = (await navigator.credentials.get({
    publicKey: {
      ...options,
      challenge: bytes(options.challenge),
      allowCredentials: options.allowCredentials.map((c) => ({ ...c, id: bytes(c.id), transports: c.transports as AuthenticatorTransport[] | undefined })),
    },
  })) as PublicKeyCredential | null;
  if (!used) throw new Error('no passkey was used');
  const response = used.response as AuthenticatorAssertionResponse;
  return {
    id: used.id,
    clientDataJSON: text(response.clientDataJSON),
    authenticatorData: text(response.authenticatorData),
    signature: text(response.signature),
    userHandle: response.userHandle ? text(response.userHandle) : '',
  };
}

/** A browser's refusal said as a person would: they closed the window, or it took too long. */
export const passkeyProblem = (error: unknown, cancelled: string): string =>
  error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError') ? cancelled : error instanceof Error ? error.message : String(error);
