<script lang="ts">
/**
 * The bar at the top of the builder: the way back, undo and redo, the
 * devices and schemes the canvas shows, whether the page is saved, notes,
 * Design, and publishing (or, in a proposal, sending it).
 */
import { type Block, type ContentType, type SitePage, type SiteStyle, otherPalette } from '../core/index.ts';
import type { Doc, Kind, NoteThread, ReviewInfo, State, UploadStatus } from './api.ts';
import type { UploadRecord } from '../site/upload.ts';
import EditingNow from './EditingNow.svelte';
import UploadBar from './UploadBar.svelte';
import { say, t } from './messages.ts';
import type { DesignPart } from './siteStyleEdit.ts';
import { type Device, type View, DEVICES } from './views.ts';

let {
  view = $bindable(),
  design = $bindable(),
  device = $bindable(),
  previewScheme = $bindable(),
  notesOpen = $bindable(),
  uploadDone = $bindable(),
  page,
  site,
  kind,
  sitePage,
  designed,
  type,
  home,
  styleUndo,
  undoStyle,
  redoStyle,
  stylePast,
  styleFuture,
  undo,
  redo,
  past,
  future,
  canvasScheme,
  draw,
  failure,
  saving,
  notice,
  designing,
  heardNewer,
  heardNotes,
  proposal,
  showNotes,
  openNotes,
  designer,
  toggleDesign,
  publishSiteStyle,
  publicPath,
  info,
  upload,
  uploadNow,
  previewProposal,
  finishProposal,
  owner,
  review,
  contributor,
  askReview,
  publish,
  openTemplates,
}: {
  view: View;
  design: '' | DesignPart;
  device: Device;
  previewScheme: 'light' | 'dark' | null;
  notesOpen: boolean;
  uploadDone: UploadRecord | null;
  page: Doc;
  site: State;
  kind: Kind;
  sitePage: SitePage | undefined;
  designed: ContentType | undefined;
  type: ContentType | undefined;
  /** The list to go back to. */
  home: View;
  /** Undo and redo step through the site's style, not the page, while Design is open. */
  styleUndo: boolean;
  undoStyle: () => void;
  redoStyle: () => void;
  stylePast: SiteStyle[];
  styleFuture: SiteStyle[];
  undo: () => void;
  redo: () => void;
  past: Block[][];
  future: Block[][];
  canvasScheme: 'light' | 'dark';
  draw: () => void;
  failure: string;
  saving: 'saved' | 'saving' | 'unsaved' | 'error';
  notice: string;
  designing: boolean;
  heardNewer: (at: string) => void;
  heardNotes: (mark: string) => void;
  proposal: State['proposal'];
  showNotes: () => void;
  openNotes: NoteThread[];
  /** Whether Design is offered (ADR 0082). */
  designer: boolean;
  toggleDesign: () => void;
  publishSiteStyle: () => void;
  publicPath: string;
  /** The page's state: published, and changed since. */
  info: { published: boolean; changed?: boolean } | undefined;
  upload: UploadStatus | null;
  uploadNow: () => void;
  previewProposal: () => void;
  finishProposal: (send: boolean) => void;
  owner: boolean;
  review: ReviewInfo | undefined;
  contributor: boolean;
  askReview: () => void;
  publish: () => void;
  openTemplates: () => void;
} = $props();
</script>

