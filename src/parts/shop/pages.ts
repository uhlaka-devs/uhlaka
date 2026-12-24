/**
 * The shop's pages (ADR 0065 d4): the cart, checkout and an order, drawn in
 * the site's own frame and language, without script: each is a form the
 * browser sends by itself. And an order as the text its messages carry.
 */
import { moneyText, ORDER_STATES, type OrderState, type ShippingMethod, type ShopSettings } from '../../core/index.ts';
import { type Words, wordsFor } from '../../blocks/words.ts';
import { escape } from '../../site/framed.ts';
import type { Refund } from './refund.ts';
import type { GiftTo } from './giftcards.ts';

/** One line of a cart, as it can be bought now. */
export interface CartLine {
  /** `type/slug` */
  product: string;
  variant: string;
  quantity: number;
  name: string;
  /** Where its page is. */
  href: string;
  sku: string;
  /** What one weighs, in grams (ADR 0079 d6); 0 when not given. */
  weight: number;
  /** What one costs now, with VAT; null: it can no longer be bought. */
  price: number | null;
  /** The same in the main currency (ADR 0134 d1), when the cart is in another; what an extension's delivery is asked with. */
  main?: number | null;
  rate: number;
  /** What is left when its stock is counted; null when it is not. */
  left: number | null;
  /** Bought again every so many months (ADR 0112 d1), or weeks (ADR 0151 d4): one at a time. */
  renews?: number;
  /** `renews` counts weeks (ADR 0151 d4); absent: months. */
  renewsIn?: 'weeks';
  /** Days free before it is first paid (ADR 0151 d4): the line costs nothing now, and its first renewal comes after them. */
  trial?: number;
  /** Its categories (ADR 0151 d3), by their names in the main language: what a coupon limited to some reads. */
  categories?: string[];
  /** Bought at its sale price now (ADR 0154 d1): what a coupon that leaves sales alone reads. */
  onSale?: true;
  /** Taken off by the coupon applied (ADR 0151 d3): false for a line the coupon is not for. */
  off?: boolean;
  /** Counted, it may still be bought past its stock (ADR 0151 d2). */
  backorders?: true;
  /** Something is sent for it (ADR 0126 d3); false for what is only downloaded or used. */
  delivered: boolean;
  /** How many files its buyer downloads once it is paid (ADR 0126 d2). */
  files: number;
  /** A gift card (ADR 0135 d2): no VAT, no coupon, nothing sent. */
  giftCard?: boolean;
  /** The value the buyer typed for a gift card of their own value, in the cart's currency. */
  amount?: number;
  /** Who a gift card is for. */
  to?: GiftTo;
}

/** What an order costs, worked out the same way for the cart, checkout and the order kept. */
export interface Totals {
  subtotal: number;
  /** The coupon taken (ADR 0065 d8), and what it took off the products; '' and 0 for none. Absent on orders placed before coupons. */
  coupon?: string;
  discount?: number;
  /** The coupon made delivery free (ADR 0151 d3). */
  freeShipping?: true;
  shipping: number;
  total: number;
  /** The VAT in the total, by rate, in the order of the site's rates; empty when VAT is not charged. */
  vat: [number, number][];
  /**
   * A gift card that pays part or all of it (ADR 0135 d2): its last four and
   * what it pays, in the order's currency. What is left to pay is
   * {@link dueOf}; the total stays what was bought.
   */
  card?: { last4: string; amount: number };
}

/** What is left to pay once a gift card paid its part (ADR 0135 d2): what a payment is asked for. */
export const dueOf = (totals: Totals): number => Math.max(0, totals.total - (totals.card?.amount ?? 0));

/** An order as it is kept (ADR 0065 d7): the lines as they were bought, the buyer, and how it is paid and delivered. */

