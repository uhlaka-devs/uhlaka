/**
 * What the admin reads of the site, for the editor (`startEditor`): the lists
 * of pages, entries, menus, forms and templates, a page as the builder edits
 * it, the extensions and their catalog as one person sees them, the state the
 * admin starts from, and the notes between colleagues (ADR 0160). Part of
 * `startEditor`, moved here with its text unchanged; it takes what it shares
 * with the other parts from `parts`.
 */
import { keptElsewhere } from './backup.ts';
import { colleagueNoteMail, siteMailer } from './site-mail.ts';
import { openMailQueue } from './mail-queue.ts';
import { SECTION_KIND, type Block, cleanSeo, type Form, fillSections, fillDocuments, withAreas, type Site, type PlacedPage, extensionAsks, missingTypes, type ContentType, defaultTemplate, type Page, type Post, contentTypes, listPath, type MenuList, normalizePost, pagesIn, POSTS_TYPE, defaultSitePage, SITE_PAGE_KIND, SITE_PAGES, type SitePage } from '../core/index.ts';
import type { EntryLists } from '../blocks/editing.ts';
import { type MenuItem, menuOf } from './document.ts';
import { sitePageTitle } from './site-pages.ts';
import { languages } from './languages.ts';
import { proposalNow } from './proposals.ts';
import { changes } from './same-origin.ts';
import { accounts, shown } from './accounts.ts';
import { colleagueNotes } from './notes.ts';
import { type Store, type User, writesAll } from './store.ts';
import { reportsOf } from '../view/index.ts';
import { newer, outsideRange } from './update.ts';
import { catalog, changesSince } from './catalog.ts';
import { fingerprint } from './signature.ts';
import { text } from './editor-common.ts';
import type { EditorCore } from './editor-common.ts';

