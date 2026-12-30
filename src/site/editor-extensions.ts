/**
 * The admin's calls for what extends a site: extensions and the order they
 * run in, proposals (ADR 0166), statistics, e-mail and fonts. Part of
 * `startEditor`, moved here with its text unchanged; it takes what it shares
 * with the other parts from `parts`.
 */
import { isEmail, smtpMailer } from './mail.ts';
import { defaultTemplate as defaultMail, extensionMailKey, mailAddress, normalizeMailSettings, normalizeTemplates, ORDER_TEMPLATES, siteMailer, type Template, TEMPLATES } from './site-mail.ts';
import { zoneFor } from './stats.ts';
import { takeWords, cleanRow, ownerRowChecked, EXTENSION_PACKAGE_MAX_BYTES, extensionWord, isObject, languageOf, normalizeBlocks, shownRow, uniqueFields, str, normalizePage, fontSlug, cleanPerson, PEOPLE_AT_ONCE, type PersonBrought } from '../core/index.ts';
import { languages } from './languages.ts';
import { inProposal, type Proposal, ProposalProblem, proposalNow, proposals, type Proposer } from './proposals.ts';
import { changes } from './same-origin.ts';
import { shown } from './accounts.ts';
import { ownerOnly } from './rights.ts';
import { bringAddress } from './extension-addresses.ts';
import { downloadGoogle, FONT_FILE_MAX_BYTES, GOOGLE_FAMILIES, googleFamily, isWoff2 } from './google-fonts.ts';
import { SHIPPED_STATS } from './shipped.ts';
import { STATS, type User, writesAll } from './store.ts';
import { reportsOf, rowWrites } from '../view/index.ts';
import { newer } from './update.ts';
import { catalog } from './catalog.ts';
import { cleanTrustedKeys, fingerprint } from './signature.ts';
import { text, json } from './editor-common.ts';
import type { EditorCore } from './editor-common.ts';
import type { EditorContentParts } from './editor-content.ts';
import type { EditorImportParts } from './editor-import.ts';

