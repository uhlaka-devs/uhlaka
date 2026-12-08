/**
 * Deploy as static site to an account on a server (ADR 0086 d3, d5, step 3):
 * SFTP, FTPS, or plain FTP when nothing else is offered.
 *
 * FTP and FTPS are spoken here, over Node's sockets: the protocol is a few
 * commands, and no library is needed for it. SFTP is SSH, which is not written
 * by hand: it goes through ssh2 (MIT), the one dependency this step adds
 * (owner, 2026-11-29).
 *
 * A server keeps no list of hashes, so the list of what Uhlaka sent is kept on
 * it, as `.uhlaka-upload.json` in the site's folder: a second computer reads
 * it and sends only what changed. New files go first, the pages last, and the
 * ones gone are removed after (planUpload's order).
 *
 * Trust: SFTP has no authority that vouches for a server, so the server's key
 * is pinned the first time Test reaches it, and a later key that differs stops
 * the upload. FTPS checks the certificate as a browser does; a certificate the
 * system does not trust (a shared host's own, or one made for another name)
 * can be trusted by its fingerprint, once, when the owner says so.
 */
import { createHash } from 'node:crypto';
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect, type PeerCertificate, type TLSSocket } from 'node:tls';
import type { SFTPWrapper } from 'ssh2';
import type { Host, HostSettings, UploadPlan } from './upload.ts';
import { SENT_FILE, UploadError } from './upload.ts';

export const REMOTE_PROTOCOLS = ['sftp', 'ftps', 'ftp'] as const;
export type RemoteProtocol = (typeof REMOTE_PROTOCOLS)[number];

/** The port each protocol listens on when the owner gives none; 990 is FTPS over TLS from the first byte. */
export const defaultPort = (protocol: RemoteProtocol): number => (protocol === 'sftp' ? 22 : 21);
const TIMEOUT_MS = 30_000;

/**
 * A failure of trust that the owner may settle by trusting this fingerprint.
 * Made when needed, not a class of its own: upload.ts and this module import
 * each other, and nothing of either may be used while they load.
 */
export type UntrustedError = UploadError & { pin: string };
const untrusted = (message: string, pin: string): UntrustedError => Object.assign(new UploadError('host', message), { pin });
export const isUntrusted = (error: unknown): error is UntrustedError => error instanceof UploadError && typeof (error as { pin?: unknown }).pin === 'string';

/** What an upload needs of a server, whichever protocol speaks to it. */
export interface Remote {
  /** The file's bytes, or null when there is no such file. */
  get(path: string): Promise<Uint8Array | null>;
  put(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  /** A folder, and the ones above it; one that exists already is fine. */
  makeFolder(path: string): Promise<void>;
  /** An empty folder; one that is not empty stays, and that is fine. */
  removeFolder(path: string): Promise<void>;
  close(): void;
  /** The fingerprint of the server's key or certificate, as it was met. */
  pin: string;
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const fingerprint = (der: Buffer | Uint8Array): string => `SHA256:${createHash('sha256').update(der).digest('base64').replace(/=+$/, '')}`;

/** The server's name and port, from "ftp.example.ro", "ftp.example.ro:2121" or "[::1]:21". */
export function serverOf(settings: Pick<HostSettings, 'server' | 'port' | 'protocol'>): { host: string; port: number } {
  const protocol = (settings.protocol || 'sftp') as RemoteProtocol;
  return { host: settings.server, port: settings.port || defaultPort(protocol) };
}

/** A folder and an address in it: "public_html" and "blog/index.html" are "public_html/blog/index.html". */
export const remotePath = (folder: string, path: string): string => (folder ? `${folder.replace(/\/+$/, '')}/${path}` : path);

// ——— FTP and FTPS ———

interface Reply {
  code: number;
  text: string;
}

/**
 * One FTP conversation. Replies are read in order: each command waits for
 * its own, and a reply of several lines ("230-…" up to "230 …") is one.
 */
class Ftp {
  private buffer = '';
  private replies: Reply[] = [];
  private waiting: ((reply: Reply) => void) | null = null;
  private failed: Error | null = null;
  private failure: ((error: Error) => void) | null = null;
  private partial: { code: number; lines: string[] } | null = null;
  pin = '';

  private constructor(
    private socket: Socket | TLSSocket,
    private readonly host: string,
    private readonly secure: boolean,
    private readonly trusted: string,
  ) {
    this.listen(socket);
  }

  private listen(socket: Socket | TLSSocket): void {
    socket.setTimeout(TIMEOUT_MS, () => this.fail(new UploadError('network', `${this.host} stopped answering`)));
    // Bytes, not text, on the socket: TLS may yet be put over it.
    socket.on('data', (chunk: Buffer) => this.read(chunk.toString('utf8')));
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new UploadError('network', `${this.host} closed the connection`)));
  }

