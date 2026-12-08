/**
 * Mail through Cloudflare's Email Service (ADR 0124 d3): the Worker's
 * `send_email` binding, used when the site names no mail server of its own.
 * On Workers Paid it sends to any address, from a domain the account has
 * onboarded to Email Service; plain text, as every message of the site is.
 */
import type { Mailer } from '../site/mail.ts';

/** The binding as the Worker is given it (`send_email` in wrangler's settings). */
export interface EmailBinding {
  send(message: {
    to: string;
    from: string;
    replyTo?: string;
    subject: string;
    text: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId: string }>;
}

/** A header value on one line. */
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();

export function cloudflareEmail(binding: EmailBinding): Mailer {
  return async (mail) => {
    // Where the reader leaves a list (ADR 0115 d3): Email Service takes the two headers of RFC 8058, an https address only.
    const leave = mail.unsubscribe && /^https:\/\/[^\s<>]+$/.test(mail.unsubscribe) ? { 'List-Unsubscribe': `<${mail.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : null;
    await binding.send({
      to: oneLine(mail.to),
      from: oneLine(mail.from),
      ...(mail.replyTo ? { replyTo: oneLine(mail.replyTo) } : {}),
      subject: oneLine(mail.subject),
      text: mail.text,
      ...(leave ? { headers: leave } : {}),
    });
  };
}
