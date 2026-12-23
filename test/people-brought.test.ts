/** A list of people brought from another service, each written to once until they agree (ADR 0159). */
import { describe, expect, test } from 'bun:test';
import { EXTENSION_FORMAT, extensionAsks, parseExtension, readPeople } from '../src/core/index.ts';
import { ADDRESSES } from '../src/site/extension-addresses.ts';
import { startEditor } from '../src/site/server.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

describe('the file of another service', () => {
  test("Mailchimp's: names joined, when they confirmed; its files of those who left bring nobody", () => {
    const text = '"Email Address","First Name","Last Name",OPTIN_TIME,CONFIRM_TIME,TAGS\nAna@Example.com,Ana,Pop,"2024-01-02 10:00:00","2024-01-02 10:05:00","""a"""\nbad,,,,,\nana@example.com,,,,,\n';
    expect(readPeople(text, 'subscribed_email_audience_export_1.csv')).toEqual({ people: [{ email: 'ana@example.com', name: 'Ana Pop', since: '2024-01-02 10:05:00', language: '' }], left: 0, unread: 1, twice: 1 });
    expect(readPeople(text, 'unsubscribed_email_audience_export_1.csv')).toMatchObject({ people: [], left: 2 });
    expect(readPeople(text, 'cleaned_email_audience_export_1.csv').people).toEqual([]);
  });

  test("Ghost's, and others' columns that say who left; one who left on any line stays out", () => {
    expect(readPeople('id,email,name,subscribed_to_emails,created_at\n1,a@x.ro,A,true,2023-05-01T00:00:00.000Z\n2,b@x.ro,B,false,2023-05-01T00:00:00.000Z\n')).toMatchObject({ people: [{ email: 'a@x.ro', since: '2023-05-01T00:00:00.000Z' }], left: 1 });
    const said = readPeople('E-mail;Status\na@x.ro;Active\nb@x.ro;Unsubscribed\nc@x.ro;bounced\nd@x.ro;Unconfirmed\ne@x.ro;subscribed\ne@x.ro;unsubscribed\n');
    expect(said.people.map((p) => p.email)).toEqual(['a@x.ro']);
    expect(said.left).toBe(4);
    expect(readPeople('email,unsubscribed_at\na@x.ro,\nb@x.ro,2024-01-01\n').people.map((p) => p.email)).toEqual(['a@x.ro']);
  });

  test('a bare list of addresses; a file without any is refused', () => {
    expect(readPeople('a@x.ro\nb@x.ro\n').people.map((p) => p.email)).toEqual(['a@x.ro', 'b@x.ro']);
    expect(() => readPeople('name,price\nMug,3\n')).toThrow('no e-mail');
  });
});

