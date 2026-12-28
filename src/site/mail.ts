/**
 * Telling the owner that a message arrived (ADR 0019): one email, sent through
 * the owner's own mail server. Nothing else is sent, and no outside service is
 * asked to do it.
 *
 * The server is given as an address, like a database:
 *
 *   UHLAKA_SMTP=smtps://user:password@mail.example.com:465   (TLS from the start)
 *   UHLAKA_SMTP=smtps://user:password@mail.example.com:587   (STARTTLS: TLS after the greeting)
 *   UHLAKA_SMTP=smtp://127.0.0.1:2525                          (plain, this machine only)
 *
 * With smtps://, port 465 is TLS from the start and any other port is
 * STARTTLS, which the server must accept before the password is sent. A
 * plain connection carries the password in the clear, so it is refused
 * anywhere but on this machine.
 */
import { isEmail } from '../core/form.ts';

export interface Mail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  /**
   * Where the reader leaves a list (ADR 0115 d3): the address of a page of the
   * site that takes them off with one post. Said in the headers
   * `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058), so that a mail
   * program offers its own "Unsubscribe".
   */
  unsubscribe?: string;
  /**
   * The same message drawn in HTML (ADR 0148 d5): a newsletter's issue. Sent
   * beside the text as `multipart/alternative`, the text first, so a mail
   * program that shows only text, or is set to, shows that.
   */
  html?: string;
}

export type Mailer = (mail: Mail) => Promise<void>;

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
/** An address one line long, with nothing a header could be split on: the forms check addresses the same way (ADR 0049). */
export { isEmail };

/** A header value on one line. */
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();
/** A header in words any mail program reads: plain ASCII as it is, anything else as UTF-8. */
const encodeHeader = (value: string): string => (/^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`);

/** The message as the mail server receives it: headers, then the text, with lines that start with a dot escaped. */
export function mailText(mail: Mail, now = new Date(), id: string = crypto.randomUUID()): string {
  const domain = mail.from.split('@')[1] ?? 'localhost';
  const headers = [
    `From: ${oneLine(mail.from)}`,
    `To: ${oneLine(mail.to)}`,
    ...(mail.replyTo && isEmail(mail.replyTo) ? [`Reply-To: ${oneLine(mail.replyTo)}`] : []),
    `Subject: ${encodeHeader(oneLine(mail.subject))}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}@${domain}>`,
    ...(mail.unsubscribe && /^https:\/\/[^\s<>]+$/.test(mail.unsubscribe) ? [`List-Unsubscribe: <${mail.unsubscribe}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
    'MIME-Version: 1.0',
  ];
  const base64 = (text: string): string => Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  if (!mail.html) {
    headers.push('Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64');
    return `${headers.join('\r\n')}\r\n\r\n${base64(mail.text)}`.replace(/\r\n\./g, '\r\n..');
  }
  // The text and the HTML as two parts of one message (ADR 0148 d5); base64 never holds the boundary.
  const boundary = `=_uhlaka_${id.replace(/[^A-Za-z0-9]/g, '')}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
  const part = (type: string, text: string): string => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64(text)}\r\n`;
  const body = `${part('text/plain', mail.text)}${part('text/html', mail.html)}--${boundary}--`;
  return `${headers.join('\r\n')}\r\n\r\n${body}`.replace(/\r\n\./g, '\r\n..');
}

/** A mailer for this address, or null when none is given. Throws on an address it will not use. */
export function smtpMailer(address: string | undefined): Mailer | null {
  if (!address) return null;
  const url = new URL(address);
  const tls = url.protocol === 'smtps:';
  if (!tls && url.protocol !== 'smtp:') throw new Error('the mail server is an smtps:// or smtp:// address');
  if (!tls && !LOCAL.includes(url.hostname)) throw new Error('a plain smtp:// mail server is only used on this machine; use smtps:// for any other');
  const port = Number(url.port) || (tls ? 465 : 25);
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  return (mail) => send({ host: url.hostname, port, tls, user, password }, mail);
}

/**
 * A connection to a mail server, as Cloudflare's `cloudflare:sockets` gives
 * one (ADR 0116 d6): bytes in, bytes out, and, for a server reached with
 * STARTTLS, the step that turns the connection to TLS.
 */
export interface SmtpSocket {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  /** Given only to a connection opened for STARTTLS: the same connection, now under TLS. */
  startTls?: () => SmtpSocket;
  close(): Promise<void> | void;
}

/** Opens a connection: TLS from the start when `tls`, unless the connection is one for STARTTLS (it then has `startTls`). */
export type SmtpConnect = (host: string, port: number, tls: boolean) => Promise<SmtpSocket>;

/**
 * A certificate authority trusted besides the system's, for the tests' own
 * mail server: every other server's certificate is checked as a browser would.
 */
let extraAuthority: string | undefined;
export function trustMailAuthority(certificate: string | null): void {
  extraAuthority = certificate ?? undefined;
}

/**
 * A connection with Bun's own sockets, on a server, by the same rule as the
 * Worker's (ADR 0116 d6): with TLS, port 465 is TLS from the start and any
 * other port is STARTTLS (587); without, plain on this machine.
 */
