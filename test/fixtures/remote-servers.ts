/**
 * An FTP server (FTPS when asked) and an SFTP server, each with its files in
 * memory, for the tests of Deploy as static site to an account on a server:
 * test/remote.test.ts imports them, and e2e/upload.cjs runs this file, which
 * starts one of each and prints their ports.
 */
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { Server as SshServer, utils } from 'ssh2';

const cert = readFileSync(join(import.meta.dir, 'ftps/cert.pem'));
const key = readFileSync(join(import.meta.dir, 'ftps/key.pem'));

/** An FTP server as far as Uhlaka speaks to it, its files in a map, FTPS when `tls`. */
export function fakeFtp(options: { tls?: boolean; epsv?: boolean } = {}) {
  const files = new Map<string, Buffer>();
  const folders = new Set<string>(['']);
  const log: string[] = [];
  const servers: Server[] = [];
  const norm = (p: string) => p.replace(/^\/+/, '').replace(/\/+$/, '');
  const server = createServer((raw) => {
    let control: Socket = raw;
    let secure = false;
    let user = '';
    let authed = false;
    let pending: Promise<Socket> | null = null;
    let buffer = '';
    const say = (line: string) => control.write(`${line}\r\n`);
    const passive = (): number => {
      let resolveData: (s: Socket) => void = () => {};
      pending = new Promise((r) => (resolveData = r));
      const data = createServer((s) => {
        data.close();
        if (!secure) return resolveData(s);
        const t = new TLSSocket(s, { isServer: true, cert, key });
        t.once('secure', () => resolveData(t as unknown as Socket));
      });
      data.listen(0, '127.0.0.1');
      servers.push(data);
      return (data.address() as { port: number }).port;
    };
    const handle = async (line: string) => {
      const [verb = '', ...rest] = line.split(' ');
      const arg = rest.join(' ');
      log.push(verb === 'PASS' ? 'PASS ***' : line);
      if (verb === 'AUTH') {
        if (!options.tls) return say('502 no TLS here');
        say('234 go');
        control.removeAllListeners('data');
        const t = new TLSSocket(control, { isServer: true, cert, key });
        control = t as unknown as Socket;
        secure = true;
        t.on('data', read);
        return;
      }
      if (verb === 'USER') return (user = arg), say('331 password');
      if (verb === 'PASS') return arg === 'pw' && user === 'ana' ? ((authed = true), say('230 in')) : say('530 Login incorrect.');
      if (verb === 'QUIT') return say('221 bye'), control.end();
      if (!authed && !['PBSZ', 'PROT'].includes(verb)) return say('530 log in first');
      if (verb === 'PBSZ' || verb === 'PROT' || verb === 'TYPE') return say('200 ok');
      if (verb === 'EPSV') return options.epsv === false ? say('500 no') : say(`229 Entering Extended Passive Mode (|||${passive()}|)`);
      if (verb === 'PASV') {
        const port = passive();
        return say(`227 Entering Passive Mode (10,0,0,9,${port >> 8},${port & 255})`);
      }
      if (verb === 'MKD') {
        const p = norm(arg);
        if (folders.has(p)) return say('550 exists');
        if (!folders.has(p.split('/').slice(0, -1).join('/'))) return say('550 no parent');
        folders.add(p);
        return say('257 made');
      }
      if (verb === 'RMD') {
        const p = norm(arg);
        if ([...files.keys(), ...folders].some((f) => f.startsWith(`${p}/`))) return say('550 not empty');
        folders.delete(p);
        return say('250 gone');
      }
      if (verb === 'DELE') return files.delete(norm(arg)) ? say('250 deleted') : say('550 no such file');
      if (verb === 'STOR' || verb === 'RETR') {
        const p = norm(arg);
        if (!pending) return say('425 no data connection');
        const data = await pending;
        pending = null;
        if (verb === 'RETR') {
          const bytes = files.get(p);
          if (!bytes) return data.destroy(), say('550 no such file');
          say('150 sending');
          data.end(bytes, () => say('226 sent'));
          return;
        }
        if (!folders.has(p.split('/').slice(0, -1).join('/'))) return data.destroy(), say('553 no such folder');
        say('150 send');
        const chunks: Buffer[] = [];
        data.on('data', (c: Buffer) => chunks.push(c));
        data.on('end', () => {
          files.set(p, Buffer.concat(chunks));
          say('226 kept');
        });
        return;
      }
      say('502 not here');
    };
    let queue = Promise.resolve();
    const read = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let at: number;
      while ((at = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        queue = queue.then(async () => {
          await handle(line);
        });
      }
    };
    raw.on('data', read);
    raw.on('error', () => {});
    say('220-Welcome');
    say('220 a small FTP server');
  });
  server.listen(0, '127.0.0.1');
  servers.push(server);
  return { files, folders, log, port: () => (server.address() as { port: number }).port, close: () => servers.forEach((s) => s.close()) };
}

