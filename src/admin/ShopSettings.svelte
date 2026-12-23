<script lang="ts">
/**
 * Settings → Shop (ADR 0065 d4–d7, d10): one switch, whether the site charges
 * VAT and its rates, how buyers pay and how orders are delivered, the terms
 * of sale, and who handles orders. While off, nothing else is shown, and
 * nothing of the shop is loaded on the server.
 */
import { allCurrencies, CART_HOURS_MAX, CART_MAILS_MAX, type CartMail, convert, countriesFor, countryName, currencyName, MAX_CURRENCIES, rateValue, ROUNDINGS, type Rounding, type ShopCurrency, EU_COUNTRIES, inEu, languageName, INVOICE_MAKERS, MAX_ZONES, INVOICES_WHEN, invoiceNumber, moneyOf, type Seller, sellerMissing, type ShippingMethod, type ShippingZone, type ShopSettings, typedMoney } from '../core/index.ts';
import { api, type ExtensionInfo, type GoogleReport } from './api.ts';
import PlacedViews from './PlacedViews.svelte';
import TypeNaming, { type Naming } from './TypeNaming.svelte';
import { adminLanguage, say, t } from './messages.ts';

let {
  settings: given,
  onchange,
  extensions = [],
  onopen,
}: {
  settings: ShopSettings;
  /** Told once the server has saved: turning the shop on may add a type. */
  onchange: () => void;
  /** The extensions, whose payments, delivery and invoices settings are drawn with the shop's own (ADR 0089 d2). */
  extensions?: readonly ExtensionInfo[];
  onopen?: (name: string, view: string) => void;
} = $props();
let problem = $state('');
/**
 * The settings as the owner last changed them. A change to part of a group
 * (one e-mail of the series, one stock e-mail) is saved with the rest of the
 * group, so it is made from these, changed here at once: made from the
 * settings the panel was last given, a second change made before they came
 * back from the server undid the first.
 */
// svelte-ignore state_referenced_locally
let settings = $state.raw(given);
/** Saves under way: settings given meanwhile are older than what is typed here. */
let saving = 0;
$effect.pre(() => {
  const next = given;
  if (saving === 0) settings = next;
});

