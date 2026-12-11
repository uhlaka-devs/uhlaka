# Uhlaka's SDK for extensions

What an extension needs of Uhlaka, and nothing of the program
([ADR 0095](../docs/adr/0095-extensions-ready-for-a-repository-of-their-own.md)).
Under the MIT licence ([LICENSE](LICENSE), [ADR 0020](../docs/adr/0020-licence-agpl.md)),
so an extension may use it whatever its own licence.

- **`ExtensionHost`**, the type of the host every action is given,
  `Member`, a visitor as `host.members` reads them, and `InvoiceSent`, what
  an extension says with `host.invoices.sent` of an invoice it sent on
  (ADR 0122 d5): where, in what state, under what reference.
- **`testHost(options)`**, a host kept in memory for an extension's tests:
  its collections, the work it queues, the files it puts on orders, the orders
  it moves, the mail it sends, what it said of invoices (`sent`, by the
  invoice's id) and the calls it makes, answered by the test. It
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

## What the program holds an extension to

([ADR 0110](../docs/adr/0110-extension-limits-one-transaction-health-and-metrics.md))

- **Each action is one transaction.** What it writes to its collections, the
  work it queues (`host.later`) and the files it keeps (`host.files`) are kept
  together when it answers, and dropped together when it throws, stops or
  does not answer in time. It reads its own writes as it goes. Mail, members,
  orders, `host.invoices.sent` and `host.fetch` happen when asked and are not undone: call them
  last. `testHost` writes at once; it does not drop anything when an action
  throws.
- **Four calls at once**, 100 waiting; one more is refused as busy.
- **256 MB of memory**; above it the process is stopped.
- **Five crashes in ten minutes** (the process ends by itself, holds too much
  memory, or an action passes its `timeoutSeconds`) and the extension is
  turned off, with the reason on its card. An action that throws an error is
  not a crash.

The SDK imports only itself (`test/gates.test.ts`), and its own tests are the
program's `test/sdk.test.ts`. The extensions in `extensions/` import it by
path; when they move to a repository of their own, it is published as a
package.
