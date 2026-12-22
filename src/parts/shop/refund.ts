/**
 * Money given back on part of an order (ADR 0135 d1): some of each line, the
 * delivery, or a sum of the owner's own. Each refund is kept on the order and
 * made a credit note for that part (ADR 0122 d4).
 *
 * A coupon's discount is shared over the lines as the order shares it, so
 * a refund never gives back more than the buyer paid for those pieces; the
 * last piece of a line takes what rounding left of its share, so the refunds
 * of a whole order add up to its total to the cent.
 */
import { vatIn } from '../../core/index.ts';
import type { Order, OrderData, Totals } from './pages.ts';

/** How the money went back: by the payment extension, by the owner themselves, or onto a gift card (ADR 0135 d2). */
export const REFUND_WAYS = ['provider', 'owner', 'card'] as const;
export type RefundWay = (typeof REFUND_WAYS)[number];

/** The most refunds an order keeps. */
export const REFUNDS_MAX = 50;
/** The most a refund's reason says. */
export const REFUND_REASON_MAX = 300;

/** One refund, as kept on the order. */
export interface Refund {
  /** `1`, `2`: in the order they were given. */
  id: string;
  at: string;
  /** Who gave it: a person's name, or an extension's. */
  by: string;
  /** Each line given back: its place in `lines`, how many, and the share of the discount those carried. */
  lines: { index: number; quantity: number; discount: number }[];
  /** The delivery given back, with VAT; 0 for none. */
  shipping: number;
  /** A sum of the owner's own (a gesture, a price lowered after), with its VAT rate; null for none. */
  extra: { amount: number; rate: number } | null;
  /** All of it, with VAT. */
  total: number;
  /** The pieces went back into stock. */
  restock: boolean;
  reason: string;
  way: RefundWay;
  /** What the payment extension said (its reference), or the gift card's last four. */
  said: string;
}

/** What the owner asks to give back. */
export interface RefundAsk {
  lines: { index: number; quantity: number }[];
  shipping: boolean;
  /** With VAT, in the smallest unit; 0 for none. */
  extra: number;
  /** The VAT rate of `extra`; the order's first line's when not given. */
  extraRate?: number;
}

/** What is left to give back of an order: each line's pieces, the delivery, and the money. */
export interface Refundable {
  lines: number[];
  shipping: number;
  money: number;
}

const refundsOf = (data: OrderData): Refund[] => data.refunds ?? [];

/** Each line's share of the order's discount, as the invoice shares it: by value, the last line (not a gift card) taking what rounding left. */
export function discountShares(data: OrderData): number[] {
  const discount = data.totals.discount ?? 0;
  // A gift card takes no coupon (ADR 0135 d2): it carries no share.
  // Nor does a deposit deducted (ADR 0154 d10), a line of quantity -1.
  const gross = data.lines.map((l) => (l.gift || l.quantity < 0 ? 0 : l.price * l.quantity));
  const subtotal = gross.reduce((a, b) => a + b, 0);
  if (!discount || !subtotal) return gross.map(() => 0);
  let left = discount;
  const last = gross.findLastIndex((g) => g > 0);
  return gross.map((g, i) => {
    const share = i === last ? left : Math.round((discount * g) / subtotal);
    left -= share;
    return share;
  });
}

/** What is left to give back. */
export function refundable(data: OrderData): Refundable {
  const refunds = refundsOf(data);
  const lines = data.lines.map((l, i) => l.quantity - refunds.reduce((n, r) => n + r.lines.filter((x) => x.index === i).reduce((m, x) => m + x.quantity, 0), 0));
  const shipping = refunds.some((r) => r.shipping > 0) ? 0 : data.shipping.price;
  const money = data.totals.total - refunds.reduce((n, r) => n + r.total, 0);
  return { lines, shipping, money };
}

/** Everything has been given back: every piece and the delivery, or all the money. */
export function refundedWhole(data: OrderData): boolean {
  const left = refundable(data);
  return left.money <= 0 || (left.lines.every((n) => n <= 0) && left.shipping <= 0);
}

/**
 * The refund the owner asks for, worked out: what each line gives back and
 * the discount it carried, or why it cannot be given.
 */
