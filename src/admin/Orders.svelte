<script lang="ts">
/**
 * Orders (ADR 0065 d7): each order placed in the shop, by state, the newest
 * first; an order's page with its lines, its buyer, how it is paid and
 * delivered, its state and tracking number; and every order as a CSV file.
 * The owner's, and the editors' when the owner allows it.
 */
import { onMount } from 'svelte';
import { moneyOf, moneyText, ORDER_STATES, type OrderState } from '../core/index.ts';
import { refundOf } from '../parts/shop/refund.ts';
import PlacedViews from './PlacedViews.svelte';
import type { DownloadShown } from '../parts/shop/pages.ts';
import { api, type ExtensionInfo, type Order, type OrderAction, type OrderFile, type OrderInvoices, type OrderListed, type RefundOffer } from './api.ts';
import { adminLanguage, say, t } from './messages.ts';

let {
  extensions = [],
  onopen,
}: {
  /** The extensions, whose sections of an order (its payment, its shipment) are drawn on its page (ADR 0089 d2). */
  extensions?: readonly ExtensionInfo[];
  onopen?: (name: string, view: string) => void;
} = $props();

let orders = $state.raw<OrderListed[] | null>(null);
let filter = $state('');
let open = $state.raw<Order | null>(null);
let chosen = $state<OrderState>('waiting');
let tracking = $state('');
let problem = $state('');
let note = $state('');
// What extensions do on the order open (ADR 0076 d4.2, d4.4): their actions, and the files they put on it.
let actions = $state.raw<OrderAction[]>([]);
let files = $state.raw<OrderFile[]>([]);
let running = $state('');
// Its invoices, made by the site itself (ADR 0122) or by the owner's invoicing app (ADR 0081 d2).
let invoices = $state.raw<OrderInvoices | null>(null);
// The buyer's links to the files they bought (ADR 0126 d4), and whether they get some once it is paid.
let downloads = $state.raw<DownloadShown[]>([]);
let owed = $state(false);
// Money given back (ADR 0135 d1): what is left, and what the owner chooses now.
let offer = $state.raw<RefundOffer | null>(null);
let giving = $state<number[]>([]);
let givingDelivery = $state(false);
let givingExtra = $state('');
let givingReason = $state('');
let restock = $state(true);
let way = $state<'provider' | 'owner' | 'card'>('owner');
const resetRefund = (): void => {
  giving = (offer?.left.lines ?? []).map(() => 0);
  givingDelivery = false;
  givingExtra = '';
  givingReason = '';
  restock = true;
  way = offer?.provider ? 'provider' : 'owner';
};
const asked = $derived({ lines: giving.map((quantity, index) => ({ index, quantity: Number(quantity) || 0 })), shipping: givingDelivery, extra: moneyOf(givingExtra.trim() || '0') ?? 0 });
const worked = $derived(open ? refundOf(open.data, asked) : null);

const money = (n: number, currency: string): string => moneyText(n, currency, adminLanguage());
const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const stateName = (s: OrderState): string => t.orders.states[s];

const attempt = async (work: () => Promise<void>): Promise<void> => {
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
    note = '';
  }
};
const list = (): Promise<void> =>
  attempt(async () => {
    orders = (await api.orders(filter)).orders;
  });
const show = (id: string): Promise<void> =>
  attempt(async () => {
    ({ order: open, invoices, downloads, owed, refund: offer } = await api.order(id));
    resetRefund();
    chosen = open.state;
    tracking = open.data.tracking;
    note = '';
    ({ actions, files } = await api.orderExtensions(id, adminLanguage()));
  });
const newDownloads = (): Promise<void> =>
  attempt(async () => {
    if (!open) return;
    ({ downloads } = await api.newDownloads(open.id));
    note = t.orders.downloadsGiven;
  });
const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

const runOn = (action: OrderAction): Promise<void> =>
  attempt(async () => {
    if (!open) return;
    running = `${action.extension}.${action.action}`;
    try {
      const done = await api.runOnOrder(open.id, action);
      files = done.files;
      // It may have changed the order: marked it, given it a tracking number.
      open = (await api.order(open.id)).order;
      chosen = open.state;
      tracking = open.data.tracking;
      note = done.said || t.orders.ran;
    } finally {
      running = '';
    }
  });
const invoiceNow = (): Promise<void> =>
  attempt(async () => {
    if (!open) return;
    running = 'invoice';
    try {
      const done = await api.invoice(open.id);
      invoices = done.invoices;
      ({ files } = await api.orderExtensions(open.id, adminLanguage()));
      const last = done.invoices.list.at(-1);
      note = last?.state === 'made' ? t.orders.ran : last?.said || t.orders.ran;
    } finally {
      running = '';
    }
  });
const download = (file: OrderFile): Promise<void> =>
  attempt(async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await api.orderFile(file.id));
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(link.href);
  });
