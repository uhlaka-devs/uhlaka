/**
 * The admin's calls: who may make each (`refusedTo`, read from the table of
 * rights), the dispatcher `apiCalls` and the groups it sends to (the inbox,
 * media, one's own work, security, who sees what, content). Part of
 * `startEditor`, moved here with its text unchanged; it takes what it shares
 * with the other parts from `parts`.
 */
import { METRICS } from './metrics.ts';
import { backups } from './backup.ts';
import { isValkeyAddress, openShared, shownAddress, testValkey } from './shared.ts';
import { SECTION_KIND, extensionWord, isObject, UPLOAD_MAX_BYTES, normalizePage, normalizePost, POSTS_TYPE, SITE_PAGE_KIND, stockKey } from '../core/index.ts';
import { PREVIEW_PATH, previewToken } from './preview.ts';
import { outsideProposal, partOfProposal, proposalNow, proposals } from './proposals.ts';
import { changes } from './same-origin.ts';
import { accounts, shown } from './accounts.ts';
import { authorsRefused } from './rights.ts';
import { fillPreviewUrl } from './api-keys.ts';
import { webhooks } from './webhooks.ts';
import { moderate, moderation } from './conversations.ts';
import { VERSION } from './version.ts';
import { shopGate } from '../parts/shop/gate.ts';
import { productsCsv } from '../import/products-csv.ts';
import { TRASH_DAYS, type TrashItem, trashKey, type User, writesAll } from './store.ts';
import { askForUpdate, readUpdateStatus, updateWay } from './self-update.ts';
import { newer } from './update.ts';
import { describeNext, describePictures, describer } from './describe-media.ts';
import { text, json, preview } from './editor-common.ts';
import type { EditorCore } from './editor-common.ts';
import type { EditorContentParts } from './editor-content.ts';
import type { EditorImportParts } from './editor-import.ts';
import type { EditorBuilderParts } from './editor-builder.ts';
import type { EditorExtensionParts } from './editor-extensions.ts';