export interface OrderData {
  /** `country`: two letters (ADR 0122 d6); orders placed before it have none. */
  buyer: { name: string; email: string; phone: string; street: string; town: string; county: string; postcode: string; country?: string; company: { name: string; taxCode: string; registration: string } | null };
  /** `weight` is in grams, for one (ADR 0079 d6); orders placed before it have none. */
  /** `renews`: the months after which the line is bought again (ADR 0112 d1), for a product a trait marks so. */
  /** `detail`: what an extension's order says under the line's name (ADR 0114 d2): a booking's day and time. */
  /** `delivered: false`: nothing is sent for it (ADR 0126 d3). */
  /** `gift`: a gift card (ADR 0135 d2), VAT-free and on no invoice; `to`, who it is for. */
  /** `renewsIn: 'weeks'`: `renews` counts weeks (ADR 0151 d4); `trial`: the days free before its first renewal. */
  /** `backorder`: how many of it were ordered past its stock, sent when it comes (ADR 0151 d2). */
  lines: { product: string; variant: string; name: string; sku: string; weight?: number; price: number; quantity: number; rate: number; renews?: number; renewsIn?: 'weeks'; trial?: number; backorder?: number; detail?: string; delivered?: false; gift?: true; to?: GiftTo }[];
  /** `rate`: the VAT rate delivery was taxed at (ADR 0122 d2); orders placed before it have none. */
  shipping: { id: string; name: string; price: number; pickup: string; rate?: number };
  /** A renewal (ADR 0112 d2): the order it renews. */
  renews?: string;
  /** A change of plan (ADR 0151 d4): the paid order whose plan this one takes the place of, what was left of it counted. */
  changes?: string;
  /**
   * A deposit (ADR 0154 d10): this order holds only part of what was asked,
   * a line for each VAT rate. `lines`, `off` (the lines a coupon took off)
   * and `totals` are the whole order as it would have been, its coupon taken
   * (`coupon`); `rest` the id of the order made for the rest, once it is.
   */
  deposit?: { percent: number; lines: OrderData['lines']; off: boolean[]; totals: Totals; coupon?: DepositCoupon; rest?: string };
  /** The rest of a deposit (ADR 0154 d10): the paid deposit order; its lines are deducted, each a line of quantity -1. */
  restOf?: { id: string; number: number };
  /**
   * `transfer`, `cod`, or a way to pay an extension offers (ADR 0076 d4.1):
   * `<extension>:<method>`, whose words as the buyer read them are `paymentName`.
   * '' while the buyer has not chosen yet: an order an extension made
   * (ADR 0114 d2), whose page offers the ways.
   */
  payment: string;
  paymentName?: string;
  /** The account to pay into, as it was when the order was placed. */
  transfer: { holder: string; iban: string; bank: string } | null;
  totals: Totals;
  /** VAT was charged when it was placed. */
  vat: boolean;
  currency: string;
  /**
   * Bought in a currency other than the main one (ADR 0134 d1): the main one,
   * and the frozen rate (how much of `currency` one unit of it was) the prices
   * were converted at. Absent: in the main currency.
   */
  exchange?: { main: string; rate: number };
  note: string;
  tracking: string;
  history: { state: OrderState; at: string }[];
  /** When the buyer asked for their files at once and agreed to lose the right to withdraw (ADR 0126 d5). */
  waived?: string;
  /** The buyer asked not to be e-mailed for a review (ADR 0135 d6). */
  noReviewMail?: true;
  /** The buyer ticked "Text me about my order" at checkout (ADR 0153 d2): the only way a text reaches their number. */
  texts?: true;
  /** When the e-mail that asks for a review was sent (ADR 0135 d6): never twice. */
  reviewAsked?: string;
  /**
   * VAT charged other than at home (ADR 0134 d5): at the buyer's country's
   * rates (`oss`), or not at all for a business of another member state
   * (`reverse`), with its VAT number and when VIES found it valid. Absent: at home.
   */
  tax?: { rule: 'oss' | 'reverse'; country: string; number?: string; checked?: string };
  /** Money given back on part of it (ADR 0135 d1), in the order given; absent: none. */
  refunds?: Refund[];
  /** A refund the payment's provider is being asked for (ADR 0135 d1): another is refused until it answers. */
  giving?: { id: string; at: string };
  /** The gift card that paid part of it (ADR 0135 d2): its key, and what it gave up in its own currency, given back if the order is cancelled. */
  giftCard?: { id: string; taken: number; currency: string };
}

/** What the rest of a deposit takes off again (ADR 0154 d10): the coupon as it was when the deposit was paid. */
export interface DepositCoupon {
  code: string;
  kind: 'percent' | 'amount' | 'items';
  value: number;
  free?: true;
  buy?: number;
  get?: number;
  once?: true;
}

/** A way to pay at checkout: the shop's own, or one an extension offers (ADR 0076 d4.1). */
export interface PaymentChoice {
  id: string;
  label: string;
  hint: string;
}

/** What a payment extension is told to start a payment (ADR 0076 d4.1). */
export interface PayAsk {
  order: { id: string; number: number; total: number; currency: string; language: string; email: string; buyer: OrderData['buyer']; lines: OrderData['lines']; shipping: OrderData['shipping']; totals: Totals };
  /** The buyer's page of the order, where the provider sends them back. */
  back: string;
}

/** What a delivery extension is asked (ADR 0076 d4.1): the cart, and the address once it is typed. */
export interface DeliveryAsk {
  /** `weight` in grams, for one (ADR 0079 d6). */
  lines: { product: string; variant: string; name: string; sku: string; weight: number; price: number; quantity: number }[];
  subtotal: number;
  /** What the lines weigh together, in grams; 0 when no product says. */
  weight: number;
  currency: string;
  address: { street: string; town: string; county: string; postcode: string } | null;
}

/** What the extensions offer at checkout (ADR 0076 d4.1), given the shop by the runtime. */
export interface ShopProviders {
  /** The ways to pay the extensions offer, in a language. */
  payments: (language: string) => Promise<PaymentChoice[]>;
  /** Starts a payment with one of them: where the buyer is sent to pay. */
  pay: (id: string, ask: PayAsk) => Promise<string>;
  /** The ways to deliver a cart the extensions offer, each with its id `<extension>:<option>`. */
  deliveries: (ask: DeliveryAsk, language: string) => Promise<ShippingMethod[]>;
}

