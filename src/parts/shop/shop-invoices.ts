/**
 * The open shop's invoices and the changes to an order (ADR 0081, ADR 0122,
 * ADR 0135 d1, ADR 0148): invoices asked of an extension or made by the shop,
 * tried again until made, an order's state changed, and refunds given back
 * through the way that paid. Part of `openShop`, moved here with its text
 * unchanged; it takes what it shares with the other parts from `parts`.
 */
import {
  normalizeKeptRates,
  rateBetween,
  countryOf,
  DISPLAY_NAME,
  invoiceNumber,
  sellerMissing,
  isFinal,
  moneyText,
  ORDER_STATES,
  type OrderState,
  paid,
  type ShopSettings,
} from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import { type TemplateName } from '../../site/site-mail.ts';
import { byExtension, dueOf, type Order, type OrderData } from './pages.ts';
import { giftEnds, giftId, lastFour, newGiftCode, withoutGifts } from './giftcards.ts';
import { type InvoiceDoc, type InvoiceDocKind, invoiceDoc, ublOf } from './invoice.ts';
import { invoicePdf } from './invoice-pdf.ts';
import { mediaNameOf } from '../../core/index.ts';
import { type PdfImage, pdfImageOf } from './pdf.ts';
import { pngPicture } from '../../site/media-files.ts';
import { type OrderEvent } from '../../site/store.ts';
import { type Refund, type RefundWay, refundable, refundedPart, refundedWhole, refundOf, REFUND_REASON_MAX } from './refund.ts';
import {
  type Row,
  PAID_STATES,
  type InvoiceKind,
  type InvoiceRow,
  type InvoiceSent,
  asSent,
  asInvoice,
  INVOICE_TRIES,
  INVOICE_WAIT_MINUTES,
  INVOICE_STUCK_MINUTES,
  type Shop,
  lentOrder,
  GIVING_MS,
  type ShopCore,
} from './shop-common.ts';
import type { CartParts } from './shop-cart.ts';
import type { OrderParts } from './shop-orders.ts';
import type { AfterSaleParts } from './shop-after-sale.ts';