export function editorContentParts(parts: EditorCore) {
  const { backed, listed, mailEnvironment, offeredLanguages, options, people, publicAddress, readyStyles, shared, shop, siteStore, siteStyle, spoken, store, uploaded } = parts;

  /** Each content type's entries, by the type's name. */
  const allEntries = async (): Promise<Record<string, Listed>> => {
    const out: Record<string, Listed> = {};
    // Each entry says which link to it (ADR 0052 d4), so deleting it is never a surprise.
    const uses = await store.linkedFrom();
    // Who wrote each, and where it is in its review (ADR 0055).
    const authors = await store.entryAuthors();
    const reviews = new Map((await store.reviews()).map((r) => [`${r.type}/${r.slug}`, { state: r.state, note: r.note, at: r.at }]));
    for (const type of contentTypes(await store.site())) {
      out[type.id] = (await store.entries(type.id)).map((entry) => {
        const key = `${type.id}/${entry.slug}`;
        return { ...entry, ...(uses.get(key) ? { usedBy: uses.get(key) } : {}), ...(authors.get(key) ? { author: authors.get(key) } : {}), ...(reviews.get(key) ? { review: reviews.get(key) } : {}) };
      });
    }
    return out;
  };

  // The menu as the editor shows it: from the drafts, with each content type as soon as it has an entry.
  const menuLists = async (): Promise<MenuList[]> => {
    const entries = await allEntries();
    return contentTypes(await store.site())
      .filter((type) => (entries[type.id]?.length ?? 0) > 0)
      .map((type): MenuList => ({ id: type.id, title: type.name, href: listPath(type) }));
  };

  /** The main language's menu: entries are in it (ADR 0024). */
  const menu = async (): Promise<MenuItem[]> => {
    const site = await store.site();
    return menuOf(site, pagesIn(site, site.language, await store.pages()), await menuLists());
  };

  // What a block that lists entries shows in the editor: the drafts, so a post just written is there.
  const entryLists = async (): Promise<EntryLists> => {
    const out: EntryLists = {};
    for (const type of contentTypes(await store.site())) out[type.id] = { type, entries: await store.draftEntries(type.id) };
    return out;
  };

  /** Every list the admin shows: the pages, and each content type's entries by the type's name. */
  /** Each type's own page (ADR 0015): whether it has one, and whether visitors see what is being worked on. */
  const templates = async (): Promise<Record<string, { custom: boolean; published: boolean; changed: boolean }>> => {
    const state = (draft: unknown, live: unknown) => ({ custom: draft !== null, published: live !== null || draft === null, changed: JSON.stringify(draft) !== JSON.stringify(live) });
    // Asked all at once: on D1 each read is a trip, and none waits for another.
    // Its words in the other languages (ADR 0152 d5) are part of what changed.
    const types = await Promise.all(
      contentTypes(await store.site()).map(async (type) => {
        const [draft, live, changed] = await Promise.all([store.template(type.id), store.publishedTemplate(type.id), store.templateChanged(type.id)]);
        return [type.id, { ...state(draft, live), changed }] as const;
      }),
    );
    // A page for one of a type's categories (ADR 0152 d4), as `<type>@<category>`: listed while it has a draft or is published.
    const categories = (
      await Promise.all(
        contentTypes(await store.site())
          .filter((type) => type.categories)
          .map(async (type) => {
            const [drafts, live] = await Promise.all([store.categoryTemplates(type.id), store.categoryTemplates(type.id, true)]);
            return Promise.all([...new Set([...Object.keys(drafts), ...Object.keys(live)])].map(async (category) => [`${type.id}@${category}`, { ...state(drafts[category] ?? null, live[category] ?? null), changed: await store.templateChanged(`${type.id}@${category}`) }] as const));
          }),
      )
    ).flat();
    // The pages of the site (ADR 0089 d5), as `site:<page>`: no type's name has a colon.
    const pages = await Promise.all(SITE_PAGES.map(async (id) => [`${SITE_PAGE_KIND}${id}`, state(...(await Promise.all([store.sitePage(id), store.publishedSitePage(id)])))] as const));
    return Object.fromEntries([...types, ...categories, ...pages]);
  };

  /** The forms, where each is shown, and how many messages each has (ADR 0049). */
  const formsState = async (): Promise<{ forms: Form[]; usedOn: Record<string, string[]>; counts: Record<string, number> }> => {
    const counts: Record<string, number> = {};
    for (const m of await store.messages()) counts[m.form] = (counts[m.form] ?? 0) + 1;
    return { forms: await store.forms(), usedOn: Object.fromEntries(await store.formUses()), counts };
  };

  const lists = async (): Promise<{ pages: Awaited<ReturnType<Store['pages']>>; sections: Awaited<ReturnType<Store['sections']>>; forms: { name: string; title: string }[]; posts: Listed; entries: Record<string, Listed>; templates: Awaited<ReturnType<typeof templates>> }> => {
    // Asked all at once: on D1 each read is a trip, and none waits for another.
    const [pages, sections, forms, posts, entries, kept] = await Promise.all([
      store.pages(),
      store.sections(),
      store.forms(),
      // A site may have no posts (ADR 0025): it then lists none, rather than failing to open the admin.
      store.site().then((site) => (contentTypes(site).some((t) => t.id === POSTS_TYPE) ? store.posts() : [])),
      allEntries(),
      templates(),
    ]);
    return { pages, sections, forms: forms.map((f) => ({ name: f.name, title: f.title })), posts, entries, templates: kept };
  };

  /** Blocks as the canvas draws them: each section block with its section's drafts, in the language (ADR 0033). */
  /** The site with what its layouts' sections hold (ADR 0035), from the drafts, in its language. */
  const framed = async (site?: Site): Promise<Site> => {
    // A product's Buy part is drawn on the canvas as the site will show it, while the shop is on (ADR 0065 d3).
    const selling = await shop.shown();
    const levels = ((await store.visitorSettings()) as { levels?: { id?: unknown; name?: unknown }[] } | null)?.levels ?? [];
    const levelNames = Object.fromEntries(levels.filter((l) => typeof l.id === 'string' && typeof l.name === 'string').map((l) => [l.id as string, l.name as string]));
    const drawn = { ...(site ?? (await store.site())), formDefs: await store.formsByName(), extensionBlocks: await store.extensionBlocks(), levelNames, ...(selling ? { shop: selling } : {}) };
    return withAreas(drawn, await store.draftSections(), drawn.language);
  };

  // A Documents block that shows a category shows its documents in the editor too (ADR 0169 d9), as they are now.
  const documented = async (blocks: Block[]): Promise<Block[]> => fillDocuments(blocks, { documents: await store.libraryDocuments(), categories: await store.documentCategories() });
  const filled = async (blocks: Block[], language?: string): Promise<Block[]> => documented(fillSections(blocks, await store.draftSections(), language ?? (await store.site()).language));

  /** A page at its address as the builder edits it: no more than a page. */
  const asPage = (p: PlacedPage): Page => ({ slug: p.slug, title: p.title, description: p.description, inMenu: p.inMenu, blocks: p.blocks, ...cleanSeo(p) });

  /** What the builder is told of a translation: the page it is of, its language, whether it is split. */
  const translationOf = (p: PlacedPage) => ({ of: p.of, language: p.language, split: p.split });

  /** A type's page as the builder edits it: a page whose blocks are the type's page, named after the type. */
  const templateDoc = async (type: ContentType, category = ''): Promise<Page> => ({
    slug: category ? `${type.id}@${category}` : type.id,
    title: `${type.singular} page`,
    description: '',
    inMenu: false,
    // A category's page starts from the type's (ADR 0152 d4).
    blocks: (category ? await store.template(`${type.id}@${category}`) : null) ?? (await store.template(type.id)) ?? defaultTemplate(),
  });

  /** A page of the site (ADR 0089 d5) as the builder edits it: a page whose blocks surround its own part. */
  const sitePageDoc = async (id: SitePage): Promise<Page> => ({
    slug: id,
    title: sitePageTitle(id, (await store.site()).language),
    description: '',
    inMenu: false,
    blocks: (await store.sitePage(id)) ?? defaultSitePage(),
  });

  /** What a type's page is drawn with in the builder: its newest entry, or an example when it has none. */
  const sampleEntry = async (type: ContentType): Promise<Post> =>
    (await store.draftEntries(type.id))[0] ??
    normalizePost(
      { slug: 'example', title: `An example ${type.singular.toLowerCase()}`, excerpt: '', blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: `What a ${type.singular.toLowerCase()} says goes here.` }] }] } }] },
      new Date().toISOString().slice(0, 10),
      type,
    ).post;

  /**
   * The extensions as the admin shows them. The owner sees each one, with what
   * it asked for and its screens; an editor sees what the ones turned on offer
   * in the editor.
   */
  const extensionsFor = async (me: User) => {
    const siteTypes = me.role === 'owner' ? (await store.site()).types : [];
    const listed = (await store.extensions()).filter((e) => me.role === 'owner' || e.enabled);
    // Turned off by the program after it crashed too often, and why (ADR 0110 d2): the owner's to see.
    const stoppedOf = new Map(me.role === 'owner' ? await Promise.all(listed.filter((e) => !e.enabled).map(async (e) => [e.manifest.name, await store.extensionStopped(e.manifest.name)] as const)) : []);
    return listed
      .map(({ manifest, sha256, enabled, installedAt, outside, signature }) => {
        // An editor opens an extension's reports, and runs the actions they name (ADR 0062 d8).
        const reports = me.role === 'editor' ? reportsOf(manifest) : [];
        return {
          name: manifest.name,
          displayName: manifest.displayName,
          description: manifest.description,
          version: manifest.version,
          publisher: manifest.publisher,
          enabled,
          actions: manifest.actions.filter((a) => me.role === 'owner' || a.on || reports.includes(a.name)).map(({ name, label, on, ask, each }) => ({ name, label, on, ask, each })),
          messages: manifest.messages,
          // The blocks it adds to the site's pages (ADR 0062 d6), which any author places.
          blocks: manifest.blocks.map(({ name, label, group, asks }) => ({ name, label, group, ...(asks ? { asks } : {}) })),
          // The ready-made templates it brings for its types (ADR 0090 d5), offered in Design → Templates.
          templates: manifest.types.flatMap((type) => (type.templates ? [{ trait: type.trait, ...type.templates }] : [])),
          ...(me.role === 'owner'
            ? {
                sha256,
                installedAt,
                // Off for this version of the program, and why (ADR 0096 d4).
                outside,
                stopped: stoppedOf.get(manifest.name) ?? null,
                // The key it was signed by (ADR 0096 d2), by its fingerprint.
                signedBy: signature ? { key: signature.key, fingerprint: fingerprint(signature.publicKey) } : null,
                asks: extensionAsks(manifest),
                views: manifest.views,
                collections: manifest.collections,
                // The types it brings that the site lacks: named by the owner before it is turned on (ADR 0089 d1).
                unnamed: missingTypes(manifest, siteTypes),
                // The section of My account it shows a signed-in visitor (ADR 0089 d6).
                account: manifest.answers.find((a) => a.question === 'account.section')?.title ?? '',
              }
            : reports.length
              ? { views: manifest.views.filter((v) => v.type === 'report'), collections: [] }
              : {}),
        };
      });
  };

  /** What the list of extensions offers this site (ADR 0096 d3): each with the version installed, whether it is newer, and what changed since. */
  const catalogFor = async () => {
    const entries = await listed.entries();
    if (!entries) return { catalog: null };
    const installed = new Map((await store.extensions()).map((e) => [e.manifest.name, e.manifest.version]));
    return {
      catalog: entries.map((entry) => {
        const version = installed.get(entry.name) ?? null;
        return { ...entry, installed: version, newer: version !== null && newer(entry.version, version), outside: outsideRange(entry), changes: changesSince(entry, version) };
      }),
    };
  };

  const state = async (me: User): Promise<unknown> => ({
    extensions: await extensionsFor(me),
    site: await store.site(),
    siteStyle: await siteStyle(),
    siteStyleChanged: await store.siteStyleChanged(),
    ...(await readyStyles()),
    languages: languages(),
    // The community's languages not here yet (ADR 0137 d4): the owner may download one by choosing it.
    ...(spoken && me.role === 'owner' ? { offeredLanguages: await Promise.race([offeredLanguages().catch(() => []), Bun.sleep(1500).then(() => [])]) } : {}),
    me: shown(me),
    // Who may be named an entry's author, and whose name a list shows (ADR 0055 d2).
    people: (await store.users()).map((u) => ({ id: u.id, name: u.name || (writesAll(me.role) ? u.email : ''), role: u.role })),
    accounts: people !== null,
    // How an AI agent reaches the site (ADR 0103 d5): on one's own computer, the command and its site.
    ...(people ? {} : { siteFile: options.siteFile ?? '' }),
    shared: shared.status(),
    // A backup that failed is said at the top of the admin until one succeeds (ADR 0051 d6).
    backupFailed: me.role === 'owner' && backed !== null && (await backed.last())?.ok === false,
    // A static site lives only on the computer it is made on until a copy is kept elsewhere (ADR 0086 d8).
    alone: me.role === 'owner' && backed !== null && (await uploaded.settings()).reach === 'files' && !keptElsewhere(await backed.settings()),
    // The shop's settings (ADR 0065 d10): whether to show "sells" on a type and a product's fields.
    shop: await shop.settings(),
    // Whether visitor accounts are on (ADR 0064 d8): My account is then one of the pages of the site in Design (ADR 0089 d5).
    visitorAccounts: ((await store.visitorSettings()) as { on?: unknown } | null)?.on === true,
    // Whether the site is closed to visitors (ADR 0139 d8): said at the top of the admin to everyone in it.
    closed: await store.closed(),
    // The proposal this page of the admin works in, and how many wait for the owner's answer (ADR 0166).
    proposal: proposalNow(),
    proposalsWaiting: writesAll(me.role) ? await siteStore.proposalsWaiting() : 0,
    // How many conversations between colleagues wait for this person (ADR 0160 d3).
    notesWaiting: await noted.waiting(me),
    ...(await lists()),
  });

  /**
   * The row a page, a section or an entry the builder names is kept in
   * (ADR 0098 d1): its kind (`page`, `_section` or a type) and the address
   * of what it is a translation of, with the translation's language ('' for
   * the main one). Null for what is not kept that way: a
   * type's page, a page of the site.
   */
  async function rowOf(asked: string, slug: string): Promise<{ kind: string; slug: string; language: string } | null> {
    if (asked === 'page' || asked === SECTION_KIND) {
      const placed = asked === 'page' ? await store.locate(slug) : await store.locateSection(slug);
      return { kind: asked, slug: placed?.of ?? slug, language: placed?.translated ? placed.language : '' };
    }
    if (asked.startsWith('template:') || asked.startsWith(SITE_PAGE_KIND)) return null;
    const type = await store.type(asked === 'post' ? POSTS_TYPE : asked);
    const placed = await store.locateEntry(type.id, slug);
    return { kind: type.id, slug: placed?.of ?? slug, language: placed?.language ?? '' };
  }

  /** What the builder is told of someone: their name, or their address when they gave none. */
  const nameOf = async (id: string): Promise<string> => {
    const user = await store.user(id);
    return user ? user.name || user.email : '';
  };

  /** Notes between colleagues (ADR 0160), with the email that tells of one, through the site's queue. */
  const noted = colleagueNotes(store, {
    rowOf,
    tell: async (to, note) => {
      if (!publicAddress || !(await siteMailer(store, mailEnvironment))) return;
      const site = await store.site();
      const queue = await openMailQueue(store, mailEnvironment, options.log ?? console.log);
      const link = `${publicAddress}/admin/#at=${encodeURIComponent(`notes/${note.kind}/${note.address}`).replaceAll('%2F', '/')}`;
      for (const person of to) await queue.queue(person.email, 'note', colleagueNoteMail(site.adminLanguage || site.language, { name: person.name || person.email, who: note.who, site: site.name || new URL(publicAddress).host, title: note.title, note: note.text, link }));
    },
  });

  return { menuLists, menu, entryLists, formsState, lists, framed, filled, documented, asPage, translationOf, templateDoc, sitePageDoc, sampleEntry, extensionsFor, catalogFor, state, rowOf, nameOf, noted };
}

export type EditorContentParts = ReturnType<typeof editorContentParts>;

export type Listed = Awaited<ReturnType<Store['entries']>>;
