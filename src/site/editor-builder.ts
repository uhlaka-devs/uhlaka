/**
 * The builder's calls, by what they edit (`ContentCall`): sections,
 * templates, the program's pages, versions, entries and pages, with the
 * addresses not found (ADR 0142 d6). Part of `startEditor`, moved here with
 * its text unchanged; it takes what it shares with the other parts from
 * `parts`.
 */
import { exampleWordsIn, importRedirects, likelyPage, prefixOf, typeIn, SECTION_KIND, siteIn, translatedPage, isObject, languageOf, str, normalizePage, normalizePost, POSTS_TYPE, reservedSlugs, slugProblem, isSitePage, SITE_PAGE_KIND, withOwnPart, FieldRulesError, FormulaError, CLOSED_LAYOUT, closedSite, slugify, textPlaces, queryEntries } from '../core/index.ts';
import { pageSetting, renderListParts, renderParts, renderPostParts } from './document.ts';
import { ownExample } from './site-pages.ts';
import { languages } from './languages.ts';
import { applyFix, FixRefused, readiness } from './readiness.ts';
import { shown } from './accounts.ts';
import { type NotFound, type Store, writesAll } from './store.ts';
import { seoRows, setSeo } from './seo-table.ts';
import { json, type ContentCall } from './editor-common.ts';
import type { EditorCore } from './editor-common.ts';
import type { EditorContentParts } from './editor-content.ts';

