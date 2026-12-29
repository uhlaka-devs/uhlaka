/**
 * The admin's calls that bring a site in or take it out: reading a site by its
 * address (ADR 0161), importing a file, a ready-made site, a draft, an export,
 * the languages of a page, and an import while the site is set up. Part of
 * `startEditor`, moved here with its text unchanged; it takes what it shares
 * with the other parts from `parts`.
 */
import { cleanMoveFrom, type MoveFrom } from './move.ts';
import { backups } from './backup.ts';
import { prefixOf, SECTION_KIND, type PlacedPage, translatedPage, type ExtensionManifest, isObject, languageOf, str, normalizeSite, POSTS_TYPE, siteStyleCss, fontFacesCss, entryTextKeys } from '../core/index.ts';
import { readOldSite, siteImages, siteRoot } from '../import/crawl.ts';
import { planOldSite } from '../import/oldsite.ts';
import { fetchImage as fetchOverNetwork, IMPORT_MAX_BYTES, runImport } from '../import/run.ts';
import { type ImportPlan, planImport } from '../import/wxr.ts';
import { isZip, packagePreview, readDocumentsPackage, runDocumentsPackage } from '../import/filebase.ts';
import exporterPlugin from '../import/uhlaka-documents-export.php' with { type: 'text' };

/** The WordPress plugin's folder and file name. */
const EXPORTER_FOLDER = 'uhlaka-documents-export';
import { contentPreview, isContentFile, readContentFile, runContentImport } from '../import/uhlaka.ts';
import { contentFileName, contentParts, exportContent } from './transfer.ts';
import { zipFiles } from './zip.ts';
import { menuOf, renderPage, STYLESHEET } from './document.ts';
import { languages } from './languages.ts';
import { askDraft, draftFile, draftPage, keptDraft, shownDraft, takeDraft } from './site-draft.ts';
import { applyReadySite, hasNothingOwn, NeedsExtension, readyCards } from './ready-sites.ts';
import { shown } from './accounts.ts';
import { productsTypeFor, shopGate } from '../parts/shop/gate.ts';
import { productsPlanner, shopImporter } from '../parts/shop/importer.ts';
import { looksLikeCsv, planProducts } from '../import/products-csv.ts';
import { wooAnswers } from '../import/woo.ts';
import { SHIPPED_FACES } from './shipped.ts';
import { type User } from './store.ts';
import { exportedFiles } from './export.ts';
import { html, text, json, type ImportProgress, preview } from './editor-common.ts';
import type { EditorCore } from './editor-common.ts';
import type { EditorContentParts } from './editor-content.ts';

