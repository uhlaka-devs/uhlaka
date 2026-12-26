<script lang="ts">
/**
 * Templates (ADR 0088): how each content type the site has looks, its list
 * and each of its entries, and what the page for a missing address and the
 * search results show besides their own words. A type says what an entry
 * holds; its template, here, says how it is drawn.
 *
 * Each tab starts with its ready-made templates (ADR 0090): one click copies
 * a named set of the tab's choices into the type; the choices stay below,
 * under "Or set it yourself".
 */
import ListFilter from './ListFilter.svelte';
import {
  applyReadyEntry,
  applyReadyList,
  CARD_PARTS,
  type CardPart,
  type ContentType,
  contentTypes,
  ENTRY_COVERS,
  TRAIT_PART_PLACES,
  ENTRY_EXTRAS,
  LIST_LOOKS,
  READY_ENTRIES,
  READY_LAYOUTS,
  READY_LISTS,
  type BroughtReady,
  type ReadyEntry,
  type ReadyList,
  readyEntryOf,
  readyListOf,
  SITE_PAGES,
  type SitePage,
  STANDARD,
  type Site,
  type SiteStyle,
  slugify,
} from '../core/index.ts';
import type { SectionInfo } from './api.ts';
import { layoutName } from './layouts.ts';
import { t } from './messages.ts';
import { trySiteStyle } from './siteStyleEdit.ts';

let {
  site,
  siteStyle,
  sections = [],
  shop = false,
  accounts = false,
  type = $bindable(''),
  custom = {},
  categories = {},
  brought = [],
  onsite,
  onsitestyle,
  onpage,
  onsitepage,
  ontype,
  tab = $bindable('list'),
}: {
  site: Site;
  siteStyle: SiteStyle;
  sections?: SectionInfo[];
  /** Whether the shop is on: a selling type's products' look is then offered (ADR 0085 d8). */
  shop?: boolean;
  /** Whether visitor accounts are on: My account is then a page of the site (ADR 0089 d5). */
  accounts?: boolean;
  /** The type whose template is open; '' for the first. */
  type?: string;
  /** Which types have a page of their own (ADR 0015), and which of their categories (`<type>@<category>`, ADR 0152 d4). */
  custom?: Record<string, { custom: boolean }>;
  /** The categories each type's entries are in, for a category's own page (ADR 0152 d4). */
  categories?: Record<string, string[]>;
  /** The ready-made templates the extensions that are on bring for their types (ADR 0090 d5). */
  brought?: BroughtReady[];
  onsite: (site: Site) => void;
  onsitestyle: (siteStyle: SiteStyle) => void;
  /** Opens a type's own page in the builder. */
  onpage: (id: string) => void;
  /** Opens a page of the site the program draws in the builder (ADR 0089 d5). */
  onsitepage: (id: SitePage) => void;
  /** Another type was chosen. */
  ontype?: (id: string) => void;
  /** The open tab: on The list, the canvas shows the type's list (ADR 0007); on The entry, one of its entries. */
  tab?: 'list' | 'entry';
} = $props();

const types = $derived(contentTypes(site));
const kind = $derived(types.find((ty) => ty.id === type) ?? types[0]);
/** The category typed for a page of its own (ADR 0152 d4). */
let category = $state('');
/** The open type's categories that have a page of their own, by address. */
const categoryPages = $derived(kind ? Object.keys(custom).filter((id) => id.startsWith(`${kind.id}@`)).map((id) => id.slice(kind.id.length + 1)) : []);
/** A category's name as its entries write it, from its address. */
const categoryName = (slug: string): string => (kind ? (categories[kind.id] ?? []).find((c) => slugify(c) === slug) : undefined) ?? slug;
let problem = $state('');