/**
 * What a payment extension is asked for a renewal (ADR 0112 d3): to take the
 * new order's payment the way it took the earlier one's, by itself. True when
 * it did; false, and the buyer is sent the order to pay.
 */
export type ChargeAgain = (way: string, ask: { order: PayAsk['order']; earlier: string }) => Promise<boolean>;

/** An invoice as the owner's invoicing app made it (ADR 0081 d3), through an extension. */
export interface MadeInvoice {
  /** The extension that made it, by its name. */
  extension: string;
  series: string;
  number: string;
  /** Where it is in the app, over https on a host the extension declared; '' for none. */
  link: string;
  /** Its PDF, in base64; '' when the app gave none. */
  pdf: string;
}

/** Who makes the shop's invoices (ADR 0081 d3): the one extension that is on and answers `invoice.make`. */
export interface Invoicer {
  /** The extension's name and the words the owner reads, or null when none is on. */
  who: () => Promise<{ name: string; title: string } | null>;
  /** Asks for the invoice of an order, or for the storno of `of`; throws what the app said. */
  make: (question: 'invoice.make' | 'invoice.storno', order: unknown, of?: { series: string; number: string }) => Promise<MadeInvoice>;
}

/**
 * Text messages (ADR 0153 d2): the extension that is on and sends them, and
 * one message sent through it. `to` is a number in international form, or
 * `owner`; `what` names what it is about; `from` who asks (`shop`, or an
 * extension's name). Throws when it was not sent, after writing why in the log.
 */
export interface Texting {
  who: () => Promise<{ name: string; title: string } | null>;
  send: (asked: { to: string; text: string; what: string; language: string; from: string }) => Promise<void>;
}

/**
 * Money given back by the extension whose way paid an order (ADR 0135 d1):
 * `checkout.refund`. `can` says whether that way's extension answers it;
 * `refund` asks it, and gives the provider's reference, or throws what it said.
 */
export interface Refunder {
  can: (way: string) => Promise<boolean>;
  refund: (way: string, ask: { order: PayAsk['order']; refund: { id: string; amount: number; currency: string; reason: string } }) => Promise<string>;
}

/** A way to pay an extension offers (ADR 0076 d4.1): its id is `<extension>:<method>`. */
export const byExtension = (payment: string): boolean => payment.includes(':');

/** A file an extension put on an order for its buyer (ADR 0076 d4.4), as the order's page lists it. */
export interface BuyerFile {
  id: string;
  name: string;
}

/** A buyer's link to a file they bought (ADR 0126 d4), as the order's page lists it. */
export interface DownloadShown {
  id: string;
  label: string;
  size: number;
  used: number;
  most: number;
  /** When the link stops working. */
  until: string;
  /** It still works: time and downloads are left. */
  open: boolean;
}

/** What the order's page offers to review (ADR 0126 d1): each product of a type that takes reviews, with the buyer's review when there is one. */
export interface ReviewAsked {
  product: string;
  name: string;
  /** The name a new review is shown under, to start with: the buyer's first name. */
  suggested: string;
  /** `pictures`: how many it carries (ADR 0135 d7). */
  review: { stars: number; body: string; name: string; state: 'waiting' | 'shown'; pictures?: number } | null;
}

export interface Order {
  id: string;
  number: number;
  secret: string;
  state: OrderState;
  email: string;
  visitorId: string;
  language: string;
  total: number;
  createdAt: string;
  updatedAt: string;
  data: OrderData;
}

/** A state's name in a language. */
export const stateName = (said: Words, state: OrderState): string => said.orderStates.split('|')[ORDER_STATES.indexOf(state)] ?? state;

