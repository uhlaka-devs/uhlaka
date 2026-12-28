<script lang="ts">
/**
 * The right panel of the builder when no block is chosen: the page, entry or
 * section itself. Its title and description, what search engines see, its
 * address, an entry's own fields, a translation's words, and the tools for the
 * whole page (schedule, lock, preview, versions, duplicate, delete).
 */
import {
  type Block,
  type ContentType,
  type FieldIssue,
  type LinkTarget,
  type Page,
  MAX_ORDER,
  POSTS_TYPE,
  READY_LAYOUTS,
  STANDARD,
  entryPath,
  languageName,
  languageOf,
  linkSuggestions,
  pageDescription,
  pagePath,
  postDescription,
  prefixOf,
  resetToSiteStyle,
  slugIn,
  slugify,
  typeIn,
  countFreeValues,
} from '../core/index.ts';
import type { Doc, Kind, PostInfo, State, TranslationInfo } from './api.ts';
import Audience from './Audience.svelte';
import EntryFieldsForm from './EntryFieldsForm.svelte';
import ExtensionTools from './ExtensionTools.svelte';
import ImageField from './ImageField.svelte';
import { layoutName } from './layouts.ts';
import { say, t } from './messages.ts';
import PageLock from './PageLock.svelte';
import PopupPanel from './PopupPanel.svelte';
import PreviewLink from './PreviewLink.svelte';
import ProductForm from './ProductForm.svelte';
import Schedule from './Schedule.svelte';
import SeoPanel from './SeoPanel.svelte';
import Versions from './Versions.svelte';

let {
  returnNote = $bindable(),
  page,
  site,
  kind,
  type,
  types,
  sectioning,
  designing,
  translation,
  proposal,
  staff,
  contributor,
  info,
  linkTargets,
  fieldIssues,
  usedBy,
  siteLanguages,
  change,
  setBlocks,
  splitPage,
  movePage,
  moveEntry,
  setAuthor,
  returnReview,
  runOnPage,
  runEveryLanguage,
  duplicatePage,
  removePage,
}: {
  /** The note an editor writes to send an entry back. */
  returnNote: string;
  page: Doc;
  site: State;
  kind: Kind;
  type: ContentType | undefined;
  types: ContentType[];
  sectioning: boolean;
  designing: boolean;
  translation: TranslationInfo | null;
  proposal: State['proposal'];
  staff: boolean;
  contributor: boolean;
  /** The page's state: published, and changed since; for an entry, its author and review too. */
  info: { published: boolean; changed?: boolean } | undefined;
  linkTargets: LinkTarget[];
  /** What the entry's fields break of their rules (ADR 0095). */
  fieldIssues: FieldIssue[];
  /** The entries that link to the one open (ADR 0052 d4). */
  usedBy: string[];
  siteLanguages: { language: string; name: string }[];
  change: (next: Doc, options?: { redraw?: boolean; step?: boolean }) => void;
  setBlocks: (blocks: Block[], options?: { redraw?: boolean; step?: boolean }) => void;
  splitPage: () => void;
  movePage: (input: HTMLInputElement) => void;
  moveEntry: (input: HTMLInputElement) => void;
  setAuthor: (id: string) => void;
  returnReview: (note: string) => Promise<void>;
  runOnPage: (name: string, action: string, ask: Record<string, string>) => Promise<void>;
  runEveryLanguage: (name: string, action: string, ask: Record<string, string>) => Promise<string>;
  duplicatePage: (slug: string, of: Kind) => void;
  removePage: () => void;
} = $props();

/** On a page of the main language, an action for each language runs on every translation of it (ADR 0034). */
const everyLanguage = $derived(!!site && !!page && !translation && !designing && site.site.languages.length > 0 && (sectioning || !!type || (kind === 'page' && languageOf(site.site, page.slug) === site.site.language)));
/** How many values on the page are its own, not the site style's. */
const freeOnPage = $derived(page ? countFreeValues(page.blocks) : 0);
</script>

