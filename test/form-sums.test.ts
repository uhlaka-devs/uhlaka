/**
 * Forms with sums and payments (ADR 0143): prices on options, a price for one
 * on a number, a fee; the server counts the total, the page shows it through
 * the site's script, and a paid form makes an order of one line without a
 * product and takes the visitor to its page.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, checkAnswers, type Form, formIn, hasPrices, normalizeBlocks, normalizeForm, normalizeSite, parseSiteStyle, pricedDetail, type SiteStyle } from '../src/core/index.ts';
import { wordsFor } from '../src/blocks/words.ts';
import { renderPage } from '../src/site/document.ts';
import { startForms } from '../src/site/forms.ts';
import '../src/site/languages.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { needsSiteScript, SITE_SCRIPT } from '../src/site/site-script.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const en = wordsFor('en');
/** Money as Intl writes it, with a plain space for the narrow one. */
const spaced = (answers: { id: string; label: string; value: string }[] | undefined) => answers?.map((a) => ({ ...a, value: a.value.replace(/\u00a0/g, ' ') }));
const main = (html: string): string => html.slice(html.indexOf('<main'), html.indexOf('</main>'));

/** A workshop: a fee, a level with prices, extras, a number of guests with a price for one, and a coach only for one level. */
const workshop = (more: Record<string, unknown> = {}): Form =>
  normalizeForm(
    {
      name: 'workshop',
      title: 'Pottery workshop',
      base: '50',
      pay: true,
      rate: 9,
      fields: [
        { id: 'name', kind: 'text', label: 'Name', required: true },
        { id: 'email', kind: 'email', label: 'Email', required: true },
        { id: 'level', kind: 'radio', label: 'Level', options: ['Beginner', 'Advanced'], prices: ['100', '150,50'], required: true },
        { id: 'extras', kind: 'checkboxes', label: 'Extras', options: ['Apron', 'Clay, 2 kg', 'Tea'], prices: [2000, 'x', 0] },
        { id: 'guests', kind: 'number', label: 'Guests', unit: '25' },
        { id: 'coach', kind: 'select', label: 'Coach', options: ['Ana', 'Dan'], prices: ['30', '30'], when: { field: 'level', is: 'Advanced' } },
      ],
      ...more,
    },
    en,
  ) as Form;

describe('a form with prices, as the core keeps and counts it', () => {
  test('keeps prices in cents, one for each option, a price for one on a number, a fee, payment and a rate', () => {
    const form = workshop();
    expect(form.base).toBe(5000);
    expect(form.pay).toBe(true);
    expect(form.rate).toBe(9);
    expect(form.fields.find((f) => f.id === 'level')?.prices).toEqual([10000, 15050]);
    expect(form.fields.find((f) => f.id === 'extras')?.prices).toEqual([2000, 0, 0]);
    expect(form.fields.find((f) => f.id === 'guests')?.unit).toBe(2500);
    expect(hasPrices(form)).toBe(true);
    // Prices on the wrong kind, or none above 0, are not kept; a form without any adds nothing up.
    const none = normalizeForm({ name: 'n', fields: [{ id: 'a', kind: 'text', label: 'A', prices: [5], unit: 3 }, { id: 'b', kind: 'radio', label: 'B', options: ['x'], prices: [0] }] }, en) as Form;
    expect(none.fields.map((f) => [f.prices, f.unit])).toEqual([[undefined, undefined], [undefined, undefined]]);
    expect(hasPrices(none)).toBe(false);
    // Paid only with a required e-mail field always shown; `total` and `order` are no field's names.
    expect(workshop({ fields: [{ id: 'email', kind: 'email', label: 'Email' }] }).pay).toBeUndefined();
    expect(workshop({ rate: 140 }).rate).toBeUndefined();
    const named = normalizeForm({ name: 'n', fields: [{ id: 'total', kind: 'text', label: 'T' }, { id: 'order', kind: 'text', label: 'O' }] }, en) as Form;
    expect(named.fields.map((f) => f.id)).toEqual(['f1', 'f2']);
    // The fee reaches the page; payment and the rate do not.
    const shown = formIn(form, 'en');
    expect(shown.base).toBe(5000);
    expect('pay' in shown || 'rate' in shown).toBe(false);
  });

  test('counts the fee, the options chosen and the quantities, and nothing a condition hid', () => {
    const form = workshop();
    const sent = (given: Record<string, string[]>) => checkAnswers(form, (name) => given[name] ?? []);
    const who = { name: ['Ana'], email: ['ana@example.org'] };
    expect(sent({ ...who, level: ['Beginner'] })).toMatchObject({ total: 15000 });
    const all = sent({ ...who, level: ['Advanced'], extras: ['Apron', 'Clay, 2 kg', 'Apron'], guests: ['3'], coach: ['Dan'] });
    expect(all).toMatchObject({ total: 5000 + 15050 + 2000 + 3 * 2500 + 3000 });
    // The coach is hidden for a beginner: what came under its name counts nothing.
    expect(sent({ ...who, level: ['Beginner'], coach: ['Dan'] })).toMatchObject({ total: 15000 });
    // A quantity is a whole number from 0 to 999.
    expect(sent({ ...who, level: ['Beginner'], guests: ['2.5'] })).toEqual({ wrong: 'guests' });
    expect(sent({ ...who, level: ['Beginner'], guests: ['1000'] })).toEqual({ wrong: 'guests' });
    expect(sent({ ...who, level: ['Beginner'], guests: ['-1'] })).toEqual({ wrong: 'guests' });
    expect(sent({ ...who, level: ['Beginner'], guests: ['0'] })).toMatchObject({ total: 15000 });
    // A total past what the shop writes is refused.
    const huge = normalizeForm({ name: 'h', fields: [{ id: 'n', kind: 'number', label: 'N', unit: 9_000_000 }] }, en) as Form;
    expect(checkAnswers(huge, () => ['999'])).toEqual({ wrong: 'total' });
    // What the order says under its line: only what was priced.
    if (!('answers' in all)) throw new Error('sent');
    expect(pricedDetail(form, all.answers)).toBe('Level: Advanced; Extras: Apron, Clay, 2 kg; Guests: 3; Coach: Dan');
  });
});

