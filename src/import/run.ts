/**
 * Carries out an import plan (ADR 0009): fetches the images, writes the pages
 * and posts, and says what happened.
 *
 * Nothing already in the site is replaced. A page or post whose address is
 * taken is left as it is and named in the report, so running an import twice,
 * or into a site someone has started, loses no work.
 */
import { fillWaiting } from './filebase.ts';
import { authorPath, authorSlugs, combinations, type ContentType, type Coupon, FieldRulesError, MAX_BYTES, MEDIA_MAX_BYTES, type MenuNode, normalizeProduct, POSTS_TYPE, postsType, type Redirect, reservedSlugs, slugify, strictPath } from '../core/index.ts';
import { cleanEmail, type Store } from '../site/store.ts';
import { publicFetch } from '../site/public-address.ts';
import { raiser, withPrices } from './products-csv.ts';
import { type PlannedReview, withVat } from './woo.ts';
import type { ImportPlan } from './wxr.ts';

/**
 * Gets the bytes at an address, refusing more than `most` (an image's limit
 * when not said). Throws, with a reason a person can read, when it cannot.
 */
export type FetchImage = (url: string, most?: number) => Promise<Uint8Array>;

const megabytes = (bytes: number): string => `larger than ${Math.round(bytes / 1024 / 1024)} MB`;

export interface ImportReport {
  pages: number;
  posts: number;
  /** Entries of the content types the import added. */
  entries: number;
  /** Entries already in the site that took the file's version (ADR 0092); only a content file asked to replace has them. */
  updated?: number;
  /** Of those, how many were left unpublished. */
  drafts: number;
  /** A WooCommerce shop's (ADR 0136): products, coupons and reviews brought. */
  products?: number;
  coupons?: number;
  reviews?: number;
  /** Products already here whose prices or stock a CSV changed (ADR 0158 d3). */
  changed?: number;
  images: number;
  /** Documents copied into the library (ADR 0169 d10); absent when the plan had none. */
  documents?: number;
  /** A WP-Filebase package's (ADR 0169 d11): categories made, documents given a new version, Documents blocks filled. */
  categories?: number;
  versions?: number;
  filled?: number;
  redirects: number;
  menu: boolean;
  notes: string[];
}

const TIMEOUT_MS = 30_000;
/** An export file larger than this is refused by the editor. WordPress splits its exports long before. */
export const IMPORT_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Fetches pictures over the network, refusing what could not be an image
 * before reading it all. Only public addresses, each redirect checked again:
 * an export file names any address, the server's own network included.
 */
export function imageFetcher(send: (url: string, init: RequestInit) => Promise<Response> = publicFetch()): FetchImage {
  return async (url, most = MEDIA_MAX_BYTES) => {
    let at = url;
    let response = await send(at, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual' });
    for (let hops = 0; response.status >= 300 && response.status < 400 && response.headers.get('location'); hops++) {
      if (hops >= 5) throw new Error('the old site sent the picture on too many times');
      at = new URL(response.headers.get('location') as string, at).href;
      if (!/^https?:/.test(at)) throw new Error('the old site sent the picture somewhere that is not the web');
      response = await send(at, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual' });
    }
    if (!response.ok) throw new Error(`the old site answered ${response.status}`);
    // Said up front, it is refused before the download; a server that does not say is caught after.
    if (Number(response.headers.get('content-length') ?? 0) > most) throw new Error(megabytes(most));
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > most) throw new Error(megabytes(most));
    return bytes;
  };
}

/** Fetches pictures from the public web, and nowhere else. */
export const fetchImage: FetchImage = imageFetcher();

async function inTurns<T>(items: T[], workers: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, async () => {
      while (next < items.length) await work(items[next++] as T);
    }),
  );
}

/**
 * Every `src` in a document, passed through `to` (images are the only things
 * that carry one), and every other text passed through `other`: a link to a
 * document copied, in a paragraph or a field, is the whole text.
 */
function repoint<T>(value: T, to: (src: string) => string, other: (text: string) => string = (text) => text): T {
  if (typeof value === 'string') return other(value) as T;
  if (Array.isArray(value)) return value.map((v) => repoint(v, to, other)) as T;
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) out[key] = key === 'src' && typeof inner === 'string' ? to(inner) : repoint(inner, to, other);
  return out as T;
}

