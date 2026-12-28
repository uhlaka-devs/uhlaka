/**
 * The shop (ADR 0065): what is left of each product, the cart, checkout and
 * orders. Loaded only once the owner has turned it on (`shop-gate.ts`,
 * ADR 0060 d3).
 *
 * Stock is not content (ADR 0065 d2): it changes with each order, so it lives
 * in a table of its own, set from the entry's editor, and nothing is published
 * for it. The site is built again only when a product runs out or comes back,
 * for its page says whether it can be bought.
 *
 * A cart is a secret in a cookie of its own, its hash here (d4). An order
 * keeps its lines as they were bought (d7); placing it takes the stock, and
 * cancelling it gives the stock back.
 */
import {
  CART_MAILS_MAX,
  combinations,
  type Coupon,
  couponCode,
  couponProblem,
  buyerCurrency,
  convert,
  CURRENCY_COOKIE,
  priceIn,
  type ShopCurrency,
  countriesFor,
  countryOf,
  countryName,
  deliversTo,
  EU_VAT,
  euVatNumber,
  inEu,
  rateThere,
  type VatRule,
  vatRuleOf,
  entryPath,
  REVIEW_MAX,
  UPLOAD_MAX_BYTES,
  couponFor,
  couponLimited,
  couponTakes,
  isFinal,
  isObject,
  MAX_COUPONS,
  moneyOf,
  measures,
  moneyText,
  normalizeCoupon,
  normalizeShopSettings,
  ORDER_STATES,
  type OrderState,
  paid,
  methodsTo,
  type ShippingMethod,
  shippingCost,
  type ShopSettings,
  type Product,
  stockKey,
  vatIn,
} from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import { viesCheck } from './vies.ts';
import { keepRates } from './rates.ts';
import { openMailQueue } from '../../site/mail-queue.ts';
import { byExtension, dueOf, GIFT_PAID, giftToText, type CartLine, type Invoicer, type Refunder, type Texting, backorderText, checkoutForm, linesPart, type Order, type OrderData, orderPart, type PaymentChoice, renewsText, type Totals, totalsPart, type Typed } from './pages.ts';
import { keepLimits, readCoupons, shopSchema, stockId } from './schema.ts';
import { cardIn, cardTaken, forBuyer, type GiftCard, giftCodeOf, giftId, giftToOf, sameTo } from './giftcards.ts';
import { type InvoiceDoc } from './invoice.ts';
import { type MeasureEvent, measureMark } from '../../site/measure-script.ts';
import { needsSiteScript, SITE_SCRIPT_PATH } from '../../site/site-script.ts';
import { zipFiles } from '../../site/zip.ts';
import { escape, framed, type Notice } from '../../site/framed.ts';
import { cleanEmail, type Database, type Store, type User } from '../../site/store.ts';
import { refundable } from './refund.ts';
import '../../site/languages.ts';
import { formAtMost, textAtMost } from '../../site/read-at-most.ts';
import {
  type Row,
  EXTENSION_WAY,
  CART_COOKIE,
  CART_COUNT_COOKIE,
  CART_DAYS,
  CART_LINES,
  QUANTITY_MAX,
  DAY,
  WAIT_DAYS,
  WAITS_MAX,
  WISHLIST_MAX,
  REVIEW_PICTURES,
  REVIEW_PICTURE_BYTES,
  WISHED,
  asSent,
  type ShopDeps,
  type Shop,
  onward,
  lentOrder,
  json,
  plain,
  hashed,
  newSecret,
  quantityOf,
  type Kept,
  keptLines,
  asOrder,
  type ShopCore,
} from './shop-common.ts';
import { totalsOf } from './totals.ts';
import { cartParts } from './shop-cart.ts';
import { orderParts } from './shop-orders.ts';
import { afterSaleParts } from './shop-after-sale.ts';
import { invoiceParts } from './shop-invoices.ts';
import { lentParts } from './shop-lent.ts';
export { CART_COOKIE, CART_COUNT_COOKIE, CART_DAYS, WISHLIST_MAX, REVIEW_PICTURES, REVIEW_PICTURE_BYTES, SENT_STATES, INVOICE_TRIES, INVOICE_WAIT_MINUTES, DEPOSIT_MIN, DEPOSIT_MAX, MAKE_LINES_MAX, MAKE_QUANTITY_MAX, onward } from './shop-common.ts';
export type { InvoiceKind, InvoiceRow, SentState, InvoiceSent, SentAsked, ShopDeps, Shop, FormOrder, LentOrder, MakeOrder, OrdersLent } from './shop-common.ts';
export { totalsOf, goodsByRate, depositLines } from './totals.ts';
export type { TotalsLine, TotalsCoupon } from './totals.ts';

