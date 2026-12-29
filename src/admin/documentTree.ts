/**
 * The categories of documents as the admin lists them (ADR 0169 d2): each
 * under the one it sits in, by place, with how deep it is, for a list or a
 * `<select>`. A category whose parent is gone is shown at the top.
 */
import { DOCUMENT_EXTS } from '../core/index.ts';
import type { DocumentCategory } from './api.ts';

export interface ShownCategory {
  category: DocumentCategory;
  depth: number;
}

export function categoryTree(categories: readonly DocumentCategory[]): ShownCategory[] {
  const ids = new Set(categories.map((c) => c.id));
  const under = (parent: string): DocumentCategory[] =>
    categories.filter((c) => (parent ? c.parent === parent : !c.parent || !ids.has(c.parent))).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const out: ShownCategory[] = [];
  const seen = new Set<string>();
  const walk = (parent: string, depth: number): void => {
    for (const category of under(parent)) {
      if (seen.has(category.id)) continue;
      seen.add(category.id);
      out.push({ category, depth });
      walk(category.id, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

/** A category's name with its depth before it, for an option of a `<select>`, which cannot be indented otherwise. */
export const indented = (shown: ShownCategory): string => `${'— '.repeat(shown.depth)}${shown.category.name}`;

/** The ids of a category and of every category under it. */
export function withBelow(categories: readonly DocumentCategory[], id: string): Set<string> {
  const found = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of categories) if (c.parent && found.has(c.parent) && !found.has(c.id)) grew = !!found.add(c.id);
  }
  return found;
}

/** Whether a file the browser gives is a document (ADR 0169 d1, d7), by its name: the server reads its bytes again. */
export const isDocumentFile = (name: string): boolean => (DOCUMENT_EXTS as string[]).includes((name.split('.').pop() ?? '').toLowerCase());

/**
 * The folders a file sat in inside the folder chosen, as a folder upload
 * gives it (`Reports/2024/may/a.pdf` → `2024`, `may`): the folder chosen is
 * the category shown, so it is not one more. None for a file chosen alone.
 */
export const foldersOf = (file: { webkitRelativePath?: string }): string[] =>
  (file.webkitRelativePath ?? '')
    .split('/')
    .slice(1, -1)
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * The category a file of an uploaded folder goes in (ADR 0169 d5): each of
 * its folders a category inside the one before, starting in `base` ('' for
 * none). A category of that name already there is used, whatever its case,
 * so a folder uploaded again goes where it went the first time; one missing
 * is made with `add`. Returns the category and the list as it is now.
 */
export async function categoryForFolders(
  categories: readonly DocumentCategory[],
  base: string,
  folders: readonly string[],
  add: (name: string, parent: string) => Promise<DocumentCategory>,
): Promise<{ id: string; categories: DocumentCategory[] }> {
  const all = [...categories];
  let at = base;
  for (const folder of folders) {
    const found = all.find((c) => c.parent === at && c.name.trim().toLowerCase() === folder.toLowerCase());
    if (found) at = found.id;
    else {
      const made = await add(folder, at);
      all.push(made);
      at = made.id;
    }
  }
  return { id: at, categories: all };
}
