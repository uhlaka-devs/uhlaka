/**
 * A host kept in memory, for an extension's own tests (ADR 0095): its
 * collections, the work it queues, the files it puts on orders, the orders it
 * moves, the mail it sends and the calls it makes, answered by the test. An
 * action is called with it as the program would call it, without the program.
 *
 * It checks less than the program does: it does not ask whether the manifest
 * declared a collection, a host or a use. That is the program's to check, when
 * the extension is packed and installed.
 *
 * Part of Uhlaka's SDK, under the MIT licence (ADR 0020).
 */
import type { ExtensionHost, InvoiceSent, Member } from './host.ts';

type Row = Record<string, unknown>;

/** What a call to a host is answered with: a status (200 when not said) and a body, as JSON unless it is a text. */
export type Answer = { status?: number; body: unknown; base64?: string };
/** Answers the calls the extension makes through `host.fetch`. */
export type Reply = (url: URL, init: { method: string; headers: Record<string, string>; body: string }) => Answer;

export interface TestHostOptions {
  /** The rows each collection starts with; a collection not named starts empty. */
  rows?: Record<string, Row[]>;
  /** The fields that are unique in a collection, as the manifest's `unique`. */
  unique?: Record<string, string[]>;
  /** Answers `host.fetch`; without it, every call is answered 404. */
  reply?: Reply;
  /** The shop's orders the extension may read and move. */
  orders?: Row[];
  /** A renewal made by `orders.again` is paid at once, as by a card kept by the provider. */
  renewPaid?: boolean;
  /** Every `host.sms.send` throws, as when no text-message extension is on (ADR 0153 d2). */
  smsFails?: boolean;
  /** The coupons `orders.make` takes (ADR 0148 d2), by code; any other is refused. */
  coupons?: string[];
  /** The site's members, for `host.members`, and the levels the owner named. */
  members?: Member[];
  levels?: { id: string; name: string }[];
  /** The site's name and languages. */
  site?: { name: string; language: string; languages: string[]; url?: string };
  /** The published pages and entries. */
  published?: Awaited<ReturnType<ExtensionHost['published']>>;
  /** The entries of the types with its traits, by trait (`lesson`), for `host.entries`. */
  entries?: Record<string, Awaited<ReturnType<ExtensionHost['entries']>>>;
  /** The pictures of the library, by address. */
  pictures?: Record<string, { type: string; data: string }>;
}

const CHANGES = new Set(['ne', 'gt', 'gte', 'lt', 'lte', 'in', 'has']);

/** Whether a row passes `where`, as the program reads it (ADR 0076 d4.5). */
function passes(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([field, want]) => {
    const value = row[field];
    const ops = want && typeof want === 'object' && !Array.isArray(want) ? Object.entries(want) : [];
    if (!ops.length || !ops.every(([op]) => CHANGES.has(op))) return value === want;
    return ops.every(([op, v]) => {
      if (op === 'ne') return value !== v;
      if (op === 'in') return Array.isArray(v) && v.includes(value);
      if (op === 'has') return Array.isArray(value) && value.includes(v);
      const [a, b] = [value as number | string, v as number | string];
      return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b;
    });
  });
}

