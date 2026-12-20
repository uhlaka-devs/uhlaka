/**
 * Forms that count more than a sum (ADR 0153 d4): prices for more on a
 * quantity, percentages as lines of their own, and a formula the owner
 * writes, read by Uhlaka's own parser (no `eval`) and counted by the server;
 * the page's script counts the same tree with the same rules.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, checkAnswers, evaluate, type Form, type Formula, FORMULA_MAX, formIn, formulaNames, formulaOf, formulaProblem, hasPrices, normalizeBlocks, normalizeForm, normalizeSite, optionValues, parseFormula, parseSiteStyle, pricedDetail, roundTo, type SiteStyle, unitAt } from '../src/core/index.ts';
import { wordsFor } from '../src/blocks/words.ts';
import { renderPage } from '../src/site/document.ts';
import { startForms } from '../src/site/forms.ts';
import '../src/site/languages.ts';
import { startEditor } from '../src/site/server.ts';
import { SITE_SCRIPT } from '../src/site/site-script.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const en = wordsFor('en');
const spaced = (answers: { id: string; label: string; value: string }[] | undefined) => answers?.map((a) => ({ ...a, value: a.value.replace(/[\u00a0\u202f]/g, ' ') }));
const main = (html: string): string => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const count = (text: string, values: Record<string, number> = {}): number => evaluate(parseFormula(text), values);

/** A room: nights, guests, a kind of room with prices, a breakfast as boxes without prices, a note, a date. */
const room = (more: Record<string, unknown> = {}): Form =>
  normalizeForm(
    {
      name: 'room',
      title: 'A room',
      fields: [
        { id: 'email', kind: 'email', label: 'Email', required: true },
        { id: 'nights', kind: 'number', label: 'Nights', required: true },
        { id: 'guests-count', kind: 'number', label: 'Guests', unit: '50', steps: [{ from: 10, unit: '45' }, { from: 20, unit: '40' }] },
        { id: 'kind', kind: 'radio', label: 'Room', options: ['Single', 'Double'], prices: ['100', '160'] },
        { id: 'size', kind: 'select', label: 'Size', options: ['Small', 'Medium', 'Large'] },
        { id: 'extras', kind: 'checkboxes', label: 'Extras', options: ['Breakfast', 'Parking', 'Late out'] },
        { id: 'pet', kind: 'checkboxes', label: 'Pet', options: ['Yes'], when: { field: 'kind', is: 'Double' } },
        { id: 'note', kind: 'text', label: 'Note' },
        { id: 'day', kind: 'date', label: 'Day' },
      ],
      ...more,
    },
    en,
  ) as Form;

