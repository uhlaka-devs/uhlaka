# Uhlaka's SDK for extensions

What an extension needs of Uhlaka, and nothing of the program
([ADR 0094](../docs/adr/0094-extensions-ready-for-a-repository-of-their-own.md)).
Under the MIT licence ([LICENSE](LICENSE), [ADR 0020](../docs/adr/0020-licence-agpl.md)),
so an extension may use it whatever its own licence.

- **`ExtensionHost`**, the type of the host every action is given, and
  `Member`, a visitor as `host.members` reads them.
- **`testHost(options)`**, a host kept in memory for an extension's tests:
  its collections, the work it queues, the files it puts on orders, the orders
  it moves, the mail it sends and the calls it makes, answered by the test. It
  does not check what the manifest declared; the program does, when the
  extension is installed.

```ts
type Host = import('../../sdk/index.ts').ExtensionHost;
```

```ts
import { testHost } from '../../../sdk/index.ts';
import { actions } from '../index.ts';

const { host, rows, calls } = testHost({
  rows: { settings: [{ id: 's', api_key: 'k' }] },
  reply: (url) => ({ body: { ok: true } }),
});
await actions.sync({}, host);
```

The SDK imports only itself (`test/gates.test.ts`), and its own tests are the
program's `test/sdk.test.ts`. The extensions in `extensions/` import it by
path; when they move to a repository of their own, it is published as a
package.
