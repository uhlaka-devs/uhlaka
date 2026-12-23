<script lang="ts">
/**
 * Design → Ready-made sites (ADR 0123): a whole site for a kind of business,
 * chosen from cards. On a site with nothing of its own yet it is taken whole;
 * on one with pages it asks first, and never replaces a page (q3). One that
 * uses an extension says so and offers it, never turns it on alone (q6).
 */
import { onMount } from 'svelte';
import type { SiteStyle } from '../core/index.ts';
import { api, type ReadyCard, readyPicture, type ReadyReport } from './api.ts';
import DescribeSite from './DescribeSite.svelte';
import { say, t } from './messages.ts';

let { siteStyle, ondone, onextensions }: { siteStyle: SiteStyle; ondone: () => void; onextensions: () => void } = $props();

let sites = $state<ReadyCard[]>([]);
let blank = $state(false);
let chosen = $state<ReadyCard | null>(null);
let busy = $state(false);
let problem = $state('');
let report = $state<ReadyReport | null>(null);
/** The names the extensions left out are shown by, from the card chosen. */
let shownAs = $state<Record<string, string>>({});

onMount(async () => {
  try {
    ({ sites, blank } = await api.readySites());
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
});

/** The extensions a site uses that are not on here. */
const missing = (card: ReadyCard) => card.needs.filter((n) => !n.on);
const names = (card: ReadyCard): string => missing(card).map((n) => n.displayName).join(', ');

async function apply(how: 'new' | 'style' | 'pages'): Promise<void> {
  if (!chosen) return;
  busy = true;
  problem = '';
  shownAs = Object.fromEntries(chosen.needs.map((n) => [n.name, n.displayName]));
  try {
    report = (await api.applyReadySite(chosen.id, how, missing(chosen).length > 0)).report;
    ({ sites, blank } = await api.readySites());
    chosen = null;
    ondone();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}

/** A site written from the owner's description was taken (ADR 0157): said as a ready-made one is. */
async function described(done: ReadyReport): Promise<void> {
  report = done;
  shownAs = {};
  ({ sites, blank } = await api.readySites());
  ondone();
}

/** The site's style as a file, before it is replaced (ADR 0082 d4). */
function downloadStyle(): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(siteStyle, null, 2)], { type: 'application/json' }));
  link.download = `${siteStyle.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'style'}.style.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}
</script>

<section class="ready" data-screen="ready-sites">
  <h1>{t.ready.heading}</h1>
  <p class="hint">{t.ready.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if report}
    <div class="good" role="status" data-ready-report>
      <p>{say(t.ready.done, { pages: report.pages, images: report.images })}</p>
      {#if report.backup}<p>{say(t.ready.backup, { name: report.backup })}</p>{/if}
      {#if report.left.length}<p>{say(t.ready.left, { names: report.left.map((n) => shownAs[n] ?? n).join(', ') })}</p>{/if}
      {#each report.notes as note (note)}<p class="hint">{note}</p>{/each}
    </div>
  {/if}

  <DescribeSite ondone={described} {onextensions} />

  {#if chosen}
    <div class="ask" data-ready-ask={chosen.id}>
      <h2>{chosen.name}</h2>
      {#if missing(chosen).length}
        <p data-ready-needs>{say(t.ready.needs, { names: names(chosen) })} {t.ready.needsLine}</p>
        <button type="button" onclick={onextensions} data-ready-extensions>{t.ready.needsTurnOn}</button>
      {/if}
      {#if blank}
        <p>{t.ready.whole}</p>
        <button type="button" class="primary" disabled={busy} onclick={() => apply('new')} data-ready-apply="new">{busy ? t.ready.working : missing(chosen).length ? t.ready.needsWithout : t.ready.take}</button>
      {:else}
        <p>{t.ready.besideIntro}</p>
        <ul>
          <li>{t.ready.styleLine}</li>
          <li>{t.ready.pagesLine}</li>
        </ul>
        <button type="button" onclick={downloadStyle} data-ready-download>{t.ready.downloadStyle}</button>
        <button type="button" disabled={busy} onclick={() => apply('style')} data-ready-apply="style">{t.ready.style}</button>
        <button type="button" class="primary" disabled={busy} onclick={() => apply('pages')} data-ready-apply="pages">{busy ? t.ready.working : t.ready.pages}</button>
      {/if}
      <button type="button" class="quiet" disabled={busy} onclick={() => (chosen = null)}>{t.ready.cancel}</button>
    </div>
  {/if}

  {#if !sites.length && !problem}<p class="hint">{t.ready.none}</p>{/if}
  <ul class="cards">
    {#each sites as card (card.id)}
      <li>
        <button type="button" class="card" aria-pressed={chosen?.id === card.id} onclick={() => ((chosen = card), (report = null))} data-ready-site={card.id}>
          <img src={readyPicture(card.id)} alt="" loading="lazy" />
          <strong>{card.name}</strong>
          <span>{card.line}</span>
          {#if card.extension}<small>{say(t.ready.fromExtension, { name: card.extension })}</small>{/if}
        </button>
      </li>
    {/each}
  </ul>
  <p class="hint more">{t.ready.more} <button type="button" onclick={onextensions} data-ready-more>{t.ready.moreOpen}</button></p>
</section>

<style>
  .ready { max-width: 1100px; padding: var(--sp-6) var(--sp-8); }
  h1 { font-size: var(--size-xl); margin: 0 0 var(--sp-2); }
  h2 { font-size: var(--size-l); margin: 0 0 var(--sp-2); }
  .hint { color: var(--on-surface-variant); font-size: var(--size-m); }
  .more { margin: var(--sp-5) 0 0; }
  .more button { margin-left: var(--sp-2); }
  .bad { color: var(--error); }
  .good { color: var(--success); margin: var(--sp-3) 0; }
  .ask { margin: var(--sp-4) 0; padding: var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface-lowest); }
  .ask button { margin: var(--sp-2) var(--sp-2) 0 0; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--sp-4); list-style: none; margin: var(--sp-4) 0 0; padding: 0; }
  .card { display: grid; gap: var(--sp-1); width: 100%; height: 100%; padding: 0 0 var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface-lowest); color: inherit; font: inherit; text-align: left; cursor: pointer; overflow: hidden; align-content: start; }
  .card[aria-pressed='true'] { border-color: var(--primary); box-shadow: 0 0 0 2px var(--primary); }
  .card img { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; background: var(--surface-variant); }
  .card strong, .card span, .card small { padding: 0 var(--sp-3); }
  .card span, .card small { color: var(--on-surface-variant); font-size: var(--size-s); }
</style>
