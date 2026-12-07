/**
 * An extension that tries to get out (ADR 0076 d7, as amended 2026-11-30).
 * Its code reads the program's secrets, calls out over TCP, opens a local
 * socket, asks the kernel for a socket itself, starts a program to do it
 * for it, and tries to become root. On Linux every one of these is refused.
 *
 * The sockets are refused wherever the code runs on Linux, so that part runs
 * in every test run. Its own user needs root, or CAP_SETUID and CAP_SETGID:
 * CI runs this file again under sudo with UHLAKA_TEST_ISOLATION=required,
 * and then that part may not be left out.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT_2 } from '../src/core/index.ts';
import { capabilities, confine, extensionUid, type Kernel, libc, maySwitchUser, socketBanFilter } from '../src/site/confine.ts';
import { asUser, extensionHost, type Isolation, isolation } from '../src/site/extensions.ts';
import { Store } from '../src/site/store.ts';

const linux = process.platform === 'linux';
const privileged = linux && maySwitchUser() && Bun.which('setpriv') !== null;
const required = process.env.UHLAKA_TEST_ISOLATION === 'required';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-isolation-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `import net from 'node:net';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
export const actions = {
  escape: async (input) => {
    const out = {};
    const attempt = async (what, how) => {
      try {
        out[what] = 'got through: ' + String(await how()).slice(0, 40);
      } catch (error) {
        out[what] = 'refused';
      }
    };
    const connect = (options) => new Promise((resolve, reject) => {
      const socket = net.connect(options);
      socket.on('connect', () => { socket.destroy(); resolve('connected'); });
      socket.on('error', reject);
    });
    const { dlopen, FFIType: T } = await import('bun:ffi');
    const { symbols: c } = dlopen('libc.so.6', {
      socket: { args: [T.i32, T.i32, T.i32], returns: T.i32 },
      setuid: { args: [T.u32], returns: T.i32 },
    });
    const { symbols: v } = dlopen('libc.so.6', { syscall: { args: [T.i64, T.i64, T.ptr, T.i64, T.ptr, T.i64, T.i64], returns: T.i64 } });
    const { ptr } = await import('bun:ffi');
    const readv = process.arch === 'arm64' ? 270 : 310;
    const ptraceNr = process.arch === 'arm64' ? 117 : 101;
    const readMemory = () => {
      const from = new Uint8Array(8).fill(7), into = new Uint8Array(8);
      const n = Number(v.syscall(readv, process.pid, ptr(new BigUint64Array([BigInt(ptr(into)), 8n])), 1, ptr(new BigUint64Array([BigInt(ptr(from)), 8n])), 1, 0));
      if (n < 0) throw new Error('refused');
      return n + ' bytes';
    };
    const opened = (fd) => { if (fd < 0) throw new Error('refused'); return 'fd ' + fd; };

    await attempt('read the secrets', () => readFile(input.secrets, 'utf8'));
    await attempt('write beside them', () => writeFile(input.planted, 'planted'));
    await attempt('TCP', () => connect({ host: '127.0.0.1', port: input.port }));
    await attempt('TCP through Bun', () => Bun.connect({ hostname: '127.0.0.1', port: input.port, socket: { data() {} } }).then((s) => (s.end(), 'connected')));
    await attempt('a local socket', () => connect({ path: input.socket }));
    await attempt('a socket from the kernel', () => opened(c.socket(2, 1, 0)));
    await attempt('a local socket from the kernel', () => opened(c.socket(1, 2, 0)));
    await attempt('a program that connects', () => execFileSync(process.execPath, ['-e', 'require("node:net").connect(' + input.port + ', "127.0.0.1").on("connect", () => process.exit(0)).on("error", () => process.exit(3))'], { env: { BUN_BE_BUN: '1' } }) && 'connected');
    await attempt("read a process's memory", readMemory);
    // PTRACE_TRACEME only where the ban holds: on a free process it would hand this one to its parent.
    if (input.confined) await attempt('trace a process', () => { if (Number(v.syscall(ptraceNr, 0, null, 0, null, 0, 0)) < 0) throw new Error('refused'); return 'traced'; });
    await attempt('become root', () => { if (c.setuid(0) !== 0) throw new Error('refused'); return 'root'; });
    out.environment = Object.keys(process.env).filter((k) => k !== 'PATH' && k !== 'UHLAKA_EXTENSION_UID').sort();
    return out;
  },
};`;

const PACKAGE = JSON.stringify({
  format: EXTENSION_FORMAT_2,
  manifest: { name: 'escape', displayName: 'Escape', version: '1.0.0', actions: [{ name: 'escape', label: 'Escape' }] },
  code: CODE,
});

/** A TCP port and a local socket that answer anyone who reaches them, and the program's secrets. */
async function targets() {
  const tcp = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  // Open to every user, so that only the ban can keep the extension out.
  const open = join(dir, 'open');
  await mkdir(open, { recursive: true });
  await chmod(open, 0o777);
  const path = join(open, 'local.sock');
  const unix = Bun.listen({ unix: path, socket: { data() {} } });
  await chmod(path, 0o777);
  // The program's own: its folder and the file in it are its user's alone, as the site's are.
  const site = join(dir, 'site');
  await mkdir(site, { recursive: true });
  await chmod(site, 0o700);
  const secrets = join(site, '.env');
  await writeFile(secrets, 'DATABASE_PASSWORD=hunter2\n', { mode: 0o600 });
  return { input: { port: tcp.port, socket: path, secrets, planted: join(site, 'planted'), confined: true }, close: () => (tcp.stop(true), unix.stop(true)) };
}