  private read(chunk: string): void {
    this.buffer += chunk;
    let at: number;
    while ((at = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, at).replace(/\r$/, '');
      this.buffer = this.buffer.slice(at + 1);
      const head = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!this.partial) {
        if (!head) continue;
        if (head[2] === '-') this.partial = { code: Number(head[1]), lines: [head[3] ?? ''] };
        else this.deliver({ code: Number(head[1]), text: head[3] ?? '' });
      } else if (head && Number(head[1]) === this.partial.code && head[2] === ' ') {
        this.deliver({ code: this.partial.code, text: [...this.partial.lines, head[3] ?? ''].join('\n') });
        this.partial = null;
      } else this.partial.lines.push(line);
    }
  }

  private deliver(reply: Reply): void {
    const waiting = this.waiting;
    this.waiting = null;
    this.failure = null;
    if (waiting) waiting(reply);
    else this.replies.push(reply);
  }

  private fail(error: Error): void {
    if (this.failed) return;
    this.failed = error;
    const failure = this.failure;
    this.waiting = null;
    this.failure = null;
    failure?.(error);
  }

  /** The next reply. */
  private reply(): Promise<Reply> {
    const ready = this.replies.shift();
    if (ready) return Promise.resolve(ready);
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      this.waiting = resolve;
      this.failure = reject;
    });
  }

  /** A command and its reply; a reply outside `ok` is an error that says what the server said. */
  async ask(command: string, ok: (code: number) => boolean = (code) => code < 400, what = command.split(' ')[0] as string): Promise<Reply> {
    this.socket.write(`${command}\r\n`);
    const reply = await this.reply();
    if (!ok(reply.code)) throw new UploadError(reply.code === 530 ? 'key' : 'host', `${this.host} refused ${what}: ${reply.code} ${reply.text}`);
    return reply;
  }

  /** TLS over a socket, with the check a browser makes, or the owner's pin in its place. */
  private static wrap(socket: Socket, host: string, trusted: string, session?: Buffer): Promise<TLSSocket> {
    return new Promise((resolve, reject) => {
      const tls = tlsConnect({ socket, servername: /^[\d.:]+$/.test(host) ? undefined : host, rejectUnauthorized: false, ...(session ? { session } : {}) });
      tls.once('error', (error: Error) => reject(new UploadError('network', `TLS with ${host} failed: ${said(error)}`)));
      tls.once('secureConnect', () => {
        const cert = tls.getPeerCertificate() as PeerCertificate;
        const pin = cert?.raw ? fingerprint(cert.raw) : '';
        if (trusted) {
          if (pin !== trusted) return reject(new UploadError('host', `${host}'s certificate is no longer the one you trusted (${pin}); if the host changed it, type the server again and test`));
        } else if (!tls.authorized) {
          const names = String(cert?.subjectaltname || cert?.subject?.CN || '').replace(/DNS:/g, '');
          return reject(untrusted(`${host}'s certificate is not one this computer trusts (${String(tls.authorizationError)}${names ? `; it is made for ${names}` : ''})`, pin));
        }
        resolve(Object.assign(tls, { pin }));
      });
    });
  }

  static async open(settings: HostSettings): Promise<Ftp> {
    const { host, port } = serverOf(settings);
    const implicit = settings.protocol === 'ftps' && port === 990;
    const raw = await new Promise<Socket>((resolve, reject) => {
      const socket = netConnect({ host, port });
      socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('no answer')));
      socket.once('connect', () => resolve(socket));
      socket.once('error', (error) => reject(new UploadError('network', `${host}:${port} could not be reached: ${said(error)}`)));
    });
    const first = implicit ? await Ftp.wrap(raw, host, settings.pin) : raw;
    const ftp = new Ftp(first, host, settings.protocol === 'ftps', settings.pin);
    if (implicit) ftp.pin = (first as TLSSocket & { pin: string }).pin;
    try {
      await ftp.reply().then((hello) => {
        if (hello.code >= 400) throw new UploadError('host', `${host} does not take connections now: ${hello.code} ${hello.text}`);
      });
      if (settings.protocol === 'ftps' && !implicit) {
        await ftp.ask('AUTH TLS', (code) => code === 234, 'TLS (the server may not offer FTPS: try SFTP, or plain FTP)');
        raw.removeAllListeners('data').removeAllListeners('error').removeAllListeners('close').removeAllListeners('timeout');
        const tls = await Ftp.wrap(raw, host, settings.pin);
        ftp.socket = tls;
        ftp.pin = (tls as TLSSocket & { pin: string }).pin;
        ftp.listen(tls);
      }
      if (ftp.secure) {
        await ftp.ask('PBSZ 0');
        await ftp.ask('PROT P');
      }
      const user = await ftp.ask(`USER ${settings.user}`, (code) => code === 230 || code === 331, 'the user');
      if (user.code === 331) await ftp.ask(`PASS ${settings.token}`, (code) => code === 230 || code === 202, 'the password');
      await ftp.ask('TYPE I');
      return ftp;
    } catch (error) {
      ftp.close();
      throw error;
    }
  }

  /** A data connection, made passive: the server's port, at the address the control connection reached. */
  private async data(): Promise<Socket | TLSSocket> {
    let port: number;
    const extended = await this.ask('EPSV', () => true);
    const ext = /\(\|\|\|(\d+)\|\)/.exec(extended.text);
    if (extended.code === 229 && ext) port = Number(ext[1]);
    else {
      const passive = await this.ask('PASV', (code) => code === 227, 'a passive connection');
      const nums = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(passive.text);
      if (!nums) throw new UploadError('host', `${this.host} gave no port to send to: ${passive.text}`);
      port = Number(nums[5]) * 256 + Number(nums[6]);
    }
    const socket = await new Promise<Socket>((resolve, reject) => {
      const s = netConnect({ host: this.socket.remoteAddress ?? this.host, port });
      s.setTimeout(TIMEOUT_MS, () => s.destroy(new Error('no answer')));
      s.once('connect', () => resolve(s));
      s.once('error', (error) => reject(new UploadError('network', `the data connection to ${this.host} failed: ${said(error)}`)));
    });
    if (!this.secure) return socket;
    // The same TLS session as the control connection: many servers ask for it.
    return Ftp.wrap(socket, this.host, this.trusted || this.pin, (this.socket as TLSSocket).getSession?.());
  }

  /** A command that moves bytes over a data connection, and the two replies around it. */
  private async transfer(command: string, send?: Uint8Array): Promise<Uint8Array | null> {
    const socket = await this.data();
    const chunks: Buffer[] = [];
    const ended = new Promise<void>((resolve, reject) => {
      socket.on('data', (chunk: Buffer) => chunks.push(chunk));
      socket.once('error', reject);
      socket.once('close', () => resolve());
    });
    const start = await this.ask(command, () => true);
    if (start.code >= 400) {
      socket.destroy();
      if (!send && start.code === 550) return null;
      throw new UploadError('host', `${this.host} refused ${command.split(' ')[0]} ${command.slice(5)}: ${start.code} ${start.text}`);
    }
    if (send) {
      await new Promise<void>((resolve, reject) => socket.end(Buffer.from(send), () => resolve()).once('error', reject));
    }
    await ended.catch((error) => {
      throw new UploadError('network', `the data connection to ${this.host} broke: ${said(error)}`);
    });
    const done = await this.reply();
    if (done.code >= 400) throw new UploadError('host', `${this.host} did not finish ${command}: ${done.code} ${done.text}`);
    return send ? null : new Uint8Array(Buffer.concat(chunks));
  }

  get(path: string): Promise<Uint8Array | null> {
    return this.transfer(`RETR ${path}`);
  }

  async put(path: string, bytes: Uint8Array): Promise<void> {
    await this.transfer(`STOR ${path}`, bytes);
  }

  async remove(path: string): Promise<void> {
    // A file already gone is what was wanted.
    await this.ask(`DELE ${path}`, (code) => code < 400 || code === 550);
  }

  async makeFolder(path: string): Promise<void> {
    await this.ask(`MKD ${path}`, () => true);
  }

  async removeFolder(path: string): Promise<void> {
    await this.ask(`RMD ${path}`, () => true);
  }

  close(): void {
    try {
      if (!this.failed) this.socket.write('QUIT\r\n');
    } catch {
      // Gone already.
    }
    this.failed ??= new UploadError('network', 'closed');
    this.socket.end();
    this.socket.destroy();
  }
}