/** An SFTP server through ssh2's own, its files in a map; `pw` or the key below lets `ana` in. */
export function fakeSftp() {
  const hostKey = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey;
  const files = new Map<string, Buffer>();
  const folders = new Set<string>(['']);
  const norm = (p: string) => p.replace(/^\/+/, '').replace(/\/+$/, '');
  const { STATUS_CODE } = utils.sftp;
  const server = new SshServer({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => (ctx.username === 'ana' && ctx.method === 'password' && ctx.password === 'pw' ? ctx.accept() : ctx.reject(['password'])));
    client.on('error', () => {});
    client.on('ready', () =>
      client.on('session', (accept) =>
        accept().on('sftp', (take) => {
          const sftp = take();
          const handles = new Map<number, { path: string; read: boolean }>();
          let next = 0;
          const handle = (path: string, read: boolean) => {
            const b = Buffer.alloc(4);
            b.writeUInt32BE(++next);
            handles.set(next, { path, read });
            return b;
          };
          const of = (h: Buffer) => handles.get(h.readUInt32BE(0));
          sftp.on('OPEN', (id, path, flags) => {
            const p = norm(path);
            const reading = !(flags & utils.sftp.OPEN_MODE.WRITE);
            if (reading && !files.has(p)) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
            if (!reading) {
              if (!folders.has(p.split('/').slice(0, -1).join('/'))) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
              files.set(p, Buffer.alloc(0));
            }
            sftp.handle(id, handle(p, reading));
          });
          sftp.on('WRITE', (id, h, offset, data) => {
            const f = of(h);
            if (!f) return sftp.status(id, STATUS_CODE.FAILURE);
            const now = files.get(f.path) ?? Buffer.alloc(0);
            const grown = Buffer.alloc(Math.max(now.length, offset + data.length));
            now.copy(grown);
            data.copy(grown, offset);
            files.set(f.path, grown);
            sftp.status(id, STATUS_CODE.OK);
          });
          sftp.on('FSTAT', (id, h) => {
            const f = of(h);
            sftp.attrs(id, { mode: 0o100644, uid: 0, gid: 0, size: files.get(f?.path ?? '')?.length ?? 0, atime: 0, mtime: 0 });
          });
          sftp.on('READ', (id, h, offset, length) => {
            const bytes = files.get(of(h)?.path ?? '') ?? Buffer.alloc(0);
            if (offset >= bytes.length) return sftp.status(id, STATUS_CODE.EOF);
            sftp.data(id, bytes.subarray(offset, offset + length));
          });
          sftp.on('CLOSE', (id, h) => {
            handles.delete(h.readUInt32BE(0));
            sftp.status(id, STATUS_CODE.OK);
          });
          sftp.on('REMOVE', (id, path) => sftp.status(id, files.delete(norm(path)) ? STATUS_CODE.OK : STATUS_CODE.NO_SUCH_FILE));
          sftp.on('MKDIR', (id, path) => {
            const p = norm(path);
            if (folders.has(p)) return sftp.status(id, STATUS_CODE.FAILURE);
            folders.add(p);
            sftp.status(id, STATUS_CODE.OK);
          });
          sftp.on('RMDIR', (id, path) => {
            const p = norm(path);
            if ([...files.keys(), ...folders].some((f) => f.startsWith(`${p}/`))) return sftp.status(id, STATUS_CODE.FAILURE);
            folders.delete(p);
            sftp.status(id, STATUS_CODE.OK);
          });
        }),
      ),
    );
  });
  server.listen(0, '127.0.0.1');
  return { files, folders, port: () => (server.address() as { port: number }).port, close: () => server.close() };
}

if (import.meta.main) {
  const ftps = fakeFtp({ tls: true });
  const sftp = fakeSftp();
  await Bun.sleep(50);
  console.log(JSON.stringify({ ftps: ftps.port(), sftp: sftp.port() }));
}