async function save(patch: Omit<Partial<ShopSettings>, 'seller'> & { seller?: Partial<Seller>; products?: { name: string; singular: string } }): Promise<void> {
  const { seller: sellerPatch, products: _named, ...rest } = patch;
  // Lists (zones, ways to deliver, currencies) wait for the server, which gives their new rows an id; the rest changes at once.
  const now = Object.fromEntries(Object.entries(rest).filter(([, value]) => !Array.isArray(value)));
  settings = { ...settings, ...now, ...(sellerPatch ? { seller: { ...settings.seller, ...sellerPatch } } : {}) };
  saving++;
  try {
    const answer = await api.setShop(patch);
    problem = '';
    if (saving === 1) settings = answer.settings;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    saving--;
  }
  onchange();
}
/** The shop's products, named before it is turned on when it would make their type (ADR 0089 d1). */
let naming = $state<Naming[] | null>(null);
async function turn(on: boolean, box: HTMLInputElement): Promise<void> {
  if (on) {
    box.checked = false;
    try {
      const { products } = await api.shop();
      if (products) {
        naming = [{ key: 'products', ...products }];
        return;
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      return;
    }
  }
  await save({ on });
}
async function confirmNames(types: Naming[]): Promise<void> {
  const [named] = types;
  await save({ on: true, ...(named ? { products: { name: named.name, singular: named.singular } } : {}) });
  if (!problem) naming = null;
}
// Typed here, saved when a field is left; the panel is drawn again once the server has them.
// svelte-ignore state_referenced_locally
let transfer = $state({ ...settings.transfer });
// svelte-ignore state_referenced_locally
let methods = $state(
  settings.shipping.map((m) => ({ ...m, price: typedMoney(m.price), free: typedMoney(m.free), zones: Object.fromEntries(settings.zones.map((z) => [z.id, typedMoney(m.zones?.[z.id] ?? null)])) as Record<string, string> })),
);
const saveMethods = (): Promise<void> =>
  save({
    shipping: methods
      .filter((m) => m.name.trim())
      .map((m) => ({ ...m, price: moneyOf(m.price) ?? 0, free: moneyOf(m.free), zones: Object.fromEntries(Object.entries(m.zones).filter(([, v]) => v.trim()).map(([k, v]) => [k, moneyOf(v) ?? 0])) })) as ShippingMethod[],
  });
const addMethod = (): void => {
  methods = [...methods, { id: '', name: '', price: '', free: '', pickup: '', zones: {} }];
};
// Shipping zones (ADR 0134 d4): typed here, saved at once.
// svelte-ignore state_referenced_locally
let zones = $state<ShippingZone[]>(settings.zones.map((z) => ({ ...z, countries: [...z.countries] })));
const saveZones = (): Promise<void> => save({ zones: zones.filter((z) => z.name.trim() && (z.countries.length || z.rest)) });
const addZone = (): void => {
  zones = [...zones, { id: '', name: '', countries: [], rest: false }];
};
const removeZone = (at: number): void => {
  zones = zones.filter((_, i) => i !== at);
  void saveZones();
};
const addCountries = (at: number, codes: readonly string[]): void => {
  const zone = zones[at];
  if (!zone) return;
  zone.countries = [...new Set([...zone.countries, ...codes.filter(Boolean)])];
  void saveZones();
};
const dropCountry = (at: number, code: string): void => {
  const zone = zones[at];
  if (!zone) return;
  zone.countries = zone.countries.filter((c) => c !== code);
  void saveZones();
};
const nameOf = (code: string): string => countryName(code, adminLanguage());
const removeMethod = (at: number): void => {
  methods = methods.filter((_, i) => i !== at);
  void saveMethods();
};
// The seller, typed here and saved field by field (ADR 0122 d2).
// svelte-ignore state_referenced_locally
let seller = $state({ ...settings.seller });
const saveSeller = (key: keyof Seller): Promise<void> => save({ seller: { [key]: seller[key] } });
const countries = countriesFor(adminLanguage());
const missing = $derived(sellerMissing(settings.seller, settings.vat));
const hasApp = $derived(extensions.some((e) => e.enabled && e.asks?.invoices));
/** A text-message extension is on (ADR 0153 d2). */
const hasTexts = $derived(extensions.some((e) => e.enabled && e.asks?.texts));
// Currencies (ADR 0134 d1, d2): each with a rate frozen when it is added, changed only by "Use today's rate" or by typing one.
// svelte-ignore state_referenced_locally
let currencies = $state<(Omit<ShopCurrency, 'rate'> & { rate: string })[]>(settings.currencies.map((c) => ({ ...c, rate: String(c.rate) })));
let main = $state('');
let today = $state<Record<string, { rate: number; source: 'ecb' | 'bnr'; day: string }>>({});
/** Carts left behind (ADR 0135 d3): counted over the last 30 days, while they are reminded. */
let cartCounts = $state<{ left: number; reminded: number; back: number; mails: { sent: number; back: number }[] } | null>(null);
/** The series of e-mails (ADR 0153 d3), saved whole whenever one of them changes. */
const saveMails = (mails: CartMail[]): Promise<void> => save({ carts: { ...settings.carts, mails } });
const changeMail = (i: number, change: Partial<CartMail>): Promise<void> => saveMails(settings.carts.mails.map((m, j) => (j === i ? { ...m, ...change } : m)));
const addMail = (): Promise<void> => {
  const last = settings.carts.mails.at(-1)?.hours ?? 0;
  return saveMails([...settings.carts.mails, { hours: Math.min(CART_HOURS_MAX, Math.max(last * 3, last + 1)), coupon: '' }]);
};
$effect(() => {
  if (!settings.on || !settings.carts.on) return;
  api
    .shopCarts()
    .then((answer) => (cartCounts = answer))
    .catch(() => {});
});
$effect(() => {
  if (!settings.on) return;
  api
    .shopRates()
    .then((answer) => ((main = answer.main), (today = answer.today)))
    .catch(() => {});
});
/** What Google Shopping is offered (ADR 0165 d4), counted again when what it depends on here changes. */
let google = $state<GoogleReport | null>(null);
const googleOf = $derived(settings.on && settings.google ? JSON.stringify([settings.shipping, settings.zones, settings.seller.country, settings.currencies]) : '');
$effect(() => {
  if (!googleOf) return;
  api
    .shopGoogle()
    .then((answer) => (google = answer))
    .catch(() => {});
});
let copied = $state('');
async function copyFeed(href: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(href);
    copied = href;
  } catch {
    // The address stays there to be selected by hand.
  }
}
const saveCurrencies = (): Promise<void> =>
  save({ currencies: currencies.filter((c) => rateValue(c.rate) !== null).map((c) => ({ ...c, rate: rateValue(c.rate) as number })) });