export function editorBuilderParts(parts: EditorCore & EditorContentParts) {
  const { asPage, documented, downloadLanguage, entryLists, exampleSentences, extensions, filled, formsState, framed, lists, menu, menuLists, people, sampleEntry, security, sitePageDoc, siteStyle, state, store, templateDoc, translationOf } = parts;

  /**
   * The builder's calls on what it edits: a page, an entry of a type (`kind`
   * names the type), a section, a type's own page or a page of the site the
   * program draws, and the site's settings and style.
   */
  async function contentApi(call: ContentCall): Promise<Response> {
    const { route, asked } = call;
    if (asked === SECTION_KIND) {
      const answered = await sectionCalls(call);
      if (answered) return answered;
    }
    if (asked.startsWith('template:')) {
      const answered = await templateCalls(call);
      if (answered) return answered;
    }
    if (asked.startsWith(SITE_PAGE_KIND)) return sitePageCalls(call);
    // What was published before, kept to be brought back into the editor.
    if (route === 'GET /api/versions' || route === 'GET /api/version') return versionCalls(call);
    if (asked !== 'page') {
      const answered = await entryCalls(call);
      if (answered) return answered;
    }
    return pageCalls(call);
  }

  /** A section (ADR 0033) is written through the same calls, as `_section`; its translations as a page's are. */
  async function sectionCalls(call: ContentCall): Promise<Response | null> {
    const { request, url, me, body, route, slug, asked } = call;
    switch (route) {
      case 'GET /api/page': {
        const section = await store.sectionDraft(slug);
        if (section) return json({ page: section });
        const found = await store.locateSection(slug);
        return found ? json({ page: asPage(found), translation: translationOf(found) }) : json({ error: 'no such section' }, 404);
      }
      case 'PUT /api/page': {
        if (isObject(body.translation)) {
          const found = await store.saveTranslation(String(body.translation.of ?? ''), String(body.translation.language ?? ''), body.page, 'section');
          return json({ page: asPage(found), translation: translationOf(found), issues: [], ...(await lists()) });
        }
        const { page, issues } = normalizePage(body.page);
        if (body.create === true && (await store.sectionDraft(page.slug))) return json({ error: 'a section with this name already exists' }, 409);
        return json({ page: await store.saveSection(body.page), issues, ...(await lists()) });
      }
      case 'DELETE /api/page':
        // A translation goes alone; the section itself goes to the trash (ADR 0155).
        if ((await store.locateSection(slug))?.translated) await store.deleteSection(slug);
        else await store.putInTrash('section', slug, me.id);
        return json(await lists());
      case 'POST /api/publish':
        await store.publishSection(String(body.slug ?? ''));
        return json(await lists());
      case 'POST /api/translate': {
        const found = await store.translate(String(body.slug ?? ''), String(body.language ?? ''), 'section');
        return json({ page: asPage(found), translation: translationOf(found), ...(await lists()) });
      }
      case 'POST /api/split': {
        const found = await store.splitTranslation(String(body.of ?? ''), String(body.language ?? ''), 'section');
        return json({ page: asPage(found), translation: translationOf(found), ...(await lists()) });
      }
      case 'POST /api/render': {
        // A section is drawn as a page of its own, in its language, with nothing around it but the site.
        const { page } = normalizePage(body.page);
        const site = await store.site();
        const language = languageOf(site, page.slug);
        return json(renderParts(siteIn(site, language), await siteStyle(body.try), { ...page, blocks: await documented(page.blocks) }, [], true, await entryLists()));
      }
      case 'GET /api/versions':
      case 'GET /api/version': {
        const found = await store.locateSection(slug);
        const name = found?.translated ? found.of : slug;
        if (route === 'GET /api/versions') return json({ versions: await store.versions('section', name) });
        const raw = await store.version('section', name, url.searchParams.get('at') ?? '');
        if (!raw) return json({ error: 'no such version' }, 404);
        const kept = normalizePage(raw).page;
        const shown = found?.translated ? translatedPage(await store.site(), kept, found.language) : null;
        return json({ page: shown ? asPage(shown) : kept });
      }
    }
    return null;
  }

  /** A type's own page (ADR 0015) is edited through the same calls, as `template:<type>`. */
  async function templateCalls(call: ContentCall): Promise<Response | null> {
    const { request, url, me, body, route, slug, asked } = call;
    // How a type's page looks is the owner's; an editor sees it around what they write.
    if (me.role !== 'owner' && route !== 'GET /api/page' && route !== 'POST /api/render') return json({ error: 'only the owner may change this' }, 403);
    // A category's page is `template:<type>@<category>` (ADR 0152 d4).
    const [typeId = '', rawCategory] = asked.slice(9).split('@');
    const type = await store.type(typeId);
    const category = rawCategory === undefined ? '' : slugify(rawCategory);
    if (rawCategory !== undefined && (!type.categories || !category)) return json({ error: `"${type.name}" has no such category` }, 400);
    const id = category ? `${type.id}@${category}` : type.id;
    switch (route) {
      case 'GET /api/page':
        return json({ page: await templateDoc(type, category) });
      case 'PUT /api/page': {
        const { page, issues } = normalizePage({ ...(body.page as object), title: 'template' });
        await store.setTemplate(id, page.blocks);
        return json({ page: await templateDoc(type, category), issues, ...(await lists()) });
      }
      case 'DELETE /api/page':
        // Back to the default page (a category's: back to the type's). Visitors keep what is published until it is published.
        await store.setTemplate(id, null);
        return json(await lists());
      case 'POST /api/publish':
        await store.publishTemplate(id);
        return json(await lists());
      case 'GET /api/template-words':
        // Its words in each other language (ADR 0152 d5), with the places it has.
        return json({ words: await store.templateWords(id), places: textPlaces((await store.template(id)) ?? []) });
      case 'PUT /api/template-words':
        return json({ words: await store.setTemplateWords(id, String(body.language ?? ''), body.words), ...(await lists()) });
      case 'POST /api/render': {
        const { page } = normalizePage({ ...(body.page as object), title: 'template' });
        return json(renderPostParts(await framed(), await siteStyle(body.try), await sampleEntry(type), await menu(), true, type, await entryLists(), await filled(page.blocks), true));
      }
      case 'POST /api/render-list': {
        // The type's list on the canvas while its template's list is open (ADR 0007): the entries as last left, kept by its condition (ADR 0109 d3).
        const drafts = await store.draftEntries(type.id);
        const kept = type.list?.where?.length ? queryEntries(type, drafts, type.list.where) : drafts;
        const bylines = await store.bylines();
        const posts = kept.map((post) => ({ ...post, ...(bylines[`${type.id}/${post.slug}`] ? { author: bylines[`${type.id}/${post.slug}`] } : {}) }));
        return json(renderListParts(await framed(), await siteStyle(body.try), type, posts, await menu()));
      }
    }
    return null;
  }

  /** A page of the site the program draws (ADR 0089 d5) is edited through the same calls, as `site:<page>`. */
  async function sitePageCalls(call: ContentCall): Promise<Response> {
    const { request, url, me, body, route, slug, asked } = call;
    if (me.role !== 'owner') return json({ error: 'only the owner may change this' }, 403);
    const id = asked.slice(SITE_PAGE_KIND.length);
    if (!isSitePage(id)) return json({ error: 'no such page of the site' }, 404);
    switch (route) {
      case 'GET /api/page':
        return json({ page: await sitePageDoc(id) });
      case 'PUT /api/page': {
        const { page, issues } = normalizePage({ ...(body.page as object), title: 'page' });
        await store.setSitePage(id, page.blocks);
        return json({ page: await sitePageDoc(id), issues, ...(await lists()) });
      }
      case 'DELETE /api/page':
        // Back to its own part alone. Visitors keep what is published until it is published.
        await store.setSitePage(id, null);
        return json(await lists());
      case 'POST /api/publish':
        await store.publishSitePage(id);
        return json(await lists());
      case 'POST /api/render': {
        const { page } = normalizePage({ ...(body.page as object), title: 'page' });
        const site = await store.site();
        const example = await ownExample(id, site.language, site.business?.currency || 'RON', await store.shopSettings(), { closed: await store.closed(), name: site.name });
        // The closed page is drawn as visitors get it (ADR 0139 d2): without the header, the footer or pop-ups.
        if (id === 'closed') return json(renderParts(closedSite(await framed()), await siteStyle(body.try), { ...page, slug: '_', layout: CLOSED_LAYOUT, blocks: withOwnPart(await filled(page.blocks)) }, [], true, await entryLists(), [], example));
        return json(renderParts(await framed(), await siteStyle(body.try), { ...page, slug: '_', blocks: withOwnPart(await filled(page.blocks)) }, await menu(), true, await entryLists(), [], example));
      }
    }
    return json({ error: 'not found' }, 404);
  }

  /** What was published of a page or an entry before, kept to be brought back into the editor. */
  async function versionCalls(call: ContentCall): Promise<Response> {
    const { request, url, me, body, route, slug, asked } = call;
    const type = asked === 'page' ? null : await store.type(asked === 'post' ? POSTS_TYPE : asked);
    const kind = type?.id ?? 'page';
    if (route === 'GET /api/versions') return json({ versions: await store.versions(kind, slug) });
    const raw = await store.version(kind, slug, url.searchParams.get('at') ?? '');
    if (!raw) return json({ error: 'no such version' }, 404);
    if (type) return json({ page: normalizePost(raw, undefined, type).post });
    // A translation's versions are its page's (ADR 0032 d5): shown in its language.
    const found = await store.locate(slug);
    const kept = normalizePage(raw).page;
    const shown = found?.translated ? translatedPage(await store.site(), kept, found.language) : null;
    return json({ page: shown ? asPage(shown) : kept });
  }

  /** An entry of a content type is edited through the same calls as a page; `kind` names its type. */
  async function entryCalls(call: ContentCall): Promise<Response | null> {
    const { request, url, me, body, route, slug, asked } = call;
    const type = await store.type(asked === 'post' ? POSTS_TYPE : asked);
    /** What the editor is told of an entry in another language (ADR 0054): the entry, at `ro/<address>`, and what it is a translation of. */
    const asTranslation = (found: Awaited<ReturnType<Store['locateEntry']>>) =>
      found ? json({ page: found.post, translation: { of: found.of, language: found.language, split: found.split } }) : json({ error: 'no such entry' }, 404);
    switch (route) {
      case 'GET /api/page': {
        const post = await store.entryDraft(type.id, slug);
        return post ? json({ page: post }) : asTranslation(await store.locateEntry(type.id, slug));
      }
      case 'POST /api/translate': {
        const found = await store.translateEntry(type.id, String(body.slug ?? ''), String(body.language ?? ''));
        return json({ page: found.post, translation: { of: found.of, language: found.language, split: found.split }, ...(await lists()) });
      }
      case 'POST /api/split': {
        const found = await store.splitEntryTranslation(type.id, String(body.of ?? ''), String(body.language ?? ''));
        return json({ page: found.post, translation: { of: found.of, language: found.language, split: found.split }, ...(await lists()) });
      }
      case 'PUT /api/page': {
        if (isObject(body.translation)) {
          const found = await store.saveEntryTranslation(type.id, String(body.translation.of ?? ''), String(body.translation.language ?? ''), body.page);
          return json({ page: found.post, translation: { of: found.of, language: found.language, split: found.split }, issues: [], ...(await lists()) });
        }
        const { post, issues } = normalizePost(body.page, undefined, type);
        if (!post.title || !post.slug) return json({ error: 'an entry has a title', issues }, 400);
        if (body.create === true && (await store.entryDraft(type.id, post.slug))) return json({ error: 'an entry with this address already exists' }, 409);
        return json({ page: await store.saveEntry(type.id, body.page, me.id), issues, ...(await lists()) });
      }
      case 'DELETE /api/page': {
        // A translation goes alone; the entry stays (ADR 0054).
        const found = await store.locateEntry(type.id, slug);
        if (found) await store.deleteEntryTranslation(type.id, found.of, found.language);
        else await store.putInTrash(type.id, slug, me.id);
        return json(await lists());
      }
      case 'POST /api/publish':
        try {
          await store.publishEntry(type.id, String(body.slug ?? ''));
        } catch (error) {
          // What its fields break, each said where it is, for the editor to show beside the field (ADR 0109 d1).
          if (error instanceof FieldRulesError) return json({ error: error.message, fields: error.issues }, 422);
          throw error;
        }
        return json(await lists());
      case 'POST /api/render': {
        // An entry in another language is drawn in it: its type's name and address there, and that language's menu (ADR 0054).
        const site = await store.site();
        const at = isObject(body.page) ? String(body.page.slug ?? '') : '';
        const language = languageOf(site, at);
        const local = language === site.language ? type : typeIn(site, type, language);
        const raw = isObject(body.page) ? { ...body.page, slug: language === site.language ? at : at.slice(prefixOf(language).length + 1) } : body.page;
        const post = normalizePost(raw, new Date().toISOString().slice(0, 10), local).post;
        // Drawn in the page of its first category that has one (ADR 0152 d4), else its type's.
        const main = language === site.language ? post : ((await store.locateEntry(type.id, at)) ? await store.entryDraft(type.id, (await store.locateEntry(type.id, at))?.of ?? '') : null);
        const template = await store.entryTemplate(type.id, (main ?? post).categories, false, language === site.language ? '' : language);
        const setting = language === site.language ? null : pageSetting(site, prefixOf(language), await store.pages(), await menuLists());
        // Its byline as the site will show it (ADR 0055 d3); a translation's is its entry's.
        const author = (await store.bylines())[`${type.id}/${(await store.locateEntry(type.id, at))?.of ?? at}`];
        return json(renderPostParts(await framed(setting?.site), await siteStyle(), { ...post, ...(author ? { author } : {}), blocks: await filled(post.blocks, language) }, setting?.menu ?? (await menu()), true, local, await entryLists(), template && (await filled(template, language))));
      }
    }
    return null;
  }

  /** A page, and the calls that are not about one thing edited: the lists, the check, forms, redirects, the style, the site. */
  async function pageCalls(call: ContentCall): Promise<Response> {
    const { request, url, me, body, route, slug, asked } = call;
    switch (route) {
      // The builder's lists alone, after a save or a publish made through the public API (ADR 0104 d2).
      case 'GET /api/lists':
        return json(await lists());
      case 'GET /api/state':
        return json(await state(me));
      case 'GET /api/check':
        // "Ready to publish" (ADR 0162): the site as it would be with every draft published, and what it would get wrong.
        try {
          return json({ check: await readiness({ store, examples: exampleSentences, security: people && me.role === 'owner' ? () => security(me) : null }) });
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 409);
        }
      case 'POST /api/check/fix':
        try {
          return json(await applyFix(store, body, me.role === 'owner'));
        } catch (error) {
          if (error instanceof FixRefused) return json({ error: error.message }, 409);
          throw error;
        }
      case 'GET /api/page': {
        const page = await store.draft(slug);
        if (page) return json({ page });
        // A translation is a page of its own address, written over its page (ADR 0032).
        const found = await store.locate(slug);
        return found ? json({ page: asPage(found), translation: translationOf(found) }) : json({ error: 'no such page' }, 404);
      }
      case 'POST /api/translate': {
        const found = await store.translate(String(body.slug ?? ''), String(body.language ?? ''));
        return json({ page: asPage(found), translation: translationOf(found), ...(await lists()) });
      }
      case 'POST /api/split': {
        const found = await store.splitTranslation(String(body.of ?? ''), String(body.language ?? ''));
        return json({ page: asPage(found), translation: translationOf(found), ...(await lists()) });
      }
      case 'PUT /api/page': {
        if (isObject(body.translation)) {
          const found = await store.saveTranslation(String(body.translation.of ?? ''), String(body.translation.language ?? ''), body.page);
          return json({ page: asPage(found), translation: translationOf(found), issues: [], ...(await lists()) });
        }
        const { page, issues } = normalizePage(body.page);
        if (!page.title) return json({ error: 'a page has a title', issues }, 400);
        // A new page may not silently replace an existing one.
        if (body.create === true && (await store.draft(page.slug))) return json({ error: 'a page with this address already exists' }, 409);
        const site = await store.site();
        const problem = slugProblem(site, page.slug, reservedSlugs(site));
        if (problem) return json({ error: problem }, 409);
        return json({ page: await store.savePage(page), issues, ...(await lists()) });
      }
      case 'DELETE /api/page':
        if ((await store.locate(slug))?.translated) await store.deletePage(slug);
        else await store.putInTrash('page', slug, me.id);
        return json(await lists());
      case 'POST /api/move': {
        // A page at a new address (ADR 0036): what visitors knew leads there. An entry too, named by its type (ADR 0152 d1).
        const page = typeof body.kind === 'string' && body.kind !== 'page' ? await store.moveEntry(body.kind, String(body.from ?? ''), String(body.to ?? '')) : await store.movePage(String(body.from ?? ''), String(body.to ?? ''));
        return json({ page, ...(await lists()), redirects: await store.redirects() });
      }
      case 'GET /api/forms':
        return json(await formsState());
      case 'PUT /api/forms':
        // A form a page shows is kept (ADR 0049 d1): the reason says where.
        try {
          await store.setForms(body.forms);
        } catch (error) {
          // A formula that does not read (ADR 0153 d4) is the request's fault, not a conflict.
          return json({ error: error instanceof Error ? error.message : String(error) }, error instanceof FormulaError ? 400 : 409);
        }
        return json(await formsState());
      // Blocks kept as ready-made (ADR 0107 d8): everyone who edits pages may use them and keep more.
      case 'GET /api/parts':
        return json({ parts: await store.keptParts() });
      case 'PUT /api/parts':
        return json({ parts: await store.setKeptParts(body.parts) });
      case 'GET /api/redirects':
        return json({ redirects: await store.redirects() });
      case 'PUT /api/redirects':
        return json({ redirects: await store.setRedirects(body.redirects) });
      // A list brought in whole (ADR 0142 d1): CSV, or a host's `_redirects`; each line not kept is named.
      case 'POST /api/redirects/import': {
        const brought = importRedirects(await store.redirects(), str(body.text, 2_000_000));
        return json({ ...brought, redirects: await store.setRedirects(brought.redirects) });
      }
      // Every page and entry with what it says to search engines, written in one table (ADR 0077 d2).
      case 'GET /api/seo':
        return json({ rows: await seoRows(store) });
      case 'PUT /api/seo':
        return json({ row: await setSeo(store, body) });
      // The addresses visitors asked for that the site does not have (ADR 0063 d1).
      case 'GET /api/not-found':
        return json({ notFound: await notFoundLikely() });
      case 'DELETE /api/not-found':
        await store.forgetNotFound(url.searchParams.get('path'));
        return json({ notFound: await notFoundLikely() });
      case 'POST /api/publish': {
        // Example words of a ready-made part left as they were are not published (ADR 0107 d1).
        const draft = await store.draft(String(body.slug ?? ''));
        // And a ready-made site's example sentences, in every language it carries (ADR 0123 p2).
        const examples = draft ? exampleWordsIn(draft.blocks, await exampleSentences()) : [];
        if (examples.length) return json({ error: `the page still holds example words: replace or delete "${examples.slice(0, 3).join('", "')}"${examples.length > 3 ? ` and ${examples.length - 3} more` : ''}`, examples }, 409);
        await store.publish(String(body.slug ?? ''));
        return json(await lists());
      }
      case 'POST /api/render': {
        // Drawn from what the admin holds, cleaned first: the canvas shows what would be saved.
        const { page } = normalizePage(body.page);
        // Drawn in its own language, with that language's menu and words (ADR 0024).
        const setting = pageSetting(await store.site(), page.slug, await store.pages(), await menuLists());
        return json(renderParts(await framed(setting.site), await siteStyle(body.try), { ...page, blocks: await filled(page.blocks, setting.site.language) }, setting.menu, true, await entryLists(), setting.alternates));
      }
      // `/api/theme` and a body's `theme` are the names before ADR 0121, still taken.
      case 'PUT /api/style':
      case 'PUT /api/theme':
        await store.setSiteStyle(body.style ?? body.theme);
        return json(await state(me));
      case 'POST /api/style/publish':
      case 'POST /api/theme/publish':
        await store.publishSiteStyle();
        return json(await state(me));
      case 'GET /api/columns': {
        // The columns an extension's trait adds to a type's list (ADR 0089 step 4), for the entries shown.
        const type = (await store.site()).types.find((one) => one.id === (url.searchParams.get('type') ?? ''));
        if (!type) return json({ error: 'there is no such content type' }, 404);
        // What an extension keeps of its own (who enrolled) is the owner's and the editors' to read.
        if (!writesAll(me.role)) return json({ columns: [] });
        const slugs = (url.searchParams.get('entries') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 100);
        return json({ columns: await extensions.typeColumns(type, slugs, (url.searchParams.get('l') ?? '').slice(0, 20) || 'en') });
      }
      case 'GET /api/closed': {
        // Who sees the site (ADR 0139): the owner's alone, with the link that lets someone in, when one was made.
        const secret = await store.closedSecret();
        return json({ closed: await store.closed(), link: secret ? `/_/open/${secret}` : '' });
      }
      case 'POST /api/languages': {
        // A language of the community's list, downloaded and checked (ADR 0137 d4): the owner's, as an extension is.
        const language = String(body.language ?? '').slice(0, 20);
        try {
          await downloadLanguage(language);
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 400);
        }
        return json(await state(me));
      }
      case 'PUT /api/closed':
        await store.setClosed(body.closed ?? null);
        return json(await state(me));
      case 'POST /api/closed/link':
        // A new link: the ones made before stop working (d3).
        return json({ link: `/_/open/${await store.newClosedSecret()}` });
      case 'PUT /api/site':
        await store.setSite(body.site);
        await store.keepTraits();
        return json(await state(me));
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** The addresses not found, each with the page a visitor most likely meant (ADR 0142 d6): among what is published. */
  const notFoundLikely = async (): Promise<(NotFound & { likely?: string })[]> => {
    const missing = await store.notFound();
    if (!missing.length) return missing;
    const pages = (await seoRows(store)).filter((row) => row.published).map((row) => row.path);
    return missing.map((item) => {
      const likely = likelyPage(item.path, pages);
      return likely ? { ...item, likely } : item;
    });
  };

  return { contentApi };
}

export type EditorBuilderParts = ReturnType<typeof editorBuilderParts>;
