/**
 * Mail through Cloudflare's Email Service (ADR 0124 d3): the site's message
 * as the Worker's `send_email` binding takes it, the way to leave a list
 * included, and the platform's mailer weaker than the site's own server.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mail } from '../src/site/mail.ts';
import { siteMailer } from '../src/site/site-mail.ts';
import { Store } from '../src/site/store.ts';
import { cloudflareEmail, type EmailBinding } from '../src/worker/email.ts';

const binding = () => {
  const sent: Parameters<EmailBinding['send']>[0][] = [];
  return { sent, send: async (message: Parameters<EmailBinding['send']>[0]) => (sent.push(message), { messageId: 'm1' }) };
};

describe('Cloudflare Email Service', () => {
  test('a message goes as plain text, with its reply address and the headers of RFC 8058', async () => {
    const email = binding();
    await cloudflareEmail(email)({ from: 'site@example.com', to: 'ana@example.org\r\nBcc: x@y.z', replyTo: 'chef@example.com', subject: 'Issue 3', text: 'Words.', unsubscribe: 'https://example.com/_/x/newsletter/leave?k=1' });
    expect(email.sent).toEqual([
      {
        from: 'site@example.com',
        to: 'ana@example.org Bcc: x@y.z',
        replyTo: 'chef@example.com',
        subject: 'Issue 3',
        text: 'Words.',
        headers: { 'List-Unsubscribe': '<https://example.com/_/x/newsletter/leave?k=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      },
    ]);
    // An address that is not https is not offered: Email Service refuses it.
    await cloudflareEmail(email)({ from: 'site@example.com', to: 'ana@example.org', subject: 'S', text: 'T', unsubscribe: 'http://example.com/leave' });
    expect(email.sent[1]).not.toHaveProperty('headers');
  });

  test('used only when the site names no mail server of its own, and only with a sender', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-cf-mail-'));
    const store = await Store.open(join(dir, 'site.db'));
    try {
      const platform = async (_: Mail) => {};
      expect(await siteMailer(store, { platform })).toBeNull();
      await store.setMailSettings({ host: '', port: 465, security: 'tls', user: '', password: '', from: 'site@example.com' });
      expect((await siteMailer(store, { platform }))?.mailer).toBe(platform);
      await store.setMailSettings({ host: 'mail.example.com', port: 465, security: 'tls', user: 'u', password: 'p', from: 'site@example.com' });
      expect((await siteMailer(store, { platform }))?.mailer).not.toBe(platform);
    } finally {
      await store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