const addCurrency = (code: string): void => {
  if (!code || currencies.some((c) => c.code === code)) return;
  const known = today[code];
  currencies = [...currencies, known ? { code, rate: String(known.rate), rounding: 'none', source: known.source, day: known.day } : { code, rate: '', rounding: 'none', source: 'typed', day: '' }];
  void saveCurrencies();
};
const useToday = (i: number): void => {
  const c = currencies[i];
  const known = c ? today[c.code] : undefined;
  if (!c || !known) return;
  currencies[i] = { ...c, rate: String(known.rate), source: known.source, day: known.day };
  void saveCurrencies();
};
const SOURCES = { ecb: 'ECB', bnr: 'BNR', typed: '' } as const;
const ROUNDING_WORDS: Record<Rounding, () => string> = { none: () => t.shop.roundingNone, whole: () => t.shop.roundingWhole, '99': () => t.shop.rounding99 };
/** What 100 of the main currency comes to, as an example beside each currency. */
const example = (c: { code: string; rate: string; rounding: Rounding }): string => {
  const rate = rateValue(c.rate);
  return rate === null ? '' : `100 ${main} → ${(convert(10000, { code: c.code, rate, rounding: c.rounding }) / 100).toFixed(2)} ${c.code}`;
};
const rates = (typed: string): number[] => typed.split(/[;,\s]+/).filter(Boolean).map((r) => Number(r.replace(',', '.')));
</script>

<h3>{t.shop.heading}</h3>
<p class="hint">{t.shop.intro}</p>
<label class="check">
  <input type="checkbox" checked={settings.on} onchange={(e) => turn(e.currentTarget.checked, e.currentTarget)} data-shop-on />
  <span>{t.shop.on}</span>
