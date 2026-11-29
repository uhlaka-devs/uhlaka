<script lang="ts">
/**
 * Templates (ADR 0088): how each content type the site has looks, its list
 * and each of its entries, and what the page for a missing address and the
 * search results show besides their own words. A type says what an entry
 * holds; its template, here, says how it is drawn.
 */
import { CARD_PARTS, type CardPart, type ContentType, contentTypes, ENTRY_COVERS, ENTRY_EXTRAS, LIST_LOOKS, READY_LAYOUTS, STANDARD, type Site, type Theme } from '../core/index.ts';
import type { SectionInfo } from './api.ts';
import { layoutName } from './layouts.ts';
import { t } from './messages.ts';
import { tryTheme } from './themeEdit.ts';

let {
  site,
  theme,
  sections = [],
  shop = false,
  type = $bindable(''),
  custom = {},
  onsite,
  ontheme,
  onpage,
  ontype,
}: {
  site: Site;
  theme: Theme;
  sections?: SectionInfo[];
  /** Whether the shop is on: a selling type's products' look is then offered (ADR 0085 d8). */
  shop?: boolean;
  /** The type whose template is open; '' for the first. */
  type?: string;
  /** Which types have a page of their own (ADR 0015). */
  custom?: Record<string, { custom: boolean }>;
  onsite: (site: Site) => void;
  ontheme: (theme: Theme) => void;
  /** Opens a type's own page in the builder. */
  onpage: (id: string) => void;
  /** Another type was chosen. */
  ontype?: (id: string) => void;
} = $props();

const types = $derived(contentTypes(site));
const kind = $derived(types.find((ty) => ty.id === type) ?? types[0]);
let tab = $state<'list' | 'entry'>('list');
let problem = $state('');

/** The open type, changed, saved with the site. */
function change(mutate: (draft: ContentType) => void): void {
  if (!kind) return;
  const next: ContentType = { ...kind, list: { ...(kind.list ?? {}) }, entry: { ...(kind.entry ?? {}) } };
  mutate(next);
  if (next.list && !Object.keys(next.list).length) delete next.list;
  if (next.entry && !Object.keys(next.entry).length) delete next.entry;
  onsite({ ...site, types: site.types.map((ty) => (ty.id === kind.id ? next : ty)) });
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
const setLayout = (id: string): void =>
  change((d) => {
    if (id === STANDARD) delete d.layout;
    else d.layout = id;
  });
const setShop = (key: 'badge' | 'zoom' | 'bar', on: boolean): void => {
  const tried = tryTheme(
    theme,
    (d) => {
      if (on) d.layout.shop[key] = true;
      else delete d.layout.shop[key];
    },
    t.style.invalid,
  );
  problem = tried.problem;
  if (tried.theme) ontheme(tried.theme);
};
/** A section's slug, or none: the site's own choice. */
const setSection = (key: 'notFound' | 'searchSection', slug: string): void => {
  const next: Site = { ...site };
  if (slug) next[key] = slug;
  else delete next[key];
  onsite(next);
};
const sells = $derived(shop && kind?.sells === true);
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
  {#if tab === 'list'}
    <fieldset class="field" data-list-look>
      <legend>{t.templates.list}</legend>
      <div class="choices">
        {#each LIST_LOOKS as name (name)}
          <label class="choice" class:on={(list.look ?? LIST_LOOKS[0]) === name}>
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
    {#if sells}
      <h3>{t.templates.shop}</h3>
      <label class="check">
        <input type="checkbox" checked={theme.layout.shop.badge === true} onchange={(e) => setShop('badge', e.currentTarget.checked)} data-shop-look="badge" />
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
          <input type="checkbox" checked={theme.layout.shop[key] === true} onchange={(e) => setShop(key, e.currentTarget.checked)} data-shop-look={key} />
          <span>{t.templates.shopLooks[key]}</span>
        </label>
      {/each}
    {/if}
    <h3>{t.templates.ownPage}</h3>
    <p class="hint">{t.templates.ownPageHint}</p>
    <button type="button" onclick={() => onpage(kind.id)} data-design={kind.id}>{t.templates.ownPageOpen}</button>
  {/if}
{/if}
<h3>{t.templates.ownPages}</h3>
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

<style>
  h3 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--primary); }
  select { width: 100%; }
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
</style>