export async function openShop(store: Store, invoicerOf: () => Invoicer | null = () => null, refunderOf: () => Refunder | null = () => null, textingOf: () => Texting | null = () => null): Promise<Shop> {
  const db: Database = store.database();
  await db.make(shopSchema(db.kind));
  // Orders are told by e-mail through the site's queue (ADR 0065 d7); the runtime's clock sends it.
  const mails = await openMailQueue(store, {}, () => {});
  const one = async (query: string, params: unknown[]): Promise<Row | null> => (await db.rows<Row>(query, params))[0] ?? null;
  const settingsOf = async (): Promise<ShopSettings> => normalizeShopSettings(await store.shopSettings());

  const core: ShopCore = { store, invoicerOf, refunderOf, textingOf, db, mails, one, settingsOf };
  const cartPart = cartParts(core);
  const ordersPart = orderParts({ ...core, ...cartPart });
  const afterSalePart = afterSaleParts({ ...core, ...cartPart, ...ordersPart });
  const invoicesPart = invoiceParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart });
  const lentPart = lentParts({ ...core, ...cartPart, ...ordersPart, ...afterSalePart, ...invoicesPart });
  const { left, resolve, cookieOf, cartOf, keepCart, couponOf, takeCoupon, giveCouponBack, asCard, today, cardBy, cardPays, takeCard, cardUsed, sendCard, makeCard, ratesOf, productLink, lowAfter, stockRose, waitingFor, wishlistOf, keepWishlist, sentCount, endSeries, keepRemind, cartOrdered, remindCarts, ownerAddress, languageOf } = cartPart;
  const { take, giveBack, orderBy, orderLink, tell, textAbout, place, freeFirst, owedOf, hadTrial, usedByBuyer, saleChores } = ordersPart;
  const { payWith, ordersOf, paidFor, filesOwed, downloadsOf, grant, download, reviewsAsked, review, dropPictures, reviewsShown, askReviews, pictureOf } = afterSalePart;
  const { told, invoiceChores, invoiceNow, change, giveRefund, refundOffer, invoicing } = invoicesPart;
  const { invoiceSent, choicesFor, make, rest, formOrder, again, changePlan, changeFor } = lentPart;

  async function fetch(request: Request, url: URL, deps: ShopDeps): Promise<Response> {
    const route = url.pathname.replace(/\/+$/, '');
    // A picture of a review shown on a product's page (ADR 0135 d7).
    const picture = /^\/_\/review-picture\/([A-Za-z0-9_-]{10,40})$/.exec(route);
    if (picture) return request.method === 'GET' || request.method === 'HEAD' ? pictureOf(picture[1] as string, true) : plain('not found', 404);
    const visit = await visitOf(request, url, deps, route);
    if (visit instanceof Response) return visit;
    const aside = await asidePages(visit);
    if (aside) return aside;
    if (route === '/_/cart') return cartPage(visit);
    if (route === '/_/checkout') return checkoutPage(visit);
    return orderPage(visit);
  }

  /**
   * What every page of the shop's own reads first: the form sent (refused
   * from another site), the language, the frame, the currency, the cart, and
   * the helpers that draw and answer. A response when the request ends here.
   */
  async function visitOf(request: Request, url: URL, deps: ShopDeps, route: string) {
    const site = await store.site();
    const settings = await settingsOf();
    const post = request.method === 'POST';
    let fields = new URLSearchParams();
    /** Pictures sent with a review (ADR 0135 d7): only a review's form is sent as files. */
    const pictures: Uint8Array[] = [];
    let tooLarge = false;
    if (post) {
      // A form of another site cannot send here (the cookie is SameSite=Lax), and a browser that says where a form came from is believed.
      const origin = request.headers.get('origin');
      if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== 'null' && new URL(origin).host !== url.host)) return plain('a form of another site', 403);
      if (/\/review$/.test(route) && /^multipart\/form-data/i.test(request.headers.get('content-type') ?? '')) {
        const form = await formAtMost(request, REVIEW_PICTURES * REVIEW_PICTURE_BYTES + 65_536);
        if (!form) return plain('too large, or not a form', 413);
        for (const [name, value] of form) {
          if (typeof value === 'string') fields.append(name, value.slice(0, 16_384));
          else if (name === 'pictures' && value.size > 0) {
            if (value.size > REVIEW_PICTURE_BYTES || pictures.length >= REVIEW_PICTURES) tooLarge = true;
            else pictures.push(new Uint8Array(await value.arrayBuffer()));
          }
        }
      } else {
        const sent = await textAtMost(request, 16_384);
        if (sent === null) return plain('too large', 413);
        fields = new URLSearchParams(sent);
      }
    } else if (request.method !== 'GET' && request.method !== 'HEAD') return plain('not found', 404);
    const field = (name: string, max = 200): string => (fields.get(name) ?? '').slice(0, max).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
    const language = languageOf(site, url.searchParams.get('l') ?? field('language', 20) ?? '');
    const query = language === site.language ? '' : `?l=${encodeURIComponent(language)}`;
    const said = wordsFor(language);
    // The page of the site this is (ADR 0089 d5), drawn as the owner designed it.
    const which = route === '/_/cart' ? 'cart' : route === '/_/checkout' ? 'checkout' : 'order';
    const frame = await deps.frame(language, which);
    if (frame === null) return plain('nothing is published yet', 404);
    // The buyer's currency (ADR 0134 d3): chosen with the switcher, else their language's, else the main one.
    const mainCurrency = site.business?.currency || 'RON';
    const chosenCurrency = buyerCurrency(mainCurrency, settings.currencies, language, cookieOf(request, CURRENCY_COOKIE));
    const other: ShopCurrency | null = chosenCurrency === mainCurrency ? null : (settings.currencies.find((c) => c.code === chosenCurrency) ?? null);
    const currency = other?.code ?? mainCurrency;
    /** A sum of the main currency in the buyer's (delivery, a coupon): converted at the frozen rate, to the cent. */
    const inCurrency = (n: number): number => (other ? convert(n, { ...other, rounding: 'none' }) : n);
    const money = (n: number): string => moneyText(n, currency, language);
    const cardRates = await ratesOf(settings);
    /** What a gift card pays of these totals (ADR 0135 d2): what it holds in this currency, never more than the total. */
    const withCard = (totals: Totals, card: GiftCard | null): Totals => {
      const can = card ? cardIn(card.balance, card.currency, currency, cardRates) : null;
      const amount = card && can ? Math.min(can, totals.total) : 0;
      return card && amount > 0 ? { ...totals, card: { last4: card.last4, amount } } : totals;
    };
    // The country a buyer is first offered (ADR 0122 d6): the seller's, or the business's.
    const homeCountry = settings.seller.country || countryOf(site.business?.country);
    /**
     * The lines, the way to deliver and delivery's rate as VAT is charged to a
     * country (ADR 0134 d5): as at home; at that country's rates (OSS), each
     * price with VAT the same; or without VAT (reverse charge), each price
     * without the VAT it held.
     */
    const taxedTo = <L extends { price: number; rate: number }>(lines: L[], method: ShippingMethod | null, rule: VatRule, country: string): { lines: L[]; method: ShippingMethod | null; shippingRate?: number } => {
      if (rule === 'oss') return { lines: lines.map((l) => ({ ...l, rate: rateThere(l.rate, homeCountry, country) })), method, shippingRate: EU_VAT[country]?.standard };
      if (rule === 'reverse') {
        const first = settings.rates[0] ?? 0;
        const net = (n: number, rate: number): number => n - vatIn(n, rate);
        return {
          lines: lines.map((l) => ({ ...l, price: net(l.price, l.rate), rate: 0 })),
          method: method && { ...method, price: net(method.price, first), free: method.free === null ? null : net(method.free, first) },
          shippingRate: 0,
        };
      }
      return { lines, method };
    };
    const taxNote = (rule: VatRule, country: string, number = ''): string =>
      rule === 'oss' ? said.cartVatThere.replace('{country}', countryName(country, language)) : rule === 'reverse' ? said.checkoutReverse.replace('{number}', number) : '';
    // A buyer's country decides the VAT when the shop is registered for OSS (ADR 0134 d5): asked in the cart, as for zones.
    const asksCountry = settings.vat && settings.oss && inEu(homeCountry);
    const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
    const cookie = (secret: string, seconds: number): string => `${CART_COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
    const draw = (title: string, inside: string, notice?: Notice, status = 200, headers: Record<string, string> = {}): Response => {
      let page = framed(frame, title, inside, notice, 'shop');
      // What needs the site's script here (the wishlist, the checkout's box, ADR 0135) has it, whatever the frame holds.
      if (needsSiteScript(inside) && !page.includes(`src="${SITE_SCRIPT_PATH}"`)) page = page.replace('</head>', `<script src="${SITE_SCRIPT_PATH}" defer></script>\n</head>`);
      return new Response(page, {
        status,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'private, no-store',
          ...deps.headers,
          // A page with something to tell the services frames the site's own `/_/measure`, and nothing else new (ADR 0156 d4).
          ...(inside.includes(' data-measure-event="') && deps.headers['content-security-policy'] ? { 'content-security-policy': deps.headers['content-security-policy'].replace('frame-src ', "frame-src 'self' ") } : {}),
          ...headers,
        },
      });
    };
    /** What a page tells the services a visitor agreed to (ADR 0156 d3): products and amounts, never whose; '' while none is on. */
    const measured = (event: MeasureEvent['event'], lines: { product: string; name: string; price: number | null; quantity: number }[], total: number, code: string, id?: string): string =>
      measures(site.services) ? measureMark({ event, ...(id ? { id } : {}), value: total / 100, currency: code, items: lines.filter((l) => l.quantity > 0).map((l) => ({ id: l.product, name: l.name, price: (l.price ?? 0) / 100, quantity: l.quantity })) }) : '';
    /** Where a form leads: a page of the shop, with what was done said there. */
    const to = (path: string, saidKey = '', headers: Record<string, string | string[]> = {}): Response => {
      const params = new URLSearchParams();
      if (language !== site.language) params.set('l', language);
      if (saidKey) params.set('said', saidKey);
      const search = params.toString();
      const sent = new Headers({ location: `${path}${search ? `?${search}` : ''}`, 'cache-control': 'no-store' });
      for (const [name, value] of Object.entries(headers)) for (const one of Array.isArray(value) ? value : [value]) sent.append(name, one);
      return new Response(null, { status: 303, headers: sent });
    };
    /** The count beside the cart in the header (ADR 0117 d4): readable by the page's script, and nothing else. */
    const counted = (count: number): string =>
      `${CART_COUNT_COOKIE}=${count > 0 ? Math.min(count, 999) : ''}; Path=/; SameSite=Lax; Max-Age=${count > 0 ? CART_DAYS * 86_400 : 0}${secure ? '; Secure' : ''}`;
    const secret = cookieOf(request, CART_COOKIE);
    const cart = await cartOf(secret);
    /**
     * The wishlist's page (ADR 0135 d5): each product with its price and
     * whether it is left, a button to put it in the cart (or choose its
     * combination on its page), "E-mail me when it's back" for what is sold
     * out, and the heart to take it off. `from` says where the list is kept:
     * the account's, or the browser's, which its script sends to be drawn.
     */
    const wishlistPart = async (items: string[], from: 'account' | 'local', synced: boolean): Promise<string> => {
      const rows: string[] = [];
      for (const product of items) {
        const [typeId, ...rest] = product.split('/');
        const slug = rest.join('/');
        const type = site.types.find((t) => t.id === typeId && t.sells);
        const entry = type ? await store.publishedEntry(type.id, slug).catch(() => null) : null;
        const p = entry?.product;
        if (!type || !entry || !p) continue;
        const keys = p.options.length ? combinations(p.options) : [''];
        const priced = keys.map((key) => ({ key, price: paid(priceIn(p, key, other)) })).filter((k): k is { key: string; price: number } => k.price !== null);
        const counted = p.counted ? await left(product) : null;
        const leftOf = (key: string): boolean => !counted || (counted[key] ?? 0) > 0;
        const any = priced.some((k) => leftOf(k.key)) || (p.giftCard === true && !!p.giftOwn);
        const lowest = priced.length ? Math.min(...priced.map((k) => k.price)) : null;
        const href = entryPath(type, slug);
        const choose = p.options.length > 0 || !!p.giftCard;
        const price = lowest === null ? '' : choose && new Set(priced.map((k) => k.price)).size > 1 ? said.shopFrom.replace('{price}', money(lowest)) : money(lowest);
        const buy = !any
          ? ''
          : choose
            ? `<a class="button button-quiet" href="${escape(href)}">${escape(said.shopChoose)}…</a>`
            : `<form method="post" action="/_/cart${query}"><input type="hidden" name="product" value="${escape(product)}"><button class="button" type="submit">${escape(said.shopBuy)}</button></form>`;
        const sold = counted && !p.options.length && !leftOf('') && settings.stockMails.back ? backForm(product, '') : '';
        rows.push(
          `<li class="wishlist-item" data-wish-row="${escape(product)}"><p><a href="${escape(href)}"><strong>${escape(entry.title)}</strong></a> ${price ? `<span class="post-price">${escape(price)}</span>` : ''}${p.counted ? ` <small data-wish-left="${any ? 'yes' : 'no'}">${escape(any ? said.shopInStock : said.shopOutOfStock)}</small>` : ''}</p>` +
            `<div class="wishlist-do">${buy}<button type="button" class="wish" data-wish="${escape(product)}" aria-pressed="true" hidden>${escape(said.wishlistRemove)}</button></div>${sold}</li>`,
        );
      }
      const kept = from === 'account' ? ` data-wishlist-kept="${escape(JSON.stringify(items))}"` : '';
      return (
        `<div class="wishlist" data-wishlist="${from}"${synced ? ' data-wishlist-synced' : ''}${kept}>` +
        (rows.length ? `<ul class="wishlist-items">${rows.join('')}</ul>` : `<p class="lead" data-wishlist-empty>${escape(said.wishlistEmpty)}</p>`) +
        `<form method="post" action="/_/wishlist${query}" data-wishlist-sync hidden><input type="hidden" name="items"><input type="hidden" name="removed"></form></div>`
      );
    };
    /** "E-mail me when it's back" for one product or combination sold out (ADR 0135 d4). */
    const backForm = (product: string, variant: string): string => {
      const id = `back-${hashed(`${product}#${variant}`).slice(0, 8)}`;
      return (
        `<form class="form stock-back" method="post" action="/_/stock${query}" accept-charset="utf-8"><input type="hidden" name="product" value="${escape(product)}"><input type="hidden" name="variant" value="${escape(variant)}">` +
        `<p class="form-field"><label for="${id}">${escape(said.stockBackAsk)}</label><input id="${id}" name="email" type="email" maxlength="254" autocomplete="email" required placeholder="${escape(said.stockBackEmail)}"> <button class="button button-quiet" type="submit">${escape(said.stockBackSend)}</button></p></form>`
      );
    };
    /** The ways to deliver: the shop's own, then what the extensions offer for these lines (ADR 0076 d4.1), asked once a request. */
    // Where the order goes (ADR 0134 d4): the cart asks it first when the shop delivers by zone; the shop's ways and their prices follow it.
    const zoned = settings.zones.length > 0;
    const delivery: { offered: ShippingMethod[]; shipTo: string } = { offered: [], shipTo: cart?.country || homeCountry };
    const own = (): ShippingMethod[] =>
      methodsTo(settings, delivery.shipTo).map((m) => (other ? { ...m, price: inCurrency(m.price), free: m.free === null ? null : inCurrency(m.free) } : m));
    const methodOf = (id: string): ShippingMethod | null => own().find((m) => m.id === id) ?? delivery.offered.find((m) => m.id === id) ?? null;
    const ask = async (lines: (CartLine & { price: number })[], address: { street: string; town: string; county: string; postcode: string } | null): Promise<ShippingMethod[]> => {
      if (!deps.providers || !lines.length) return (delivery.offered = []);
      // An extension is asked in the main currency, and its prices are converted (ADR 0134 d1): a courier's price list is in one.
      const mainOf = (l: CartLine & { price: number }): number => l.main ?? l.price;
      const subtotal = lines.reduce((sum, l) => sum + mainOf(l) * l.quantity, 0);
      delivery.offered = await deps.providers
        .deliveries({ lines: lines.map((l) => ({ product: l.product, variant: l.variant, name: l.name, sku: l.sku, weight: l.weight, price: mainOf(l), quantity: l.quantity })), subtotal, weight: lines.reduce((sum, l) => sum + l.weight * l.quantity, 0), currency: mainCurrency, address }, language)
        .catch(() => []);
      if (other) delivery.offered = delivery.offered.map((m) => ({ ...m, price: inCurrency(m.price), free: m.free === null ? null : inCurrency(m.free) }));
      return delivery.offered;
    };
    /** Which way to deliver a cart is on: the one kept, or the only one there is. */
    const methodsAll = (): ShippingMethod[] => [...own(), ...delivery.offered];
    const nowhere = (country: string): string => said.cartNoDelivery.replace('{country}', countryName(country, language));

    const bought = (lines: CartLine[]) => lines.filter((l): l is CartLine & { price: number } => l.price !== null);
    /**
     * The cart's lines as they can be bought now, each lowered to what is
     * left, and its coupon when it is taken from them. Saved when something
     * changed: a coupon that ended or was used up is taken off; one under its
     * smallest order stays, and is said.
     */
    const current = async (): Promise<{ lines: CartLine[]; notices: string[]; coupon: Coupon | null; card: GiftCard | null }> => {
      if (!cart) return { lines: [], notices: [], coupon: null, card: null };
      const lines: CartLine[] = [];
      const notices: string[] = [];
      let changed = false;
      for (const kept of cart.lines) {
        const line = await resolve(site, settings, kept, other);
        // Ordered past its stock (ADR 0151 d2): kept whole, and said under the line.
        if (line.left !== null && !line.backorders && line.quantity > line.left && line.price !== null) {
          changed = true;
          if (line.left === 0) {
            notices.push(`${line.name}: ${said.shopOutOfStock}`);
            continue;
          }
          notices.push(`${line.name}: ${said.cartFewer.replace('{count}', String(line.left))}`);
          line.quantity = line.left;
        }
        lines.push(line);
      }
      let coupon: Coupon | null = null;
      let code = cart.coupon;
      if (code) {
        const subtotal = bought(lines).filter((l) => !l.giftCard).reduce((sum, l) => sum + l.price * l.quantity, 0);
        const found = await couponOf(code);
        // A coupon's sums are in the main currency: in the buyer's, converted (ADR 0134 d1).
        const kept = found && other ? { ...found, value: found.kind === 'amount' ? inCurrency(found.value) : found.value, minimum: found.minimum === null ? null : inCurrency(found.minimum) } : found;
        const problem = kept ? couponProblem(kept, subtotal) : 'ended';
        if (problem === 'minimum') notices.push(said.cartCouponMinimum.replace('{code}', code).replace('{sum}', money(kept?.minimum ?? 0)));
        else if (problem) {
          notices.push(said.cartCouponGone.replace('{code}', code));
          code = '';
          changed = true;
        } else coupon = kept;
        // Limited to some products (ADR 0151 d3): each line says whether it is taken off; none, and the cart says so.
        if (coupon && couponLimited(coupon)) {
          for (const l of lines) if (!l.giftCard) l.off = couponTakes(coupon, l.product, l.categories ?? [], l.onSale === true);
          if (!coupon.free && !lines.some((l) => l.off)) notices.push(said.cartCouponNothing.replace('{code}', code));
        }
      }
      // A gift card applied (ADR 0135 d2): taken off when it no longer pays, or not in this currency.
      let card: GiftCard | null = null;
      let cardKey = cart.card;
      if (cardKey) {
        const found = await cardBy(cardKey);
        if (cardPays(found) && cardIn(found.balance, found.currency, currency, cardRates) !== null) card = found;
        else {
          notices.push(said.cartGiftCardGone.replace('{last4}', found?.last4 ?? ''));
          cardKey = '';
          changed = true;
        }
      }
      if (changed) await keepCart(secret, lines.map(({ product, variant, quantity, amount, to }) => ({ product, variant, quantity, ...(amount ? { amount } : {}), ...(to ? { to } : {}) })), cart.shipping, code, cart.country, cardKey);
      return { lines, notices, coupon, card };
    };
    /** The coupon's own form, under the cart's lines (ADR 0065 d8): a code to apply, or the one applied to take off. */
    const couponForm = (code: string): string =>
      `<form class="form cart-coupon" method="post" action="/_/cart${query}" accept-charset="utf-8">` +
      (code
        ? `<p>${escape(said.cartCouponOff.replace('{code}', code))} <button class="button button-quiet" type="submit" name="coupon" value="" data-cart-uncoupon>${escape(said.cartCouponRemove)}</button></p>`
        : `<p class="form-field"><label for="cart-coupon">${escape(said.cartCoupon)}</label><input id="cart-coupon" name="coupon" maxlength="40" autocomplete="off" autocapitalize="characters"> <button class="button button-quiet" type="submit" data-cart-coupon>${escape(said.cartCouponApply)}</button></p>`) +
      `</form>`;

    /** A gift card's own form, beside the coupon's (ADR 0135 d2): a code to use, or the one used to take off. */
    const cardForm = (card: GiftCard | null): string =>
      `<form class="form cart-coupon cart-gift-card" method="post" action="/_/cart${query}" accept-charset="utf-8">` +
      (card
        ? `<p>${escape(said.cartGiftCardOn.replace('{last4}', card.last4))} <button class="button button-quiet" type="submit" name="card" value="" data-cart-uncard>${escape(said.cartCouponRemove)}</button></p>`
        : `<p class="form-field"><label for="cart-card">${escape(said.cartGiftCard)}</label><input id="cart-card" name="card" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false"> <button class="button button-quiet" type="submit" data-cart-card>${escape(said.cartCouponApply)}</button></p>`) +
      `</form>`;
    return { request, url, deps, route, delivery, site, settings, post, fields, pictures, tooLarge, field, language, query, said, which, frame, mainCurrency, chosenCurrency, other, currency, inCurrency, money, cardRates, withCard, homeCountry, taxedTo, taxNote, asksCountry, secure, cookie, draw, measured, to, counted, secret, cart, wishlistPart, backForm, zoned, own, methodOf, ask, methodsAll, nowhere, bought, current, couponForm, cardForm };
  }
  /** One request to a page of the shop, read by `visitOf`. */
  type Visit = Exclude<Awaited<ReturnType<typeof visitOf>>, Response>;

  /** The checkout's box, a reminder's links, "E-mail me when it's back" and the wishlist. Null for the other pages. */
  async function asidePages(visit: Visit): Promise<Response | null> {
    const { request, url, deps, route, settings, post, fields, field, language, said, which, cookie, draw, to, counted, secret, cart, wishlistPart, own } = visit;
    // The checkout's box (ADR 0135 d3), said by the page's script as soon as it is ticked or taken away.
    if (route === '/_/checkout/remind') {
      if (!post) return plain('not found', 404);
      if (cart) await keepRemind(hashed(secret), { remind: field('remind', 3) === 'yes', email: cleanEmail(field('email', 254)), name: field('name', 120), language });
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }
    // The links in a cart's reminder (ADR 0135 d3): the cart filled again in this browser, or the reminder forgotten.
    const reminded = /^\/_\/cart\/(back|stop)\/([A-Za-z0-9_-]{20,100})$/.exec(route);
    if (reminded) {
      // Each e-mail of the series has its own link (ADR 0153 d3): its hash is one of the row's, which are 64 hex digits apart.
      const row = await one("SELECT * FROM shop_cart_mails WHERE token LIKE ? AND state IN ('sent', 'back', 'stopped')", [`%${hashed(reminded[2] as string)}%`]);
      const home = `<p><a href="/">${escape(said.cartBack)}</a></p>`;
      if (reminded[1] === 'stop') {
        if (row) await db.run("UPDATE shop_cart_mails SET state = 'stopped', email = '', updated_at = ? WHERE id = ? AND state = 'sent'", [new Date().toISOString(), String(row.id)]);
        return draw(said.cart, `<p class="lead" data-cart-stopped>${escape(said.cartStopped)}</p>${home}`);
      }
      const kept = row && row.state !== 'stopped' ? await one('SELECT items, shipping FROM shop_carts WHERE id = ?', [String(row.cart)]) : null;
      if (!row || !kept) return draw(said.cart, `<p class="lead" data-cart-gone>${escape(said.cartReturnedGone)}</p>${home}`, undefined, 404);
      const items: unknown = JSON.parse(String(kept.items));
      const was = isObject(items) ? items : { lines: items };
      const lines = keptLines(was.lines);
      // The coupon of the last e-mail the cart was sent, when it has one; else the one the cart had.
      const offered = settings.carts.mails[Math.min(sentCount(row), settings.carts.mails.length) - 1]?.coupon ?? '';
      const offer = offered && (await couponOf(offered)) ? offered : couponCode(was.coupon);
      const fresh = newSecret();
      await keepCart(fresh, lines, String(kept.shipping), offer, countryOf(was.country));
      await db.run('DELETE FROM shop_carts WHERE id = ?', [String(row.cart)]);
      await db.run('UPDATE shop_cart_mails SET cart = ?, updated_at = ? WHERE id = ?', [hashed(fresh), new Date().toISOString(), String(row.id)]);
      return to('/_/cart', 'back', { 'set-cookie': [cookie(fresh, CART_DAYS * 86_400), counted(lines.reduce((sum, l) => sum + l.quantity, 0))] });
    }
    // "E-mail me when it's back" (ADR 0135 d4): an address kept for one product or combination sold out, once.
    if (route === '/_/stock') {
      if (!post || !settings.stockMails.back) return plain('not found', 404);
      const product = field('product', 300);
      const variant = field('variant', 300);
      const email = cleanEmail(field('email', 254));
      const { name, href } = await productLink(product);
      const back = `<p><a href="${escape(href)}">${escape(name)}</a></p>`;
      const row = WISHED.test(product) ? await one('SELECT quantity FROM shop_stock WHERE id = ?', [stockId(product, variant)]) : null;
      if (!row) return draw(said.stockBackTitle, back, { text: said.stockBackNot, failed: true }, 404);
      if (Number(row.quantity) > 0) return draw(said.stockBackTitle, back, { text: said.stockBackThere.replace('{name}', name) });
      if (!email) return draw(said.stockBackTitle, back, { text: said.stockBackBad, failed: true }, 400);
      if (Number((await one('SELECT COUNT(*) AS n FROM shop_stock_waits WHERE stock = ?', [stockId(product, variant)]))?.n ?? 0) < WAITS_MAX) {
        try {
          await db.run('INSERT INTO shop_stock_waits (id, stock, product, variant, email, language, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [hashed(`${stockId(product, variant)}|${email}`).slice(0, 40), stockId(product, variant), product, variant, email, language, new Date().toISOString()]);
        } catch {
          // Asked already: once is enough.
        }
      }
      return draw(said.stockBackTitle, back, { text: said.stockBackKept.replace('{email}', email).replace('{name}', name) });
    }
    // The wishlist (ADR 0135 d5).
    if (route === '/_/wishlist') {
      if (!settings.wishlist) return plain('not found', 404);
      const me = await deps.visitor(request);
      const listed = (raw: string): string[] => [...new Set(raw.split(/[\s,]+/).filter((x) => WISHED.test(x)))].slice(-WISHLIST_MAX);
      if (post) {
        const items = listed(fields.get('items') ?? '');
        const removed = listed(fields.get('removed') ?? '');
        // Signed in: what the browser kept joins the account's, less what was taken off since.
        if (me) {
          const had = await wishlistOf(me.id);
          await keepWishlist(me.id, [...had, ...items.filter((x) => !had.includes(x))].filter((x) => !removed.includes(x)));
          return to('/_/wishlist', 'synced');
        }
        return draw(said.wishlist, await wishlistPart(items, 'local', true));
      }
      if (me) return draw(said.wishlist, await wishlistPart(await wishlistOf(me.id), 'account', url.searchParams.get('said') === 'synced'));
      return draw(said.wishlist, await wishlistPart([], 'local', false));
    }
    return null;
  }

  /** The cart (ADR 0065): lines changed, a coupon or a gift card, the country and the way to deliver. */
  async function cartPage(visit: Visit): Promise<Response> {
    const { url, delivery, site, settings, post, fields, field, language, query, said, other, currency, money, cardRates, withCard, homeCountry, taxedTo, taxNote, asksCountry, cookie, draw, to, counted, secret, cart, zoned, own, methodOf, ask, methodsAll, nowhere, bought, current, couponForm, cardForm } = visit;
    if (post) {
      const lines = [...(cart?.lines ?? [])];
      let shipping = cart?.shipping ?? '';
      let coupon = cart?.coupon ?? '';
      let country = cart?.country ?? '';
      let card = cart?.card ?? '';
      let notice = 'updated';
      const product = field('product', 300);
      if (product) {
        // From a product's Buy part (ADR 0065 d3).
        const variant = field('variant', 300);
        const quantity = Math.min(quantityOf(field('quantity', 6)) || 1, QUANTITY_MAX);
        // A gift card (ADR 0135 d2): the value the buyer typed, and who it is for.
        const amount = fields.has('amount') ? (moneyOf(field('amount', 20)) ?? 0) : 0;
        const to = giftToOf({ name: field('giftName', 80), email: field('giftEmail', 254), from: field('giftFrom', 80), message: (fields.get('giftMessage') ?? '').slice(0, 500), day: field('giftDay', 10) }, today());
        const asked: Kept = { product, variant, quantity, ...(amount ? { amount } : {}), ...(forBuyer(to) ? {} : { to }) };
        const line = await resolve(site, settings, asked, other);
        const one: Kept = line.giftCard ? asked : { product, variant, quantity };
        const there = lines.find((l) => l.product === product && l.variant === variant && (l.amount ?? 0) === (one.amount ?? 0) && sameTo(l.to, one.to));
        const wanted = Math.min((there?.quantity ?? 0) + quantity, QUANTITY_MAX, line.left === null || line.backorders ? QUANTITY_MAX : line.left);
        if (line.price === null || wanted < 1 || (!there && lines.length >= CART_LINES)) notice = 'notadded';
        else {
          if (there) there.quantity = wanted;
          else lines.push({ ...one, quantity: wanted });
          notice = 'added';
        }
      } else if (fields.has('card')) {
        // A gift card's own form (ADR 0135 d2): a code typed, or none to take it off.
        const typed = field('card', 60);
        const found = typed ? await cardBy(giftId(giftCodeOf(typed) || 'x')) : null;
        if (!typed) card = '';
        else if (!giftCodeOf(typed) || !cardPays(found) || cardIn(found.balance, found.currency, currency, cardRates) === null) notice = 'cardbad';
        else {
          card = found.id;
          notice = 'card';
        }
      } else if (fields.has('coupon')) {
        // The coupon's own form (ADR 0065 d8): a code typed, or none to take it off.
        const typed = couponCode(field('coupon', 80));
        const kept = await couponOf(typed);
        const problem = kept ? couponProblem(kept, 0) : null;
        if (!field('coupon', 80)) {
          coupon = '';
          notice = 'updated';
        } else if (!kept || problem === 'ended') notice = 'couponbad';
        else if (problem === 'used') notice = 'couponused';
        else {
          // One under its smallest order is kept, and said in the cart until the order reaches it.
          coupon = kept.code;
          notice = 'coupon';
        }
      } else {
        const removed = fields.get('remove');
        for (let i = lines.length - 1; i >= 0; i--) {
          const typed = fields.get(`q${i}`);
          const quantity = typed === null ? (lines[i] as Kept).quantity : (quantityOf(typed) ?? (lines[i] as Kept).quantity);
          if (removed === String(i) || quantity === 0) lines.splice(i, 1);
          else (lines[i] as Kept).quantity = Math.min(quantity, QUANTITY_MAX);
        }
        // The country first (ADR 0134 d4): the ways offered follow it.
        if (fields.has('country') && countryOf(field('country', 2))) country = countryOf(field('country', 2));
        // An extension's way (ADR 0076 d4.1) is checked when it is used: what it offers may change with the address.
        if (fields.has('shipping') && (methodOf(field('shipping', 120)) || field('shipping') === '' || EXTENSION_WAY.test(field('shipping', 120)))) shipping = field('shipping', 120);
      }
      if ((notice === 'notadded' || notice === 'couponbad' || notice === 'couponused' || notice === 'cardbad') && !cart) return to('/_/cart', notice);
      const kept = cart ? secret : newSecret();
      await keepCart(kept, lines, shipping, coupon, country, card);
      // A cart emptied is not reminded (ADR 0135 d3), nor reminded again (ADR 0153 d3).
      if (!lines.length) await endSeries('cart', hashed(kept));
      const items = lines.reduce((sum, line) => sum + line.quantity, 0);
      return to('/_/cart', notice, { 'set-cookie': [...(cart ? [] : [cookie(kept, CART_DAYS * 86_400)]), counted(items)] });
    }
    const { lines, notices, coupon, card } = await current();
    const NOTICES: Record<string, Notice> = {
      added: { text: said.cartAdded },
      updated: { text: said.cartUpdated },
      notadded: { text: said.cartNotAdded, failed: true },
      changed: { text: said.checkoutChanged, failed: true },
      coupon: { text: said.cartCouponAdded },
      couponbad: { text: said.cartCouponBad, failed: true },
      couponused: { text: said.cartCouponUsed, failed: true },
      card: { text: said.cartGiftCardAdded },
      back: { text: said.cartReturned },
      cardbad: { text: said.cartGiftCardBad, failed: true },
    };
    // Nothing to send (ADR 0126 d3): no way to deliver is chosen.
    const sending = bought(lines).some((l) => l.delivered);
    if (sending) await ask(bought(lines), null);
    if (sending && zoned && !deliversTo(settings, delivery.shipTo) && !delivery.offered.length) notices.push(nowhere(delivery.shipTo));
    const notice: Notice | undefined = notices.length ? { text: notices.join(' '), failed: true } : NOTICES[url.searchParams.get('said') ?? ''];
    if (!lines.length) return draw(said.cart, `<p class="lead" data-cart-empty>${escape(said.cartEmpty)}</p><p><a href="/">${escape(said.cartBack)}</a></p>`, notice);
    const all = sending ? methodsAll() : [];
    const method = sending ? (methodOf(cart?.shipping ?? '') ?? (all.length === 1 ? (all[0] as ShippingMethod) : null)) : null;
    const rule = vatRuleOf(settings, homeCountry, delivery.shipTo, false);
    const taxed = taxedTo(bought(lines), method, rule, delivery.shipTo);
    const totals = withCard(totalsOf(freeFirst(taxed.lines), taxed.method, settings, coupon, taxed.shippingRate), card);
    const rows = lines
      .map(
        (l, i) =>
          `<tr${l.price === null ? ' class="cart-gone"' : ''}><td>${l.href ? `<a href="${escape(l.href)}">${escape(l.name)}</a>` : escape(l.name)}${l.variant ? `<br><small>${escape(l.variant)}</small>` : ''}${l.renews ? `<br><small data-renews="${l.renews}">${escape(renewsText(said, l.renews, l.renewsIn, l.trial))}</small>` : ''}${l.backorders && l.left !== null && l.quantity > Math.max(0, l.left) ? `<br><small data-backorder="${l.quantity - Math.max(0, l.left)}">${escape(backorderText(said, l.quantity - Math.max(0, l.left)))}</small>` : ''}${l.off === false ? `<br><small data-coupon-not>${escape(said.cartCouponNotThis)}</small>` : ''}${giftToText(said, l.to) ? `<br><small data-gift-to>${escape(giftToText(said, l.to))}</small>` : ''}${l.price === null ? `<br><small>${escape(said.cartGone)}</small>` : ''}</td>` +
          `<td>${l.price === null ? '' : escape(money(l.trial ? 0 : l.price))}</td>` +
          `<td><input type="number" name="q${i}" value="${l.quantity}" min="0" max="${Math.min(QUANTITY_MAX, l.left === null || l.backorders ? QUANTITY_MAX : l.left)}" inputmode="numeric" aria-label="${escape(`${said.shopQuantity}: ${l.name}`)}"></td>` +
          `<td>${l.price === null ? '' : escape(money(l.trial ? 0 : l.price * l.quantity))}</td>` +
          `<td><button type="submit" form="cart-remove" name="remove" value="${i}" class="cart-remove">${escape(said.cartRemove)}</button></td></tr>`,
      )
      .join('');
    const where =
      (sending && zoned) || asksCountry
        ? `<p class="form-field"><label for="cart-country">${escape(sending ? said.cartCountry : said.checkoutCountry)}</label><select id="cart-country" name="country" autocomplete="country" data-cart-country>${countriesFor(language, homeCountry)
            .map((c) => `<option value="${c.code}"${delivery.shipTo === c.code ? ' selected' : ''}>${escape(c.name)}</option>`)
            .join('')}</select></p>`
        : '';
    const choose = all.length
      ? `<p class="form-field"><label for="cart-shipping">${escape(said.cartShipping)}</label><select id="cart-shipping" name="shipping"><option value="">${escape(said.shopChoose)}…</option>${all
          .map((m) => `<option value="${escape(m.id)}"${method?.id === m.id ? ' selected' : ''}>${escape(m.name)}: ${escape(shippingCost(m, totals.subtotal) ? money(shippingCost(m, totals.subtotal)) : said.cartShippingFree)}</option>`)
          .join('')}</select></p>`
      : '';
    return draw(
      said.cart,
      `<form id="cart-remove" method="post" action="/_/cart${query}"></form>` +
        `<form class="form cart" method="post" action="/_/cart${query}" accept-charset="utf-8"><table class="cart-lines"><thead><tr><th scope="col">${escape(said.cartProduct)}</th><th scope="col">${escape(said.cartPrice)}</th><th scope="col">${escape(said.shopQuantity)}</th><th scope="col">${escape(said.cartLineTotal)}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` +
        `${where}${choose}<p><button class="button button-quiet" type="submit">${escape(said.cartUpdate)}</button></p></form>` +
        couponForm(cart?.coupon ?? '') +
        cardForm(card) +
        totalsPart(said, totals, money, method ? method.name : null, settings.vat, taxNote(rule, delivery.shipTo)) +
        (bought(lines).length ? `<p><a class="button" href="/_/checkout${query}" data-cart-checkout>${escape(said.cartToCheckout)}</a></p>` : ''),
      notice,
    );
  }

  /** The checkout (ADR 0065): the buyer's details, the way to deliver and to pay, and the order made. */
  async function checkoutPage(visit: Visit): Promise<Response> {
    const { request, url, deps, delivery, site, settings, post, fields, field, language, query, said, which, mainCurrency, other, currency, money, cardRates, withCard, homeCountry, taxedTo, taxNote, cookie, draw, measured, to, counted, secret, cart, zoned, methodOf, ask, methodsAll, nowhere, bought, current } = visit;
    const { lines, coupon, card } = await current();
    const buying = bought(lines);
    if (!buying.length) return to('/_/cart');
    // What is only downloaded or used is not sent (ADR 0126 d3): no way to deliver, no address, nothing paid on delivery.
    const sending = buying.some((l) => l.delivered);
    const digital = buying.some((l) => l.files > 0);
    const payments = await choicesFor(settings, language, deps.providers, sending);
    const address = post && fields.get('street') ? { street: field('street'), town: field('town'), county: field('county'), postcode: field('postcode') } : null;
    if (post && countryOf(field('country', 2))) delivery.shipTo = countryOf(field('country', 2));
    if (sending) await ask(buying, address);
    // Closed only when it delivers nowhere: a country it does not deliver to is said on the form.
    if (!payments.length || (sending && !settings.shipping.length && !delivery.offered.length)) return draw(said.checkout, `<p class="lead" data-checkout-closed>${escape(said.checkoutClosed)}</p>`, undefined, 503);
    const me = await deps.visitor(request);
    if (settings.account && !me && (await deps.accounts())) {
      const back = `/_/checkout${query}`;
      return draw(said.checkout, `<p class="lead" data-checkout-sign-in>${escape(said.checkoutSignIn)}</p><p><a class="button" href="/_/account?back=${encodeURIComponent(back)}${language === site.language ? '' : `&amp;l=${encodeURIComponent(language)}`}">${escape(said.accountSignIn)}</a></p>`, undefined, 403);
    }
    // The box for text messages (ADR 0153 d2): while a text-message extension is on and the owner sends buyers one.
    const texting = (settings.texts.paid || settings.texts.sent || settings.texts.ready) && (await textingOf()?.who()) != null;
    const typed: Typed = post
      ? Object.fromEntries(['name', 'email', 'phone', 'street', 'town', 'county', 'postcode', 'country', 'company', 'companyName', 'taxCode', 'registration', 'shipping', 'payment', 'note', 'remind', 'noreview', 'texts'].map((k) => [k, field(k, k === 'note' ? 1000 : 200)]))
      : { name: me?.name ?? '', email: me?.email ?? '', country: delivery.shipTo, shipping: methodOf(cart?.shipping ?? '')?.id ?? (methodsAll().length === 1 ? (methodsAll()[0]?.id ?? '') : ''), payment: payments.length === 1 ? (payments[0]?.id ?? '') : '' };
    const method = sending ? methodOf(typed.shipping ?? '') : null;
    // Days free (ADR 0151 d4), once for a buyer: one who had them for a product pays it from the first day.
    const asking = cleanEmail(typed.email ?? '') || me?.email || '';
    // Told apart by mailbox and phone too (ADR 0154 d3), so a second spelling of an address is not a new buyer.
    for (const l of buying) if (l.trial && (await hadTrial(l.product, asking, me?.id ?? '', typed.phone ?? ''))) delete l.trial;
    // VAT by the buyer's country (ADR 0134 d5); a business's number is checked with VIES only when the order is sent.
    const buyerCountry = post ? countryOf(typed.country) : delivery.shipTo;
    const vatNumber = post && typed.company === 'yes' && settings.vat && settings.reverse && inEu(homeCountry) && buyerCountry !== homeCountry ? euVatNumber(typed.taxCode ?? '', buyerCountry) : '';
    const checked = vatNumber && (await (deps.vies ?? viesCheck)(vatNumber)) === true ? new Date().toISOString() : '';
    const rule = vatRuleOf(settings, homeCountry, buyerCountry, checked !== '');
    const taxed = taxedTo(buying, method, rule, buyerCountry);
    const totals = withCard(totalsOf(freeFirst(taxed.lines), taxed.method, settings, coupon, taxed.shippingRate), card);
    // Nothing left to pay once a gift card paid (ADR 0135 d2): no way to pay is asked.
    const due = dueOf(totals);
    const page = (notice?: Notice, bad = new Set<string>(), status = 200): Response =>
      draw(
        said.checkout,
        linesPart(said, freeFirst(taxed.lines).map((l) => ({ ...l, href: l.href })), money) +
          (post ? '' : measured('begin_checkout', taxed.lines, totals.total, currency)) +
          totalsPart(said, totals, money, method ? method.name : null, settings.vat, taxNote(rule, buyerCountry, vatNumber)) +
          checkoutForm(said, settings, { action: `/_/checkout${query}`, typed, bad, methods: methodsAll(), money, subtotal: totals.subtotal, total: totals.total, payments, countries: countriesFor(language, homeCountry), country: delivery.shipTo, delivered: sending, digital, due, remind: settings.carts.on, reviewMail: settings.reviewMail.on, texts: texting }),
        notice,
        status,
      );
    const farAway = sending && zoned && !deliversTo(settings, delivery.shipTo) && !methodsAll().length;
    if (!post) return page(farAway ? { text: nowhere(delivery.shipTo), failed: true } : undefined, farAway ? new Set(['country']) : undefined);
    // What is wrong, field by field.
    const bad = new Set<string>();
    const email = cleanEmail(typed.email ?? '');
    // The box to be reminded of the cart (ADR 0135 d3), as sent with the form, whatever else is wrong with it.
    await keepRemind(hashed(secret), { remind: typed.remind === 'yes', email, name: typed.name ?? '', language });
    if (!typed.name) bad.add('name');
    if (!email) bad.add('email');
    if (!/^\+?[\d\s().-]{6,30}$/.test(typed.phone ?? '')) bad.add('phone');
    if (sending && !method) bad.add('shipping');
    const paying: PaymentChoice | undefined = due === 0 ? { id: GIFT_PAID, label: said.orderPaidByCard, hint: '' } : payments.find((p) => p.id === typed.payment);
    if (!paying) bad.add('payment');
    if (method && !method.pickup) for (const k of ['street', 'town', 'county']) if (!typed[k]) bad.add(k);
    // Files given at once (ADR 0126 d5): the buyer asks for them and agrees to lose the right to withdraw.
    if (digital && fields.get('digital') !== 'yes') bad.add('digital');
    const company = typed.company === 'yes';
    if (company) for (const k of ['companyName', 'taxCode']) if (!typed[k]) bad.add(k);
    const country = countryOf(typed.country);
    if (typed.country && !country) bad.add('country');
    // Sent by zone (ADR 0134 d4): to a country, and only where the shop delivers.
    if (zoned && method && !method.pickup && !country) bad.add('country');
    if (zoned && sending && country && !method && !deliversTo(settings, country) && !delivery.offered.length) {
      bad.add('country');
      return page({ text: nowhere(country), failed: true }, bad, 400);
    }
    if (fields.get('terms') !== 'yes') bad.add('terms');
    // A coupon only for some buyers (ADR 0151 d3): another address is told so, and may take it off in the cart.
    if (coupon && email && !couponFor(coupon, email)) {
      bad.add('email');
      return page({ text: said.checkoutCouponEmail.replace('{code}', coupon.code), failed: true }, bad, 400);
    }
    if (bad.size) return page({ text: said.checkoutInvalid, failed: true }, bad, 400);
    // A coupon one buyer may use only so often (ADR 0154 d1): told at checkout, where the buyer is known.
    if (coupon && (await usedByBuyer(coupon, email, me?.id ?? '', typed.phone ?? ''))) {
      bad.add('email');
      return page({ text: said.checkoutCouponBuyer.replace('{code}', coupon.code), failed: true }, bad, 400);
    }
    // The buyer agrees to what they saw: a price or a delivery that changed since is shown again first.
    if (field('total', 20) !== String(totals.total) || lines.some((l) => l.price === null)) {
      if (lines.some((l) => l.price === null)) return to('/_/cart', 'changed');
      return page({ text: said.checkoutChanged, failed: true }, new Set(), 409);
    }
    // The coupon's use first: one used up meanwhile sends the buyer back to the cart, which says so.
    if (totals.coupon && !(await takeCoupon(totals.coupon))) return to('/_/cart', 'changed');
    const taken = await take(buying);
    if (taken.short !== null) {
      await giveCouponBack(totals.coupon);
      return page({ text: said.checkoutNoStock.replace('{name}', taken.short), failed: true }, new Set(), 409);
    }
    // The gift card's part (ADR 0135 d2), taken in one statement: one spent meanwhile sends the buyer back to the cart.
    const cardTake = card && totals.card ? cardTaken(totals.card.amount, card.balance, card.currency, currency, cardRates) : 0;
    if (card && cardTake && !(await takeCard(card.id, cardTake))) {
      await giveCouponBack(totals.coupon);
      // Only what `take` took: a product whose stock is not counted was never taken.
      await giveBack({ data: { lines: buying.filter((l) => l.left !== null) } } as unknown as Order);
      return to('/_/cart', 'changed');
    }
    const chosen: ShippingMethod = method ?? { id: '', name: '', price: 0, free: null, pickup: '' };
    const data: OrderData = {
      buyer: {
        name: typed.name as string,
        email,
        phone: typed.phone as string,
        street: chosen.pickup ? '' : (typed.street ?? ''),
        town: chosen.pickup ? '' : (typed.town ?? ''),
        county: chosen.pickup ? '' : (typed.county ?? ''),
        postcode: chosen.pickup ? '' : (typed.postcode ?? ''),
        ...(country ? { country } : {}),
        company: company ? { name: typed.companyName ?? '', taxCode: typed.taxCode ?? '', registration: typed.registration ?? '' } : null,
      },
      lines: freeFirst(taxed.lines).map((l) => ({ product: l.product, variant: l.variant, name: l.name, sku: l.sku, weight: l.weight, price: l.price, quantity: l.quantity, rate: settings.vat ? l.rate : 0, ...(l.renews ? { renews: l.renews, ...(l.renewsIn ? { renewsIn: l.renewsIn } : {}), ...(l.trial ? { trial: l.trial } : {}) } : {}), ...(owedOf(l, taken.backordered) ? { backorder: owedOf(l, taken.backordered) } : {}), ...(l.delivered ? {} : { delivered: false as const }), ...(l.giftCard ? { gift: true as const, ...(l.to ? { to: l.to } : {}) } : {}) })),
      // Delivery is taxed at the site's first rate (totalsOf): kept, since the rates may change. Nothing sent: no way to deliver.
      shipping: method ? { id: chosen.id, name: chosen.name, price: totals.shipping, pickup: chosen.pickup, ...(settings.vat ? { rate: taxed.shippingRate ?? settings.rates[0] ?? 0 } : {}) } : { id: '', name: '', price: 0, pickup: '' },
      payment: (paying as PaymentChoice).id,
      ...(byExtension((paying as PaymentChoice).id) ? { paymentName: (paying as PaymentChoice).label } : {}),
      transfer: typed.payment === 'transfer' ? { holder: settings.transfer.holder, iban: settings.transfer.iban, bank: settings.transfer.bank } : null,
      totals,
      vat: settings.vat,
      currency,
      // Bought in another currency (ADR 0134 d1): the frozen rate its prices were converted at.
      ...(other ? { exchange: { main: mainCurrency, rate: other.rate } } : {}),
      note: typed.note ?? '',
      tracking: '',
      history: [],
      ...(digital ? { waived: new Date().toISOString() } : {}),
      ...(settings.reviewMail.on && typed.noreview === 'yes' ? { noReviewMail: true as const } : {}),
      ...(texting && typed.texts === 'yes' ? { texts: true as const } : {}),
      ...(card && cardTake ? { giftCard: { id: card.id, taken: cardTake, currency: card.currency } } : {}),
      ...(rule === 'oss' ? { tax: { rule, country: buyerCountry } } : rule === 'reverse' ? { tax: { rule, country: buyerCountry, number: vatNumber, checked } } : {}),
    };
    // Paid by transfer or with an extension's way, it waits for the money; paid on delivery, it is prepared at once.
    const state: OrderState = data.payment === 'cod' ? 'preparing' : 'waiting';
    data.history.push({ state, at: new Date().toISOString() });
    let order: Order;
    try {
      order = await place(data, email, me?.id ?? '', language, state);
    } catch (error) {
      // Not placed after all: what was taken above is given back, the coupon's use, the stock and the gift card's part.
      await giveCouponBack(totals.coupon).catch(() => undefined);
      await giveBack({ data: { lines: buying.filter((l) => l.left !== null) } } as unknown as Order).catch(() => undefined);
      if (card && cardTake) await db.run('UPDATE shop_gift_cards SET balance = balance + ?, updated_at = ? WHERE id = ?', [cardTake, new Date().toISOString(), card.id]).catch(() => undefined);
      throw error;
    }
    if (data.giftCard) await cardUsed(data.giftCard.id, order.id, data.giftCard.taken);
    told('order.made', order);
    await db.run('DELETE FROM shop_carts WHERE id = ?', [hashed(secret)]);
    // A cart reminded and brought back is counted; one not yet reminded is forgotten (ADR 0135 d3).
    await cartOrdered(hashed(secret));
    if (taken.crossed) await store.touch();
    // Low stock, told to the owner once (ADR 0135 d4).
    await lowAfter(buying).catch(() => undefined);
    const link = orderLink(site, url, order);
    await tell(email, 'orderReceived', order, link);
    await tell(await ownerAddress(settings), 'orderNew', order, link);
    await textAbout(order, 'owner', link);
    // Paid whole by a gift card (ADR 0135 d2): paid at once, its cards and files given, as any order paid.
    if (order.data.payment === GIFT_PAID) {
      const done = await change(order, { state: 'paid' }, url);
      if (!('error' in done)) order = done.order;
    }
    // Paid with an extension's way (ADR 0076 d4.1): the buyer is sent to pay at once, or back to the order to try again.
    if (byExtension(order.data.payment)) return payWith(order, link, deps.providers, { 'set-cookie': cookie('', 0) }, counted(0));
    return to(`/_/order/${order.secret}`, 'placed', { 'set-cookie': [cookie('', 0), counted(0)] });
  }

  /** An order's own page, by its secret: what was bought, paying, downloads and reviews. */
  async function orderPage(visit: Visit): Promise<Response> {
    const { request, url, deps, route, site, settings, post, fields, pictures, tooLarge, field, language, query, said, draw, measured, to, counted, secret } = visit;
    const [, asked, rest = ''] = /^\/_\/order\/([A-Za-z0-9_-]{20,100})(\/pay|\/review|\/file\/[A-Za-z0-9]{1,40}|\/download\/[A-Za-z0-9_-]{16,40})?$/.exec(route) ?? [];
    const posted = rest === '/pay' || rest === '/review';
    const order = asked && post === posted ? await orderBy('secret', asked) : null;
    if (!order) return draw(said.orderGone, `<p><a href="/">${escape(said.cartBack)}</a></p>`, undefined, 404);
    // A file bought (ADR 0126 d4): counted, only while its link lasts and the order stands.
    if (rest.startsWith('/download/')) return download(order, rest.slice(10), request, said, draw);
    // A review of a product of this order (ADR 0126 d1).
    if (rest === '/review') {
      // With up to three pictures (ADR 0135 d7): more, or one too large, and nothing is kept.
      const done = !tooLarge && (await review(order, { product: field('product', 300), stars: field('stars', 2), body: (fields.get('body') ?? '').slice(0, REVIEW_MAX).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim(), name: field('name', 60) }, pictures));
      return to(`/_/order/${order.secret}`, done ? 'reviewed' : 'reviewbad');
    }
    // An order an extension made (ADR 0114 d2): the way the buyer chose here, then paid as at checkout.
    if (rest === '/pay' && order.state === 'waiting' && order.data.payment === '') {
      const chosen = (await choicesFor(settings, language, deps.providers, false)).find((p) => p.id === field('payment', 120));
      if (!chosen) return to(`/_/order/${order.secret}`);
      const data: OrderData = {
        ...order.data,
        payment: chosen.id,
        ...(byExtension(chosen.id) ? { paymentName: chosen.label } : {}),
        transfer: chosen.id === 'transfer' ? { holder: settings.transfer.holder, iban: settings.transfer.iban, bank: settings.transfer.bank } : null,
      };
      await db.run('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(data), new Date().toISOString(), order.id]);
      if (!byExtension(chosen.id)) return to(`/_/order/${order.secret}`);
      return payWith({ ...order, data }, orderLink(site, url, order), deps.providers);
    }
    // Paying again, for an order that still waits for it.
    if (rest === '/pay') return order.state === 'waiting' && byExtension(order.data.payment) ? payWith(order, orderLink(site, url, order), deps.providers) : to(`/_/order/${order.secret}`);
    const files = (await store.orderFiles(order.id)).filter((f) => f.buyer);
    if (rest.startsWith('/file/')) {
      // A file an extension put on the order for its buyer (ADR 0076 d4.4); only for this order.
      const one = files.find((f) => f.id === rest.slice(6));
      const file = one ? await store.extensionFile(one.id) : null;
      if (!file) return draw(said.orderGone, `<p><a href="/">${escape(said.cartBack)}</a></p>`, undefined, 404);
      return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
        headers: {
          'content-type': file.type,
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        },
      });
    }
    const shown = (n: number): string => moneyText(n, order.data.currency, language);
    const notices: Record<string, Notice> = {
      placed: { text: said.orderPlaced },
      paying: { text: said.orderPaying },
      payfailed: { text: said.orderPayFailed, failed: true },
      reviewed: { text: said.orderReviewed },
      reviewbad: { text: said.checkoutInvalid, failed: true },
    };
    const path = `/_/order/${order.secret}`;
    const given = await downloadsOf(order.id);
    // Told as an order (ADR 0156 d3) once the buyer did their part: on the way back from paying, or when nothing is paid now. Never one opened days later from its e-mail.
    const bought =
      !isFinal(order.state) && order.data.payment !== '' && Date.now() - Date.parse(order.createdAt) < 2 * 86_400_000 && (order.state !== 'waiting' || !byExtension(order.data.payment) || url.searchParams.get('said') === 'paying');
    return draw(
      said.order.replace('{number}', String(order.number)),
      (bought ? measured('purchase', order.data.lines, order.data.totals.total, order.data.currency, String(order.number)) : '') +
      orderPart(said, order, shown, {
        action: `${path}/pay${query}`,
        files: files.map((f) => ({ id: f.id, name: f.name })),
        path,
        query,
        downloads: given,
        later: !given.length && !isFinal(order.state) && !paidFor(order) && (await filesOwed(order)),
        reviews: await reviewsAsked(order, site),
        ...(order.state === 'waiting' && order.data.payment === '' ? { payments: await choicesFor(settings, language, deps.providers, false) } : {}),
      }),
      notices[url.searchParams.get('said') ?? ''],
      200,
      { 'referrer-policy': 'no-referrer' },
    );
  }

  /** An order as the admin lists it. */
  const listed = (o: Order) => ({ id: o.id, number: o.number, state: o.state, createdAt: o.createdAt, name: o.data.buyer.name, email: o.email, total: o.total, currency: o.data.currency, items: o.data.lines.reduce((n, l) => n + l.quantity, 0) });

  /** One CSV cell: quoted when it must be, and never read as a formula by a spreadsheet. */
  const cell = (value: string | number): string => {
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text) && typeof value === 'string') text = `'${text}`;
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  async function admin(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response> {
    if (url.pathname === '/api/shop/invoices.zip') {
      // The invoices the site made (ADR 0122 d4), for the accountant: a list, and each one's PDF and file.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') ?? '') ? (url.searchParams.get('month') as string) : '';
      const kept = await db.rows<Row>('SELECT * FROM shop_invoice_docs ORDER BY created_at, code');
      const docs = kept.map((r) => ({ doc: JSON.parse(String(r.data)) as InvoiceDoc, invoice: String(r.invoice_id), pdf: String(r.pdf ?? ''), xml: String(r.xml ?? '') })).filter((d) => !month || d.doc.issued.startsWith(month));
      // Where the extensions sent each (ADR 0122 d5): "e-Factura (ANAF): accepted 5012345678".
      const sent = new Map<string, string>();
      for (const r of await db.rows<Row>('SELECT * FROM shop_invoice_sent ORDER BY created_at')) {
        const s = asSent(r);
        const words = `${s.place}: ${s.state}${s.reference ? ` ${s.reference}` : ''}`;
        sent.set(String(r.invoice_id), sent.has(String(r.invoice_id)) ? `${sent.get(String(r.invoice_id))}; ${words}` : words);
      }
      const files = new Map<string, string | Uint8Array>();
      const head = ['number', 'kind', 'issued', 'due', 'cancels', 'order', 'buyer', 'company', 'tax code', 'country', 'without VAT', 'VAT', 'total', 'paid', 'currency', 'sent to'];
      const lines = docs.map(({ doc, invoice }) =>
        [
          doc.number,
          doc.kind,
          doc.issued,
          doc.due,
          doc.of?.number ?? '',
          doc.order.number,
          doc.buyer.name,
          doc.buyer.company?.name ?? '',
          doc.buyer.company?.taxCode ?? '',
          doc.buyer.country,
          ((doc.kind === 'credit' ? -1 : 1) * doc.totals.taxable / 100).toFixed(2),
          ((doc.kind === 'credit' ? -1 : 1) * doc.totals.vat / 100).toFixed(2),
          ((doc.kind === 'credit' ? -1 : 1) * doc.totals.total / 100).toFixed(2),
          (doc.totals.paid / 100).toFixed(2),
          doc.currency,
          sent.get(invoice) ?? '',
        ]
          .map(cell)
          .join(','),
      );
      files.set('invoices.csv', `\ufeff${[head.join(','), ...lines].join('\r\n')}\r\n`);
      for (const { doc, pdf, xml } of docs) {
        const name = doc.number.replace(/[^A-Za-z0-9._-]+/g, '-');
        for (const [fileId, ext] of [[pdf, 'pdf'], [xml, 'xml']] as const) {
          const file = fileId ? await store.extensionFile(fileId) : null;
          if (file) files.set(`${name}.${ext}`, file.bytes);
        }
      }
      return new Response(zipFiles(files) as Uint8Array<ArrayBuffer>, {
        headers: { 'content-type': 'application/zip', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="invoices${month ? `-${month}` : ''}.zip"` },
      });
    }
    if (url.pathname === '/api/shop/orders' || url.pathname === '/api/shop/orders.csv') {
      const settings = await settingsOf();
      // The owner's, and the editors' when the owner allows it (ADR 0065 d7).
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (url.pathname === '/api/shop/orders.csv') {
        if (request.method !== 'GET') return json({ error: 'not found' }, 404);
        const orders = (await db.rows<Row>('SELECT * FROM shop_orders ORDER BY number')).map(asOrder);
        const head = ['number', 'date', 'state', 'name', 'email', 'phone', 'address', 'company', 'tax code', 'products', 'subtotal', 'coupon', 'discount', 'delivery', 'total', 'currency', 'payment', 'tracking'];
        const rows = orders.map((o) => {
          const b = o.data.buyer;
          return [
            o.number,
            o.createdAt,
            o.state,
            b.name,
            o.email,
            b.phone,
            o.data.shipping.pickup ? o.data.shipping.name : [b.street, b.postcode, b.town, b.county].filter(Boolean).join(', '),
            b.company?.name ?? '',
            b.company?.taxCode ?? '',
            o.data.lines.map((l) => `${l.quantity} × ${l.name}${l.variant ? ` (${l.variant})` : ''}`).join('; '),
            (o.data.totals.subtotal / 100).toFixed(2),
            o.data.totals.coupon ?? '',
            ((o.data.totals.discount ?? 0) / 100).toFixed(2),
            (o.data.totals.shipping / 100).toFixed(2),
            (o.data.totals.total / 100).toFixed(2),
            o.data.currency,
            o.data.payment,
            o.data.tracking,
          ]
            .map(cell)
            .join(',');
        });
        return new Response(`﻿${[head.join(','), ...rows].join('\r\n')}\r\n`, {
          headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="orders.csv"' },
        });
      }
      const id = url.searchParams.get('id') ?? String(body.id ?? '');
      if (request.method === 'GET' && !id) {
        const state = url.searchParams.get('state') ?? '';
        const rows = (ORDER_STATES as readonly string[]).includes(state)
          ? await db.rows<Row>('SELECT * FROM shop_orders WHERE state = ? ORDER BY number DESC', [state])
          : await db.rows<Row>('SELECT * FROM shop_orders ORDER BY number DESC');
        return json({ orders: rows.map(asOrder).map(listed) });
      }
      const order = await orderBy('id', id);
      if (!order) return json({ error: 'there is no such order' }, 404);
      if (request.method === 'PUT') {
        const changed = await change(order, body, url);
        return 'error' in changed ? json({ error: changed.error }, changed.status) : json(changed);
      }
      if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      return json({ order, invoices: await invoicing(order), downloads: await downloadsOf(order.id), owed: paidFor(order) ? false : await filesOwed(order), refund: await refundOffer(order) });
    }
    if (url.pathname === '/api/shop/refund') {
      // Money given back, all or a part (ADR 0135 d1): whoever handles the orders.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      const order = await orderBy('id', String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      const done = await giveRefund(order, body, me.name || me.email, url);
      if ('error' in done) return json({ error: done.error }, done.status);
      return json({ order: done.order, refund: done.refund, invoices: await invoicing(done.order), offer: await refundOffer(done.order) });
    }
    if (url.pathname === '/api/shop/downloads') {
      // New links to a buyer's files (ADR 0126 d4): from the files the products give now, for a new period, sent to the buyer.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      const order = await orderBy('id', String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      if (isFinal(order.state) || !paidFor(order)) return json({ error: 'files are given only for an order that was paid and stands' }, 409);
      if (!(await grant(order, true))) return json({ error: 'the products of this order give no files now' }, 409);
      return json({ downloads: await downloadsOf(order.id) });
    }
    if (url.pathname === '/api/shop/reviews/picture') {
      // A picture of a review (ADR 0135 d7), seen by whoever handles the reviews, shown or not.
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles reviews' }, 403);
      return pictureOf(url.searchParams.get('id') ?? '', false);
    }
    if (url.pathname === '/api/shop/carts') {
      // Carts left behind (ADR 0135 d3): how many in the last 30 days, how many reminded, how many brought back;
      // and for each e-mail of the series (ADR 0153 d3), how many carts were sent it and how many it brought back (the last one each was sent).
      if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      const rows = await db.rows<Row>('SELECT state, token FROM shop_cart_mails');
      const mails = Array.from({ length: CART_MAILS_MAX }, () => ({ sent: 0, back: 0 }));
      for (const row of rows) {
        const count = Math.min(sentCount(row), CART_MAILS_MAX);
        for (let i = 0; i < count; i++) (mails[i] as { sent: number }).sent++;
        if (row.state === 'back' && count) (mails[count - 1] as { back: number }).back++;
      }
      return json({
        left: rows.length,
        reminded: rows.filter((r) => r.state !== 'waiting').length,
        back: rows.filter((r) => r.state === 'back').length,
        mails: mails.slice(0, Math.max((await settingsOf()).carts.mails.length, ...mails.map((m, i) => (m.sent ? i + 1 : 0)))),
      });
    }
    if (url.pathname === '/api/shop/reviews') {
      // Whoever handles the orders handles the reviews (ADR 0126 d1).
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles reviews' }, 403);
      return reviewsApi(request, url, body);
    }
    if (url.pathname === '/api/shop/files') {
      // A file a product gives its buyers (ADR 0126 d2): the body is the file itself, as for the library.
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      if (Number(request.headers.get('content-length') ?? 0) > UPLOAD_MAX_BYTES) return json({ error: `the file is too large: at most ${UPLOAD_MAX_BYTES / 1024 / 1024} MB` }, 413);
      try {
        return json({ file: await store.addShopFile(new Uint8Array(await request.arrayBuffer()), url.searchParams.get('label') ?? '') });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    if (url.pathname === '/api/shop/invoice') {
      const settings = await settingsOf();
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      const order = await orderBy('id', String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      const done = await invoiceNow(order);
      return 'error' in done ? json({ error: done.error }, done.status) : json({ said: done.said, invoices: await invoicing(order) });
    }
    if (url.pathname === '/api/shop/coupons') {
      const settings = await settingsOf();
      // Whoever handles the orders handles the coupons.
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles coupons' }, 403);
      return couponsApi(request, url, body);
    }
    if (url.pathname === '/api/shop/giftcards') {
      const settings = await settingsOf();
      // Whoever handles the orders handles the gift cards (ADR 0135 d2).
      if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles gift cards' }, 403);
      return giftCardsApi(request, url, body, settings);
    }
    if (url.pathname !== '/api/shop/stock') return json({ error: 'not found' }, 404);
    return stockApi(request, url, body);
  }

  /** Every gift card, newest first (the Gift cards screen, ADR 0135 d2): never a code. */
  const giftCards = async (): Promise<GiftCard[]> => (await db.rows<Row>('SELECT * FROM shop_gift_cards ORDER BY created_at DESC LIMIT 1000')).map(asCard);

  /**
   * `/api/shop/giftcards` (ADR 0135 d2): every card (GET), one with where it
   * was used (`GET ?id=`), one made by hand (POST: `value` as typed,
   * `currency`, who it is for; its code answered once), one stopped or
   * started again (PUT `{ id, state }`).
   */
  async function giftCardsApi(request: Request, url: URL, body: Record<string, unknown>, settings: ShopSettings): Promise<Response> {
    if (request.method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      if (!id) return json({ cards: await giftCards() });
      const card = await cardBy(id);
      if (!card) return json({ error: 'there is no such gift card' }, 404);
      const uses: { order: string; number: number; value: number; at: string }[] = [];
      for (const r of await db.rows<Row>('SELECT * FROM shop_gift_uses WHERE card = ? ORDER BY created_at', [id])) {
        const order = await orderBy('id', String(r.order_id));
        uses.push({ order: String(r.order_id), number: order?.number ?? 0, value: Number(r.value), at: String(r.created_at) });
      }
      return json({ card, uses });
    }
    if (request.method === 'POST') {
      const value = moneyOf(typeof body.value === 'number' ? String(body.value) : body.value);
      if (!value) return json({ error: 'a gift card is worth a sum above nought' }, 400);
      const main = (await store.site()).business?.currency || 'RON';
      const currency = String(body.currency ?? main);
      if (currency !== main && !settings.currencies.some((c) => c.code === currency)) return json({ error: 'the shop does not sell in that currency' }, 400);
      if (Number((await one('SELECT COUNT(*) AS n FROM shop_gift_cards', []))?.n ?? 0) >= 100_000) return json({ error: 'the shop keeps too many gift cards' }, 409);
      const to = giftToOf(isObject(body.to) ? body.to : {}, today());
      const months = body.months === undefined ? settings.giftMonths : Math.max(0, Math.min(120, Math.floor(Number(body.months)) || 0));
      const site = await store.site();
      const made = await makeCard({ value, currency, source: 'owner', order: '', madeFor: `owner:${crypto.randomUUID()}`, to, months, language: site.language, buyer: { name: to.name, email: to.email } });
      return json({ card: made.card, code: made.code, cards: await giftCards() });
    }
    if (request.method === 'PUT') {
      const state = body.state === 'stopped' ? 'stopped' : body.state === 'active' ? 'active' : '';
      if (!state) return json({ error: 'a gift card is active or stopped' }, 400);
      if ((await db.changed('UPDATE shop_gift_cards SET state = ?, updated_at = ? WHERE id = ?', [state, new Date().toISOString(), String(body.id ?? '')])) !== 1) return json({ error: 'there is no such gift card' }, 404);
      return json({ cards: await giftCards() });
    }
    return json({ error: 'not found' }, 404);
  }

  /** A review as the Reviews screen lists it (ADR 0126 d1): with the order it came from, by number. */
  const listedReview = (r: Row, numbers: Map<string, number>) => ({
    id: String(r.id),
    product: String(r.product),
    order: numbers.get(String(r.order_id)) ?? 0,
    orderId: String(r.order_id),
    name: String(r.name),
    stars: Number(r.stars),
    body: String(r.body),
    language: String(r.language),
    state: r.state === 'shown' ? 'shown' : 'waiting',
    answer: String(r.answer),
    at: String(r.created_at),
    updated: String(r.updated_at),
  });
  /**
   * The Reviews screen (ADR 0126 d1): GET lists them, those waiting first;
   * PUT shows or hides one and sets the shop's answer; DELETE takes one away.
   * A change to what a product's page shows builds it again.
   */
  async function reviewsApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response> {
    const list = async (): Promise<Response> => {
      const rows = await db.rows<Row>("SELECT * FROM shop_reviews ORDER BY CASE WHEN state = 'waiting' THEN 0 ELSE 1 END, updated_at DESC, id");
      const numbers = new Map<string, number>();
      for (const id of new Set(rows.map((r) => String(r.order_id)))) {
        const n = await one('SELECT number FROM shop_orders WHERE id = ?', [id]);
        if (n) numbers.set(id, Number(n.number));
      }
      const pictures = new Map<string, string[]>();
      for (const r of await db.rows<Row>('SELECT id, review FROM shop_review_pictures ORDER BY created_at, id')) pictures.set(String(r.review), [...(pictures.get(String(r.review)) ?? []), `/api/shop/reviews/picture?id=${String(r.id)}`]);
      return json({ reviews: rows.map((r) => ({ ...listedReview(r, numbers), pictures: pictures.get(String(r.id)) ?? [] })) });
    };
    if (request.method === 'GET') return list();
    const id = String(url.searchParams.get('id') ?? body.id ?? '');
    const row = id ? await one('SELECT * FROM shop_reviews WHERE id = ?', [id]) : null;
    if (!row) return json({ error: 'there is no such review' }, 404);
    if (request.method === 'DELETE') {
      await db.run('DELETE FROM shop_reviews WHERE id = ?', [id]);
      // Its pictures go with it (ADR 0135 d7).
      await dropPictures(id);
      if (row.state === 'shown') await store.touch();
      return list();
    }
    if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
    const state = body.state === 'shown' || body.state === 'waiting' ? body.state : String(row.state);
    const answer = typeof body.answer === 'string' ? body.answer.slice(0, REVIEW_MAX).replace(/\r\n?/g, '\n').trim() : String(row.answer);
    if (state === row.state && answer === row.answer) return list();
    await db.run('UPDATE shop_reviews SET state = ?, answer = ? WHERE id = ?', [state, answer, id]);
    if (state === 'shown' || row.state === 'shown') await store.touch();
    return list();
  }

  const coupons = async (): Promise<Coupon[]> => readCoupons(db);

  /**
   * Keeps a coupon (ADR 0065 d8), by its code: a new one, or one changed with
   * its uses so far kept. Null, and why, when it is not one.
   */
  async function saveCoupon(input: unknown): Promise<{ coupon: Coupon } | { error: string }> {
    const coupon = normalizeCoupon(input);
    if (!coupon) return { error: 'a coupon needs a code (letters, digits, "-" and "_") and what it takes off: a percentage from 1 to 100, a sum, or free delivery' };
    const before = await couponOf(coupon.code);
    if (!before && Number((await one('SELECT COUNT(*) AS n FROM shop_coupons', []))?.n ?? 0) >= MAX_COUPONS) return { error: `a shop keeps at most ${MAX_COUPONS} coupons: delete some that ended first` };
    const kept = { ...coupon, used: before?.used ?? 0 };
    await db.run(
      db.upsert('shop_coupons', ['code', 'kind', 'value', 'ends', 'uses', 'used', 'minimum', 'created_at'], ['code'], ['kind', 'value', 'ends', 'uses', 'minimum']),
      [kept.code, kept.kind, kept.value, kept.ends, kept.uses, kept.used, kept.minimum, new Date().toISOString()],
    );
    await keepLimits(db, kept);
    return { coupon: kept };
  }

  /** `/api/shop/coupons`: every coupon (GET), one kept by its code (PUT), one deleted (`DELETE ?code=`). */
  async function couponsApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response> {
    if (request.method === 'GET') return json({ coupons: await coupons() });
    if (request.method === 'PUT') {
      const saved = await saveCoupon(body);
      return 'error' in saved ? json(saved, 400) : json({ ...saved, coupons: await coupons() });
    }
    if (request.method === 'DELETE') {
      const code = couponCode(url.searchParams.get('code') ?? body.code);
      if (!code || (await db.changed('DELETE FROM shop_coupons WHERE code = ?', [code])) !== 1) return json({ error: 'there is no such coupon' }, 404);
      await db.run('DELETE FROM shop_coupon_limits WHERE code = ?', [code]);
      return json({ coupons: await coupons() });
    }
    return json({ error: 'not found' }, 404);
  }

  /** What is left of a product, set whole: a combination not given is forgotten. */
  async function keepStock(product: string, sold: Product, given: Record<string, unknown>): Promise<void> {
    const before = await left(product);
    const keys = sold.options.length ? combinations(sold.options) : [''];
    let crossed = false;
    await db.run('DELETE FROM shop_stock WHERE product = ?', [product]);
    for (const key of keys) {
      // On backorder (ADR 0151 d2) the stock may stand below nought by what is owed; it stays so when saved again.
      const typed = given[key];
      const owed = sold.backorders && typeof typed !== 'object' && /^\s*-\d{1,9}\s*$/.test(String(typed ?? '')) ? Number(String(typed).trim()) : null;
      const quantity = owed ?? quantityOf(typed);
      if (quantity !== null) await db.run('INSERT INTO shop_stock (id, product, variant, quantity) VALUES (?, ?, ?, ?)', [stockId(product, key), product, key, quantity]);
      if ((quantity ?? 0) > 0 !== (before[key] ?? 0) > 0) crossed = true;
      // Back above its number, or back at all (ADR 0135 d4): only while it is counted.
      if (quantity !== null) await stockRose(product, key, before[key] ?? 0, quantity).catch(() => undefined);
    }
    // A product that ran out or came back: its page says so once built again.
    if (crossed) await store.touch();
  }

  /**
   * `/api/shop/stock?kind=<type>&slug=<entry>`: what is left of a product, by
   * combination ('' for the product itself). PUT sets it; a combination the
   * product is not sold in is not kept, and one left empty is forgotten.
   * Editors set it, as they write the product (ADR 0065 d2).
   */
  async function stockApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response> {
    const kind = String(url.searchParams.get('kind') ?? body.kind ?? '');
    const at = String(url.searchParams.get('slug') ?? body.slug ?? '');
    const type = (await store.site()).types.find((t) => t.id === kind && t.sells);
    if (!type) return json({ error: 'that type does not sell' }, 404);
    const slug = (await store.locateEntry(type.id, at))?.of ?? at;
    const entry = await store.entryDraft(type.id, slug);
    if (!entry?.product) return json({ error: 'there is no such product' }, 404);
    const product = `${type.id}/${slug}`;
    if (request.method === 'PUT') {
      await keepStock(product, entry.product, isObject(body.stock) ? body.stock : {});
    } else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
    // How many wait to hear it is back (ADR 0135 d4), by combination.
    return json({ stock: await left(product), waiting: await waitingFor(product) });
  }

  return {
    reviews: reviewsShown,
    async restock(type, slug, stock) {
      const sold = (await store.entryDraft(type, slug))?.product;
      const product = `${type}/${slug}`;
      if (sold) await keepStock(product, sold, { ...(await left(product)), ...stock });
    },
    async stock() {
      const out: Record<string, number> = {};
      for (const row of await db.rows<Row>('SELECT product, variant, quantity FROM shop_stock')) {
        const [type, ...rest] = String(row.product).split('/');
        out[stockKey(type as string, rest.join('/'), String(row.variant))] = Number(row.quantity);
      }
      return out;
    },
    admin,
    fetch,
    async chores(now) {
      // Carts left behind are reminded before the old ones are forgotten (ADR 0135 d3).
      await remindCarts(now).catch(() => undefined);
      await db.run('DELETE FROM shop_carts WHERE updated_at <= ?', [new Date(now.getTime() - CART_DAYS * DAY).toISOString()]);
      // Addresses that waited six months for stock are forgotten (ADR 0135 d4).
      await db.run('DELETE FROM shop_stock_waits WHERE created_at <= ?', [new Date(now.getTime() - WAIT_DAYS * DAY).toISOString()]);
      // Reviews asked for (ADR 0135 d6).
      await askReviews(now).catch(() => undefined);
      await invoiceChores(now);
      // Gift cards whose day came (ADR 0135 d2): sent, and their codes forgotten.
      for (const row of await db.rows<Row>("SELECT * FROM shop_gift_cards WHERE code <> '' AND state = 'active' AND send_at <= ? ORDER BY send_at LIMIT 20", [today(now)])) {
        const card = asCard(row);
        const order = card.order ? await orderBy('id', card.order) : null;
        await sendCard(card, String(row.code), order?.language ?? (await store.site()).language, { name: order?.data.buyer.name ?? '', email: order?.email ?? '' }).catch(() => undefined);
      }
      // A sale planned (ADR 0151 d1): the day one starts or ends, the site is drawn again, and its pages say the price of the day.
      await saleChores(now).catch(() => undefined);
      // Today's exchange rates (ADR 0134 d2), about once a day, only while the shop sells in another currency.
      if ((await settingsOf()).currencies.length) await keepRates(store, now).catch(() => undefined);
    },
    ordersOf,
    async wishlistData(visitorId) {
      return wishlistOf(visitorId);
    },
    async forgetVisitor(visitorId) {
      await db.run('DELETE FROM shop_wishlists WHERE id = ?', [visitorId]);
    },
    lent: {
      get: async (id) => {
        const order = await orderBy('id', String(id));
        if (!order) return null;
        // Whether the way that paid gives it back by itself (ADR 0148 d3): a booking's page offers to cancel it only then.
        const refundable = paidFor(order) && !isFinal(order.state) && (await refundOffer(order)).provider;
        return { ...lentOrder(order), refundable };
      },
      again,
      changePlan,
      make,
      rest,
      paid: (id) => changeFor(id, (o) => (o.state === 'waiting' ? { state: 'paid' } : null)),
      refunded: (id) => changeFor(id, (o) => (o.state === 'refunded' ? null : { state: 'refunded' })),
      refund: async (id, by, reason, part) => {
        const order = await orderBy('id', String(id));
        if (!order) throw new Error('there is no such order');
        // All that is left of it, through the way that paid (ADR 0148 d3); nothing kept when that way cannot.
        const left = refundable(order.data);
        // Or so many of one line (ADR 0153 d1): one date of a series, never more than is left of it.
        if (part && !(Number.isInteger(part.line) && Number.isInteger(part.quantity) && part.quantity >= 1 && part.quantity <= (left.lines[part.line] ?? 0))) throw new Error('that part of the order is not left to give back');
        const lines = part ? [{ index: part.line, quantity: part.quantity }] : left.lines.map((quantity, index) => ({ index, quantity })).filter((l) => l.quantity > 0);
        const done = await giveRefund(order, { lines, shipping: !part && left.shipping > 0, extra: 0, way: 'provider', reason }, by, null);
        if ('error' in done) throw new Error(done.error);
        return lentOrder(done.order);
      },
      tracking: (id, tracking) => changeFor(id, () => ({ tracking: String(tracking) })),
      sent: (id, tracking) =>
        changeFor(id, (o) => {
          const number = String(tracking ?? '').trim();
          if (onward(o, 'sent')) return { state: 'sent', ...(number ? { tracking: number } : {}) };
          // Already on its way: only a tracking number it lacks is added.
          return number && !o.data.tracking && !isFinal(o.state) ? { tracking: number } : null;
        }),
      completed: (id) => changeFor(id, (o) => (onward(o, 'completed') ? { state: 'completed' } : null)),
      invoiceSent,
    },
    formOrder,
  };

}
