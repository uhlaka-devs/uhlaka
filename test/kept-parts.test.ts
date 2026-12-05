/**
 * The page's tree, a style copied, a block kept for later (ADR 0107 d8): the
 * kept parts are cleaned and kept by the site, inserted as copies with new
 * ids; a pasted style keeps only what the other block takes.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshCopy, normalizeBlocks, normalizeKept, styleFor } from '../src/core/index.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';

const group = normalizeBlocks([{ type: 'group', content: {}, children: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Inside' }] }] } }] }]).blocks;

describe('blocks kept for later', () => {
  test('are cleaned: a name and blocks each, ids once, unknown blocks dropped', () => {
    const kept = normalizeKept([
      { name: '  Opening  hours ', blocks: group },
      { name: 'Opening hours', blocks: group },
      { name: '', blocks: group },
      { name: 'Nothing', blocks: [{ type: 'no such block' }] },
      'not a part',
    ]);
    expect(kept.map((p) => [p.id, p.name])).toEqual([
      ['opening-hours', 'Opening hours'],
      ['opening-hours-2', 'Opening hours'],
    ]);
  });

  test('go in as a copy: new ids all the way down, the kept ones untouched', () => {
    const [copy] = freshCopy(group);
    expect(copy?.id).not.toBe(group[0]?.id);
    expect(copy?.children?.[0]?.id).not.toBe(group[0]?.children?.[0]?.id);
    expect(copy?.children?.[0]?.content).toEqual(group[0]?.children?.[0]?.content as Record<string, unknown>);
  });

  test('are kept by the site; an author reads them and cannot change them', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-kept-'));
    const store = await Store.open(join(dir, 'site.db'));
    const editor = await startEditor(store, { listen: false });
    try {
      const call = async (method: string, body?: unknown) =>
        editor.fetch(new Request('http://127.0.0.1:4321/api/parts', { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
      expect(await (await call('GET')).json()).toEqual({ parts: [] });
      const put = (await (await call('PUT', { parts: [{ name: 'Hours', blocks: group }] })).json()) as { parts: { id: string; name: string }[] };
      expect(put.parts.map((p) => p.id)).toEqual(['hours']);
      expect((await store.keptParts())[0]?.blocks[0]?.children?.[0]?.type).toBe('text');
    } finally {
      editor.stop();
      await store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('a style pasted onto another block', () => {
  test('keeps only what the other block takes, on a wide screen and on a phone', () => {
    const style = { overlay: { value: '#000000' }, background: { token: 'surface' }, phone: { paddingBlock: { token: 'space-sm' } } };
    const onText = styleFor('text', style);
    expect(onText.overlay).toBeUndefined();
    expect(onText.background).toEqual({ token: 'surface' });
    expect(onText.phone).toEqual({ paddingBlock: { token: 'space-sm' } });
    expect(styleFor('group', style).overlay).toEqual({ value: '#000000' });
    expect(styleFor('text', 'nonsense')).toEqual({});
  });
});
