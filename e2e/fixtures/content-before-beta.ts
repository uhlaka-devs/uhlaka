/**
 * The site `e2e/content-before-beta.cjs` drives (ADR 0147): the blog of
 * `blog.ts`, a second language, and the business's profiles elsewhere.
 * Run after `blog.ts`: `bun e2e/fixtures/content-before-beta.ts site.db`.
 */
import { Store } from '../../src/site/store.ts';

const store = await Store.open(String(process.argv[2]));
try {
  const site = await store.site();
  await store.setSite({ ...site, languages: ['en', 'ro'], business: { ...site.business, profiles: ['https://instagram.com/atelier', 'https://www.facebook.com/atelier'] } });
} finally {
  await store.close();
}
