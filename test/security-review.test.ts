/**
 * What the security review of 2026-12-15 closed: a visitor's address is
 * believed from `X-Forwarded-For` only when a trusted proxy sent it; the
 * open API never hands out a block only some visitors see; a page's password
 * is guessed slowly even from many addresses at once.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { clientAddress, inRange, trustedProxies } from '../src/site/client-address.ts';
import { startRuntime, UNLOCK_PAGE_TRIES } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-security-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const from = (forwarded?: string): Request => new Request('https://site.local/', { headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded } });
const near = trustedProxies({});

describe("a visitor's address", () => {
  test('ranges, in IPv4 and IPv6', () => {
    expect(inRange('10.1.2.3', '10.0.0.0/8')).toBe(true);
    expect(inRange('11.1.2.3', '10.0.0.0/8')).toBe(false);
    expect(inRange('172.31.255.1', '172.16.0.0/12')).toBe(true);
    expect(inRange('172.32.0.1', '172.16.0.0/12')).toBe(false);
    expect(inRange('::ffff:127.0.0.1', '127.0.0.0/8')).toBe(true);
    expect(inRange('::1', '::1/128')).toBe(true);
    expect(inRange('fd12:3456::1', 'fc00::/7')).toBe(true);
    expect(inRange('2001:db8::1', 'fc00::/7')).toBe(false);
    expect(inRange('203.0.113.7', '203.0.113.7')).toBe(true);
    expect(inRange('not an address', '0.0.0.0/0')).toBe(false);
    expect(inRange('1.2.3.4', '::/0')).toBe(false);
  });

  test('a visitor who reaches the site directly cannot name another address', () => {
    expect(clientAddress(from('9.9.9.9'), '203.0.113.7', near)).toBe('203.0.113.7');
    expect(clientAddress(from(), '203.0.113.7', near)).toBe('203.0.113.7');
  });

  test('behind the web server on this machine, the address it added is the one counted', () => {
    // nginx and Caddy add the address they were reached from at the end: what came before is the visitor's own words.
    expect(clientAddress(from('9.9.9.9, 198.51.100.4'), '127.0.0.1', near)).toBe('198.51.100.4');
    expect(clientAddress(from('198.51.100.4'), '::ffff:127.0.0.1', near)).toBe('198.51.100.4');
    // Through Docker's network and a proxy on the private network.
    expect(clientAddress(from('1.1.1.1, 198.51.100.4, 10.0.0.5'), '172.18.0.1', near)).toBe('198.51.100.4');
    // No header: the proxy itself.
    expect(clientAddress(from(), '127.0.0.1', near)).toBe('127.0.0.1');
    // Something that is not an address where the proxy writes: the proxy, not the words.
    expect(clientAddress(from('1.1.1.1, junk'), '127.0.0.1', near)).toBe('127.0.0.1');
    // Everyone on the private network: the first of them.
    expect(clientAddress(from('192.168.1.20'), '127.0.0.1', near)).toBe('192.168.1.20');
  });

  test('a CDN in front is believed once the operator names it', () => {
    const cdn = trustedProxies({ UHLAKA_TRUSTED_PROXIES: '173.245.48.0/20, 2400:cb00::/32' });
    expect(clientAddress(from('198.51.100.4'), '173.245.48.9', near)).toBe('173.245.48.9');
    expect(clientAddress(from('9.9.9.9, 198.51.100.4'), '173.245.48.9', cdn)).toBe('198.51.100.4');
    expect(clientAddress(from('198.51.100.4, 173.245.48.20'), '127.0.0.1', cdn)).toBe('198.51.100.4');
  });
});

describe('the open API and blocks only some visitors see', () => {
  test('a page, its translation and an entry are given without them', async () => {
    const store = await Store.open(join(dir, 'api.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', languages: ['fr'], types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    const editor = await startEditor(store, { listen: false, public: 'https://cms.example.com' });
    const read = async (path: string) => {
      const answer = await editor.fetch(new Request(`https://cms.example.com/api/v1${path}`, { headers: { host: 'cms.example.com' } }));
      return { status: answer.status, text: await answer.text() };
    };
    try {
      const hidden = { id: 'b_hidden', type: 'hero', content: { title: 'Members only words' }, who: { people: 'members', levels: ['gold'] } };
      const open = { id: 'b_open', type: 'hero', content: { title: 'Everyone reads this' } };
      await store.savePage({
        slug: '',
        title: 'Home',
        blocks: [open, { id: 'b_group', type: 'group', content: {}, children: [hidden] }],
      } as never);
      await store.translate('', 'fr');
      await store.saveTranslation('', 'fr', {
        slug: 'fr',
        title: 'Accueil',
        blocks: [{ ...open, content: { title: 'Tout le monde' } }, { id: 'b_group', type: 'group', content: {}, children: [{ ...hidden, content: { title: 'Mots des membres' } }] }],
      });
      await store.publish('');
      await store.publish('fr');
      const page = await read('/page?slug=');
      expect(page.status).toBe(200);
      expect(page.text).toContain('Everyone reads this');
      expect(page.text).not.toContain('Members only words');
      const fr = await read('/page?slug=fr');
      expect(fr.status).toBe(200);
      expect(fr.text).toContain('Tout le monde');
      expect(fr.text).not.toContain('Mots des membres');

      await store.saveEntry(postsType().id, { slug: 'news', title: 'News', blocks: [open, hidden] } as never);
      await store.publishEntry(postsType().id, 'news');
      for (const path of ['/types/posts/entry?slug=news', '/types/posts/entries']) {
        const entry = await read(path);
        expect(entry.status).toBe(200);
        expect(entry.text).toContain('Everyone reads this');
        expect(entry.text).not.toContain('Members only words');
      }
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('a page behind a password, guessed from many addresses', () => {
  test('is held to a few tries in ten minutes in all', async () => {
    const store = await Store.open(join(dir, 'lock.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', forms: '/_' });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.savePage({ slug: 'members', title: 'Members', blocks: [] });
    await store.publish('members');
    await store.lockPage('members', 'open sesame');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const unlock = (password: string, ip: string) =>
      runtime.fetch(new Request('https://site.local/_/unlock', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ back: '/members/', password }).toString() }), ip);
    try {
      for (let i = 0; i < UNLOCK_PAGE_TRIES; i++) await unlock('guess', `198.51.100.${i}`);
      expect((await unlock('open sesame', '203.0.113.1')).headers.get('location')).toBe('/members/#locked-wrong');
    } finally {
      runtime.stop();
      await store.close();
    }
  }, 60_000);
});
