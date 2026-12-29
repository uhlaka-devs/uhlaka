/**
 * A folder dropped on Media (ADR 0169 d5): its own folders become categories
 * inside the one chosen, and a folder uploaded again goes where it went.
 */
import { describe, expect, test } from 'bun:test';
import { categoryForFolders, foldersOf } from '../src/admin/documentTree.ts';
import type { DocumentCategory } from '../src/admin/api.ts';

describe('a folder upload keeps its folders', () => {
  test('the folders a file sat in, from what the browser gives', () => {
    // The folder chosen is the category shown; those inside it become categories.
    expect(foldersOf({ webkitRelativePath: 'Hotărâri/2024/ian/a.pdf' })).toEqual(['2024', 'ian']);
    expect(foldersOf({ webkitRelativePath: 'Hotărâri/a.pdf' })).toEqual([]);
    expect(foldersOf({ webkitRelativePath: '' })).toEqual([]);
    expect(foldersOf({})).toEqual([]);
  });

  test('each folder a category inside the one before; those already there are used, whatever their case', async () => {
    let n = 0;
    const made: [string, string][] = [];
    const add = async (name: string, parent: string): Promise<DocumentCategory> => {
      made.push([name, parent]);
      return { id: `n${++n}`, parent, name, slug: name.toLowerCase(), position: 0 };
    };
    const start: DocumentCategory[] = [{ id: 'c1', parent: 'base', name: 'Hotărâri', slug: 'hotarari', position: 0 }];
    const first = await categoryForFolders(start, 'base', ['hotărâri', '2024'], add);
    expect(made).toEqual([['2024', 'c1']]);
    expect(first.id).toBe('n1');
    // The same folder again: nothing new is made.
    const again = await categoryForFolders(first.categories, 'base', ['Hotărâri', '2024'], add);
    expect(again.id).toBe('n1');
    expect(made.length).toBe(1);
    // A file alone stays in the category chosen.
    expect((await categoryForFolders(start, 'base', [], add)).id).toBe('base');
  });
});
