/**
 * Stronger forms (ADR 0107 d5): steps, a field shown on a condition, files,
 * more addresses a message goes to, and a page to go to after sending. The
 * core cleans and checks them, the block draws them for the site's script,
 * and the server checks the same conditions, keeps the files privately and
 * gives them to the owner only.
 */
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, checkAnswers, fileName, type Form, FORM_FILE_MAX_BYTES, formSteps, looksLike, messagesCsv, normalizeBlocks, normalizeForm, normalizeSite, parseSiteStyle, type SiteStyle } from '../src/core/index.ts';
import { wordsFor } from '../src/blocks/words.ts';
import { renderPage } from '../src/site/document.ts';
import { startForms } from '../src/site/forms.ts';
import '../src/site/languages.ts';
import { startEditor } from '../src/site/server.ts';
import { needsSiteScript, SITE_SCRIPT } from '../src/site/site-script.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const en = wordsFor('en');
const main = (html: string): string => html.slice(html.indexOf('<main'), html.indexOf('</main>'));

/** A booking in two steps: who, then what; the room asked only for an event, a file only when there is a plan. */
const booking = (): Form =>
  normalizeForm(
    {
      name: 'booking',
      title: 'Booking',
      fields: [
        { id: 'who', kind: 'step', label: 'About you' },
        { id: 'name', kind: 'text', label: 'Name', required: true },
        { id: 'email', kind: 'email', label: 'Email', required: true },
        { id: 's2', kind: 'step', label: 'What you need' },
        { id: 'f1', kind: 'radio', label: 'For', options: ['Dinner', 'Event'], required: true },
        { id: 'f2', kind: 'select', label: 'Room', options: ['Garden', 'Hall'], required: true, when: { field: 'f1', is: 'Event' } },
        { id: 'f3', kind: 'text', label: 'Plan, in words' },
        { id: 'f4', kind: 'file', label: 'The plan', required: true, accept: ['pictures', 'pdf'], most: 2, when: { field: 'f3' } },
      ],
      to: ['Chef@Example.com', 'not an address', 'chef@example.com', 'a@example.com', 'b@example.com', 'c@example.com'],
      then: 'thanks',
    },
    en,
  ) as Form;

