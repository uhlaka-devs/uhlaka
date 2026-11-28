import { expect, test } from 'bun:test';
import { Store } from '../src/site/store.ts';

test('the files an extension makes for an order come back oldest first, even within one millisecond', async () => {
  const store = await Store.open(':memory:');
  try {
    const at = new Date('2026-11-28T12:00:00Z');
    const bytes = new TextEncoder().encode('x');
    for (const name of ['a.pdf', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'f.txt', 'g.txt', 'h.txt'])
      await store.saveExtensionFile({ extension: 'payer', order: 'o1', name, type: 'text/plain', buyer: false, bytes }, at);
    expect((await store.orderFiles('o1')).map((f) => f.name)).toEqual(['a.pdf', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'f.txt', 'g.txt', 'h.txt']);
  } finally {
    await store.close();
  }
});