describe('the Form block with prices', () => {
  const block = normalizeBlocks([{ type: 'form', content: { form: 'workshop' } }]).blocks[0] as Block;
  const page = { slug: 'workshop', title: 'Workshop', description: '', inMenu: true, blocks: [block] };

  test('says each price, carries it for the script, and draws the total hidden, in the main currency', () => {
    const site = { ...normalizeSite({ name: 'S', url: 'https://example.com', business: { currency: 'EUR' } }), formDefs: { workshop: workshop() } };
    const html = renderPage(site, siteStyle, page, []);
    const form = main(html);
    expect(form).toContain('data-base="5000"');
    expect(form).toMatch(/value="Advanced"[^>]*data-price="15050"/);
    expect(form).toContain('Advanced (+€150.50)');
    expect(form).toMatch(/<option value="Ana" data-price="3000">Ana \(\+€30\.00\)<\/option>/);
    expect(form).not.toMatch(/value="Tea"[^>]*data-price/);
    expect(form).toMatch(/type="number" min="0" max="999" step="1"[^>]*data-unit="2500"/);
    expect(form).toContain('(€25.00 each)');
    expect(form).toMatch(/<p class="form-total" hidden="">Total: <output data-form-total="" data-total-currency="EUR" data-total-showing="EUR" data-total-language="en" aria-live="polite">€50\.00<\/output><\/p>/);
    expect(needsSiteScript(form)).toBe(true);
    expect(SITE_SCRIPT).toContain('data-form-total');
    // To an outside form service: neither prices nor a total.
    const outside = main(renderPage({ ...site, formsOutside: 'https://formspree.io/f/abc' }, siteStyle, page, []));
    expect(outside).not.toContain('data-price');
    expect(outside).not.toContain('form-total');
  });
});

