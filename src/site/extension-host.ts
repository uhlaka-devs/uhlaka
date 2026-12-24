import type { ExtensionHost } from '../../sdk/index.ts';

/**
 * The host an extension's code is given: each call is a question to the
 * program, `ask(method, args)`. Kept free of anything outside it, so the
 * Worker can give a Dynamic Worker the same host from its source
 * (ADR 0116 d7).
 */
export function hostWith(asked: (method: string, args: unknown[]) => Promise<unknown>): ExtensionHost {
  const ask = (method: string, ...args: unknown[]): Promise<never> => asked(method, args) as Promise<never>;
  return {
    collections: {
      list: (collection) => ask('list', collection),
      read: (collection, id) => ask('read', collection, id),
      insert: (collection, row) => ask('insert', collection, row),
      update: (collection, id, row) => ask('update', collection, id, row),
      delete: (collection, id) => ask('delete', collection, id),
      add: (collection, id, numbers, row) => ask('add', collection, id, numbers, row ?? {}),
      take: (collection, id, numbers) => ask('take', collection, id, numbers),
      find: (collection, query) => ask('find', collection, query ?? {}),
    },
    claim: (name) => ask('claim', name),
    later: (action, input, minutes) => ask('later', action, input ?? null, minutes ?? 0),
    files: {
      put: (file) => ask('files.put', file),
      remove: (id) => ask('files.remove', id),
    },
    fetch: (url, init) => ask('fetch', url, init ?? {}),
    site: () => ask('site'),
    picture: (src) => ask('picture', src),
    published: () => ask('published'),
    entries: (trait) => ask('entries', trait),
    members: {
      get: (id) => ask('members.get', id),
      find: (email) => ask('members.find', email),
      levels: () => ask('members.levels'),
      give: (id, level) => ask('members.give', id, level),
      take: (id, level) => ask('members.take', id, level),
    },
    mail: {
      send: (id, message, values) => ask('mail.send', id, message, values ?? {}),
      forget: (address) => ask('mail.forget', address),
    },
    sms: {
      send: (to, text, what) => ask('sms.send', to, text, what ?? ''),
      forget: (number) => ask('sms.forget', number),
    },
    orders: {
      get: (id) => ask('orders.get', id),
      again: (id, product, to) => ask('orders.again', id, product, ...(to ? [to] : [])),
      changePlan: (id, product, to, period) => ask('orders.changePlan', id, product, to, period),
      make: (asked) => ask('orders.make', asked),
      rest: (id, tell) => ask('orders.rest', id, ...(tell === false ? [false] : [])),
      paid: (id) => ask('orders.paid', id),
      refunded: (id) => ask('orders.refunded', id),
      refund: (id, reason, part) => ask('orders.refund', id, reason ?? '', ...(part ? [part] : [])),
      tracking: (id, tracking) => ask('orders.tracking', id, tracking),
      sent: (id, tracking) => ask('orders.sent', id, tracking),
      completed: (id) => ask('orders.completed', id),
    },
    invoices: {
      sent: (invoice, said) => ask('invoices.sent', invoice, said),
    },
  };
}
