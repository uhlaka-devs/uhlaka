/**
 * Mail from the Worker (ADR 0116 d6): the site's own SMTP settings, over
 * Cloudflare's `cloudflare:sockets`. Port 465 is TLS from the start; any
 * other port with TLS is STARTTLS (587). Port 25 is closed by Cloudflare.
 */
import type { SmtpConnect } from '../site/mail.ts';

export const cloudflareSmtp: SmtpConnect = async (host, port, tls) => {
  if (port === 25) throw new Error('Cloudflare closes port 25: use port 465 (TLS) or 587 (STARTTLS) of the mail server');
  const starttls = tls && port !== 465;
  // Asked for when mail is sent: the module is Cloudflare's, so the program's tests load this file without it.
  const { connect } = await import('cloudflare:sockets');
  const socket = connect({ hostname: host, port }, { secureTransport: !tls ? 'off' : starttls ? 'starttls' : 'on', allowHalfOpen: false });
  await socket.opened;
  type Socket = typeof socket;
  const wrap = (s: Socket, canUpgrade: boolean) => ({
    readable: s.readable,
    writable: s.writable,
    ...(canUpgrade ? { startTls: () => wrap(s.startTls(), false) } : {}),
    close: () => s.close(),
  });
  return wrap(socket, starttls);
};
