/**
 * What the open shop lends to extensions and to the other parts of the program
 * (`Shop.lent`): orders made or placed again, the rest of a deposit, a plan
 * changed, a form's order, and what an extension says of an invoice it sent.
 * Part of `openShop`, moved here with its text unchanged; it takes what it
 * shares with the other parts from `parts`.
 */
import {
  couponCode,
  couponProblem,
  convert,
  type ShopCurrency,
  todayOf,
  couponFor,
  couponLimited,
  couponTakes,
  isObject,
  moneyText,
  type OrderState,
  paid,
  type ShopSettings,
  type Site,
} from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import { type TemplateName } from '../../site/site-mail.ts';
import { byExtension, GIFT_PAID, type ChargeAgain, type Order, type OrderData, type PaymentChoice, type ShopProviders } from './pages.ts';
import { sentId } from './schema.ts';
import { cleanEmail } from '../../site/store.ts';
import { parsePriceRules, priceOn } from '../../../sdk/prices.ts';
import {
  type Row,
  PAID_STATES,
  SENT_STATES,
  type InvoiceSent,
  type SentAsked,
  asSent,
  oneLine,
  type FormOrder,
  type LentOrder,
  type MakeOrder,
  DEPOSIT_MIN,
  DEPOSIT_MAX,
  MAKE_LINES_MAX,
  MAKE_QUANTITY_MAX,
  lentOrder,
  asOrder,
  type ShopCore,
} from './shop-common.ts';
import { totalsOf, depositLines, depositCoupon } from './totals.ts';
import type { CartParts } from './shop-cart.ts';
import type { OrderParts } from './shop-orders.ts';
import type { AfterSaleParts } from './shop-after-sale.ts';
import type { InvoiceParts } from './shop-invoices.ts';