describe('the parser', () => {
  test('reads numbers, names, operators in their order, brackets, comparisons and the four functions', () => {
    expect(parseFormula('1 + 2 * 3')).toEqual(['+', ['n', 1], ['*', ['n', 2], ['n', 3]]]);
    expect(count('1 + 2 * 3')).toBe(7);
    expect(count('(1 + 2) * 3')).toBe(9);
    expect(count('10 - 4 - 3')).toBe(3);
    expect(count('12 / 4 / 3')).toBe(1);
    expect(count('-2 * -3 + +1')).toBe(7);
    expect(count('.5 + 1.25')).toBe(1.75);
    expect(count('2 < 3') + count('3 <= 3') + count('4 > 3') + count('3 >= 4') + count('2 == 2') + count('2 != 2')).toBe(4);
    expect(count('1 + 2 > 2')).toBe(1);
    expect(count('min(4, 2, 9)')).toBe(2);
    expect(count('MAX(4, 2, 9)')).toBe(9);
    expect(count('round(2.5)')).toBe(3);
    expect(count('round(2.345, 2)')).toBe(2.35);
    expect(count('round(1234, -2)')).toBe(1200);
    expect(count('if(nights >= 7, nights * 90, nights * 100)', { nights: 7 })).toBe(630);
    expect(count('if(nights >= 7, nights * 90, nights * 100)', { nights: 2 })).toBe(200);
    expect(count('Nights * 2', { nights: 3 })).toBe(6);
    expect(count('missing + 1')).toBe(1);
    expect(formulaNames(parseFormula('a + if(b > a, c, min(a, d))'))).toEqual(['a', 'b', 'c', 'd']);
  });

  test('says what is wrong and where, for anything outside the few things it reads', () => {
    const wrong = (text: string): string => {
      try {
        parseFormula(text);
        return 'read';
      } catch (error) {
        return `${(error as Error).message} @${(error as { at: number }).at}`;
      }
    };
    expect(wrong('')).toBe('the formula is empty @0');
    expect(wrong('1 +')).toBe('the formula ends too soon @3');
    expect(wrong('nights * "x"')).toContain('a formula has no text');
    expect(wrong('2 ^ 3')).toBe('"^" cannot be in a formula @2');
    expect(wrong('alert(1)')).toContain('"alert" is not one of the formula\'s functions');
    expect(wrong('constructor.prototype')).toBe('"." cannot be in a formula @11');
    expect(wrong('(1 + 2')).toBe('")" is missing at the end @6');
    expect(wrong('min(1 2)')).toBe('")" was expected here @6');
    expect(wrong('1 2')).toBe('an operator is missing before "2" @2');
    expect(wrong('nights nights')).toBe('an operator is missing before "nights" @7');
    expect(wrong('1 )')).toBe('")" is not expected here @2');
    expect(wrong('* 2')).toBe('"*" is not expected here @0');
    expect(wrong('1 < 2 < 3')).toContain('compare two things at a time');
    expect(wrong('if(1, 2)')).toContain('if takes three things');
    expect(wrong('round()')).toContain('round takes a number');
    expect(wrong('min(1)')).toContain('min takes two numbers or more');
    expect(wrong('max + 1')).toContain('max needs brackets');
    expect(wrong('1'.repeat(FORMULA_MAX + 1))).toContain('at most 500 characters');
    expect(wrong(`${'('.repeat(45)}1${')'.repeat(45)}`)).toContain('too deep');
    expect(wrong(`${'-'.repeat(45)}1`)).toContain('too deep');
    expect(wrong(`${'min(1,'.repeat(45)}1${')'.repeat(45)}`)).toContain('too deep');
  });

  test('a division by nothing, a round to too many places or an endless number is not a number', () => {
    expect(count('1 / 0')).toBeNaN();
    expect(count('if(nights > 0, 100 / nights, 0)', { nights: 0 })).toBe(0);
    expect(count('round(1, 7)')).toBeNaN();
    expect(count('round(1, 0.5)')).toBeNaN();
    expect(count('1e308 * 10'.replace('1e308', '9'.repeat(309)))).toBeNaN();
  });

  test("the page's script counts a tree as the server does", () => {
    const source = /const ev=(\(t,v\)=>\{.*?\});for\(const form of/.exec(SITE_SCRIPT)?.[1];
    expect(source).toBeDefined();
    // The test reads the script's own words to run them; the program never does this.
    const ev = new Function(`const ev=${source};return ev`)() as (tree: Formula, values: Record<string, number>) => number;
    const formulas = [
      'sum + guests * 25',
      'if(nights >= 7, nights * 90, nights * 100) - min(nights, 3) * 5',
      'round(sum * 1.19, 2) + max(guests - 2, 0) * 12.5',
      '-(nights - guests) / 4 + (nights != guests) + (nights == 3)',
      'if(guests, 10, 20) + round(nights / 3) + round(sum, -1)',
      'nights / (guests - guests)',
      'round(nights, 9)',
      'missing * 2 + (sum <= 10) + (sum < 10) + (sum >= 10) + (sum > 10)',
    ];
    let compared = 0;
    for (const text of formulas) {
      const tree = parseFormula(text);
      for (const nights of [0, 1, 3, 7, 12.5]) {
        for (const guests of [0, 2, 3, 9]) {
          for (const sum of [0, 10, 99.99]) {
            const values = { nights, guests, sum };
            const server = evaluate(tree, values);
            const page = ev(tree, values);
            if (Number.isNaN(server)) expect(Number.isFinite(page)).toBe(false);
            else expect(page).toBe(server);
            compared++;
          }
        }
      }
    }
    expect(compared).toBe(formulas.length * 60);
  });
});

describe('a form that counts more, as the core keeps it', () => {
  test('keeps prices for more in order and cheaper each, percentages within bounds, and a formula only when it reads', () => {
    const form = room({
      percents: [{ label: 'Tourist tax', percent: '1,5' }, { label: 'Early booking', percent: -10 }, { label: 'Nothing', percent: 0 }, { label: '', percent: 5 }, { label: 'Too much', percent: 150 }, { label: 'Third', percent: 2 }, { label: 'Fourth', percent: 3 }],
      formula: ' nights * kind + guests_count ',
      translations: { ro: { percents: ['Taxa de turist', ''] } },
    });
    expect(form.fields.find((f) => f.id === 'guests-count')?.steps).toEqual([{ from: 10, unit: 4500 }, { from: 20, unit: 4000 }]);
    expect(form.percents).toEqual([{ label: 'Tourist tax', percent: 1.5 }, { label: 'Early booking', percent: -10 }, { label: 'Third', percent: 2 }]);
    expect(form.formula).toBe('nights * kind + guests_count');
    expect(form.translations.ro?.percents).toEqual(['Taxa de turist', '', '']);
    expect(formIn(form, 'ro').percents?.map((p) => p.label)).toEqual(['Taxa de turist', 'Early booking', 'Third']);
    expect('formula' in formIn(form, 'en')).toBe(false);
    expect(hasPrices({ fields: [], formula: '2' })).toBe(true);
    // Steps that are not from more and cheaper are left out; a number without a price for one keeps none.
    const steps = room({ fields: [{ id: 'n', kind: 'number', label: 'N', unit: '50', steps: [{ from: 1, unit: '40' }, { from: 5, unit: '60' }, { from: 5, unit: '30' }, null, { from: 4, unit: '20' }, { from: 9, unit: 'x' }, { from: 1000, unit: '1' }, { from: 8, unit: '25' }] }, { id: 'm', kind: 'number', label: 'M', steps: [{ from: 2, unit: '1' }] }] });
    expect(steps.fields.map((f) => f.steps)).toEqual([[{ from: 5, unit: 3000 }, { from: 8, unit: 2500 }], undefined]);
    // A formula that names what is not a field, or a field it cannot read, is not kept.
    expect(room({ formula: 'rooms * 2' }).formula).toBeUndefined();
    expect(room({ formula: 'note + 1' }).formula).toBeUndefined();
    expect(room({ formula: '1 +' }).formula).toBeUndefined();
    expect(formulaProblem('rooms * 2', room().fields)).toBe('"rooms" is not one of the form\'s fields');
    expect(formulaProblem('day', room().fields)).toBe('"day" cannot be read by a formula: only numbers and choices can');
    expect(formulaProblem('2 *', room().fields)).toBe('the formula ends too soon (at character 4)');
    expect(formulaProblem('sum * 2', [])).toBeNull();
    expect(formulaOf({ formula: 'rooms', fields: [] })).toBeNull();
  });

  test('a price for one at a quantity, the values a choice gives, and money rounded to its smallest unit', () => {
    const form = room();
    const guests = form.fields.find((f) => f.id === 'guests-count') as Form['fields'][number];
    expect([1, 9, 10, 19, 20, 999].map((q) => unitAt(guests, q))).toEqual([5000, 5000, 4500, 4500, 4000, 4000]);
    expect(optionValues(form.fields.find((f) => f.id === 'kind') as Form['fields'][number])).toEqual([100, 160]);
    expect(optionValues(form.fields.find((f) => f.id === 'size') as Form['fields'][number])).toEqual([1, 2, 3]);
    expect(optionValues(form.fields.find((f) => f.id === 'extras') as Form['fields'][number])).toEqual([1, 1, 1]);
    expect([roundTo(149.5, 1), roundTo(-149.5, 1), roundTo(-0.4, 1), roundTo(12_345, 100), roundTo(12_350, 100)]).toEqual([150, -150, 0, 12_300, 12_400]);
  });
});

describe('counting it', () => {
  const who = { email: ['ana@example.org'] };

  test('a quantity at the price of the step it reaches, and each percentage of the total, rounded, as a line', () => {
    const form = room({ percents: [{ label: 'Tax', percent: 1.5 }, { label: 'Early', percent: -10 }] });
    const sent = (given: Record<string, string[]>) => checkAnswers(form, (name) => ({ ...who, nights: ['1'], ...given })[name] ?? []);
    // 12 guests at 45 = 540, a double room 160: 700. Tax 1.5% = 10.50, early -10% = -70: 640.50.
    expect(sent({ 'guests-count': ['12'], kind: ['Double'] })).toMatchObject({
      total: 64_050,
      lines: [
        { label: 'Tax', percent: 1.5, amount: 1050 },
        { label: 'Early', percent: -10, amount: -7000 },
      ],
    });
    expect(sent({ 'guests-count': ['3'] })).toMatchObject({ total: 15_000 + 225 - 1500 });
    // Rounded to the cent, halves up; in a currency without decimals, to the whole unit.
    const odd = normalizeForm({ name: 'odd', base: '0,33', fields: [], percents: [{ label: 'Fee', percent: 50 }] }, en) as Form;
    expect(checkAnswers(odd, () => [])).toMatchObject({ total: 50, lines: [{ amount: 17 }] });
    const yen = normalizeForm({ name: 'yen', base: 1050, fields: [], percents: [{ label: 'Fee', percent: 10 }] }, en) as Form;
    expect(checkAnswers(yen, () => [], undefined, undefined, { main: 100, counted: 100 })).toMatchObject({ total: 1050 + 100 });
    // Taken off below nothing: refused.
    const below = normalizeForm({ name: 'below', base: '10', fields: [], percents: [{ label: 'A', percent: -60 }, { label: 'B', percent: -60 }] }, en) as Form;
    expect(checkAnswers(below, () => [])).toEqual({ wrong: 'total' });
  });

  test('a formula with the numbers and choices by name and `sum`, then the percentages; a hidden field reads 0', () => {
    const form = room({ formula: 'nights * kind * if(nights >= 7, 0.9, 1) + size * 10 + extras * 5 + pet * 20 + sum / 10', percents: [{ label: 'Tax', percent: 1 }] });
    const sent = (given: Record<string, string[]>) => checkAnswers(form, (name) => ({ ...who, ...given })[name] ?? []);
    // 2 × 160 + Large 3 × 10 + two extras × 5 + sum (2 guests × 50 + 160 = 260) / 10 = 320 + 30 + 10 + 26 = 386; tax 3.86.
    const done = sent({ nights: ['2'], kind: ['Double'], size: ['Large'], extras: ['Breakfast', 'Parking'], 'guests-count': ['2'], pet: ['Yes'] });
    expect(done).toMatchObject({ total: 38_600 + 2000 + 386 + 20, lines: [{ amount: 406 }] });
    // A single room hides the pet: what came under its name reads nothing.
    expect(sent({ nights: ['7'], kind: ['Single'], pet: ['Yes'] })).toMatchObject({ total: 64_000 + 640 });
    // A number may have decimals, written with a comma.
    expect(sent({ nights: ['1,5'], kind: ['Single'] })).toMatchObject({ total: 16_160 });
    // Nothing chosen: 0.
    expect(sent({ nights: ['0'] })).toMatchObject({ total: 0 });
    if (!('answers' in done)) throw new Error('sent');
    expect(pricedDetail(form, done.answers)).toBe('Nights: 2; Guests: 2; Room: Double; Size: Large; Extras: Breakfast, Parking; Pet: Yes');
  });

  test('a negative, impossible or too large result refuses the form', () => {
    const sent = (formula: string, nights: string) => checkAnswers(room({ formula }), (name) => ({ ...who, nights: [nights] })[name] ?? []);
    expect(sent('nights - 5', '2')).toEqual({ wrong: 'total' });
    expect(sent('100 / nights', '0')).toEqual({ wrong: 'total' });
    expect(sent('round(nights, 8)', '1')).toEqual({ wrong: 'total' });
    expect(sent('nights * 1000000000', '1')).toEqual({ wrong: 'total' });
    expect(sent('100 / nights', '3')).toMatchObject({ total: 3333 });
  });

  test('in another currency: the formula is counted in the main one, rounded, then converted', () => {
    const form = room({ formula: 'nights * 33.333', percents: [{ label: 'Tax', percent: 10 }] });
    const toEur = (cents: number) => Math.round(cents * 0.2);
    const checked = checkAnswers(form, (name) => ({ ...who, nights: ['1'] })[name] ?? [], undefined, toEur, { main: 1, counted: 1 });
    // 33.333 → 3333 bani → 667 euro cents, then 10%.
    expect(checked).toMatchObject({ total: 667 + 67, lines: [{ amount: 67 }] });
  });
});

describe('drawn on the page', () => {
  const block = normalizeBlocks([{ type: 'form', content: { form: 'room' } }]).blocks[0] as Block;
  const page = { slug: 'room', title: 'Room', description: '', inMenu: true, blocks: [block] };

  test('the steps beside the price, the percentages as hidden lines, the formula as a tree with what each name reads', () => {
    const form = room({ formula: 'nights * kind + extras', percents: [{ label: 'Tax', percent: 1.5 }] });
    const site = { ...normalizeSite({ name: 'S', url: 'https://example.com', business: { currency: 'EUR' } }), formDefs: { room: form } };
    const html = main(renderPage(site, siteStyle, page, []));
    expect(html).toContain('(€50.00 each; €45.00 each from 10; €40.00 each from 20)');
    expect(html).toContain('data-tiers="{&quot;EUR&quot;:[[10,4500],[20,4000]]}"');
    expect(html).toMatch(/<p class="form-line" hidden="">Tax \(\+1\.5%\): <output data-form-line="1\.5"><\/output><\/p>/);
    const tree = /data-formula="([^"]+)"/.exec(html)?.[1]?.replace(/&quot;/g, '"');
    expect(JSON.parse(tree as string)).toEqual(parseFormula('nights * kind + extras'));
    const vars = JSON.parse((/data-vars="([^"]+)"/.exec(html)?.[1] as string).replace(/&quot;/g, '"'));
    expect(vars.nights).toEqual(['nights', 'n']);
    expect(vars.guests_count).toEqual(['guests-count', 'n']);
    expect(vars.kind).toEqual(['kind', 'o', { Single: 100, Double: 160 }]);
    expect(vars.extras).toEqual(['extras', 'o', { Breakfast: 1, Parking: 1, 'Late out': 1 }]);
    expect(html).toContain('data-main-step="1"');
    expect(html).toContain('data-bad="This total cannot be counted');
    expect(html).not.toContain('data-rates');
    // In more currencies, each one's rate and smallest unit.
    const shop = { on: true, currency: 'EUR', currencies: [{ code: 'JPY', rate: 160, rounding: 'none' as const, source: 'typed' as const, day: '2026-12-15' }] };
    const many = main(renderPage({ ...site, shop } as unknown as typeof site, siteStyle, page, []));
    expect(many).toContain('data-rates="{&quot;JPY&quot;:[160,100]}"');
    // A form without a formula draws none of it.
    const bare = main(renderPage({ ...site, formDefs: { room: room() } }, siteStyle, page, []));
    expect(bare).not.toContain('data-formula');
    expect(bare).not.toContain('data-bad');
  });
});