describe('a form with prices on the server', () => {
  let dir: string;
  let store: Store;
  const SITE = 'https://example.com';

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-form-sums-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'Atelier', url: SITE, business: { currency: 'RON' } });
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function placed(form: Form) {
    await store.setForms([...(await store.forms()), form]);
    const shown = normalizeBlocks([{ type: 'form', content: { form: form.name } }]).blocks[0] as Block;
    await store.publish((await store.savePage({ slug: 'workshop', title: 'Workshop', blocks: [shown] })).slug);
    const logs: string[] = [];
    const service = startForms(store, { listen: false, mailer: async () => {}, to: 'owner@example.com', log: (line) => void logs.push(line) });
    const send = (fields: [string, string][], ip = '7.7.7.7', cookie = '') => {
      const body = new URLSearchParams([['back', '/workshop/'], ['form', shown.id], ['consent', 'yes'], ...fields]);
      return service.fetch(new Request('http://x/send', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body }), ip);
    };
    return { send, logs };
  }
  const who: [string, string][] = [['name', 'Ana'], ['email', 'ana@example.org']];

  test('while the shop is off, keeps the total the server counted, never one the page sent, and makes no order', async () => {
    const { send, logs } = await placed(workshop());
    const answer = await send([...who, ['level', 'Beginner'], ['total', '1']]);
    expect(answer.headers.get('location')).toEndWith('-sent');
    const [kept] = await store.messages();
    expect(spaced(kept?.answers)?.at(-1)).toEqual({ id: 'total', label: 'Total', value: 'RON 150.00' });
    expect(kept?.answers?.some((a) => a.id === 'order')).toBe(false);
    expect(kept?.body.replace(/\u00a0/g, ' ')).toContain('Total: RON 150.00');
    expect(logs.join('\n')).toContain('no order was made');
  });

  test('paid, makes an order of the total at the form\'s rate and takes the visitor to it; a total of 0 makes none', async () => {
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = (method: string, path: string, body?: unknown) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    try {
      expect((await call('PUT', '/api/shop', { on: true, vat: true, rates: [21, 9], transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' } })).status).toBe(200);
      const { send } = await placed(workshop());
      const answer = await send([...who, ['level', 'Advanced'], ['extras', 'Apron'], ['guests', '2']]);
      expect(answer.status).toBe(303);
      const location = answer.headers.get('location') ?? '';
      expect(location).toMatch(/^https:\/\/example\.com\/_\/order\/[A-Za-z0-9_-]+$/);
      const rows = await store.database().rows<Record<string, unknown>>('SELECT * FROM shop_orders', []);
      expect(rows).toHaveLength(1);
      const order = JSON.parse(String(rows[0]?.data));
      expect(rows[0]?.state).toBe('waiting');
      expect(rows[0]?.email).toBe('ana@example.org');
      expect(order.lines).toEqual([{ product: '', variant: '', name: 'Pottery workshop', sku: '', weight: 0, price: 5000 + 15050 + 2000 + 5000, quantity: 1, rate: 9, detail: 'Level: Advanced; Extras: Apron; Guests: 2' }]);
      expect(order.totals.total).toBe(27050);
      expect(order.payment).toBe('');
      const [kept] = await store.messages();
      expect(spaced(kept?.answers)?.slice(-2)).toEqual([
        { id: 'total', label: 'Total', value: 'RON 270.50' },
        { id: 'order', label: 'Order', value: `#${rows[0]?.number}` },
      ]);
      // The order's page offers the ways to pay.
      await store.setSiteStyle(plain);
      await store.publishSiteStyle();
      const runtime = startRuntime(store, { listen: false, log: () => {} });
      try {
        const page = await (await runtime.fetch(new Request(location))).text();
        expect(page).toContain('Pottery workshop');
        expect(page).toContain('Level: Advanced; Extras: Apron; Guests: 2');
        expect(page).toContain('name="payment"');
      } finally {
        runtime.stop();
      }

      // A rate the shop does not have is its first; a total of 0 makes no order and thanks as before.
      const free = normalizeForm({ name: 'free', title: 'Free', pay: true, rate: 5, fields: [{ id: 'email', kind: 'email', label: 'Email', required: true }, { id: 'n', kind: 'number', label: 'Seats', unit: 10 }] }, en) as Form;
      const second = await placed(free);
      expect((await second.send([['email', 'b@example.org'], ['n', '0']])).headers.get('location')).toEndWith('-sent');
      expect(await store.database().rows('SELECT id FROM shop_orders', [])).toHaveLength(1);
      expect((await second.send([['email', 'b@example.org'], ['n', '1']], '8.8.8.8')).headers.get('location')).toContain('/_/order/');
      const last = await store.database().rows<Record<string, unknown>>('SELECT data FROM shop_orders ORDER BY number DESC LIMIT 1', []);
      expect(JSON.parse(String(last[0]?.data)).lines[0]).toMatchObject({ name: 'Free', price: 10, rate: 21 });
      expect(JSON.parse(String(last[0]?.data)).buyer.name).toBe('b');
    } finally {
      editor.stop();
    }
  });
  test('in a currency the shop also sells in, counts each price converted to the cent and makes the order in it (ADR 0151 d6)', async () => {
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = (method: string, path: string, body?: unknown) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    try {
      expect((await call('PUT', '/api/shop', { on: true, transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' }, currencies: [{ code: 'EUR', rate: 0.2, rounding: '99', source: 'bnr', day: '2026-12-15' }] })).status).toBe(200);
      const { send } = await placed(workshop());
      const answer = await send([...who, ['level', 'Advanced'], ['extras', 'Apron'], ['guests', '2']], '7.7.7.7', 'uhlaka_currency=EUR');
      expect(answer.headers.get('location')).toContain('/_/order/');
      const rows = await store.database().rows<Record<string, unknown>>('SELECT data FROM shop_orders', []);
      const order = JSON.parse(String(rows[0]?.data));
      // 50 + 150.50 + 20 + 2 × 25 RON at 0.2, each to the cent and never to .99: 10 + 30.10 + 4 + 2 × 5 EUR.
      expect(order.currency).toBe('EUR');
      expect(order.lines[0].price).toBe(1000 + 3010 + 400 + 1000);
      const [kept] = await store.messages();
      expect(spaced(kept?.answers)?.find((a) => a.id === 'total')?.value).toBe('€54.10 (RON 270.50)');
      // A currency the shop does not sell in is the main one.
      await send([...who, ['level', 'Beginner']], '8.8.8.8', 'uhlaka_currency=USD');
      const last = await store.database().rows<Record<string, unknown>>('SELECT data FROM shop_orders ORDER BY number DESC LIMIT 1', []);
      expect(JSON.parse(String(last[0]?.data)).lines[0].price).toBe(15000);
    } finally {
      editor.stop();
    }
  });
});
