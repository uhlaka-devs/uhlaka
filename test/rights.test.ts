/**
 * The table of who may make each call of the admin (`src/site/rights.ts`,
 * audit of 2026-12-24, code quality item 2): every call the program answers
 * has a row, and the served editor refuses each row's call to every role
 * below it, with what the row says.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { DEFAULT_RIGHT, fits, mayCall, type Right, RIGHTS, rightOf } from '../src/site/rights.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { type Role, Store } from '../src/site/store.ts';

/** Calls answered before anyone is signed in, or by the open API: not the admin's rights. */
const OPEN = /^\/api\/(session|setup|link)(\/|$)|^\/api\/(v1|mcp)(\/|$)|^\/api\/$/;
const METHODS = ['GET', 'POST', 'PUT', 'DELETE'];

/** Every address of the admin's API the program names, from its sources. */
async function namedCalls(): Promise<string[]> {
  const found = new Set<string>();
  const walk = async (dir: string): Promise<void> => {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const at = join(dir, item.name);
      if (item.isDirectory()) await walk(at);
      else if (/\.(ts|svelte)$/.test(item.name)) {
        for (const [, path] of (await readFile(at, 'utf8')).matchAll(/'(?:(?:GET|PUT|POST|DELETE) )?(\/api\/[a-z0-9/_.-]*)'/g)) found.add((path as string).replace(/\/$/, '') || '/api');
      }
    }
  };
  await walk(join(import.meta.dir, '../src/site'));
  await walk(join(import.meta.dir, '../src/parts'));
  await walk(join(import.meta.dir, '../src/admin'));
  return [...found].filter((path) => !OPEN.test(`${path}/`)).sort();
}

/** An address a row is for, to call it with. */
function sampleOf(right: Right): string {
  if (right.path !== undefined) return right.path;
  if (right.start !== undefined) return right.start.endsWith('/') ? `${right.start}x` : right.start;
  return '/api/extensions/x/each';
}

/** The methods a row is for. */
function methodsOf(right: Right): string[] {
  return METHODS.filter((method) => (!right.methods || right.methods.includes(method)) && !right.except?.includes(method));
}

/** The methods for which the row decides its sample call (an earlier row may take the others). */
const decides = (right: Right): string[] => methodsOf(right).filter((method) => rightOf(method, sampleOf(right)) === right);

test('every call of the admin the program names has its own row', async () => {
  const calls = await namedCalls();
  expect(calls.length).toBeGreaterThan(120);
  const without = calls.filter((path) => METHODS.some((method) => rightOf(method, path) === DEFAULT_RIGHT));
  expect(without).toEqual([]);
});

test('every row decides some call: none is hidden behind an earlier one', () => {
  const hidden = RIGHTS.filter((right) => decides(right).length === 0);
  expect(hidden).toEqual([]);
  // A row's address and pattern are its own.
  for (const right of RIGHTS) expect([right.path, right.start, right.pattern].filter((x) => x !== undefined)).toHaveLength(1);
  expect(fits({ pattern: /^\/api\/extensions[^/]*\/[^/]*\/each(\/|$)/, who: 'editors' }, 'GET', '/api/extensions/x/each/y')).toBe(true);
});

test('the owner may make every call; an editor only what is not the owner\'s', () => {
  for (const right of RIGHTS) {
    for (const method of decides(right)) {
      const path = sampleOf(right);
      expect(mayCall('owner', method, path)).toBe(true);
      expect(mayCall('editor', method, path)).toBe(right.who !== 'owner');
      expect(mayCall('author', method, path)).toBe(right.who === 'everyone');
      expect(mayCall('contributor', method, path)).toBe(right.who === 'everyone');
    }
  }
  // An extension's action on an order is not open to everyone by the extensions' row alone (audit item 1): its own code says who.
  expect(rightOf('POST', '/api/extensions/x/run/y').more).toContain('order');
});

describe('the served editor keeps to the table', () => {
  const PUBLIC = 'https://cms.example.com';
  const ROLES: Role[] = ['owner', 'editor', 'author', 'contributor'];
  const cookies: Partial<Record<Role, string>> = {};
  let dir: string;
  let store: Store;
  let editor: EditorServer;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-rights-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', types: [postsType()] });
    editor = await startEditor(store, { listen: false, public: PUBLIC });
    for (const role of ROLES) {
      const user = await store.addUser({ email: `${role}@example.com`, role, password: 'a long enough password' });
      cookies[role] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
  });
  afterAll(async () => {
    editor.stop();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const call = async (role: Role, method: string, path: string) => {
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', cookie: cookies[role] ?? '', 'content-type': 'application/json' },
        body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
      }),
    );
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: response.status, error: data.error };
  };

  test('each row\'s call is refused to every role below it, as the row says', async () => {
    const wrong: string[] = [];
    for (const right of RIGHTS) {
      for (const method of decides(right)) {
        const path = sampleOf(right);
        for (const role of ROLES) {
          if (mayCall(role, method, path)) continue;
          const { status, error } = await call(role, method, path);
          // The owner's calls are refused to everyone else first, in one sentence; the rest with the row's.
          const said = right.who === 'owner' ? 'only the owner may do this' : (right.refused ?? 'an author writes their own entries only');
          if (status !== 403 || error !== said) wrong.push(`${role} ${method} ${path}: ${status} ${String(error)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test('a call no row names is refused to authors and contributors', async () => {
    for (const role of ['author', 'contributor'] as const) expect(await call(role, 'GET', '/api/nothing-here')).toEqual({ status: 403, error: 'an author writes their own entries only' });
  });
});