<h2>{type ? type.singular : sectioning ? t.sections.one : t.inspector.page}</h2>
<label class="field">
  <span>{t.inspector.title}</span>
  <input type="text" maxlength="200" value={page.title} oninput={(e) => page && e.currentTarget.value.trim() && change({ ...page, title: e.currentTarget.value }, { step: false })} />
</label>
<label class="field">
  <span>{t.inspector.description}</span>
  <textarea rows="3" maxlength="300" value={page.description} placeholder={type && 'date' in page ? postDescription({ ...page, description: '' }) : pageDescription({ ...(page as Page), description: '' })} data-description oninput={(e) => page && change({ ...page, description: e.currentTarget.value }, { step: false, redraw: false })}></textarea>
  <small>{t.inspector.descriptionHint}</small>
</label>
{#if !sectioning}
  {const entry = $derived(type && 'date' in page ? page : null)}
  <SeoPanel
    seo={page}
    title={page.slug || entry ? `${page.title} · ${site.site.name}` : site.site.name}
    description={entry ? postDescription(entry) : pageDescription(page as Page)}
    address={`${site.site.url || ''}${type && entry ? (translation ? entryPath(typeIn(site.site, type, translation.language), page.slug.slice(prefixOf(translation.language).length + 1)) : entryPath(type, page.slug)) : pagePath(page.slug)}`}
    fallback={entry?.cover ?? site.site.shareImage ?? null}
    suggestions={linkSuggestions(page.blocks, linkTargets, type && entry ? entryPath(type, page.slug) : pagePath(page.slug))}
    translation={!!translation}
    onchange={(seo) => page && change({ ...page, ...seo }, { step: false, redraw: false })}
  />
{/if}
{#if type && 'date' in page && translation}
  {const post = $derived(page)}
  {const within = $derived(translation)}
  {const languageLabel = $derived(languageName(within.language))}
  <label class="field">
    <span>{say(t.inspector.address, { language: languageLabel })}</span>
    <input
      type="text"
      value={post.slug.slice(prefixOf(within.language).length + 1)}
      onchange={(e) => site && change({ ...post, slug: slugIn(site.site, within.language, slugify(e.currentTarget.value) || within.of) }, { step: false, redraw: false })}
      data-translation-address
    />
  </label>
  <label class="field">
    <span>{t.posts.excerpt}</span>
    <textarea rows="3" maxlength="400" value={post.excerpt} oninput={(e) => change({ ...post, excerpt: e.currentTarget.value }, { step: false, redraw: false })} data-post-excerpt></textarea>
  </label>
  {#if post.cover}
    {const cover = $derived(post.cover)}
    <label class="field">
      <span>{say(t.ctypes.coverAlt, { language: languageLabel })}</span>
      <input type="text" maxlength="300" value={cover.alt} onchange={(e) => change({ ...post, cover: { ...cover, alt: e.currentTarget.value } }, { step: false })} data-cover-alt />
    </label>
  {/if}
  {#each type.fields.filter((f) => f.kind === 'text' || f.kind === 'longtext') as field (field.key)}
    <label class="field">
      <span>{field.label}</span>
      {#if field.kind === 'longtext'}
        <textarea rows="3" maxlength="2000" value={String(post.fields[field.key] ?? '')} onchange={(e) => change({ ...post, fields: { ...post.fields, [field.key]: e.currentTarget.value } }, { step: false })} data-entry-field={field.key}></textarea>
      {:else}
        <input type="text" maxlength="300" value={String(post.fields[field.key] ?? '')} onchange={(e) => change({ ...post, fields: { ...post.fields, [field.key]: e.currentTarget.value } }, { step: false })} data-entry-field={field.key} />
      {/if}
    </label>
  {/each}
  <!-- A repeating group's words, item by item (ADR 0109 d2): the rest of each item is the main entry's. -->
  {#each type.fields.filter((f) => f.kind === 'group') as group (group.key)}
    {const items = $derived(Array.isArray(post.fields[group.key]) ? (post.fields[group.key] as Record<string, unknown>[]) : [])}
    {#each items as item, i (i)}
      {#each (group.fields ?? []).filter((f) => f.kind === 'text' || f.kind === 'longtext') as inner (inner.key)}
        <label class="field">
          <span>{group.label} {i + 1}: {inner.label}</span>
          <input type="text" maxlength={inner.kind === 'longtext' ? 2000 : 300} value={String(item[inner.key] ?? '')} onchange={(e) => change({ ...post, fields: { ...post.fields, [group.key]: items.map((one, j) => (j === i ? { ...one, [inner.key]: e.currentTarget.value } : one)) } }, { step: false })} data-entry-group-word={`${group.key}.${i}.${inner.key}`} />
        </label>
      {/each}
    {/each}
  {/each}
  {#if within.split}
    <p class="hint" data-split-note>{say(t.ctypes.splitEntryNote, { language: languageLabel })}</p>
  {:else}
    <p class="hint">{t.ctypes.translationNote}</p>
    <button type="button" onclick={splitPage} data-split>{say(t.ctypes.splitEntry, { language: languageLabel })}</button>
    <small>{t.ctypes.splitEntryHint}</small>
  {/if}
{:else if type && 'date' in page}
  {const post = $derived(page)}
  {#if staff && !type.sells}
    <label class="field">
      <span>{t.inspector.pageAddress}</span>
      <input type="text" value={post.slug} onchange={(e) => moveEntry(e.currentTarget)} data-entry-address />
      <small>{t.inspector.pageAddressHint}</small>
    </label>
  {/if}
  {#if type.dated}
  <label class="field">
    <span>{t.posts.date}</span>
    <input type="date" value={post.date} onchange={(e) => e.currentTarget.value && change({ ...post, date: e.currentTarget.value }, { step: false })} data-post-date />
  </label>
  {/if}
  {#if type.categories}
  <label class="field">
    <span>{t.posts.categories}</span>
    <input
      type="text"
      value={post.categories.join(', ')}
      onchange={(e) => change({ ...post, categories: e.currentTarget.value.split(',').map((c) => c.trim()).filter(Boolean) }, { step: false })}
      data-post-categories
    />
    <small>{t.posts.categoriesHint}</small>
  </label>
  <label class="field">
    <span>{t.posts.tags}</span>
    <input
      type="text"
      value={post.tags.join(', ')}
      onchange={(e) => change({ ...post, tags: e.currentTarget.value.split(',').map((c) => c.trim()).filter(Boolean) }, { step: false })}
      data-post-tags
    />
    <small>{t.posts.tagsHint}</small>
  </label>
  {/if}
  <label class="field">
    <span>{t.posts.excerpt}</span>
    <textarea rows="3" maxlength="400" value={post.excerpt} oninput={(e) => change({ ...post, excerpt: e.currentTarget.value }, { step: false, redraw: false })} data-post-excerpt></textarea>
    <small>{t.posts.excerptHint}</small>
  </label>
  {#if !type.dated}
  <label class="field">
    <span>{t.posts.order}</span>
    <input
      type="number"
      min="0"
      max={MAX_ORDER}
      step="1"
      value={post.order ?? ''}
      onchange={(e) => {
        const n = e.currentTarget.valueAsNumber;
        const { order: _old, ...rest } = post;
        change(Number.isInteger(n) && n >= 0 && n <= MAX_ORDER ? { ...rest, order: n } : rest, { step: false });
      }}
      data-post-order
    />
    <small>{t.posts.orderHint}</small>
  </label>
  {/if}
  <div class="field">
    <ImageField label={t.posts.cover} value={post.cover} onchange={(cover) => change({ ...post, cover: cover.src ? cover : null }, { step: false })} />
  </div>
  <EntryFieldsForm {type} {types} entries={site.entries} own={post.slug} values={post.fields} issues={fieldIssues} onchange={(fields) => change({ ...post, fields }, { step: false })} />
  {#if type.sells && site.shop.on}
    <ProductForm product={post.product} shop={site.shop} kind={type.id} slug={post.slug} onchange={(product) => change({ ...post, product }, { step: false })} />
  {/if}
  {const entry = $derived(info as PostInfo | undefined)}
  {#if staff && site.accounts}
    <label class="field">
      <span>{t.review.author}</span>
      <select value={entry?.author ?? ''} onchange={(e) => setAuthor(e.currentTarget.value)} data-entry-author>
        <option value="">{t.review.nobody}</option>
        {#each site.people as person (person.id)}<option value={person.id}>{person.name}</option>{/each}
      </select>
    </label>
  {/if}
  {#if staff && entry?.review?.state === 'waiting'}
    <label class="field">
      <span>{t.review.note}</span>
      <textarea rows="3" maxlength="500" bind:value={returnNote} data-review-note></textarea>
    </label>
    <button type="button" onclick={() => returnReview(returnNote).then(() => (returnNote = ''))} data-review-back>{t.review.back}</button>
  {/if}
  {#if contributor && entry?.review?.state === 'returned'}
    <p class="hint" data-review-returned>{say(t.review.returnedNote, { note: entry.review.note })}</p>
  {:else if contributor && entry?.review?.state === 'waiting'}
    <p class="hint">{t.review.sent}</p>
  {:else if contributor && entry?.published}
    <p class="hint" data-review-published>{t.review.published}</p>
  {/if}
{:else if 'inMenu' in page && translation}
  {const within = $derived(translation)}
  {const languageLabel = $derived(languageName(within.language))}
  {#if !sectioning}
  <label class="field">
    <span>{say(t.inspector.address, { language: languageLabel })}</span>
    <input
      type="text"
      value={page.slug.slice(prefixOf(within.language).length + 1)}
      disabled={within.of === ''}
      onchange={(e) => page && site && change({ ...page, slug: slugIn(site.site, within.language, slugify(e.currentTarget.value) || within.of) }, { step: false, redraw: false })}
      data-translation-address
    />
  </label>
  {/if}
  {#if within.split}
    <p class="hint" data-split-note>{say(t.inspector.splitNote, { language: languageLabel })}</p>
  {:else}
    <p class="hint">{t.inspector.translationNote}</p>
    <button type="button" onclick={splitPage} data-split>{say(t.inspector.split, { language: languageLabel })}</button>
    <small>{t.inspector.splitHint}</small>
  {/if}
{:else if sectioning}
  {const info = $derived(site.sections.find((one) => one.slug === page?.slug))}
  <p class="hint" data-section-used>{t.sections.usedOn}: {info?.usedOn.length ? info.usedOn.join(', ') : t.sections.unused}</p>
  <PopupPanel
    popup={(page as Page).popup}
    name={page.title}
    layouts={site.site.layouts ?? READY_LAYOUTS}
    pages={site.pages.filter((p) => !p.translated && languageOf(site!.site, p.slug) === site!.site.language)}
    onchange={(popup) => {
      if (!page) return;
      const { popup: _was, ...rest } = page as Page;
      change(popup ? { ...rest, popup } : rest, { step: false, redraw: false });
    }}
  />
{:else if 'inMenu' in page}
  {#if kind === 'page' && page.slug !== '' && !proposal}
    <label class="field">
      <span>{t.inspector.pageAddress}</span>
      <input type="text" value={page.slug} onchange={(e) => movePage(e.currentTarget)} data-page-address />
      <small>{t.inspector.pageAddressHint}</small>
    </label>
  {/if}
  <label class={['check', { off: site.site.menu !== null }]} title={site.site.menu !== null ? t.inspector.inMenuOff : undefined}>
    <input type="checkbox" disabled={site.site.menu !== null} checked={page.inMenu} onchange={(e) => page && 'inMenu' in page && change({ ...page, inMenu: e.currentTarget.checked }, { step: false })} />
    <span>{t.inspector.inMenu}</span>
  </label>
  <label class="field">
    <span>{t.layouts.pick}</span>
    <select value={page.layout ?? STANDARD} onchange={(e) => page && 'inMenu' in page && change({ ...page, layout: e.currentTarget.value === STANDARD ? undefined : e.currentTarget.value })} data-page-layout>
      {#each site.site.layouts ?? READY_LAYOUTS as layout (layout.id)}<option value={layout.id}>{layoutName(layout)}</option>{/each}
    </select>
  </label>
  {#if page.blocks[0]?.type === 'hero'}
    <label class="field">
      <span>{t.inspector.over}</span>
      <select value={page.over === undefined ? '' : page.over ? 'yes' : 'no'} onchange={(e) => page && 'inMenu' in page && change({ ...page, over: e.currentTarget.value === '' ? undefined : e.currentTarget.value === 'yes' })} data-page-over>
        <option value="">{t.inspector.overStyle}</option>
        <option value="yes">{t.inspector.overYes}</option>
        <option value="no">{t.inspector.overNo}</option>
      </select>
      <small>{t.inspector.overHint}</small>
    </label>
  {/if}
{/if}
{#if freeOnPage > 0}
  <p class="hint">{say(t.style.free, { count: freeOnPage })}</p>
  <button type="button" onclick={() => page && setBlocks(resetToSiteStyle(page.blocks))}>{t.style.resetPage}</button>
{/if}
<p class="hint">{t.inspector.nothing}</p>
<ExtensionTools extensions={proposal ? [] : site.extensions} on="page" languages={siteLanguages} onrun={runOnPage} oneach={everyLanguage && staff ? runEveryLanguage : undefined} />
{#if !designing && !sectioning && !translation && !contributor && !proposal}
  {#key `${kind}/${page.slug}`}<Schedule slug={page.slug} {kind} />{/key}
  {#if kind === 'page' && page.slug !== ''}{#key page.slug}<PageLock slug={page.slug} />{/key}{/if}
  {#if type}{#key `${kind}/${page.slug}`}<PageLock slug={page.slug} type={kind} />{/key}{/if}
  {#if type || kind === 'page'}{#key `${kind}/${page.slug}`}<PreviewLink slug={page.slug} {kind} stopper={staff} />{/key}{/if}
  {#if type || page.slug !== ''}{#key `${kind}/${page.slug}`}<Audience kind={type ? 'entry' : 'page'} key={type ? `${kind}/${page.slug}` : page.slug} />{/key}{/if}
{/if}
{#if !designing && !(type && translation)}
  {#key `${kind}/${page.slug}`}<Versions slug={page.slug} {kind} onrestore={(doc) => change(doc)} />{/key}
{/if}
{#if !designing && !sectioning && !translation && (type || (kind === 'page' && staff))}
  <button type="button" onclick={() => page && duplicatePage(page.slug, kind)} title={t.app.duplicateHint} data-duplicate-page>{t.app.duplicate}</button>
{/if}
{#if (type || page.slug !== '') && !(contributor && info?.published)}
  {#if usedBy.length}<p class="hint" data-used-by>{say(t.ctypes.usedBy, { count: usedBy.length, titles: usedBy.join(', ') })}</p>{/if}
  <button type="button" class="danger" onclick={removePage}>{translation ? say(t.inspector.deleteTranslation, { language: languageName(translation.language) }) : sectioning ? t.sections.delete : !type ? t.inspector.deletePage : kind === POSTS_TYPE ? t.posts.deletePost : t.ctypes.deleteEntry}</button>
{/if}

<style>
  h2 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--on-surface-variant); }
  h2:first-child { margin-top: 0; }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-3); }
  .check span { margin: 0; }
  .check.off { opacity: 0.55; }
</style>