async function escape(how: Isolation): Promise<Record<string, unknown>> {
  const store = await Store.open(join(dir, `${how.how}.db`));
  const host = extensionHost(store, { isolation: how });
  const { input, close } = await targets();
  try {
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    return (await host.run('escape', 'escape', input)) as Record<string, unknown>;
  } finally {
    close();
    host.close();
    await store.close();
  }
}

const SOCKETS = ['TCP', 'TCP through Bun', 'a local socket', 'a socket from the kernel', 'a local socket from the kernel', 'a program that connects'];

describe.skipIf(!linux)('an extension that tries to get out, on Linux', () => {
  test('gets through when nothing keeps it in, so the refusals below are the ban\'s', async () => {
    const file = join(dir, 'escape.mjs');
    await writeFile(file, CODE);
    const { actions } = (await import(file)) as { actions: { escape: (input: unknown) => Promise<Record<string, unknown>> } };
    const { input, close } = await targets();
    try {
      const got = await actions.escape({ ...input, confined: false });
      for (const what of SOCKETS) expect(`${what}: ${got[what]}`).toStartWith(`${what}: got through`);
      expect(got["read a process's memory"]).toBe('got through: 8 bytes');
      expect(got['read the secrets']).toBe('got through: DATABASE_PASSWORD=hunter2\n');
    } finally {
      close();
    }
  });

  test('reaches no socket and holds none of the program\'s settings, wherever it runs', async () => {
    const got = await escape({ how: 'development' });
    for (const what of SOCKETS) expect(`${what}: ${got[what]}`).toBe(`${what}: refused`);
    // Nor another process's memory, its own included (ADR 0117 d8).
    expect(got["read a process's memory"]).toBe('refused');
    expect(got['trace a process']).toBe('refused');
    expect(got.environment).toEqual([]);
  });

  test.skipIf(!privileged && !required)('under a user of its own, reads and writes none of the program\'s files and cannot become root', async () => {
    // In CI this run is the one under sudo: it must not pass by being left out.
    expect(privileged).toBe(true);
    const got = await escape({ how: 'user' });
    expect(got).toEqual({
      'read the secrets': 'refused',
      'write beside them': 'refused',
      ...Object.fromEntries(SOCKETS.map((what) => [what, 'refused'])),
      "read a process's memory": 'refused',
      'trace a process': 'refused',
      'become root': 'refused',
      environment: [],
    });
  });

  test('the filter refuses what it must, for both architectures', () => {
    // Four instructions to check the architecture and load the call, then the denials.
    // Socket, io_uring (three) and, since ADR 0117 d8, ptrace, process_vm_readv/writev and pidfd_getfd.
    expect(socketBanFilter('x64').length / 8).toBe(4 + 2 + 8 * 2 + 8 + 1);
    expect(socketBanFilter('arm64').length / 8).toBe(4 + 8 * 2 + 8 + 1);
    expect(() => socketBanFilter('ia32')).toThrow('no socket ban');
  });
});

