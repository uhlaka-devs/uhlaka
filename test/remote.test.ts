/**
 * Deploy as static site to an account on a server (ADR 0086 step 3): FTP and
 * FTPS against a small FTP server, SFTP against ssh2's own server, each with
 * its files in memory (test/fixtures/remote-servers.ts).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { remoteHost, remotePath, serverOf } from '../src/site/remote.ts';
import { Store, type User } from '../src/site/store.ts';
import { type HostSettings, normalizeUploadSettings, planUpload, SENT_FILE, uploads } from '../src/site/upload.ts';
import plain from '../styles/plain.json';
import { fakeFtp, fakeSftp } from './fixtures/remote-servers.ts';

const account = (patch: Partial<HostSettings>): HostSettings => ({
  kind: 'ftp',
  folder: 'public_html',
  token: 'pw',
  siteId: '',
  siteName: '',
  address: '',
  label: '',
  branch: '',
  protocol: 'ftp',
  server: '127.0.0.1',
  port: 0,
  user: 'ana',
  pin: '',
  ...patch,
});

const site = (pages: Record<string, string>) => new Map(Object.entries(pages));
const listOf = (files: Map<string, Buffer>, folder = 'public_html') => JSON.parse(String(files.get(`${folder}/${SENT_FILE}`))).files as Record<string, string>;

const closing: (() => void)[] = [];
afterAll(() => closing.forEach((close) => close()));

describe('an account on a server', () => {
  test('settings: the protocol, the server cleaned, the port, the folder, the key kept with its lines', () => {
    const set = normalizeUploadSettings({
      reach: 'files',
      host: { kind: 'ftp', protocol: 'gopher', server: 'ftp://ftp.ana.ro; rm -rf', port: 70000, user: 'ana\r\nPASS x', folder: 'public_html\\blog\n', token: '-----BEGIN KEY-----\r\nabc\r\n-----END KEY-----', pin: 'not a pin', siteId: 'x' },
    }).host as HostSettings;
    expect(set.protocol).toBe('sftp');
    expect(set.server).toBe('ftp.ana.rorm-rf');
    expect(set.port).toBe(0);
    expect(set.user).toBe('anaPASS x');
    expect(set.folder).toBe('public_html/blog');
    expect(set.token).toBe('-----BEGIN KEY-----\nabc\n-----END KEY-----');
    expect(set.pin).toBe('');
    expect(set.siteId).toBe('');
    const pinned = normalizeUploadSettings({ host: { kind: 'ftp', protocol: 'ftps', port: 990, pin: `SHA256:${'a'.repeat(43)}` } }).host as HostSettings;
    expect([pinned.protocol, pinned.port, pinned.pin]).toEqual(['ftps', 990, `SHA256:${'a'.repeat(43)}`]);
    expect(serverOf({ server: 'h', port: 0, protocol: 'sftp' }).port).toBe(22);
    expect(serverOf({ server: 'h', port: 0, protocol: 'ftp' }).port).toBe(21);
    expect(remotePath('', 'a.html')).toBe('a.html');
    expect(remotePath('www/', 'a.html')).toBe('www/a.html');
  });

  test('FTP: Test writes and takes away a file; a wrong password is the key\'s fault', async () => {
    const ftp = fakeFtp();
    closing.push(ftp.close);
    const host = remoteHost(account({ port: ftp.port() }));
    expect(await host.test()).toBe(`ana@127.0.0.1:public_html`);
    expect(ftp.folders.has('public_html')).toBe(true);
    expect(ftp.files.size).toBe(0);
    expect(ftp.log).toContain('PASS ***');
    const refused = await remoteHost(account({ port: ftp.port(), token: 'no' }))
      .test()
      .catch((e) => e);
    expect(refused.problem).toBe('key');
    expect(String(refused.message)).toContain('530');
    const gone = await remoteHost(account({ port: 1 }))
      .test()
      .catch((e) => e);
    expect(gone.problem).toBe('network');
    expect((await remoteHost(account({ server: '' })).test().catch((e) => e)).problem).toBe('site');
    expect((await remoteHost(account({ user: '' })).test().catch((e) => e)).problem).toBe('key');
  });

  test('FTP: the site sent, then only what changed, the list kept on the server, emptied folders gone', async () => {
    const ftp = fakeFtp({ epsv: false });
    closing.push(ftp.close);
    const host = remoteHost(account({ port: ftp.port(), address: 'https://ana.ro' }));
    expect(await host.holds()).toBeNull();
    const first = planUpload(site({ 'index.html': '<h1>Hi</h1>', 'blog/a/index.html': 'A', 'site.css': 'body{}' }), {});
    const sent: number[] = [];
    expect(await host.send(first, (n) => sent.push(n))).toEqual({ address: 'https://ana.ro' });
    expect(sent).toEqual([1, 2, 3]);
    expect(String(ftp.files.get('public_html/blog/a/index.html'))).toBe('A');
    // Pages last: the stylesheet went before them.
    const stores = ftp.log.filter((l) => l.startsWith('STOR')).map((l) => l.slice(5));
    expect(stores.indexOf('public_html/site.css')).toBeLessThan(stores.indexOf('public_html/index.html'));
    expect(ftp.log).toContain('PASV');

    // Another computer: what the server holds is what was sent.
    const held = (await host.holds()) as Record<string, string>;
    expect(held).toEqual(listOf(ftp.files));
    const second = planUpload(site({ 'index.html': '<h1>Hello</h1>', 'site.css': 'body{}' }), held);
    expect(second.changed).toEqual(['index.html']);
    expect(second.removed).toEqual(['blog/a/index.html']);
    await host.send(second, () => {});
    expect(ftp.files.has('public_html/blog/a/index.html')).toBe(false);
    expect(ftp.folders.has('public_html/blog/a')).toBe(false);
    expect(ftp.folders.has('public_html/blog')).toBe(false);
    expect(Object.keys(listOf(ftp.files)).sort()).toEqual(['index.html', 'site.css']);

    const bad = planUpload(site({ '../up.html': 'x' }), {});
    expect((await host.send(bad, () => {}).catch((e) => e)).problem).toBe('host');
  });

  test('FTPS: a certificate this computer does not trust is said, with its fingerprint; trusted by it, it works', async () => {
    const ftp = fakeFtp({ tls: true });
    closing.push(ftp.close);
    const untrusted = await remoteHost(account({ protocol: 'ftps', port: ftp.port() }))
      .test()
      .catch((e) => e);
    expect(String(untrusted.message)).toContain('ftp.example.test');
    expect(untrusted.pin).toMatch(/^SHA256:/);
    const pinned = account({ protocol: 'ftps', port: ftp.port(), pin: untrusted.pin });
    const host = remoteHost(pinned);
    expect(await host.test()).toContain('ana@');
    expect(ftp.log).toContain('AUTH TLS');
    expect(ftp.log).toContain('PROT P');
    await host.send(planUpload(site({ 'index.html': 'secure' }), {}), () => {});
    expect(String(ftp.files.get('public_html/index.html'))).toBe('secure');
    expect(Object.keys((await host.holds()) as object)).toEqual(['index.html']);
    const other = await remoteHost({ ...pinned, pin: `SHA256:${'b'.repeat(43)}` })
      .test()
      .catch((e) => e);
    expect(String(other.message)).toContain('no longer the one you trusted');
  });

  test('FTPS on a server that has no TLS says to try SFTP or plain FTP', async () => {
    const ftp = fakeFtp();
    closing.push(ftp.close);
    const error = await remoteHost(account({ protocol: 'ftps', port: ftp.port() }))
      .test()
      .catch((e) => e);
    expect(String(error.message)).toContain('try SFTP');
  });

  test('SFTP: the server\'s key met at the test, pinned; a key that changed stops it', async () => {
    const sftp = fakeSftp();
    closing.push(sftp.close);
    const first = remoteHost(account({ protocol: 'sftp', port: sftp.port() }));
    expect(await first.test()).toBe('ana@127.0.0.1:public_html');
    const pin = first.pinned?.() ?? '';
    expect(pin).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    const host = remoteHost(account({ protocol: 'sftp', port: sftp.port(), pin }));
    await host.send(planUpload(site({ 'index.html': 'one', 'a/b/c.html': 'deep' }), {}), () => {});
    expect(String(sftp.files.get('public_html/a/b/c.html'))).toBe('deep');
    const held = (await host.holds()) as Record<string, string>;
    expect(Object.keys(held).sort()).toEqual(['a/b/c.html', 'index.html']);
    await host.send(planUpload(site({ 'index.html': 'two' }), held), () => {});
    expect(sftp.folders.has('public_html/a')).toBe(false);
    expect(String(sftp.files.get('public_html/index.html'))).toBe('two');

    const changed = await remoteHost(account({ protocol: 'sftp', port: sftp.port(), pin: `SHA256:${'c'.repeat(43)}` }))
      .test()
      .catch((e) => e);
    expect(changed.problem).toBe('host');
    expect(String(changed.message)).toContain('not the one Uhlaka met before');
    const refused = await remoteHost(account({ protocol: 'sftp', port: sftp.port(), token: 'no' }))
      .test()
      .catch((e) => e);
    expect(refused.problem).toBe('key');
  });
});

describe('the admin, with an account on a server', () => {
  test('Test keeps the server\'s key, offers an untrusted certificate\'s fingerprint, the password goes only where it was given, and the site is uploaded', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-remote-'));
    const store = await Store.open(join(dir, 'site.db'));
    const sftp = fakeSftp();
    const ftps = fakeFtp({ tls: true });
    closing.push(sftp.close, ftps.close);
    try {
      await store.setSite({ name: 'Atelier Ana', language: 'ro', url: 'https://atelier-ana.ro' });
      await store.setSiteStyle(plain);
      await store.publishSiteStyle();
      await store.publish((await store.savePage({ slug: '', title: 'Acasă', blocks: [] })).slug);
      await store.setUploadSettings({ reach: 'files', host: null, auto: false });
      const sender = uploads(store, { log: () => {} });
      const me = { name: 'Ana', email: 'ana@example.com' } as User;
      const call = async (path: string, method: string, body?: unknown) =>
        (await (await sender.api(new Request(`http://x${path}`, { method, body: body ? JSON.stringify(body) : undefined }), new URL(`http://x${path}`), me)).json()) as Record<string, any>;
      const sftpHost = account({ protocol: 'sftp', port: sftp.port() });

      const tested = (await call('/api/upload/test', 'POST', { settings: { reach: 'files', auto: false, host: sftpHost } })).test;
      expect(tested.ok).toBe(true);
      expect(tested.pin).toMatch(/^SHA256:/);
      const saved = await call('/api/upload', 'PUT', { settings: { reach: 'files', auto: false, host: { ...sftpHost, pin: tested.pin } } });
      expect(saved.settings.host.token).toBe('***');
      expect(saved.status.host.name).toBe('127.0.0.1');

      // The password kept goes to the same server and user, and nowhere else.
      const again = (await call('/api/upload/test', 'POST', { settings: { reach: 'files', auto: false, host: { ...sftpHost, pin: tested.pin, token: '***' } } })).test;
      expect(again.ok).toBe(true);
      const elsewhere = (await call('/api/upload/test', 'POST', { settings: { reach: 'files', auto: false, host: { ...sftpHost, user: 'ion', token: '***' } } })).test;
      expect(elsewhere.problem).toBe('key');

      const done = await sender.upload('Ana');
      expect(done.ok).toBe(true);
      expect(done.address).toBe('https://atelier-ana.ro');
      expect(String(sftp.files.get('public_html/index.html'))).toContain('<title>Atelier Ana</title>');
      // The count of changes does not go to the server: it uses the list kept here.
      expect((await sender.status()).pending).toEqual({ changed: 0, removed: 0 });

      const cert = (await call('/api/upload/test', 'POST', { settings: { reach: 'files', auto: false, host: account({ protocol: 'ftps', port: ftps.port() }) } })).test;
      expect(cert.ok).toBe(false);
      expect(cert.untrusted).toMatch(/^SHA256:/);
    } finally {
      await store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
