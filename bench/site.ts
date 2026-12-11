/**
 * A site of many entries, for the benchmarks (ADR 0099): written straight into
 * the database, as a site that grew over years would be. Each entry has two
 * paragraphs, a category, two tags and a date, as a news site's do.
 */
import { normalizePost, postsType } from '../src/core/index.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const WORDS = 'oak kitchen garden river stone light bread market window harbour winter letter school bridge music field coffee paper village summer'.split(' ');
const word = (n: number): string => WORDS[n % WORDS.length] as string;

/** The published entry number `i`, as the store keeps it. */
export function benchPost(i: number, edit = 0): string {
  const day = new Date(Date.UTC(2020, 0, 1) + (i % 2000) * 86_400_000).toISOString().slice(0, 10);
  const text = (n: number) => `${word(i + n)} ${word(i * 7 + n)} ${word(i * 13 + n)} number ${i}${edit ? ` edit ${edit}` : ''}. ` + 'A sentence that fills the paragraph the way a short article does, with enough words to be real. '.repeat(3);
  const { post } = normalizePost(
    {
      slug: `entry-${i}`,
      title: `Entry ${i}: the ${word(i)} and the ${word(i + 3)}`,
      date: day,
      categories: [`Topic ${i % 12}`],
      tags: [word(i), word(i + 5)],
      blocks: [
        { id: 'b1', type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: text(1) }] }] } },
        { id: 'b2', type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: text(2) }] }] } },
      ],
    },
    day,
    postsType(),
  );
  return JSON.stringify(post);
}

/** Makes a site of `count` published posts in the database at `address`, with a home page and an About page. */
export async function makeBenchSite(address: string, count: number): Promise<Store> {
  const store = await Store.open(address);
  await store.setSite({ name: 'Bench', url: 'https://bench.example', types: [postsType()] });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  for (const slug of ['', 'about']) {
    await store.savePage({ slug, title: slug ? 'About' : 'Home', blocks: [{ id: 'b_l', type: 'entries', content: { title: 'Latest', source: 'posts', count: 5, more: 'All' } }] });
    await store.publish(slug);
  }
  const db = store.database();
  const at = new Date().toISOString();
  for (let start = 0; start < count; start += 500) {
    const rows: unknown[] = [];
    const marks: string[] = [];
    for (let i = start; i < Math.min(count, start + 500); i++) {
      const doc = benchPost(i);
      rows.push('posts', `entry-${i}`, doc, doc, at, at);
      marks.push('(?, ?, ?, ?, ?, ?)');
    }
    await db.run(`INSERT INTO entries (type, slug, draft, published, published_at, updated_at) VALUES ${marks.join(', ')}`, rows);
  }
  await store.touch();
  return store;
}
