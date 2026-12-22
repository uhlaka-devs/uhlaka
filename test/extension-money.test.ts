/**
 * Money and invoices through an extension, as the program asks for them: a
 * refund by the extension whose way paid the order (ADR 0135 d1), and an
 * invoice or its storno by the owner's invoicing app (ADR 0081 d3). The shop's
 * own tests stand in a fake for each; these run a real extension, so what the
 * program takes from its answer, and what it refuses, is checked here.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-extension-money-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** A way to pay that gives money back: what it answers depends on the reason, and it keeps each refund it was asked for. */
const PAYER = JSON.stringify({
  format: EXTENSION_FORMAT,
  manifest: {
    name: 'payer',
    displayName: 'Payer',
    version: '1.0.0',
    egress: ['pay.example'],
    collections: [{ name: 'asked', label: 'Asked', fields: [{ key: 'line', label: 'Line', kind: 'longtext' }] }],
    actions: [
      { name: 'pay', label: 'Pay' },
      { name: 'refund', label: 'Refund', writes: ['asked'] },
    ],
    answers: [
      { question: 'checkout.payment', action: 'pay', methods: [{ id: 'card', label: 'Card' }] },
      { question: 'checkout.refund', action: 'refund' },
    ],
  },
  code: `export const actions = {
    pay: async () => ({ redirect: 'https://pay.example/c' }),
    refund: async (input, host) => {
      await host.collections.insert('asked', { line: JSON.stringify({ question: input.question, method: input.method, order: input.order.id, refund: input.refund }) });
      switch (input.refund.reason) {
        case 'declined': return { refunded: false, error: 'the card\\n  was   closed' };
        case 'silent': return 'done';
        case 'number': return { refunded: true, reference: 4711 };
        case 'nothing': return { refunded: true };
        default: return { refunded: true, reference: '  re_' + input.refund.id + '\\n ok ' };
      }
    },
  };`,
});

/** An invoicing app: the invoice's number and the rest depend on the order's number, so each case is one order. */
const INVOICER = (answersStorno: boolean) =>
  JSON.stringify({
    format: EXTENSION_FORMAT,
    manifest: {
      name: 'invoicer',
      displayName: 'Invoicer',
      version: '1.0.0',
      egress: ['bills.example'],
      uses: ['orders'],
      collections: [{ name: 'asked', label: 'Asked', fields: [{ key: 'line', label: 'Line', kind: 'longtext' }] }],
      actions: [{ name: 'make', label: 'Make', uses: ['orders'], writes: ['asked'] }],
      answers: [{ question: 'invoice.make', action: 'make' }, ...(answersStorno ? [{ question: 'invoice.storno', action: 'make' }] : [])],
    },
    code: `export const actions = {
      make: async (input, host) => {
        await host.collections.insert('asked', { line: JSON.stringify({ question: input.question, order: input.order.number, invoice: input.invoice ?? null }) });
        const pdf = 'JVBERi0xLjQK';
        switch (input.order.number) {
          case 'none': return { series: 'FX' };
          case 'odd': return { series: '  F\\n X  ', number: 1042, link: 'not an address', pdf: 'PGh0bWw+' };
          case 'elsewhere': return { series: 'FX', number: '7', link: 'https://evil.example/f/7', pdf };
          case 'plain': return { series: 'FX', number: '8', link: 'http://bills.example/f/8', pdf };
          case 'nonsense': return 'an invoice';
          default: return { series: 'FX', number: ' 9 ', link: 'https://bills.example/f/9', pdf };
        }
      },
    };`,
  });

async function site(name: string, packages: string[]) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSite({ name: 'Shop', url: 'https://example.com', language: 'en', languages: [] });
  const host = extensionHost(store, { log: () => {} });
  for (const pkg of packages) await host.install(pkg, (await host.offer(pkg)).sha256);
  const asked = async (extension: string) => (await store.extensionRows(extension, 'asked')).map((r) => JSON.parse(String(r.line)));
  return { store, host, asked };
}

const order = { id: 'o1', number: '1001', total: 12000, currency: 'RON' } as never;
const refund = (id: string, reason = 'changed their mind') => ({ order, refund: { id, amount: 2500, currency: 'RON', reason } });