/** FTP or FTPS, as a Remote. */
async function openFtp(settings: HostSettings): Promise<Remote> {
  const ftp = await Ftp.open(settings);
  const made = new Set<string>();
  return {
    pin: ftp.pin,
    get: (path) => ftp.get(path),
    put: (path, bytes) => ftp.put(path, bytes),
    remove: (path) => ftp.remove(path),
    makeFolder: async (path) => {
      // Each folder on the way, once: a server says "550 exists" of one already there.
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const at = parts.slice(0, i).join('/');
        if (!at || made.has(at)) continue;
        await ftp.makeFolder(at);
        made.add(at);
      }
    },
    removeFolder: (path) => ftp.removeFolder(path),
    close: () => ftp.close(),
  };
}

// ——— SFTP ———

/** SFTP through ssh2, with the server's key pinned (or met for the first time, when Test reaches it). */
async function openSftp(settings: HostSettings): Promise<Remote> {
  const { host, port } = serverOf(settings);
  // Loaded only when a site is sent by SFTP: ssh2 and its crypto are tens of megabytes a served site would carry for nothing.
  const { Client: SshClient } = await import('ssh2');
  const client = new SshClient();
  let met = '';
  const key = settings.token.trim().startsWith('-----BEGIN') ? settings.token.trim() : '';
  const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
    client
      .on('ready', () => client.sftp((error, sftp) => (error ? reject(new UploadError('host', `${host} offers no SFTP: ${said(error)}`)) : resolve(sftp))))
      .on('error', (error: Error & { level?: string }) => {
        if (error.level === 'client-authentication') return reject(new UploadError('key', `${host} refused the user or the ${key ? 'key' : 'password'}`));
        if (/host key|verification/i.test(error.message) && settings.pin && met !== settings.pin) return reject(new UploadError('host', `${host}'s key is not the one Uhlaka met before (${met}); if the host changed it, type the server again and test`));
        reject(new UploadError('network', `${host}:${port} could not be reached: ${said(error)}`));
      })
      .connect({
        host,
        port,
        username: settings.user,
        ...(key ? { privateKey: key } : { password: settings.token }),
        readyTimeout: TIMEOUT_MS,
        hostVerifier: (raw: Buffer) => {
          met = fingerprint(raw);
          return !settings.pin || met === settings.pin;
        },
      });
  });
  const call = <T>(work: (done: (error: Error | null | undefined, value?: T) => void) => void): Promise<T> =>
    new Promise((resolve, reject) => work((error, value) => (error ? reject(error) : resolve(value as T))));
  const noSuch = (error: unknown) => (error as { code?: number }).code === 2;
  return {
    pin: met,
    get: async (path) => {
      try {
        return new Uint8Array(await call<Buffer>((done) => sftp.readFile(path, done)));
      } catch (error) {
        if (noSuch(error)) return null;
        throw new UploadError('host', `${host} did not give ${path}: ${said(error)}`);
      }
    },
    put: async (path, bytes) => {
      await call<void>((done) => sftp.writeFile(path, Buffer.from(bytes), done)).catch((error) => {
        throw new UploadError('host', `${host} did not take ${path}: ${said(error)}`);
      });
    },
    remove: async (path) => {
      await call<void>((done) => sftp.unlink(path, done)).catch((error) => {
        if (!noSuch(error)) throw new UploadError('host', `${host} did not remove ${path}: ${said(error)}`);
      });
    },
    makeFolder: async (path) => {
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const at = parts.slice(0, i).join('/');
        if (at) await call<void>((done) => sftp.mkdir(at, done)).catch(() => {});
      }
    },
    removeFolder: async (path) => {
      await call<void>((done) => sftp.rmdir(path, done)).catch(() => {});
    },
    close: () => client.end(),
  };
}