const PDF = new TextEncoder().encode('%PDF-1.4\n%fake but enough\n');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('a stronger form, as the core keeps it', () => {
  test('is cleaned: steps, conditions on earlier fields only, files from the closed list, up to three more addresses, a page after', () => {
    const form = booking();
    expect(form.fields.map((f) => f.kind)).toEqual(['step', 'text', 'email', 'step', 'radio', 'select', 'text', 'file']);
    expect(form.fields.find((f) => f.id === 'f2')?.when).toEqual({ field: 'f1', is: 'Event' });
    expect(form.fields.find((f) => f.id === 'f4')).toMatchObject({ accept: ['pictures', 'pdf'], most: 2, when: { field: 'f3' } });
    expect(form.to).toEqual(['chef@example.com', 'a@example.com', 'b@example.com']);
    expect(form.then).toBe('thanks');
    expect(formSteps(form.fields).map((s) => [s.title, s.fields.map((f) => f.id)])).toEqual([
      ['About you', ['name', 'email']],
      ['What you need', ['f1', 'f2', 'f3', 'f4']],
    ]);

    const odd = normalizeForm(
      {
        name: 'odd',
        fields: [
          { id: 'a', kind: 'text', label: 'A', when: { field: 'b' } },
          { id: 'b', kind: 'radio', label: 'B', options: ['x'], when: { field: 'a', is: 'nope' } },
          { id: 's1', kind: 'step', label: '' },
          { id: 's2', kind: 'step', label: 'Twice' },
          { id: 'c', kind: 'file', label: 'C', accept: ['videos'], most: 9, when: { field: 's1' } },
          { id: 'd', kind: 'text', label: 'D', when: { field: 'c' } },
          { id: 's3', kind: 'step', label: 'At the end' },
        ],
        then: 42,
      },
      en,
    ) as Form;
    // A condition on a later field, a missing option, a step or a file is dropped; two steps in a row are one; one at the end divides nothing.
    expect(odd.fields.map((f) => [f.id, f.when ?? null])).toEqual([
      ['a', null],
      ['b', { field: 'a' }],
      ['s2', null],
      ['c', null],
      ['d', null],
    ]);
    expect(odd.fields.find((f) => f.id === 'c')).toMatchObject({ accept: ['pictures', 'pdf', 'documents'], most: 3 });
    expect(odd.then).toBeUndefined();
    expect(odd.to).toEqual([]);
    // A form with no steps is one; a step only at the start divides nothing.
    expect(normalizeForm({ name: 'one', fields: [{ kind: 'step', label: 'Only' }, { id: 'x', kind: 'text', label: 'X' }] }, en)?.fields.map((f) => f.kind)).toEqual(['text']);
  });

  test('checks a hidden field as not there: not required, its value dropped', () => {
    const form = booking();
    const from = (pairs: [string, string][]) => (n: string) => pairs.filter(([k]) => k === n).map(([, v]) => v);
    const who: [string, string][] = [['name', 'Ana'], ['email', 'ana@example.org']];
    // Dinner: the room is hidden, so not asked, and what came under its name is dropped.
    const dinner = checkAnswers(form, from([...who, ['f1', 'Dinner'], ['f2', 'Hall']]));
    expect('answers' in dinner && dinner.answers.map((a) => a.id)).toEqual(['name', 'email', 'f1', 'f3']);
    // An event: the room is asked.
    expect(checkAnswers(form, from([...who, ['f1', 'Event']]))).toEqual({ wrong: 'f2' });
    const event = checkAnswers(form, from([...who, ['f1', 'Event'], ['f2', 'Garden']]));
    expect('answers' in event && event.answers.find((a) => a.id === 'f2')?.value).toBe('Garden');
    // Words about a plan: the file is asked, of the kinds and number it takes, at most 10 MB.
    const plan: [string, string][] = [...who, ['f1', 'Dinner'], ['f3', 'Long tables']];
    expect(checkAnswers(form, from(plan))).toEqual({ wrong: 'f4' });
    expect(checkAnswers(form, from(plan), () => [{ name: 'plan.docx', size: 10 }])).toEqual({ wrong: 'f4' });
    expect(checkAnswers(form, from(plan), () => [{ name: 'a.pdf', size: 1 }, { name: 'b.pdf', size: 1 }, { name: 'c.pdf', size: 1 }])).toEqual({ wrong: 'f4' });
    expect(checkAnswers(form, from(plan), () => [{ name: 'a.pdf', size: FORM_FILE_MAX_BYTES + 1 }])).toEqual({ wrong: 'f4' });
    const sent = checkAnswers(form, from(plan), () => [{ name: 'C:\\plans\\hall.PDF', size: 5 }, { name: 'room.png', size: 5 }]);
    expect('answers' in sent && sent.answers.find((a) => a.id === 'f4')?.value).toBe('hall.PDF, room.png');
  });

  test('a file is what its name says, by its first bytes; its name keeps no folder', () => {
    expect(looksLike('a.pdf', PDF)).toBe(true);
    expect(looksLike('a.png', PNG)).toBe(true);
    expect(looksLike('a.pdf', PNG)).toBe(false);
    expect(looksLike('a.exe', PDF)).toBe(false);
    expect(looksLike('notes.txt', new TextEncoder().encode('plain words'))).toBe(true);
    expect(looksLike('notes.txt', new Uint8Array([1, 0, 2]))).toBe(false);
    expect(fileName('../../etc/passwd')).toBe('passwd');
    expect(fileName('a"<b>.pdf')).toBe('ab.pdf');
    expect(fileName(`${'x'.repeat(300)}.pdf`)).toHaveLength(120);
  });

  test('a step is no column of the CSV file', () => {
    const csv = messagesCsv(booking(), [], { receivedAt: 'R', page: 'P', consent: 'C' });
    expect(csv.slice(1).split('\r\n')[0]).toBe('"R","P","Name","Email","For","Room","Plan, in words","The plan","C"');
  });
});

describe('the Form block with steps, conditions and files', () => {
  const block = normalizeBlocks([{ type: 'form', content: { form: 'booking' } }]).blocks[0] as Block;
  const page = { slug: 'book', title: 'Book', description: '', inMenu: true, blocks: [block] };

  test('draws each step as a fieldset and a waiting field without required, for the script; files as multipart', () => {
    const site = { ...normalizeSite({ name: 'S', url: 'https://example.com' }), formDefs: { booking: booking() } };
    const html = renderPage(site, siteStyle, page, []);
    const form = main(html);
    expect(form).toContain('enctype="multipart/form-data"');
    expect(form).toContain('data-steps="2"');
    expect(form).toContain('data-step-of="Step {n} of {total}"');
    expect(form.match(/<fieldset class="form-step"/g)).toHaveLength(2);
    expect(form).toContain('<legend class="form-step-title">What you need</legend>');
    expect(form).toMatch(/data-when="f1" data-is="Event" data-required="1"/);
    expect(form).not.toMatch(/<select [^>]*name="f2"[^>]*required/);
    expect(form).toMatch(/type="file" accept="\.jpg,[^"]*\.pdf" multiple/);
    expect(form).toContain('data-most="2"');
    expect(form).toContain('class="form-submit"');
    // The site's script comes with it, and knows forms.
    expect(needsSiteScript(form)).toBe(true);
    expect(html).toContain('<script src="/assets/site.js" defer></script>');
    expect(SITE_SCRIPT).toContain('form-step-nav');
    // A form without any of it needs no script.
    const plainForm = { ...site, formDefs: { booking: normalizeForm({ name: 'booking', fields: [{ id: 'x', kind: 'text', label: 'X' }] }, en) as Form } };
    expect(renderPage(plainForm, siteStyle, page, [])).not.toContain('/assets/site.js');
  });

  test('to an outside form service, no file field is drawn, and it comes back to the page chosen', () => {
    const site = { ...normalizeSite({ name: 'S', url: 'https://example.com', formsOutside: 'https://formspree.io/f/abc' }), formDefs: { booking: booking() } };
    const form = main(renderPage(site, siteStyle, page, []));
    expect(form).not.toContain('type="file"');
    expect(form).not.toContain('enctype=');
    expect(form).toContain('name="_next" value="https://example.com/thanks/"');
  });
});