const paidWith = (o: Order): string => (o.data.payment === 'transfer' ? t.orders.transfer : o.data.payment === 'cod' ? t.orders.cod : o.data.paymentName || o.data.payment);
const save = (): Promise<void> =>
  attempt(async () => {
    if (!open) return;
    await api.setOrder(open.id, { state: chosen, tracking });
    // Paid, it may have been given its links to download and been completed (ADR 0126 d2).
    ({ order: open, invoices, downloads, owed, refund: offer } = await api.order(open.id));
    resetRefund();
    chosen = open.state;
    note = t.orders.saved;
  });
const giveBack = (): Promise<void> =>
  attempt(async () => {
    if (!open) return;
    running = 'refund';
    try {
      const done = await api.refund(open.id, { ...asked, restock, reason: givingReason, way });
      ({ order: open, invoices, offer } = done);
      resetRefund();
      chosen = open.state;
      ({ files } = await api.orderExtensions(open.id, adminLanguage()));
      note = t.orders.refundGiven;
    } finally {
      running = '';
    }
  });
const back = (): void => {
  open = null;
  void list();
};

async function csv(path: '/api/shop/orders.csv' | '/api/shop/invoices.zip' = '/api/shop/orders.csv'): Promise<void> {
  await attempt(async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await api.ordersFile(path));
    link.download = path.split('/').pop() as string;
    link.click();
    URL.revokeObjectURL(link.href);
  });
}

onMount(() => void list());
</script>