<header class="bar">
  <button type="button" class="quiet" onclick={() => (sitePage && design !== 'templates' ? openTemplates() : ((design = ''), (view = home)))} data-back>← {sitePage ? t.look.parts.templates : designed ? t.ctypes.heading : type ? type.name : t.nav.pages}</button>
  <strong class="doc">{page.title}</strong>
  {#if styleUndo}
    <button type="button" onclick={undoStyle} disabled={stylePast.length === 0} data-undo-style title={t.look.undoStyle} aria-label={t.look.undoStyle}>↶</button>
    <button type="button" onclick={redoStyle} disabled={styleFuture.length === 0} data-redo-style title={t.look.redoStyle} aria-label={t.look.redoStyle}>↷</button>
  {:else}
    <button type="button" onclick={undo} disabled={past.length === 0} data-undo title={t.bar.undo} aria-label={t.bar.undo}>↶</button>
    <button type="button" onclick={redo} disabled={future.length === 0} title={t.bar.redo} aria-label={t.bar.redo}>↷</button>
  {/if}
  <span class="devices" role="group" aria-label={t.bar.device}>
    {#each DEVICES as d (d)}<button type="button" aria-pressed={device === d} onclick={() => (device = d)} data-device={d}>{t.bar[d]}</button>{/each}
  </span>
  {#if otherPalette(site.siteStyle)}
    <span class="devices" role="group" aria-label={t.siteStyle.schemes.preview}>
      {#each ['light', 'dark'] as const as scheme (scheme)}<button type="button" aria-pressed={canvasScheme === scheme} onclick={() => { previewScheme = scheme; draw(); }} data-preview-scheme={scheme}>{scheme === 'light' ? t.siteStyle.schemes.previewLight : t.siteStyle.schemes.previewDark}</button>{/each}
    </span>
  {/if}
  <span class="status" data-state={saving} role="status">{failure && saving === 'error' ? `${t.bar.error}: ${failure}` : notice || t.bar[saving]}</span>
  {#if !designing}{#key `${kind}/${page.slug}`}<EditingNow slug={page.slug} {kind} onnewer={heardNewer} onnotes={heardNotes} />{/key}{/if}
  <span class="grow"></span>
  {#if !designing && !proposal}<button type="button" class={{ on: notesOpen }} onclick={() => (notesOpen ? (notesOpen = false) : showNotes())} aria-pressed={notesOpen} title={openNotes.length ? say(t.notes.openCount, { count: openNotes.length }) : t.notes.hint} data-notes-mode>{t.notes.open}{openNotes.length ? ` (${openNotes.length})` : ''}</button>{/if}
  {#if designer}
  <!-- One way in to how the site looks: Design, beside the page (ADR 0082). -->
  <button type="button" class={{ on: !!design }} onclick={toggleDesign} aria-pressed={!!design} data-design-mode>{design ? t.look.done : t.look.open}</button>
  {#if site.siteStyleChanged && !proposal}<button type="button" onclick={publishSiteStyle} title={t.siteStyle.changed} data-publish-style>{t.siteStyle.publish}</button>{/if}
  {/if}
  {#if publicPath && info?.published && !proposal}<a class="out" href={publicPath} target="_blank" rel="noopener" title={t.bar.viewPageHint} data-view-page>{t.bar.viewPage} ↗</a>{/if}
  {#if upload?.reach === 'files'}<UploadBar status={upload} done={uploadDone} compact onupload={uploadNow} onclose={() => (uploadDone = null)} onsettings={() => (view = 'deploy')} />{/if}
  <span class="sep"></span>
  {#if proposal}
    <!-- Nothing is published from inside a proposal: it is seen whole, and sent. -->
    <span class="state" title={t.proposals.bandHint} data-proposal-tag>{say(t.proposals.band, { title: proposal.title })}</span>
    <button type="button" onclick={previewProposal} data-proposal-band-preview>{t.proposals.preview}</button>
    <button type="button" class="primary" onclick={() => finishProposal(!owner)} data-proposal-finish>{owner ? t.proposals.toAccept : t.proposals.send}</button>
  {:else}
  <span class="state" data-review-state={review?.state ?? ''}>{review ? (review.state === 'waiting' ? t.review.waiting : t.review.returned) : !info?.published ? t.bar.draft : info.changed || saving !== 'saved' ? t.bar.changed : t.bar.published}</span>
  {#if contributor}
    <button type="button" class="primary" onclick={askReview} disabled={!type || info?.published || (review?.state === 'waiting' && saving === 'saved')} data-ask-review>{t.review.send}</button>
  {:else}
    <button type="button" class="primary" onclick={publish} disabled={info?.published && !info.changed && saving === 'saved'}>{t.bar.publish}</button>
  {/if}
  {/if}
</header>

<style>
  .out { display: inline-flex; align-items: center; min-height: var(--target); padding: 0 var(--sp-4); border: 1px solid var(--outline); border-radius: var(--shape-full); color: var(--primary); font: var(--label-l); text-decoration: none; white-space: nowrap; }
  .out:hover { background: color-mix(in oklch, var(--primary) var(--state-hover), transparent); }
  .doc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 16rem; font: var(--title-s); }
  .bar { grid-area: bar; display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-4); background: var(--surface-lowest); border-bottom: 1px solid var(--outline-variant); }
  .grow { flex: 1; }
  .sep { width: 1px; align-self: stretch; background: var(--outline-variant); }
  .status, .state { color: var(--on-surface-variant); font: var(--body-s); }
  .status[data-state='error'] { color: var(--error); }
  /* Segmented buttons: the devices, light and dark. */
  .devices { display: inline-flex; }
  .devices button { border-radius: 0; margin-inline-start: -1px; padding: 0 var(--sp-3); color: var(--on-surface); }
  .devices button:first-child { border-start-start-radius: var(--shape-full); border-end-start-radius: var(--shape-full); padding-inline-start: var(--sp-4); }
  .devices button:last-child { border-start-end-radius: var(--shape-full); border-end-end-radius: var(--shape-full); padding-inline-end: var(--sp-4); }
  .devices button[aria-pressed='true'] { background: var(--secondary-container); color: var(--on-secondary-container); position: relative; }
</style>