const bunConnect: SmtpConnect = async (host, port, tls) => {
  const starttls = tls && port !== 465;
  // The certificate is checked against the server's name; an address in numbers has no name to send.
  const name = /^[\d.:[\]]+$/.test(host) ? undefined : host;
  const given = { ...(name ? { serverName: name } : {}), ...(extraAuthority ? { ca: extraAuthority } : {}) };
  // Bun takes `true` for TLS with nothing more to say; an empty object it refuses.
  const tlsOptions = Object.keys(given).length ? given : true;
  /**
   * The bytes of one connection as a stream, the handlers Bun gives them to,
   * and, under TLS, the handshake: nothing is written before it ends, and a
   * certificate that is not vouched for ends the connection.
   */
  const incoming = () => {
    let push: (chunk: Uint8Array) => void = () => {};
    let done: (error?: Error) => void = () => {};
    let shaken: (error?: Error) => void = () => {};
    const handshake = new Promise<void>((resolve, reject) => {
      shaken = (error) => (error ? reject(error) : resolve());
    });
    handshake.catch(() => {});
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (chunk) => controller.enqueue(chunk);
        done = (error) => {
          try {
            if (error) controller.error(error);
            else controller.close();
          } catch {
            // Closed already.
          }
        };
      },
    });
    const fail = (error: Error) => {
      shaken(error);
      done(error);
    };
    const handlers = {
      data: (_: unknown, chunk: Uint8Array) => push(new Uint8Array(chunk)),
      handshake: (socket: { end: () => void }, ok: boolean, error: Error | null) => {
        if (ok) return shaken();
        fail(new Error(`the mail server's certificate is not trusted: ${error?.message ?? 'unknown'}`));
        socket.end();
      },
      error: (_: unknown, error: Error) => fail(error),
      close: () => fail(new Error('the mail server closed the connection')),
    };
    return { readable, handlers, handshake };
  };
  type BunSocket = Awaited<ReturnType<typeof Bun.connect>>;
  const wrap = (socket: BunSocket, readable: ReadableStream<Uint8Array>, before: Promise<void> | null, canUpgrade: boolean): SmtpSocket => ({
    readable,
    writable: new WritableStream<Uint8Array>({
      write: async (chunk) => {
        if (before) await before;
        socket.write(chunk);
      },
    }),
    ...(canUpgrade
      ? {
          startTls: () => {
            const secure = incoming();
            const [, upgraded] = socket.upgradeTLS({ tls: tlsOptions, socket: secure.handlers });
            return wrap(upgraded, secure.readable, secure.handshake, false);
          },
        }
      : {}),
    close: () => void socket.end(),
  });
  const first = incoming();
  const socket = await Bun.connect({ hostname: host, port, tls: tls && !starttls ? tlsOptions : false, socket: first.handlers });
  return wrap(socket, first.readable, null, starttls);
};

let connectWith: SmtpConnect = bunConnect;

/** Mail sent through another kind of connection: the Worker's `cloudflare:sockets` (ADR 0116 d6). */
export function connectMailWith(given: SmtpConnect | null): void {
  connectWith = given ?? bunConnect;
}

/** The replies of a mail server, a whole reply at a time (its last line, `250 OK`). */
function replies(readable: ReadableStream<Uint8Array>): { next: () => Promise<string>; release: () => void } {
  const reader = readable.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    next: async () => {
      for (;;) {
        let at = buffer.indexOf('\r\n');
        while (at >= 0) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          if (/^\d{3}( |$)/.test(line)) return line;
          at = buffer.indexOf('\r\n');
        }
        const { value, done } = await reader.read();
        if (done) throw new Error('the mail server closed the connection');
        buffer += decoder.decode(value, { stream: true });
      }
    },
    release: () => reader.releaseLock(),
  };
}

async function send(server: { host: string; port: number; tls: boolean; user: string; password: string }, mail: Mail): Promise<void> {
  if (!isEmail(mail.from) || !isEmail(mail.to)) throw new Error('a mail needs a valid sender and recipient');
  let socket = await connectWith(server.host, server.port, server.tls);
  let reading = replies(socket.readable);
  let writer = socket.writable.getWriter();
  const encoder = new TextEncoder();
  const reply = (): Promise<string> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      reading.next(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the mail server did not answer')), 15_000);
      }),
    ]).finally(() => clearTimeout(timer));
  };
  const expect = async (code: string, what: string): Promise<void> => {
    const line = await reply();
    if (!line.startsWith(code)) throw new Error(`the mail server refused ${what}: ${line}`);
  };
  const say = async (line: string): Promise<void> => {
    await writer.write(encoder.encode(`${line}\r\n`));
  };
  try {
    await expect('220', 'the connection');
    await say(`EHLO ${server.host}`);
    await expect('250', 'the greeting');
    if (socket.startTls) {
      // Port 587: the connection is turned to TLS before anything else is said (ADR 0116 d6).
      await say('STARTTLS');
      await expect('220', 'TLS');
      reading.release();
      writer.releaseLock();
      socket = socket.startTls();
      reading = replies(socket.readable);
      writer = socket.writable.getWriter();
      await say(`EHLO ${server.host}`);
      await expect('250', 'the greeting');
    }
    if (server.user) {
      await say(`AUTH PLAIN ${Buffer.from(`\0${server.user}\0${server.password}`, 'utf8').toString('base64')}`);
      await expect('235', 'the sign-in');
    }
    await say(`MAIL FROM:<${mail.from}>`);
    await expect('250', 'the sender');
    await say(`RCPT TO:<${mail.to}>`);
    await expect('25', 'the recipient');
    await say('DATA');
    await expect('354', 'the message');
    await say(`${mailText(mail)}\r\n.`);
    await expect('250', 'the message');
    await say('QUIT');
  } finally {
    await Promise.resolve(socket.close()).catch(() => {});
  }
}