<section class="orders">
  <h2>{t.orders.heading}</h2>
  {#if open}
    {const o = $derived(open)}
    <p><button type="button" class="quiet" onclick={back} data-orders-back>← {t.orders.back}</button></p>
    <h3 data-order-number>{t.orders.number} {o.number}</h3>
    <p class="hint">{when(o.createdAt)} · {paidWith(o)}</p>
    <h4>{t.orders.lines}</h4>
    <table>
      <tbody>
        {#each o.data.lines as l, i (i)}
          <tr><td>{l.quantity} ×</td><td>{l.name}{l.variant ? ` (${l.variant})` : ''}{l.sku ? ` · ${l.sku}` : ''}{#if l.detail}<br /><small data-line-detail>{l.detail}</small>{/if}</td><td class="n">{money(l.price * l.quantity, o.data.currency)}</td></tr>
        {/each}
        {#if o.data.totals.discount}<tr><td></td><td>{say(t.orders.coupon, { code: o.data.totals.coupon ?? '' })}</td><td class="n" data-order-discount>−{money(o.data.totals.discount, o.data.currency)}</td></tr>{/if}
        <tr><td></td><td>{t.orders.delivery}: {o.data.shipping.name}</td><td class="n">{money(o.data.totals.shipping, o.data.currency)}</td></tr>
        <tr class="total"><td></td><td>{t.orders.total}</td><td class="n" data-order-total>{money(o.data.totals.total, o.data.currency)}</td></tr>
      </tbody>
    </table>
    <h4>{t.orders.buyer}</h4>
    <p>
      {o.data.buyer.name} · <a href={`mailto:${o.email}`}>{o.email}</a> · {o.data.buyer.phone}<br />
      {o.data.shipping.pickup ? o.data.shipping.pickup : [o.data.buyer.street, o.data.buyer.postcode, o.data.buyer.town, o.data.buyer.county].filter(Boolean).join(', ')}
    </p>
    {#if o.data.buyer.company}<p>{t.orders.company}: {o.data.buyer.company.name} · {o.data.buyer.company.taxCode}{o.data.buyer.company.registration ? ` · ${o.data.buyer.company.registration}` : ''}</p>{/if}
    {#if o.data.note}<p>{t.orders.note}: {o.data.note}</p>{/if}

    <h4>{t.orders.state}</h4>
    {#if o.state === 'cancelled' || o.state === 'refunded'}
      <p data-order-state={o.state}><strong>{stateName(o.state)}</strong> · {t.orders.final}</p>
    {:else}
      <div class="row">
        <select aria-label={t.orders.state} bind:value={chosen} data-order-state={o.state}>
          {#each ORDER_STATES as s (s)}<option value={s}>{stateName(s)}</option>{/each}
        </select>
        <input type="text" maxlength="100" placeholder={t.orders.tracking} aria-label={t.orders.tracking} bind:value={tracking} data-order-tracking />
        <button type="button" class="primary" onclick={save} data-order-save>{t.orders.save}</button>
      </div>
      {#if chosen === 'cancelled'}<small>{t.orders.cancelHint}</small>{/if}
    {/if}
    {#if actions.length}
      <h4>{t.orders.extensions}</h4>
      <div class="row" data-order-actions>
        {#each actions as a (`${a.extension}.${a.action}`)}
          <button type="button" onclick={() => runOn(a)} disabled={running !== ''} aria-busy={running === `${a.extension}.${a.action}`} data-order-action={`${a.extension}.${a.action}`}>{a.label}</button>
        {/each}
      </div>
    {/if}
    {#if invoices && invoices.when !== 'off'}
      {const made = $derived(invoices.list.find((i) => i.kind === 'invoice'))}
      <h4>{t.orders.invoices}</h4>
      {#if !invoices.by}
        <p class="hint" data-order-invoice-none>{t.orders.invoiceNone}</p>
      {:else}
        <p class="hint">{say(t.orders.invoiceBy, { by: invoices.by })}</p>
        {#if invoices.list.length}
          <ul class="files" data-order-invoices>
            {#each invoices.list as i (i.id)}
              <li data-order-invoice={i.kind}>
                {t.orders.invoiceKinds[i.kind]} {i.number.startsWith(i.series) ? i.number : `${i.series}${i.number}`} · {t.orders.invoiceStates[i.state]}{#if i.link} · <a href={i.link} target="_blank" rel="noopener noreferrer">{t.orders.openInApp}</a>{/if}{#if i.state !== 'made' && i.said}<br /><small class="bad">{i.said}</small>{/if}
                {#each i.sent ?? [] as s (s.extension)}
                  <br /><small data-order-invoice-sent={s.state} class={{ bad: s.state === 'refused' || s.state === 'failed' }}>{s.place}: {t.orders.sentStates[s.state]}{#if s.reference} · {say(t.orders.sentReference, { reference: s.reference })}{/if}{#if s.link} · <a href={s.link} target="_blank" rel="noopener noreferrer">{t.orders.sentOpen}</a>{/if}{#if s.said}<br />{s.said}{/if}</small>
                {/each}
              </li>
            {/each}
          </ul>
        {/if}
        {#if o.state !== 'cancelled' && (!made || made.state === 'waiting' || made.state === 'failed' || (o.state === 'refunded' && made.state === 'made' && !invoices.list.some((i) => i.kind === 'storno' && i.state === 'made')))}
          <button type="button" onclick={invoiceNow} disabled={running !== ''} aria-busy={running === 'invoice'} data-order-invoice-make>{made && made.state !== 'made' ? t.orders.tryAgain : t.orders.makeInvoice}</button>
        {/if}
      {/if}
    {/if}
    {#if o.data.refunds?.length}
      <h4>{t.orders.refunds}</h4>
      <ul class="history" data-order-refunds>
        {#each o.data.refunds as r (r.id)}
          <li data-order-refund={r.id}>{say(t.orders.refundLine, { date: when(r.at), sum: money(r.total, o.data.currency), way: t.orders.refundWays[r.way] })}{r.said ? ` · ${r.said}` : ''}{r.reason ? ` · ${r.reason}` : ''}</li>
        {/each}
      </ul>
    {/if}
    {#if offer && offer.left.money > 0 && o.state !== 'waiting' && o.state !== 'cancelled' && o.state !== 'refunded' && !(o.data.payment === 'cod' && o.state !== 'completed')}
      <details class="refund" data-order-refund-form>
        <summary>{t.orders.refundOpen}</summary>
        <p class="hint">{t.orders.refundHint}</p>
        <table>
          <tbody>
            {#each o.data.lines as l, i (i)}
              {#if (offer.left.lines[i] ?? 0) > 0}
                <tr>
                  <td><input type="number" min="0" max={offer.left.lines[i]} step="1" bind:value={giving[i]} aria-label={`${l.name}: ${say(t.orders.refundLeft, { left: offer.left.lines[i] ?? 0, quantity: l.quantity })}`} data-refund-line={i} /></td>
                  <td>{l.name}{l.variant ? ` (${l.variant})` : ''}<br /><small>{say(t.orders.refundLeft, { left: offer.left.lines[i] ?? 0, quantity: l.quantity })}</small></td>
                  <td class="n">{money(l.price, o.data.currency)}</td>
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
        {#if offer.left.shipping > 0}
          <label class="check"><input type="checkbox" bind:checked={givingDelivery} data-refund-delivery /> {say(t.orders.refundDelivery, { sum: money(offer.left.shipping, o.data.currency) })}</label>
        {/if}
        <label>{t.orders.refundExtra} <input type="text" inputmode="decimal" bind:value={givingExtra} data-refund-extra /></label>
        <label>{t.orders.refundReason} <input type="text" maxlength="300" bind:value={givingReason} data-refund-reason /></label>
        <label class="check"><input type="checkbox" bind:checked={restock} data-refund-restock /> {t.orders.refundRestock}</label>
        <fieldset>
          {#if offer.provider}<label class="check"><input type="radio" value="provider" bind:group={way} data-refund-way="provider" /> {t.orders.refundProvider}</label>{/if}
          <label class="check"><input type="radio" value="owner" bind:group={way} data-refund-way="owner" /> {t.orders.refundOwner}</label>
          <label class="check"><input type="radio" value="card" bind:group={way} data-refund-way="card" /> {t.orders.refundCard}</label>
        </fieldset>
        {#if worked && 'error' in worked && worked.error !== 'choose what to give back'}<p class="bad" data-refund-problem>{worked.error}</p>{/if}
        <button type="button" class="primary" onclick={giveBack} disabled={running !== '' || !worked || 'error' in worked} aria-busy={running === 'refund'} data-refund-give>{say(t.orders.refundGive, { sum: worked && !('error' in worked) ? money(worked.total, o.data.currency) : money(0, o.data.currency) })}</button>
      </details>
    {/if}
    {#if note}<p role="status">{note}</p>{/if}
    {#key `${o.id}/${note}`}<PlacedViews {extensions} place="orders" context={{ order: o.id }} level={4} {onopen} />{/key}
    {#if downloads.length || owed}
      <h4>{t.orders.downloads}</h4>
      {#if o.data.waived}<p class="hint" data-order-waived>{say(t.orders.waived, { date: when(o.data.waived) })}</p>{/if}
      {#if downloads.length}
        <ul class="files" data-order-downloads>
          {#each downloads as d (d.id)}
            <li>{d.label} <small>· {d.open ? say(t.orders.downloadUsed, { used: d.used, most: d.most, date: day(d.until) }) : t.orders.downloadEnded}</small></li>
          {/each}
        </ul>
        {#if o.state !== 'cancelled' && o.state !== 'refunded'}
          <button type="button" onclick={newDownloads} data-order-new-downloads>{t.orders.downloadsAgain}</button>
          <small class="hint">{t.orders.downloadsAgainHint}</small>
        {/if}
      {:else}
        <p class="hint">{t.orders.downloadsOwed}</p>
      {/if}
    {/if}
    {#if files.length}
      <h4>{t.orders.files}</h4>
      <ul class="files" data-order-files>
        {#each files as f (f.id)}
          <li><button type="button" class="link" onclick={() => download(f)} data-order-file={f.id}>{f.name}</button>{#if f.buyer} <small>· {t.orders.forBuyer}</small>{/if}</li>
        {/each}
      </ul>
    {/if}
    <h4>{t.orders.history}</h4>
    <ul class="history">{#each o.data.history as h, i (i)}<li>{when(h.at)}: {stateName(h.state)}</li>{/each}</ul>
  {:else}
    <p class="hint">{t.orders.intro}</p>
    <div class="row">
      <select bind:value={filter} onchange={list} aria-label={t.orders.state} data-orders-filter>
        <option value="">{t.orders.all}</option>
        {#each ORDER_STATES as s (s)}<option value={s}>{stateName(s)}</option>{/each}
      </select>
      <button type="button" onclick={() => csv()} data-orders-csv>{t.orders.csv}</button>
      <button type="button" onclick={() => csv('/api/shop/invoices.zip')} data-invoices-zip>{t.orders.invoicesZip}</button>
    </div>
    {#if orders && !orders.length}
      <p data-orders-none>{t.orders.none}</p>
    {:else if orders}
      <table data-orders>
        <thead><tr><th>{t.orders.number}</th><th>{t.orders.date}</th><th>{t.orders.buyer}</th><th class="n">{t.orders.total}</th><th>{t.orders.state}</th></tr></thead>
        <tbody>
          {#each orders as o (o.id)}
            <tr>
              <td><button type="button" class="link" onclick={() => show(o.id)} data-order-open={o.number}>{o.number}</button></td>
              <td>{when(o.createdAt)}</td>
              <td>{o.name}<br /><small>{o.email}</small></td>
              <td class="n">{money(o.total, o.currency)}</td>
              <td>{stateName(o.state)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .orders { max-width: 56rem; margin: 0 auto; padding: var(--sp-4); }
  table { width: 100%; border-collapse: collapse; font-size: var(--size-m); }
  th, td { text-align: start; padding: var(--sp-1) var(--sp-2); border-bottom: 1px solid var(--outline-variant); vertical-align: top; }
  .n { text-align: end; white-space: nowrap; }
  .total td { font-weight: 600; }
  .row { display: flex; gap: var(--sp-2); align-items: center; flex-wrap: wrap; margin: var(--sp-2) 0; }
  .link { background: none; border: 0; padding: 0; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; }
  .history, .files { font-size: var(--size-s); }
  .bad { color: var(--error); }
  .refund { margin: var(--sp-3) 0; display: grid; gap: var(--sp-2); }
  .refund label { display: grid; gap: var(--sp-1); }
  .refund label.check { display: flex; gap: var(--sp-2); align-items: center; }
  .refund fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: var(--sp-1); }
  .refund input[type='number'] { width: 5rem; }
</style>