/** The ready-made template the open type's choices were last set from, by tab, while the panel is open: "Yours, started from …" (ADR 0090 d2). */
let started = $state<Record<string, string>>({});
/** What a click on a ready-made template replaced, for Undo; null once anything else changes. */
let undo = $state<{ before: ContentType; name: string } | null>(null);
/** What an extension brings for the open type, after the program's (ADR 0090 d5). */
const extra = $derived(kind?.trait ? brought.find((b) => b.trait === kind.trait) : undefined);
const inUse = $derived(kind ? (tab === 'list' ? readyListOf(kind, extra?.list) : readyEntryOf(kind, extra?.entry))?.id : undefined);
/** The program's small picture closest to an extension's ready-made template: by its list's look, or where its entry's picture sits. */
const LOOK_DRAWN: Record<string, string> = { magazine: 'magazine', grid: 'gallery', cards: 'boxes', side: 'beside', titles: 'titles', sections: 'sections' };
const COVER_DRAWN: Record<string, string> = { behind: 'cover', above: 'showcase', none: 'plain' };
const drawnAs = (ready: ReadyList | ReadyEntry): string => ('list' in ready ? LOOK_DRAWN[ready.list.look ?? ''] ?? 'classic' : COVER_DRAWN[ready.entry.cover ?? ''] ?? 'reading');
/** A ready-made template's name: the program's in the admin's words, an extension's as it brought it. */
const nameOf = (id: string): string => t.templates.ready.names[id] ?? [...(extra?.list ?? []), ...(extra?.entry ?? [])].find((r) => r.id === id)?.name ?? id;
const startedFrom = $derived(kind ? started[`${kind.id}/${tab}`] : undefined);

const save = (next: ContentType): void => onsite({ ...site, types: site.types.map((ty) => (ty.id === next.id ? next : ty)) });
function applyReady(ready: ReadyList | ReadyEntry): void {
  if (!kind) return;
  const next = 'list' in ready ? applyReadyList(kind, ready) : applyReadyEntry(kind, ready);
  undo = { before: kind, name: nameOf(ready.id) };
  started = { ...started, [`${kind.id}/${tab}`]: ready.id };
  save(next);
}
function undoReady(): void {
  if (!undo) return;
  save(undo.before);
  undo = null;
}

/** The open type, changed, saved with the site. */
function change(mutate: (draft: ContentType) => void): void {
  if (!kind) return;
  undo = null;
  const next: ContentType = { ...kind, list: { ...(kind.list ?? {}) }, entry: { ...(kind.entry ?? {}) } };
  mutate(next);
  if (next.list && !Object.keys(next.list).length) delete next.list;
  if (next.entry && !Object.keys(next.entry).length) delete next.entry;
  save(next);
}
const list = $derived(kind?.list ?? {});
const setLook = (name: string): void =>
  change((d) => {
    if (name === LIST_LOOKS[0]) delete d.list?.look;
    else if (d.list) d.list.look = name as NonNullable<ContentType['list']>['look'];
  });
const setShown = (part: CardPart, shown: boolean): void =>
  change((d) => {
    const hide = CARD_PARTS.filter((p) => (p === part ? !shown : (d.list?.hide ?? []).includes(p)));
    if (!d.list) return;
    if (hide.length) d.list.hide = hide;
    else delete d.list.hide;
  });
const setFlag = (key: 'excerpt' | 'more', on: boolean): void =>
  change((d) => {
    if (!d.list) return;
    if (!on) delete d.list[key];
    else if (key === 'excerpt') d.list.excerpt = 'short';
    else d.list.more = true;
  });
const setCover = (name: string): void =>
  change((d) => {
    if (name === ENTRY_COVERS[0]) delete d.entry?.cover;
    else if (d.entry) d.entry.cover = name as NonNullable<ContentType['entry']>['cover'];
  });
/** One extra of an entry (ADR 0085 d7): kept only while it differs from before (the author's box on, the rest off). */
const setExtra = (key: (typeof ENTRY_EXTRAS)[number], on: boolean): void =>
  change((d) => {
    const entry = d.entry as Record<string, unknown>;
    if (key === 'author') {
      if (on) delete entry.author;
      else entry.author = false;
    } else if (on) entry[key] = true;
    else delete entry[key];
  });