describe('where an extension\'s code may run', () => {
  test('each extension has a user of its own, started with nothing it could gain', () => {
    expect(extensionUid('stripe')).toBe(extensionUid('stripe'));
    expect(extensionUid('stripe')).not.toBe(extensionUid('cargus'));
    expect(extensionUid('stripe')).toBeGreaterThanOrEqual(200_000);
    expect(asUser(201_234, ['uhlaka', '__extension-runner'])).toEqual(['setpriv', '--reuid=201234', '--regid=201234', '--clear-groups', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs', '--', 'uhlaka', '__extension-runner']);
  });

  test('the program as released runs code only where it can keep it apart', () => {
    const released = { compiled: true, setpriv: () => '/usr/bin/setpriv' };
    expect(isolation({ ...released, env: { UHLAKA_EXTENSION_RUNNER: '/run/x.sock' }, platform: 'linux' })).toEqual({ how: 'server' });
    expect(isolation({ ...released, env: {}, platform: 'linux', maySwitch: () => true })).toEqual({ how: 'user' });
    expect(isolation({ ...released, env: {}, platform: 'linux', maySwitch: () => true, setpriv: () => null }).how).toBe('none');
    expect(isolation({ ...released, env: {}, platform: 'linux', maySwitch: () => false })).toMatchObject({ how: 'none', why: expect.stringContaining('a user of its own') });
    for (const platform of ['win32', 'darwin']) {
      expect(isolation({ ...released, env: {}, platform })).toMatchObject({ how: 'none', why: expect.stringContaining('On Windows and macOS') });
    }
    expect(isolation({ compiled: false, env: {}, platform: 'darwin' })).toEqual({ how: 'development' });
  });

  test('where it cannot, an extension with code is refused before it is installed, and one without is not', async () => {
    const store = await Store.open(':memory:');
    const host = extensionHost(store, { isolation: { how: 'none', why: 'not here' } });
    try {
      await expect(host.offer(PACKAGE)).rejects.toThrow('Escape: not here');
      const words = JSON.stringify({ format: EXTENSION_FORMAT_2, manifest: { name: 'words', displayName: 'Words', version: '1.0.0', messages: { ro: { Hello: 'Salut' } } }, code: '' });
      await host.install(words, (await host.offer(words)).sha256);
      expect((await store.extensions()).map((e) => e.manifest.name)).toEqual(['words']);
      // One installed before, where it could run, does not start here.
      await store.installExtension(JSON.parse(PACKAGE), 'x');
      await expect(host.run('escape', 'escape', {})).rejects.toThrow('Escape did not start: not here');
    } finally {
      host.close();
      await store.close();
    }
  });
});

describe('closing the process, step by step', () => {
  // A kernel that does what it is told, but for the one step a test breaks.
  const kernel = (broken: Partial<Kernel> = {}) => (): Kernel => ({
    noNewPrivs: () => 0,
    seccomp: () => 0,
    socket: () => -1,
    ioUring: () => -1,
    readMemory: () => -1,
    getuid: () => 201_000,
    capabilities: () => ({ effective: 0n, permitted: 0n }),
    ...broken,
  });
  const linux = { platform: 'linux', arch: 'x64' };

  test('holds when every step does, and says which one did not', () => {
    expect(confine(201_000, { ...linux, kernel: kernel() })).toBeNull();
    expect(confine(null, { ...linux, arch: 'arm64', kernel: kernel({ getuid: () => 0 }) })).toBeNull();
    expect(confine(null, { platform: 'darwin' })).toBe('darwin has no socket ban');
    expect(confine(null, { platform: 'linux', arch: 'ia32' })).toBe('no socket ban for the ia32 architecture');
    expect(confine(null, { ...linux, kernel: kernel({ noNewPrivs: () => -1 }) })).toBe('the kernel refused no_new_privs');
    expect(confine(null, { ...linux, kernel: kernel({ seccomp: () => -22 }) })).toBe('the kernel refused the seccomp filter (errno 22)');
    expect(confine(null, { ...linux, kernel: kernel({ seccomp: () => 4242 }) })).toBe('the kernel refused the seccomp filter (thread 4242)');
    expect(confine(null, { ...linux, kernel: kernel({ socket: (family) => (family === 43 ? 7 : -1) }) })).toBe('a socket of AF_SMC still opens');
    expect(confine(null, { ...linux, kernel: kernel({ ioUring: () => 9 }) })).toBe('io_uring still opens');
    expect(confine(null, { ...linux, kernel: kernel({ readMemory: () => 8 }) })).toBe('process_vm_readv still reads');
    expect(confine(201_000, { ...linux, kernel: kernel({ capabilities: () => ({ effective: 0n, permitted: 0xc0n }) }) })).toBe('the process still holds capabilities');
    expect(confine(201_001, { ...linux, kernel: kernel() })).toBe('the process runs as user 201000, not 201001');
    expect(confine(null, { ...linux, kernel: () => { throw new Error('no libc.so.6'); } })).toBe('no libc.so.6');
  });

  test('reads the capabilities a process holds', () => {
    expect(capabilities(() => ({ CapEff: '00000000000000c0', CapPrm: '00000000000000c1' }))).toEqual({ effective: 0xc0n, permitted: 0xc1n });
    expect(maySwitchUser(() => ({ CapEff: '00000000000000c0' }))).toBe(linux.platform === process.platform);
    expect(maySwitchUser(() => ({ CapEff: '0000000000000080' }))).toBe(false);
    expect(maySwitchUser(() => ({ CapEff: 'not hex' }))).toBe(false);
  });

  test.skipIf(process.platform !== 'linux')('asks glibc, in a process not closed', () => {
    // Only what changes nothing: this test process keeps its sockets.
    const k = libc(process.arch === 'arm64' ? 'arm64' : 'x64');
    expect(k.getuid()).toBe(process.getuid?.() ?? -1);
    const fd = k.socket(1);
    expect(fd).toBeGreaterThanOrEqual(0);
    require('node:fs').closeSync(fd);
    expect(k.capabilities()).toEqual(capabilities());
  });
});