const CODE = `export const actions = {
  bring: async ({ people, file }, host) => {
    for (const p of people) await host.collections.insert('kept', { email: p.email, file });
    return { added: people.length };
  },
  send: async (input, host) => {
    try {
      await host.mail.send(input.query.to, 'ask', input.query.link ? { link: input.query.link } : {});
      return 'sent';
    } catch (error) {
      return error.message;
    }
  },
  forget: async (input, host) => { await host.mail.forget(input.query.to); return 'forgotten'; },
  agree: async (input) => 'page ' + JSON.stringify(input.query),
};`;
const manifest = {
  name: 'letters',
  displayName: 'Letters',
  version: '1.0.0',
  uses: ['mail'],
  collections: [{ name: 'kept', label: 'Kept', fields: [{ key: 'email', label: 'E-mail', kind: 'text' }, { key: 'file', label: 'File', kind: 'text' }] }],
  actions: [
    { name: 'bring', label: 'Bring a list', uses: ['mail'], writes: ['kept'], ask: [{ key: 'people', label: 'The list', kind: 'people' }] },
    { name: 'send', label: 'Send', uses: ['mail'] },
    { name: 'forget', label: 'Forget', uses: ['mail'] },
    { name: 'agree', label: 'Agree' },
  ],
  routes: [
    { path: 'send', action: 'send', methods: ['GET'] },
    { path: 'forget', action: 'forget', methods: ['GET'] },
    { path: 'agree', action: 'agree', methods: ['GET', 'POST'] },
  ],
  mails: [{ name: 'ask', subject: 'Still?', text: 'Open {link}' }],
  views: [{ spec: 'uhlaka.view/1', id: 'bring', title: 'Bring a list', place: 'people', type: 'form', action: 'bring' }],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

test('the manifest: the owner is told of it, and it is asked for only by a form, by an action that writes', () => {
  const parsed = parseExtension(JSON.parse(PACKAGE));
  expect(parsed.problems).toEqual([]);
  expect(extensionAsks(parsed.pkg!.manifest).people).toBe(true);
  const problems = (change: object): string => parseExtension({ format: EXTENSION_FORMAT, manifest: { ...manifest, ...change }, code: CODE }).problems.join('\n');
  expect(problems({ actions: [{ ...manifest.actions[0], uses: [] }, ...manifest.actions.slice(1)] })).toContain('takes a list of people');
  expect(problems({ views: [{ spec: 'uhlaka.view/1', id: 'kept', title: 'Kept', place: 'people', type: 'list', collection: 'kept', actions: [{ label: 'Bring', action: 'bring', prompt: ['people'] }] }] })).toContain('only a form asks for');
});

test('an address brought gets one message, ever, until the button on the page it leads to is pressed', async () => {
  const store = await Store.open(':memory:');
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Studio', url: '', language: 'en', languages: ['ro'] });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  const editor = await startEditor(store, { listen: false });
  const admin = async (path: string, body: unknown) => editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method: 'POST', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const { extensionHost } = await import('../src/site/extensions.ts');
  const host = extensionHost(store);
  await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
  await host.enable('letters', true);
  host.close();
  const sent: Mail[] = [];
  const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (m: Mail) => void sent.push(m), from: 'site@example.com' });
  const visit = async (path: string, method = 'GET') => (await runtime.fetch(new Request(`https://example.com${path}`, { method, ...(method === 'POST' ? { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 's=1' } : {}) }))).text();
  const send = (to: string, link = '/_/x/letters/agree?s=1') => visit(`/_/x/letters/send?to=${encodeURIComponent(to)}&link=${encodeURIComponent(link)}`);
  const bring = (people: object[], agreed: unknown = true) => admin('/api/extensions/letters/run/bring', { people, file: 'list.csv', agreed });
  try {
    expect((await bring([{ email: 'ana@example.com' }], false)).status).toBe(400);
    expect((await bring(Array.from({ length: 501 }, (_, i) => ({ email: `p${i}@example.com` })))).status).toBe(400);
    expect(await (await bring([{ email: 'Ana@example.com', language: 'ro-RO' }, { email: 'dan@example.com' }, { email: 'no' }])).json()).toEqual({ added: 2, skipped: 1 });
    expect((await store.extensionRowBy('letters', ADDRESSES, 'address', 'ana@example.com'))!.language).toBe('ro');

    // Nothing is spent on a message whose link would lead nowhere.
    expect(await send('ana@example.com')).toContain("the site's own address is not set");
    await store.setSite({ ...(await store.site()), url: 'https://example.com' });
    expect(await send('ana@example.com', '/shop/')).toContain("own pages");
    expect(await send('ana@example.com')).toBe('sent');
    expect(await send('ana@example.com')).toContain('written to once');
    await runtime.chores(new Date(Date.now() + 1000));
    expect(sent).toHaveLength(1);
    const link = /https:\/\/example\.com(\S+)/.exec(sent[0]!.text)![1]!;
    expect(link).toMatch(/^\/_\/x\/letters\/agree\?s=1&given=/);

    // Opened: nothing changes, and the extension never sees the secret. A wrong one agrees to nothing.
    expect(await visit(link)).toBe('page {"s":"1"}');
    await visit(`${link}x`, 'POST');
    expect(await send('ana@example.com')).toContain('written to once');
    // Pressed: an address like any other.
    await visit(link, 'POST');
    expect(await send('ana@example.com')).toBe('sent');
    expect(await store.extensionRowBy('letters', ADDRESSES, 'address', 'ana@example.com')).not.toHaveProperty('brought');

    // Forgotten without agreeing: only a hash stays, and the same list does not bring them again.
    expect(await send('dan@example.com')).toBe('sent');
    await visit('/_/x/letters/forget?to=dan@example.com');
    expect(JSON.stringify(await store.extensionRows('letters', ADDRESSES))).not.toContain('dan@');
    expect(await (await bring([{ email: 'dan@example.com' }])).json()).toEqual({ added: 0, skipped: 1 });
    expect(await send('dan@example.com')).toContain('only when a visitor gave it');
  } finally {
    await runtime.stop();
    await store.close();
  }
});
