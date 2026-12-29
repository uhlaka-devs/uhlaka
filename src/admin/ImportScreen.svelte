<script lang="ts">
/**
 * Bringing in a WordPress site from the admin (ADR 0012), or a content file
 * another Uhlaka site made (ADR 0057 d2), or a list of products as a CSV
 * (ADR 0158), or a site read by its address (ADR 0161). What is brought is
 * read first and nothing
 * is written: the owner sees what would come over and what would not,
 * chooses, and only then starts it.
 */
import { onMount } from 'svelte';
import { api, type ImportPreview, type ImportProgress } from './api.ts';
import { say, t } from './messages.ts';

/** What the import brought over, in as many sentences as it needs. */
function summary(r: { pages: number; posts: number; entries: number; drafts: number; images: number; documents?: number; categories?: number; versions?: number; filled?: number; redirects: number; menu: boolean; products?: number; coupons?: number; reviews?: number; changed?: number }): string {
  // A package of a documents plugin (ADR 0169 d11) brings documents only.
  if (r.categories !== undefined)
    return [
      say(t.imp.packageSummary, { count: r.documents ?? 0 }),
      say(t.imp.packageCategories, { count: r.categories }),
      r.versions ? say(t.imp.packageVersions, { count: r.versions }) : '',
      r.filled ? say(t.imp.packageFilled, { count: r.filled }) : '',
      r.redirects ? say(t.imp.summaryRedirects, { count: r.redirects }) : '',
    ]
      .filter(Boolean)
      .join(' ');
  // A list of products (ADR 0158) brings nothing else.
  if (r.changed !== undefined) return [say(t.imp.csvSummary, { count: r.products ?? 0 }), say(t.imp.csvSummaryChanged, { count: r.changed })].join(' ');
  return [
    r.products || r.coupons || r.reviews ? say(t.imp.summaryShop, { products: r.products ?? 0, coupons: r.coupons ?? 0, reviews: r.reviews ?? 0 }) : '',
    say(t.imp.summary, { pages: r.pages, posts: r.posts, drafts: r.drafts, images: r.images }),
    r.entries ? say(t.imp.summaryEntries, { count: r.entries }) : '',
    r.documents ? say(t.imp.summaryDocuments, { count: r.documents }) : '',
    r.menu ? t.imp.summaryMenu : '',
    r.redirects ? say(t.imp.summaryRedirects, { count: r.redirects }) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

let { ondone }: { /** The site changed: read it again. */ ondone: () => Promise<void> } = $props();

let file = $state.raw<File | null>(null);
let preview = $state.raw<ImportPreview | null>(null);
let chosen = $state<string[]>([]);
let sections = $state<string[]>([]);
/** Where each ticked kind or category goes (ADR 0150): '' a new type, else one of the site's types, by its id. */
let onto = $state<Record<string, string>>({});
/** A list as the server reads it: `name`, or `name:type` for one going into a type the site has. */
const withOnto = (list: string[], prefix: string): string[] => list.map((name) => (onto[`${prefix}:${name}`] ? `${name}:${onto[`${prefix}:${name}`]}` : name));
let images = $state(true);
let settings = $state(false);
/** A WooCommerce shop comes (ADR 0136), with what the owner says of it. */
let shop = $state(true);
let currency = $state('');
let prices = $state<'with' | 'without'>('with');
let weight = $state<'kg' | 'g' | 'lb' | 'oz'>('kg');
const shopChoice = (): { currency: string; prices: 'with' | 'without'; weight: 'kg' | 'g' | 'lb' | 'oz' } | null => (shop ? { currency: currency.trim().toUpperCase(), prices, weight } : null);
/** What a list of products changes of those already here (ADR 0158 d3): nothing until ticked. */
let newPrices = $state(false);
let newStock = $state(false);
let progress = $state.raw<ImportProgress>({ status: 'idle' });
let busy = $state(false);
let problem = $state('');
/** A site read by its address (ADR 0161). */
let address = $state('');
let mine = $state(false);
/** The plan already offered with its settings ticked, so that a choice made since is kept. */
let offered = false;
let fileInput: HTMLInputElement | undefined = $state();

const attempt = async (work: () => Promise<void>): Promise<void> => {
  problem = '';
  busy = true;
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  busy = false;
};

const read = (): Promise<void> =>
  attempt(async () => {
    if (file) preview = await api.importPlan(file, withOnto(chosen, 'type'), withOnto(sections, 'category'), shopChoice());
    const selling = preview?.csv ?? preview?.woo;
    if (selling && !currency) currency = selling.currency;
  });

function choose(event: Event): void {
  file = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
  preview = null;
  chosen = [];
  sections = [];
  onto = {};
  shop = true;
  currency = '';
  newPrices = false;
  newStock = false;
  progress = { status: 'idle' };
  void read();
}

function toggle(type: string, on: boolean): void {
  chosen = on ? [...chosen, type] : chosen.filter((name) => name !== type);
  void read();
}

function place(key: string, type: string): void {
  onto = { ...onto, [key]: type };
  void read();
}

function section(nicename: string, on: boolean): void {
  sections = on ? [...sections, nicename] : sections.filter((name) => name !== nicename);
  void read();
}

async function watch(): Promise<void> {
  while (progress.status === 'running' || progress.status === 'reading') {
    await new Promise((resolve) => setTimeout(resolve, 700));
    progress = await api.importProgress();
  }
  if (progress.status === 'read') {
    preview = progress.preview;
    // A site with nothing of its own takes the old one's name and menu unless told otherwise.
    if (preview.blank && !offered) settings = true;
    offered = true;
  }
  if (progress.status === 'done') await ondone();
}

const readAddress = (event: Event): Promise<void> => {
  event.preventDefault();
  return attempt(async () => {
    file = null;
    preview = null;
    progress = await api.importSite(address, mine);
    await watch();
  });
};

const run = (): Promise<void> =>
  attempt(async () => {
    if (preview?.kind === 'address') {
      progress = await api.importSiteRun({ images, settings });
      await watch();
      return;
    }
    if (!file) return;
    const answers = { currency: currency.trim().toUpperCase(), prices, weight };
    progress = preview?.csv
      ? await api.importProducts(file, answers, { images, update: [...(newPrices ? ['prices'] : []), ...(newStock ? ['stock'] : [])] })
      : await api.importRun(file, { types: withOnto(chosen, 'type'), categories: withOnto(sections, 'category'), images, settings, shop: shopChoice() });
    await watch();
  });

/** The plugin for the old WordPress site, saved by the browser (ADR 0169 d11). */
const takeExporter = (): Promise<void> =>
  attempt(async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await api.wordpressExporter());
    link.download = 'uhlaka-documents-export.zip';
    link.click();
    URL.revokeObjectURL(link.href);
  });

