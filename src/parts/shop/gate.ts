/**
 * The door to the shop (ADR 0065 d10, ADR 0060 d3): while the owner has not
 * turned it on, nothing of it is loaded, its tables do not exist, and the
 * admin's calls about it say only that it is off. Turned on, the shop is
 * loaded the first time it is needed, and makes its tables then.
 */
import { type AccountSection, type ContentType, normalizeShopSettings, rateBetween, sellerMissing, type ShopSettings, type ShopShown, slugify, str } from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import type { FormOrder, OrdersLent, Shop, ShopDeps } from './shop.ts';
import type { Invoicer, Refunder, Texting } from './pages.ts';
import type { Store, User } from '../../site/store.ts';

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export interface ShopGate {
  settings: () => Promise<ShopSettings>;
  /** The admin's calls under `/api/shop`: the settings (the owner's), a product's stock, and the orders. */
  admin: (request: Request, url: URL, me: User, body: Record<string, unknown>) => Promise<Response>;
  /** Changes what is left of some combinations of a product, as when typed on it (ADR 0158 d3). */
  restock: (type: string, slug: string, stock: Record<string, number>) => Promise<void>;
  /** What a page is drawn with (ADR 0065 d3): null while the shop is off. */
  shown: () => Promise<ShopShown | null>;
  /** `/_/cart`, `/_/checkout` and `/_/order/…` (ADR 0065 d4): not found while the shop is off. */
  fetch: (request: Request, url: URL, deps: ShopDeps) => Promise<Response>;
  /** What the site's clock does for the shop: nothing while it is off. */
  chores: (now: Date) => Promise<void>;
  /** A visitor's orders for "My account": nothing while the shop is off. */
  ordersOf: (visitorId: string, language: string) => Promise<AccountSection | null>;
  /** A visitor's wishlist (ADR 0135 d5), for their data: none while the shop is off. */
  wishlistData: (visitorId: string) => Promise<string[]>;
  /** A visitor's account was deleted: their wishlist goes, when the shop's tables exist. */
  forgetVisitor: (visitorId: string) => Promise<void>;
  /** What an extension that uses `orders` is lent (ADR 0065 d9): each call says the shop is off while it is. */
  lent: OrdersLent;
  /** The order a paid form makes (ADR 0143 d3); it says the shop is off while it is. */
  formOrder: (asked: FormOrder) => Promise<{ number: number; link: string }>;
  /** Whether the shop's code was loaded in this process: never, while it stays off (the tests ask). */
  loaded: () => boolean;
  /** Who makes the invoices (ADR 0081 d3): the extensions, given by the process that runs them. */
  invoiceBy: (invoicer: Invoicer) => void;
  /** Who gives money back on an order (ADR 0135 d1): the payment extensions, given by the process that runs them. */
  refundBy: (refunder: Refunder) => void;
  /** Who sends text messages (ADR 0153 d2): the text-message extension, given by the process that runs them. */
  textBy: (texting: Texting) => void;
}

/**
 * The names the shop proposes for its type of products, in the site's
 * language; null when a type sells already and nothing would be made.
 */
async function proposed(store: Store): Promise<{ name: string; singular: string } | null> {
  const site = await store.site();
  if (site.types.some((t) => t.sells)) return null;
  const said = wordsFor(site.language);
  return { name: said.shopProducts, singular: said.shopProduct };
}

/**
 * The type the shop sells from: the first that sells, or the ordinary type of
 * products turning the shop on makes when none does (ADR 0065 d1), under the
 * names the owner gave it in the step before (ADR 0089 d1), else the ones
 * proposed, at an address no type or page has. Not saved: an import plans
 * with it before anything is written (ADR 0136).
 */
export async function productsTypeFor(store: Store, given: { name: string; singular: string } = { name: '', singular: '' }): Promise<ContentType> {
  const site = await store.site();
  const selling = site.types.find((t) => t.sells);
  if (selling) return selling;
  const offer = (await proposed(store)) as { name: string; singular: string };
  const name = given.name || offer.name;
  const singular = given.singular || (given.name ? name : offer.singular);
  const taken = new Set(site.types.flatMap((t) => [t.id, t.path]));
  const base = slugify(name) || 'products';
  let path = base;
  for (let n = 2; taken.has(path) || (await store.draft(path)); n++) path = `${base}-${n}`;
  return { id: path, name, singular, path, dated: false, categories: true, feed: false, fields: [], schema: 'product', sells: true };
}

