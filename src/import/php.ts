/**
 * PHP's `serialize()` read back, enough for what WooCommerce keeps in a
 * product's meta (ADR 0136): `_product_attributes`, `_children`, a coupon's
 * lists. Only values: strings, numbers, booleans, null and arrays. An object
 * (`O:`), a reference or anything else is refused, so nothing in the file is
 * ever more than data.
 *
 * A string's length is counted in bytes, as PHP counts it, so the text is
 * read as UTF-8 bytes.
 */

export type PhpValue = string | number | boolean | null | PhpArray;
/** A PHP array: its keys in order, as strings ("0", "pa_color"). */
export type PhpArray = Map<string, PhpValue>;

const MAX_DEPTH = 16;

/** The value `serialize()` wrote, or null when it is not one this reader takes. Never throws. */
export function unserialize(text: string): PhpValue {
  try {
    const bytes = new TextEncoder().encode(text.trim());
    const [value, end] = read(bytes, 0, 0);
    return end === bytes.length ? value : null;
  } catch {
    return null;
  }
}

const decoder = new TextDecoder();

function until(bytes: Uint8Array, at: number, stop: number): [string, number] {
  const end = bytes.indexOf(stop, at);
  if (end < 0) throw new Error('cut short');
  return [decoder.decode(bytes.subarray(at, end)), end + 1];
}

function expect(bytes: Uint8Array, at: number, char: string): number {
  if (bytes[at] !== char.charCodeAt(0)) throw new Error(`expected ${char}`);
  return at + 1;
}

function read(bytes: Uint8Array, at: number, depth: number): [PhpValue, number] {
  if (depth > MAX_DEPTH) throw new Error('too deep');
  const kind = String.fromCharCode(bytes[at] ?? 0);
  if (kind === 'N') return [null, expect(bytes, at + 1, ';')];
  at = expect(bytes, at + 1, ':');
  if (kind === 'b') {
    const [v, next] = until(bytes, at, 0x3b);
    return [v === '1', next];
  }
  if (kind === 'i' || kind === 'd') {
    const [v, next] = until(bytes, at, 0x3b);
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error('not a number');
    return [n, next];
  }
  if (kind === 's') {
    const [length, next] = until(bytes, at, 0x3a);
    const n = Number(length);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('bad length');
    let i = expect(bytes, next, '"');
    if (i + n > bytes.length) throw new Error('cut short');
    const value = decoder.decode(bytes.subarray(i, i + n));
    i = expect(bytes, i + n, '"');
    return [value, expect(bytes, i, ';')];
  }
  if (kind === 'a') {
    const [count, next] = until(bytes, at, 0x3a);
    const n = Number(count);
    if (!Number.isSafeInteger(n) || n < 0 || n > 10_000) throw new Error('bad count');
    let i = expect(bytes, next, '{');
    const out: PhpArray = new Map();
    for (let k = 0; k < n; k++) {
      const [key, afterKey] = read(bytes, i, depth + 1);
      if (typeof key !== 'string' && typeof key !== 'number') throw new Error('bad key');
      const [value, afterValue] = read(bytes, afterKey, depth + 1);
      out.set(String(key), value);
      i = afterValue;
    }
    return [out, expect(bytes, i, '}')];
  }
  throw new Error(`not read: ${kind}`);
}

/** The values of an array, in order; [] for what is not one. */
export const phpList = (value: PhpValue): PhpValue[] => (value instanceof Map ? [...value.values()] : []);
/** One entry of an array; undefined for what is not one. */
export const phpGet = (value: PhpValue | undefined, key: string): PhpValue | undefined => (value instanceof Map ? value.get(key) : undefined);
