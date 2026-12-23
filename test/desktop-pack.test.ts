/**
 * How the desktop app is packed for each system (ADR 0087 d2,
 * tools/desktop.ts), with stand-ins for the tools that do it (Go, makensis,
 * mksquashfs, and macOS's own): what each is given, and what is in the app.
 * The real ones run in the workflow "Desktop app", which also tries the app.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VERSION } from '../src/site/version.ts';
import { makeApps, windowsNumbers } from '../tools/desktop.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-pack-'));
const bin = join(dir, 'bin');
const dist = join(dir, 'dist');
const calls = join(dir, 'calls');
const path = process.env.PATH;

/** A stand-in: writes down how it was called, then does `does`, in sh. */
const tool = async (name: string, does: string): Promise<void> => {
  await writeFile(join(bin, name), `#!/bin/sh\necho "${name} $GOOS $GOARCH $CGO_ENABLED $*" >> "${calls}"\n${does}\n`);
  await chmod(join(bin, name), 0o755);
};
const called = async (): Promise<string> => readFile(calls, 'utf8');

beforeAll(async () => {
  await mkdir(bin);
  await mkdir(dist);
  for (const platform of ['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'windows-x64.exe']) await writeFile(join(dist, `uhlaka-${platform}`), `program ${platform}`);
  // The file named after -o (go), or -output (lipo).
  await tool('go', 'while [ "$1" != -o ]; do shift; done; echo "launcher $GOOS $GOARCH" > "$2"');
  await tool('lipo', 'cat "$4" "$5" > "$3"');
  await tool('codesign', 'exit 0');
  await tool('makensis', 'for a in "$@"; do case "$a" in -DFILES=*) files=${a#-DFILES=} ;; -DOUT=*) out=${a#-DOUT=} ;; esac; done; ls "$files" > "$out"');
  // The folder's files and their words, in place of a squashfs or a disk image.
  await tool('mksquashfs', '(cd "$1" && find . | sort && cat usr/bin/uhlaka-program uhlaka.desktop) > "$2"');
  await tool('hdiutil', 'for out in "$@"; do :; done; (cd "$5" && find . | sort && cat Uhlaka.app/Contents/Info.plist) > "$out"');
  process.env.PATH = `${bin}:${path}`;
});
afterAll(async () => {
  process.env.PATH = path;
  await rm(dir, { recursive: true, force: true });
});

test("a version as Windows' four numbers", () => {
  expect(windowsNumbers('0.1.0-alpha.17')).toBe('0.1.0.17');
  expect(windowsNumbers('1.2.3')).toBe('1.2.3.0');
});

describe('the app', () => {
  test('for Windows: the launcher without a console, the program beside it, in one installer', async () => {
    const [file = ''] = await makeApps(dist, ['windows']);
    expect(file).toBe(join(dist, 'Uhlaka-Setup.exe'));
    expect((await readFile(file, 'utf8')).trim().split('\n').sort()).toEqual(['LICENSE.txt', 'Uhlaka.exe', 'uhlaka-program.exe', 'uhlaka.ico']);
    expect(await called()).toContain(`go windows amd64 0 build -trimpath -ldflags=-s -w -X main.version=${VERSION} -H=windowsgui`);
  });

  test('for Linux: the runtime, checked, then the files, for each processor', async () => {
    const runtime = 'the runtime';
    const sha256 = new Bun.CryptoHasher('sha256').update(runtime).digest('hex');
    const asked: string[] = [];
    const get = async (url: string): Promise<Response> => (asked.push(url), new Response(runtime));
    const runtimes = { x64: { name: 'x86_64', sha256 }, arm64: { name: 'aarch64', sha256 } };
    const files = await makeApps(dist, ['linux'], { fetch: get, runtimes });
    expect(files).toEqual([join(dist, 'Uhlaka-x64.AppImage'), join(dist, 'Uhlaka-arm64.AppImage')]);
    expect(asked.map((url) => url.split('/').at(-1))).toEqual(['runtime-x86_64', 'runtime-aarch64']);
    const arm = await readFile(files[1] ?? '', 'utf8');
    expect(arm).toStartWith(runtime);
    for (const part of ['./AppRun', './uhlaka.png', './usr/bin/uhlaka-app', 'program linux-arm64', 'Exec=uhlaka-app --stop']) expect(arm).toContain(part);
    expect((await stat(files[0] ?? '')).mode & 0o111).toBe(0o111);
    // A runtime that is not the one expected, or not there, makes nothing.
    await expect(makeApps(dist, ['linux-x64'], { fetch: get })).rejects.toThrow('is not the one expected');
    await expect(makeApps(dist, ['linux-x64'], { fetch: async () => new Response('', { status: 404 }) })).rejects.toThrow('answered 404');
  });

  test('for macOS: one app for both processors, each with its program, without an icon in the Dock', async () => {
    const [file = ''] = await makeApps(dist, ['macos']);
    const image = await readFile(file, 'utf8');
    for (const part of ['./Applications', 'Contents/MacOS/Uhlaka', 'Resources/uhlaka-amd64', 'Resources/uhlaka-arm64', 'Resources/uhlaka.icns', '<key>LSUIElement</key><true/>']) expect(image).toContain(part);
    for (const arch of ['amd64', 'arm64']) expect(await called()).toContain(`go darwin ${arch} 1 build`);
  });

  test('a tool that fails is said, and so is an app there is not', async () => {
    await tool('makensis', 'echo "no room" >&2; exit 3');
    await expect(makeApps(dist, ['windows'])).rejects.toThrow('no room');
    await expect(makeApps(dist, ['amiga'])).rejects.toThrow('no such app: amiga');
  });
});