</label>
{#if naming}
  <TypeNaming heading={t.shop.nameProducts} hint={t.shop.nameProductsHint} confirm={t.shop.nameProductsConfirm} types={naming} onconfirm={(types) => void confirmNames(types)} oncancel={() => (naming = null)} />
{/if}
{#if !settings.on}
  <small>{t.shop.offHint}</small>
{:else}
  <small>{t.shop.onHint}</small>
  <label class="check">
    <input type="checkbox" checked={settings.vat} onchange={(e) => save({ vat: e.currentTarget.checked })} data-shop-vat />
    <span>{t.shop.vat}</span>
  </label>
  <small>{t.shop.vatHint}</small>
  {#if settings.vat}
    <label class="field">
      <span>{t.shop.rates}</span>
      <input type="text" value={settings.rates.join(', ')} onchange={(e) => save({ rates: rates(e.currentTarget.value) })} data-shop-rates />
      <small>{t.shop.ratesHint}</small>
    </label>
    <label class="check">
      <input type="checkbox" checked={settings.oss} onchange={(e) => save({ oss: e.currentTarget.checked })} data-shop-oss />
      <span>{t.shop.oss}</span>
    </label>
    <small>{t.shop.ossHint}</small>
    <label class="check">
      <input type="checkbox" checked={settings.reverse} onchange={(e) => save({ reverse: e.currentTarget.checked })} data-shop-reverse />
      <span>{t.shop.reverse}</span>
    </label>
    <small>{t.shop.reverseHint}</small>
    {#if (settings.oss || settings.reverse) && !inEu(settings.seller.country)}<p class="bad" data-shop-eu-seller>{t.shop.euSeller}</p>{/if}
  {/if}
  <h4>{t.shop.currencies}</h4>
  <small>{say(t.shop.currenciesHint, { main: main || '…' })}</small>
  {#each currencies as c, i (c.code)}
    <div class="currency" data-shop-currency={c.code}>
      <strong title={currencyName(c.code, adminLanguage())}>{c.code}</strong>
      <label class="field">
        <span>{say(t.shop.currencyRate, { main: main || '…', code: c.code })}</span>
        <input type="text" inputmode="decimal" bind:value={c.rate} onchange={() => { c.source = 'typed'; c.day = ''; void saveCurrencies(); }} data-shop-currency-rate />
        <small>{c.source === 'typed' ? (rateValue(c.rate) === null ? say(t.shop.currencyRateNone, { code: c.code }) : t.shop.currencyRateTyped) : say(t.shop.currencyRateFrom, { source: SOURCES[c.source], day: c.day })}{example(c) ? ` · ${example(c)}` : ''}</small>
      </label>
      <label class="field">
        <span>{t.shop.currencyRounding}</span>
        <select bind:value={c.rounding} onchange={saveCurrencies} data-shop-currency-rounding>
          {#each ROUNDINGS as r}<option value={r}>{ROUNDING_WORDS[r]()}</option>{/each}
        </select>
      </label>
      <button type="button" class="quiet" aria-label={say(t.shop.currencyRemove, { code: c.code })} onclick={() => { currencies = currencies.filter((_, j) => j !== i); void saveCurrencies(); }}>{t.shop.remove}</button>
      {#if today[c.code]}
        <div class="today">
          <button type="button" class="quiet" disabled={String(today[c.code]?.rate) === c.rate} onclick={() => useToday(i)} data-shop-currency-today>{t.shop.currencyToday}</button>
          <small>{say(t.shop.currencyTodayIs, { rate: today[c.code]?.rate ?? '', source: SOURCES[today[c.code]?.source ?? 'ecb'], day: today[c.code]?.day ?? '' })}</small>
        </div>
      {/if}
    </div>
  {/each}
  {#if currencies.length < MAX_CURRENCIES}
    <select aria-label={t.shop.currencyAdd} onchange={(e) => { addCurrency(e.currentTarget.value); e.currentTarget.value = ''; }} data-shop-currency-add>
      <option value="">{t.shop.currencyAdd}…</option>
      {#each allCurrencies().filter((code) => code !== main && !currencies.some((c) => c.code === code)) as code}<option value={code}>{code} · {currencyName(code, adminLanguage())}</option>{/each}
    </select>
  {/if}

  <h4>{t.shop.payments}</h4>
  <label class="check">
    <input type="checkbox" checked={transfer.on} onchange={(e) => { transfer.on = e.currentTarget.checked; void save({ transfer: { ...transfer } }); }} data-shop-transfer />
    <span>{t.shop.transfer}</span>
  </label>
  <small>{t.shop.transferHint}</small>
  <label class="field"><span>{t.shop.holder}</span><input type="text" maxlength="120" bind:value={transfer.holder} onchange={() => transfer.on && save({ transfer: { ...transfer } })} data-shop-holder /></label>
  <label class="field"><span>{t.shop.iban}</span><input type="text" maxlength="60" bind:value={transfer.iban} onchange={() => transfer.on && save({ transfer: { ...transfer } })} data-shop-iban /></label>
  <label class="field"><span>{t.shop.bank}</span><input type="text" maxlength="120" bind:value={transfer.bank} onchange={() => transfer.on && save({ transfer: { ...transfer } })} data-shop-bank /></label>
  <label class="check">
    <input type="checkbox" checked={settings.cod} onchange={(e) => save({ cod: e.currentTarget.checked })} data-shop-cod />
    <span>{t.shop.cod}</span>
  </label>
  <PlacedViews {extensions} place="settings.payments" level={4} {onopen} />

  <h4>{t.shop.shipping}</h4>
  <small>{t.shop.shippingHint}</small>
  {#each methods as m, i (i)}
    <div class="method" data-shop-method>
      <label class="field"><span>{t.shop.methodName}</span><input type="text" maxlength="80" bind:value={m.name} onchange={saveMethods} data-shop-method-name /></label>
      <label class="field"><span>{t.shop.methodPrice}</span><input type="text" inputmode="decimal" bind:value={m.price} onchange={saveMethods} data-shop-method-price /></label>
      <label class="field"><span>{t.shop.methodFree}</span><input type="text" inputmode="decimal" bind:value={m.free} onchange={saveMethods} data-shop-method-free /></label>
      <label class="field wide"><span>{t.shop.methodPickup}</span><input type="text" maxlength="300" bind:value={m.pickup} onchange={saveMethods} data-shop-method-pickup /></label>
      {#if settings.zones.length && !m.pickup}
        <fieldset class="wide zone-prices" data-shop-method-zones>
          <legend>{t.shop.zonePrices}</legend>
          {#each settings.zones as z (z.id)}
            <label class="field"><span>{z.name}</span><input type="text" inputmode="decimal" placeholder={m.price} bind:value={m.zones[z.id]} onchange={saveMethods} data-shop-method-zone={z.id} /></label>
          {/each}
          <small>{t.shop.zonePricesHint}</small>
        </fieldset>
      {/if}
      <button type="button" class="quiet" onclick={() => removeMethod(i)}>{t.shop.remove}</button>
    </div>
  {/each}
  <button type="button" onclick={addMethod} data-shop-add-method>{t.shop.addMethod}</button>
  <PlacedViews {extensions} place="settings.delivery" level={4} {onopen} />

  <h4>{t.shop.zones}</h4>
  <small>{t.shop.zonesHint}</small>
  {#each zones as z, i (i)}
    <div class="zone" data-shop-zone>
      <label class="field"><span>{t.shop.zoneName}</span><input type="text" maxlength="80" bind:value={z.name} onchange={saveZones} data-shop-zone-name /></label>
      {#if z.countries.length}
        <ul class="countries" aria-label={t.shop.zoneCountries}>
          {#each z.countries as code (code)}
            <li><span>{nameOf(code)}</span> <button type="button" class="quiet" aria-label={say(t.shop.zoneDrop, { country: nameOf(code) })} onclick={() => dropCountry(i, code)}>×</button></li>
          {/each}
        </ul>
      {/if}
      <div class="zone-add">
        <select aria-label={t.shop.zoneAdd} onchange={(e) => { addCountries(i, [e.currentTarget.value]); e.currentTarget.value = ''; }} data-shop-zone-add>
          <option value="">{t.shop.zoneAdd}…</option>
          {#each countries as c (c.code)}<option value={c.code} disabled={z.countries.includes(c.code)}>{c.name}</option>{/each}
        </select>
        <button type="button" class="quiet" onclick={() => addCountries(i, EU_COUNTRIES)} data-shop-zone-eu>{t.shop.zoneEu}</button>
      </div>
      <label class="check">
        <input type="checkbox" checked={z.rest} disabled={!z.rest && zones.some((o) => o.rest)} onchange={(e) => { z.rest = e.currentTarget.checked; void saveZones(); }} data-shop-zone-rest />
        <span>{t.shop.zoneRest}</span>
      </label>
      <button type="button" class="quiet" onclick={() => removeZone(i)}>{t.shop.remove}</button>
    </div>
  {/each}
  {#if zones.length < MAX_ZONES}<button type="button" onclick={addZone} data-shop-add-zone>{t.shop.addZone}</button>{/if}
  {#if !(settings.transfer.on || settings.cod) || !settings.shipping.length}<p class="bad" data-shop-no-way>{t.shop.noWay}</p>{/if}

  <label class="field">
    <span>{t.shop.terms}</span>
    <input type="text" value={settings.terms} placeholder="/terms/" onchange={(e) => save({ terms: e.currentTarget.value })} data-shop-terms />
    <small>{t.shop.termsHint}</small>
  </label>
  <label class="check">
    <input type="checkbox" checked={settings.account} onchange={(e) => save({ account: e.currentTarget.checked })} data-shop-account />
    <span>{t.shop.account}</span>
  </label>
  <small>{t.shop.accountHint}</small>
  <label class="check">
    <input type="checkbox" checked={settings.editors} onchange={(e) => save({ editors: e.currentTarget.checked })} data-shop-editors />
    <span>{t.shop.editors}</span>
  </label>
  <label class="field">
    <span>{t.shop.notify}</span>
    <input type="email" value={settings.notify} onchange={(e) => save({ notify: e.currentTarget.value })} data-shop-notify />
    <small>{t.shop.notifyHint}</small>
  </label>
  <h4>{t.shop.downloads}</h4>
  <small>{t.shop.downloadsHint}</small>
  <div class="pair">
    <label class="field">
      <span>{t.shop.downloadDays}</span>
      <input type="number" min="1" max="365" value={settings.downloads.days} onchange={(e) => save({ downloads: { ...settings.downloads, days: Number(e.currentTarget.value) } })} data-shop-download-days />
    </label>
    <label class="field">
      <span>{t.shop.downloadTimes}</span>
      <input type="number" min="1" max="100" value={settings.downloads.times} onchange={(e) => save({ downloads: { ...settings.downloads, times: Number(e.currentTarget.value) } })} data-shop-download-times />
    </label>
  </div>
  <h4>{t.shop.giftCards}</h4>
  <label class="field">
    <span>{t.shop.giftMonths}</span>
    <input type="number" min="0" max="120" value={settings.giftMonths} onchange={(e) => save({ giftMonths: Number(e.currentTarget.value) })} data-shop-gift-months />
    <small>{t.shop.giftMonthsHint}</small>
  </label>
  <h4>{t.shop.carts}</h4>
  <label class="check">
    <input type="checkbox" checked={settings.carts.on} onchange={(e) => save({ carts: { ...settings.carts, on: e.currentTarget.checked } })} data-shop-carts />
    <span>{t.shop.cartsOn}</span>
  </label>
  <small>{t.shop.cartsHint}</small>
  {#if settings.carts.on}
    <ol class="cart-mails" data-shop-cart-mails>
      {#each settings.carts.mails as mail, i (i)}
        <li data-shop-cart-mail={i}>
          <div class="pair">
            <label class="field">
              <span>{say(t.shop.cartsMail, { n: i + 1 })}: {t.shop.cartsHours}</span>
              <input type="number" min={i ? (settings.carts.mails[i - 1]?.hours ?? 0) + 1 : 1} max={CART_HOURS_MAX} value={mail.hours} onchange={(e) => changeMail(i, { hours: Number(e.currentTarget.value) })} data-shop-carts-hours />
            </label>
            <label class="field">
              <span>{t.shop.cartsCoupon}</span>
              <input type="text" maxlength="40" value={mail.coupon} onchange={(e) => changeMail(i, { coupon: e.currentTarget.value })} data-shop-carts-coupon />
            </label>
          </div>
          {#if cartCounts?.mails[i]}<small data-shop-cart-mail-counts>{say(t.shop.cartsMailCounts, { sent: cartCounts.mails[i]?.sent ?? 0, back: cartCounts.mails[i]?.back ?? 0 })}</small>{/if}
          {#if settings.carts.mails.length > 1}<button type="button" class="quiet" onclick={() => saveMails(settings.carts.mails.filter((_, j) => j !== i))} data-shop-cart-mail-remove>{say(t.shop.cartsMailRemove, { n: i + 1 })}</button>{/if}
        </li>
      {/each}
    </ol>
    {#if settings.carts.mails.length < CART_MAILS_MAX && (settings.carts.mails.at(-1)?.hours ?? 0) < CART_HOURS_MAX}<button type="button" onclick={addMail} data-shop-cart-mail-add>{t.shop.cartsMailAdd}</button>{/if}
    <small>{t.shop.cartsCouponHint}</small>
    {#if cartCounts}<p data-shop-carts-counts>{say(t.shop.cartsCounts, { left: cartCounts.left, reminded: cartCounts.reminded, back: cartCounts.back })}</p>{/if}
  {/if}
  <h4>{t.shop.stockMails}</h4>
  <label class="check">
    <input type="checkbox" checked={settings.stockMails.low} onchange={(e) => save({ stockMails: { ...settings.stockMails, low: e.currentTarget.checked } })} data-shop-stock-low />
    <span>{t.shop.stockLow}</span>
  </label>
  {#if settings.stockMails.low}
    <label class="field">
      <span>{t.shop.stockUnder}</span>
      <input type="number" min="0" max="100000" value={settings.stockMails.under} onchange={(e) => save({ stockMails: { ...settings.stockMails, under: Number(e.currentTarget.value) } })} data-shop-stock-under />
      <small>{t.shop.stockUnderHint}</small>
    </label>
  {/if}
  <label class="check">
    <input type="checkbox" checked={settings.stockMails.back} onchange={(e) => save({ stockMails: { ...settings.stockMails, back: e.currentTarget.checked } })} data-shop-stock-back />
    <span>{t.shop.stockBack}</span>
  </label>
  <small>{t.shop.stockBackHint}</small>
  <h4>{t.shop.wishlist}</h4>
  <label class="check">
    <input type="checkbox" checked={settings.wishlist} onchange={(e) => save({ wishlist: e.currentTarget.checked })} data-shop-wishlist />
    <span>{t.shop.wishlist}</span>
  </label>
  <small>{t.shop.wishlistHint}</small>
  <label class="check">
    <input type="checkbox" checked={settings.reviewMail.on} onchange={(e) => save({ reviewMail: { ...settings.reviewMail, on: e.currentTarget.checked } })} data-shop-review-mail />
    <span>{t.shop.reviewMail}</span>
  </label>
  <small>{t.shop.reviewMailHint}</small>
  {#if settings.reviewMail.on}
    <label class="field">
      <span>{t.shop.reviewDays}</span>
      <input type="number" min="1" max="90" value={settings.reviewMail.days} onchange={(e) => save({ reviewMail: { ...settings.reviewMail, days: Number(e.currentTarget.value) } })} data-shop-review-days />
    </label>
  {/if}
  <!-- Google Shopping (ADR 0165): the addresses Google reads, the steps there, and what is left out. -->
  <h4>{t.shop.google}</h4>
  <label class="check">
    <input type="checkbox" checked={settings.google} onchange={(e) => save({ google: e.currentTarget.checked })} data-shop-google />
    <span>{t.shop.googleOn}</span>
  </label>
  <small>{t.shop.googleHint}</small>
  {#if settings.google && google}
    <div class="google" data-shop-google-report>
      {#if google.noAddress}<p class="bad" data-shop-google-no-address>{t.shop.googleNoAddress}</p>{/if}
      <p data-shop-google-offered>{say(t.shop.googleOffered, { count: google.offered, out: google.outAll })}</p>
      {#if google.outAll}
        <details data-shop-google-out>
          <summary>{t.shop.googleOut}</summary>
          <ul>
            {#each google.out as one (`${one.type}/${one.slug}`)}<li>{one.title}: {t.shop.googleWhy[one.why]}</li>{/each}
            {#if google.outAll > google.out.length}<li>{say(t.shop.googleMore, { count: google.outAll - google.out.length })}</li>{/if}
          </ul>
        </details>
      {/if}
      {#each google.feeds as feed (feed.href)}
        <div class="feed">
          <label class="field"><span>{say(t.shop.googleFeed, { language: languageName(feed.language), currency: feed.currency })}</span><input type="text" readonly value={feed.href} onfocus={(e) => e.currentTarget.select()} data-shop-google-feed={feed.language} /></label>
          <button type="button" class="quiet" onclick={() => void copyFeed(feed.href)}>{copied === feed.href ? t.shop.googleCopied : t.shop.googleCopy}</button>
        </div>
      {/each}
      {#if google.feeds.length}
        <ol><li>{t.shop.googleSteps.account}</li><li>{t.shop.googleSteps.file}</li><li>{t.shop.googleSteps.daily}</li></ol>
        <p><a href="https://merchants.google.com/" target="_blank" rel="noopener noreferrer">{t.shop.googleOpen}</a></p>
      {/if}
      {#if google.noDelivery}<p class="bad" data-shop-google-no-delivery>{t.shop.googleNoDelivery}</p>{/if}
    </div>
  {/if}
  <h4>{t.shop.texts}</h4>
  <small>{hasTexts ? t.shop.textsHint : t.shop.textsNone}</small>
  {#each [['paid', t.shop.textPaid], ['sent', t.shop.textSent], ['ready', t.shop.textReady], ['owner', t.shop.textOwner]] as const as [key, label] (key)}
    <label class="check">
      <input type="checkbox" checked={settings.texts[key]} disabled={!hasTexts && !settings.texts[key]} onchange={(e) => save({ texts: { ...settings.texts, [key]: e.currentTarget.checked } })} data-shop-text={key} />
      <span>{label}</span>
    </label>
  {/each}
  <h4>{t.shop.invoices}</h4>
  <label class="field">
    <span>{t.shop.maker}</span>
    <select value={settings.maker} onchange={(e) => save({ maker: e.currentTarget.value as ShopSettings['maker'] })} data-shop-maker>
      {#each INVOICE_MAKERS as m (m)}<option value={m}>{t.shop.makers[m]}</option>{/each}
    </select>
    <small>{settings.maker === 'uhlaka' ? t.shop.makerUhlaka : t.shop.makerApp}</small>
    {#if settings.maker === 'app' && !hasApp}<small class="bad" data-shop-no-app>{t.shop.makerNoApp}</small>{/if}
  </label>
  <label class="field">
    <span>{t.shop.invoices}</span>
    <select value={settings.invoices} onchange={(e) => save({ invoices: e.currentTarget.value as ShopSettings['invoices'] })} data-shop-invoices>
      {#each INVOICES_WHEN as w (w)}<option value={w}>{t.shop.invoicesWhen[w]}</option>{/each}
    </select>
    <small>{t.shop.invoicesHint}</small>
  </label>
  {#if settings.maker === 'uhlaka'}
    <div class="seller" data-shop-seller>
      <h4>{t.shop.seller}</h4>
      <small>{t.shop.sellerHint}</small>
      {#if missing.length}<p class="bad" data-shop-seller-missing>{say(t.shop.sellerMissing, { fields: missing.map((k) => t.shop.sellerFields[k]).join(', ') })}</p>{/if}
      {#each ['name', 'street', 'town', 'region', 'postcode'] as const as key (key)}
        <label class="field"><span>{t.shop.sellerFields[key]}</span><input type="text" maxlength="200" bind:value={seller[key]} onchange={() => saveSeller(key)} data-seller={key} /></label>
      {/each}
      <label class="field">
        <span>{t.shop.sellerFields.country}</span>
        <select bind:value={seller.country} onchange={() => saveSeller('country')} data-seller="country">
          <option value="">—</option>
          {#each countries as c (c.code)}<option value={c.code}>{c.name}</option>{/each}
        </select>
      </label>
      <label class="field"><span>{t.shop.sellerFields.vatId}</span><input type="text" maxlength="40" bind:value={seller.vatId} onchange={() => saveSeller('vatId')} data-seller="vatId" /><small>{t.shop.vatIdHint}</small></label>
      {#each ['registration', 'email', 'phone', 'iban', 'bank'] as const as key (key)}
        <label class="field"><span>{t.shop.sellerFields[key]}</span><input type={key === 'email' ? 'email' : 'text'} maxlength="254" bind:value={seller[key]} onchange={() => saveSeller(key)} data-seller={key} /></label>
      {/each}
      <label class="field wide"><span>{t.shop.sellerFields.footer}</span><textarea rows="3" maxlength="600" bind:value={seller.footer} onchange={() => saveSeller('footer')} data-seller="footer"></textarea><small>{t.shop.footerHint}</small></label>
      <h4>{t.shop.numbering}</h4>
      <small>{say(t.shop.numberingHint, { example: invoiceNumber(settings.seller.series, settings.seller.next, settings.seller.digits) })}</small>
      <div class="numbering">
        <label class="field"><span>{t.shop.sellerFields.series}</span><input type="text" maxlength="12" bind:value={seller.series} onchange={() => saveSeller('series')} data-seller="series" /></label>
        <label class="field"><span>{t.shop.sellerFields.next}</span><input type="number" min="1" bind:value={seller.next} onchange={() => saveSeller('next')} data-seller="next" /></label>
        <label class="field"><span>{t.shop.sellerFields.digits}</span><input type="number" min="1" max="9" bind:value={seller.digits} onchange={() => saveSeller('digits')} data-seller="digits" /></label>
        <label class="field"><span>{t.shop.sellerFields.dueDays}</span><input type="number" min="0" max="365" bind:value={seller.dueDays} onchange={() => saveSeller('dueDays')} data-seller="dueDays" /></label>
      </div>
      <label class="field"><span>{t.shop.sellerFields.creditSeries}</span><input type="text" maxlength="12" bind:value={seller.creditSeries} onchange={() => saveSeller('creditSeries')} data-seller="creditSeries" /><small>{t.shop.creditSeriesHint}</small></label>
    </div>
  {/if}
  <PlacedViews {extensions} place="settings.invoices" level={4} {onopen} />
  <small>{t.shop.staticHint}</small>
{/if}
{#if problem}<p class="bad" role="alert">{problem}</p>{/if}

<style>
  h3 { margin: var(--sp-4) 0 var(--sp-2); font-size: var(--size-m); }
  h4 { margin: var(--sp-3) 0 var(--sp-1); font-size: var(--size-s); }
  .method { display: grid; grid-template-columns: 1fr 1fr; gap: 0 var(--sp-2); border-top: 1px solid var(--outline-variant); padding-top: var(--sp-1); margin-top: var(--sp-2); }
  .method .wide { grid-column: 1 / -1; }
  .zone-prices { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: 0 var(--sp-2); border: 0; padding: 0; margin: var(--sp-2) 0 0; }
  .cart-mails { display: grid; gap: var(--sp-2); padding-left: var(--sp-3); margin: var(--sp-2) 0; }
  .zone-prices legend { font-size: var(--size-s); padding: 0; }
  .zone-prices small { grid-column: 1 / -1; }
  .currency { display: grid; grid-template-columns: 3.5rem minmax(0, 1fr) minmax(0, 12rem) auto; gap: var(--sp-2); align-items: end; border-top: 1px solid var(--outline-variant); padding-top: var(--sp-1); margin-top: var(--sp-2); }
  .currency strong, .currency > button { align-self: center; }
  .currency .today { grid-column: 2 / -1; display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
  .zone { border-top: 1px solid var(--outline-variant); padding-top: var(--sp-1); margin-top: var(--sp-2); }
  .countries { display: flex; flex-wrap: wrap; gap: var(--sp-1); list-style: none; padding: 0; margin: var(--sp-2) 0 0; }
  .countries li { display: inline-flex; align-items: center; gap: 0.25rem; background: var(--surface-high); border-radius: 999px; padding: 0 0 0 var(--sp-2); font-size: var(--size-s); }
  .zone-add { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; margin-top: var(--sp-2); }
  .numbering { display: grid; grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr)); gap: 0 var(--sp-2); }
  .google { display: grid; gap: var(--sp-2); }
  .google p, .google ol, .google ul { margin: 0; }
  .google .feed { display: flex; gap: var(--sp-2); align-items: end; }
  .google .feed .field { flex: 1; min-width: 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0 var(--sp-2); }
  textarea { font: inherit; }
  .field { display: grid; gap: 0.15rem; font-size: var(--size-s); margin-top: var(--sp-2); }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-1); }
  .check span { margin: 0; }
  p { font-size: var(--size-m); }
  .bad { color: var(--error); }
</style>