const setAfter = (slug: string): void =>
  change((d) => {
    if (!d.entry) return;
    if (slug) d.entry.section = slug;
    else delete d.entry.section;
  });
/** Where a part a trait adds sits on the default page (ADR 0089 step 4). */
const setPartPlace = (id: string, place: string): void =>
  change((d) => {
    d.parts = (d.parts ?? []).map((p) => (p.id === id ? { ...p, place: TRAIT_PART_PLACES.find((x) => x === place) ?? p.place } : p));
  });
const setLayout = (id: string): void =>
  change((d) => {
    if (id === STANDARD) delete d.layout;
    else d.layout = id;
  });
const setShop = (key: 'badge' | 'zoom' | 'bar', on: boolean): void => {
  const tried = trySiteStyle(
    siteStyle,
    (d) => {
      if (on) d.layout.shop[key] = true;
      else delete d.layout.shop[key];
    },
    t.style.invalid,
  );
  problem = tried.problem;
  if (tried.siteStyle) onsitestyle(tried.siteStyle);
};
/** A section's slug, or none: the site's own choice. */
const setSection = (key: 'notFound' | 'searchSection', slug: string): void => {
  const next: Site = { ...site };
  if (slug) next[key] = slug;
  else delete next[key];
  onsite(next);
};
const sells = $derived(shop && kind?.sells === true);
/** The pages the program draws that this site has (ADR 0089 d5): the shop's while it is on, My account while visitor accounts are, and the closed page (ADR 0139) always. */
const ownPages = $derived(SITE_PAGES.filter((id) => (id === 'closed' ? true : id === 'account' ? accounts : shop)));
</script>