describe('on the server', () => {
  let dir: string;
  let store: Store;
  const SITE = 'https://example.com';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-form-formula-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'Atelier', url: SITE, business: { currency: 'RON' } });
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('saving a formula that does not read is refused, saying why; one that reads is kept', async () => {
    const editor = await startEditor(store, { listen: false, log: () => {} });
    try {
      const put = async (formula: string) => {
        const response = await editor.fetch(
          new Request('http://127.0.0.1:4321/api/forms', { method: 'PUT', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify({ forms: [{ ...room(), formula }] }) }),
        );
        return { status: response.status, body: (await response.json()) as { error?: string; forms?: Form[] } };
      };
      const bad = await put('nights * rooms');
      expect(bad.status).toBe(400);
      expect(bad.body.error).toBe('the formula of the form "A room": "rooms" is not one of the form\'s fields');
      expect((await put('nights *')).body.error).toContain('the formula ends too soon (at character 9)');
      const good = await put('nights * kind');
      expect(good.status).toBe(200);
      expect((await store.forms()).find((f) => f.name === 'room')?.formula).toBe('nights * kind');
    } finally {
      editor.stop();
    }
  });

  test('a message keeps each percentage as a line and the total the formula gave; one it cannot count is not kept', async () => {
    const form = room({ formula: 'nights * kind', percents: [{ label: 'Tourist tax', percent: 2 }] });
    await store.setForms([...(await store.forms()), form]);
    const shown = normalizeBlocks([{ type: 'form', content: { form: 'room' } }]).blocks[0] as Block;
    await store.publish((await store.savePage({ slug: 'room', title: 'Room', blocks: [shown] })).slug);
    const service = startForms(store, { listen: false, mailer: async () => {}, to: 'owner@example.com', log: () => {} });
    const send = (fields: [string, string][], ip: string) =>
      service.fetch(new Request('http://x/send', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams([['back', '/room/'], ['form', shown.id], ['consent', 'yes'], ...fields]) }), ip);
    expect((await send([['email', 'ana@example.org'], ['nights', '3'], ['kind', 'Double']], '7.7.7.7')).headers.get('location')).toEndWith('-sent');
    const [kept] = await store.messages();
    expect(spaced(kept?.answers)?.slice(-2)).toEqual([
      { id: 'total:1', label: 'Tourist tax (+2%)', value: '+RON 9.60' },
      { id: 'total', label: 'Total', value: 'RON 489.60' },
    ]);
    // A negative total: refused, nothing kept.
    const negative = room({ formula: 'nights - 10' });
    await store.setForms([...(await store.forms()).filter((f) => f.name !== 'room'), negative]);
    expect((await send([['email', 'ana@example.org'], ['nights', '3']], '8.8.8.8')).headers.get('location')).toEndWith('-failed');
    expect(await store.messages()).toHaveLength(1);
  });
});
