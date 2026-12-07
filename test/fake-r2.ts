/** A stand-in for Cloudflare's R2 binding, in memory, with what the library and the backups use of it (ADR 0116 d4, d8). */
export function fakeR2() {
  const kept = new Map<string, { bytes: Uint8Array; uploaded: Date }>();
  const parts = { uploads: 0, sent: 0 };
  const put = (key: string, bytes: Uint8Array): void => void kept.set(key, { bytes: new Uint8Array(bytes), uploaded: new Date() });
  return {
    kept,
    parts,
    get: async (key: string) => {
      const found = kept.get(key);
      if (!found) return null;
      return { arrayBuffer: async () => found.bytes.slice().buffer, body: new Blob([found.bytes as Uint8Array<ArrayBuffer>]).stream() };
    },
    head: async (key: string) => (kept.has(key) ? { key } : null),
    put: async (key: string, value: Uint8Array | ReadableStream<Uint8Array>) => {
      put(key, value instanceof ReadableStream ? new Uint8Array(await new Response(value).arrayBuffer()) : value);
      return {};
    },
    delete: async (key: string) => void kept.delete(key),
    list: async ({ prefix = '', cursor, limit = 1000 }: { prefix?: string; cursor?: string; limit?: number } = {}) => {
      const keys = [...kept.keys()].filter((k) => k.startsWith(prefix)).sort();
      const from = cursor ? Number(cursor) : 0;
      const page = keys.slice(from, from + limit);
      return { objects: page.map((key) => ({ key, size: kept.get(key)?.bytes.length ?? 0, uploaded: kept.get(key)?.uploaded ?? new Date() })), truncated: from + limit < keys.length, cursor: String(from + limit) };
    },
    createMultipartUpload: async (key: string) => {
      parts.uploads++;
      const sent = new Map<number, Uint8Array>();
      return {
        uploadPart: async (partNumber: number, value: Uint8Array) => {
          parts.sent++;
          sent.set(partNumber, new Uint8Array(value));
          return { partNumber, etag: `e${partNumber}` };
        },
        complete: async (list: { partNumber: number; etag: string }[]) => {
          const all = list.map((p) => sent.get(p.partNumber) as Uint8Array);
          const bytes = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
          let at = 0;
          for (const p of all) {
            bytes.set(p, at);
            at += p.length;
          }
          put(key, bytes);
          return {};
        },
        abort: async () => {},
      };
    },
  };
}
