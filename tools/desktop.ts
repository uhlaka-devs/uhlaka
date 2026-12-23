/**
 * The desktop app (ADR 0087 d2) as people download it: the launcher in
 * `desktop/` (Go) and the program `tools/build.ts` made, packed for each
 * system. Run after it, on the same folder:
 *
 *   bun tools/desktop.ts [folder] --apps=windows,linux   # needs Go, makensis, mksquashfs
 *   bun tools/desktop.ts [folder] --apps=macos           # on a Mac: its icon in the menu bar needs Cocoa
 *
 * It writes `Uhlaka-Setup.exe`, `Uhlaka.dmg`, `Uhlaka-x64.AppImage` and
 * `Uhlaka-arm64.AppImage` in the folder. The release workflow adds them to the
 * checksums it signs. Not signed for Windows or macOS yet (ADR 0087, Signing).
 */
import { chmod, copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { releaseFile } from '../src/site/update.ts';
import { VERSION } from '../src/site/version.ts';

const root = join(import.meta.dir, '..');
const desktop = join(root, 'desktop');

/** The small program an AppImage starts with, which opens the rest: a release of the AppImage project, by its checksum. */
const RUNTIME = 'https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-';
type Runtimes = Record<'x64' | 'arm64', { name: string; sha256: string }>;
const RUNTIMES: Runtimes = {
  x64: { name: 'x86_64', sha256: '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d' },
  arm64: { name: 'aarch64', sha256: '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444' },
};

/** What a test gives in place of the network. */
export interface AppTools {
  fetch?: (url: string) => Promise<Response>;
  runtimes?: Runtimes;
}

function run(command: string[], options: { cwd?: string; env?: Record<string, string> } = {}): void {
  const done = Bun.spawnSync(command, { cwd: options.cwd ?? root, env: { ...process.env, ...options.env }, stdout: 'pipe', stderr: 'pipe' });
  if (done.exitCode !== 0) throw new Error(`${command.join(' ')}\n${done.stdout}${done.stderr}`);
}

/** The launcher for one system. Go builds it for any other, but macOS's needs a Mac. */
function launcher(out: string, os: 'windows' | 'linux' | 'darwin', arch: 'amd64' | 'arm64'): void {
  const flags = `-s -w -X main.version=${VERSION}${os === 'windows' ? ' -H=windowsgui' : ''}`;
  run(['go', 'build', '-trimpath', `-ldflags=${flags}`, '-o', out, '.'], { cwd: desktop, env: { GOOS: os, GOARCH: arch, CGO_ENABLED: os === 'darwin' ? '1' : '0' } });
}

/** A version as Windows writes one in a file, four numbers: 0.1.0-alpha.17 is 0.1.0.17. */
export const windowsNumbers = (version: string): string => {
  const [core = '', pre = ''] = version.split('-');
  return `${core}.${/(\d+)$/.exec(pre)?.[1] ?? 0}`;
};

async function windows(folder: string, work: string): Promise<string> {
  const out = join(folder, 'Uhlaka-Setup.exe');
  launcher(join(work, 'Uhlaka.exe'), 'windows', 'amd64');
  await copyFile(join(folder, releaseFile('windows-x64')), join(work, 'uhlaka-program.exe'));
  await copyFile(join(desktop, 'icons', 'uhlaka.ico'), join(work, 'uhlaka.ico'));
  await copyFile(join(root, 'LICENSE'), join(work, 'LICENSE.txt'));
  run(['makensis', '-V2', `-DVERSION=${VERSION}`, `-DNUMBERS=${windowsNumbers(VERSION)}`, `-DFILES=${work}`, `-DOUT=${out}`, join(desktop, 'windows.nsi')]);
  return out;
}

const DESKTOP_ENTRY = `[Desktop Entry]
Type=Application
Name=Uhlaka
Comment=Build your website
Exec=uhlaka-app
Icon=uhlaka
Categories=Development;WebDevelopment;
Terminal=false
Actions=stop;

[Desktop Action stop]
Name=Stop Uhlaka
Exec=uhlaka-app --stop
`;

async function appImage(folder: string, work: string, arch: 'x64' | 'arm64', tools: AppTools): Promise<string> {
  const out = join(folder, `Uhlaka-${arch}.AppImage`);
  const app = join(work, 'AppDir');
  const bin = join(app, 'usr', 'bin');
  await mkdir(bin, { recursive: true });
  launcher(join(bin, 'uhlaka-app'), 'linux', arch === 'x64' ? 'amd64' : 'arm64');
  await copyFile(join(folder, releaseFile(`linux-${arch}`)), join(bin, 'uhlaka-program'));
  await chmod(join(bin, 'uhlaka-program'), 0o755);
  await symlink('usr/bin/uhlaka-app', join(app, 'AppRun'));
  await writeFile(join(app, 'uhlaka.desktop'), DESKTOP_ENTRY);
  await copyFile(join(desktop, 'icons', 'uhlaka.png'), join(app, 'uhlaka.png'));
  await symlink('uhlaka.png', join(app, '.DirIcon'));

  const { name, sha256 } = (tools.runtimes ?? RUNTIMES)[arch];
  const response = await (tools.fetch ?? fetch)(`${RUNTIME}${name}`);
  if (!response.ok) throw new Error(`the AppImage runtime answered ${response.status}`);
  const runtime = new Uint8Array(await response.arrayBuffer());
  if (new Bun.CryptoHasher('sha256').update(runtime).digest('hex') !== sha256) throw new Error(`the AppImage runtime for ${arch} is not the one expected`);
  // An AppImage is its runtime with the files after it, as a squashfs.
  const files = join(work, 'files.squashfs');
  run(['mksquashfs', app, files, '-root-owned', '-noappend', '-comp', 'zstd', '-quiet', '-no-progress']);
  await Bun.write(out, Buffer.concat([runtime, await Bun.file(files).bytes()]));
  await chmod(out, 0o755);
  return out;
}

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Uhlaka</string>
  <key>CFBundleDisplayName</key><string>Uhlaka</string>
  <key>CFBundleIdentifier</key><string>org.uhlaka.app</string>
  <key>CFBundleExecutable</key><string>Uhlaka</string>
  <key>CFBundleIconFile</key><string>uhlaka</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION.split('-')[0]}</string>
  <key>CFBundleVersion</key><string>${windowsNumbers(VERSION).split('.').slice(0, 3).join('.')}</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSDocumentsFolderUsageDescription</key><string>Your site is kept in the Uhlaka folder in Documents.</string>
