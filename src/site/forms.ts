/**
 * The site's form service (ADR 0019). The site stays static files; this small
 * server is the one place a visitor's words are sent to. It takes a message
 * from a form on a published page, keeps it with the consent the visitor
 * ticked, tells the owner by email, and sends the visitor back to the page,
 * where the stylesheet shows that it was sent. No script anywhere.
 *
 * It answers only what a form of this site sends: a form that is not on a
 * published page, a page of another site, or a robot that fills the hidden
 * field gets nothing kept.
 *
 * Each form is built on the Forms screen (ADR 0049); what a visitor sends is
 * checked field by field as the form says, and kept field by field.
 *
 * It takes comments the same way (ADR 0040): one on a published entry of a
 * type that takes them is kept until the owner approves it.
 */
import {
  answersText,
  type Block,
  buyerCurrency,
  convert,
  minorDigits,
  CURRENCY_COOKIE,
  normalizeShopSettings,
  type ShopCurrency,
  checkAnswers,
  type CheckAnswer,
  checkReasons,
  type ContentType,
  contentTypes,
  entryIn,
  entryPath,
  fileName,
  FORM_FILE_MAX_BYTES,
  FORM_FILES_MAX,
  type Form,
  formBlocks,
  formIn,
  hasPrices,
  looksLike,
  moneyText,
  pagePath,
  pricedDetail,
  prefixOf,
  type SentFile,
  type Site,
  SITE_PAGES,
  strictest,
  translatedSlug,
  typeIn,
} from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';
import { isEmail, type Mailer } from './mail.ts';
import { clientAddress } from './client-address.ts';
import { siteMailer } from './site-mail.ts';
import { localShared, type Shared } from './shared.ts';
import { isTalkPath, talk, type TalkDeps } from './conversations.ts';
import { CHECKER, type Store } from './store.ts';
import './languages.ts';

export interface FormsServer {
  url: string;
  port: number;
  fetch: (request: Request, ip?: string) => Promise<Response>;
  stop: () => void;
}

/** What a form's words may weigh, all together. */
const MAX_BYTES = 16 * 1024;
/** A form with file fields (ADR 0107 d5): the words, and at most three files of 10 MB for each of a few fields. */
export const MAX_SENT_BYTES = MAX_BYTES + 3 * FORM_FILES_MAX * FORM_FILE_MAX_BYTES + 64 * 1024;
/** The type a kept file is given back with, by its ending; anything else is plain bytes. */
const FILE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', avif: 'image/avif',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', rtf: 'application/rtf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
};
/** Messages one visitor may send in a window: enough for a person, too few for a flood. */
const PER_VISITOR = 5;
const WINDOW_MS = 10 * 60 * 1000;
const FORM_ID = /^[A-Za-z0-9_-]{1,60}$/;
/** A comment is a few paragraphs, not an article. */
export const MAX_COMMENT = 3000;

/** A visitor signed in who writes a comment (ADR 0120 d1): their account's id, name, address and member levels. */
export interface CommentWriter {
  id: string;
  name: string;
  email: string;
  levels: string[];
}

/** Whether this writer may comment under a type's entries: anyone may where the type lets anyone; otherwise only those signed in, or members of its levels. */
export function mayComment(type: Pick<ContentType, 'commentsBy' | 'commentLevels'>, writer: Pick<CommentWriter, 'levels'> | null): boolean {
  if (!type.commentsBy) return true;
  if (!writer) return false;
  return type.commentsBy === 'signed' || (type.commentLevels ?? []).some((level) => writer.levels.includes(level));
}

/** The form each form block on a published page names, by the block's id: a page, an entry, a type's page or a section. */
async function publishedForms(store: Store): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const walk = (blocks: Block[]): void => {
    for (const { block, form } of formBlocks(blocks)) found.set(block.id, form);
  };
  for (const page of await store.published()) walk(page.blocks);
  for (const type of contentTypes(await store.site())) {
    for (const entry of await store.publishedEntries(type.id)) walk(entry.blocks);
    walk((await store.publishedTemplate(type.id)) ?? []);
  }
  // A form on a page of the site the owner designed, around the cart or the account (ADR 0089 d5).
  for (const id of SITE_PAGES) walk((await store.publishedSitePage(id)) ?? []);
  // A form in a section is on every page that shows it (ADR 0033), in each language.
  for (const section of await store.publishedSections()) {
    walk(section.blocks);
    for (const translation of Object.values(section.translations ?? {})) walk(translation.blocks ?? []);
  }
  return found;
}

