/**
 * The open shop's own pages for a visit (ADR 0065): the cart, checkout, and the
 * pages beside them (the wishlist, a gift card's balance, waiting for stock).
 * Part of `openShop`, moved here with its text unchanged; it takes what it
 * shares with the other parts from `parts`.
 */
import {
  couponCode,
  couponProblem,
  countriesFor,
  countryOf,
  deliversTo,
  euVatNumber,
  inEu,
  vatRuleOf,
  couponFor,
  isObject,
  moneyOf,
  type OrderState,
  paid,
  type ShippingMethod,
  shippingCost,
} from '../../core/index.ts';
import { viesCheck } from './vies.ts';
import { byExtension, dueOf, GIFT_PAID, giftToText, backorderText, checkoutForm, linesPart, type Order, type OrderData, type PaymentChoice, renewsText, totalsPart, type Typed } from './pages.ts';
import { stockId } from './schema.ts';
import { cardIn, cardTaken, forBuyer, giftCodeOf, giftId, giftToOf, sameTo } from './giftcards.ts';
import { escape, type Notice } from '../../site/framed.ts';
import { cleanEmail } from '../../site/store.ts';
import {
  EXTENSION_WAY,
  CART_DAYS,
  CART_LINES,
  QUANTITY_MAX,
  WAITS_MAX,
  WISHLIST_MAX,
  WISHED,
  plain,
  hashed,
  newSecret,
  quantityOf,
  type Kept,
  keptLines,
  type ShopCore,
} from './shop-common.ts';
import { totalsOf } from './totals.ts';
import type { CartParts } from './shop-cart.ts';
import type { OrderParts } from './shop-orders.ts';
import type { AfterSaleParts } from './shop-after-sale.ts';
import type { InvoiceParts } from './shop-invoices.ts';
import type { LentParts } from './shop-lent.ts';
import type { Visit } from './shop-visit.ts';

export function pageParts(parts: ShopCore & CartParts & OrderParts & AfterSaleParts & InvoiceParts & LentParts) {
  const { cardBy, cardPays, cardUsed, cartOrdered, change, choicesFor, couponOf, db, endSeries, freeFirst, giveBack, giveCouponBack, hadTrial, keepCart, keepRemind, keepWishlist, lowAfter, one, orderLink, owedOf, ownerAddress, payWith, place, productLink, resolve, sentCount, store, take, takeCard, takeCoupon, tell, textAbout, textingOf, today, told, usedByBuyer, wishlistOf } = parts;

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

  return { asidePages, cartPage, checkoutPage };
}

export type PageParts = ReturnType<typeof pageParts>;