function again(): void {
  void api.importForget();
  file = null;
  preview = null;
  progress = { status: 'idle' };
  if (fileInput) fileInput.value = '';
}

// An import started before this screen was left is still running, or has finished.
onMount(() =>
  void attempt(async () => {
    progress = await api.importProgress();
    await watch();
  }),
);
</script>

{#snippet into(key: string, name: string)}
  <!-- A new type, or one the site has already (ADR 0150). -->
  <label class="onto">{say(t.imp.onto, { name })}
    <select value={onto[key] ?? ''} onchange={(e) => place(key, e.currentTarget.value)} disabled={busy} data-import-into={key}>
      <option value="">{t.imp.ontoNew}</option>
      {#each preview?.into ?? [] as type (type.id)}<option value={type.id}>{type.name}</option>{/each}
    </select>
  </label>
{/snippet}

{#snippet questions(now: string)}
  <!-- What a file of products does not say (ADR 0136 d3). -->
  <div class="shop">
    <label>{t.imp.shopCurrency} <input type="text" bind:value={currency} maxlength="3" size="4" autocomplete="off" disabled={busy} data-import-currency /></label>
    <p class="hint">{say(t.imp.shopCurrencyHint, { currency: now })}</p>
    <label>{t.imp.shopPrices}
      <select bind:value={prices} disabled={busy} data-import-prices>
        <option value="with">{t.imp.shopWith}</option>
        <option value="without">{t.imp.shopWithout}</option>
      </select>
    </label>
    <label>{t.imp.shopWeight}
      <select bind:value={weight} disabled={busy} data-import-weight>
        <option value="kg">kg</option>
        <option value="g">g</option>
        <option value="lb">lb</option>
        <option value="oz">oz</option>
      </select>
    </label>
  </div>
{/snippet}

<section class="screen" data-list="import">
  <header>
    <h1>{t.imp.heading}</h1>
  </header>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  <input type="file" accept=".xml,text/xml,application/xml,.json,application/json,.csv,.tsv,text/csv,.zip,application/zip" bind:this={fileInput} onchange={choose} hidden data-import-file />

  {#if progress.status === 'reading'}
    <p role="status" data-import-reading>{say(t.imp.addressReading, { done: progress.done, total: progress.total })}</p>
    <progress value={progress.done} max={progress.total} aria-label={t.imp.addressRead}></progress>
    <p class="hint">{t.imp.addressReadingHint}</p>
    <button type="button" onclick={again}>{t.imp.addressStop}</button>
  {:else if progress.status === 'running'}
    <p data-import-running>{progress.total ? say(t.imp.copying, { done: progress.done, total: progress.total }) : t.imp.writing}</p>
    {#if progress.total}<progress value={progress.done} max={progress.total}></progress>{/if}
    <p class="hint">{t.imp.stay}</p>
  {:else if progress.status === 'done'}
    {const report = $derived(progress.report)}
    <div class="card" data-import-done>
      <h2>{t.imp.done}</h2>
      <p>{summary(report)}</p>
      {#if report.notes.length}
        <h3>{t.imp.notes}</h3>
        <ul class="notes">
          {#each report.notes as note}<li>{note}</li>{/each}
        </ul>
      {/if}
      <button type="button" onclick={again}>{t.imp.another}</button>
    </div>
  {:else}
    {#if progress.status === 'failed'}<p class="bad" role="alert">{say(t.imp.failed, { reason: progress.error })}</p>{/if}
    {#if preview?.kind === 'address'}
      <p><button type="button" onclick={again} disabled={busy} data-import-other-site>{t.imp.addressOther}</button></p>
    {:else}
    <h2>{t.imp.fileHeading}</h2>
    <p class="intro">{t.imp.intro}</p>
    <p class="intro">{t.imp.introContent}</p>
    <p class="intro">{t.imp.introCsv}</p>
    <p class="intro">{t.imp.introPackage} <button type="button" class="link" onclick={takeExporter} disabled={busy} data-import-exporter>{t.imp.exporter}</button></p>
    <p><button type="button" class={preview ? '' : 'primary'} onclick={() => fileInput?.click()} disabled={busy} data-import-choose>{file ? t.imp.other : t.imp.choose}</button> {#if file}<span class="quiet">{file.name}</span>{/if}</p>
    {#if file && !preview && busy}<p class="hint">{t.imp.reading}</p>{/if}
    {#if !file}
      <h2 class="second">{t.imp.addressHeading}</h2>
      <p class="intro">{t.imp.addressIntro}</p>
      <form class="address" onsubmit={readAddress}>
        <label>{t.imp.address} <input type="text" inputmode="url" autocomplete="off" placeholder="https://www.example.com" bind:value={address} required disabled={busy} data-import-address /></label>
        <label class="check"><input type="checkbox" bind:checked={mine} required disabled={busy} data-import-mine /> {t.imp.addressMine}</label>
        <button type="submit" class="primary" disabled={busy || !mine || !address.trim()} data-import-read>{t.imp.addressRead}</button>
      </form>
    {/if}
    {/if}
    {#if preview?.library}
      {const library = $derived(preview.library)}
      <div class="card" data-import-preview data-import-package>
        <h2>{say(t.imp.packageFound, { name: preview.site.name })}</h2>
        {#if preview.site.url}<p class="quiet">{preview.site.url}</p>{/if}
        <ul class="counts">
          <li><strong>{library.categories}</strong> {t.imp.packageCategoryCount}</li>
          <li><strong data-import-package-documents>{library.documents}</strong> {t.imp.documents}</li>
        </ul>
        <p class="hint">{t.imp.packageHint}</p>
        {#if preview.notes.length}
          <h3>{t.imp.notes}</h3>
          <ul class="notes">
            {#each preview.notes as note}<li>{note}</li>{/each}
          </ul>
        {/if}
        <button type="button" class="primary" onclick={run} disabled={busy || !library.documents} data-import-run>{t.imp.run}</button>
      </div>
    {:else if preview?.csv}
      {const csv = $derived(preview.csv)}
      <div class="card" data-import-preview data-import-csv>
        <h2>{t.imp.csvFound}</h2>
        <ul class="counts">
          <li><strong data-import-new>{csv.products}</strong> {t.imp.csvNew}</li>
          <li><strong data-import-here>{csv.here}</strong> {t.imp.csvHere}</li>
          <li><strong>{preview.images}</strong> {t.imp.images}</li>
        </ul>
        {#if csv.products}<p class="hint">{say(t.imp.csvInto, { type: csv.type })}{csv.on ? '' : ` ${t.imp.shopTurnsOn}`}</p>{/if}
        {#if csv.products || csv.here}
          {@render questions(csv.currency)}
          {#if csv.here}
            <h3>{t.imp.csvHereHeading}</h3>
            <p class="hint">{t.imp.csvHereHint}</p>
            {#if csv.prices}<label class="check"><input type="checkbox" bind:checked={newPrices} disabled={busy} data-import-new-prices /> {t.imp.csvPrices}</label>{/if}
            {#if csv.stock}
              <label class="check"><input type="checkbox" bind:checked={newStock} disabled={busy} data-import-new-stock /> {t.imp.csvStock}</label>
              <p class="hint">{t.imp.csvStockHint}</p>
            {/if}
          {/if}
          {#if preview.images}
            <label class="check"><input type="checkbox" bind:checked={images} data-import-images /> {t.imp.csvImages}</label>
          {/if}
        {/if}
        {#if preview.notes.length}
          <h3>{t.imp.notes}</h3>
          <ul class="notes">
            {#each preview.notes as note}<li>{note}</li>{/each}
          </ul>
        {/if}
        <button type="button" class="primary" onclick={run} disabled={busy || !(csv.products || newPrices || newStock)} data-import-run>{t.imp.run}</button>
      </div>
    {:else if preview}
      <div class="card" data-import-preview>
        <h2>{say(t.imp.found, { name: preview.site.name })}</h2>
        {#if preview.site.url}<p class="quiet">{preview.site.url}</p>{/if}
        <ul class="counts">
          <li><strong>{preview.pages}</strong> {t.imp.pages}</li>
          <li><strong>{preview.posts}</strong> {t.imp.posts}</li>
          {#each preview.types as type (type.id)}<li><strong>{type.count}</strong> {type.name}</li>{/each}
          {#if preview.kind === 'uhlaka'}
            <li><strong>{preview.sections ?? 0}</strong> {t.imp.sectionCount}</li>
            <li><strong>{preview.forms ?? 0}</strong> {t.imp.formCount}</li>
          {/if}
          <li><strong>{preview.images}</strong> {preview.kind === 'uhlaka' ? t.imp.files : t.imp.images}</li>
          {#if preview.documents}<li><strong>{preview.documents}</strong> {t.imp.documents}</li>{/if}
          <li><strong>{preview.redirects}</strong> {t.imp.redirects}</li>
        </ul>

        {#if preview.woo}
          {const woo = $derived(preview.woo)}
          <h3>{t.imp.shop}</h3>
          <label class="check"><input type="checkbox" bind:checked={shop} onchange={() => void read()} disabled={busy} data-import-shop /> {say(t.imp.shopBring, { products: woo.products, coupons: woo.coupons, reviews: woo.reviews })}</label>
          <p class="hint">{say(t.imp.shopInto, { type: woo.type })}{woo.on ? '' : ` ${t.imp.shopTurnsOn}`}</p>
          {#if shop}
            {@render questions(woo.currency)}
          {/if}
        {/if}

        {#if preview.others.length || chosen.length}
          <h3>{t.imp.others}</h3>
          <p class="hint">{t.imp.othersHint}</p>
          {#each [...chosen.map((type) => ({ type, count: preview?.types.find((p) => p.id === type)?.count ?? 0 })), ...preview.others.filter((o) => !chosen.includes(o.type))] as other (other.type)}
            <label class="check"><input type="checkbox" checked={chosen.includes(other.type)} onchange={(e) => toggle(other.type, e.currentTarget.checked)} disabled={busy} data-import-type={other.type} /> {other.type} <span class="quiet">({say(t.ctypes.entries, { count: other.count })})</span></label>
            {#if chosen.includes(other.type) && preview.into?.length}{@render into(`type:${other.type}`, other.type)}{/if}
          {/each}
        {/if}

        {#if preview.categories.length}
          <h3>{t.imp.sections}</h3>
          <p class="hint">{t.imp.sectionsHint}</p>
          {#each preview.categories as category (category.nicename)}
            <label class="check"><input type="checkbox" checked={sections.includes(category.nicename)} onchange={(e) => section(category.nicename, e.currentTarget.checked)} disabled={busy} data-import-category={category.nicename} /> {category.name} <span class="quiet">({say(t.imp.postCount, { count: category.count })})</span></label>
            {#if sections.includes(category.nicename) && preview.into?.length}{@render into(`category:${category.nicename}`, category.name)}{/if}
          {/each}
        {/if}

        {#if preview.kind !== 'uhlaka' || preview.menu}<h3>{t.imp.choices}</h3>{/if}
        {#if preview.kind === 'uhlaka'}
          {#if preview.menu}
            <label class="check"><input type="checkbox" bind:checked={settings} data-import-settings /> {t.imp.settingsContent}</label>
            <p class="hint">{t.imp.settingsContentHint}</p>
          {/if}
        {:else}
          <label class="check"><input type="checkbox" bind:checked={images} data-import-images /> {preview.documents ? t.imp.copyFiles : t.imp.copyImages}</label>
          <p class="hint">{preview.documents ? t.imp.copyFilesHint : t.imp.copyImagesHint}</p>
          <label class="check"><input type="checkbox" bind:checked={settings} data-import-settings /> {t.imp.settings}</label>
          <p class="hint">{preview.menu ? t.imp.settingsHint : t.imp.settingsNoMenu}</p>
        {/if}

        {#if preview.notes.length}
          <h3>{t.imp.notes}</h3>
          <ul class="notes">
            {#each preview.notes as note}<li>{note}</li>{/each}
          </ul>
        {/if}
        <p class="hint">{t.imp.safe}</p>
        <button type="button" class="primary" onclick={run} disabled={busy} data-import-run>{t.imp.run}</button>
      </div>
    {/if}
  {/if}
</section>

<style>
  header { margin-bottom: var(--sp-4); }
  h1 { margin: 0; font-size: var(--size-2xl); }
  h2 { margin: 0 0 var(--sp-1); font-size: var(--size-l); }
  h3 { margin: var(--sp-5) 0 var(--sp-1); font-size: var(--size-l); }
  .intro { max-width: 46rem; }
  h2.second { margin-top: var(--sp-6); }
  .address { display: grid; gap: var(--sp-2); justify-items: start; max-width: 46rem; }
  .address input[type='text'] { display: block; width: min(30rem, 100%); margin-top: var(--sp-1); }
  .card { max-width: 46rem; padding: var(--sp-5) var(--sp-6); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .counts { list-style: none; margin: var(--sp-3) 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-6); }
  .counts strong { font-size: var(--size-xl); }
  .notes { margin: 0; padding-inline-start: var(--sp-5); display: grid; gap: var(--sp-2); white-space: pre-line; }
  .shop { display: grid; gap: var(--sp-2); margin-top: var(--sp-3); }
  .shop label { display: grid; gap: var(--sp-1); justify-items: start; }
  .shop input { width: 6rem; text-transform: uppercase; }
  .shop select { width: auto; max-width: 100%; }
  .shop .hint { margin: 0; }
  .onto { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); margin: var(--sp-1) 0 0 var(--sp-6); }
  .onto select { width: auto; max-width: 100%; }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-2); }
  .quiet { color: var(--on-surface-variant); }
  progress { width: min(100%, 30rem); }
  button.primary { margin-top: var(--sp-4); }
</style>
