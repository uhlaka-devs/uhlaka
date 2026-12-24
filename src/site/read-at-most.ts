/** Reading a body without holding more of it than asked. */

/**
 * A body's bytes, an answer's or a request's, read until `max`: null as soon
 * as it holds more, the rest never read. `content-length` is not trusted
 * alone: a body sent in chunks has none.
 */
export async function readAtMost(response: Request | Response, max: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get('content-length') ?? 0) > max) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/** A body as text, read until `max` bytes: null when it holds more. */
export async function textAtMost(body: Request | Response, max: number): Promise<string | null> {
  const bytes = await readAtMost(body, max);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

/** A form sent as `multipart/form-data`, read until `max` bytes: null when it holds more or is no form. */
export async function formAtMost(request: Request, max: number): Promise<FormData | null> {
  const bytes = await readAtMost(request, max);
  if (!bytes) return null;
  return new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null);
}