// ——— The host ———

const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/**
 * An account on a server as a host. `open` speaks the protocol; a test may
 * give one of its own.
 */
export function remoteHost(settings: HostSettings, open: (settings: HostSettings) => Promise<Remote> = (s) => (s.protocol === 'sftp' ? openSftp(s) : openFtp(s))): Host {
  const folder = settings.folder.replace(/\/+$/, '');
  const at = (path: string) => remotePath(folder, path);
  let pinned = '';
  const session = async <T>(work: (remote: Remote) => Promise<T>): Promise<T> => {
    if (!settings.server) throw new UploadError('site', 'give the server first');
    if (!settings.user) throw new UploadError('key', 'give the user first');
    const remote = await open(settings);
    pinned = remote.pin;
    try {
      return await work(remote);
    } finally {
      remote.close();
    }
  };
  return {
    test: () =>
      session(async (remote) => {
        if (folder) await remote.makeFolder(folder);
        // A file written and taken away again: Uhlaka may write where the site goes.
        const probe = at('.uhlaka-test');
        await remote.put(probe, new TextEncoder().encode('uhlaka checks that it may write here; this file is deleted at once.'));
        await remote.remove(probe);
        return `${settings.user}@${settings.server}${folder ? `:${folder}` : ''}`;
      }),
    pinned: () => pinned,
    far: true,
    holds: () =>
      session(async (remote) => {
        const bytes = await remote.get(at(SENT_FILE));
        if (!bytes) return null;
        const kept = JSON.parse(new TextDecoder().decode(bytes)) as { files?: unknown };
        const files = kept?.files && typeof kept.files === 'object' ? (kept.files as Record<string, unknown>) : {};
        return Object.fromEntries(Object.entries(files).filter((e): e is [string, string] => typeof e[1] === 'string'));
      }),
    send: (plan: UploadPlan, progress) =>
      session(async (remote) => {
        let sent = 0;
        for (const path of plan.changed) {
          if (path.split('/').some((part) => part === '..' || part === '.' || part === '')) throw new UploadError('host', `${path} is not an address inside the site`);
          const where = dirOf(at(path));
          if (where) await remote.makeFolder(where);
          await remote.put(at(path), plan.files.get(path) as Uint8Array);
          progress(++sent);
        }
        const emptied = new Set<string>();
        for (const path of plan.removed) {
          await remote.remove(at(path));
          for (let d = dirOf(path); d; d = dirOf(d)) emptied.add(d);
        }
        // Folders the removals left empty go too, the deepest first; one that still holds a file stays.
        for (const d of [...emptied].sort((a, b) => b.split('/').length - a.split('/').length)) await remote.removeFolder(at(d));
        await remote.put(at(SENT_FILE), new TextEncoder().encode(JSON.stringify({ made: 'by Uhlaka: what it put in this folder, so that the next upload sends only what changed', files: plan.hashes })));
        return { address: settings.address };
      }),
  };
}