/** The day an order was placed, in the language it was placed in. */
export function dayOf(at: string, language: string): string {
  try {
    return new Intl.DateTimeFormat(language || 'en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(at));
  } catch {
    return at.slice(0, 10);
  }
}

/** The sums under the lines: subtotal, delivery, total, and the VAT in it. */
export function totalsPart(said: Words, totals: Totals, money: (n: number) => string, shippingName: string | null, vat: boolean, taxNote = ''): string {
  const row = (label: string, value: string, attrs = ''): string => `<tr${attrs}><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`;
  return (
    `<table class="cart-totals"><tbody>` +
    row(said.cartSubtotal, money(totals.subtotal)) +
    (totals.discount ? row(said.cartCouponOff.replace('{code}', totals.coupon ?? ''), `−${money(totals.discount)}`, ' data-cart-discount') : '') +
    (shippingName === null ? '' : row(`${said.cartShipping}${shippingName ? ` (${shippingName})` : ''}`, totals.shipping ? money(totals.shipping) : said.cartShippingFree)) +
    row(said.cartTotal, money(totals.total), ' class="cart-total" data-cart-total') +
    totals.vat.map(([rate, amount]) => row(said.cartVatOf.replace('{rate}', String(rate)), money(amount))).join('') +
    (totals.card
      ? row(said.cartGiftCardPaid.replace('{last4}', totals.card.last4), `−${money(totals.card.amount)}`, ' data-cart-gift-card') + row(said.cartToPay, money(dueOf(totals)), ' class="cart-total" data-cart-due')
      : '') +
    `</tbody></table>` +
    (vat ? '' : `<p class="cart-no-vat"><small>${escape(said.cartNoVat)}</small></p>`) +
    (taxNote ? `<p class="cart-tax" data-cart-tax><small>${escape(taxNote)}</small></p>` : '')
  );
}

/** The lines of an order, or of a cart that is only read. */
/** Under a line that renews (ADR 0112 d1): every how many months, or weeks (ADR 0151 d4), it is bought again; and the days free first. */
export const renewsText = (said: Words, count: number | undefined, unit?: 'weeks', trial?: number): string => {
  if (!count) return '';
  const every =
    unit === 'weeks'
      ? count === 1
        ? said.shopRenewsWeek
        : said.shopRenewsWeeks.replace('{weeks}', String(count))
      : count === 1
        ? said.shopRenewsMonth
        : said.shopRenewsMonths.replace('{months}', String(count));
  return trial ? `${(trial === 1 ? said.shopTrialDay : said.shopTrialDays.replace('{days}', String(trial)))}, ${every.charAt(0).toLowerCase()}${every.slice(1)}` : every;
};

/** Under a line ordered past its stock (ADR 0151 d2): how many are sent when they come. */
export const backorderText = (said: Words, count: number | undefined): string => (count ? said.shopBackordered.replace('{count}', String(count)) : '');

/** Under a gift card's line (ADR 0135 d2): who it is for, and the day it goes; '' for the buyer's own. */
export const giftToText = (said: Words, to: GiftTo | undefined): string =>
  to && (to.name || to.email) ? `${said.giftCardFor.replace('{name}', to.name || to.email)}${to.day ? ` · ${said.giftCardOn.replace('{day}', to.day)}` : ''}` : '';

export function linesPart(said: Words, lines: { name: string; variant: string; price: number; quantity: number; href?: string; renews?: number; renewsIn?: 'weeks'; trial?: number; backorder?: number; detail?: string; to?: GiftTo }[], money: (n: number) => string): string {
  return (
    `<table class="cart-lines"><thead><tr><th scope="col">${escape(said.cartProduct)}</th><th scope="col">${escape(said.cartPrice)}</th><th scope="col">${escape(said.shopQuantity)}</th><th scope="col">${escape(said.cartLineTotal)}</th></tr></thead><tbody>` +
    lines
      .map(
        (l) =>
          `<tr><td>${l.href ? `<a href="${escape(l.href)}">${escape(l.name)}</a>` : escape(l.name)}${l.variant ? `<br><small>${escape(l.variant)}</small>` : ''}${l.renews ? `<br><small data-renews="${l.renews}">${escape(renewsText(said, l.renews, l.renewsIn, l.trial))}</small>` : ''}${l.backorder ? `<br><small data-backorder="${l.backorder}">${escape(backorderText(said, l.backorder))}</small>` : ''}${l.detail ? `<br><small data-line-detail>${escape(l.detail)}</small>` : ''}${giftToText(said, l.to) ? `<br><small data-gift-to>${escape(giftToText(said, l.to))}</small>` : ''}</td>` +
          `<td>${escape(money(l.price))}</td><td>${l.quantity}</td><td>${escape(money(l.price * l.quantity))}</td></tr>`,
      )
      .join('') +
    `</tbody></table>`
  );
}

/** The way an order is paid when a gift card paid all of it (ADR 0135 d2). */
export const GIFT_PAID = 'giftcard';

/** How to pay for an order: the account and the payment's details, or that it is paid on delivery. */
export function payText(said: Words, order: Pick<Order, 'number' | 'data'>, money: (n: number) => string): string {
  const { data } = order;
  // What a gift card left to pay (ADR 0135 d2).
  const due = dueOf(data.totals);
  // Nothing to pay at all (ADR 0151 d4: days free): no card paid it.
  if (data.payment === GIFT_PAID) return data.totals.card ? said.orderPaidByCard : said.orderNothingToPay;
  if (data.payment === '') return said.orderPayChoose.replace('{total}', money(due));
  if (data.payment === 'cod') return said.orderPayCod.replace('{total}', money(due));
  if (byExtension(data.payment)) return said.orderPayWith.replace('{total}', money(due)).replace('{method}', data.paymentName || data.payment);
  const transfer = data.transfer ?? { holder: '', iban: '', bank: '' };
  return said.orderPayTransfer
    .replace('{total}', money(due))
    .replace('{iban}', transfer.iban)
    .replace('{bank}', transfer.bank)
    .replace('{holder}', transfer.holder)
    .replace('{reference}', said.order.replace('{number}', String(order.number)));
}

const addressOf = (buyer: OrderData['buyer']): string => [buyer.street, buyer.postcode, buyer.town, buyer.county].filter(Boolean).join(', ');

/**
 * An order, as its buyer reads it on its page. Paid with an extension's way
 * and still waiting, it offers to pay again (ADR 0076 d4.1); the files an
 * extension put on it for the buyer are listed (ADR 0076 d4.4).
 */
export function orderPart(
  said: Words,
  order: Order,
  money: (n: number) => string,
  extra: { action?: string; files?: BuyerFile[]; path?: string; payments?: PaymentChoice[]; downloads?: DownloadShown[]; later?: boolean; reviews?: ReviewAsked[]; query?: string } = {},
): string {
  const { data } = order;
  const company = data.buyer.company;
  const waiting = order.state === 'waiting';
  const payAgain = waiting && byExtension(data.payment) && extra.action ? `<form method="post" action="${escape(extra.action)}"><button class="button" type="submit" data-order-pay-now>${escape(said.orderPayNow)}</button></form>` : '';
  // An order an extension made (ADR 0114 d2): the buyer chooses how to pay here, as at checkout.
  const choose =
    waiting && data.payment === '' && extra.action && extra.payments?.length
      ? `<form class="form" method="post" action="${escape(extra.action)}" accept-charset="utf-8" data-order-choose><fieldset><legend>${escape(said.checkoutPayment)}</legend>${extra.payments
          .map((p, i) => `<label class="form-choice"><input type="radio" name="payment" value="${escape(p.id)}"${i === 0 ? ' checked' : ''} required> <span>${escape(p.label)}${p.hint ? `<br><small>${escape(p.hint)}</small>` : ''}</span></label>`)
          .join('')}</fieldset><p><button class="button" type="submit">${escape(said.orderPayNow)}</button></p></form>`
      : '';
  const files = extra.files?.length
    ? `<h2>${escape(said.orderFiles)}</h2><ul data-order-files>${extra.files.map((f) => `<li><a href="${escape(`${extra.path ?? ''}/file/${f.id}`)}" download>${escape(f.name)}</a></li>`).join('')}</ul>`
    : '';
  const downloads = extra.downloads?.length
    ? `<h2>${escape(said.orderDownloads)}</h2><ul class="order-downloads" data-order-downloads>${extra.downloads
        .map(
          (d) =>
            `<li data-download="${escape(d.id)}">${d.open ? `<a href="${escape(`${extra.path ?? ''}/download/${d.id}`)}" download>${escape(d.label)}</a>` : `<span>${escape(d.label)}</span>`}` +
            ` <small>${escape(d.open ? said.orderDownloadLeft.replace('{left}', String(d.most - d.used)).replace('{most}', String(d.most)).replace('{date}', dayOf(d.until, order.language)) : said.orderDownloadEnded)}</small></li>`,
        )
        .join('')}</ul>`
    : extra.later
      ? `<h2>${escape(said.orderDownloads)}</h2><p data-order-downloads-later>${escape(said.orderDownloadsLater)}</p>`
      : '';
  return (
    `<p class="lead" data-order-state="${order.state}">${escape(said.orderState)}: <strong>${escape(stateName(said, order.state))}</strong></p>` +
    `<p>${escape(said.orderDate)} ${escape(dayOf(order.createdAt, order.language))}</p>` +
    // A deposit (ADR 0154 d10): of how much, and what is left to pay later.
    (data.deposit ? `<p data-order-deposit>${escape(said.orderDepositOf.replace('{percent}', String(data.deposit.percent)).replace('{whole}', money(data.deposit.totals.total)).replace('{rest}', money(data.deposit.totals.total - data.totals.total)))}</p>` : '') +
    (data.tracking && (order.state === 'sent' || order.state === 'completed') ? `<p data-order-tracking>${escape(said.orderTracking.replace('{tracking}', data.tracking))}</p>` : '') +
    (waiting || (data.payment === 'cod' && !['completed', 'cancelled', 'refunded'].includes(order.state))
      ? `<h2>${escape(said.orderPay)}</h2><p data-order-pay>${escape(payText(said, order, money))}</p>${payAgain}${choose}`
      : '') +
    files +
    downloads +
    reviewsPart(said, extra.reviews ?? [], `${extra.path ?? ''}/review${extra.query ?? ''}`) +
    linesPart(said, data.lines, money) +
    totalsPart(said, data.totals, money, data.shipping.id || data.shipping.name ? data.shipping.name : null, data.vat) +
    // Nothing delivered (a renewal, an order an extension made): only who it is for.
    (data.shipping.id || data.shipping.name
      ? `<h2>${escape(said.orderBuyer)}</h2><p>${escape(data.buyer.name)}<br>${escape(data.shipping.pickup ? said.checkoutPickup.replace('{address}', data.shipping.pickup) : addressOf(data.buyer))}<br>${escape(data.buyer.email)} · ${escape(data.buyer.phone)}</p>`
      : `<h2>${escape(said.checkoutContact)}</h2><p>${escape(data.buyer.name)}<br>${escape(data.buyer.email)}${data.buyer.phone ? ` · ${escape(data.buyer.phone)}` : ''}</p>`) +
    (company ? `<h2>${escape(said.orderCompany)}</h2><p>${escape(company.name)}<br>${escape(company.taxCode)}${company.registration ? ` · ${escape(company.registration)}` : ''}</p>` : '') +
    (data.note ? `<h2>${escape(said.orderNote)}</h2><p>${escape(data.note)}</p>` : '')
  );
}

/**
 * What the buyer of a paid order may review (ADR 0126 d1): under each
 * product, the review they wrote and whether it is shown, and a form to write
 * or change it: stars as five choices, words, and the name it is shown under.
 * No script: the stars are radio buttons the stylesheet draws as stars.
 */
export function reviewsPart(said: Words, asked: ReviewAsked[], action: string): string {
  if (!asked.length) return '';
  let n = 0;
  const one = (a: ReviewAsked): string => {
    const id = `review-${++n}`;
    const r = a.review;
    const stars = [5, 4, 3, 2, 1]
      .map((s) => `<input type="radio" id="${id}-s${s}" name="stars" value="${s}"${r?.stars === s ? ' checked' : ''} required><label for="${id}-s${s}" title="${escape(starsText(said, s))}"><span>${escape(starsText(said, s))}</span></label>`)
      .join('');
    const form =
      `<form class="form review-form" method="post" action="${escape(action)}" accept-charset="utf-8" enctype="multipart/form-data">` +
      `<input type="hidden" name="product" value="${escape(a.product)}">` +
      `<fieldset class="review-stars"><legend>${escape(said.reviewStars)}</legend><span class="stars-input">${stars}</span></fieldset>` +
      `<p class="form-field"><label for="${id}-body">${escape(said.reviewText)}</label><textarea id="${id}-body" name="body" rows="4" maxlength="3000">${escape(r?.body ?? '')}</textarea></p>` +
      `<p class="form-field"><label for="${id}-name">${escape(said.reviewName)}</label><input id="${id}-name" name="name" type="text" maxlength="60" value="${escape(r?.name ?? a.suggested)}" required></p>` +
      // Up to three pictures (ADR 0135 d7); the page's script says at once when there are too many or one is too large.
      `<p class="form-field"><label for="${id}-pictures">${escape(said.reviewPictures)}</label><input id="${id}-pictures" name="pictures" type="file" accept="image/jpeg,image/png,image/webp" multiple data-most="3" data-max="${10 * 1024 * 1024}" data-too-many="${escape(said.reviewPicturesTooMany)}" data-too-large="${escape(said.reviewPicturesTooLarge)}" aria-describedby="${id}-pictures-hint"><small id="${id}-pictures-hint">${escape(r?.pictures ? `${said.reviewPicturesHint} ${said.reviewPicturesReplace}` : said.reviewPicturesHint)}</small></p>` +
      `<p><button class="button" type="submit">${escape(said.reviewSend)}</button></p></form>`;
    return (
      `<li id="${id}" data-review-for="${escape(a.product)}"><strong>${escape(a.name)}</strong>` +
      (r
        ? `<p><span class="stars" role="img" aria-label="${escape(starsText(said, r.stars))}">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</span> <small data-review-state="${r.state}">${escape(r.state === 'shown' ? said.reviewShown : said.reviewWaiting)}</small></p>${r.body ? `<p>${escape(r.body)}</p>` : ''}${r.pictures ? `<p><small data-review-pictures="${r.pictures}">${escape(said.reviewPicturesKept.replace('{count}', String(r.pictures)))}</small></p>` : ''}<details><summary>${escape(said.reviewChange)}</summary>${form}</details>`
        : form) +
      `</li>`
    );
  };
  return `<h2>${escape(said.orderReviews)}</h2><ul class="order-reviews" data-order-reviews>${asked.map(one).join('')}</ul>`;
}

/** "4 out of 5 stars", in a language. */
export const starsText = (said: Words, stars: number): string => said.reviewStarsOf.replace('{stars}', String(stars));

/** An order as the text of its messages: `{order}` in their words. */
export function orderText(order: Order): string {
  const said = wordsFor(order.language);
  const { data } = order;
  const money = (n: number): string => moneyText(n, data.currency, order.language);
  const out = [said.order.replace('{number}', String(order.number)), ''];
  for (const l of data.lines) out.push(`${l.quantity} × ${l.name}${l.variant ? ` (${l.variant})` : ''}${l.renews ? ` (${renewsText(said, l.renews, l.renewsIn, l.trial).toLowerCase()})` : ''}${l.backorder ? ` (${backorderText(said, l.backorder).toLowerCase()})` : ''}${l.detail ? ` (${l.detail})` : ''}${giftToText(said, l.to) ? ` (${giftToText(said, l.to)})` : ''}: ${money(l.price * l.quantity)}`);
  out.push('', `${said.cartSubtotal}: ${money(data.totals.subtotal)}`);
  if (data.totals.discount) out.push(`${said.cartCouponOff.replace('{code}', data.totals.coupon ?? '')}: −${money(data.totals.discount)}`);
  // A renewal is not delivered (ADR 0112 d2): it has no way to deliver.
  if (data.lines.some((l) => l.delivered !== false)) out.push(`${said.cartShipping} (${data.shipping.name}): ${data.totals.shipping ? money(data.totals.shipping) : said.cartShippingFree}`);
  out.push(`${said.cartTotal}: ${money(data.totals.total)}`);
  for (const [rate, amount] of data.totals.vat) out.push(`${said.cartVatOf.replace('{rate}', String(rate))}: ${money(amount)}`);
  if (data.totals.card) out.push(`${said.cartGiftCardPaid.replace('{last4}', data.totals.card.last4)}: −${money(data.totals.card.amount)}`, `${said.cartToPay}: ${money(dueOf(data.totals))}`);
  out.push('', `${said.orderPay}: ${payText(said, order, money)}`);
  // Nothing delivered (ADR 0126 d3): only who it is for.
  if (data.lines.some((l) => l.delivered !== false)) out.push('', `${said.orderBuyer}: ${data.buyer.name}, ${data.shipping.pickup ? said.checkoutPickup.replace('{address}', data.shipping.pickup) : addressOf(data.buyer)}, ${data.buyer.phone}`);
  else out.push('', `${said.orderBuyer}: ${data.buyer.name}, ${data.buyer.email}${data.buyer.phone ? `, ${data.buyer.phone}` : ''}`);
  if (data.buyer.company) out.push(`${said.orderCompany}: ${data.buyer.company.name}, ${data.buyer.company.taxCode}${data.buyer.company.registration ? `, ${data.buyer.company.registration}` : ''}`);
  if (data.note) out.push(`${said.orderNote}: ${data.note}`);
  return out.join('\n');
}

/** What a buyer typed at checkout, kept to fill the form again when something is wrong. */
export type Typed = Record<string, string>;

/** The checkout form (ADR 0065 d4). `bad` names the fields to check again. */
export function checkoutForm(
  said: Words,
  settings: ShopSettings,
  options: {
    action: string;
    typed: Typed;
    bad: Set<string>;
    methods: ShippingMethod[];
    money: (n: number) => string;
    subtotal: number;
    total: number;
    payments: PaymentChoice[];
    countries?: { code: string; name: string }[];
    /** The country chosen before the buyer picks one: the one the cart was priced for, or the shop's own; empty when neither is known. */
    country?: string;
    /** Something in the cart is sent (ADR 0126 d3): without it, no way to deliver and no address are asked. */
    delivered?: boolean;
    /** Something in the cart is downloaded (ADR 0126 d5): the buyer asks for it at once and agrees to lose the right to withdraw. */
    digital?: boolean;
    /** What is left to pay once a gift card paid its part (ADR 0135 d2): nothing, and no way to pay is asked. */
    due?: number;
    /** The box to have the cart e-mailed if the buyer does not finish (ADR 0135 d3): shown while the owner reminds carts. */
    remind?: boolean;
    /** The box for text messages about the order (ADR 0153 d2): shown while a text-message extension is on and the owner sends buyers one. */
    texts?: boolean;
    /** The sentence that a review will be asked for, with a box to say no (ADR 0135 d6). */
    reviewMail?: boolean;
  },
): string {
  const delivered = options.delivered !== false;
  const { typed, bad } = options;
  let n = 0;
  const field = (label: string, name: string, type: string, attrs = ''): string => {
    const id = `checkout-${name}-${++n}`;
    const value = typed[name] ?? '';
    return (
      `<p class="form-field"><label for="${id}">${escape(label)}</label>` +
      `<input id="${id}" name="${name}" type="${type}"${value ? ` value="${escape(value)}"` : ''}${bad.has(name) ? ' aria-invalid="true"' : ''} ${attrs}></p>`
    );
  };
  const radio = (name: string, value: string, label: string, hint = ''): string =>
    `<label class="form-choice"><input type="radio" name="${name}" value="${escape(value)}"${typed[name] === value ? ' checked' : ''} required> <span>${escape(label)}${hint ? `<br><small>${escape(hint)}</small>` : ''}</span></label>`;
  const shipping = options.methods
    .map((m) => {
      const cost = m.free !== null && options.subtotal >= m.free ? 0 : m.price;
      return radio('shipping', m.id, `${m.name}: ${cost ? options.money(cost) : said.cartShippingFree}`, m.pickup ? said.checkoutPickup.replace('{address}', m.pickup) : '');
    })
    .join('');
  const payments = options.payments.map((p) => radio('payment', p.id, p.label, p.hint)).join('');
  return (
    `<form class="form checkout" method="post" action="${escape(options.action)}" accept-charset="utf-8">` +
    `<input type="hidden" name="total" value="${options.total}">` +
    `<h2>${escape(said.checkoutContact)}</h2>` +
    field(said.checkoutName, 'name', 'text', 'maxlength="120" autocomplete="name" required') +
    field(said.checkoutEmail, 'email', 'email', 'maxlength="254" autocomplete="email" required') +
    // Not ticked: only a buyer who asks is reminded (ADR 0135 d3, option A). The page's script tells the shop when it is ticked.
    (options.remind
      ? `<p class="form-field form-consent"><label><input type="checkbox" name="remind" value="yes"${typed.remind === 'yes' ? ' checked' : ''} data-cart-remind> ${escape(said.checkoutRemind)}</label></p>`
      : '') +
    field(said.checkoutPhone, 'phone', 'tel', 'maxlength="30" autocomplete="tel" required') +
    // Not ticked, not needed (ADR 0153 d2): only a buyer who asks gets text messages.
    (options.texts
      ? `<p class="form-field form-consent" data-checkout-texts><label><input type="checkbox" name="texts" value="yes"${typed.texts === 'yes' ? ' checked' : ''}> ${escape(said.checkoutTexts)}</label></p>`
      : '') +
    (delivered
      ? `<fieldset${bad.has('shipping') ? ' aria-invalid="true"' : ''}><legend>${escape(said.checkoutShipping)}</legend>${shipping}</fieldset>` +
        `<h2>${escape(said.checkoutAddress)}</h2>` +
        field(said.checkoutStreet, 'street', 'text', 'maxlength="200" autocomplete="street-address"') +
        field(said.checkoutTown, 'town', 'text', 'maxlength="100" autocomplete="address-level2"') +
        field(said.checkoutCounty, 'county', 'text', 'maxlength="100" autocomplete="address-level1"') +
        field(said.checkoutPostcode, 'postcode', 'text', 'maxlength="20" autocomplete="postal-code"')
      : `<p data-checkout-nothing-sent>${escape(said.checkoutNothingSent)}</p>`) +
    // The buyer's country (ADR 0122 d6), the site's own first.
    (options.countries?.length
      ? `<p class="form-field"><label for="checkout-country">${escape(said.checkoutCountry)}</label><select id="checkout-country" name="country" autocomplete="country"${bad.has('country') ? ' aria-invalid="true"' : ''}>` +
        // With no country known, none is chosen for the buyer: the browser would take the first of the list.
        (options.countries.some((c) => c.code === (typed.country ?? options.country)) ? '' : '<option value="" selected>—</option>') +
        options.countries.map((c) => `<option value="${c.code}"${(typed.country ?? options.country) === c.code ? ' selected' : ''}>${escape(c.name)}</option>`).join('') +
        '</select></p>'
      : '') +
    `<p class="form-field form-consent"><label><input type="checkbox" name="company" value="yes"${typed.company === 'yes' ? ' checked' : ''}> ${escape(said.checkoutCompany)}</label></p>` +
    field(said.checkoutCompanyName, 'companyName', 'text', 'maxlength="200" autocomplete="organization"') +
    field(said.checkoutTaxCode, 'taxCode', 'text', 'maxlength="30"') +
    field(said.checkoutRegistration, 'registration', 'text', 'maxlength="40"') +
    (options.due === 0
      ? `<p data-checkout-paid-by-card>${escape(said.orderPaidByCard)}</p>`
      : `<fieldset${bad.has('payment') ? ' aria-invalid="true"' : ''}><legend>${escape(said.checkoutPayment)}</legend>${payments}</fieldset>`) +
    `<p class="form-field"><label for="checkout-note">${escape(said.checkoutNote)}</label><textarea id="checkout-note" name="note" rows="3" maxlength="1000">${escape(typed.note ?? '')}</textarea></p>` +
    (options.reviewMail
      ? `<p class="form-field form-consent" data-checkout-review-mail><small>${escape(said.checkoutReviewMail)}</small><br><label><input type="checkbox" name="noreview" value="yes"${typed.noreview === 'yes' ? ' checked' : ''}> ${escape(said.checkoutNoReviewMail)}</label></p>`
      : '') +
    `<p class="form-field form-consent"><label><input type="checkbox" name="terms" value="yes" required${bad.has('terms') ? ' aria-invalid="true"' : ''}> ${escape(said.checkoutTerms)}</label>` +
    `${settings.terms ? ` <a href="${escape(settings.terms)}">${escape(said.checkoutTermsLink)}</a>` : ''}</p>` +
    (options.digital
      ? `<p class="form-field form-consent"><label><input type="checkbox" name="digital" value="yes" required${bad.has('digital') ? ' aria-invalid="true"' : ''} data-checkout-digital> ${escape(said.checkoutDigital)}</label></p>`
      : '') +
    `<p><button class="button" type="submit">${escape(said.cartCheckout)}</button></p></form>`
  );
}