export function invoiceParts(parts: ShopCore & CartParts & OrderParts & AfterSaleParts) {
  const { askOf, cardBy, db, giveBack, giveCardBack, giveCouponBack, grant, invoicerOf, makeCards, one, orderBy, orderLink, paidFor, refunderOf, sendCard, settingsOf, store, tell, textAbout, today } = parts;

  /** Tells extensions what happened to an order (ADR 0065 d9): its id, number and total, never who bought it. */
  const told = (event: OrderEvent, order: Order, refund?: Refund): void =>
    store.tell(event, { id: order.id, number: order.number, total: order.total, currency: order.data.currency, ...(refund ? { refund: { id: refund.id, total: refund.total, partial: order.state !== 'refunded', lines: refund.lines.map((x) => ({ index: x.index, quantity: x.quantity })), shipping: refund.shipping } } : {}) });

  /**
   * Invoices (ADR 0081 d2): asked of the extension for the owner's invoicing
   * app, one for an order and one storno at most (the row's id is
   * `<order>:<kind>`, written before the app is asked). What fails is asked
   * again, waiting longer each time, and said on the order when it gives up.
   */
  const rowId = (order: string, kind: InvoiceKind, refund = ''): string => (kind === 'refund' ? `${order}:refund:${refund}` : `${order}:${kind}`);

  const invoiceRow = async (order: string, kind: InvoiceKind, refund = ''): Promise<InvoiceRow | null> => {
    const row = await one('SELECT * FROM shop_invoices WHERE id = ?', [rowId(order, kind, refund)]);
    return row ? asInvoice(row) : null;
  };

  const rowAgain = async (row: InvoiceRow): Promise<InvoiceRow | null> => invoiceRow(row.order, row.kind, row.refund);

  const invoicesOf = async (order: string): Promise<InvoiceRow[]> => (await db.rows<Row>('SELECT * FROM shop_invoices WHERE order_id = ? ORDER BY created_at', [order])).map(asInvoice);

  /** Queues an invoice to be asked for now; none when the order has one of that kind already. */
  async function queueInvoice(order: string, kind: InvoiceKind, now = new Date(), refund = ''): Promise<boolean> {
    if (await invoiceRow(order, kind, refund)) return false;
    const at = now.toISOString();
    try {
      await db.run('INSERT INTO shop_invoices (id, order_id, kind, state, extension, series, number, link, file, tries, said, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        rowId(order, kind, refund), order, kind, 'waiting', '', '', '', '', '', 0, '', at, at, at,
      ]);
      return true;
    } catch {
      // Queued at the same moment by another ask: that one stands.
      return false;
    }
  }

  /**
   * Asks the app for one invoice that waits, claimed first so that two
   * processes never both ask. Its PDF is kept on the order for the buyer.
   */
  async function askInvoice(row: InvoiceRow, now = new Date()): Promise<InvoiceRow> {
    const invoicer = invoicerOf();
    const at = now.toISOString();
    if ((await db.changed("UPDATE shop_invoices SET state = 'making', updated_at = ? WHERE id = ? AND state = 'waiting'", [at, row.id])) !== 1) return (await rowAgain(row)) ?? row;
    const whole = await orderBy('id', row.order);
    try {
      if (!whole) throw new Error('there is no such order');
      // A part given back (ADR 0135 d1): its credit note is made from that part, as an order of its own.
      const given = row.kind === 'refund' ? whole.data.refunds?.find((r) => r.id === row.refund) : undefined;
      if (row.kind === 'refund' && !given) throw new Error('the order has no such refund');
      // Without its gift cards (ADR 0135 d2): a multi-purpose voucher is on no invoice.
      const order = withoutGifts(given ? refundedPart(whole, given) : whole);
      if (!order) throw new Error('only gift cards: nothing to invoice');
      const of = row.kind !== 'invoice' ? await invoiceRow(row.order, 'invoice') : null;
      if (row.kind !== 'invoice' && of?.state !== 'made') throw new Error('the order has no invoice to cancel');
      const settings = await settingsOf();
      if (settings.maker === 'uhlaka') {
        const own = await makeOwn(row, order, settings, of);
        await db.run("UPDATE shop_invoices SET state = 'made', extension = '', series = ?, number = ?, link = '', file = ?, said = '', updated_at = ? WHERE id = ?", [own.series, own.number, own.pdf, new Date().toISOString(), row.id]);
        return (await rowAgain(row)) ?? row;
      }
      if (!invoicer) throw new Error('no extension that is on makes invoices');
      const made = await invoicer.make(row.kind === 'invoice' ? 'invoice.make' : 'invoice.storno', given ? { ...lentOrder(order), refund: given } : lentOrder(order), of ? { series: of.series, number: of.number } : undefined);
      let file = '';
      if (made.pdf) {
        const name = `${row.kind === 'invoice' ? 'invoice' : 'storno'}-${`${made.series}${made.number}`.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
        file = await store.saveExtensionFile({ extension: made.extension, order: order.id, name, type: 'application/pdf', buyer: true, bytes: new Uint8Array(Buffer.from(made.pdf, 'base64')) });
      }
      await db.run("UPDATE shop_invoices SET state = 'made', extension = ?, series = ?, number = ?, link = ?, file = ?, said = '', updated_at = ? WHERE id = ?", [
        made.extension, made.series, made.number, made.link, file, new Date().toISOString(), row.id,
      ]);
    } catch (error) {
      const tries = row.tries + 1;
      const said = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);
      const done = tries >= INVOICE_TRIES || !whole;
      const due = new Date(now.getTime() + INVOICE_WAIT_MINUTES * 2 ** (tries - 1) * 60_000).toISOString();
      await db.run('UPDATE shop_invoices SET state = ?, tries = ?, said = ?, due_at = ?, updated_at = ? WHERE id = ?', [done ? 'failed' : 'waiting', tries, said, due, new Date().toISOString(), row.id]);
    }
    return (await rowAgain(row)) ?? row;
  }

  /** The site's logo as the invoice's PDF draws it (ADR 0124 d5); null without one, or for one it cannot read (an SVG). */
  async function logoForInvoice(): Promise<PdfImage | null> {
    const name = mediaNameOf((await store.site()).logo?.src ?? '');
    const file = name ? await store.mediaFile(name) : null;
    const png = file ? await pngPicture(file.bytes, 600) : null;
    return png ? pdfImageOf(png) : null;
  }

  /**
   * An invoice the site makes itself (ADR 0122): numbered in its series with
   * no gap, the number taken by writing the invoice under it (a number
   * another process took first is tried again with the next), then drawn as
   * a PDF and written in the European format, both kept on the order for the
   * buyer, and told to webhooks and extensions. Asked again after a failure,
   * it finds the invoice it made and draws only what is missing.
   */
  async function makeOwn(row: InvoiceRow, order: Order, settings: ShopSettings, of: InvoiceRow | null): Promise<{ series: string; number: string; pdf: string }> {
    let kept = await one('SELECT * FROM shop_invoice_docs WHERE invoice_id = ?', [row.id]);
    if (!kept) {
      const seller = settings.seller;
      const missing = sellerMissing(seller, order.data.vat);
      if (missing.length) throw new Error(`the seller's details lack ${missing.join(', ')}: fill them in Settings → Shop → Invoices`);
      const kind: InvoiceDocKind = row.kind === 'invoice' ? 'invoice' : 'credit';
      const series = kind === 'credit' && seller.creditSeries ? seller.creditSeries : seller.series;
      const site = await store.site();
      const said = wordsFor(order.language);
      const paymentName = order.data.payment === 'transfer' ? said.checkoutTransfer : order.data.payment === 'cod' ? said.checkoutCod : (order.data.paymentName ?? '');
      // The invoice a credit note cancels: one the site made, or one the owner's app made before.
      let cancels: { number: string; issued: string } | undefined;
      let exchange: InvoiceDoc['taxCurrency'] | undefined;
      if (of) {
        const first = await one('SELECT data FROM shop_invoice_docs WHERE invoice_id = ?', [of.id]);
        const doc = first ? (JSON.parse(String(first.data)) as InvoiceDoc) : null;
        cancels = doc ? { number: doc.number, issued: doc.issued } : { number: of.number.startsWith(of.series) ? of.number : `${of.series}${of.number}`, issued: of.createdAt.slice(0, 10) };
        // A credit note takes back at the rate of the invoice it cancels.
        exchange = doc?.taxCurrency;
      }
      // An order in another currency than the seller's (ADR 0134 d6): today's rate, BNR's when either is the leu, else the ECB's; the frozen one when neither lists it.
      const home = site.business?.currency || 'RON';
      if (!exchange && order.data.currency !== home) {
        const today = rateBetween(normalizeKeptRates(await store.shopRates()), order.data.currency, home);
        const frozen = order.data.exchange?.rate;
        if (today) exchange = { code: home, rate: today.rate, source: today.source, day: today.day, vat: 0 };
        else if (frozen) exchange = { code: home, rate: Number((1 / frozen).toPrecision(6)), source: 'shop', day: '', vat: 0 };
      }
      for (let tries = 0; tries < 20 && !kept; tries++) {
        const last = Number((await one('SELECT MAX(seq) AS seq FROM shop_invoice_docs WHERE series = ?', [series]))?.seq ?? 0);
        const seq = Math.max(last + 1, series === seller.series ? seller.next : 1);
        const doc = invoiceDoc(order, seller, {
          kind,
          series,
          seq,
          number: invoiceNumber(series, seq, seller.digits),
          at: new Date(),
          paid: kind === 'invoice' && PAID_STATES.includes(order.state) && !(order.data.payment === 'cod' && order.state !== 'completed'),
          paymentName,
          ...(cancels ? { of: cancels } : {}),
          fallbackCountry: seller.country || countryOf(site.business?.country),
          ...(exchange ? { exchange: { code: exchange.code, rate: exchange.rate, source: exchange.source, day: exchange.day } } : {}),
        });
        try {
          await db.run('INSERT INTO shop_invoice_docs (code, invoice_id, series, seq, data, pdf, xml, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [`${series}#${seq}`, row.id, series, seq, JSON.stringify(doc), '', '', new Date().toISOString()]);
          kept = await one('SELECT * FROM shop_invoice_docs WHERE invoice_id = ?', [row.id]);
        } catch {
          // Another process took that number: the next one.
        }
      }
      if (!kept) throw new Error('no number could be given: try again');
    }
    const doc = JSON.parse(String(kept.data)) as InvoiceDoc;
    let pdf = String(kept.pdf ?? '');
    let xmlFile = String(kept.xml ?? '');
    const name = `${doc.kind === 'credit' ? 'credit-note' : 'invoice'}-${doc.number.replace(/[^A-Za-z0-9._-]+/g, '-')}`;
    const pdfBytes = invoicePdf(doc, await logoForInvoice());
    const xmlText = ublOf(doc);
    if (!pdf) {
      pdf = await store.saveExtensionFile({ extension: '', order: order.id, name: `${name}.pdf`, type: 'application/pdf', buyer: true, bytes: pdfBytes });
      await db.run('UPDATE shop_invoice_docs SET pdf = ? WHERE code = ?', [pdf, String(kept.code)]);
    }
    if (!xmlFile) {
      xmlFile = await store.saveExtensionFile({ extension: '', order: order.id, name: `${name}.xml`, type: 'application/xml', buyer: true, bytes: new TextEncoder().encode(xmlText) });
      await db.run('UPDATE shop_invoice_docs SET xml = ? WHERE code = ?', [xmlFile, String(kept.code)]);
    }
    // Told once it is whole (ADR 0122 d5): to webhooks, and to extensions that read orders.
    store.tell(doc.kind === 'credit' ? 'invoice.cancelled' : 'invoice.made', {
      id: row.id,
      order: order.id,
      orderNumber: order.number,
      kind: doc.kind,
      number: doc.number,
      issued: doc.issued,
      total: doc.totals.total,
      currency: doc.currency,
      invoice: doc,
      xml: Buffer.from(xmlText).toString('base64'),
      pdf: Buffer.from(pdfBytes).toString('base64'),
    });
    return { series: doc.series, number: doc.number, pdf };
  }

  /** Whether invoices can be made now: by the site itself, or by an extension that is on. */
  const canInvoice = async (): Promise<boolean> => (await settingsOf()).maker === 'uhlaka' || invoicerOf() !== null;

  /** What the clock does for invoices: asks for those due, and gives up on one left half made. */
  async function invoiceChores(now: Date): Promise<void> {
    if (!(await canInvoice())) return;
    const at = now.toISOString();
    await db.run("UPDATE shop_invoices SET state = 'failed', said = ?, updated_at = ? WHERE state = 'making' AND updated_at <= ?", [
      'stopped while it was being made: look in the invoicing app before asking again',
      at,
      new Date(now.getTime() - INVOICE_STUCK_MINUTES * 60_000).toISOString(),
    ]);
    const due = (await db.rows<Row>("SELECT * FROM shop_invoices WHERE state = 'waiting' AND due_at <= ? ORDER BY due_at LIMIT 10", [at])).map(asInvoice);
    for (const row of due) await askInvoice(row, now);
  }

  /**
   * What an order's change asks of invoices (ADR 0081 d2): with invoices made
   * by themselves, one when the order is paid, or sent or completed when it
   * is paid on delivery; and, invoices on, a storno when an invoiced order is
   * refunded. Asked at once, without holding up the change.
   */
  async function invoicesFor(order: Order, before: OrderState): Promise<void> {
    if (order.state === before) return;
    const when = (await settingsOf()).invoices;
    if (when === 'off' || !(await canInvoice())) return;
    let queued = false;
    // Only gift cards (ADR 0135 d2): no invoice; the order's page is its receipt.
    if (!withoutGifts(order)) return;
    if (when === 'auto' && (order.state === 'paid' || (order.data.payment === 'cod' && (order.state === 'sent' || order.state === 'completed')))) queued = await queueInvoice(order.id, 'invoice');
    // An order given back in parts (ADR 0135 d1) has a credit note for each: none for the whole.
    if (order.state === 'refunded' && !order.data.refunds?.length && (await invoiceRow(order.id, 'invoice'))?.state === 'made') queued = (await queueInvoice(order.id, 'storno')) || queued;
    if (queued) void invoiceChores(new Date()).catch(() => {});
  }

  /** The button on the order (ADR 0081 d2): asks for its invoice now, or again after it failed; one made is said. */
  async function invoiceNow(order: Order): Promise<{ invoices: InvoiceRow[]; said: string } | { error: string; status: number }> {
    const settings = await settingsOf();
    if (settings.invoices === 'off') return { error: 'invoices are off: turn them on in Settings → Shop', status: 409 };
    if (settings.maker === 'uhlaka') {
      const missing = sellerMissing(settings.seller, order.data.vat);
      if (missing.length) return { error: `the seller's details lack ${missing.join(', ')}: fill them in Settings → Shop → Invoices`, status: 409 };
    } else if (!invoicerOf() || !(await invoicerOf()?.who())) return { error: 'no extension that is on makes invoices', status: 409 };
    if (order.state === 'cancelled') return { error: 'a cancelled order is not invoiced', status: 409 };
    if (!withoutGifts(order)) return { error: 'an order of only gift cards has no invoice: its page is its receipt', status: 409 };
    // A credit note for a part given back that is still owed is asked first (ADR 0135 d1).
    const invoiced = (await invoiceRow(order.id, 'invoice'))?.state === 'made';
    if (invoiced) {
      for (const r of order.data.refunds ?? []) {
        const owed = await invoiceRow(order.id, 'refund', r.id);
        if (owed?.state === 'made' || owed?.state === 'making') continue;
        if (owed) await db.run("UPDATE shop_invoices SET state = 'waiting', tries = 0, due_at = ?, updated_at = ? WHERE id = ? AND state IN ('waiting', 'failed')", [new Date().toISOString(), new Date().toISOString(), owed.id]);
        else await queueInvoice(order.id, 'refund', new Date(), r.id);
        const row = await invoiceRow(order.id, 'refund', r.id);
        const done = row ? await askInvoice(row) : null;
        return { invoices: await invoicesOf(order.id), said: done?.state === 'made' ? 'made' : done?.said || 'waiting' };
      }
    }
    const kind: InvoiceKind = order.state === 'refunded' && !order.data.refunds?.length && invoiced ? 'storno' : 'invoice';
    let row = await invoiceRow(order.id, kind);
    if (row?.state === 'made') return { invoices: await invoicesOf(order.id), said: 'made' };
    if (row?.state === 'making') return { error: 'the invoice is being made: look again in a minute', status: 409 };
    if (row) await db.run("UPDATE shop_invoices SET state = 'waiting', tries = 0, due_at = ?, updated_at = ? WHERE id = ? AND state IN ('waiting', 'failed')", [new Date().toISOString(), new Date().toISOString(), row.id]);
    else await queueInvoice(order.id, kind);
    row = await invoiceRow(order.id, kind);
    if (row) row = await askInvoice(row);
    return { invoices: await invoicesOf(order.id), said: row?.state === 'made' ? 'made' : row?.said || 'waiting' };
  }

  /**
   * Moves an order to a state, or sets its tracking number: from the Orders
   * screen, or by an extension that uses `orders`. Cancelling gives back the
   * stock and the coupon's use; the buyer is told when it is paid, sent or
   * cancelled, and extensions when it is paid, sent or refunded.
   */
  async function change(order: Order, asked: { state?: unknown; tracking?: unknown }, url: URL | null): Promise<{ order: Order } | { error: string; status: number }> {
    const wanted = String(asked.state ?? order.state);
    if (!(ORDER_STATES as readonly string[]).includes(wanted)) return { error: 'that is not a state an order has', status: 400 };
    const state = wanted as OrderState;
    const tracking = typeof asked.tracking === 'string' ? asked.tracking.replace(/\s+/g, ' ').trim().slice(0, 100) : order.data.tracking;
    if (state !== order.state && isFinal(order.state)) return { error: 'a cancelled or refunded order stays so', status: 409 };
    // An order given back in parts (ADR 0135 d1) marked refunded gives back what is left, so each part keeps its credit note.
    if (state === 'refunded' && order.state !== 'refunded' && order.data.refunds?.length && !refundedWhole(order.data)) {
      const left = refundable(order.data);
      const done = await giveRefund(order, { lines: left.lines.map((quantity, index) => ({ index, quantity: Math.max(0, quantity) })), shipping: left.shipping > 0, way: 'owner' }, '', url);
      if ('error' in done) return done;
      return typeof asked.tracking === 'string' ? change(done.order, { tracking: asked.tracking }, url) : { order: done.order };
    }
    const data: OrderData = { ...order.data, tracking, history: state === order.state ? order.data.history : [...order.data.history, { state, at: new Date().toISOString() }] };
    const at = new Date().toISOString();
    // Changed only from the state it was read in: two people handling one order do not both send its message.
    if ((await db.changed('UPDATE shop_orders SET state = ?, data = ?, updated_at = ? WHERE id = ? AND state = ?', [state, JSON.stringify(data), at, order.id, order.state])) !== 1) {
      return { error: 'someone else changed this order: open it again', status: 409 };
    }
    const next: Order = { ...order, state, data, updatedAt: at };
    if (state !== order.state) {
      if (state === 'cancelled') {
        await giveBack(order);
        // A renewal's coupon took no use (ADR 0151 d5): none is given back.
        // Nor did the rest of a deposit's (ADR 0154 d10); a deposit's is kept with the whole.
        if (!order.data.renews && !order.data.restOf) await giveCouponBack(order.data.totals.coupon ?? order.data.deposit?.coupon?.code);
      }
      // Cancelled or given back whole (ADR 0135 d2): what a gift card paid goes back on it, and the cards it bought stop.
      if (state === 'cancelled' || (state === 'refunded' && !order.data.refunds?.length)) {
        await giveCardBack(order);
        await db.run("UPDATE shop_gift_cards SET state = 'stopped', code = '', updated_at = ? WHERE order_id = ? AND source = 'order'", [new Date().toISOString(), order.id]);
      }
      const site = await store.site();
      const message: Partial<Record<OrderState, TemplateName>> = { paid: 'orderPaid', sent: 'orderSent', cancelled: 'orderCancelled' };
      const what = message[state];
      if (what) await tell(order.email, what, next, orderLink(site, url, next));
      // A text too, to a buyer who asked for them (ADR 0153 d2): sent to a pickup point is ready to collect there.
      if (state === 'paid' || state === 'sent') await textAbout(next, state === 'sent' && next.data.shipping.pickup ? 'ready' : state, orderLink(site, url, next));
      const event: Partial<Record<OrderState, OrderEvent>> = { paid: 'order.paid', sent: 'order.sent', refunded: 'order.refunded' };
      const heard = event[state];
      if (heard) told(heard, next);
      await invoicesFor(next, order.state).catch(() => {});
      // Paid at last (ADR 0126 d4): the buyer's files, with their links.
      if (!paidFor(order) && paidFor(next) && !isFinal(next.state)) await grant(next).catch(() => 0);
      // Its gift cards (ADR 0135 d2), each with its code, sent on its day.
      if (!paidFor(order) && paidFor(next) && !isFinal(next.state) && next.data.lines.some((l) => l.gift)) await makeCards(next).catch(() => undefined);
      // Nothing to send (ADR 0126 d3): an order paid is done.
      if (state === 'paid' && next.data.lines.length && next.data.lines.every((l) => l.delivered === false)) {
        const done = await change(next, { state: 'completed' }, url);
        if (!('error' in done)) return done;
      }
    }
    return { order: next };
  }

  /**
   * Money given back on an order, all of it or a part (ADR 0135 d1): kept on
   * the order, the pieces returned to stock when the owner says so, a credit
   * note for that part once the order has an invoice, and the buyer told.
   * Asked of the extension whose way paid, when it answers `checkout.refund`
   * and the owner chose it; that failing, nothing is kept. When everything is
   * given back the order is `refunded`.
   */
  async function giveRefund(order: Order, asked: Record<string, unknown>, by: string, url: URL | null): Promise<{ order: Order; refund: Refund } | { error: string; status: number }> {
    if (!paidFor(order) || isFinal(order.state)) return { error: 'money is given back only on an order that was paid and stands', status: 409 };
    const lines = Array.isArray(asked.lines) ? asked.lines.slice(0, 200).map((x) => ({ index: Number((x as Record<string, unknown>)?.index), quantity: Number((x as Record<string, unknown>)?.quantity) })) : [];
    const worked = refundOf(order.data, {
      lines,
      shipping: asked.shipping === true,
      extra: Math.round(Number(asked.extra ?? 0)),
      ...(typeof asked.extraRate === 'number' ? { extraRate: asked.extraRate } : {}),
    });
    if ('error' in worked) return { error: worked.error, status: 400 };
    if (worked.extra && order.data.vat && !(await settingsOf()).rates.includes(worked.extra.rate) && !order.data.lines.some((l) => l.rate === worked.extra?.rate)) return { error: 'that is not a VAT rate of the shop', status: 400 };
    const way: RefundWay = asked.way === 'provider' ? 'provider' : asked.way === 'card' ? 'card' : 'owner';
    const reason = String(asked.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, REFUND_REASON_MAX);
    const refund: Refund = {
      id: String((order.data.refunds?.length ?? 0) + 1),
      at: new Date().toISOString(),
      by: by.slice(0, 100),
      ...worked,
      restock: asked.restock === true,
      reason,
      way,
      said: '',
    };
    if (way === 'provider') {
      const refunder = refunderOf();
      if (!byExtension(order.data.payment) || !refunder || !(await refunder.can(order.data.payment))) return { error: 'the way this order was paid gives nothing back by itself: give the money back yourself', status: 409 };
      // What a gift card paid (ADR 0135 d2) was never the provider's to give back.
      const byProvider = dueOf(order.data.totals) - (order.data.refunds ?? []).filter((r) => r.way === 'provider').reduce((n, r) => n + r.total, 0);
      if (refund.total > byProvider) return { error: `the payment took only ${byProvider} of this order; a gift card paid the rest: give that back as a gift card`, status: 409 };
      // One refund at a time is asked of the provider: another, even one that read the order after this claim, waits for its answer.
      if (order.data.giving && Date.now() - Date.parse(order.data.giving.at) < GIVING_MS) return { error: 'money is being given back on this order already: wait, then open it again', status: 409 };
      // Claimed before the money moves, on the order itself: of two people giving money back at once, only one asks the extension.
      const read = order.updatedAt;
      const readData = JSON.stringify(order.data);
      const claimed = new Date(Math.max(Date.now(), Date.parse(read) + 1)).toISOString();
      const giving: OrderData = { ...order.data, giving: { id: refund.id, at: claimed } };
      if ((await db.changed('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ? AND updated_at = ?', [JSON.stringify(giving), claimed, order.id, read])) !== 1) {
        return { error: 'someone else changed this order: open it again', status: 409 };
      }
      order = { ...order, data: giving, updatedAt: claimed };
      try {
        refund.said = await refunder.refund(order.data.payment, { order: askOf(order), refund: { id: refund.id, amount: refund.total, currency: order.data.currency, reason } });
      } catch (error) {
        // Nothing was given back: the order is left as it was read.
        await db.run('UPDATE shop_orders SET data = ?, updated_at = ? WHERE id = ? AND updated_at = ?', [readData, read, order.id, claimed]);
        return { error: error instanceof Error ? error.message : String(error), status: 502 };
      }
    }
    // Onto a new gift card (ADR 0135 d2): its code made now, the card kept once the refund is.
    const code = way === 'card' ? newGiftCode() : '';
    if (code) refund.said = lastFour(code);
    const refunds = [...(order.data.refunds ?? []), refund];
    const whole = refundedWhole({ ...order.data, refunds });
    const at = new Date().toISOString();
    const state: OrderState = whole ? 'refunded' : order.state;
    const { giving: _given, ...kept } = order.data;
    const data: OrderData = { ...kept, refunds, history: whole ? [...order.data.history, { state, at }] : order.data.history };
    // Kept only on the order as it was read: two people giving money back do not both give it.
    if ((await db.changed('UPDATE shop_orders SET state = ?, data = ?, updated_at = ? WHERE id = ? AND updated_at = ?', [state, JSON.stringify(data), at, order.id, order.updatedAt])) !== 1) {
      return { error: 'someone else changed this order: open it again', status: 409 };
    }
    const next: Order = { ...order, state, data, updatedAt: at };
    if (refund.restock && refund.lines.length) await giveBack(order, refund.lines);
    if (code) await refundCard(next, refund, code);
    const site = await store.site();
    await tell(order.email, 'orderRefunded', next, orderLink(site, url, next), { refund: moneyText(refund.total, order.data.currency, order.language) });
    told('order.refunded', next, refund);
    const settings = await settingsOf();
    if (settings.invoices !== 'off' && (await canInvoice()) && (await invoiceRow(order.id, 'invoice'))?.state === 'made' && withoutGifts(refundedPart(next, refund))) {
      if (await queueInvoice(order.id, 'refund', new Date(), refund.id)) void invoiceChores(new Date()).catch(() => {});
    }
    return { order: next, refund };
  }

  /** Money given back as a new gift card (ADR 0135 d2), in the order's currency, e-mailed to the buyer. */
  async function refundCard(order: Order, refund: Refund, code: string): Promise<void> {
    const { giftMonths } = await settingsOf();
    const now = new Date().toISOString();
    const to = { name: order.data.buyer.name, email: order.email, from: '', message: refund.reason, day: '' };
    await db.run(
      'INSERT INTO shop_gift_cards (id, last4, currency, value, balance, state, ends, source, order_id, made_for, recipient, code, send_at, sent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [giftId(code), lastFour(code), order.data.currency, refund.total, refund.total, 'active', giftEnds(new Date(), giftMonths), 'refund', order.id, `${order.id}:refund:${refund.id}`, JSON.stringify(to), '', today(), '', now, now],
    );
    const card = await cardBy(giftId(code));
    if (card) await sendCard(card, code, order.language, { name: order.data.buyer.name, email: order.email });
  }

  /** What the Orders screen offers to give back (ADR 0135 d1): what is left, and whether the way that paid gives money back by itself. */
  async function refundOffer(order: Order): Promise<{ left: ReturnType<typeof refundable>; provider: boolean }> {
    const refunder = refunderOf();
    const provider = byExtension(order.data.payment) && refunder ? await refunder.can(order.data.payment).catch(() => false) : false;
    return { left: refundable(order.data), provider };
  }

  /** What the Orders screen shows of an order's invoices (ADR 0081 d2): whether they are on, who makes them, and each asked for. */
  async function invoicing(order: Order): Promise<{ when: ShopSettings['invoices']; maker: ShopSettings['maker']; by: string; list: (InvoiceRow & { sent: InvoiceSent[] })[] }> {
    const { invoices: when, maker } = await settingsOf();
    const by = when === 'off' || maker === 'uhlaka' ? null : await invoicerOf()?.who().catch(() => null);
    const sent = await sentOf(order.id);
    return { when, maker, by: maker === 'uhlaka' ? DISPLAY_NAME : (by?.title ?? ''), list: (await invoicesOf(order.id)).map((i) => ({ ...i, sent: sent[i.id] ?? [] })) };
  }

  /** Where the extensions sent an order's invoices (ADR 0122 d5), by the invoice's id. */
  async function sentOf(order: string): Promise<Record<string, InvoiceSent[]>> {
    const by: Record<string, InvoiceSent[]> = {};
    for (const r of await db.rows<Row>('SELECT * FROM shop_invoice_sent WHERE order_id = ? ORDER BY created_at', [order])) (by[String(r.invoice_id)] ??= []).push(asSent(r));
    return by;
  }

  return { told, invoiceChores, invoiceNow, change, giveRefund, refundOffer, invoicing };
}

export type InvoiceParts = ReturnType<typeof invoiceParts>;