export function lentParts(parts: ShopCore & CartParts & OrderParts & AfterSaleParts & InvoiceParts) {
  const { askOf, change, couponOf, db, giveCouponBack, languageOf, one, orderBy, orderLink, ownerAddress, place, resolve, settingsOf, store, takeCoupon, tell, textAbout, told, usedByBuyer } = parts;

  /** Where an extension sent an invoice the site made, kept as {@link OrdersLent.invoiceSent} says. */
  async function invoiceSent(extension: string, invoice: string, said: SentAsked): Promise<InvoiceSent> {
    const id = String(invoice ?? '').slice(0, 200);
    const row = id ? await one('SELECT * FROM shop_invoices WHERE id = ?', [id]) : null;
    // Only an invoice the site made is told to extensions (ADR 0122 d5): one an app made was sent on by the app.
    if (!row || !(await one('SELECT code FROM shop_invoice_docs WHERE invoice_id = ?', [id]))) throw new Error('there is no such invoice made by the site');
    const state = SENT_STATES.find((x) => x === said.state);
    if (!state) throw new Error(`an invoice sent on is ${SENT_STATES.join(', ')}`);
    const place = oneLine(said.place, 80);
    if (!place) throw new Error('say where the invoice was sent: "e-Factura (ANAF)"');
    const link = oneLine(said.link, 500);
    if (link && !/^https:\/\/[^\s/]+/i.test(link)) throw new Error('a link is an https:// address');
    const at = new Date().toISOString();
    const key = sentId(id, extension);
    const values = [place, state, oneLine(said.reference, 120), oneLine(said.said, 1000), link, at];
    const kept = await one('SELECT id FROM shop_invoice_sent WHERE id = ?', [key]);
    if (kept) await db.run('UPDATE shop_invoice_sent SET place = ?, state = ?, reference = ?, said = ?, link = ?, updated_at = ? WHERE id = ?', [...values, key]);
    else await db.run('INSERT INTO shop_invoice_sent (place, state, reference, said, link, updated_at, id, order_id, invoice_id, extension, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [...values, key, String(row.order_id), id, extension, at]);
    return asSent((await one('SELECT * FROM shop_invoice_sent WHERE id = ?', [key])) as Row);
  }

  /**
   * The ways to pay: the shop's own, then those the extensions offer (ADR
   * 0076 d4.1). Payment on delivery only for what is delivered: not for an
   * order an extension made (ADR 0114 d2).
   */
  async function choicesFor(settings: ShopSettings, language: string, providers: ShopProviders | undefined, delivered: boolean): Promise<PaymentChoice[]> {
    const said = wordsFor(language);
    return [
      ...(settings.transfer.on ? [{ id: 'transfer', label: said.checkoutTransfer, hint: said.checkoutTransferHint }] : []),
      ...(settings.cod && delivered ? [{ id: 'cod', label: said.checkoutCod, hint: '' }] : []),
      ...(providers ? await providers.payments(language).catch(() => []) : []),
    ];
  }

  /**
   * The price of one of a line on the days it is for (ADR 0153 d1): the
   * dearest of the product's rules by day or season that holds on each,
   * else its price now. Days of different prices are refused: they are lines
   * of their own.
   */
  async function priceForDays(site: Site, product: string, base: number, days: string[]): Promise<number> {
    const [typeId, ...rest] = product.split('/');
    const type = site.types.find((t) => t.id === typeId && t.sells);
    const field = type?.fields.find((f) => f.prices && f.kind === 'longtext');
    const entry = type && field ? await store.publishedEntry(type.id, rest.join('/')).catch(() => null) : null;
    const rules = field && entry ? parsePriceRules(entry.fields?.[field.key]).rules : [];
    const prices = new Set(days.map((day) => priceOn(rules, day, base)));
    if (prices.size > 1) throw new Error('the days of one line have different prices: give each price a line of its own');
    const [price] = [...prices];
    if (typeof price !== 'number' || price <= 0) throw new Error(`"${product.slice(0, 80)}" has no price on those days`);
    return price;
  }

  /** An order an extension makes (ADR 0114 d2), of one line or several (ADR 0153 d1), as {@link OrdersLent.make} says. */
  async function make(asked: MakeOrder): Promise<LentOrder & { link: string }> {
    const email = cleanEmail(String(asked.email ?? '').slice(0, 300));
    const name = String(asked.name ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 120);
    const phone = String(asked.phone ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 40);
    if (!email) throw new Error('an order is made for an e-mail address');
    if (!name) throw new Error('an order is made for a name');
    const percent = asked.deposit === undefined || asked.deposit === null || asked.deposit === 0 ? 0 : Number(asked.deposit);
    if (percent !== 0 && !(Number.isInteger(percent) && percent >= DEPOSIT_MIN && percent <= DEPOSIT_MAX)) throw new Error(`a deposit is ${DEPOSIT_MIN} to ${DEPOSIT_MAX} percent of the whole`);
    const site = await store.site();
    const settings = await settingsOf();
    const several = asked.lines !== undefined && asked.lines !== null;
    if (several && (!Array.isArray(asked.lines) || !asked.lines.length || asked.lines.length > MAKE_LINES_MAX)) throw new Error(`an order an extension makes has 1 to ${MAKE_LINES_MAX} lines`);
    const askedLines = (several ? (asked.lines as unknown[]) : [asked]).map((l) => (isObject(l) ? l : {}) as Record<string, unknown>);
    const lines: OrderData['lines'] = [];
    /** What a coupon limited to some lines reads of each (ADR 0154 d1). */
    const taking: { categories: string[]; onSale: boolean }[] = [];
    for (const one of askedLines) {
      const product = String(one.product ?? '').slice(0, 200);
      const detail = String(one.detail ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 120);
      // The days it is for (ADR 0153 d1): each a real day, once, one of it a day.
      const days = one.on === undefined || one.on === null ? null : Array.isArray(one.on) ? one.on.map(String) : [String(one.on)];
      if (days && (!days.length || days.length > MAKE_QUANTITY_MAX || new Set(days).size !== days.length || days.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))))) throw new Error('a line is for days such as 2027-07-03, each once');
      // The nights of a stay (ADR 0148 d1): a whole number, 1 when not given; the number of its days when it names them.
      const quantity = one.quantity === undefined || one.quantity === null ? (days?.length ?? 1) : Number(one.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAKE_QUANTITY_MAX) throw new Error(`an order an extension makes counts 1 to ${MAKE_QUANTITY_MAX} of its product`);
      if (days && days.length !== quantity) throw new Error('a line that names its days counts one of it a day');
      const now = await resolve(site, settings, { product, variant: '', quantity });
      if (now.price === null) throw new Error(`"${product.slice(0, 80)}" is not sold: it has no price, or it has options`);
      if (now.renews) throw new Error(`${now.name} renews: it is bought through the cart`);
      const price = days ? await priceForDays(site, product, now.price, days) : now.price;
      lines.push({ product: now.product, variant: '', name: now.name, sku: now.sku, weight: now.weight, price, quantity, rate: settings.vat ? now.rate : 0, ...(detail ? { detail } : {}) });
      taking.push({ categories: now.categories ?? [], onSale: now.onSale === true });
    }
    const language = languageOf(site, String(asked.language ?? ''));
    // A coupon the buyer typed (ADR 0148 d2): checked as the cart checks one, on the whole order, and one use taken, as checkout takes it.
    const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
    const typed = couponCode(String(asked.coupon ?? '').slice(0, 80));
    const coupon = typed ? await couponOf(typed) : null;
    // Limited to some lines (ADR 0151 d3, ADR 0154 d1): only those are taken off.
    const off = lines.map((l, i) => (coupon && couponLimited(coupon) ? couponTakes(coupon, l.product, taking[i]?.categories ?? [], taking[i]?.onSale === true) : true));
    if (typed) {
      const problem = coupon ? couponProblem(coupon, subtotal) : 'ended';
      if (problem) throw new Error(`coupon: ${problem === 'used' ? 'it has been used up' : problem === 'minimum' ? 'the order is below its least sum' : 'there is no such coupon, or it has ended'}`);
      if (coupon && !couponFor(coupon, email)) throw new Error('coupon: it is not for this e-mail address');
      if (coupon && !off.some(Boolean)) throw new Error('coupon: it takes nothing off what is booked');
      if (coupon && (await usedByBuyer(coupon, email, '', phone))) throw new Error('coupon: this buyer has used it as often as it may be used');
      if (!(await takeCoupon(typed))) throw new Error('coupon: it has been used up');
    }
    const counted = lines.map((l, i) => ({ price: l.price, quantity: l.quantity, rate: l.rate, off: off[i] }));
    const totals = totalsOf(counted, null, settings, coupon);
    // A deposit (ADR 0154 d10): the order holds its part of each rate, the whole kept for the rest.
    const words = wordsFor(language);
    const deposit = percent ? depositLines(lines, counted, coupon, percent, settings.vat, words) : null;
    const data: OrderData = {
      buyer: { name, email, phone, street: '', town: '', county: '', postcode: '', company: null },
      lines: deposit ?? lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: '',
      transfer: null,
      totals: deposit ? totalsOf(deposit, null, settings) : totals,
      ...(deposit ? { deposit: { percent, lines, off: off.map(Boolean), totals, ...(coupon && totals.coupon ? { coupon: depositCoupon(coupon) } : {}) } } : {}),
      vat: settings.vat,
      currency: site.business?.currency || 'RON',
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
    };
    const visitor = typeof asked.visitor === 'string' ? asked.visitor.slice(0, 100) : '';
    let order: Order;
    try {
      order = await place(data, email, visitor, language, 'waiting');
    } catch (error) {
      await giveCouponBack(totals.coupon);
      throw error;
    }
    told('order.made', order);
    const link = orderLink(site, null, order);
    await tell(email, 'orderReceived', order, link);
    await tell(await ownerAddress(settings), 'orderNew', order, link);
    return { ...lentOrder(order), link };
  }

  /** The rest of a paid deposit (ADR 0154 d10), as {@link OrdersLent.rest} says. */
  async function rest(id: string, tellBuyer = true): Promise<LentOrder & { link: string }> {
    const site = await store.site();
    const first = await orderBy('id', String(id));
    if (!first || !first.data.deposit) throw new Error('there is no such deposit order');
    const made = first.data.deposit.rest ? await orderBy('id', first.data.deposit.rest) : null;
    if (made) return { ...lentOrder(made), link: orderLink(site, null, made) };
    if (!PAID_STATES.includes(first.state) || first.state === 'refunded') throw new Error(`order ${first.number} was not paid, or was given back: there is no rest to make`);
    const settings = await settingsOf();
    const whole = first.data.deposit;
    const words = wordsFor(first.language);
    // Each line of the deposit taken off again, at its rate: the VAT already invoiced is not charged twice.
    const less = first.data.lines.map((l) => ({ product: '', variant: '', name: words.orderLessDeposit.replace('{number}', String(first.number)).slice(0, 120), sku: '', weight: 0, price: l.price, quantity: -1, rate: l.rate, delivered: false as const }));
    const lines = [...whole.lines, ...less];
    const counted = [...whole.lines.map((l, i) => ({ price: l.price, quantity: l.quantity, rate: l.rate, off: whole.off[i] !== false })), ...less.map((l) => ({ price: l.price, quantity: l.quantity, rate: l.rate, off: false }))];
    const data: OrderData = {
      buyer: first.data.buyer,
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: '',
      transfer: null,
      totals: totalsOf(counted, null, { ...settings, vat: first.data.vat }, whole.coupon ?? null),
      vat: first.data.vat,
      currency: first.data.currency,
      ...(first.data.exchange ? { exchange: first.data.exchange } : {}),
      restOf: { id: first.id, number: first.number },
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
    };
    const order = await place(data, first.email, first.visitorId, first.language, 'waiting');
    // Kept on the deposit, so it is made once; changed only as it was read.
    const kept = { ...first.data, deposit: { ...whole, rest: order.id } };
    await db.run('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(kept), new Date().toISOString(), first.id]);
    told('order.made', order);
    const link = orderLink(site, null, order);
    if (tellBuyer) await tell(order.email, 'orderReceived', order, link);
    return { ...lentOrder(order), link };
  }

  /** The order a paid form makes (ADR 0143 d3): one line without a product, priced at the form's total, paid on its page. */
  async function formOrder(asked: FormOrder): Promise<{ number: number; link: string }> {
    const clean = (value: string | undefined, most: number): string => String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, most);
    const email = cleanEmail(String(asked.email ?? '').slice(0, 300));
    const name = clean(asked.name, 120) || email.split('@')[0] || '';
    const total = Math.round(Number(asked.total));
    if (!email) throw new Error('an order is made for an e-mail address');
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error('a form with nothing to pay makes no order');
    const site = await store.site();
    const settings = await settingsOf();
    const rate = !settings.vat ? 0 : asked.rate !== undefined && settings.rates.includes(asked.rate) ? asked.rate : (settings.rates[0] ?? 0);
    const detail = clean(asked.detail, 200);
    // In another of the shop's currencies (ADR 0151 d6), at its frozen rate; one it no longer sells in is refused.
    const main = site.business?.currency || 'RON';
    const other = asked.currency && asked.currency !== main ? settings.currencies.find((c) => c.code === asked.currency) : null;
    if (asked.currency && asked.currency !== main && !other) throw new Error(`the shop does not sell in ${String(asked.currency).slice(0, 8)}`);
    const data: OrderData = {
      buyer: { name, email, phone: clean(asked.phone, 40), street: '', town: '', county: '', postcode: '', company: null },
      lines: [{ product: '', variant: '', name: clean(asked.title, 120) || 'Form', sku: '', weight: 0, price: total, quantity: 1, rate, ...(detail ? { detail } : {}) }],
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: '',
      transfer: null,
      totals: totalsOf([{ price: total, quantity: 1, rate }], null, settings),
      vat: settings.vat,
      currency: other?.code ?? main,
      ...(other ? { exchange: { main, rate: other.rate } } : {}),
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
    };
    const order = await place(data, email, clean(asked.visitor, 100), languageOf(site, String(asked.language ?? '')), 'waiting');
    told('order.made', order);
    const link = orderLink(site, null, order);
    await tell(email, 'orderReceived', order, link);
    await tell(await ownerAddress(settings), 'orderNew', order, link);
    await textAbout(order, 'owner', link);
    return { number: order.number, link };
  }

  /** The way a renewal or a change of plan is paid (ADR 0151 d4): the earlier order's, unless nothing paid it, when the buyer chooses. */
  function wayAgain(earlier: Order, settings: ShopSettings): Pick<OrderData, 'payment' | 'paymentName' | 'transfer'> {
    if (earlier.data.payment === GIFT_PAID || earlier.data.payment === '') return { payment: '', transfer: null };
    return {
      payment: earlier.data.payment,
      ...(earlier.data.paymentName ? { paymentName: earlier.data.paymentName } : {}),
      transfer: earlier.data.payment === 'transfer' && settings.transfer.on ? { holder: settings.transfer.holder, iban: settings.transfer.iban, bank: settings.transfer.bank } : null,
    };
  }

  /**
   * The earlier paid order, its line that renews of `product`, and the
   * currency it was bought in while the shop still sells in it (ADR 0134 d1).
   */
  async function earlierLine(id: string, product: string): Promise<{ earlier: Order; line: OrderData['lines'][number]; site: Site; settings: ShopSettings; main: string; kept: ShopCurrency | null }> {
    const earlier = await orderBy('id', String(id));
    if (!earlier) throw new Error('there is no such order');
    if (!PAID_STATES.includes(earlier.state)) throw new Error(`order ${earlier.number} was not paid: there is nothing to renew`);
    const line = earlier.data.lines.find((l) => l.product === product && l.renews);
    if (!line) throw new Error(`order ${earlier.number} has no line of "${String(product).slice(0, 80)}" that renews`);
    const site = await store.site();
    const settings = await settingsOf();
    const main = site.business?.currency || 'RON';
    const kept = earlier.data.currency === main ? null : (settings.currencies.find((c) => c.code === earlier.data.currency) ?? null);
    return { earlier, line, site, settings, main, kept };
  }

  /**
   * Places a renewal or a change of plan made from an earlier order, then
   * asks the way that paid it to take it by itself (ADR 0112 d3); otherwise
   * the buyer is sent it to pay. One that costs nothing is paid at once.
   */
  async function placeAgain(earlier: Order, data: OrderData, site: Site, charge: ChargeAgain | undefined, what: TemplateName): Promise<Order> {
    let order = await place(data, earlier.email, earlier.visitorId, earlier.language, 'waiting');
    told('order.made', order);
    let taken = data.totals.total === 0;
    if (!taken && charge && byExtension(data.payment)) taken = await charge(data.payment, { order: askOf(order), earlier: earlier.id }).catch(() => false);
    if (taken) {
      const changed = await change(order, { state: 'paid' }, null);
      if (!('error' in changed)) return changed.order;
    }
    await tell(order.email, what, order, orderLink(site, null, order));
    order = (await orderBy('id', order.id)) ?? order;
    return order;
  }

  /**
   * A renewal (ADR 0112 d2), as {@link OrdersLent.again} says. With `to`, it
   * renews into another plan that renews (ADR 0151 d4: a cheaper plan chosen
   * takes the place of the one paid when it ends). The coupon of the earlier
   * order is taken off again when it is one for renewals that has not ended
   * (ADR 0151 d5).
   */
  async function again(id: string, product: string, charge?: ChargeAgain, to?: string): Promise<LentOrder> {
    const { earlier, line, site, settings, main, kept } = await earlierLine(id, product);
    const next = to && to !== line.product ? String(to).slice(0, 200) : line.product;
    const now = await resolve(site, settings, { product: next, variant: next === line.product ? line.variant : '', quantity: 1 }, kept);
    if (now.price === null || !now.renews) throw new Error(`${next === line.product ? line.name : now.name} is no longer sold as a product that renews`);
    const rate = settings.vat ? now.rate : 0;
    // A coupon for renewals (ADR 0151 d5): its days, not its uses, and only off what it is for.
    const code = earlier.data.totals.coupon ?? '';
    const found = code ? await couponOf(code) : null;
    const coupon = found?.renewals && (!found.ends || found.ends >= todayOf()) && couponTakes(found, now.product, now.categories ?? [], now.onSale === true) ? (kept && found.kind === 'amount' ? { ...found, value: convert(found.value, { ...kept, rounding: 'none' }) } : found) : null;
    const lines = [{ product: now.product, variant: now.variant, name: now.name, sku: now.sku, weight: now.weight, price: now.price, quantity: 1, rate, renews: now.renews, ...(now.renewsIn ? { renewsIn: now.renewsIn } : {}) }];
    const data: OrderData = {
      buyer: earlier.data.buyer,
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      ...wayAgain(earlier, settings),
      totals: totalsOf(lines, null, settings, coupon ? { code: coupon.code, kind: coupon.kind, value: coupon.value, buy: coupon.buy, get: coupon.get, once: coupon.once } : null),
      vat: settings.vat,
      currency: kept?.code ?? main,
      ...(kept ? { exchange: { main, rate: kept.rate } } : {}),
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
      renews: earlier.id,
    };
    return lentOrder(await placeAgain(earlier, data, site, charge, 'orderRenew'));
  }

  /**
   * A change of plan (ADR 0151 d4), as {@link OrdersLent.changePlan} says:
   * an order for `to` at its price now, less what is left of the period the
   * earlier order paid for `product` (`from` to `until`), counted by the
   * minute, never below nought; paid the same way, or sent to the buyer.
   */
  async function changePlan(id: string, product: string, to: string, period: { from: unknown; until: unknown; currency?: unknown }, charge?: ChargeAgain): Promise<LentOrder & { link: string }> {
    const { earlier, line, site, settings, main, kept: earlierKept } = await earlierLine(id, product);
    const next = String(to ?? '').slice(0, 200);
    if (!next || next === line.product) throw new Error('a plan is changed for another one');
    // In another currency (ADR 0154 d4): one the shop sells in, asked for, or the main one when the earlier order's is no longer sold.
    const asked = typeof period?.currency === 'string' ? period.currency.trim().toUpperCase().slice(0, 3) : '';
    if (asked && asked !== main && !settings.currencies.some((c) => c.code === asked)) throw new Error(`the shop does not sell in ${asked}`);
    const kept = !asked ? earlierKept : asked === main ? null : (settings.currencies.find((c) => c.code === asked) ?? null);
    const now = await resolve(site, settings, { product: next, variant: '', quantity: 1 }, kept);
    if (now.price === null || !now.renews) throw new Error(`"${next.slice(0, 80)}" is not sold as a product that renews`);
    const from = Date.parse(String(period?.from ?? ''));
    const until = Date.parse(String(period?.until ?? ''));
    if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) throw new Error('the period paid is given by when it started and when it ends');
    // What is left of the period is given once. The same change asked again is the order already made; another one, while
    // that waits to be paid, takes its place; once one is paid, it is that order's plan that changes next.
    for (const row of await db.rows<Row>("SELECT * FROM shop_orders WHERE state NOT IN ('cancelled', 'refunded') AND data LIKE ?", [`%"changes":"${earlier.id}"%`])) {
      const made = asOrder(row);
      if (made.data.changes !== earlier.id) continue;
      if (made.data.lines[0]?.product === next) return { ...lentOrder(made), link: orderLink(site, null, made) };
      if (made.state !== 'waiting') throw new Error(`this plan was changed already, by order ${made.number}: change that one`);
      const dropped = await change(made, { state: 'cancelled' }, null);
      if ('error' in dropped) throw new Error(dropped.error);
    }
    const left = Math.max(0, Math.min(1, (until - Date.now()) / (until - from)));
    // What is left is counted in the earlier order's currency, then brought to the new one: back to the main currency at the
    // earlier order's frozen rate, then at today's rate of the new one (ADR 0154 d4).
    const leftThen = line.price * left;
    const sameCurrency = (kept?.code ?? main) === earlier.data.currency;
    const inMain = sameCurrency ? leftThen : earlier.data.exchange ? leftThen / earlier.data.exchange.rate : leftThen;
    const leftNow = sameCurrency ? leftThen : kept ? convert(inMain, { ...kept, rounding: 'none' }) : inMain;
    const credit = Math.min(now.price, Math.round(leftNow));
    const said = wordsFor(earlier.language);
    const rate = settings.vat ? now.rate : 0;
    const lines = [
      {
        product: now.product,
        variant: '',
        name: now.name,
        sku: now.sku,
        weight: now.weight,
        price: now.price - credit,
        quantity: 1,
        rate,
        renews: now.renews,
        ...(now.renewsIn ? { renewsIn: now.renewsIn } : {}),
        ...(credit ? { detail: said.shopPlanCredit.replace('{amount}', moneyText(credit, kept?.code ?? main, earlier.language)).replace('{name}', line.name) } : {}),
      },
    ];
    const data: OrderData = {
      buyer: earlier.data.buyer,
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      ...wayAgain(earlier, settings),
      totals: totalsOf(lines, null, settings),
      vat: settings.vat,
      currency: kept?.code ?? main,
      ...(kept ? { exchange: { main, rate: kept.rate } } : {}),
      note: '',
      tracking: '',
      history: [{ state: 'waiting', at: new Date().toISOString() }],
      changes: earlier.id,
    };
    const order = await placeAgain(earlier, data, site, charge, 'orderReceived');
    return { ...lentOrder(order), link: orderLink(site, null, order) };
  }

  /** A change an extension asks for: none when the order is already so. */
  async function changeFor(id: string, asked: (order: Order) => { state?: OrderState; tracking?: string } | null): Promise<LentOrder> {
    const order = await orderBy('id', String(id));
    if (!order) throw new Error('there is no such order');
    const wanted = asked(order);
    if (!wanted) return lentOrder(order);
    const changed = await change(order, wanted, null);
    if ('error' in changed) throw new Error(changed.error);
    return lentOrder(changed.order);
  }

  return { invoiceSent, choicesFor, make, rest, formOrder, again, changePlan, changeFor };
}

export type LentParts = ReturnType<typeof lentParts>;