export function editorCallParts(parts: EditorCore & EditorContentParts & EditorImportParts & EditorBuilderParts & EditorExtensionParts) {
  const { backed, contentApi, draftApi, exportApi, extensions, extensionsApi, fontsApi, fromEnvironment, importApi, inBackground, keptAt, latestRelease, lists, mailApi, nameOf, noted, options, orderExtensions, people, proposalsApi, readyApi, releaseNotes, rowOf, security, shared, shop, site, state, statsApi, store, stored, updateHere, updateStatusFile, uploaded } = parts;

  let updateAsked = '';

  /**
   * What an author or a contributor may not do (ADR 0055 d1): a refusal, or
   * null. They write their own entries; the pages, the sections and the rest
   * of the site are the owner's and the editors'. Read from a copy of the
   * request, so the call itself still has its body.
   */
  async function refusedTo(request: Request, url: URL, me: User): Promise<Response | null> {
    if (writesAll(me.role)) return null;
    const no = (error = 'an author writes their own entries only'): Response => json({ error }, 403);
    const path = url.pathname;
    const method = request.method;
    const reading = method === 'GET';
    // What the table of rights refuses them (`rights.ts`); what it lets through goes on to their own entries.
    const refused = authorsRefused(method, path);
    if (refused !== null) return no(refused);
    if (!['/api/schedule', '/api/review', '/api/preview', '/api/page', '/api/publish', '/api/translate', '/api/split'].includes(path)) return null;
    const body = reading || method === 'DELETE' ? {} : ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>);
    const kind = String(url.searchParams.get('kind') ?? body.kind ?? 'page');
    if (path === '/api/schedule') {
      if (reading) return null;
      if (me.role === 'contributor') return no('a contributor sends an entry for review; an editor publishes it');
      return method === 'POST' ? mine(kind, String(body.slug ?? '')) : mine(url.searchParams.get('kind') ?? '', url.searchParams.get('slug') ?? '');
    }
    // Sent for review (the table lets only POST through), and a preview link for what they may change (ADR 0098 d3).
    if (path === '/api/review' || path === '/api/preview') return mine(kind, String(body.slug ?? ''));
    if (reading) return null;
    if (path === '/api/publish' && me.role === 'contributor') return no('a contributor sends an entry for review; an editor publishes it');
    const translation = isObject(body.translation) ? body.translation : null;
    const page = isObject(body.page) ? body.page : {};
    const at =
      method === 'DELETE' ? (url.searchParams.get('slug') ?? '') : path === '/api/split' ? String(body.of ?? '') : translation ? String(translation.of ?? '') : path === '/api/page' ? String(page.slug ?? '') : String(body.slug ?? '');
    // A new entry is theirs from the start.
    if (method === 'PUT' && !translation && body.create === true && kind !== 'page' && kind !== SECTION_KIND && !kind.startsWith('template:') && !kind.startsWith(SITE_PAGE_KIND)) return null;
    return mine(kind, at);

    /** Whether the entry at this address is theirs to change: written by them, and for a contributor never published. */
    async function mine(asked: string, where: string): Promise<Response | null> {
      if (asked === 'page' || asked === SECTION_KIND || asked.startsWith('template:') || asked.startsWith(SITE_PAGE_KIND)) return no('the pages and the sections are the owner\'s and the editors\'');
      const type = await store.type(asked === 'post' ? POSTS_TYPE : asked);
      const slug = (await store.locateEntry(type.id, where))?.of ?? where;
      if ((await store.entryAuthor(type.id, slug)) !== me.id) return no('this entry is someone else\'s');
      if (me.role === 'contributor' && (await store.entryPublished(type.id, slug))) return no('this entry is published; an editor changes it now');
      return null;
    }
  }

  /**
   * Two people on one page (ADR 0098): `POST /api/editing` says the builder
   * has it open and gives who else has, and when it was last saved; `DELETE`
   * says it was closed. `POST /api/preview` makes a link to its draft for
   * someone without an account; `DELETE` stops every link made so far.
   */
  async function together(request: Request, url: URL, me: User): Promise<Response> {
    const body = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    if (url.pathname === '/api/editing') {
      if (request.method === 'DELETE') {
        await store.leaveEditing(me.id);
        return json({ ok: true });
      }
      const at = await rowOf(String(body.kind ?? 'page'), String(body.slug ?? ''));
      if (!at) return json({ editors: [], revision: null, notes: '' });
      const others = await store.seeEditing(at.kind, at.slug, me.id);
      return json({ editors: (await Promise.all(others.map(nameOf))).filter(Boolean).map((name) => ({ name })), revision: await store.revision(at.kind, at.slug), notes: await store.colleagueNotesMark(at.kind, at.slug) });
    }
    if (request.method === 'DELETE') {
      await store.resetPreviewSecret();
      return json({ ok: true });
    }
    const asked = String(body.kind ?? 'page');
    const slug = String(body.slug ?? '');
    const at = asked === SECTION_KIND ? null : await rowOf(asked, slug);
    if (!at || (await store.revision(at.kind, at.slug)) === null) return json({ error: 'only a page or an entry that is saved can be previewed' }, 404);
    const { token, until } = previewToken(await store.previewSecret(), at.kind, slug);
    // The same draft on a front end of the site's own, when the owner named one (ADR 0104 d3).
    const outside = await store.apiPreviewUrl();
    return json({ path: `${PREVIEW_PATH}${token}`, until: until.toISOString(), ...(outside ? { outside: fillPreviewUrl(outside, at.kind, slug, token) } : {}) });
  }

  /**
   * The builder's calls, with a save checked against the one it opened
   * (ADR 0098 d1): saved by someone else since, it is refused with who and
   * when, and the builder offers to take theirs or keep its own. Keeping its
   * own sends `keepTheirs`, and their draft is kept among the versions first.
   */
  async function api(request: Request, url: URL, me: User, via = ''): Promise<Response> {
    const route = `${request.method} ${url.pathname}`;
    // Inside a proposal, only what a proposal holds may be saved (ADR 0166 d3).
    if (proposalNow() && request.method !== 'GET') {
      const asked = request.headers.get('content-type')?.includes('json') ? ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>) : {};
      if (!partOfProposal(request.method, url.pathname, String(url.searchParams.get('kind') ?? asked.kind ?? 'page'))) return json({ error: 'this is not part of a proposal: leave the proposal to change it' }, 409);
    }
    if (url.pathname !== '/api/editing' && url.pathname !== '/api/preview' && url.pathname !== '/api/notes' && route !== 'PUT /api/page' && route !== 'GET /api/page') return apiCalls(request, url, me);
    const refused = await refusedTo(request, url, me);
    if (refused) return refused;
    if (url.pathname === '/api/editing' || url.pathname === '/api/preview') return together(request, url, me);
    if (url.pathname === '/api/notes') return noted.api(request, url, me, via);
    const body = route === 'PUT /api/page' ? ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>) : {};
    const asked = String(url.searchParams.get('kind') ?? body.kind ?? 'page');
    const page = isObject(body.page) ? body.page : {};
    const translation = isObject(body.translation) ? body.translation : null;
    const slug = route === 'GET /api/page' ? (url.searchParams.get('slug') ?? '') : String(translation?.of ?? page.slug ?? '');
    const at = await rowOf(asked, slug).catch(() => null);
    if (at && route === 'PUT /api/page' && body.create !== true && typeof body.revision === 'string') {
      const now = await store.revision(at.kind, at.slug);
      if (now !== null && now !== body.revision) {
        const by = await store.savedBy(at.kind, at.slug);
        const saved = by && by.at === now ? by : null;
        return json({ error: 'someone saved this after you opened it', conflict: { at: now, revision: now, name: saved ? await nameOf(saved.userId) : '', you: saved?.userId === me.id } }, 409);
      }
      if (body.keepTheirs === true) await store.keepDraft(at.kind, at.slug);
    }
    // "Take theirs": what was written here is kept among the versions, and nothing is saved over theirs. A translation's words are not a page of their own.
    if (at && route === 'PUT /api/page' && body.setAside === true) {
      if (translation) return json({ setAside: false });
      const doc = at.kind === 'page' || at.kind === SECTION_KIND ? normalizePage(body.page).page : normalizePost(body.page, undefined, await store.type(at.kind)).post;
      await store.keepAside(at.kind, at.slug, doc);
      return json({ setAside: true, revision: await store.revision(at.kind, at.slug) });
    }
    const answered = await apiCalls(request, url, me);
    if (!at || !answered.ok) return answered;
    if (route === 'PUT /api/page') await store.setSavedBy(at.kind, at.slug, me.id);
    const data = (await answered.json()) as Record<string, unknown>;
    return json({ ...data, revision: await store.revision(at.kind, at.slug) }, answered.status);
  }

  async function apiCalls(request: Request, url: URL, me: User): Promise<Response> {
    const refused = await refusedTo(request, url, me);
    if (refused) return refused;
    if (url.pathname === '/api/proposals' || url.pathname.startsWith('/api/proposals/')) return proposalsApi(request, url, me);
    if (url.pathname === '/api/extensions' || url.pathname.startsWith('/api/extensions/')) return extensionsApi(request, url, me);
    if (url.pathname.startsWith('/api/import')) return importApi(request, url, me);
    if (url.pathname === '/api/shop/products.csv' && request.method === 'GET') return productsCsvApi(url, me);
    if (url.pathname === '/api/ready-sites' || url.pathname.startsWith('/api/ready-sites/')) return readyApi(request, url, me);
    if (url.pathname === '/api/site-draft' || url.pathname.startsWith('/api/site-draft/')) return draftApi(request, url);
    if (url.pathname.startsWith('/api/export/') && request.method === 'GET') return exportApi(url);
    if (url.pathname === '/api/stats' || url.pathname === '/api/stats/install') return statsApi(request, url, me);
    if (url.pathname === '/api/upload' || url.pathname.startsWith('/api/upload/')) return uploaded.api(request, url, me);
    if (url.pathname === '/api/backups' || url.pathname.startsWith('/api/backups/')) return backed ? backed.api(request, url) : json({ error: 'backups are not kept here' }, 404);
    const inbox = await inboxApi(request, url, me);
    if (inbox) return inbox;
    const media = await mediaApi(request, url, me);
    if (media) return media;
    if (url.pathname === '/api/documents' || url.pathname.startsWith('/api/documents/')) return documentsApi(request, url, me);
    if (url.pathname === '/api/fonts' || url.pathname.startsWith('/api/fonts/')) return fontsApi(request, url);
    // A file a product gives its buyers (ADR 0126 d2): the body is the file itself.
    if (url.pathname === '/api/shop/files') return shop.admin(request, url, me, {});
    const body = request.method === 'GET' || request.method === 'DELETE' ? {} : ((await request.json()) as Record<string, unknown>);
    const texts = await mediaTextsApi(request, url, body);
    if (texts) return texts;
    // Settings → Visitor accounts (ADR 0064): nothing of them is loaded until the owner turns them on.
    if (url.pathname === '/api/visitors' || url.pathname.startsWith('/api/visitors/')) return site.visitors.admin(request, url, me, body);
    if (url.pathname === '/api/mail' || url.pathname.startsWith('/api/mail/')) return mailApi(request, url, me, body);
    // The shop (ADR 0065): nothing of it is loaded until the owner turns it on.
    if (url.pathname.startsWith('/api/shop/orders/')) return orderExtensions(request, url, me, body);
    if (url.pathname === '/api/shop' || url.pathname.startsWith('/api/shop/')) return shop.admin(request, url, me, body);
    const work = await ownWorkApi(request, url, me, body);
    if (work) return work;
    const secure = await securityApi(request, url, me, body);
    if (secure) return secure;
    const seen = await whoSeesApi(request, url, me, body);
    if (seen) return seen;
    return contentApi({ request, url, me, body, route: `${request.method} ${url.pathname}`, slug: url.searchParams.get('slug') ?? '', asked: String(url.searchParams.get('kind') ?? body.kind ?? 'page') });
  }

  /** The products as a list to change and bring back (ADR 0158 d4): for who writes every entry. */
  async function productsCsvApi(url: URL, me: User): Promise<Response> {
    if (!writesAll(me.role)) return json({ error: 'only the owner and the editors may do this' }, 403);
    const site = await store.site();
    const type = site.types.find((t) => t.id === url.searchParams.get('kind') && t.sells);
    if (!type) return json({ error: 'that type does not sell' }, 404);
    const text = productsCsv(await store.entryDrafts(type.id), (await shopGate(store).shown())?.stock ?? {}, (slug, variant) => stockKey(type.id, slug, variant), (site.url || '').replace(/\/+$/, ''));
    return new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${type.path}.csv"` } });
  }

  /** What visitors sent: messages and their files, conversations and comments. Null when the call is not one of these. */
  async function inboxApi(request: Request, url: URL, me: User): Promise<Response | null> {
    if (url.pathname === '/api/messages/file' && request.method === 'GET') {
      // A file a visitor sent with a message (ADR 0107 d5): to the owner only, always as a download, never drawn by the browser.
      const file = await store.messageFile(url.searchParams.get('id') ?? '');
      if (!file) return json({ error: 'no such file' }, 404);
      return new Response(file.bytes as BodyInit, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'x-content-type-options': 'nosniff',
          'cache-control': 'private, no-store',
        },
      });
    }
    if (url.pathname === '/api/messages') {
      const email = url.searchParams.get('email') ?? '';
      if (request.method === 'DELETE') {
        if (email) await store.deleteMessagesFrom(email);
        else await store.deleteMessage(url.searchParams.get('id') ?? '');
      }
      if (request.method === 'DELETE' && email) await store.deleteCommentsFrom(email);
      await store.forgetOldMessages();
      const keep = (await store.site()).keepMessages;
      // Asked for one address: what that visitor sent, messages and comments, to give them or to check before erasing.
      if (request.method === 'GET' && email) return json({ messages: await store.messages(email), comments: await store.comments(email), keep });
      return json({ messages: await store.messages(), keep });
    }
    if (url.pathname === '/api/conversations') {
      // The moderation screen (ADR 0120 d9): an editor's work, as comments are.
      if (request.method === 'GET') return json(await moderation(store));
      if (request.method === 'POST') {
        try {
          return json(await moderate(store, (await request.json().catch(() => ({}))) as Record<string, unknown>, me.id));
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 400);
        }
      }
    }
    if (url.pathname === '/api/comments') {
      // Moderating is an editor's work too: approve what may be shown, delete the rest (ADR 0040).
      const id = url.searchParams.get('id') ?? '';
      if (request.method === 'POST') await store.approveComment(id);
      if (request.method === 'DELETE') await store.deleteComment(id);
      await store.forgetOldMessages();
      return json({ comments: await store.comments() });
    }
    return null;
  }

  /** The media library before a body is read: where files are kept, where one is used, edits, replacing, listing, deleting and adding. */
  async function mediaApi(request: Request, url: URL, me: User): Promise<Response | null> {
    // Where the files are kept, and moving them (ADR 0100 d2): the owner's.
    if (url.pathname === '/api/media/storage' || url.pathname.startsWith('/api/media/storage/')) return stored.api(request, url);
    if (url.pathname === '/api/media/used' && request.method === 'GET') {
      // Where a file is shown or linked to, as its details say (ADR 0072 d4).
      return json({ usedBy: await store.mediaUsedBy(url.searchParams.get('name') ?? '') });
    }
    if (url.pathname === '/api/media/edit' && request.method === 'POST') {
      // A picture edited by the server (ADR 0149 d6), for an agent without a canvas: a new picture beside the original.
      const asked = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      try {
        return json({ item: await store.editMedia(String(asked.name ?? ''), asked.edit, String(asked.label ?? '')), media: await store.media() });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    if (url.pathname === '/api/media/replace' && request.method === 'POST') {
      // One file put in another's place everywhere it is used (ADR 0144 d1): the pages change for visitors at once.
      const asked = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      return json({ places: await store.replaceMedia(String(asked.name ?? ''), String(asked.to ?? '')), media: await store.media() });
    }
    if (url.pathname === '/api/media') {
      if (request.method === 'GET') return json({ media: await store.media() });
      if (request.method === 'DELETE') {
        await store.deleteMedia(url.searchParams.get('name') ?? '', me.id);
        return json({ media: await store.media() });
      }
      if (request.method === 'POST') {
        // The body is the file itself. What it is, is read from its bytes.
        if (Number(request.headers.get('content-length') ?? 0) > UPLOAD_MAX_BYTES) return json({ error: `the file is too large: at most ${UPLOAD_MAX_BYTES / 1024 / 1024} MB` }, 413);
        const item = await store.addMedia(new Uint8Array(await request.arrayBuffer()), url.searchParams.get('label'));
        // A picture is described by the AI extension in the background, when one is on (ADR 0119 d1): the upload does not wait.
        if (item.kind === 'image') void inBackground(outsideProposal(() => describePictures(store, extensions, [item.name]))).catch((error: unknown) => (options.log ?? console.log)(`The picture was not described: ${error instanceof Error ? error.message : String(error)}`));
        return json({ item, media: await store.media() });
      }
    }
    return null;
  }

  /**
   * The library of documents (ADR 0169): the documents and their categories,
   * one document with its versions and where it is linked to, a new document
   * or version (the body is the file itself), what a set of files dropped on
   * Media would do (d5), and changes.
   */
  async function documentsApi(request: Request, url: URL, me: User): Promise<Response> {
    const name = url.searchParams.get('name') ?? '';
    const listed = async () => ({ documents: await store.libraryDocuments(), categories: await store.documentCategories() });
    const bytes = async (): Promise<Uint8Array | Response> => {
      if (Number(request.headers.get('content-length') ?? 0) > UPLOAD_MAX_BYTES) return json({ error: `the file is too large: at most ${UPLOAD_MAX_BYTES / 1024 / 1024} MB` }, 413);
      return new Uint8Array(await request.arrayBuffer());
    };
    const asked = async (): Promise<Record<string, unknown>> => {
      const read = (await request.json().catch(() => ({}))) as unknown;
      return read && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : {};
    };
    switch (`${request.method} ${url.pathname}`) {
      case 'GET /api/documents':
        return json(await listed());
      case 'POST /api/documents': {
        const file = await bytes();
        if (file instanceof Response) return file;
        const document = await store.addDocument(file, { label: url.searchParams.get('label') ?? '', category: url.searchParams.get('category') ?? '' }, me.id);
        return json({ document, ...(await listed()) });
      }
      case 'PUT /api/documents':
        return json({ document: await store.setDocument(name, await asked()), ...(await listed()) });
      case 'DELETE /api/documents':
        await store.deleteDocument(name, me.id);
        return json(await listed());
      case 'GET /api/documents/one': {
        const document = await store.libraryDocument(name);
        return document ? json({ document, usedBy: await store.documentUsedBy(name) }) : json({ error: 'no such document' }, 404);
      }
      case 'POST /api/documents/plan': {
        const files = (await asked()).files;
        return json({ plan: await store.planDocuments(Array.isArray(files) ? files : []) });
      }
      case 'POST /api/documents/version': {
        const file = await bytes();
        if (file instanceof Response) return file;
        return json({ document: await store.addDocumentVersion(name, file, me.id), ...(await listed()) });
      }
      case 'POST /api/documents/restore':
        return json({ document: await store.restoreDocumentVersion(name, String((await asked()).file ?? '')), ...(await listed()) });
      case 'POST /api/documents/categories': {
        const given = await asked();
        return json({ category: await store.addDocumentCategory(given.name, given.parent ?? ''), ...(await listed()) });
      }
      case 'PUT /api/documents/categories':
        return json({ category: await store.setDocumentCategory(url.searchParams.get('id') ?? '', await asked()), ...(await listed()) });
      case 'DELETE /api/documents/categories':
        await store.deleteDocumentCategory(url.searchParams.get('id') ?? '');
        return json(await listed());
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** The media library's words: pictures described by an extension, files renamed and described. */
  async function mediaTextsApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response | null> {
    // Which extension describes the library's pictures (ADR 0119), for the button in Media.
    if (url.pathname === '/api/media/describe' && request.method === 'GET') return json({ describer: (await describer(store))?.displayName ?? null });
    if (url.pathname === '/api/media/describe' && request.method === 'POST') {
      // "Describe every picture without a description" (ADR 0119 d2): twelve at a time; the admin asks again until none is left.
      if (!(await describer(store))) return json({ error: 'no extension that describes pictures is turned on' }, 404);
      const skip = Array.isArray(body.skip) ? body.skip.filter((s): s is string => typeof s === 'string').slice(0, 10_000) : [];
      return json({ ...(await describeNext(store, extensions, skip)), media: await store.media() });
    }
    if (url.pathname === '/api/media' && request.method === 'PUT') {
      // A file renamed, a picture described (ADR 0072 d2, d3), the point of a picture that stays in sight (ADR 0100 d4).
      const name = url.searchParams.get('name') ?? '';
      let item = body.label !== undefined || body.alt !== undefined ? await store.setMediaTexts(name, { label: body.label, alt: body.alt }) : null;
      if ('focus' in body) item = await store.setMediaFocus(name, body.focus);
      if (!item) return json({ error: 'nothing to change' }, 400);
      return json({ item, media: await store.media() });
    }
    return null;
  }

  /** Someone's own work: their profile, an entry's review and author, and the trash. */
  async function ownWorkApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response | null> {
    if (url.pathname === '/api/me' && request.method === 'PUT') {
      // Their own name, the few words about them (ADR 0055 d3) and their picture (ADR 0056 d2).
      if (!people) return json({ error: 'accounts are for a served admin' }, 404);
      await store.setProfile(me.id, body.name, body.bio, body.picture ?? '', body.bar);
      await people.changed();
      return json(await state((await store.user(me.id)) as User));
    }
    if (url.pathname === '/api/review' || url.pathname === '/api/review/return' || url.pathname === '/api/author') {
      const type = await store.type(String(body.kind ?? '') === 'post' ? POSTS_TYPE : String(body.kind ?? ''));
      const at = String(body.slug ?? '');
      const slug = (await store.locateEntry(type.id, at))?.of ?? at;
      if (url.pathname === '/api/author' && request.method === 'PUT') await store.setEntryAuthor(type.id, slug, String(body.id ?? ''));
      // Sent for review by its contributor, or sent back with a note by an editor (ADR 0055 d4).
      else if (url.pathname === '/api/review' && request.method === 'POST') await store.askReview(type.id, slug);
      else if (url.pathname === '/api/review/return' && request.method === 'POST') await store.returnReview(type.id, slug, body.note);
      else return json({ error: 'not found' }, 404);
      return json(await lists());
    }
    if (url.pathname === '/api/trash') {
      // The trash (ADR 0155): all of it for the owner and the editors, what they deleted themselves for the others.
      // An entry of theirs, not only deleted by them: someone an editor before may have deleted others'.
      const seen = async (): Promise<TrashItem[]> => {
        if (writesAll(me.role)) return store.trash();
        const mine: TrashItem[] = [];
        for (const item of await store.trash(me.id)) if ((await store.entryAuthor(item.kind, trashKey(item.id))) === me.id) mine.push(item);
        return mine;
      };
      if (request.method === 'GET') return json({ trash: await seen(), days: TRASH_DAYS });
      const id = String((request.method === 'DELETE' ? url.searchParams.get('id') : body.id) ?? '');
      const item = (await seen()).find((one) => one.id === id);
      if (!item) return json({ error: 'this is no longer in the trash' }, 404);
      if (request.method === 'POST') {
        // A contributor changes nothing visitors see: what was published is an editor's to put back.
        if (me.role === 'contributor' && item.published) return json({ error: 'this entry was published; an editor puts it back' }, 403);
        const back = await store.putBack(id);
        return json({ back, trash: await seen(), days: TRASH_DAYS, ...(await lists()) });
      }
      if (request.method === 'DELETE') {
        await store.deleteForGood(id);
        return json({ trash: await seen(), days: TRASH_DAYS });
      }
      return json({ error: 'not found' }, 404);
    }
    return null;
  }

  /** The owner's Security screen, the update button, the dot in the menu, and Settings → Performance. */
  async function securityApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response | null> {
    if (url.pathname === '/api/security' && request.method === 'GET') {
      // The owner's security screen (ADR 0133): reading it is looking, so the dot goes until something changes.
      if (!people) return json({ local: true, checks: [], needs: 0, looks: 0, at: new Date().toISOString() });
      return json(await security(me, true));
    }
    if (url.pathname === '/api/security/update') {
      // The update button (ADR 0167): what is newer and what it fixes, how this installation is updated, and how the last update went.
      if (!people) return json({ error: 'not found' }, 404);
      const here = updateHere();
      const way = updateWay(here);
      // Opening Security asks GitHub again (ADR 0133 d2.9), so the button shows a release that came out since.
      const latest = ((await latestRelease(request.method === 'GET')) ?? '').replace(/^v/, '');
      const later = !!latest && newer(latest, VERSION);
      if (request.method === 'GET') {
        const notes = later ? await releaseNotes() : null;
        const same = notes && String(notes.tag_name ?? '').replace(/^v/, '') === latest;
        return json({
          version: VERSION,
          latest,
          newer: later,
          notes: same ? { name: String(notes.name ?? ''), url: String(notes.html_url ?? ''), body: String(notes.body ?? '').slice(0, 20_000) } : null,
          way,
          status: await readUpdateStatus(updateStatusFile),
          asked: updateAsked,
        });
      }
      if (request.method === 'POST') {
        if (way !== 'button') return json({ error: 'this installation is not updated from the admin; the Security screen says how' }, 409);
        if (!later) return json({ error: `${VERSION} is the newest` }, 409);
        await askForUpdate(here.request);
        updateAsked = new Date().toISOString();
        (options.log ?? console.log)(`${me.email} asked in the admin for ${latest} in place of ${VERSION}.`);
        return json({ asked: updateAsked });
      }
      return json({ error: 'not found' }, 404);
    }
    if (url.pathname === '/api/security/dot' && request.method === 'GET') {
      // The dot beside Security in the menu (d3): something is not good, and the owner has not looked since it changed.
      const state = people ? await store.securityState() : null;
      return json({ dot: state !== null && state.signature !== '' && state.signature !== state.seen, needs: state?.needs ?? 0 });
    }
    if (url.pathname === '/api/performance') {
      // Settings → Performance (ADR 0044 d4): where the processes share what they keep, a test, and a new address.
      const saved = await store.valkeyAddress();
      const described = () => ({ status: shared.status(), address: shownAddress(fromEnvironment || saved), fromEnvironment: fromEnvironment !== '' });
      if (request.method === 'POST') {
        const asked = String(body.address ?? '').trim();
        return json({ test: await testValkey(asked && !asked.includes('***') ? asked : fromEnvironment || saved) });
      }
      if (request.method === 'PUT') {
        if (fromEnvironment) return json({ error: 'Valkey is set by UHLAKA_VALKEY_URL on the server; change it there' }, 409);
        const address = String(body.address ?? '').trim();
        if (address.includes('***') && shownAddress(saved) === address) return json(described());
        if (address && !isValkeyAddress(address)) return json({ error: 'an address starts with redis:// or valkey://' }, 400);
        await store.setValkeyAddress(address);
        shared.use(openShared(address, keptAt));
        // Asked once now, so what the owner sees is whether it answers.
        await shared.count('performance:asked');
        return json({ ...described(), address: shownAddress(address) });
      }
      // The same numbers as /_/health and /_/metrics (ADR 0110 d4, d5), for the owner to read without a monitor.
      return json({ ...described(), health: await site.health(), numbers: METRICS.snapshot(), waiting: await store.waitingWork().catch(() => ({ later: 0, mail: 0, webhooks: 0 })) });
    }
    return null;
  }

  /** Who sees a page or an entry, and when: passwords, audiences and publishing at a set time. */
  async function whoSeesApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response | null> {
    if (url.pathname === '/api/locks') {
      // Pages behind a password (ADR 0043): set, changed or taken away; the password itself is never given back.
      // An entry too (ADR 0152 d2), named by its type: its list is beside the pages'.
      const type = request.method === 'DELETE' ? (url.searchParams.get('type') ?? '') : String(body.type ?? '');
      if (request.method === 'POST' && type) await store.lockEntry(type, String(body.slug ?? ''), String(body.password ?? ''));
      else if (request.method === 'POST') await store.lockPage(String(body.slug ?? ''), String(body.password ?? ''));
      else if (request.method === 'DELETE' && type) await store.lockEntry(type, url.searchParams.get('slug') ?? '', null);
      else if (request.method === 'DELETE') await store.lockPage(url.searchParams.get('slug') ?? '', null);
      return json({ locked: await store.lockedPages(), entries: await store.lockedEntries() });
    }
    if (url.pathname === '/api/audiences') {
      // Who sees a page, an entry or a whole type (ADR 0064 d4), with the levels to choose from. Nothing of it while the accounts are off (d8).
      const settings = await site.visitors.settings();
      // Asked by every page's panel: off is an answer, not an error.
      if (!settings.on) return request.method === 'GET' ? json({ on: false }) : json({ error: 'visitor accounts are off' }, 404);
      if (request.method === 'PUT') {
        const kind = String(body.kind ?? '');
        if (kind !== 'page' && kind !== 'entry' && kind !== 'type') return json({ error: 'say whether it is a page, an entry or a type' }, 400);
        // A whole type is the site's settings, which are the owner's.
        if (kind === 'type' && me.role !== 'owner') return json({ error: 'only the owner may do this' }, 403);
        await store.setAudience(kind, String(body.key ?? ''), body.audience ?? null);
      }
      // The choices extensions add (ADR 0089 d7), each for the types that carry one of its traits.
      const types = (await store.site()).types;
      const access = (await store.extensions()).flatMap(({ enabled, manifest }) => {
        const answer = enabled ? manifest.answers.find((a) => a.question === 'access.check') : undefined;
        if (!answer) return [];
        const language = (url.searchParams.get('l') ?? '').slice(0, 20) || 'en';
        return [{ extension: manifest.name, title: extensionWord(manifest, language, answer.title ?? manifest.displayName), types: types.filter((t) => t.trait?.startsWith(`${manifest.name}/`)).map((t) => t.id) }];
      });
      return json({ audiences: await store.audiences(), levels: settings.levels, access });
    }
    if (url.pathname === '/api/schedule') {
      // A page or an entry published at a set time (ADR 0039).
      if (request.method === 'POST') return json({ scheduled: await store.schedule(String(body.kind ?? 'page'), String(body.slug ?? ''), String(body.at ?? '')) });
      if (request.method === 'DELETE') return json({ scheduled: await store.unschedule(url.searchParams.get('kind') ?? 'page', url.searchParams.get('slug') ?? '') });
      return json({ scheduled: await store.scheduled() });
    }
    return null;
  }

  return { api };
}

export type EditorCallParts = ReturnType<typeof editorCallParts>;