/** One gate a store: the admin and the build share what was loaded. */
const gates = new WeakMap<Store, ShopGate>();

export function shopGate(store: Store): ShopGate {
  const known = gates.get(store);
  if (known) return known;
  let loading: Promise<Shop> | null = null;
  let invoicer: Invoicer | null = null;
  let refunder: Refunder | null = null;
  let texting: Texting | null = null;
  const open = (): Promise<Shop> => {
    loading ??= import('./shop.ts').then((m) => m.openShop(store, () => invoicer, () => refunder, () => texting)).catch((error: unknown) => {
      loading = null;
      throw error;
    });
    return loading;
  };
  const settings = async (): Promise<ShopSettings> => normalizeShopSettings(await store.shopSettings());

  const products = async (given: { name: string; singular: string }): Promise<void> => {
    const type = await productsTypeFor(store, given);
    const site = await store.site();
    if (!site.types.some((t) => t.id === type.id)) await store.setSite({ ...site, types: [...site.types, type] });
  };

  const lend = async <T>(use: (lent: OrdersLent) => Promise<T>): Promise<T> => {
    if (!(await settings()).on) throw new Error('the shop is off');
    return use((await open()).lent);
  };

  const gate: ShopGate = {
    settings,
    async admin(request, url, me, body) {
      const now = await settings();
      if (url.pathname === '/api/shop') {
        // While no type sells, the names the shop would give its products: asked before it is turned on.
        if (request.method === 'GET') return json({ settings: now, products: now.on ? null : await proposed(store) });
        if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
        if (me.role !== 'owner') return json({ error: 'only the owner may do this' }, 403);
        // The seller is changed field by field (ADR 0122 d2): what is not sent stays.
        const sellerAsked = body.seller && typeof body.seller === 'object' ? (body.seller as Record<string, unknown>) : null;
        const asked = normalizeShopSettings({ ...now, ...body, seller: { ...now.seller, ...(sellerAsked ?? {}) } });
        if (sellerAsked && typeof sellerAsked.iban === 'string' && sellerAsked.iban.trim() && !asked.seller.iban) return json({ error: 'that is not an IBAN: check it and try again' }, 400);
        if (sellerAsked && typeof sellerAsked.country === 'string' && sellerAsked.country.trim() && !asked.seller.country) return json({ error: 'that is not a country' }, 400);
        // The site makes no invoice before it knows who sells (ADR 0122 d2): turning them on waits for the seller's details.
        const turning = asked.invoices !== 'off' && asked.maker === 'uhlaka' && (now.invoices === 'off' || now.maker !== 'uhlaka');
        const missing = sellerMissing(asked.seller, asked.vat);
        if (turning && missing.length) return json({ error: `fill in the seller's details first: ${missing.join(', ')}`, missing }, 400);
        // Paying by transfer needs an account to pay into (ADR 0065 d6): an IBAN that is not one is said, not dropped.
        const transfer = body.transfer && typeof body.transfer === 'object' ? (body.transfer as Record<string, unknown>) : null;
        if (transfer?.on === true && !asked.transfer.on) return json({ error: 'that is not an IBAN: check it and try again' }, 400);
        if (asked.on) {
          // The tables are made, and the type of products, before the shop says it is on.
          await open();
          const named = body.products && typeof body.products === 'object' ? (body.products as Record<string, unknown>) : {};
          await products({ name: str(named.name, 60).replace(/\s+/g, ' ').trim(), singular: str(named.singular, 60).replace(/\s+/g, ' ').trim() });
        }
        await store.setShopSettings(asked);
        // The heart and "E-mail me when it's back" are drawn on the products' pages (ADR 0135 d4, d5): built again when they change.
        // So is the file Google reads (ADR 0165), which also says what delivery costs.
        const told = (s: ShopSettings): string => (s.google ? JSON.stringify([s.shipping, s.zones, s.seller.country]) : '');
        if (asked.on && told(asked) !== told(now)) await store.touch();
        else if (asked.on && (asked.wishlist !== now.wishlist || asked.stockMails.back !== now.stockMails.back)) await store.touch();
        return json({ settings: asked, site: await store.site() });
      }
      if (url.pathname === '/api/shop/rates' && request.method === 'GET') {
        // Today's rates from the main currency to every one the banks list (ADR 0134 d2), read again when a day old: the owner's request, never a visitor's.
        if (me.role !== 'owner') return json({ error: 'only the owner may do this' }, 403);
        const main = (await store.site()).business?.currency || 'RON';
        const kept = await (await import('./rates.ts')).keepRates(store);
        const codes = new Set([...Object.keys(kept.ecb?.rates ?? {}), ...Object.keys(kept.bnr?.rates ?? {}), 'EUR', 'RON']);
        const today: Record<string, { rate: number; source: 'ecb' | 'bnr'; day: string }> = {};
        for (const code of codes) {
          const found = code === main ? null : rateBetween(kept, main, code);
          if (found) today[code] = found;
        }
        return json({ main, today });
      }
      // Off: only the settings, and nothing is loaded or made.
      if (!now.on) return json({ error: 'the shop is off' }, 404);
      if (url.pathname === '/api/shop/google' && request.method === 'GET') {
        if (me.role !== 'owner') return json({ error: 'only the owner may do this' }, 403);
        return json(await (await import('./google.ts')).googleReport(store, now));
      }
      return (await open()).admin(request, url, me, body);
    },
    async restock(type, slug, stock) {
      if ((await settings()).on) await (await open()).restock(type, slug, stock);
    },
    async shown() {
      const now = await settings();
      if (!now.on) return null;
      const site = await store.site();
      const shop = await open();
      const reviews = site.types.some((t) => t.sells && t.reviews) ? await shop.reviews() : {};
      const currency = site.business?.currency || 'RON';
      // The other currencies it sells in (ADR 0134 d1): every price is drawn in each.
      const currencies = now.currencies.filter((c) => c.code !== currency);
      return {
        currency,
        ...(currencies.length ? { currencies } : {}),
        vat: now.vat,
        stock: await shop.stock(),
        ...(Object.keys(reviews).length ? { reviews } : {}),
        // A heart on each product, and "E-mail me when it's back" (ADR 0135 d5, d4).
        ...(now.wishlist ? { wishlist: true as const } : {}),
        ...(now.stockMails.back ? { back: true as const } : {}),
        ...(now.google ? { google: { shipping: now.shipping, zones: now.zones, country: now.seller.country || site.business?.country || '' } } : {}),
      };
    },
    async fetch(request, url, deps) {
      if (!(await settings()).on) return new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      return (await open()).fetch(request, url, deps);
    },
    async chores(now) {
      if ((await settings()).on) await (await open()).chores(now);
    },
    async ordersOf(visitorId, language) {
      return (await settings()).on ? (await open()).ordersOf(visitorId, language) : null;
    },
    async wishlistData(visitorId) {
      return (await settings()).on ? (await open()).wishlistData(visitorId) : [];
    },
    async forgetVisitor(visitorId) {
      // Even while it is off: a wishlist kept before goes with the account.
      if ((await settings()).on || (await store.database().rows("SELECT 1 FROM shop_wishlists WHERE id = ?", [visitorId]).catch(() => [])).length) await (await open()).forgetVisitor(visitorId);
    },
    lent: {
      get: (id) => lend((l) => l.get(id)),
      again: (id, product, charge, to) => lend((l) => l.again(id, product, charge, to)),
      changePlan: (id, product, to, period, charge) => lend((l) => l.changePlan(id, product, to, period, charge)),
      make: (asked) => lend((l) => l.make(asked)),
      rest: (id, tell) => lend((l) => l.rest(id, tell)),
      paid: (id) => lend((l) => l.paid(id)),
      refunded: (id) => lend((l) => l.refunded(id)),
      refund: (id, by, reason, part) => lend((l) => l.refund(id, by, reason, part)),
      tracking: (id, tracking) => lend((l) => l.tracking(id, tracking)),
      sent: (id, tracking) => lend((l) => l.sent(id, tracking)),
      completed: (id) => lend((l) => l.completed(id)),
      invoiceSent: (extension, invoice, said) => lend((l) => l.invoiceSent(extension, invoice, said)),
    },
    async formOrder(asked) {
      if (!(await settings()).on) throw new Error('the shop is off');
      return (await open()).formOrder(asked);
    },
    loaded: () => loading !== null,
    invoiceBy(given) {
      invoicer = given;
    },
    refundBy(given) {
      refunder = given;
    },
    textBy(given) {
      texting = given;
    },
  };
  gates.set(store, gate);
  return gate;
}