describe('money given back by the extension that took it', () => {
  test('it is asked with the way it paid and the sum; its reference is kept, cleaned and cut', async () => {
    const { host, asked } = await site('refund-ok', [PAYER]);
    try {
      expect(await host.refunding.can('payer:card')).toBe(true);
      expect(await host.refunding.refund('payer:card', refund('1'))).toBe('re_1 ok');
      expect(await host.refunding.refund('payer:card', refund('2', 'number'))).toBe('4711');
      expect(await host.refunding.refund('payer:card', refund('3', 'nothing'))).toBe('');
      expect(await asked('payer')).toContainEqual({ question: 'checkout.refund', method: 'card', order: 'o1', refund: { id: '1', amount: 2500, currency: 'RON', reason: 'changed their mind' } });
    } finally {
      host.close();
    }
  });

  test('anything but { refunded: true } is refused, with what it said, so the owner gives the money back themselves', async () => {
    const { host } = await site('refund-refused', [PAYER]);
    try {
      await expect(host.refunding.refund('payer:card', refund('1', 'declined'))).rejects.toThrow('Payer: the card was closed');
      await expect(host.refunding.refund('payer:card', refund('2', 'silent'))).rejects.toThrow('Payer: it did not say the money was given back');
    } finally {
      host.close();
    }
  });

  test('an extension that is off, missing or gives nothing back is never asked', async () => {
    const { store, host, asked } = await site('refund-off', [PAYER, INVOICER(true)]);
    try {
      expect(await host.refunding.can('nobody:card')).toBe(false);
      expect(await host.refunding.can('invoicer:card')).toBe(false);
      await expect(host.refunding.refund('nobody:card', refund('1'))).rejects.toThrow('the extension that took this payment is off or gives nothing back');
      await expect(host.refunding.refund('invoicer:card', refund('1'))).rejects.toThrow('the extension that took this payment is off or gives nothing back');
      await store.enableExtension('payer', false);
      expect(await host.refunding.can('payer:card')).toBe(false);
      await expect(host.refunding.refund('payer:card', refund('1'))).rejects.toThrow('the extension that took this payment is off or gives nothing back');
      expect(await asked('payer')).toEqual([]);
    } finally {
      host.close();
    }
  });
});

describe('an invoice made by the owner’s invoicing app', () => {
  test('nobody makes invoices until an app that answers invoice.make is on', async () => {
    const { store, host } = await site('invoice-who', [PAYER]);
    try {
      expect(await host.invoicing.who()).toBeNull();
      await expect(host.invoicing.make('invoice.make', { number: '1' })).rejects.toThrow('no extension that is on makes invoices');
      await host.install(INVOICER(false), (await host.offer(INVOICER(false))).sha256);
      expect(await host.invoicing.who()).toEqual({ name: 'invoicer', title: 'Invoicer' });
      await store.enableExtension('invoicer', false);
      expect(await host.invoicing.who()).toBeNull();
    } finally {
      host.close();
    }
  });

  test('its number, series, link and PDF are taken as given when they are what they say', async () => {
    const { host, asked } = await site('invoice-ok', [INVOICER(true)]);
    try {
      expect(await host.invoicing.make('invoice.make', { number: '1001' })).toEqual({ extension: 'invoicer', series: 'FX', number: '9', link: 'https://bills.example/f/9', pdf: 'JVBERi0xLjQK' });
      expect(await host.invoicing.make('invoice.storno', { number: '1001' }, { series: 'FX', number: '9' })).toMatchObject({ number: '9' });
      expect(await asked('invoicer')).toEqual([
        { question: 'invoice.make', order: '1001', invoice: null },
        { question: 'invoice.storno', order: '1001', invoice: { series: 'FX', number: '9' } },
      ]);
    } finally {
      host.close();
    }
  });

  test('a link off its own hosts, or not https, is left out; so is a "PDF" that is not one, and a number is cleaned', async () => {
    const { host } = await site('invoice-checked', [INVOICER(true)]);
    try {
      expect(await host.invoicing.make('invoice.make', { number: 'elsewhere' })).toMatchObject({ link: '', pdf: 'JVBERi0xLjQK' });
      expect(await host.invoicing.make('invoice.make', { number: 'plain' })).toMatchObject({ link: '' });
      expect(await host.invoicing.make('invoice.make', { number: 'odd' })).toEqual({ extension: 'invoicer', series: 'F X', number: '1042', link: '', pdf: '' });
    } finally {
      host.close();
    }
  });

  test('no number, or no answer it reads, is refused; so is a storno from an app that does not make them', async () => {
    const { store, host } = await site('invoice-refused', [INVOICER(false)]);
    try {
      await expect(host.invoicing.make('invoice.make', { number: 'none' })).rejects.toThrow("Invoicer did not answer the invoice's number");
      await expect(host.invoicing.make('invoice.make', { number: 'nonsense' })).rejects.toThrow("Invoicer did not answer the invoice's number");
      await expect(host.invoicing.make('invoice.storno', { number: '1001' }, { series: 'FX', number: '9' })).rejects.toThrow('Invoicer does not answer invoice.storno');
      expect((await store.extensionRows('invoicer', 'asked')).length).toBe(2);
    } finally {
      host.close();
    }
  });
});