<p class="hint">{t.templates.intro}</p>
{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
{#if !kind}
  <p class="hint" data-templates-none>{t.templates.none}</p>
{:else}
  <label class="field">
    <span>{t.templates.type}</span>
    <select value={kind.id} onchange={(e) => ((type = e.currentTarget.value), ontype?.(type))} data-template-type>
      {#each types as ty (ty.id)}<option value={ty.id}>{ty.name}</option>{/each}
    </select>
  </label>
  <div class="tabs" role="tablist">
    {#each ['list', 'entry'] as const as name (name)}
      <button type="button" role="tab" aria-selected={tab === name} onclick={() => (tab = name)} data-template-tab={name}>{t.templates.tabs[name]}</button>
    {/each}
  </div>
  {@render readyMade(tab === 'list' ? READY_LISTS : READY_ENTRIES)}
  {#if tab === 'list'}
    <fieldset class="field" data-list-look>
      <legend>{t.templates.list}</legend>
      <div class="choices">
        {#each LIST_LOOKS as name (name)}
          <label class={['choice', { on: (list.look ?? LIST_LOOKS[0]) === name }]}>
            <input type="radio" name="list-look" value={name} checked={(list.look ?? LIST_LOOKS[0]) === name} onchange={() => setLook(name)} data-list={name} />
            <span class="pic {name}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            <span>{t.templates.looks[name]}</span>
          </label>
        {/each}
      </div>
    </fieldset>
    <fieldset class="field">
      <legend>{t.templates.shows}</legend>
      {#each CARD_PARTS as part (part)}
        <label class="check">
          <input type="checkbox" checked={!(list.hide ?? []).includes(part)} onchange={(e) => setShown(part, e.currentTarget.checked)} data-card-part={part} />
          <span>{t.templates.parts[part]}</span>
        </label>
      {/each}
      <label class="check">
        <input type="checkbox" checked={list.excerpt === 'short'} onchange={(e) => setFlag('excerpt', e.currentTarget.checked)} data-list-short />
        <span>{t.templates.short}</span>
      </label>
      <label class="check">
        <input type="checkbox" checked={list.more === true} onchange={(e) => setFlag('more', e.currentTarget.checked)} data-list-more />
        <span>{t.templates.more}</span>
      </label>
    </fieldset>
    {#if kind}
      <!-- Only some entries on the list, ordered by a field (ADR 0109 d3); each keeps its own page. -->
      <div class="field" data-type-list-filter>
        <ListFilter
          fields={kind.fields}
          where={list.where ?? []}
          order={list.order?.field ?? ''}
          desc={list.order?.desc === true}
          onchange={(next) =>
            change((d) => {
              if (!d.list) return;
              if (next.where.length) d.list.where = next.where;
              else delete d.list.where;
              if (next.order) d.list.order = { field: next.order, ...(next.desc ? { desc: true as const } : {}) };
              else delete d.list.order;
            })}
        />
      </div>
    {/if}
    {#if sells}
      <h3>{t.templates.shop}</h3>
      <label class="check">
        <input type="checkbox" checked={siteStyle.layout.shop.badge === true} onchange={(e) => setShop('badge', e.currentTarget.checked)} data-shop-look="badge" />
        <span>{t.templates.shopLooks.badge}</span>
      </label>
    {/if}
  {:else}
    {#if custom[kind.id]?.custom}<p class="hint" data-template-custom>{t.templates.ownPageCustom}</p>{/if}
    <label class="field">
      <span>{t.templates.cover}</span>
      <select value={kind.entry?.cover ?? ENTRY_COVERS[0]} onchange={(e) => setCover(e.currentTarget.value)} data-entry-cover>
        {#each ENTRY_COVERS as name (name)}<option value={name}>{t.templates.covers[name]}</option>{/each}
      </select>
    </label>
    <fieldset class="field" data-type-entry>
      <legend>{t.templates.entryShows}</legend>
      {#each ENTRY_EXTRAS as key (key)}
        <label class="check"><input type="checkbox" checked={key === 'author' ? kind.entry?.author !== false : kind.entry?.[key] === true} onchange={(e) => setExtra(key, e.currentTarget.checked)} data-type-extra={key} /><span>{t.templates.extras[key]}</span></label>
      {/each}
    </fieldset>
    {#if sections.length || kind.entry?.section}
      <label class="field">
        <span>{t.templates.afterSection}</span>
        <select value={kind.entry?.section ?? ''} onchange={(e) => setAfter(e.currentTarget.value)} data-type-section>
          <option value="">{t.templates.noSection}</option>
          {#each sections as section (section.slug)}<option value={section.slug}>{section.title}</option>{/each}
        </select>
      </label>
    {/if}
    {#each kind.parts ?? [] as part (part.id)}
      <label class="field">
        <span>{part.label}</span>
        <select value={part.place} onchange={(e) => setPartPlace(part.id, e.currentTarget.value)} data-type-part={part.id}>
          {#each TRAIT_PART_PLACES as place (place)}<option value={place}>{t.templates.partPlaces[place]}</option>{/each}
        </select>
      </label>
    {/each}
    <label class="field">
      <span>{t.templates.layout}</span>
      <select value={kind.layout ?? STANDARD} onchange={(e) => setLayout(e.currentTarget.value)} data-type-layout>
        {#each site.layouts ?? READY_LAYOUTS as layout (layout.id)}<option value={layout.id}>{layoutName(layout)}</option>{/each}
      </select>
    </label>
    {#if sells}
      <h3>{t.templates.shop}</h3>
      {#each ['zoom', 'bar'] as const as key (key)}
        <label class="check">
          <input type="checkbox" checked={siteStyle.layout.shop[key] === true} onchange={(e) => setShop(key, e.currentTarget.checked)} data-shop-look={key} />
          <span>{t.templates.shopLooks[key]}</span>
        </label>
      {/each}
    {/if}
    <h3>{t.templates.ownPage}</h3>
    <p class="hint">{t.templates.ownPageHint}</p>
    <button type="button" onclick={() => onpage(kind.id)} data-design={kind.id}>{t.templates.ownPageOpen}</button>
    {#if kind.categories}
      <!-- A different page for the entries of one category (ADR 0152 d4). -->
      <h3>{t.templates.categoryPages}</h3>
      <p class="hint">{t.templates.categoryPagesHint}</p>
      {#if categoryPages.length}
        <ul class="site-pages" data-category-pages>
          {#each categoryPages as slug (slug)}
            <li><span><strong>{categoryName(slug)}</strong></span><button type="button" onclick={() => onpage(`${kind.id}@${slug}`)} data-category-page={slug}>{t.templates.categoryPageOpen}</button></li>
          {/each}
        </ul>
      {/if}
      <div class="row">
        <label class="field grow">
          <span>{t.templates.categoryPick}</span>
          <input type="text" list={`categories-${kind.id}`} bind:value={category} data-category-new />
          <datalist id={`categories-${kind.id}`}>{#each categories[kind.id] ?? [] as name (name)}<option value={name}></option>{/each}</datalist>
        </label>
        <button type="button" disabled={!slugify(category)} onclick={() => onpage(`${kind.id}@${slugify(category)}`)} data-category-make>{t.templates.categoryMake}</button>
      </div>
    {/if}
  {/if}
{/if}
<h3>{t.templates.ownPages}</h3>
{#if ownPages.length}
  <p class="hint">{t.sitePages.hint}</p>
  <ul class="site-pages" data-site-pages>
    {#each ownPages as id (id)}
      <li>
        <span><strong>{t.sitePages.names[id]}</strong>{#if custom[`site:${id}`]?.custom}<em data-site-page-custom={id}>{t.sitePages.custom}</em>{/if}</span>
        <button type="button" onclick={() => onsitepage(id)} data-site-page={id}>{t.sitePages.open}</button>
      </li>
    {/each}
  </ul>
{/if}
{#each [['notFound', t.templates.notFound], ['searchSection', t.templates.search]] as const as [key, label] (key)}
  <label class="field">
    <span>{label}</span>
    <select value={site[key] ?? ''} onchange={(e) => setSection(key, e.currentTarget.value)} data-site-section={key}>
      <option value="">{t.templates.noSection}</option>
      {#each sections as section (section.slug)}<option value={section.slug}>{section.title}</option>{/each}
    </select>
  </label>
{/each}
<small class="hint">{t.templates.sectionHint}</small>

{#snippet preset(ready: ReadyList | ReadyEntry, drawn: string, name: string, line: string)}
  <button type="button" class={['preset', { on: inUse === ready.id }]} aria-pressed={inUse === ready.id} onclick={() => applyReady(ready)} data-ready={ready.id}>
    <span class="mini {drawn}" aria-hidden="true">
      {#if 'list' in ready}
        {#each [0, 1, 2, 3] as n (n)}<span class="e"><i></i><span class="w"><s class="d"></s><u></u><s></s><b></b></span></span>{/each}
      {:else}
        <span class="hero"><i></i><span class="w"><s class="d"></s><u></u></span></span><s></s><s></s><s class="short"></s><span class="extras"><b></b><b></b><b></b></span>
      {/if}
    </span>
    <span class="n">{name}{#if ready.id === 'sections' || ready.id === 'columns'}<em>{t.templates.ready.new}</em>{/if}</span>
    <span class="d">{line}</span>
  </button>
{/snippet}

{#snippet readyMade(all: readonly (ReadyList | ReadyEntry)[])}
  {const c = $derived(siteStyle.tokens.color)}
  {const theirs = $derived(tab === 'list' ? (extra?.list ?? []) : (extra?.entry ?? []))}
  <section class="ready" data-ready-made={tab} aria-labelledby="ready-heading">
    <div class="ready-head">
      <h3 id="ready-heading">{t.templates.ready.heading}</h3>
      <span class={['in-use', { yours: !inUse }]} data-ready-in-use={inUse ?? ''}>
        {#if inUse}{t.templates.ready.inUse.replace('{name}', nameOf(inUse))}
        {:else if startedFrom}{t.templates.ready.yoursFrom.replace('{name}', nameOf(startedFrom))}
        {:else}{t.templates.ready.yours}{/if}
      </span>
    </div>
    <div class="presets" style:--bg={c.background ?? '#fff'} style:--fg={c.text ?? '#111'} style:--accent={c.primary ?? '#2563eb'} style:--line={c.border ?? c.muted ?? '#ccc'} style:--card={c.surface ?? c.background ?? '#fff'} style:--pic={c.primary ?? '#2563eb'}>
      {#each all as ready (ready.id)}
        {@render preset(ready, ready.id, t.templates.ready.names[ready.id] ?? ready.id, t.templates.ready.lines[ready.id] ?? '')}
      {/each}
    </div>
    {#if extra && theirs.length}
      <h4 class="from" data-ready-from={extra.trait}>{t.templates.ready.from.replace('{name}', extra.from)}</h4>
      <div class="presets" style:--bg={c.background ?? '#fff'} style:--fg={c.text ?? '#111'} style:--accent={c.primary ?? '#2563eb'} style:--line={c.border ?? c.muted ?? '#ccc'} style:--card={c.surface ?? c.background ?? '#fff'} style:--pic={c.primary ?? '#2563eb'}>
        {#each theirs as ready (ready.id)}
          {@render preset(ready, drawnAs(ready), ready.name, ready.line)}
        {/each}
      </div>
    {/if}
    {#if undo}
      <p class="undo" role="status" data-ready-undo>{t.templates.ready.applied.replace('{name}', undo.name)} <button type="button" class="link" onclick={undoReady}>{t.templates.ready.undo}</button></p>
    {/if}
  </section>
  <h3 class="or">{t.templates.ready.yourself}</h3>
{/snippet}

<style>
  h3 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--primary); }
  select { width: 100%; }
  .site-pages { list-style: none; margin: 0 0 var(--sp-3); padding: 0; display: grid; gap: var(--sp-1); }
  .site-pages li { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); padding: var(--sp-1) 0; border-bottom: 1px solid var(--outline-variant); }
  .site-pages em { margin-inline-start: var(--sp-2); font: var(--label-s); font-style: normal; padding: 0 var(--sp-1); border-radius: 4px; background: var(--secondary-container); color: var(--on-secondary-container); }
  .site-pages button { margin: 0; }
  .row { display: flex; align-items: end; gap: var(--sp-2); }
  .row .grow { flex: 1; min-width: 0; margin: 0; }
  .row > button { margin: 0; }
  .tabs { display: grid; grid-template-columns: 1fr 1fr; margin: var(--sp-3) 0 var(--sp-4); border-bottom: 1px solid var(--outline-variant); }
  .tabs button { margin: 0; min-height: 44px; border: 0; border-radius: 0; background: transparent; font: var(--title-s); color: var(--on-surface-variant); border-bottom: 3px solid transparent; }
  .tabs button[aria-selected='true'] { color: var(--primary); border-bottom-color: var(--primary); }
  .problem { padding: var(--sp-2) var(--sp-4); background: var(--error-container); color: var(--on-error-container); }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-block: var(--sp-2); }
  .choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
  .choice { position: relative; display: grid; gap: var(--sp-1); justify-items: center; padding: var(--sp-2) var(--sp-1); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); font: var(--label-m); text-align: center; cursor: pointer; background: var(--surface-lowest); }
  .choice.on { border: 2px solid var(--primary); padding: calc(var(--sp-2) - 1px) calc(var(--sp-1) - 1px); background: var(--secondary-container); color: var(--on-secondary-container); }
  .choice input { position: absolute; opacity: 0; pointer-events: none; }
  .choice:has(input:focus-visible) { outline: 3px solid var(--primary); outline-offset: 2px; }
  /* A small picture of each look: four entries as blocks. */
  .pic { display: grid; gap: 3px; width: 64px; height: 40px; }
  .pic i { display: block; border-radius: 2px; background: var(--outline); }
  .pic.stack { grid-template-rows: repeat(2, 1fr); }
  .pic.stack i:nth-child(n + 3), .pic.side i:nth-child(n + 3) { display: none; }
  .pic.side { grid-template-columns: 1fr 2fr; grid-template-rows: 1fr; }
  .pic.side i:nth-child(2) { background: var(--outline-variant); }
  .pic.grid, .pic.cards { grid-template-columns: repeat(2, 1fr); }
  .pic.cards i { background: var(--surface-lowest); box-shadow: inset 0 0 0 1px var(--outline); }
  .pic.magazine { grid-template-columns: repeat(3, 1fr); grid-template-rows: 3fr 2fr; }
  .pic.magazine i:first-child { grid-column: 1 / -1; }
  .pic.titles { grid-template-rows: repeat(4, 1fr); gap: 4px; }
  .pic.titles i { height: 4px; align-self: center; }
  .pic.sections { grid-template-columns: repeat(2, 1fr); grid-template-rows: repeat(2, 1fr); column-gap: 6px; }
  .pic.sections i { height: 4px; align-self: center; }

  /* Ready-made templates (ADR 0090 d3): a picture of each, drawn with the site's own colours. */
  .from { margin: var(--sp-3) 0 var(--sp-2); font: var(--label-m); color: var(--on-surface-variant); }
  .ready-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); flex-wrap: wrap; }
  .ready-head h3 { margin-block: var(--sp-2); }
  .in-use { font: var(--label-s); padding: 2px var(--sp-2); border-radius: 999px; background: var(--secondary-container); color: var(--on-secondary-container); }
  .in-use.yours { background: var(--surface-high); color: var(--on-surface); }
  .or { display: flex; align-items: center; gap: var(--sp-2); }
  .or::after { content: ''; flex: 1; height: 1px; background: var(--outline-variant); }
  .presets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
  .preset { margin: 0; display: grid; gap: 2px; align-content: start; text-align: start; padding: var(--sp-1) var(--sp-1) var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface-lowest); color: var(--on-surface); font: inherit; cursor: pointer; min-height: 0; }
  .preset.on { border: 2px solid var(--primary); padding: calc(var(--sp-1) - 1px) calc(var(--sp-1) - 1px) calc(var(--sp-2) - 1px); background: var(--secondary-container); }
  .preset .n { display: flex; align-items: center; gap: var(--sp-1); font: var(--label-l); font-weight: 600; padding-inline: 2px; }
  .preset .n em { font: var(--label-s); font-style: normal; padding: 0 4px; border-radius: 4px; background: var(--primary-container); color: var(--on-primary-container); }
  .preset .d { font: var(--body-s); color: var(--on-surface-variant); padding-inline: 2px; }
  .undo { display: flex; align-items: center; gap: var(--sp-2); margin: var(--sp-2) 0 0; font: var(--body-s); }
  .undo .link { margin: 0; min-height: 0; padding: 0; border: 0; background: none; color: var(--primary); text-decoration: underline; cursor: pointer; font: inherit; }

  .mini { display: grid; gap: 3px; height: 58px; padding: 5px; overflow: hidden; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); }
  .mini i { display: block; min-height: 6px; border-radius: 2px; background: var(--pic); opacity: 0.55; }
  .mini u, .mini s, .mini b { display: block; border-radius: 2px; text-decoration: none; }
  .mini u { height: 3px; background: var(--fg); opacity: 0.8; }
  .mini s { height: 2px; background: var(--fg); opacity: 0.35; }
  .mini s.d { width: 40%; }
  .mini b { height: 3px; width: 30%; background: var(--accent); }
  .mini .w { display: grid; gap: 2px; align-content: start; }
  .mini .e { display: grid; gap: 2px; min-height: 0; }
  .mini .e b { display: none; }
  /* The list's looks. */
  .mini.classic { grid-template-rows: 1fr; }
  .mini.classic .e:nth-child(n + 2) { display: none; }
  .mini.classic .e { grid-template-rows: 1fr auto; }
  .mini.magazine { grid-template-columns: repeat(3, 1fr); grid-template-rows: 3fr 2fr; }
  .mini.magazine .e:first-child { grid-column: 1 / -1; grid-template-columns: 3fr 2fr; gap: 4px; }
  .mini.magazine .e:nth-child(n + 2) .w { display: none; }
  .mini.gallery { grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(2, 1fr); }
  .mini.gallery .e:nth-child(4) { display: none; }
  .mini.gallery .w, .mini.boxes .e:nth-child(4) { display: none; }
  .mini.boxes { grid-template-columns: repeat(3, 1fr); }
  .mini.boxes .e { border: 1px solid var(--line); border-radius: 3px; background: var(--card); padding-bottom: 2px; }
  .mini.boxes .e i { border-radius: 2px 2px 0 0; }
  .mini.boxes .e b { display: block; margin-inline: 2px; }
  .mini.boxes .w { padding-inline: 2px; }
  .mini.boxes .w s:not(.d) { display: none; }
  .mini.beside .e { grid-template-columns: 1fr 2fr; gap: 4px; }
  .mini.beside .e:nth-child(n + 3) { display: none; }
  .mini.titles { gap: 4px; align-content: center; }
  .mini.titles .e { grid-template-columns: 1fr; }
  .mini.titles .e i { display: none; }
  .mini.titles .w { grid-template-columns: 1fr 3fr; align-items: center; gap: 4px; }
  .mini.titles .w s:not(.d) { display: none; }
  .mini.titles .w s.d { width: auto; }
  /* The entry's. */
  .mini .hero { display: grid; gap: 3px; }
  .mini .extras { display: flex; gap: 3px; }
  .mini .extras b { width: 8px; height: 8px; border-radius: 50%; background: none; border: 1px solid var(--line); }
  .mini s.short { width: 60%; }
  .mini.reading .hero { grid-template-rows: auto 18px; }
  .mini.reading .hero i { order: 2; }
  .mini.reading .extras { display: none; }
  .mini.cover .hero { position: relative; height: 30px; margin: -5px -5px 2px; align-content: end; padding: 4px 6px; }
  .mini.cover .hero i { position: absolute; inset: 0; border-radius: 0; opacity: 0.8; }
  .mini.cover .hero .w { position: relative; }
  .mini.cover .hero u, .mini.cover .hero s { background: var(--bg); opacity: 0.95; }
  .mini.showcase .hero { grid-template-rows: 18px auto; }
  .mini.showcase .extras, .mini.plain .extras, .mini.plain .hero i { display: none; }
  /* ADR 0097: the list in sections, two columns of titles; the entry between the other entries and its contents. */
  .mini.sections { grid-template-columns: repeat(2, 1fr); align-content: start; column-gap: 6px; }
  .mini.sections .e i, .mini.sections .w s.d { display: none; }
  .mini.columns { padding-inline: 18px 16px; background: linear-gradient(var(--line), var(--line)) 13px 5px / 1px calc(100% - 10px) no-repeat, linear-gradient(var(--accent), var(--accent)) 4px 16px / 7px 2px no-repeat, linear-gradient(var(--line), var(--line)) calc(100% - 4px) 8px / 8px 2px no-repeat, linear-gradient(var(--line), var(--line)) calc(100% - 4px) 14px / 8px 2px no-repeat, var(--bg); }
  .mini.columns .hero i, .mini.columns .extras { display: none; }
</style>
