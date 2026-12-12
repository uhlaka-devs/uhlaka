/**
 * A ready-made site published as its owner would, for the accessibility
 * check (ADR 0132, ADR 0123): every page and every entry of a site that
 * `uhlaka init --start=<ready-made site>` made, in that site's own style.
 * Prints, as JSON, the addresses a visitor reaches.
 * Run: `bun e2e/fixtures/ready-site.ts site.db`.
 */
import { Store } from '../../src/site/store.ts';

const store = await Store.open(String(process.argv[2]));
try {
  const paths: string[] = [];
  for (const page of await store.pages()) {
    await store.publish(page.slug);
    paths.push(page.slug ? `/${page.slug}/` : '/');
  }
  for (const type of (await store.site()).types ?? []) {
    for (const entry of await store.entries(type.id)) {
      await store.publishEntry(type.id, entry.slug);
      paths.push(`/${(type as { path?: string }).path || type.id}/${entry.slug}/`);
    }
  }
  console.log(JSON.stringify(paths));
} finally {
  await store.close();
}
