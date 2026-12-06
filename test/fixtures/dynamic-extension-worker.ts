/**
 * A Worker that runs one extension in a Dynamic Worker (ADR 0116 d7), the way
 * the site's Worker does, and answers its host's questions itself: what
 * `worker-runtime.test.ts` starts under `wrangler dev` to try `dynamicRunner`
 * in Cloudflare's own runtime.
 */
import { RpcTarget } from 'cloudflare:workers';
import type { FromRunner } from '../../src/site/extension-runner.ts';
import { dynamicRunner, type WorkerLoader } from '../../src/worker/extensions.ts';

const CODE = `export const actions = {
  async count(input, host) {
    const rows = await host.collections.list('notes');
    const site = await host.site();
    return { rows: rows.length, site: site.name, input };
  },
  async online() {
    try { await fetch('https://example.com/'); return 'reached'; } catch (error) { return 'refused: ' + error.message; }
  },
  async broken() { throw new Error('it broke'); },
};`;

export default {
  async fetch(request: Request, env: { LOADER: WorkerLoader }): Promise<Response> {
    const action = new URL(request.url).searchParams.get('action') ?? 'count';
    const runner = dynamicRunner(env.LOADER, RpcTarget as new () => object)('notes');
    const said: FromRunner[] = [];
    const answer = new Promise<FromRunner>((resolve) => {
      runner.onMessage((message) => {
        said.push(message);
        if (message.t === 'loaded') runner.send({ t: 'run', id: 1, action, input: { asked: action } });
        if (message.t === 'ask') runner.send({ t: 'answer', id: message.id, ok: true, value: message.method === 'list' ? [{ id: 'a' }, { id: 'b' }] : { name: 'On Workers' } });
        if (message.t === 'done') resolve(message);
      });
    });
    runner.send({ t: 'load', code: CODE });
    const done = await answer;
    return Response.json({ done, asked: said.filter((m) => m.t === 'ask').map((m) => (m as { method: string }).method), loaded: said.find((m) => m.t === 'loaded') });
  },
};
