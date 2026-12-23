/**
 * One-click installs (ADR 0087 d3): the setup code a platform makes opens the
 * first page at the site's own address while nobody owns the site, the
 * platform's address is used until another is given, and Render's file says
 * what the image needs.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, publicFrom } from '../src/site/cli.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-setup-code-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PUBLIC = 'https://my-site.onrender.com';
const CODE = 'B0jrphAPOY7pg92AN0c9MN4yecczLMdwnx4OkA1KFUk=';

async function served(name: string, setupCode?: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSite({ name: 'S' });
  await store.setSiteStyle(plain);
  const editor = await startEditor(store, { listen: false, public: PUBLIC, setupCode, log: () => {} });
  const ask = (method: string, path: string, body?: unknown, ip = '198.51.100.7') =>
    editor.fetch(new Request(`${PUBLIC}${path}`, { method, headers: { host: new URL(PUBLIC).host, origin: PUBLIC, 'x-uhlaka-request': '1' }, body: body === undefined ? undefined : JSON.stringify(body) }), ip);
  const call = async (method: string, path: string, body?: unknown, ip?: string) => {
    const response = await ask(method, path, body, ip);
    return { status: response.status, data: (await response.json()) as Record<string, string> };
  };
  return { store, editor, ask, call, end: async () => (editor.stop(), await store.close()) };
}

describe('the setup code', () => {
  test('opens the first page while the site has no owner, and never after', async () => {
    const site = await served('code', ` ${CODE}\n`);
    try {
      const home = await site.ask('GET', '/');
      expect([home.status, home.headers.get('location'), home.headers.get('cache-control')]).toEqual([302, '/admin/', 'no-store']);
      expect((await site.call('GET', '/api/setup')).data).toEqual({ code: true } as never);
      expect(await site.call('POST', '/api/setup', { code: 'a guess' })).toMatchObject({ status: 400, data: { error: 'that code is not right' } });
      expect((await site.call('POST', '/api/setup', {})).status).toBe(400);
      const { secret = '' } = (await site.call('POST', '/api/setup', { code: CODE })).data;
      expect((await site.call('POST', '/api/link', { secret })).data).toMatchObject({ kind: 'setup' });
      // The link in the logs keeps working beside it.
      const logged = site.editor.setupUrl.split('#link=')[1] ?? '';
      expect((await site.call('POST', '/api/link', { secret: logged })).status).toBe(200);
      expect((await site.call('POST', '/api/link/use', { secret, name: 'Ana', email: 'ana@example.com', password: 'a long enough password' })).status).toBe(200);
      expect((await site.call('GET', '/api/setup')).data).toEqual({ code: false } as never);
      expect((await site.call('POST', '/api/setup', { code: CODE })).status).toBe(410);
      expect((await site.call('POST', '/api/link/use', { secret: logged, name: 'Eve', email: 'eve@example.com', password: 'a long enough password' })).status).toBe(410);
      expect((await site.ask('GET', '/')).headers.get('location')).toBeNull();
    } finally {
      await site.end();
    }
  });

  test('wrong codes are counted, and the right one waits with them', async () => {
    const site = await served('tries', CODE);
    try {
      let status = 400;
      for (let i = 0; i < 60 && status === 400; i++) ({ status } = await site.call('POST', '/api/setup', { code: `guess ${i}` }));
      expect(status).toBe(429);
      expect((await site.call('POST', '/api/setup', { code: CODE })).status).toBe(429);
      expect((await site.call('POST', '/api/setup', { code: CODE }, '203.0.113.9')).status).toBe(200);
    } finally {
      await site.end();
    }
  });

  test('without one, or with one short enough to guess, the site asks for none', async () => {
    for (const [name, code] of [['none', undefined], ['short', '1234']] as const) {
      const site = await served(name, code);
      try {
        expect((await site.call('GET', '/api/setup')).data).toEqual({ code: false } as never);
        expect((await site.call('POST', '/api/setup', { code: code ?? '' })).status).toBe(410);
        expect((await site.ask('GET', '/')).headers.get('location')).toBeNull();
      } finally {
        await site.end();
      }
    }
  });
});

test('the command says how to open the first page with the code, and why a short one is not used', async () => {
  const site = join(dir, 'command.db');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => void lines.push(String(line));
  try {
    await main(['init', site, '--start=empty']);
    for (const code of [CODE, '1234']) {
      process.env.UHLAKA_SETUP_CODE = code;
      (await main(['serve', site, `--public=${PUBLIC}`, '--port=0']))?.stop();
    }
  } finally {
    console.log = log;
    delete process.env.UHLAKA_SETUP_CODE;
  }
  const said = lines.join('\n');
  expect(said.split('type the setup code')).toHaveLength(2);
  expect(said).toContain('it must be at least 16 characters');
  expect(said).not.toContain(CODE);
});

test("the address is the owner's, else the platform's, else the image's own", () => {
  const image = 'http://localhost:4321';
  expect(publicFrom({})).toBe('');
  expect(publicFrom({ UHLAKA_PUBLIC: image })).toBe(image);
  expect(publicFrom({ UHLAKA_PUBLIC: image, RENDER_EXTERNAL_URL: PUBLIC })).toBe(PUBLIC);
  expect(publicFrom({ RAILWAY_PUBLIC_DOMAIN: 'a.up.railway.app' })).toBe('https://a.up.railway.app');
  expect(publicFrom({ UHLAKA_PUBLIC: 'https://example.com', RENDER_EXTERNAL_URL: PUBLIC })).toBe('https://example.com');
});

test("Render's file runs the image as the Dockerfile makes it", async () => {
  const root = join(import.meta.dir, '..');
  const blueprint = Bun.YAML.parse(await Bun.file(join(root, 'render.yaml')).text()) as { services: { image: { url: string }; disk: { mountPath: string }; healthCheckPath: string; envVars: { key: string; value?: string; generateValue?: boolean }[] }[] };
  const dockerfile = await Bun.file(join(root, 'docker', 'Dockerfile')).text();
  const [service] = blueprint.services;
  expect(service?.image.url).toBe('ghcr.io/uhlaka-devs/uhlaka:latest');
  expect(dockerfile).toContain(`VOLUME ${service?.disk.mountPath}`);
  expect(dockerfile).toContain(`EXPOSE ${service?.envVars.find((v) => v.key === 'PORT')?.value}`);
  expect(dockerfile).toContain('UHLAKA_PUBLIC=http://localhost:4321');
  expect(service?.envVars.find((v) => v.key === 'UHLAKA_SETUP_CODE')?.generateValue).toBe(true);
  expect(service?.healthCheckPath).toBe('/_/health');
});