export function refundOf(data: OrderData, ask: RefundAsk): { lines: Refund['lines']; shipping: number; extra: Refund['extra']; total: number } | { error: string } {
  const left = refundable(data);
  const shares = discountShares(data);
  const refunds = refundsOf(data);
  if (refunds.length >= REFUNDS_MAX) return { error: `an order keeps at most ${REFUNDS_MAX} refunds` };
  const lines: Refund['lines'] = [];
  const seen = new Set<number>();
  for (const { index, quantity } of ask.lines) {
    if (!Number.isInteger(index) || index < 0 || index >= data.lines.length || seen.has(index)) return { error: 'that is not a line of this order' };
    seen.add(index);
    if (!Number.isInteger(quantity) || quantity < 0) return { error: 'a quantity is a whole number' };
    if (quantity === 0) continue;
    if (quantity > (left.lines[index] ?? 0)) return { error: `line ${index + 1} has only ${left.lines[index]} left to give back` };
    const line = data.lines[index]!;
    const share = shares[index] ?? 0;
    const taken = refunds.reduce((n, r) => n + r.lines.filter((x) => x.index === index).reduce((m, x) => m + x.discount, 0), 0);
    const discount = quantity === left.lines[index] ? share - taken : Math.round((share * quantity) / line.quantity);
    lines.push({ index, quantity, discount });
  }
  const shipping = ask.shipping ? left.shipping : 0;
  if (ask.shipping && !shipping) return { error: 'the delivery was given back already, or cost nothing' };
  const extraAmount = Number.isInteger(ask.extra) && ask.extra > 0 ? ask.extra : 0;
  const rate = ask.extraRate ?? data.lines[0]?.rate ?? 0;
  const extra = extraAmount ? { amount: extraAmount, rate: data.vat ? rate : 0 } : null;
  const total = lines.reduce((n, x) => n + data.lines[x.index]!.price * x.quantity - x.discount, 0) + shipping + extraAmount;
  if (total <= 0) return { error: 'choose what to give back' };
  if (total > left.money) return { error: `only ${left.money} is left to give back` };
  return { lines, shipping, extra, total };
}

/**
 * The part of an order a refund gives back, as an order of its own: what its
 * credit note is made from (`invoiceDoc` with kind `credit`). The discount is
 * the lines' share, split over the rates as the invoice splits it, and each
 * rate's VAT is worked out on what is left.
 */
export function refundedPart(order: Order, refund: Refund): Order {
  const data = order.data;
  const lines: OrderData['lines'] = refund.lines.map((x) => ({ ...data.lines[x.index]!, quantity: x.quantity }));
  if (refund.extra) lines.push({ product: '', variant: '', name: refund.reason || 'Refund', sku: '', price: refund.extra.amount, quantity: 1, rate: refund.extra.rate, delivered: false });
  const discount = refund.lines.reduce((n, x) => n + x.discount, 0);
  const subtotal = lines.reduce((n, l) => n + l.price * l.quantity, 0);
  const vat: [number, number][] = [];
  if (data.vat) {
    const gross = new Map<number, number>();
    for (const l of lines) gross.set(l.rate, (gross.get(l.rate) ?? 0) + l.price * l.quantity);
    if (discount) {
      const rates = [...gross.keys()];
      let left = discount;
      rates.forEach((rate, i) => {
        const share = i === rates.length - 1 ? left : Math.round((discount * (gross.get(rate) ?? 0)) / subtotal);
        left -= share;
        gross.set(rate, (gross.get(rate) ?? 0) - share);
      });
    }
    const shippingRate = data.shipping.rate ?? data.totals.vat[0]?.[0] ?? 0;
    if (refund.shipping) gross.set(shippingRate, (gross.get(shippingRate) ?? 0) + refund.shipping);
    for (const [rate, g] of gross) {
      const amount = vatIn(g, rate);
      if (amount) vat.push([rate, amount]);
    }
  }
  const totals: Totals = { subtotal, ...(discount ? { coupon: data.totals.coupon ?? '', discount } : {}), shipping: refund.shipping, total: refund.total, vat };
  const { refunds: _r, ...rest } = data;
  // A credit note takes nothing back of what a gift card paid: it is the part's own sum.
  delete (rest as Partial<OrderData>).giftCard;
  return { ...order, total: refund.total, data: { ...rest, lines, shipping: { ...data.shipping, price: refund.shipping }, totals } };
}