/** Up to 20 failures, one a line, for a note. */
const failures = (failed: string[]): string => `${failed.slice(0, 20).map((f) => `    ${f}`).join('\n')}${failed.length > 20 ? `\n    and ${failed.length - 20} more` : ''}`;

/**
 * What the shop does for an import of a WooCommerce shop (ADR 0136), given by
 * the server or the command line, so the import itself loads nothing of it.
 */
export interface ShopImporter {
  /**
   * Turns the shop on, with the type that sells (made as planned when there
   * is none), and says the site's VAT rates and main currency; a reason
   * instead when the products cannot come (another currency).
   */
  open(type: ContentType, currency: string, reviews: boolean): Promise<{ type: ContentType; rates: number[]; vat: boolean; currency: string; note?: string } | { refused: string }>;
  /** Sets what is left of a product just written, by combination. */
  stock(type: string, slug: string, stock: Record<string, number>): Promise<void>;
  /** Changes what is left of a product already here, by combination, as when the owner types it: buyers who wait are told (ADR 0158 d3). */
  restock(type: string, slug: string, stock: Record<string, number>): Promise<void>;
  /** Adds the coupons whose code the shop does not have yet; how many were added. */
  coupons(list: Coupon[]): Promise<number>;
  /** Adds the reviews not brought before, shown at once; how many were added. */
  reviews(type: string, list: PlannedReview[]): Promise<number>;
}

export interface ImportOptions {
  /** How images are fetched; null leaves every image pointing at the old site. */
  fetchImage: FetchImage | null;
  /** The site was just created: take its name, language, address and menu from the old one. */
  fresh: boolean;
  /** The site holds only the pages every new site starts with (`hasNothingOwn`): one at an address the old site has takes the old site's page (ADR 0161). */
  starter?: boolean;
  /** Called as each image or document is done, for a sign of life on a long import. */
  onImage?: (done: number, total: number) => void;
  /** The shop, for a plan that brings a WooCommerce shop's products (ADR 0136); without it they are left out. */
  shop?: ShopImporter | null;
  /** What a CSV changes of the products already here (ADR 0158 d3); absent, nothing. */
  change?: { prices: boolean; stock: boolean };
}

