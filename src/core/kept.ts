/**
 * Blocks kept for later (ADR 0107 d8): a block or a group the owner keeps as
 * ready-made, with a name. It shows in the Ready-made tab under "Mine", for
 * every page of the site, and inserts as a copy; changing it later does not
 * change the pages that used it (that is what a section is for).
 *
 * And what is copied in the admin: a block, or only its style, kept in the
 * browser, never on the server. Pasting a style skips what the other block
 * does not take.
 */
import { type Block, normalizeBlocks } from './blocks.ts';
import { type BlockStyle, normalizeStyle, PHONE_PROPS, stylePropsFor } from './style.ts';
import { isObject, newId, slugify, str } from './util.ts';

export interface KeptPart {
  id: string;
  name: string;
  blocks: Block[];
}

/** As many as a site keeps; each a few blocks. */
export const MAX_KEPT = 60;
const MAX_KEPT_BLOCKS = 60;

/** The parts the site keeps, cleaned: each with a name and at least one block, each id once. */
export function normalizeKept(input: unknown): KeptPart[] {
  const out: KeptPart[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw)) continue;
    const name = str(raw.name, 80).replace(/\s+/g, ' ').trim();
    const blocks = normalizeBlocks(Array.isArray(raw.blocks) ? raw.blocks.slice(0, MAX_KEPT_BLOCKS) : []).blocks;
    let id = slugify(raw.id).slice(0, 40) || slugify(name).slice(0, 40) || 'part';
    for (let n = 2; seen.has(id); n++) id = `${slugify(raw.id || name).slice(0, 36) || 'part'}-${n}`;
    if (!name || !blocks.length) continue;
    seen.add(id);
    out.push({ id, name, blocks });
    if (out.length === MAX_KEPT) break;
  }
  return out;
}

/** A copy of blocks, with new ids all the way down: what is inserted, never the kept blocks themselves. */
export function freshCopy(blocks: Block[]): Block[] {
  const copy = (b: Block): Block => ({ ...structuredClone(b), id: newId(), ...(b.children ? { children: b.children.map(copy) } : {}) });
  return blocks.map(copy);
}

/** A style pasted onto a block of this type: only what it takes, on a wide screen and on a phone. */
export function styleFor(type: string, style: unknown): BlockStyle {
  if (!isObject(style)) return {};
  const takes = new Set<string>(stylePropsFor(type, true));
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(style)) {
    if (key === 'phone' && isObject(value)) {
      const phone = Object.fromEntries(Object.entries(value).filter(([k]) => (PHONE_PROPS as readonly string[]).includes(k) && takes.has(k)));
      if (Object.keys(phone).length) kept.phone = phone;
    } else if (takes.has(key)) kept[key] = value;
  }
  return normalizeStyle(kept, 'style', { phone: true }).style;
}