export function testHost(options: TestHostOptions = {}) {
  const rows: Record<string, Row[]> = {};
  for (const [c, list] of Object.entries(options.rows ?? {})) rows[c] = list;
  const calls: { url: URL; method: string; headers: Record<string, string>; body: string }[] = [];
  const later: { action: string; input: unknown; minutes: number }[] = [];
  /** The names it claimed, in order (ADR 0110 d6). Nothing waits here: two actions at once are tried with the program. */
  const claims: string[] = [];
  const files: { order: string; name: string; type: string; data: string; buyer?: boolean }[] = [];
  const filed = new Map<string, (typeof files)[number]>();
  const moved: string[] = [];
  const mail: { id: string; message: string; values?: { link?: string; name?: string; entry?: string; unsubscribe?: string; html?: boolean } }[] = [];
  /** The text messages it sent (ADR 0153 d2); a test's `smsFails` makes each one throw. */
  const texts: { to: string; text: string; what: string }[] = [];
  const orders = options.orders ?? [];
  const members = options.members ?? [];
  /** What the extension said of the invoices it sent on (ADR 0122 d5), by the invoice's id. */
  const sent: Record<string, InvoiceSent & { extension: string; updatedAt: string }> = {};
  let n = 0;

  const of = (c: string): Row[] => (rows[c] ??= []);
  const unique = (c: string, row: Row, id?: string): void => {
    for (const field of options.unique?.[c] ?? []) {
      if (row[field] !== undefined && of(c).some((r) => r.id !== id && r[field] === row[field])) throw new Error(`${field}: there is one with this value already`);
    }
  };
  const order = (id: string): Row | null => orders.find((o) => o.id === id) ?? null;
  const move = (id: string, said: string, change: Row): Row => (moved.push(said), Object.assign(order(id) ?? {}, change));
  const member = (id: string): Member => {
    const found = members.find((m) => m.id === id);
    if (!found) throw new Error('no such member');
    return found;
  };
  const numbers = (c: string, id: string, by: Record<string, number>, sign: 1 | -1, start?: Row): Row => {
    let row = of(c).find((r) => r.id === id);
    if (!row) {
      if (!start) throw new Error('no such row');
      of(c).push((row = { ...start, id }));
    }
    for (const [field, amount] of Object.entries(by)) {
      const next = Number(row[field] ?? 0) + sign * amount;
      if (next < 0) throw new Error(`${field}: not enough left`);
    }
    for (const [field, amount] of Object.entries(by)) row[field] = Number(row[field] ?? 0) + sign * amount;
    return row;
  };

  const host: ExtensionHost = {
    collections: {
      list: async (c) => of(c),
      read: async (c, id) => of(c).find((r) => r.id === id) ?? null,
      insert: async (c, row) => {
        unique(c, row);
        const made = { ...row, id: `r${++n}` };
        of(c).push(made);
        return made;
      },
      update: async (c, id, row) => {
        unique(c, row, id);
        return Object.assign(of(c).find((r) => r.id === id) ?? {}, row);
      },
      delete: async (c, id) => void (rows[c] = of(c).filter((r) => r.id !== id)),
      add: async (c, id, by, start) => numbers(c, id, by, 1, start ?? {}),
      take: async (c, id, by) => numbers(c, id, by, -1),
      find: async (c, q = {}) => {
        let found = of(c).filter((r) => passes(r, q.where ?? {}));
        if (q.order) {
          const [field, down] = q.order.startsWith('-') ? [q.order.slice(1), -1] : [q.order, 1];
          found = [...found].sort((a, b) => ((a[field] as number) > (b[field] as number) ? down : (a[field] as number) < (b[field] as number) ? -down : 0));
        }
        const offset = q.offset ?? 0;
        return { rows: found.slice(offset, offset + (q.limit ?? 100)), count: found.length };
      },
    },
    claim: async (name) => void claims.push(name),
    later: async (action, input, minutes = 0) => (later.push({ action, input, minutes }), `l${later.length}`),
    files: {
      put: async (file) => {
        const id = `f${filed.size + 1}`;
        files.push(file);
        filed.set(id, file);
        return id;
      },
      remove: async (id) => {
        const file = filed.get(id);
        if (file) files.splice(files.indexOf(file), 1);
        filed.delete(id);
      },
    },
    fetch: async (url, init) => {
      const asked = { url: new URL(url), method: init?.method ?? 'GET', headers: init?.headers ?? {}, body: init?.body ?? '' };
      calls.push(asked);
      const a = options.reply ? options.reply(asked.url, asked) : { status: 404, body: 'no reply in this test' };
      const body = init?.as === 'base64' ? (a.base64 ?? btoa(JSON.stringify(a.body))) : typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
      return { status: a.status ?? 200, headers: {}, body };
    },
    site: async () => ({ url: 'https://example.com', ...(options.site ?? { name: 'A site', language: 'en', languages: [] }) }),
    picture: async (src) => options.pictures?.[src] ?? null,
    published: async () => options.published ?? [],
    entries: async (trait) => options.entries?.[trait] ?? [],
    members: {
      get: async (id) => members.find((m) => m.id === id) ?? null,
      find: async (email) => members.find((m) => m.email === email.toLowerCase()) ?? null,
      levels: async () => options.levels ?? [],
      give: async (id, level) => {
        const m = member(id);
        if (!m.levels.includes(level)) m.levels.push(level);
        return m.levels;
      },
      take: async (id, level) => {
        const m = member(id);
        m.levels = m.levels.filter((l) => l !== level);
        return m.levels;
      },
    },
    mail: {
      send: async (id, message, values) => void mail.push(values ? { id, message, values } : { id, message }),
      forget: async (address) => void moved.push(`forget ${address}`),
    },
    sms: {
      send: async (to, text, what) => {
        if (options.smsFails) throw new Error('no extension that is on sends text messages');
        texts.push({ to, text, what: what ?? '' });
      },
      forget: async (number) => void moved.push(`forget ${number}`),
    },
    orders: {
      get: async (id) => order(id),
      // A renewal: a new order waiting for payment, or paid at once when the test says its way takes it by itself.
      again: async (id, product, to) => {
        const earlier = order(id);
        if (!earlier) throw new Error('there is no such order');
        const was = ((earlier.lines as Row[] | undefined) ?? []).filter((l) => l.product === product);
        const lines = to ? was.map((l) => ({ ...l, product: to })) : was;
        const made: Row = { id: `${id}+${orders.length}`, number: orders.length + 1, state: options.renewPaid ? 'paid' : 'waiting', renews: id, email: earlier.email, lines };
        orders.push(made);
        moved.push(`again ${id} ${product}${to ? ` ${to}` : ''}`);
        return made;
      },
      // A change of plan (ADR 0151 d4): a new order for the other plan, paid at once as a renewal would be when the test says so.
      changePlan: async (id, product, to, period) => {
        const earlier = order(id);
        if (!earlier) throw new Error('there is no such order');
        const was = ((earlier.lines as Row[] | undefined) ?? []).find((l) => l.product === product);
        if (!was) throw new Error(`order ${id} has no line of ${product}`);
        const made: Row & { link: string } = { id: `${id}~${orders.length}`, number: orders.length + 1, state: options.renewPaid ? 'paid' : 'waiting', changes: id, email: earlier.email, lines: [{ ...was, product: to }], link: `/_/order/${id}~${orders.length}` };
        orders.push(made);
        moved.push(`change ${id} ${product} ${to} ${period.from} ${period.until}`);
        return made;
      },
      // An order the extension makes (ADR 0114 d2): waiting, with its link; of several lines (ADR 0153 d1), each its days.
      make: async (asked) => {
        const asks = asked.lines ?? [{ product: asked.product ?? '', quantity: asked.quantity, detail: asked.detail, on: asked.on }];
        if (!asks.length || asks.length > 24) throw new Error('an order an extension makes has 1 to 24 lines');
        if (asked.coupon && !(options.coupons ?? []).includes(asked.coupon)) throw new Error('coupon: there is no such coupon, or it has ended');
        const lines = asks.map((l) => {
          const quantity = l.quantity ?? l.on?.length ?? 1;
          if (l.on && l.on.length !== quantity) throw new Error('a line that names its days counts one of it a day');
          return { product: l.product, quantity, ...(l.detail ? { detail: l.detail } : {}), ...(l.on ? { on: l.on } : {}) };
        });
        const made: Row & { link: string } = {
          id: `made-${orders.length + 1}`,
          number: orders.length + 1,
          state: 'waiting',
          email: asked.email,
          lines,
          ...(asked.coupon ? { totals: { coupon: asked.coupon } } : {}),
          ...(asked.deposit ? { deposit: { percent: asked.deposit } } : {}),
          link: `/_/order/made-${orders.length + 1}`,
        };
        orders.push(made);
        const said = lines.map((l) => `${l.product}${l.quantity !== 1 ? ` ×${l.quantity}` : ''}${l.detail ? ` ${l.detail}` : ''}${l.on ? ` on ${l.on.join(',')}` : ''}`).join(' + ');
        moved.push(`make ${said}${asked.coupon ? ` coupon ${asked.coupon}` : ''}${asked.deposit ? ` deposit ${asked.deposit}%` : ''}`);
        return made;
      },
      // The rest of a paid deposit (ADR 0154 d10): made once, waiting, with its link.
      rest: async (id, tell) => {
        const first = order(id);
        if (!first || !first.deposit) throw new Error('there is no such deposit order');
        const deposit = first.deposit as Row;
        if (typeof deposit.rest === 'string') return { ...order(deposit.rest)!, link: `/_/order/${deposit.rest}` } as Row & { link: string };
        if (first.state !== 'paid') throw new Error(`order ${String(first.number)} was not paid`);
        const made: Row & { link: string } = { id: `${id}-rest`, number: orders.length + 1, state: 'waiting', restOf: id, email: first.email, lines: first.lines, link: `/_/order/${id}-rest` };
        orders.push(made);
        first.deposit = { ...deposit, rest: made.id };
        moved.push(`rest ${id}${tell === false ? ' untold' : ''}`);
        return made;
      },
      paid: async (id) => move(id, `paid ${id}`, { state: 'paid' }),
      refunded: async (id) => move(id, `refunded ${id}`, { state: 'refunded' }),
      // Given back whole (ADR 0148 d3): only an order the test marked `refundable`.
      refund: async (id, reason, part) => {
        const found = order(id);
        if (!found || found.refundable !== true) throw new Error('the way this order was paid gives nothing back by itself: give the money back yourself');
        // So many of one line (ADR 0153 d1): the order stands, refundable still.
        if (part) return move(id, `refund ${id} line ${part.line} ×${part.quantity}${reason ? ` ${reason}` : ''}`, {});
        return move(id, `refund ${id}${reason ? ` ${reason}` : ''}`, { state: 'refunded', refundable: false });
      },
      tracking: async (id, tracking) => move(id, `tracking ${id} ${tracking}`, { tracking }),
      sent: async (id, tracking) => move(id, `sent ${id} ${tracking}`, { state: 'sent', tracking }),
      completed: async (id) => move(id, `completed ${id}`, { state: 'completed' }),
    },
    invoices: {
      sent: async (invoice, said) => (sent[invoice] = { ...said, extension: 'test', updatedAt: new Date().toISOString() }),
    },
  };
  return { host, rows, calls, claims, later, files, moved, mail, texts, orders, members, sent };
}