export function editorExtensionParts(parts: EditorCore & EditorContentParts & EditorImportParts) {
  const { catalogFor, eachLanguage, extensions, extensionsFor, listed, lists, nameOf, options, proposalLink, proposed, shop, siteStore, store } = parts;

  /** Extensions (ADR 0026): installing them is the owner's; what they offer in the editor is everyone's. */
  async function extensionsApi(request: Request, url: URL, me: User): Promise<Response> {
    const owner = me.role === 'owner';
    const [, , , name = '', part = '', what = ''] = url.pathname.split('/');
    const refused = json({ error: 'only the owner may do this' }, 403);
    if (!name) return request.method === 'GET' ? json({ extensions: await extensionsFor(me) }) : json({ error: 'not found' }, 404);
    // The list of extensions (ADR 0096 d3): what it offers, and a file fetched from it, shown and installed as one chosen by hand.
    if (name === 'catalog') {
      if (!owner) return refused;
      if (!part && request.method === 'GET') return json(await catalogFor());
      if (request.method !== 'POST' || (what !== 'offer' && what !== 'install')) return json({ error: 'not found' }, 404);
      const { text } = await listed.file(part);
      if (what === 'offer') return json({ offer: await extensions.offer(text) });
      await extensions.install(text, url.searchParams.get('sha256') ?? '');
      return json({ extensions: await extensionsFor(me), ...(await catalogFor()) });
    }
    if (name === 'keys' && owner) {
      // The keys the owner trusted (ADR 0096 d2): listed, and one removed.
      const keys = cleanTrustedKeys(await store.extensionKeys());
      if (request.method === 'DELETE') await store.setExtensionKeys(keys.filter((k) => k.publicKey !== url.searchParams.get('key')));
      else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      return json({ keys: cleanTrustedKeys(await store.extensionKeys()).map((k) => ({ ...k, fingerprint: fingerprint(k.publicKey) })) });
    }
    if (name === 'offer' || name === 'install') {
      if (!owner) return refused;
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      if (Number(request.headers.get('content-length') ?? 0) > EXTENSION_PACKAGE_MAX_BYTES) return json({ error: 'an extension is at most 14 MB' }, 413);
      const text = await request.text();
      if (name === 'offer') return json({ offer: await extensions.offer(text) });
      await extensions.install(text, url.searchParams.get('sha256') ?? '');
      return json({ extensions: await extensionsFor(me) });
    }
    const installed = await store.extension(name);
    if (!installed) return json({ error: `no extension "${name}" is installed` }, 404);
    if (part === 'run' && request.method === 'POST') {
      const action = installed.manifest.actions.find((a) => a.name === what);
      if (!action) return json({ error: `${installed.manifest.displayName} has no action "${what}"` }, 404);
      // An action on an order runs from the order, for whoever handles the orders (ADR 0076 d4.2), never from here.
      if (action.on === 'order') return json({ error: 'an action on an order is run from the order' }, 400);
      if (!action.on && !owner && !(me.role === 'editor' && reportsOf(installed.manifest).includes(action.name))) return refused;
      // An action on the library is given its pictures by the program only (ADR 0119), never what a caller sends.
      if (action.on === 'media') return json({ error: 'pictures are described from the media library' }, 400);
      const body = (await request.json()) as Record<string, unknown>;
      const site = await store.site();
      const given = isObject(body.ask) ? body.ask : {};
      const ask = Object.fromEntries(action.ask.map((a) => [a.key, str(given[a.key], 2000)]));
      if (action.on === 'block') {
        const [block] = normalizeBlocks([body.block]).blocks;
        if (!block) return json({ error: 'there is no block to give it' }, 400);
        const language = languageOf(site, String(body.slug ?? ''));
        const answer = (await extensions.run(name, action.name, { block, language, ask, site: { name: site.name, language: site.language, languages: site.languages } })) as Record<string, unknown> | null;
        // What comes back is a block like any other, cleaned by the same rules, in the same place.
        const [next] = normalizeBlocks([{ ...(isObject(answer?.block) ? answer.block : {}), id: block.id }]).blocks;
        if (!next) return json({ error: `${installed.manifest.displayName} did not give back a block` }, 400);
        // On a translation, only its words change (ADR 0034).
        return json({ block: body.fixed === true ? takeWords([block], [next])[0] : next });
      }
      if (action.on === 'page') {
        const { page } = normalizePage(body.page);
        const language = languageOf(site, page.slug);
        const answer = (await extensions.run(name, action.name, { page, language, ask, site: { name: site.name, language: site.language, languages: site.languages } })) as Record<string, unknown> | null;
        if (!isObject(answer?.page)) return json({ error: `${installed.manifest.displayName} did not give back a page` }, 400);
        const next = normalizePage({ ...answer.page }).page;
        return json({ page: body.fixed === true ? { ...next, slug: page.slug, blocks: takeWords(page.blocks, next.blocks) } : next });
      }
      if (action.ask.some((a) => a.kind === 'people')) {
        // A list from another service (ADR 0159 d2): the program keeps the addresses, and the action is given those that may be asked.
        if (body.agreed !== true) return json({ error: 'say that these people agreed to receive this by e-mail' }, 400);
        const given = Array.isArray(body.people) ? body.people : [];
        if (given.length > PEOPLE_AT_ONCE) return json({ error: `at most ${PEOPLE_AT_ONCE} people at once` }, 400);
        const people: PersonBrought[] = [];
        for (const one of given) {
          const person = isObject(one) ? cleanPerson(one) : null;
          if (person && (await bringAddress(store, name, person.email, person.language))) people.push(person);
        }
        const answer = people.length ? await extensions.run(name, action.name, { people, file: str(body.file, 120), at: new Date().toISOString() }) : null;
        const added = isObject(answer) && Number.isInteger(answer.added) ? Math.max(0, Math.min(people.length, Number(answer.added))) : 0;
        return json({ added, skipped: given.length - added });
      }
      return json({ answer: (await extensions.run(name, action.name, body.input ?? null)) ?? null });
    }
    if (part === 'each' && request.method === 'POST') return eachLanguage(request, name, installed.manifest, what, owner);
    if (!owner) return refused;
    if (!part) {
      if (request.method === 'PUT') {
        const body = (await request.json()) as Record<string, unknown>;
        // The names the owner gave the types it brings, by trait (ADR 0089 d1).
        const given = isObject(body.types) ? body.types : {};
        const names = Object.fromEntries(installed.manifest.types.map((type) => {
          const one = isObject(given[type.trait]) ? given[type.trait] as Record<string, unknown> : {};
          return [type.trait, { name: str(one.name, 60), singular: str(one.singular, 60), path: str(one.path, 80) }];
        }));
        await extensions.enable(name, body.enabled === true, names);
      } else if (request.method === 'DELETE') await extensions.uninstall(name);
      else return json({ error: 'not found' }, 404);
      return json({ extensions: await extensionsFor(me) });
    }
    if (part !== 'rows') return json({ error: 'not found' }, 404);
    // A screen shows its collection: the owner reads and writes it through it, as its screens allow (ADR 0031).
    const may = rowWrites(installed.manifest.views, what);
    const of = installed.manifest.collections.find((c) => c.name === what);
    if (!may.read || !of) return json({ error: 'not found' }, 404);
    const rows = async () => json({ rows: (await store.extensionRows(name, of.name)).map((row) => shownRow(of, row)) });
    if (request.method === 'GET') return rows();
    if (request.method === 'DELETE') {
      if (!may.delete) return json({ error: 'no screen removes these rows' }, 403);
      await store.deleteExtensionRow(name, of.name, url.searchParams.get('id') ?? '');
      return rows();
    }
    if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
    const body = (await request.json()) as Record<string, unknown>;
    const id = typeof body.id === 'string' && body.id ? body.id : null;
    if (id ? !may.edit : !may.create) return json({ error: id ? 'no screen changes these rows' : 'no screen adds these rows' }, 403);
    const before = id ? await store.extensionRow(name, of.name, id) : null;
    if (id && !before) return json({ error: 'no such row' }, 404);
    const cleaned = cleanRow(of, body.row, before);
    // The address the owner chooses (ADR 0170): one the extension may call; a new host clears the row's secrets.
    const { row, problems: owned } = ownerRowChecked(installed.manifest, of.name, cleaned.row, before, isObject(body.row) ? body.row : {});
    const problems = [...cleaned.problems, ...owned];
    if (problems.length) return json({ error: problems.join('; ') }, 400);
    try {
      await store.saveExtensionRow(name, of.name, row, id, new Date(), uniqueFields(of));
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 409);
    }
    return rows();
  }

  /**
   * What extensions do on an order (ADR 0076 d4.2, d4.4), for whoever handles
   * the orders: the actions offered on it, run with the order as `orders`
   * lends it, and the files they put on it, downloaded.
   */
  async function orderExtensions(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response> {
    const settings = await shop.settings();
    if (!settings.on) return json({ error: 'the shop is off' }, 404);
    if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
    const what = url.pathname.slice('/api/shop/orders/'.length);
    const offered = async () => {
      const out: { extension: string; action: string; label: string }[] = [];
      for (const e of await store.extensions()) if (e.enabled) for (const a of e.manifest.actions) if (a.on === 'order') out.push({ extension: e.manifest.name, action: a.name, label: extensionWord(e.manifest, (url.searchParams.get('l') ?? '').slice(0, 20) || 'en', a.label) });
      return out;
    };
    const files = async (id: string) => (await store.orderFiles(id)).map(({ id, name, type, size, buyer, extension, createdAt }) => ({ id, name, type, size, buyer, extension, createdAt }));
    if (what === 'extensions' && request.method === 'GET') {
      const order = await shop.lent.get(url.searchParams.get('id') ?? '');
      if (!order) return json({ error: 'there is no such order' }, 404);
      return json({ actions: await offered(), files: await files(order.id) });
    }
    if (what === 'run' && request.method === 'POST') {
      const order = await shop.lent.get(String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      const chosen = (await offered()).find((o) => o.extension === body.extension && o.action === body.action);
      if (!chosen) return json({ error: 'no extension that is on offers that on an order' }, 404);
      let answer: unknown;
      try {
        answer = await extensions.run(chosen.extension, chosen.action, { order });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 502);
      }
      // What it says back is words for the person, nothing more.
      const said = typeof answer === 'string' ? answer : isObject(answer) && typeof answer.message === 'string' ? answer.message : '';
      return json({ said: str(said, 500), order: await shop.lent.get(order.id), files: await files(order.id) });
    }
    if (what === 'file' && request.method === 'GET') {
      const file = await store.extensionFile(url.searchParams.get('id') ?? '');
      if (!file) return json({ error: 'there is no such file' }, 404);
      return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
        headers: { 'content-type': file.type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
      });
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * Proposals (ADR 0166): the owner and the editors make them, work in them
   * and send them; the owner alone accepts one, refuses it or takes it back
   * (`ownerOnly`), and only here, never through the public API.
   */
  async function proposalsApi(request: Request, url: URL, me: User): Promise<Response> {
    const body = request.method === 'POST' || request.method === 'PUT' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const id = url.searchParams.get('id') ?? str(body.id, 60);
    const listed = async (more: Record<string, unknown> = {}) => json({ ...more, proposals: await Promise.all((await proposed.list({ userId: me.id })).map(async (one) => ({ ...one, by: await nameOf(one.userId) }))), waiting: await siteStore.proposalsWaiting() });
    try {
      switch (`${request.method} ${url.pathname}`) {
        case 'GET /api/proposals':
          return await listed();
        case 'POST /api/proposals':
          return await listed({ proposal: await proposed.start(body, { userId: me.id }) });
        case 'PUT /api/proposals':
          return await listed({ proposal: await proposed.describe(id, body, { userId: me.id }) });
        case 'DELETE /api/proposals':
          await proposed.drop(id, { userId: me.id, owner: me.role === 'owner' });
          return await listed();
        case 'POST /api/proposals/send':
          return await listed({ proposal: await proposed.send(id, body, { userId: me.id }) });
        case 'POST /api/proposals/link':
          await proposed.read(id, { userId: me.id });
          return json(await proposalLink(id));
        case 'POST /api/proposals/accept':
          return await listed({ proposal: await proposed.accept(id, body, me.id), ...(await lists()) });
        case 'POST /api/proposals/refuse':
          return await listed({ proposal: await proposed.refuse(id, body, me.id) });
        case 'POST /api/proposals/back':
          return await listed({ proposal: await proposed.takeBack(id, body, me.id), ...(await lists()) });
      }
    } catch (error) {
      if (error instanceof ProposalProblem) return json({ error: error.message, ...error.more }, error.status);
      throw error;
    }
    return json({ error: 'not found' }, 404);
  }

  /** Runs what a request asks inside a proposal: found, still worked on, and the asker's to reach. */
  async function insideProposal(id: string, me: User, who: Omit<Proposer, 'userId'>, run: () => Promise<Response>): Promise<Response> {
    if (!writesAll(me.role)) return json({ error: 'only the owner and the editors work in a proposal' }, 403);
    let proposal: Proposal;
    try {
      proposal = await proposed.working(id, { userId: me.id, ...who });
    } catch (error) {
      if (error instanceof ProposalProblem) return json({ error: error.message, proposal: null }, error.status);
      throw error;
    }
    return inProposal(siteStore, proposal, run);
  }

  /** Calls only the owner makes; inside a proposal an editor may write the settings and the style it holds, which change nothing yet. */
  const notTheirs = (method: string, path: string, me: User): boolean =>
    ownerOnly(method, path) && me.role !== 'owner' && !(proposalNow() && writesAll(me.role) && ['/api/site', '/api/style', '/api/theme'].includes(path));

  /**
   * The Statistics screen (ADR 0062 d8): the statistics are an extension the
   * program carries. Read by the owner and the editors, it says whether it is
   * installed and on, and offers the owner the packed one when it is not, or
   * when the program carries a newer one. The owner's browser gives the time
   * zone the days begin in (ADR 0053 d3).
   */
  async function statsApi(request: Request, url: URL, me: User): Promise<Response> {
    const owner = me.role === 'owner';
    if (url.pathname === '/api/stats/install') {
      if (!owner) return json({ error: 'only the owner may do this' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      await extensions.install(SHIPPED_STATS, url.searchParams.get('sha256') ?? '');
    } else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
    const zone = await zoneFor(store, url.searchParams.get('zone') ?? '', owner);
    const installed = await store.extension(STATS);
    const offer = owner ? await extensions.offer(SHIPPED_STATS) : null;
    return json({
      zone,
      installed: installed ? { version: installed.manifest.version, enabled: installed.enabled } : null,
      offer: offer && (!installed || newer(offer.manifest.version, installed.manifest.version)) ? offer : null,
      extensions: await extensionsFor(me),
    });
  }

  /**
   * Settings → E-mail (ADR 0064 d5): the site's mail server, the sender, a test
   * message, and the words of each message to visitors. UHLAKA_SMTP and
   * UHLAKA_MAIL_FROM are stronger, and the screen says so.
   */
  async function mailApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response> {
    const environment = { mailer: options.mailer ?? null, from: options.from, platform: options.platformMailer ?? null };
    const described = async () => {
      const { password, ...saved } = normalizeMailSettings(await store.mailSettings());
      return { settings: { ...saved, passwordSet: password !== '' }, fromEnvironment: { server: Boolean(options.mailer), from: Boolean(options.from) }, ready: (await siteMailer(store, environment)) !== null, ...(options.cloudflare ? { cloudflare: true } : {}), ...(options.platformMailer ? { platform: true } : {}) };
    };
    const route = `${request.method} ${url.pathname}`;
    if (route === 'GET /api/mail') return json(await described());
    if (route === 'PUT /api/mail') {
      const before = normalizeMailSettings(await store.mailSettings());
      // A password not given again is the one saved.
      const asked = normalizeMailSettings({ ...body, password: typeof body.password === 'string' && body.password ? body.password : before.password });
      if (!asked.host) asked.password = '';
      if (typeof body.from === 'string' && body.from.trim() && !isEmail(body.from.trim())) return json({ error: 'the sender is not an email address' }, 400);
      // Cloudflare closes port 25 (ADR 0116 d6): said before it is saved, not when the first message fails.
      if (options.cloudflare && asked.host && asked.port === 25) return json({ error: 'Cloudflare closes port 25: use 465 (TLS) or 587 (STARTTLS)' }, 400);
      try {
        smtpMailer(mailAddress(asked) || undefined);
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
      await store.setMailSettings(asked);
      return json(await described());
    }
    if (route === 'POST /api/mail/test') {
      const to = String(body.to ?? me.email ?? '').trim();
      if (!isEmail(to)) return json({ error: 'give the address the test is sent to' }, 400);
      const sending = await siteMailer(store, environment);
      if (!sending) return json({ error: 'no mail server and sender are set yet' }, 409);
      const site = await store.site();
      try {
        await sending.mailer({ from: sending.from, to, subject: `A test message from ${site.name}`, text: `This message was sent from Settings → E-mail of ${site.name}. Mail to visitors will go the same way.` });
        return json({ sent: true });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 502);
      }
    }
    if (url.pathname === '/api/mail/templates') {
      const site = await store.site();
      const all = [site.language, ...site.languages];
      const saved = normalizeTemplates(await store.mailTemplates());
      // The site's messages, then those the installed extensions declare (ADR 0064), each with the words it has by itself.
      // The shop's messages are offered only while it is on (ADR 0065 d10).
      const selling = (await shop.settings()).on;
      const program = new Map<string, { label: string; words: (language: string) => Template }>(
        TEMPLATES.filter((n) => selling || !ORDER_TEMPLATES.includes(n)).map((n) => [n, { label: '', words: (l: string) => defaultMail(n, l) }]),
      );
      for (const extension of await store.extensions()) {
        const manifest = extension.manifest;
        for (const mail of manifest.mails) {
          program.set(extensionMailKey(manifest.name, mail.name), {
            label: `${manifest.displayName}: ${extensionWord(manifest, site.language, mail.subject)}`,
            words: (l) => ({ subject: extensionWord(manifest, l, mail.subject), text: extensionWord(manifest, l, mail.text) }),
          });
        }
      }
      if (request.method === 'PUT') {
        const language = String(body.language ?? '');
        const name = String(body.name ?? '');
        const known = program.get(name);
        if (!all.includes(language) || !known) return json({ error: 'no such message' }, 400);
        const subject = String(body.subject ?? '').trim();
        const text = String(body.text ?? '');
        const own = { ...(saved[language] ?? {}) };
        // Left empty, or the same as the program's (or the extension's), it is theirs again.
        const theirs = known.words(language);
        if (!subject || !text.trim() || (subject === theirs.subject && text === theirs.text)) delete own[name];
        else own[name] = { subject, text };
        await store.setMailTemplates(normalizeTemplates({ ...saved, [language]: own }));
      } else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      const names = [...program.keys()];
      return json({
        languages: all,
        names,
        labels: Object.fromEntries([...program].filter(([, p]) => p.label).map(([n, p]) => [n, p.label])),
        defaults: Object.fromEntries(all.map((l) => [l, Object.fromEntries(names.map((n) => [n, (program.get(n) as { words: (l: string) => Template }).words(l)]))])),
        saved: normalizeTemplates(await store.mailTemplates()),
      });
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * The site's own fonts (ADR 0085 d6). `GET /api/fonts`: the ones it has;
   * `GET /api/fonts/google?q=`: families of the catalogue; `POST
   * /api/fonts/google`: a family downloaded once from Google; `POST
   * /api/fonts/own`: a `.woff2` the owner bought, its bytes the body;
   * `DELETE /api/fonts?name=`: one taken away.
   */
  async function fontsApi(request: Request, url: URL): Promise<Response> {
    const fonts = async () => json({ fonts: await store.siteFonts() });
    const path = url.pathname;
    if (path === '/api/fonts' && request.method === 'GET') return fonts();
    if (path === '/api/fonts' && request.method === 'DELETE') {
      await store.deleteSiteFont(url.searchParams.get('name') ?? '');
      return fonts();
    }
    if (path === '/api/fonts/google' && request.method === 'GET') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const found = GOOGLE_FAMILIES.filter((f) => !q || f.family.toLowerCase().includes(q)).sort((a, b) => Number(!a.family.toLowerCase().startsWith(q)) - Number(!b.family.toLowerCase().startsWith(q)));
      return json({ families: found.slice(0, 40).map(({ family, category, subsets }) => ({ family, category, subsets })), total: found.length });
    }
    if (path === '/api/fonts/google' && request.method === 'POST') {
      const asked = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const family = googleFamily(String(asked.family ?? ''));
      if (!family) return json({ error: 'no such family in the catalogue' }, 404);
      const got = await downloadGoogle(family, options.fontsFetch);
      const font = await store.addSiteFont(`google:${fontSlug(family.family)}`, family.family, got);
      return json({ font, fonts: (await store.siteFonts()) });
    }
    if (path === '/api/fonts/own' && request.method === 'POST') {
      if (Number(request.headers.get('content-length') ?? 0) > FONT_FILE_MAX_BYTES) return json({ error: `a font file is at most ${FONT_FILE_MAX_BYTES / 1024 / 1024} MB` }, 413);
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!isWoff2(bytes) || bytes.length > FONT_FILE_MAX_BYTES) return json({ error: 'not a font: a .woff2 file is asked for' }, 400);
      const label = (url.searchParams.get('label') ?? '').trim();
      const slug = fontSlug(label);
      if (!slug) return json({ error: 'give the font a name' }, 400);
      const weight = url.searchParams.get('weight') ?? '400';
      const style = url.searchParams.get('style') === 'italic' ? 'italic' : 'normal';
      const font = await store.addSiteFont(`own:${slug}`, label, [{ face: { weight, style, range: '' }, bytes }]);
      return json({ font, fonts: (await store.siteFonts()) });
    }
    return json({ error: 'not found' }, 404);
  }

  return { extensionsApi, orderExtensions, proposalsApi, insideProposal, notTheirs, statsApi, mailApi, fontsApi };
}

export type EditorExtensionParts = ReturnType<typeof editorExtensionParts>;
