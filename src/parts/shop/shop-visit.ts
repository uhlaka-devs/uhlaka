/**
 * A visit to the open shop: `fetch`, which answers each address the shop owns,
 * `visitOf`, which reads who asks and what (`Visit`), and an order's own page.
 * Part of `openShop`, moved here with its text unchanged; it takes what it
 * shares with the other parts from `parts`.
 */
import {
  combinations,
  type Coupon,
  couponProblem,
  buyerCurrency,
  convert,
  CURRENCY_COOKIE,
  priceIn,
  type ShopCurrency,
  countryOf,
  countryName,
  EU_VAT,
  inEu,
  rateThere,
  type VatRule,
  entryPath,
  REVIEW_MAX,
  couponLimited,
  couponTakes,
  isFinal,
  measures,
  moneyText,
  paid,
  methodsTo,
  type ShippingMethod,
  vatIn,
} from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import { byExtension, type CartLine, type OrderData, orderPart, type Totals } from './pages.ts';
import { cardIn, type GiftCard } from './giftcards.ts';
import { type MeasureEvent, measureMark } from '../../site/measure-script.ts';
import { needsSiteScript, SITE_SCRIPT_PATH } from '../../site/site-script.ts';
import { escape, framed, type Notice } from '../../site/framed.ts';
import { formAtMost, textAtMost } from '../../site/read-at-most.ts';
import {
  CART_COOKIE,
  CART_COUNT_COOKIE,
  CART_DAYS,
  REVIEW_PICTURES,
  REVIEW_PICTURE_BYTES,
  type ShopDeps,
  plain,
  hashed,
  type ShopCore,
} from './shop-common.ts';
import type { CartParts } from './shop-cart.ts';
import type { OrderParts } from './shop-orders.ts';
import type { AfterSaleParts } from './shop-after-sale.ts';
import type { LentParts } from './shop-lent.ts';
import type { PageParts } from './shop-pages.ts';

export function visitParts(parts: ShopCore & CartParts & OrderParts & AfterSaleParts & LentParts & PageParts) {
  const { asidePages, cardBy, cardPays, cartOf, cartPage, checkoutPage, choicesFor, cookieOf, couponOf, db, download, downloadsOf, filesOwed, keepCart, languageOf, left, orderBy, orderLink, paidFor, payWith, pictureOf, ratesOf, resolve, review, reviewsAsked, settingsOf, store } = parts;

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

  return { fetch, visitOf };
}

export type VisitParts = ReturnType<typeof visitParts>;

/** One request to a page of the shop, read by `visitOf`. */
export type Visit = Exclude<Awaited<ReturnType<VisitParts['visitOf']>>, Response>;
