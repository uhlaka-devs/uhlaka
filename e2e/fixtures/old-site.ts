/**
 * The editor over a site, with an old Wix site made for the tests in place of
 * the network (ADR 0161): `bun e2e/fixtures/old-site.ts <site.db> <port>`.
 */
import { startEditor } from '../../src/site/server.ts';
import { Store } from '../../src/site/store.ts';
import { fakeSite, WIX } from '../../test/fixtures/old-sites.ts';

const [db = '', port = '4398'] = process.argv.slice(2);
const answers = fakeSite(WIX).fetch;
const editor = await startEditor(await Store.open(db), {
  port: Number(port),
  // Slow enough for the screen to be seen reading.
  fetchSite: async (url, init) => {
    await Bun.sleep(60);
    return answers(url, init);
  },
});
console.log(`http://127.0.0.1:${port}/admin/#token=${editor.token}`);
