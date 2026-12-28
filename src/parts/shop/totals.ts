/**
 * The sums of an order (ADR 0065 d5, d8): its totals, what the goods come to at
 * each VAT rate once a coupon is taken off, and the lines of a deposit
 * (ADR 0154 d10). Pure functions, moved out of `shop.ts` as they were.
 */
import {
  type Coupon,
  couponOff,
  couponPieces,
  type ShippingMethod,
  shippingCost,
  type ShopSettings,
  vatIn,
} from '../../core/index.ts';
import { type Words } from '../../blocks/words.ts';
import { type OrderData, type DepositCoupon, type Totals } from './pages.ts';

/**
 * The sums of lines that can be bought, with a way to deliver them (ADR 0065
 * d5) and a coupon (d8). A coupon takes off the products, never delivery; what
 * it takes is shared between the VAT rates as the products are, and delivery
 * is free above its sum by what is paid for the products after it.
 */
export function totalsOf(
  lines: TotalsLine[],
  method: ShippingMethod | null,
  settings: ShopSettings,
  coupon: TotalsCoupon | null = null,
  shippingRate?: number,
): Totals {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const { gross, discount, goodsTotal } = goodsByRate(lines, coupon);
  // A coupon that makes delivery free (ADR 0151 d3), whatever way delivers.
  const shipping = method && !coupon?.free ? shippingCost(method, goodsTotal - discount) : 0;
  const vat: [number, number][] = [];
  if (settings.vat) {
    // Delivery is taxed at the site's first rate, or the buyer's country's standard one (ADR 0134 d5).
    const first = shippingRate ?? settings.rates[0] ?? 0;
    if (shipping) gross.set(first, (gross.get(first) ?? 0) + shipping);
    for (const rate of [...settings.rates, ...gross.keys()]) {
      const amount = vatIn(gross.get(rate) ?? 0, rate);
      if (amount && !vat.some(([r]) => r === rate)) vat.push([rate, amount]);
    }
  }
  return { subtotal, ...(coupon && (discount || (coupon.free && method)) ? { coupon: coupon.code, discount, ...(coupon.free && method ? { freeShipping: true as const } : {}) } : {}), shipping, total: subtotal - discount + shipping, vat };
}

/** A line as {@link totalsOf} counts it. */
export type TotalsLine = { price: number; quantity: number; rate: number; gift?: boolean; giftCard?: boolean; off?: boolean };
/** A coupon as {@link totalsOf} takes it off. */
export type TotalsCoupon = Pick<Coupon, 'code' | 'kind' | 'value'> & Partial<Pick<Coupon, 'free' | 'buy' | 'get' | 'once'>>;

/**
 * What the goods come to at each VAT rate once a coupon is taken off, without
 * delivery: each rate gives up its own share, as {@link totalsOf} counts the
 * VAT, and as a deposit is shared between the rates (ADR 0154 d10). A line of
 * quantity below nought (a deposit deducted) takes no coupon.
 */
export function goodsByRate(lines: TotalsLine[], coupon: TotalsCoupon | null): { gross: Map<number, number>; discount: number; goodsTotal: number } {
  // A gift card (ADR 0135 d2) takes no coupon, bears no VAT and counts nothing toward free delivery.
  const goods = lines.filter((l) => !l.gift && !l.giftCard);
  const goodsTotal = goods.reduce((sum, l) => sum + l.price * l.quantity, 0);
  // A coupon limited to some products (ADR 0151 d3) takes off only those (`off` not false).
  const taken = goods.filter((l) => l.off !== false && l.quantity > 0);
  const takenTotal = taken.reduce((sum, l) => sum + l.price * l.quantity, 0);
  // Pieces made cheaper (ADR 0154 d1): what each line gives, so each rate gives up exactly its own.
  const pieces = coupon?.kind === 'items' ? couponPieces(coupon, taken) : null;
  const discount = pieces ? pieces.reduce((a, b) => a + b, 0) : coupon ? couponOff(coupon, takenTotal) : 0;
  const gross = new Map<number, number>();
  for (const l of goods) gross.set(l.rate, (gross.get(l.rate) ?? 0) + l.price * l.quantity);
  if (discount && pieces) {
    taken.forEach((l, i) => gross.set(l.rate, (gross.get(l.rate) ?? 0) - (pieces[i] ?? 0)));
  } else if (discount) {
    // Each rate gives up its share of the discount, by the lines taken off; the last gives what rounding left over.
    const off = new Map<number, number>();
    for (const l of taken) off.set(l.rate, (off.get(l.rate) ?? 0) + l.price * l.quantity);
    const rates = [...off.keys()];
    let left = discount;
    rates.forEach((rate, i) => {
      const share = i === rates.length - 1 ? left : Math.round((discount * (off.get(rate) ?? 0)) / takenTotal);
      left -= share;
      gross.set(rate, (gross.get(rate) ?? 0) - share);
    });
  }
  return { gross, discount, goodsTotal };
}

/**
 * The lines of a deposit (ADR 0154 d10): one for each VAT rate of the whole,
 * its percent of what that rate comes to once the coupon is taken off, named
 * "Deposit (30%)" with what it is for under it. Nothing is sent for it.
 */
export function depositLines(lines: OrderData['lines'], counted: TotalsLine[], coupon: TotalsCoupon | null, percent: number, vat: boolean, words: Pick<Words, 'orderDeposit'>): OrderData['lines'] {
  const { gross } = goodsByRate(counted, coupon);
  const detail = [...new Set(lines.map((l) => (l.detail ? `${l.name}, ${l.detail}` : l.name)))].join('; ').slice(0, 120);
  const name = words.orderDeposit.replace('{percent}', String(percent)).slice(0, 120);
  const out: OrderData['lines'] = [];
  for (const [rate, sum] of gross) {
    const price = Math.round((sum * percent) / 100);
    if (price > 0) out.push({ product: '', variant: '', name, sku: '', weight: 0, price, quantity: 1, rate: vat ? rate : 0, ...(detail ? { detail } : {}), delivered: false });
  }
  if (!out.length) throw new Error('a deposit of an order that costs nothing');
  return out;
}

/** The coupon a deposit keeps for its rest (ADR 0154 d10). */
export const depositCoupon = (c: TotalsCoupon): DepositCoupon => ({ code: c.code, kind: c.kind, value: c.value, ...(c.free ? { free: true as const } : {}), ...(c.buy !== undefined ? { buy: c.buy } : {}), ...(c.get !== undefined ? { get: c.get } : {}), ...(c.once ? { once: true as const } : {}) });
