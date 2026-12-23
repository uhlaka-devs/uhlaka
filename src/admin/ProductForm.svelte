<script lang="ts">
/**
 * What the shop adds to an entry of a type that sells (ADR 0065 d2): its
 * price, sale price, code, weight, VAT rate and variants, written and published with
 * the entry; and its stock, which is not content and is saved at once. A
 * product only downloaded or used sends nothing, and gives its buyers files
 * (ADR 0126 d2, d3): uploaded to the shop, never to the library.
 */
import { combinations, convertPrice, type CurrencyPrice, emptyProduct, priceOf, type ShopCurrency, MAX_PRODUCT_FILES, moneyOf, type Product, type ProductFile, type ProductOption, type ProductVariant, type ShopSettings, typedMoney, typedWeight, weightOf, gtinOf, PRODUCT_CONDITIONS, MAX_PRODUCT_OPTIONS } from '../core/index.ts';
import { api } from './api.ts';
import { say, t } from './messages.ts';

let { product, shop, kind, slug, onchange }: { product: Product | undefined; shop: ShopSettings; kind: string; slug: string; onchange: (product: Product) => void } = $props();
const p = $derived(product ?? emptyProduct());
const keys = $derived(combinations(p.options));
const set = (patch: Partial<Product>): void => onchange({ ...p, ...patch });
/** A sum as typed: kept as typed only once it reads as a sum; an empty one is no sum. */
const money = (typed: string): number | null => moneyOf(typed.trim());
/** A weight as typed, in kilograms; an empty one is none. */
const kilos = (typed: string): number | null => weightOf(typed.trim());
const setOption = (i: number, patch: Partial<ProductOption>): void => set({ options: p.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
const variant = (key: string): ProductVariant => p.variants[key] ?? { price: null, sale: null, sku: '', weight: null };
const setVariant = (key: string, patch: Partial<ProductVariant>): void => set({ variants: { ...p.variants, [key]: { ...variant(key), ...patch } } });

/** The barcodes typed that are not ones, by combination: said, and not kept (ADR 0165 d3). */
let badCodes = $state<Record<string, boolean>>({});
function setGtin(key: string, typed: string): void {
  const gtin = gtinOf(typed) || undefined;
  badCodes = { ...badCodes, [key]: !!typed.trim() && !gtin };
  if (badCodes[key]) return;
  if (key) setVariant(key, { gtin });
  else set({ gtin });
}

/**
 * Prices in the shop's other currencies (ADR 0134 d1): the owner's own, by
 * code, on the product or on one combination. An empty one is the main price
 * converted at the shop's rate, shown as the placeholder.
 */
const ownIn = (key: string, code: string): CurrencyPrice | undefined => (key ? p.variants[key]?.prices?.[code] : p.prices?.[code]);
const convertedIn = (key: string, c: ShopCurrency): CurrencyPrice => convertPrice(priceOf(p, key), c);
function setIn(key: string, code: string, patch: Partial<CurrencyPrice>): void {
  const now = { price: null, sale: null, ...ownIn(key, code), ...patch };
  const others = { ...(key ? variant(key).prices : p.prices) };
  if (now.price === null && now.sale === null) delete others[code];
  else others[code] = now;
  const prices = Object.keys(others).length ? others : undefined;
  if (key) setVariant(key, { prices });
  else set({ prices });
}

/**
 * A sale's start or end as typed (ADR 0151 d1, ADR 0154 d2): a day, and an
 * hour if the owner gives one, in their own time zone; kept as the day, or
 * as the minute in UTC with the zone it was chosen in.
 */
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const pad = (n: number): string => String(n).padStart(2, '0');
function saleParts(kept: string | undefined): { day: string; hour: string } {
  if (!kept) return { day: '', hour: '' };
  if (kept.length === 10) return { day: kept, hour: '' };
  const at = new Date(kept);
  return { day: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, hour: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}
function setSale(which: 'saleFrom' | 'saleUntil', part: 'day' | 'hour', typed: string): void {
  const now = { ...saleParts(p[which]), [part]: typed };
  const value = !now.day ? undefined : now.hour ? `${new Date(`${now.day}T${now.hour}`).toISOString().slice(0, 16)}Z` : now.day;
  const other = which === 'saleFrom' ? p.saleUntil : p.saleFrom;
  const timed = (value?.length ?? 0) > 10 || (other?.length ?? 0) > 10;
  set({ [which]: value, saleZone: timed ? zone : undefined });
}
const saleFrom = $derived(saleParts(p.saleFrom));
const saleUntil = $derived(saleParts(p.saleUntil));

/** What is left, by combination ('' for the product itself), as the server keeps it. */
let stock = $state<Record<string, string>>({});
let problem = $state('');
let saved = $state(false);
/**
 * The boxes the owner typed in since the stock was last read or saved: an
 * answer that comes after they typed does not put the old number back, or
 * Save would send it (a product meant to sell out stayed in stock).
 */
let typed = new Set<string>();
/** The server's numbers, with what the owner typed and has not saved kept over them. */
const keptOver = (answer: Record<string, number>): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, String(v)])),
  ...Object.fromEntries([...typed].filter((k) => k in stock).map((k) => [k, stock[k] as string])),
});
/** Read when the product is counted or another is opened; not again at each change of the product. */
const counted = $derived(p.counted);
/** The product the stock was last read for: another one opened starts with nothing typed. */
let readFor = '';
$effect(() => {
  if (!counted || !slug) return;
  if (readFor !== `${kind}/${slug}`) {
    readFor = `${kind}/${slug}`;
    typed = new Set();
  }
  api
    .stock(kind, slug)
    .then((answer) => ((stock = keptOver(answer.stock)), (waiting = answer.waiting ?? {})))
    .catch(() => (stock = keptOver({})));
});
const typeStock = (key: string, value: string): void => {
  typed.add(key);
  stock = { ...stock, [key]: value };
  saved = false;
};
/** How many buyers wait to hear each combination is back (ADR 0135 d4). */
let waiting = $state<Record<string, number>>({});
/** The files the product gives (ADR 0126 d2): each uploaded at once, kept with the entry when it is saved. */
let uploading = $state(false);
const setFile = (i: number, patch: Partial<ProductFile>): void => set({ files: p.files.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
async function addFiles(list: FileList | null): Promise<void> {
  if (!list?.length) return;
  uploading = true;
  try {
    let files = [...p.files];
    for (const file of [...list].slice(0, MAX_PRODUCT_FILES - files.length)) {
      const { file: kept } = await api.shopFile(file, file.name);
      if (!files.some((f) => f.id === kept.id)) files = [...files, { ...kept, variant: '' }];
    }
    set({ files });
    problem = '';
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    uploading = false;
  }
}
const sizeText = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

async function saveStock(): Promise<void> {
  try {
    const given = Object.fromEntries((keys.length ? keys : ['']).map((k) => [k, stock[k]?.trim() ? Number(stock[k]) : null]));
    const sent = { ...stock };
    const answer = await api.setStock(kind, slug, given);
    // What was typed while it was saved stays typed; the rest is as the server keeps it.
    typed = new Set([...typed].filter((k) => stock[k] !== sent[k]));
    stock = keptOver(answer.stock);
    problem = '';
    saved = true;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
</script>

<fieldset class="product" data-product-form>
  <legend>{t.shop.product}</legend>
  <div class="two">
    <label class="field"><span>{t.shop.price}</span><input type="text" inputmode="decimal" value={typedMoney(p.price)} onchange={(e) => set({ price: money(e.currentTarget.value) })} data-product-price /></label>
    <label class="field"><span>{t.shop.sale}</span><input type="text" inputmode="decimal" value={typedMoney(p.sale)} onchange={(e) => set({ sale: money(e.currentTarget.value) })} data-product-sale /></label>
  </div>
  <small>{t.shop.saleHint}</small>
  <!-- A sale planned (ADR 0151 d1): its days, the last included. -->
  <div class="two wrap">
    <label class="field"><span>{t.shop.saleFrom}</span><input type="date" value={saleFrom.day} onchange={(e) => setSale('saleFrom', 'day', e.currentTarget.value)} data-product-sale-from /></label>
    <label class="field"><span>{t.shop.saleFromHour}</span><input type="time" value={saleFrom.hour} disabled={!saleFrom.day} onchange={(e) => setSale('saleFrom', 'hour', e.currentTarget.value)} data-product-sale-from-hour /></label>
    <label class="field"><span>{t.shop.saleUntil}</span><input type="date" min={saleFrom.day || undefined} value={saleUntil.day} onchange={(e) => setSale('saleUntil', 'day', e.currentTarget.value)} data-product-sale-until /></label>
    <label class="field"><span>{t.shop.saleUntilHour}</span><input type="time" value={saleUntil.hour} disabled={!saleUntil.day} onchange={(e) => setSale('saleUntil', 'hour', e.currentTarget.value)} data-product-sale-until-hour /></label>
  </div>
  <small>{t.shop.saleDaysHint}</small>
  {#each shop.currencies as c (c.code)}
    <fieldset class="in-currency" data-product-currency={c.code}>
      <legend>{say(t.shop.pricesIn, { code: c.code })}</legend>
      {#each keys.length ? keys : [''] as key (key)}
        <div class="two" data-product-currency-row={key}>
          {#if key}<span class="key">{key}</span>{/if}
          <label class="field"><span>{t.shop.price}</span><input type="text" inputmode="decimal" placeholder={typedMoney(convertedIn(key, c).price)} value={typedMoney(ownIn(key, c.code)?.price ?? null)} onchange={(e) => setIn(key, c.code, { price: money(e.currentTarget.value) })} data-product-currency-price /></label>
          <label class="field"><span>{t.shop.sale}</span><input type="text" inputmode="decimal" placeholder={typedMoney(convertedIn(key, c).sale)} value={typedMoney(ownIn(key, c.code)?.sale ?? null)} onchange={(e) => setIn(key, c.code, { sale: money(e.currentTarget.value) })} data-product-currency-sale /></label>
        </div>
      {/each}
      <small>{t.shop.pricesInHint}</small>
    </fieldset>
  {/each}
  <div class="two">
    <label class="field"><span>{t.shop.sku}</span><input type="text" maxlength="60" value={p.sku} onchange={(e) => set({ sku: e.currentTarget.value })} data-product-sku /></label>
    {#if shop.vat}
      <label class="field">
        <span>{t.shop.vatRate}</span>
        <select value={p.vat === null ? '' : String(p.vat)} onchange={(e) => set({ vat: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} data-product-vat>
          <option value="">{say(t.shop.vatFirst, { rate: shop.rates[0] ?? 0 })}</option>
          {#each shop.rates as rate}<option value={String(rate)}>{rate}%</option>{/each}
        </select>
      </label>
    {/if}
  </div>
  <!-- What Google Shopping and search engines ask of a product (ADR 0165 d3). -->
  <div class="two wrap">
    {#if !keys.length}<label class="field"><span>{t.shop.gtin}</span><input type="text" inputmode="numeric" maxlength="40" value={p.gtin ?? ''} aria-invalid={badCodes[''] ? 'true' : undefined} onchange={(e) => setGtin('', e.currentTarget.value)} data-product-gtin /></label>{/if}
    <label class="field"><span>{t.shop.brand}</span><input type="text" maxlength="70" value={p.brand ?? ''} onchange={(e) => set({ brand: e.currentTarget.value.trim() || undefined })} data-product-brand /></label>
    <label class="field">
      <span>{t.shop.condition}</span>
      <select value={p.condition ?? ''} onchange={(e) => set({ condition: (e.currentTarget.value || undefined) as Product['condition'] })} data-product-condition>
        <option value="">{t.shop.conditions.new}</option>
        {#each PRODUCT_CONDITIONS as c (c)}<option value={c}>{t.shop.conditions[c]}</option>{/each}
      </select>
    </label>
  </div>
  <small>{t.shop.gtinHint}</small>
  {#if Object.values(badCodes).some(Boolean)}<p class="bad" role="alert" data-product-gtin-bad>{t.shop.gtinBad}</p>{/if}
  {#if shop.google}<label class="check"><input type="checkbox" checked={p.notOnGoogle === true} onchange={(e) => set({ notOnGoogle: e.currentTarget.checked ? true : undefined })} data-product-not-on-google /><span>{t.shop.notOnGoogle}</span></label>{/if}
  <label class="field"><span>{t.shop.weight}</span><input type="text" inputmode="decimal" value={typedWeight(p.weight)} onchange={(e) => set({ weight: kilos(e.currentTarget.value) })} data-product-weight /></label>
  <small>{t.shop.weightHint}</small>
  <label class="check"><input type="checkbox" checked={p.giftCard === true} onchange={(e) => set(e.currentTarget.checked ? { giftCard: true, delivered: false, files: [] } : { giftCard: undefined, giftOwn: undefined, delivered: true })} data-product-gift-card /><span>{t.shop.giftCard}</span></label>
  {#if p.giftCard}
    <small>{t.shop.giftCardHint}</small>
    <label class="check"><input type="checkbox" checked={!!p.giftOwn} onchange={(e) => set({ giftOwn: e.currentTarget.checked ? { min: 1000, max: 50000 } : undefined })} data-product-gift-own /><span>{t.shop.giftOwn}</span></label>
    {#if p.giftOwn}
      <div class="two">
        <label class="field"><span>{t.shop.giftMin}</span><input type="text" inputmode="decimal" value={typedMoney(p.giftOwn.min)} onchange={(e) => set({ giftOwn: { min: money(e.currentTarget.value) ?? 100, max: p.giftOwn?.max ?? 0 } })} data-product-gift-min /></label>
        <label class="field"><span>{t.shop.giftMax}</span><input type="text" inputmode="decimal" value={typedMoney(p.giftOwn.max)} onchange={(e) => set({ giftOwn: { min: p.giftOwn?.min ?? 100, max: money(e.currentTarget.value) ?? 0 } })} data-product-gift-max /></label>
      </div>
    {/if}
  {:else}
    <label class="check"><input type="checkbox" checked={!p.delivered} onchange={(e) => set({ delivered: !e.currentTarget.checked })} data-product-not-delivered /><span>{t.shop.delivered}</span></label>
    {#if !p.delivered}<small>{t.shop.deliveredHint}</small>{/if}
  {/if}

  <h4>{t.shop.options}</h4>
  <small>{t.shop.optionsHint}</small>
  {#each p.options as option, i (i)}
    <div class="two" data-product-option>
      <input type="text" maxlength="40" value={option.name} placeholder={t.shop.optionName} aria-label={t.shop.optionName} onchange={(e) => setOption(i, { name: e.currentTarget.value })} />
      <input type="text" value={option.values.join(', ')} placeholder={t.shop.optionValues} aria-label={t.shop.optionValues} onchange={(e) => setOption(i, { values: e.currentTarget.value.split(',').map((v) => v.trim()).filter(Boolean) })} />
      <button type="button" class="quiet" aria-label={t.actions.delete} onclick={() => set({ options: p.options.filter((_, j) => j !== i) })}>×</button>
    </div>
  {/each}
  {#if p.options.length < MAX_PRODUCT_OPTIONS}
    <button type="button" class="quiet" onclick={() => set({ options: [...p.options, { name: '', values: [] }] })} data-product-add-option>{t.shop.addOption}</button>
  {/if}

  <label class="check"><input type="checkbox" checked={p.counted} onchange={(e) => set({ counted: e.currentTarget.checked })} data-product-counted /><span>{t.shop.counted}</span></label>

  {#if keys.length}
    <table class="variants">
      <thead><tr><th>{t.shop.combination}</th><th>{t.shop.price}</th><th>{t.shop.sale}</th><th>{t.shop.sku}</th><th>{t.shop.gtin}</th><th>{t.shop.weight}</th>{#if p.counted}<th>{t.shop.stock}</th>{/if}</tr></thead>
      <tbody>
        {#each keys as key (key)}
          <tr data-product-variant={key}>
            <td>{key}</td>
            <td><input type="text" inputmode="decimal" aria-label={`${key}: ${t.shop.price}`} placeholder={t.shop.sameAsProduct} value={typedMoney(variant(key).price)} onchange={(e) => setVariant(key, { price: money(e.currentTarget.value) })} /></td>
            <td><input type="text" inputmode="decimal" aria-label={`${key}: ${t.shop.sale}`} value={typedMoney(variant(key).sale)} onchange={(e) => setVariant(key, { sale: money(e.currentTarget.value) })} /></td>
            <td><input type="text" maxlength="60" aria-label={`${key}: ${t.shop.sku}`} placeholder={p.sku} value={variant(key).sku} onchange={(e) => setVariant(key, { sku: e.currentTarget.value })} /></td>
            <td><input type="text" inputmode="numeric" maxlength="40" aria-label={`${key}: ${t.shop.gtin}`} aria-invalid={badCodes[key] ? 'true' : undefined} value={variant(key).gtin ?? ''} onchange={(e) => setGtin(key, e.currentTarget.value)} data-product-gtin={key} /></td>
            <td><input type="text" inputmode="decimal" aria-label={`${key}: ${t.shop.weight}`} placeholder={typedWeight(p.weight)} value={typedWeight(variant(key).weight)} onchange={(e) => setVariant(key, { weight: kilos(e.currentTarget.value) })} /></td>
            {#if p.counted}<td><input type="number" min={p.backorders ? undefined : 0} aria-label={`${key}: ${t.shop.stock}`} value={stock[key] ?? ''} oninput={(e) => typeStock(key, e.currentTarget.value)} data-product-stock={key} />{#if waiting[key]}<small data-product-waiting={key}>{say(t.shop.waiting, { count: waiting[key] })}</small>{/if}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  {:else if p.counted}
    <label class="field"><span>{t.shop.stock}</span><input type="number" min={p.backorders ? undefined : 0} value={stock[''] ?? ''} oninput={(e) => typeStock('', e.currentTarget.value)} data-product-stock="" />{#if waiting['']}<small data-product-waiting="">{say(t.shop.waiting, { count: waiting[''] })}</small>{/if}</label>
  {/if}
  {#if p.counted}
    <!-- Its own low-stock number (ADR 0135 d4). -->
    <!-- Backorders (ADR 0151 d2). -->
    <label class="check"><input type="checkbox" checked={p.backorders === true} onchange={(e) => set({ backorders: e.currentTarget.checked ? true : undefined })} data-product-backorders /><span>{t.shop.backorders}</span></label>
    {#if p.backorders}<small>{t.shop.backordersHint}</small>{/if}
    <label class="field"><span>{t.shop.lowStock}</span><input type="number" min="0" max="100000" value={p.lowStock ?? ''} onchange={(e) => set({ lowStock: e.currentTarget.value.trim() === '' ? undefined : Number(e.currentTarget.value) })} data-product-low-stock /><small>{t.shop.lowStockHint}</small></label>
    <div class="row">
      <button type="button" onclick={saveStock} data-product-save-stock>{t.shop.stockSave}</button>
      <small>{saved ? '✓ ' : ''}{t.shop.stockSaved}</small>
    </div>
  {/if}

  <h4>{t.shop.files}</h4>
  <small>{say(t.shop.filesHint, { days: shop.downloads.days, times: shop.downloads.times })}</small>
  {#each p.files as file, i (file.id)}
    <div class="two" data-product-file={file.id}>
      <input type="text" maxlength="120" value={file.label} aria-label={t.shop.fileName} title={t.shop.fileName} onchange={(e) => setFile(i, { label: e.currentTarget.value.trim() || file.label })} />
      {#if keys.length}
        <select value={file.variant} aria-label={t.shop.fileFor} onchange={(e) => setFile(i, { variant: e.currentTarget.value })}>
          <option value="">{t.shop.fileForAll}</option>
          {#each keys as key (key)}<option value={key}>{key}</option>{/each}
        </select>
      {/if}
      <small class="size">{sizeText(file.size)}</small>
      <button type="button" class="quiet" aria-label={t.shop.fileRemove} title={t.shop.fileRemove} onclick={() => set({ files: p.files.filter((_, j) => j !== i) })}>×</button>
    </div>
  {/each}
  {#if p.files.length < MAX_PRODUCT_FILES}
    <label class="upload">
      <input type="file" multiple disabled={uploading} onchange={(e) => { void addFiles(e.currentTarget.files); e.currentTarget.value = ''; }} data-product-add-file />
      <span>{uploading ? t.shop.fileUploading : t.shop.fileAdd}</span>
    </label>
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</fieldset>

<style>
  .product { min-width: 0; border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); padding: var(--sp-2); margin: var(--sp-3) 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-1); }
  legend { font-weight: 600; font-size: var(--size-m); padding: 0 var(--sp-1); }
  h4 { margin: var(--sp-2) 0 0; font-size: var(--size-s); }
  .field { display: grid; gap: 0.15rem; font-size: var(--size-s); }
  .two { display: flex; gap: var(--sp-2); align-items: end; }
  .two > * { flex: 1; min-width: 0; }
  .two > button { flex: none; }
  .two.wrap { flex-wrap: wrap; }
  .two.wrap > * { flex: 1 1 10.5rem; }
  .check { display: flex; align-items: center; gap: var(--sp-2); }
  .check span { margin: 0; }
  .variants { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: var(--size-xs); }
  .variants td:first-child { overflow-wrap: anywhere; }
  .variants th { text-align: left; font-weight: 600; overflow-wrap: anywhere; }
  .variants input { width: 100%; min-width: 0; box-sizing: border-box; }
  .two input, .two select { width: 100%; box-sizing: border-box; }
  .in-currency { border: 0; padding: 0; margin: 0; display: grid; gap: var(--sp-1); }
  .in-currency legend { font-size: var(--size-s); font-weight: 600; padding: 0; }
  .in-currency .key { flex: 0 0 8rem !important; font-size: var(--size-xs); overflow-wrap: anywhere; align-self: center; }
  .row { display: flex; gap: var(--sp-2); align-items: center; }
  .bad { color: var(--error); }
  .size { flex: none !important; color: var(--on-surface-variant); }
  .upload { display: inline-flex; align-items: center; gap: var(--sp-1); font-size: var(--size-s); }
</style>