describe('a stronger form on the server', () => {
  let dir: string;
  let store: Store;
  const SITE = 'https://example.com';

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-stronger-forms-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'Atelier', url: SITE });
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('keeps the files privately, tells every address, goes to the page chosen, and gives the files to the owner only', async () => {
    const mails: { to: string; text: string }[] = [];
    await store.setForms([...(await store.forms()), booking()]);
    const shown = normalizeBlocks([{ type: 'form', content: { form: 'booking' } }]).blocks[0] as Block;
    await store.publish((await store.savePage({ slug: 'book', title: 'Book', blocks: [shown] })).slug);
    await store.publish((await store.savePage({ slug: 'thanks', title: 'Thanks', blocks: [] })).slug);
    const service = startForms(store, { listen: false, mailer: async (mail) => void mails.push(mail), to: 'owner@example.com', log: () => {} });
    const send = (fields: [string, string][], files: [string, Uint8Array, string][] = [], ip = '6.6.6.6') => {
      const data = new FormData();
      for (const [k, v] of [['back', '/book/'], ['form', shown.id], ['consent', 'yes'], ...fields] as [string, string][]) data.append(k, v);
      for (const [k, bytes, name] of files) data.append(k, new File([bytes as BlobPart], name));
      return service.fetch(new Request('http://x/send', { method: 'POST', headers: { origin: SITE }, body: data }), ip);
    };
    const who: [string, string][] = [['name', 'Ana'], ['email', 'ana@example.org'], ['f1', 'Dinner'], ['f3', 'Long tables']];

    // A file that is not what its name says is not kept.
    expect((await send(who, [['f4', PNG, 'plan.pdf']])).headers.get('location')).toEndWith('-failed');
    // Sent: to the page chosen, not back with the thank-you words.
    const ok = await send(who, [['f4', PDF, 'plan.pdf'], ['f4', PNG, 'room.png']]);
    expect(ok.headers.get('location')).toBe(`${SITE}/thanks/`);
    const [kept] = await store.messages();
    expect(kept?.files?.map((f) => [f.field, f.name, f.size])).toEqual([
      ['f4', 'plan.pdf', PDF.length],
      ['f4', 'room.png', PNG.length],
    ]);
    expect(kept?.answers?.find((a) => a.id === 'f4')?.value).toBe('plan.pdf, room.png');
    await Bun.sleep(5);
    expect(mails.map((m) => m.to).sort()).toEqual(['a@example.com', 'b@example.com', 'chef@example.com', 'owner@example.com']);
    expect(mails[0]?.text).toContain('2 files were sent with it');

    // The owner gets a file, as a download; nobody else does.
    const editor = await startEditor(store, { listen: false });
    try {
      const id = kept?.files?.[0]?.id ?? '';
      const got = await editor.fetch(new Request(`http://127.0.0.1:4321/api/messages/file?id=${id}`, { headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token } }));
      expect(got.status).toBe(200);
      expect(got.headers.get('content-disposition')).toStartWith('attachment;');
      expect(got.headers.get('content-type')).toBe('application/octet-stream');
      expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF);
      const stranger = await editor.fetch(new Request(`http://127.0.0.1:4321/api/messages/file?id=${id}`, { headers: { host: '127.0.0.1:4321' } }));
      expect(stranger.status).not.toBe(200);
    } finally {
      editor.stop();
    }

    // Deleted with the message.
    await store.deleteMessage(kept?.id ?? '');
    const db = new Database(join(dir, 'site.db'));
    expect(db.query('SELECT COUNT(*) AS n FROM message_files').get()).toEqual({ n: 0 });
    db.close();
  });

  test('a body too large for words alone is refused unless it carries files', async () => {
    const service = startForms(store, { listen: false, log: () => {} });
    const big = 'x'.repeat(20 * 1024);
    const words = await service.fetch(new Request('http://x/send', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded' }, body: `back=/&form=b&message=${big}` }));
    expect(words.status).toBe(413);
    const data = new FormData();
    data.append('message', big);
    const many = await service.fetch(new Request('http://x/send', { method: 'POST', headers: { origin: SITE }, body: data }));
    expect(many.status).toBe(413);
  });
});
