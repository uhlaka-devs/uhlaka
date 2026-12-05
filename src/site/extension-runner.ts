/**
 * Where an extension's code runs (ADR 0026): a process of its own, started by
 * the program with an empty environment in an empty folder. It holds no
 * database and no setting of the site. All it can do for the extension is
 * ask the program, which answers only for what the extension declared: its
 * own collections, as each action listed them, and the hosts it may call.
 *
 * On Linux it is closed before it reads any code (ADR 0076 d7, as amended
 * 2026-11-30): a user of its own, given when it was started (by the program
 * through `setpriv`, or by systemd on a server), and a kernel ban on every
 * socket, which it puts on itself (`confine.ts`). Where that cannot hold,
 * it runs no code, and says why.
 */
import { rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExtensionHost } from '../../sdk/index.ts';
import { confine } from './confine.ts';

/** What goes between the program and this process. */
export type ToRunner =
  | { t: 'load'; code: string }
  | { t: 'run'; id: number; action: string; input: unknown }
  | { t: 'answer'; id: number; ok: boolean; value?: unknown; error?: string };
export type FromRunner =
  | { t: 'loaded'; error?: string; actions?: string[] }
  | { t: 'ask'; id: number; run: number; method: string; args: unknown[] }
  | { t: 'done'; id: number; ok: boolean; value?: unknown; error?: string };

/** The host's type is the SDK's (ADR 0095), so that an extension needs nothing of the program. */
export type { ExtensionHost, Member } from '../../sdk/index.ts';

/**
 * `refused` is why this process may not run code (it could not be closed),
 * or null: every load is then answered with it, and no code is read.
 */
export function runner(send: (message: FromRunner) => void, receive: (handler: (message: ToRunner) => void) => void, refused: string | null = null): void {
  let actions: Record<string, (input: unknown, host: ExtensionHost) => unknown> = {};
  let asked = 0;
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  // Made when the code comes; the program may send it before this process is ready to listen.
  let folder = '';
  process.on('exit', () => folder && rmSync(folder, { recursive: true, force: true }));

  const hostFor = (run: number): ExtensionHost => {
    const ask = (method: string, ...args: unknown[]): Promise<never> =>
      new Promise((resolve, reject) => {
        const id = ++asked;
        waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
        send({ t: 'ask', id, run, method, args });
      });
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
      orders: {
        get: (id) => ask('orders.get', id),
        again: (id, product) => ask('orders.again', id, product),
        make: (asked) => ask('orders.make', asked),
        paid: (id) => ask('orders.paid', id),
        refunded: (id) => ask('orders.refunded', id),
        tracking: (id, tracking) => ask('orders.tracking', id, tracking),
        sent: (id, tracking) => ask('orders.sent', id, tracking),
        completed: (id) => ask('orders.completed', id),
      },
    };
  };
  // The network is the program's to reach, for the hosts declared: say so instead of failing somewhere else.
  globalThis.fetch = (() => Promise.reject(new Error('an extension calls out with host.fetch, to the hosts it declared'))) as unknown as typeof fetch;

  receive(async (message) => {
    if (message.t === 'answer') {
      const one = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.ok) one?.resolve(message.value);
      else one?.reject(new Error(message.error));
      return;
    }
    if (message.t === 'load') {
      if (refused) {
        send({ t: 'loaded', error: `its code cannot be kept apart here (${refused})` });
        return;
      }
      try {
        folder ||= await mkdtemp(join(tmpdir(), 'uhlaka-ext-'));
        const file = join(folder, `extension-${Date.now()}.mjs`);
        await writeFile(file, message.code);
        const module = (await import(file)) as { actions?: Record<string, (input: unknown, host: ExtensionHost) => unknown> };
        actions = module.actions ?? {};
        await rm(file, { force: true });
        send({ t: 'loaded', actions: Object.keys(actions) });
      } catch (error) {
        send({ t: 'loaded', error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    const action = actions[message.action];
    try {
      if (typeof action !== 'function') throw new Error(`the extension has no action "${message.action}"`);
      send({ t: 'done', id: message.id, ok: true, value: (await action(message.input, hostFor(message.id))) ?? null });
    } catch (error) {
      send({ t: 'done', id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** Messages as lines of JSON, over a stream: how a runner on a server talks over its socket. */
export function lines(onLine: (message: unknown) => void): (chunk: Uint8Array | string) => void {
  const decoder = new TextDecoder();
  let rest = '';
  return (chunk) => {
    rest += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let at = rest.indexOf('\n');
    while (at >= 0) {
      const line = rest.slice(0, at);
      rest = rest.slice(at + 1);
      if (line.trim()) onLine(JSON.parse(line));
      at = rest.indexOf('\n');
    }
  };
}

/** What the runner needs of its process: the program's channel, or standard input and output. */
export type RunnerIo = Pick<NodeJS.Process, 'send' | 'on' | 'exit'> & { stdin: Pick<NodeJS.ReadStream, 'on'>; stdout: Pick<NodeJS.WriteStream, 'write'>; stderr: Pick<NodeJS.WriteStream, 'write'> };

/**
 * Run as the child. Started by the program, the messages come over the
 * channel it opened. Started by systemd for a connection to its socket
 * (install.sh --server), they are lines on standard input and output.
 */
export function startRunner(io: RunnerIo = process, refused: string | null = null): void {
  if (io.send) {
    const send = io.send.bind(io);
    runner(
      (message) => void send(message),
      (handler) => io.on('message', (message) => handler(message as ToRunner)),
      refused,
    );
    // When the program goes, so does this.
    io.on('disconnect', () => io.exit(0));
    return;
  }
  // Standard output is the channel: what the extension prints goes to standard error instead.
  const write = io.stdout.write.bind(io.stdout);
  io.stdout.write = io.stderr.write.bind(io.stderr) as typeof io.stdout.write;
  console.log = console.error;
  runner(
    (message) => void write(`${JSON.stringify(message)}\n`),
    (handler) => {
      io.stdin.on('data', lines((message) => handler(message as ToRunner)));
      io.stdin.on('end', () => io.exit(0));
    },
    refused,
  );
}

/**
 * The runner as a process of its own: closed first, then started. The
 * program names the user it started it as in `UHLAKA_EXTENSION_UID`. Off
 * Linux there is nothing to close it with, so the program as released runs
 * no code there; from the sources (development and the program's own tests)
 * the code runs as the developer.
 */
export function startConfined(): void {
  const uid = process.env.UHLAKA_EXTENSION_UID ? Number(process.env.UHLAKA_EXTENSION_UID) : null;
  // As update.ts's isCompiled, without loading the core for it.
  const compiled = Bun.main.includes('$bunfs') || Bun.main.includes('~BUN');
  const refused = process.platform === 'linux' ? confine(uid) : compiled ? `${process.platform} cannot keep it from this computer's files` : null;
  startRunner(process, refused);
}

if (import.meta.main) startConfined();