export async function runImport(store: Store, plan: ImportPlan, options: ImportOptions): Promise<ImportReport> {
  const notes = [...plan.notes];

  // Images and documents first: a page is written once, already pointing at this site's copy.
  const stored = new Map<string, string>();
  const failed: string[] = [];
  // Documents (ADR 0169 d10) go into the library, and links lead to their fixed address.
  // One an image's place already brings (a field's file) comes that way.
  const documents = (plan.documents ?? []).filter((d) => !plan.images.includes(d.url));
  const filed = new Map<string, string>();
  const unfiled: string[] = [];
  if (options.fetchImage) {
    const fetchOne = options.fetchImage;
    const total = plan.images.length + documents.length;
    let done = 0;
    const labelOf = (url: string): string => {
      try {
        return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
      } catch {
        return '';
      }
    };
    const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));
    await inTurns(plan.images, 4, async (url) => {
      try {
        stored.set(url, (await store.addMedia(await fetchOne(url), labelOf(url), true)).path);
      } catch (error) {
        failed.push(`${url} (${reason(error)})`);
      }
      options.onImage?.(++done, total);
    });
    // Fetched four at a time, kept one at a time: the same file under two addresses becomes one document.
    let keeping: Promise<unknown> = Promise.resolve();
    const keep = <T>(work: () => Promise<T>): Promise<T> => {
      const next = keeping.then(work, work);
      keeping = next.catch(() => {});
      return next;
    };
    await inTurns(documents, 4, async ({ url, title, hidden }) => {
      try {
        const bytes = await fetchOne(url, MAX_BYTES.document);
        filed.set(url, (await keep(() => store.addDocument(bytes, { label: labelOf(url), title, published: !hidden }))).path);
      } catch (error) {
        unfiled.push(`${url} (${reason(error)})`);
      }
      options.onImage?.(++done, total);
    });
    const held = documents.filter((d) => d.hidden && filed.has(d.url)).length;
    if (held) notes.push(`${held === 1 ? 'One document belonged' : `${held} documents belonged`} to a page or post that was not public, so ${held === 1 ? 'it came' : 'they came'} unpublished. Publish ${held === 1 ? 'it' : 'them'} in Media if visitors should see ${held === 1 ? 'it' : 'them'}.`);
    if (failed.length) notes.push(`${failed.length} images could not be copied and still point at the old site:\n${failures(failed)}`);
    if (unfiled.length) notes.push(`${unfiled.length === 1 ? 'One document' : `${unfiled.length} documents`} could not be copied into Media, and ${unfiled.length === 1 ? 'its links still point' : 'their links still point'} at the old site:\n${failures(unfiled)}`);
  } else if (plan.images.length || documents.length) {
    const what = [plan.images.length ? `${plan.images.length} images` : '', documents.length ? (documents.length === 1 ? '1 document' : `${documents.length} documents`) : ''].filter(Boolean).join(' and ');
    notes.push(`${what} were not copied (you asked for that) and still point at the old site. They will break when the old site is gone.`);
  }
  // A field's file (Advanced Custom Fields) that is a document takes its fixed address too.
  const src = (address: string): string => stored.get(address) ?? filed.get(address) ?? address;
  // A link to a document copied, kept with its `#page=2`.
  const linked = (text: string): string => {
    if (!(filed.size + stored.size) || !/^https?:\/\//.test(text)) return text;
    const hash = text.indexOf('#');
    const address = hash < 0 ? text : text.slice(0, hash);
    const path = filed.get(address) ?? stored.get(address);
    return path ? `${path}${hash < 0 ? '' : text.slice(hash)}` : text;
  };
  const moved = <T>(value: T): T => repoint(value, src, linked);

  const kept: string[] = [];
  let pages = 0;
  let posts = 0;
  let drafts = 0;

  // Content types the owner asked for, added beside whatever the site already has. They come
  // first, so a type the site refuses (a page already lives at its address) is known before its entries.
  const added: typeof plan.types = [];
  // A field that links to entries of another type waits until every type is there (ADR 0150).
  const linking = (type: ContentType): boolean => type.fields.some((f) => f.kind === 'entries');
  for (const type of plan.types) {
    const site = await store.site();
    if (!site.types.some((t) => t.id === type.id)) {
      try {
        await store.setSite({ ...site, types: [...site.types, { ...type, fields: type.fields.filter((f) => f.kind !== 'entries') }] });
      } catch (error) {
        notes.push(`The content type "${type.name}" was not added, and its entries were not imported: ${error instanceof Error ? error.message : String(error)}.`);
        continue;
      }
    }
    added.push(type);
  }
  // The site's own types that a category or a kind was mapped onto (ADR 0150), with the fields they gain.
  for (const { id, fields } of plan.into ?? []) {
    const site = await store.site();
    const type = site.types.find((t) => t.id === id);
    if (!type) {
      notes.push(`The content type "${id}" is not in the site any more, so the entries meant for it were not imported.`);
      continue;
    }
    const grown = { ...type, fields: [...type.fields, ...fields.filter((f) => !type.fields.some((own) => own.key === f.key))] };
    if (grown.fields.length > type.fields.length) await store.setSite({ ...site, types: site.types.map((t) => (t.id === id ? grown : t)) });
    added.push(grown);
  }
  if (added.some(linking)) {
    const site = await store.site();
    const full = new Map(added.map((t) => [t.id, t]));
    await store.setSite({ ...site, types: site.types.map((t) => (full.has(t.id) && linking(full.get(t.id) as ContentType) ? { ...t, fields: (full.get(t.id) as ContentType).fields } : t)) });
  }

  // The posts go in the site's posts type; where the owner removed it, it comes back for them (ADR 0025).
  let postsKept = true;
  const now = await store.site();
  if (plan.posts.length > 0 && !now.types.some((t) => t.id === POSTS_TYPE)) {
    try {
      await store.setSite({ ...now, types: [...now.types, postsType()] });
    } catch (error) {
      postsKept = false;
      notes.push(`The posts were not imported: ${error instanceof Error ? error.message : String(error)}.`);
    }
  }

  // The languages Polylang or WPML kept the site in (ADR 0117 d7): a new site takes them; one that has its own keeps them,
  // and what is in a language it lacks is left out, and said.
  const wanted = plan.site.languages ?? [];
  if (wanted.length && options.fresh) {
    const site = await store.site();
    await store.setSite({ ...site, language: plan.site.language || site.language, languages: [...new Set([...site.languages, ...wanted])].filter((l) => l !== (plan.site.language || site.language)) });
  }
  const have = new Set([(await store.site()).language, ...(await store.site()).languages]);
  const dropped = new Set<string>();
  const inLanguages = <T extends { translations?: Record<string, unknown>; only?: string; slug: string }>(item: T): T | null => {
    if (item.only && !have.has(item.only)) {
      dropped.add(item.only);
      return null;
    }
    if (!item.translations) return item;
    const kept = Object.fromEntries(Object.entries(item.translations).filter(([language]) => have.has(language) || (dropped.add(language), false)));
    return { ...item, translations: kept };
  };
  plan = {
    ...plan,
    pages: plan.pages.flatMap((page) => {
      const language = /^([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\//.exec(page.slug)?.[1];
      if (language && wanted.includes(language) && !have.has(language)) return dropped.add(language), [];
      return inLanguages(page) ?? [];
    }),
    posts: plan.posts.flatMap((post) => inLanguages(post) ?? []),
    entries: Object.fromEntries(Object.entries(plan.entries).map(([id, list]) => [id, list.flatMap((entry) => inLanguages(entry) ?? [])])),
    ...(plan.shop ? { shop: { ...plan.shop, products: plan.shop.products.flatMap((product) => inLanguages(product) ?? []) } } : {}),
  };
  if (dropped.size) notes.push(`This site is not in ${[...dropped].join(', ')}: what the old site kept in ${dropped.size === 1 ? 'that language' : 'those languages'} was left out. Add the language in Settings and import again to bring it.`);

  const reserved = new Set(reservedSlugs(await store.site()));
  for (const { publish, ...page } of plan.pages) {
    if ((!options.starter && (await store.draft(page.slug))) || reserved.has(page.slug)) {
      kept.push(`the page "${page.title}"`);
      continue;
    }
    const saved = await store.savePage(moved(page));
    if (publish) await store.publish(saved.slug);
    else drafts++;
    pages++;
  }
  // Who wrote what comes as a person without access, or as the one here with the same address (ADR 0056 d6).
  const people = new Map<string, string>();
  let addedPeople = 0;
  for (const author of plan.authors) {
    const email = cleanEmail(author.email) || `${slugify(author.login) || 'author'}@authors.invalid`;
    const found = (await store.users()).find((u) => u.email === email);
    if (found) people.set(author.login, found.id);
    else {
      people.set(author.login, (await store.addUser({ email, name: author.name, role: 'author' })).id);
      addedPeople++;
    }
  }
  const signed: [string, string, string][] = [];
  for (const { publish, author, ...post } of postsKept ? plan.posts : []) {
    if (await store.postDraft(post.slug)) {
      kept.push(`the post "${post.title}"`);
      continue;
    }
    const saved = await store.savePost(moved(post));
    if (author && people.has(author)) signed.push([POSTS_TYPE, saved.slug, people.get(author) as string]);
    if (publish) await store.publishPost(saved.slug);
    else drafts++;
    posts++;
  }
  let entries = 0;
  for (const type of added) {
    for (const { publish, author, ...entry } of plan.entries[type.id] ?? []) {
      if (await store.entryDraft(type.id, entry.slug)) {
        kept.push(`"${entry.title}" (${type.name})`);
        continue;
      }
      const saved = await store.saveEntry(type.id, moved(entry));
      if (author && people.has(author)) signed.push([type.id, saved.slug, people.get(author) as string]);
      if (publish) await store.publishEntry(type.id, saved.slug);
      else drafts++;
      entries++;
    }
  }
  // A WooCommerce shop (ADR 0136): the shop is turned on, then its products, their stock, the reviews and the coupons.
  let products = 0;
  let coupons = 0;
  let reviews = 0;
  let changed = 0;
  const changes = options.change?.prices || options.change?.stock ? (plan.shop?.changes ?? []) : [];
  if (plan.shop?.changes?.length && !changes.length) notes.push(`${plan.shop.changes.length === 1 ? 'One product of the file is' : `${plan.shop.changes.length} products of the file are`} already in the shop, and left as they were.`);
  if (plan.shop && plan.shop.products.length + plan.shop.coupons.length + changes.length > 0) {
    const shop = plan.shop;
    const opened = options.shop ? await options.shop.open(shop.type, shop.answers.currency, shop.reviews.length > 0) : { refused: 'the shop could not be reached from here' };
    if ('refused' in opened) notes.push(`The shop's products, coupons and reviews were not imported: ${opened.refused}.`);
    else {
      if (opened.note) notes.push(opened.note);
      const [standard = 0, reduced] = opened.rates;
      const odd = new Set<string>();
      const rateOf = (tax: string): number | null => {
        if (!opened.vat) return null;
        // A CSV says the rate itself (ADR 0158).
        if (tax.endsWith('%')) return opened.rates.includes(Number(tax.slice(0, -1))) ? Number(tax.slice(0, -1)) : (odd.add(tax), standard);
        if (tax === 'none' || tax === 'zero-rate') return opened.rates.includes(0) ? 0 : (odd.add(tax), null);
        if (tax === 'reduced-rate') return reduced ?? (odd.add(tax), standard);
        if (tax !== 'standard') odd.add(tax);
        return standard;
      };
      const written: string[] = [];
      const unruly: string[] = [];
      let drafted = 0;
      // One that breaks a rule of its type's fields (ADR 0109 d1) stays a draft; the import goes on.
      const published = async (type: string, slug: string): Promise<boolean> => {
        try {
          await store.publishEntry(type, slug);
          return true;
        } catch (error) {
          if (error instanceof FieldRulesError) return false;
          throw error;
        }
      };
      for (const { publish, author, product, tax, stock, ...entry } of shop.products) {
        if (await store.entryDraft(opened.type.id, entry.slug)) {
          kept.push(`"${entry.title}" (${opened.type.name})`);
          continue;
        }
        const vat = rateOf(tax);
        const raise = (value: number | null): number | null => (shop.answers.prices === 'without' && opened.vat ? withVat(value, vat ?? standard) : value);
        const own = normalizeProduct({
          ...product,
          price: raise(product.price),
          sale: raise(product.sale),
          vat,
          variants: Object.fromEntries(Object.entries(product.variants).map(([key, v]) => [key, { ...v, price: raise(v.price), sale: raise(v.sale) }])),
        });
        const saved = await store.saveEntry(opened.type.id, { ...moved(entry), product: own });
        if (author && people.has(author)) signed.push([opened.type.id, saved.slug, people.get(author) as string]);
        if (stock) await options.shop?.stock(opened.type.id, saved.slug, stock);
        // A product kept as a draft is said in the report's notes, not among the pages and posts.
        if (publish && !(await published(opened.type.id, saved.slug))) unruly.push(`"${entry.title}"`);
        if (!publish && plan.csv) drafted++;
        written.push(saved.slug);
        products++;
      }
      if (drafted) notes.push(`${drafted === 1 ? 'One product was' : `${drafted} products were`} kept as a draft: the file says so, or no price could be read. Look at them and publish them.`);
      if (odd.size) notes.push(`${plan.csv ? 'The VAT rates' : "WooCommerce's tax classes"} ${[...odd].map((c) => `"${c}"`).join(', ')} have no rate of their own here: those products took the site's first rate. Check them, or the rates in Settings, Shop.`);
      if (shop.answers.prices === 'without' && opened.vat) notes.push('The old prices were without VAT, so each was raised by its product\'s rate here, where prices include it.');
      coupons = await (options.shop as ShopImporter).coupons(shop.coupons);
      if (coupons < shop.coupons.length) notes.push(`${shop.coupons.length - coupons === 1 ? 'One coupon was' : `${shop.coupons.length - coupons} coupons were`} already in the shop under the same code, or past the most a shop keeps, and left as they were.`);
      // The products already here take the file's prices and stock, as the owner ticked (ADR 0158 d3).
      const waiting: string[] = [];
      const uncounted: string[] = [];
      for (const change of changes) {
        const entry = await store.entryDraft(opened.type.id, change.slug);
        if (!entry?.product) continue;
        const pending = await store.draftChanged(opened.type.id, change.slug);
        const live = await store.entryPublished(opened.type.id, change.slug);
        const before = entry.product;
        const rate = before.vat !== null && opened.rates.includes(before.vat) ? before.vat : standard;
        let product = options.change?.prices ? withPrices(before, change, raiser(shop.answers, opened.vat, rate)) : before;
        const stock = options.change?.stock ? Object.fromEntries(change.lines.flatMap((l) => (l.stock !== undefined ? [[l.variant, before.backorders ? l.stock : Math.max(0, l.stock)]] : []))) : {};
        const keys = combinations(before.options);
        for (const key of Object.keys(stock)) if (!(keys.length ? keys : ['']).includes(key)) delete stock[key];
        if (Object.keys(stock).length && !before.counted) {
          // Counted from now on, only when the file says what is left of every combination: one it leaves out would be sold out.
          if ((keys.length ? keys : ['']).every((key) => key in stock)) product = { ...product, counted: true };
          else {
            uncounted.push(`"${change.title}"`);
            for (const key of Object.keys(stock)) delete stock[key];
          }
        }
        const next = normalizeProduct(product);
        const edited = JSON.stringify(next) !== JSON.stringify(normalizeProduct(before));
        if (edited) {
          await store.saveEntry(opened.type.id, { ...entry, product: next });
          if (live && pending) waiting.push(`"${change.title}"`);
          else if (live && !(await published(opened.type.id, change.slug))) unruly.push(`"${change.title}"`);
        }
        if (Object.keys(stock).length) await options.shop?.restock(opened.type.id, change.slug, stock);
        if (edited || Object.keys(stock).length) changed++;
      }
      const some = (list: string[]): string => `${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
      if (waiting.length) notes.push(`These products had changes not published yet, so the file's changes wait in their drafts with them. Publish them when they are ready: ${some(waiting)}.`);
      if (uncounted.length) notes.push(`The stock of these products is not counted here, and the file does not say it for every combination, so it was left as it was: ${some(uncounted)}.`);
      if (unruly.length) notes.push(`These products break a rule of their type's fields, so what was brought waits in their drafts: ${some(unruly)}.`);
      const brought = new Set(written);
      reviews = await (options.shop as ShopImporter).reviews(opened.type.id, shop.reviews.filter((r) => brought.has(r.product)));
    }
  }
  if (kept.length) notes.push(`Already in this site under the same address, and left as they were: ${kept.slice(0, 10).join(', ')}${kept.length > 10 ? ` and ${kept.length - 10} more` : ''}.`);

  let menu: MenuNode[] | null = null;
  if (options.fresh && !plan.csv) {
    menu = plan.menu;
    const site = await store.site();
    await store.setSite({ ...site, ...plan.site, language: plan.site.language || site.language, url: plan.site.url || site.url, menu });
  } else if (plan.menu) {
    notes.push('The site already had its settings, so its name, address and menu were left alone.');
  }
  for (const [type, slug, id] of signed) await store.setEntryAuthor(type, slug, id);
  if (addedPeople) notes.push(`${addedPeople === 1 ? 'One person who wrote here was' : `${addedPeople} people who wrote here were`} added under People, without access, so their posts keep their names. Invite them from there if they should write here again.`);
  // Each old author archive leads to that person's page here.
  const slugs = authorSlugs(await store.users());
  const authorRedirects = plan.authors.flatMap((a) => {
    const slug = slugs.get(people.get(a.login) ?? '');
    return slug && slugify(a.login) ? [{ from: `/author/${slugify(a.login)}/`, to: authorPath('', slug) }] : [];
  });
  // A WP-Filebase package imported before fills the lists and links that waited for it (ADR 0169 d11).
  if (!plan.csv) await fillWaiting(store, plan.site.url);
  const before = await store.redirects();
  const redirects = (await store.setRedirects([...before, ...plan.redirects, ...authorRedirects, ...documentRedirects(filed, plan.site.url)])).length - before.length;

  return { pages, posts, entries, drafts, images: stored.size, ...(documents.length ? { documents: filed.size } : {}), redirects, menu: menu !== null, notes, ...(plan.shop ? { products, coupons, reviews } : {}), ...(plan.csv ? { changed } : {}) };
}

/**
 * Each document copied from the old site keeps its old address (ADR 0169
 * d10): `/wp-content/uploads/2024/03/report.pdf` leads to its fixed address
 * here, for the links other sites and search engines kept once the domain
 * points at this site. Only an address on the old site itself, never one on
 * another host (a CDN's), and never one under `/media/`, which is this site's.
 */
export function documentRedirects(filed: ReadonlyMap<string, string>, site: string): Redirect[] {
  let host = '';
  try {
    host = site ? new URL(site).host.replace(/^www\./, '') : '';
  } catch {
    host = '';
  }
  const out: Redirect[] = [];
  for (const [address, path] of filed) {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      continue;
    }
    if (host && url.host.replace(/^www\./, '') !== host) continue;
    const from = strictPath(url.pathname);
    const to = path.split('#')[0] ?? path;
    if (from === '/' || from.startsWith('/media/') || from === to) continue;
    out.push({ from, to });
  }
  return out;
}