export function editorImportParts(parts: EditorCore & EditorContentParts) {
  const { asPage, backed, baseCss, extensions, framed, inBackground, lists, options, people, readyStyles, siteStyle, store } = parts;

  /** One import at a time; it outlives the request that started it, because copying images takes minutes. */
  let importing: ImportProgress = { status: 'idle' };

  /** A site read by its address (ADR 0161), kept until it is imported or forgotten. */
  let oldSite: ImportPlan | null = null;

  let stopReading: AbortController | null = null;

  /** Reads a site by its address, then imports what was read: two calls, the plan shown between them. */
  async function addressApi(request: Request, url: URL): Promise<Response> {
    if (importing.status === 'running' || (importing.status === 'reading' && url.pathname === '/api/import/site')) return json({ error: 'an import is already running' }, 409);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (url.pathname === '/api/import/site') {
      if (body.mine !== true) return json({ error: 'say that the site is yours, or that its owner asked you to move it' }, 400);
      siteRoot(String(body.address ?? ''));
      const stop = new AbortController();
      stopReading = stop;
      oldSite = null;
      importing = { status: 'reading', done: 0, total: 1 };
      void inBackground(
        readOldSite(String(body.address), {
          fetch: options.fetchSite,
          signal: stop.signal,
          onPage: (done, total) => {
            if (!stop.signal.aborted) importing = { status: 'reading', done, total };
          },
        }).then(async (site) => {
          const blank = await hasNothingOwn(store);
          if (stop.signal.aborted) return;
          oldSite = planOldSite(site, new Date().toISOString().slice(0, 10));
          importing = { status: 'read', preview: { ...preview(oldSite), kind: 'address', ...(blank ? { blank } : {}) } };
        }),
      ).catch((error: unknown) => {
        if (!stop.signal.aborted) importing = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
      });
      return json(importing, 202);
    }
    if (!oldSite || importing.status !== 'read') return json({ error: 'the old site was not read yet, or the server was started again since: read it once more' }, 409);
    const plan = oldSite;
    oldSite = null;
    importing = { status: 'running', done: 0, total: plan.images.length + (plan.documents?.length ?? 0) };
    const starter = await hasNothingOwn(store);
    void inBackground(
      runImport(store, plan, {
        fetchImage: body.images === false ? null : siteImages(options.fetchSite),
        fresh: body.settings === true,
        starter,
        onImage: (done, total) => {
          importing = { status: 'running', done, total };
        },
      }),
    ).then(
      (report) => {
        importing = { status: 'done', report };
      },
      (error: unknown) => {
        importing = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
      },
    );
    return json(importing, 202);
  }

  async function importApi(request: Request, url: URL, me?: User): Promise<Response> {
    if (request.method === 'GET' && url.pathname === '/api/import') return json(importing);
    // The plugin that writes a documents plugin's package on the old site (ADR 0169 d11), as WordPress installs it: a ZIP with its folder.
    if (request.method === 'GET' && url.pathname === '/api/import/wordpress-exporter') {
      const zip = zipFiles(new Map([[`${EXPORTER_FOLDER}/${EXPORTER_FOLDER}.php`, exporterPlugin]]));
      return new Response(new Blob([zip as BlobPart]), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${EXPORTER_FOLDER}.zip"`, 'cache-control': 'no-store' } });
    }
    if (request.method === 'DELETE' && url.pathname === '/api/import') {
      // The report was read: forget it, so the screen starts clean. A running import is not stopped.
      if (importing.status !== 'running') {
        stopReading?.abort();
        oldSite = null;
        importing = { status: 'idle' };
      }
      return json(importing);
    }
    if (request.method !== 'POST') return json({ error: 'not found' }, 404);
    if (url.pathname === '/api/import/site' || url.pathname === '/api/import/site/run') return addressApi(request, url);
    if (Number(request.headers.get('content-length') ?? 0) > IMPORT_MAX_BYTES) return json({ error: 'the export file is too large' }, 413);
    // The body is the export file itself. It is read and understood before anything is written.
    const listed = (name: string): string[] => (url.searchParams.get(name) ?? '').split(',').map((value) => value.trim()).filter(Boolean);
    const bytes = new Uint8Array(await request.arrayBuffer());
    // A package of a documents plugin (ADR 0169 d11): a ZIP, read whole before anything is written.
    if (isZip(bytes)) {
      const pkg = readDocumentsPackage(bytes);
      if (url.pathname === '/api/import/plan') return json(packagePreview(pkg));
      if (url.pathname !== '/api/import/run') return json({ error: 'not found' }, 404);
      if (importing.status === 'running' || importing.status === 'reading') return json({ error: 'an import is already running' }, 409);
      importing = { status: 'running', done: 0, total: pkg.files.length };
      void inBackground(
        runDocumentsPackage(store, pkg, {
          userId: me?.id ?? '',
          onFile: (done, total) => {
            importing = { status: 'running', done, total };
          },
        }),
      ).then(
        (report) => {
          importing = { status: 'done', report };
        },
        (error: unknown) => {
          importing = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
        },
      );
      return json(importing, 202);
    }
    const text = new TextDecoder().decode(bytes);
    // A Uhlaka content export comes back in by the same screen (ADR 0057 d2).
    if (isContentFile(text)) {
      const file = readContentFile(text);
      if (url.pathname === '/api/import/plan') return json(contentPreview(file));
      if (url.pathname !== '/api/import/run') return json({ error: 'not found' }, 404);
      if (importing.status === 'running' || importing.status === 'reading') return json({ error: 'an import is already running' }, 409);
      importing = { status: 'running', done: 0, total: file.media.length };
      void runContentImport(store, file, {
        fresh: url.searchParams.get('settings') === '1',
        onImage: (done, total) => {
          importing = { status: 'running', done, total };
        },
      }).then(
        (report) => {
          importing = { status: 'done', report };
        },
        (error: unknown) => {
          importing = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
        },
      );
      return json(importing, 202);
    }
    // A WooCommerce shop's products come unless the owner unticks them (ADR 0136), with what they said of the old shop.
    const wantShop = url.searchParams.get('shop') !== '0';
    const shopAsked = wantShop
      ? {
          type: await productsTypeFor(store),
          answers: wooAnswers({ currency: url.searchParams.get('currency'), prices: url.searchParams.get('prices'), weight: url.searchParams.get('weight') }, (await store.site()).business?.currency || 'RON'),
        }
      : null;
    // A list of products (ADR 0158), read beside those the shop has.
    const csv = looksLikeCsv(text);
    const plan = csv
      ? planProducts(text, await productsPlanner(store, { currency: url.searchParams.get('currency'), prices: url.searchParams.get('prices'), weight: url.searchParams.get('weight') }))
      : planImport(text, new Date().toISOString().slice(0, 10), { types: listed('types'), categories: listed('categories'), shop: shopAsked, siteTypes: (await store.site()).types });
    if (url.pathname === '/api/import/plan') {
      const here = { currency: (await store.site()).business?.currency || 'RON', type: (await productsTypeFor(store)).name, on: (await shopGate(store).settings()).on };
      // A category or a kind may go into one of the site's types that does not sell (ADR 0150).
      const into = (await store.site()).types.filter((t) => t.id !== POSTS_TYPE && !t.sells).map((t) => ({ id: t.id, name: t.name }));
      return json(preview(plan, here, into));
    }
    if (url.pathname !== '/api/import/run') return json({ error: 'not found' }, 404);
    if (importing.status === 'running' || importing.status === 'reading') return json({ error: 'an import is already running' }, 409);
    importing = { status: 'running', done: 0, total: plan.images.length + (plan.documents?.length ?? 0) };
    void runImport(store, plan, {
      fetchImage: url.searchParams.get('images') === '0' ? null : (options.fetchImage ?? fetchOverNetwork),
      fresh: !csv && url.searchParams.get('settings') === '1',
      onImage: (done, total) => {
        importing = { status: 'running', done, total };
      },
      shop: shopImporter(store),
      ...(csv ? { change: { prices: listed('update').includes('prices'), stock: listed('update').includes('stock') } } : {}),
    }).then(
      (report) => {
        importing = { status: 'done', report };
      },
      (error: unknown) => {
        importing = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
      },
    );
    return json(importing, 202);
  }

  /**
   * Ready-made sites (ADR 0123): listed in a language, with whether the site
   * may take one whole; copied as the owner chose, after a backup when the
   * site has pages of its own.
   */
  async function readyApi(request: Request, url: URL, me: User): Promise<Response> {
    if (request.method === 'GET' && url.pathname === '/api/ready-sites') {
      const site = await store.site();
      const language = url.searchParams.get('language') || site.adminLanguage || site.language;
      return json({ sites: await readyCards(store, language), blank: await hasNothingOwn(store) });
    }
    const id = /^\/api\/ready-sites\/([a-z0-9-]{1,40})$/.exec(url.pathname)?.[1];
    if (request.method !== 'POST' || !id) return json({ error: 'not found' }, 404);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const how = body.how === 'new' || body.how === 'style' || body.how === 'pages' ? body.how : null;
    if (!how) return json({ error: 'say how: new, style or pages' }, 400);
    try {
      const report = await applyReadySite(store, id, how, {
        without: body.without === true,
        backup: beforeReadySite,
      });
      return json({ report, ...(await lists()) });
    } catch (error) {
      if (error instanceof NeedsExtension) return json({ error: error.message, needs: error.needs }, 409);
      return json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  }

  /** The backup made before a whole site's pages are added beside the site's own (ADR 0123 d3); null where there are none. */
  async function beforeReadySite(): Promise<string | null> {
    if (!backed) return null;
    const made = await backed.make('before-ready-site', new Date());
    if (!made.ok) throw new Error(`the backup before it could not be made (${made.error}), so nothing was changed`);
    return made.name;
  }

  /**
   * A site written from a description (ADR 0157), the owner's: who writes it
   * and what is kept; asked for, or changed; one page of it to look at;
   * taken, as a ready-made site is; thrown away.
   */
  async function draftApi(request: Request, url: URL): Promise<Response> {
    const styles = (await readyStyles()).siteStyles;
    const shown = async () => ({ by: await extensions.drafter.who(), draft: shownDraft(await keptDraft(store)), blank: await hasNothingOwn(store) });
    const route = `${request.method} ${url.pathname}`;
    if (route === 'GET /api/site-draft') return json(await shown());
    if (route === 'GET /api/site-draft/page') {
      const kept = await keptDraft(store);
      if (!kept?.draft) return json({ error: 'there is no written site' }, 404);
      const site = await store.site();
      const file = draftFile(kept.draft, site, styles, await siteStyle());
      const found = draftPage(kept.draft, url.searchParams.get('slug') ?? '', file);
      const style = file.style?.draft;
      if (!found || !style) return json({ error: 'there is no such page' }, 404);
      const drawn = await framed(normalizeSite({ ...site, ...file.settings, menu: null }));
      const pages = (file.pages ?? []).map((p) => ({ slug: p.slug, ...(p.draft as { title: string; inMenu: boolean }) }));
      let page = renderPage(drawn, style, found.page, menuOf(drawn, pages, false));
      for (const [src, data] of found.pictures) page = page.replaceAll(src, data);
      // Whole in one answer, for a frame that runs no script and follows no link.
      const css = `${fontFacesCss([...SHIPPED_FACES, ...(await store.siteFaces())])}${baseCss}${siteStyleCss(style)}a,button,input,textarea,select{pointer-events:none}`;
      return json({ html: page.replace(`<link rel="stylesheet" href="${STYLESHEET}">`, () => `<style>${css}</style>`) });
    }
    if (route === 'DELETE /api/site-draft') {
      await store.setSiteDraft(null);
      return json(await shown());
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (route === 'POST /api/site-draft') {
      if (!(await extensions.drafter.who())) return json({ error: 'no extension that writes a site from a description is turned on' }, 409);
      const { written } = await askDraft(store, extensions.drafter, styles, { description: body.description, change: body.change });
      void inBackground(written).catch((error: unknown) => (options.log ?? console.log)(`The site was not written: ${error instanceof Error ? error.message : String(error)}`));
      return json(await shown(), 202);
    }
    if (route === 'POST /api/site-draft/take') {
      const how = body.how === 'new' || body.how === 'style' || body.how === 'pages' ? body.how : null;
      if (!how) return json({ error: 'say how: new, style or pages' }, 400);
      const report = await takeDraft(store, styles, how, beforeReadySite);
      return json({ report, ...(await shown()) });
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * The site leaving (ADR 0057): its content in one open file, or the
   * published site as files in a ZIP for a static host. The owner's only.
   */
  async function exportApi(url: URL): Promise<Response> {
    if (url.pathname === '/api/export/parts') return json({ parts: await contentParts(store) });
    const day = new Date().toISOString().slice(0, 10);
    if (url.pathname === '/api/export/content') {
      const asked = (url.searchParams.get('parts') ?? '').split(',').map((p) => p.trim()).filter(Boolean);
      try {
        const file = await exportContent(store, asked);
        return new Response(JSON.stringify(file), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${contentFileName(await store.site())}"`, 'cache-control': 'no-store' },
        });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    if (url.pathname === '/api/export/files') {
      try {
        const files = await exportedFiles(store);
        return new Response(zipFiles(files) as BodyInit, {
          headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="site-${day}.zip"`, 'cache-control': 'no-store' },
        });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * A page action run for each of the site's other languages (ADR 0034): on
   * the page in that language, started when it is not there yet; what it gives
   * back fills in only the words that translation does not say. A language the
   * page is split for keeps its own blocks, and is left as it is.
   */
  async function eachLanguage(request: Request, name: string, manifest: ExtensionManifest, what: string, owner: boolean): Promise<Response> {
    const action = manifest.actions.find((a) => a.name === what && a.each === 'language');
    if (!action) return json({ error: `${manifest.displayName} has no action "${what}" for each language` }, 404);
    const body = (await request.json()) as Record<string, unknown>;
    // An entry is translated in every language as a page is (ADR 0054 d8).
    if (typeof body.kind === 'string' && body.kind !== 'page' && body.kind !== SECTION_KIND) return eachLanguageEntry(body, name, manifest, action);
    const kind = body.kind === SECTION_KIND ? 'section' : 'page';
    if (kind === 'section' && !owner) return json({ error: 'only the owner may change this' }, 403);
    const slug = String(body.slug ?? '');
    const site = await store.site();
    const main = kind === 'page' ? await store.draft(slug) : await store.sectionDraft(slug);
    if (!main || (kind === 'page' && languageOf(site, slug) !== site.language)) return json({ error: `no ${kind} "${slug}" in the main language` }, 404);
    const given = isObject(body.ask) ? body.ask : {};
    const ask = Object.fromEntries(action.ask.map((a) => [a.key, str(given[a.key], 2000)]));
    const done: string[] = [];
    const skipped: string[] = [];
    for (const language of site.languages) {
      const had = main.translations?.[language];
      if (had?.blocks) {
        skipped.push(language);
        continue;
      }
      const shown = had ? (translatedPage(site, main, language) as PlacedPage) : await store.translate(slug, language, kind);
      const answer = (await extensions.run(name, action.name, { page: asPage(shown), language, ask, site: { name: site.name, language: site.language, languages: site.languages } })) as Record<string, unknown> | null;
      if (!isObject(answer?.page)) return json({ error: `${manifest.displayName} did not give back a page`, done }, 400);
      await store.fillTranslation(slug, language, answer.page, kind);
      done.push(language);
    }
    return json({ done, skipped, ...(await lists()) });
  }

  /** The same for an entry: each language it is not split for, started where it is not there yet, filled in where it says nothing yet. */
  async function eachLanguageEntry(body: Record<string, unknown>, name: string, manifest: ExtensionManifest, action: ExtensionManifest['actions'][number]): Promise<Response> {
    const type = await store.type(body.kind === 'post' ? POSTS_TYPE : String(body.kind));
    const slug = String(body.slug ?? '');
    const site = await store.site();
    const main = await store.entryDraft(type.id, slug);
    if (!main) return json({ error: `no entry "${slug}" in the main language` }, 404);
    const given = isObject(body.ask) ? body.ask : {};
    const ask = Object.fromEntries(action.ask.map((a) => [a.key, str(given[a.key], 2000)]));
    const done: string[] = [];
    const skipped: string[] = [];
    for (const language of site.languages) {
      const had = main.translations?.[language];
      if (had?.blocks) {
        skipped.push(language);
        continue;
      }
      const shown = had ? await store.locateEntry(type.id, `${prefixOf(language)}/${had.slug || main.slug}`) : await store.translateEntry(type.id, slug, language);
      if (!shown) continue;
      // Told which of its fields hold words (ADR 0152 d5): what comes back there fills the type's text fields too.
      const answer = (await extensions.run(name, action.name, { page: shown.post, language, ask, texts: entryTextKeys(type, main), site: { name: site.name, language: site.language, languages: site.languages } })) as Record<string, unknown> | null;
      if (!isObject(answer?.page)) return json({ error: `${manifest.displayName} did not give back a page`, done }, 400);
      await store.fillEntryTranslation(type.id, slug, language, { ...answer.page, slug: main.slug });
      done.push(language);
    }
    return json({ done, skipped, ...(await lists()) });
  }

  /**
   * The first page's other way (ADR 0086 d10): a site imported from an existing
   * Uhlaka installation, by its backup file or by its address and its owner's
   * sign-in, instead of a new one. Only with the first owner's link, while the
   * site has no owner; the link travels in a header, not in the address.
   */
  async function importAtSetup(request: Request): Promise<Response> {
    if (!people) return json({ error: 'not found' }, 404);
    const secret = request.headers.get('x-uhlaka-link') ?? '';
    if (!(await people.setupOpen(secret))) return json({ error: 'this link has been used or has run out' }, 410);
    if (!backed) return json({ error: 'backups are not kept here, so nothing can be imported; start the site with uhlaka restore' }, 404);
    let name: string;
    let from: MoveFrom | null = null;
    if ((request.headers.get('content-type') ?? '').includes('application/json')) {
      from = cleanMoveFrom(await request.json().catch(() => ({})));
      name = await backed.fetchFrom(from);
    } else {
      if (Number(request.headers.get('content-length') ?? 0) > IMPORT_MAX_BYTES) return json({ error: 'the file is too large; put it back with uhlaka restore' }, 413);
      name = await backed.keep(new Uint8Array(await request.arrayBuffer()));
    }
    // A second page with the same link may have got there first.
    if (!(await people.setupOpen(secret))) return json({ error: 'this link has been used or has run out' }, 410);
    await backed.restore(name);
    return people.afterImport(secret, from);
  }

  return { importApi, readyApi, draftApi, exportApi, eachLanguage, importAtSetup };
}

export type EditorImportParts = ReturnType<typeof editorImportParts>;