/** The language of the page a form was sent from, by its address: what the consent was shown in. */
function languageAt(site: Site, back: string): string {
  const first = back.split('/')[1] ?? '';
  return site.languages.find((l) => prefixOf(l) === first) ?? site.language;
}

export function startForms(
  store: Store,
  options: {
    port?: number;
    listen?: boolean;
    hostname?: string;
    mailer?: Mailer | null;
    /** The platform's own way to send, used when neither the environment nor Settings → E-mail names a server: Cloudflare's Email Service. */
    platformMailer?: Mailer | null;
    to?: string;
    from?: string;
    log?: (line: string) => void;
    shared?: Shared;
    /** Asks the extensions that answer a question, and waits for them (ADR 0062 d3). */
    ask?: (question: 'comment.check', input: Record<string, unknown>) => Promise<CheckAnswer[]>;
    /** The questions already answered that ask the same as a new one (ADR 0120 d7), by the extensions that answer it. */
    similar?: TalkDeps['similar'];
    /** A page of the site drawn here, in its frame (the questions found before posting one); null while nothing is published. */
    page?: TalkDeps['page'];
    /** The visitor signed in on a request, while visitor accounts are on (ADR 0120 d1); absent where nobody signs in. */
    visitor?: (request: Request) => Promise<CommentWriter | null>;
  } = {},
): FormsServer {
  const log = options.log ?? ((line: string) => console.error(line));
  // What a visitor sent is counted where the site's processes share it (ADR 0044 d4).
  const shared = options.shared ?? localShared();
  const tooMany = async (ip: string): Promise<boolean> => (await shared.hit(`sent:${ip}`, WINDOW_MS)) > PER_VISITOR;

  async function handle(request: Request, ip = ''): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') return new Response('uhlaka forms\n', { headers: { 'content-type': 'text/plain' } });
    if (url.pathname !== '/send' && url.pathname !== '/comment' && !isTalkPath(url.pathname)) return new Response('not found\n', { status: 404 });
    if (request.method !== 'POST') return new Response('a form is sent with POST\n', { status: 405, headers: { allow: 'POST' } });
    const multipart = (request.headers.get('content-type') ?? '').toLowerCase().startsWith('multipart/form-data');
    // Files come only to /send, in a form that has a file field (ADR 0107 d5); everything else is a few words.
    const most = multipart && url.pathname === '/send' ? MAX_SENT_BYTES : MAX_BYTES;
    if (Number(request.headers.get('content-length') ?? 0) > most) return new Response('too large\n', { status: 413 });

    const site = await store.site();
    // A browser says which page a form came from. One from another site is not this site's visitor.
    const origin = request.headers.get('origin');
    if (site.url && origin && origin !== 'null' && origin !== new URL(site.url).origin) return new Response('not a form of this site\n', { status: 403 });
    // Back to the page the visitor wrote on: at the site's address, or, while it has none, where the browser says the page was,
    // so a visitor is never left on a page of plain words, without a title or a language (ADR 0132).
    const home = site.url ? new URL(site.url).origin : origin && origin !== 'null' && /^https?:\/\/[^/]+$/.test(origin) ? origin : '';

    const fields = new URLSearchParams();
    const sent = new Map<string, File[]>();
    if (multipart) {
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > most) return new Response('too large\n', { status: 413 });
      let data: FormData;
      try {
        data = await new Response(bytes, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
      } catch {
        return new Response('not a form\n', { status: 400 });
      }
      let words = 0;
      for (const [name, value] of data.entries()) {
        if (typeof value === 'string') {
          words += name.length + value.length;
          fields.append(name, value);
        } else {
          const file = value as File;
          if (file.size > 0 || file.name) sent.set(name, [...(sent.get(name) ?? []), file]);
        }
      }
      if (words > MAX_BYTES) return new Response('too large\n', { status: 413 });
    } else {
      const text = await request.text();
      if (text.length > MAX_BYTES) return new Response('too large\n', { status: 413 });
      for (const [name, value] of new URLSearchParams(text)) fields.append(name, value);
    }
    const field = (name: string): string => (fields.get(name) ?? '').trim();
    const back = /^\/(?!\/)[^\s\\#?]*$/.test(field('back')) ? field('back') : '/';
    if (url.pathname === '/comment') return comment(fields, site, home, back, ip, request);
    // What else a visitor does in a conversation (ADR 0120 d2–d6): only where visitors sign in.
    if (isTalkPath(url.pathname)) {
      return talk(store, url.pathname, fields, site, home, back, ip, request, {
        visitor: options.visitor ?? (async () => null),
        tooMany: async (key) => tooMany(key),
        tell: (id, mail) => tell(id, mail),
        ...(options.ask ? { ask: options.ask } : {}),
        ...(options.similar ? { similar: options.similar } : {}),
        ...(options.page ? { page: options.page } : {}),
      });
    }
    const form = FORM_ID.test(field('form')) ? field('form') : '';
    let then = '';
    const answer = (ok: boolean): Response => (ok && then && home ? new Response(null, { status: 303, headers: { location: `${home}${then}` } }) : sentBack(home, back, `f-${form}`, ok));

    // The hidden field: a person never fills it. The robot is told it worked, and nothing is kept.
    if (field('website')) return answer(true);
    const name = form ? (await publishedForms(store)).get(form) : undefined;
    const kept = name ? (await store.forms()).find((f) => f.name === name) : undefined;
    if (!kept || field('consent') !== 'yes') return answer(false);
    // Each field as the form says (ADR 0049 d4): one that fails is not kept. A hidden field's answer is dropped (ADR 0107 d5).
    const mainCode = site.business?.currency || 'RON';
    const smallestOf = (code: string): number => (minorDigits(code) === 0 ? 100 : 1);
    const checked = checkAnswers(kept, (n) => fields.getAll(n), (n): SentFile[] => (sent.get(n) ?? []).map((f) => ({ name: f.name, size: f.size })), undefined, { main: smallestOf(mainCode), counted: smallestOf(mainCode) });
    if (!('answers' in checked)) return answer(false);
    // A file is what its name says, by its first bytes, or the message is not kept.
    const files: { field: string; name: string; type: string; bytes: Uint8Array }[] = [];
    for (const f of kept.fields) {
      if (f.kind !== 'file' || !checked.answers.find((a) => a.id === f.id && a.value)) continue;
      for (const file of (sent.get(f.id) ?? []).filter((one) => one.size > 0)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const name = fileName(file.name);
        if (!looksLike(name, bytes.subarray(0, 16))) return answer(false);
        files.push({ field: f.id, name, type: FILE_TYPES[name.toLowerCase().split('.').pop() ?? ''] ?? 'application/octet-stream', bytes });
      }
    }
    if (await tooMany(ip || 'unknown')) return answer(false);

    const answers = [...checked.answers];
    // The name and the address to answer, when the form asks for them: the field so called, or the first of its kind.
    const pick = (id: string, kind: string): string =>
      (answers.find((a) => a.id === id && a.value) ?? answers.find((a) => kept.fields.find((f) => f.id === a.id)?.kind === kind && a.value))?.value ?? '';
    const from = pick('name', 'text');
    const email = pick('email', 'email');
    // A form with prices (ADR 0143 d2): the total the server counted is one more line; a paid one with something to pay makes an order (d3).
    let paying = '';
    if (hasPrices(kept)) {
      const said = wordsFor(site.language);
      const main = site.business?.currency || 'RON';
      // In the buyer's currency (ADR 0151 d6): the one the shop's switcher keeps, each price converted to the cent, as the page added them.
      const shop = normalizeShopSettings(await store.shopSettings());
      const cookie = (request.headers.get('cookie') ?? '').split(';').map((x) => x.trim().split('=')).find(([k]) => k === CURRENCY_COOKIE)?.[1] ?? '';
      const code = shop.on && shop.currencies.length ? buyerCurrency(main, shop.currencies, languageAt(site, back), cookie) : main;
      const other: ShopCurrency | null = code === main ? null : (shop.currencies.find((c) => c.code === code) ?? null);
      const inOther = other
        ? checkAnswers(kept, (n) => fields.getAll(n), (n): SentFile[] => (sent.get(n) ?? []).map((f) => ({ name: f.name, size: f.size })), (cents) => convert(cents, { ...other, rounding: 'none' }), { main: smallestOf(main), counted: smallestOf(other.code) })
        : null;
      const total = other && inOther && 'total' in inOther ? inOther.total : checked.total;
      // Each percentage is a line of its own (ADR 0153 d4), kept beside the total under a name no field can take.
      const lines = other && inOther && 'lines' in inOther ? inOther.lines : checked.lines;
      lines.forEach((l, i) => answers.push({ id: `total:${i + 1}`, label: `${l.label} (${l.percent > 0 ? '+' : ''}${l.percent}%)`, value: `${l.amount > 0 ? '+' : ''}${moneyText(l.amount, other ? other.code : main, site.language)}` }));
      answers.push({ id: 'total', label: said.formTotal, value: other ? `${moneyText(total, other.code, site.language)} (${moneyText(checked.total, main, site.language)})` : moneyText(checked.total, main, site.language) });
      if (kept.pay && checked.total > 0 && email) {
        try {
          const { shopGate } = await import('../parts/shop/gate.ts');
          const visitor = options.visitor ? await options.visitor(request).catch(() => null) : null;
          const made = await shopGate(store).formOrder({
            title: kept.title,
            total,
            ...(other ? { currency: other.code } : {}),
            detail: pricedDetail(kept, checked.answers),
            ...(kept.rate !== undefined ? { rate: kept.rate } : {}),
            name: from,
            email,
            phone: pick('phone', 'phone'),
            visitor: visitor?.id ?? '',
            language: languageAt(site, back),
          });
          answers.push({ id: 'order', label: said.formOrder, value: `#${made.number}` });
          paying = made.link;
        } catch (error) {
          log(`A paid form's message was kept, but no order was made for it: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    const body = answersText(answers);
    const consent = formIn(kept, languageAt(site, back)).consent;
    await store.forgetOldMessages();
    const message = await store.addMessage({ form: kept.name, page: back, name: from, email, body, consent, answers, files });
    const who = from ? (email ? `${from} <${email}>` : from) : email || 'A visitor';
    const attached = files.length ? `\n\n${files.length === 1 ? 'One file was sent with it' : `${files.length} files were sent with it`}, kept with the message under Messages in the admin: ${files.map((f) => f.name).join(', ')}.` : '';
    await tell(
      message.id,
      { ...(email ? { replyTo: email } : {}), subject: `${site.name}: ${kept.title}${from ? `, from ${from}` : ''}`, text: `${who} wrote, through the form "${kept.title}" on ${site.url}${back}:\n\n${body}${attached}\n` },
      kept.to,
    );
    // A paid form takes the visitor to the order's page, to choose how to pay (ADR 0143 d3).
    if (paying) return new Response(null, { status: 303, headers: { location: paying } });
    then = await thenPath(site, kept, languageAt(site, back));
    return answer(true);
  }

  /** Back to the page the visitor wrote on, where the stylesheet shows whether it was sent. */
  function sentBack(home: string, back: string, note: string, ok: boolean): Response {
    if (!home) return new Response(ok ? 'Sent.\n' : 'Not sent.\n', { status: ok ? 200 : 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    return new Response(null, { status: 303, headers: { location: `${home}${back}#${note}-${ok ? 'sent' : 'failed'}` } });
  }

  /**
   * Tells the owner by email, and the form's other addresses (ADR 0107 d5), when the site has a way to send one. What was sent is kept either way.
   * Sent the way the site sends all its mail: the environment's server, else the one in Settings → E-mail, else the platform's;
   * to `UHLAKA_MAIL_TO`, else to each owner of the site.
   */
  async function tell(id: string, mail: { replyTo?: string; subject: string; text: string }, more: string[] = []): Promise<void> {
    const failed = (to: string) => (error: unknown) => log(`What was sent (${id}) was kept, but the email about it was not sent: ${error instanceof Error ? error.message : String(error)}${to ? ` (to ${to})` : ''}`);
    try {
      const sending = await siteMailer(store, { mailer: options.mailer ?? null, from: options.from || options.to, platform: options.platformMailer ?? null });
      if (!sending) return;
      const owners = options.to ? [options.to] : (await store.users()).filter((user) => user.role === 'owner' && user.active && user.email).map((user) => user.email as string);
      // Started, not waited for: the visitor's answer does not wait for a mail server.
      for (const to of [...new Set([...owners, ...more])]) sending.mailer({ from: sending.from, to, ...mail }).catch(failed(to));
    } catch (error) {
      failed('')(error);
    }
  }

  /** The page a form sends the visitor to once sent (ADR 0107 d5), in the language they wrote in; empty when it shows its thank-you words. */
  async function thenPath(site: Site, form: Form, language: string): Promise<string> {
    if (form.then === undefined) return '';
    const page = (await store.published()).find((p) => p.slug === form.then);
    if (!page) return '';
    if (language === site.language) return pagePath(page.slug);
    const slug = translatedSlug(site, page, language);
    return pagePath(slug);
  }

  /** A comment on an entry (ADR 0040): kept only for a published entry of a type that takes comments, and shown once approved. */
  async function comment(fields: URLSearchParams, site: Site, home: string, back: string, ip: string, request: Request): Promise<Response> {
    const field = (name: string): string => (fields.get(name) ?? '').trim();
    const type = contentTypes(site).find((t) => t.id === field('type') && t.comments);
    const slug = field('entry');
    const main = type && slug ? (await store.publishedEntries(type.id)).find((post) => post.slug === slug) : undefined;
    // Written under the entry in another language: kept with that language, and found there (ADR 0054 d6).
    const language = site.languages.includes(field('language')) && main?.translations?.[field('language')] ? field('language') : '';
    const entry = type && main && language ? entryIn(site, type, main, language) : main;
    // Back to the entry itself, wherever the form said it was.
    const at = type && entry ? entryPath(typeIn(site, type, language || site.language), entry.slug) : back;
    const answer = (ok: boolean): Response => sentBack(home, at, 'comment', ok);
    if (field('website')) return answer(true);
    // Who writes (ADR 0120 d1): the visitor signed in, under their account's name, or anyone who gives a name and an address where the type lets them.
    const writer = options.visitor ? await options.visitor(request).catch(() => null) : null;
    if (type && !mayComment(type, writer)) return answer(false);
    const name = writer ? writer.name || writer.email.split('@')[0] || '' : field('name');
    const email = writer ? writer.email : field('email');
    const body = field('comment');
    if (!type || !entry || !name || name.length > 120 || !isEmail(email) || !body || body.length > MAX_COMMENT || field('consent') !== 'yes') return answer(false);
    // A reply answers a comment shown under the same entry, which answers none itself: one level deep.
    const parentId = field('parent');
    const parent = parentId ? await store.comment(parentId) : null;
    if (parentId && (!parent || !parent.approved || parent.parent || parent.type !== type.id || parent.entry !== slug || (parent.language ?? '') !== language)) return answer(false);
    // A conversation a moderator closed takes no more (ADR 0120 d9).
    if ((await store.conversation(type.id, slug))?.closed) return answer(false);
    if (await tooMany(ip || 'unknown')) return answer(false);

    await store.forgetOldMessages();
    // Checked first by the extensions that answer it (ADR 0062 d3), never with the writer's address: the strictest answer wins.
    const answers = options.ask ? await options.ask('comment.check', { name, words: body, language: language || site.language, entry: at, title: entry.title }) : [];
    const said = strictest(answers);
    // The owner may want more than one approved post before a visitor's are shown at once (ADR 0120 d9).
    const judged = !said && writer && (site.conversationTrust ?? 1) > 1 && (await store.visitorApprovedCount(writer.id)) < (site.conversationTrust ?? 1) ? 'hold' : said;
    const kept = await store.addComment(
      { type: type.id, entry: slug, name, email, body, consent: wordsFor(language || site.language)[writer ? 'commentConsentSigned' : 'commentConsent'], ...(language ? { language } : {}), ...(parent ? { parent: parent.id } : {}), ...(writer ? { visitor: writer.id } : {}) },
      new Date(),
      judged,
    );
    // Why an extension held it or took it for spam (ADR 0120 d7): shown to the moderator, as a report is.
    const why = checkReasons(answers, said);
    if (why.length) await store.reportComment(kept.id, CHECKER, why.join(' · '));
    // Spam is kept apart and not told: the owner finds it under Spam.
    if (kept.spam) return answer(true);
    const state = kept.approved ? (judged === 'approve' ? 'It is shown already: an extension that checks comments approved it.' : 'It is shown already: an earlier comment from this address was approved.') : `It waits for your approval, under Conversations in the admin.${why.length ? `\n${why.join('\n')}` : ''}`;
    const what = parent ? `answered ${parent.name}'s comment` : 'commented';
    await tell(kept.id, { replyTo: email, subject: `${site.name}: ${parent ? 'a reply' : 'a comment'} from ${name}`, text: `${name} <${email}> ${what} on "${entry.title}", ${site.url}${at}:\n\n${body}\n\n${state}\n` });
    return answer(true);
  }

  let port = options.port ?? 4322;
  const server =
    options.listen === false
      ? null
      : Bun.serve({
          hostname: options.hostname ?? '127.0.0.1',
          port,
          maxRequestBodySize: MAX_SENT_BYTES,
          fetch: (request, srv) => handle(request, clientAddress(request, srv.requestIP(request)?.address ?? '')),
        });
  if (server?.port) port = server.port;
  return { url: `http://${options.hostname ?? '127.0.0.1'}:${port}`, port, fetch: handle, stop: () => server?.stop(true) };
}