</dict></plist>
`;

/** One app for both kinds of Mac: a person is not asked which processor theirs has. */
async function macos(folder: string, work: string): Promise<string> {
  const out = join(folder, 'Uhlaka.dmg');
  const image = join(work, 'image');
  const contents = join(image, 'Uhlaka.app', 'Contents');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await mkdir(join(contents, 'Resources'), { recursive: true });
  for (const arch of ['amd64', 'arm64'] as const) {
    launcher(join(work, arch), 'darwin', arch);
    const program = join(contents, 'Resources', `uhlaka-${arch}`);
    await copyFile(join(folder, releaseFile(`darwin-${arch === 'amd64' ? 'x64' : arch}`)), program);
    await chmod(program, 0o755);
    run(['codesign', '--force', '--sign', '-', program]);
  }
  run(['lipo', '-create', '-output', join(contents, 'MacOS', 'Uhlaka'), join(work, 'amd64'), join(work, 'arm64')]);
  await writeFile(join(contents, 'Info.plist'), infoPlist);
  await copyFile(join(desktop, 'icons', 'uhlaka.icns'), join(contents, 'Resources', 'uhlaka.icns'));
  await copyFile(join(root, 'LICENSE'), join(contents, 'Resources', 'LICENSE.txt'));
  run(['codesign', '--force', '--sign', '-', join(image, 'Uhlaka.app')]);
  // The window that opens shows the app beside the folder it is dragged to.
  await symlink('/Applications', join(image, 'Applications'));
  run(['hdiutil', 'create', '-volname', 'Uhlaka', '-srcfolder', image, '-ov', '-format', 'UDZO', out]);
  return out;
}

export async function makeApps(folder: string, apps: string[], tools: AppTools = {}): Promise<string[]> {
  const makers: Record<string, ((work: string) => Promise<string>)[]> = {
    windows: [(work) => windows(folder, work)],
    linux: [(work) => appImage(folder, work, 'x64', tools), (work) => appImage(folder, work, 'arm64', tools)],
    'linux-x64': [(work) => appImage(folder, work, 'x64', tools)],
    macos: [(work) => macos(folder, work)],
  };
  const unknown = apps.filter((app) => !makers[app]);
  if (unknown.length) throw new Error(`no such app: ${unknown.join(', ')}; there are ${Object.keys(makers).join(', ')}`);
  const made: string[] = [];
  for (const make of apps.flatMap((app) => makers[app] ?? [])) {
    const work = await mkdtemp(join(tmpdir(), 'uhlaka-app-'));
    try {
      made.push(await make(work));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  return made;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const folder = resolve(args.find((a) => !a.startsWith('--')) ?? 'dist-bin');
  const apps = args.find((a) => a.startsWith('--apps='))?.slice(7).split(',') ?? ['windows', 'linux'];
  for (const file of await makeApps(folder, apps)) console.log(`${file}  ${(Bun.file(file).size / 1_048_576).toFixed(1)} MB`);
}
