/**
 * Each extension in a Dynamic Worker of its own (ADR 0116 d7): on Cloudflare
 * an extension's signed code is loaded by the Worker Loader binding into an
 * isolate apart from the site's, never into the site's own. It has no
 * network (`globalOutbound: null`), no database, no setting and no secret of
 * the site. Its only way out is the host, passed to each call as an RPC
 * object: the same questions a runner process asks on a server
 * (`extension-runner.ts`), answered by the site for what the extension
 * declared and nothing else.
 *
 * To `extensions.ts` this is one more way to start a runner (`Spawn`): the
 * messages are the same as a process's.
 */
import type { FromRunner, ToRunner } from '../site/extension-runner.ts';
import { hostWith } from '../site/extension-host.ts';
import type { Spawn } from '../site/extensions.ts';

/** What the Worker uses of Cloudflare's Worker Loader binding, said here so nothing is installed for it. */
export interface WorkerLoader {
  get(
    id: string,
    code: () => Promise<{ compatibilityDate: string; compatibilityFlags?: string[]; mainModule: string; modules: Record<string, string>; globalOutbound: null; env?: Record<string, unknown> }>,
  ): { getEntrypoint(): ExtensionEntrypoint };
}

/** What the runner module of a Dynamic Worker answers. */
interface ExtensionEntrypoint {
  actions(): Promise<string[]>;
  run(action: string, input: unknown, host: unknown): Promise<unknown>;
}

/** The same date as the site's Worker: an extension runs on the same runtime as the program that loaded it. */
const COMPATIBILITY_DATE = '2026-11-01';

/**
 * The module that runs an extension's code in its Dynamic Worker: its actions,
 * each called with a host made of the site's RPC object, and no `fetch`.
 */
export const RUNNER_MODULE = `import { WorkerEntrypoint } from 'cloudflare:workers';
import * as extension from './extension.js';
const hostWith = ${hostWith.toString()};
const actions = extension.actions ?? {};
globalThis.fetch = () => Promise.reject(new Error('an extension calls out with host.fetch, to the hosts it declared'));
export default class Runner extends WorkerEntrypoint {
  actions() { return Object.keys(actions); }
  async run(action, input, host) {
    const one = actions[action];
    if (typeof one !== 'function') throw new Error('the extension has no action "' + action + '"');
    try {
      return (await one(input, hostWith((method, args) => host.ask(method, args)))) ?? null;
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error));
    }
  }
}
`;

/** A short hash of the code, so a new version of an extension is a new isolate. */
async function hashOf(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Runners in Dynamic Workers. `RpcTarget` is Cloudflare's, given by the
 * Worker (`cloudflare:workers`), so this file loads anywhere.
 */
export const dynamicRunner =
  (loader: WorkerLoader, RpcTarget: new () => object): Spawn =>
  (name) => {
    let handler: (message: FromRunner) => void = () => {};
    const exits: (() => void)[] = [];
    let entry: ExtensionEntrypoint | null = null;
    let gone = false;
    let asked = 0;
    const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
    const tell = (message: FromRunner): void => {
      if (!gone) handler(message);
    };
    /** The host of one call: each question becomes the `ask` message a runner process sends. */
    class Host extends RpcTarget {
      constructor(private readonly run: number) {
        super();
      }
      ask(method: string, args: unknown[]): Promise<unknown> {
        return new Promise((resolve, reject) => {
          const id = ++asked;
          waiting.set(id, { resolve, reject });
          tell({ t: 'ask', id, run: this.run, method, args });
        });
      }
    }
    const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
    return {
      send: (message: ToRunner) => {
        if (gone) return;
        if (message.t === 'answer') {
          const one = waiting.get(message.id);
          waiting.delete(message.id);
          if (message.ok) one?.resolve(message.value);
          else one?.reject(new Error(message.error));
          return;
        }
        if (message.t === 'load') {
          void (async () => {
            try {
              const id = `${name ?? 'extension'}:${await hashOf(message.code)}`;
              entry = loader
                .get(id, async () => ({
                  compatibilityDate: COMPATIBILITY_DATE,
                  mainModule: 'runner.js',
                  modules: { 'runner.js': RUNNER_MODULE, 'extension.js': message.code },
                  // No network: what it calls out to goes through host.fetch, to the hosts it declared.
                  globalOutbound: null,
                  env: {},
                }))
                .getEntrypoint();
              tell({ t: 'loaded', actions: await entry.actions() });
            } catch (error) {
              tell({ t: 'loaded', error: said(error) });
            }
          })();
          return;
        }
        const run = message;
        void (async () => {
          try {
            if (!entry) throw new Error('the extension is not loaded');
            tell({ t: 'done', id: run.id, ok: true, value: (await entry.run(run.action, run.input, new Host(run.id))) ?? null });
          } catch (error) {
            tell({ t: 'done', id: run.id, ok: false, error: said(error) });
          }
        })();
      },
      onMessage: (next) => {
        handler = next;
      },
      onExit: (exit) => void exits.push(exit),
      kill: () => {
        if (gone) return;
        gone = true;
        for (const one of waiting.values()) one.reject(new Error('the extension was stopped'));
        waiting.clear();
        exits.forEach((exit) => exit());
      },
      // An isolate's memory is held by Cloudflare's own limit (ADR 0116 d7).
      memory: () => null,
    };
  };
