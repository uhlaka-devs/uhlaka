<script lang="ts">
/**
 * "Describe your business" (ADR 0157): the owner says in their own words what
 * the site is for, an extension writes it, and they look at each page before
 * taking it, the way a ready-made site is taken (ADR 0123 d3). What it left
 * for them, and any number they did not say, is listed first.
 */
import { onDestroy, onMount } from 'svelte';
import { api, type ReadyReport, type SiteDraftState } from './api.ts';
import { say, t } from './messages.ts';

let { ondone, onextensions }: { ondone: (report: ReadyReport) => void; onextensions: () => void } = $props();

const MIN = 20;
const POLL_MS = 2000;
let shown = $state<SiteDraftState | null>(null);
let description = $state('');
let change = $state('');
let busy = $state(false);
let problem = $state('');
/** The page looked at, and what the server drew of it. */
let looking = $state('');
let html = $state('');
let timer: ReturnType<typeof setTimeout> | null = null;
let gone = false;

const kept = $derived(shown?.draft ?? null);
const site = $derived(kept?.status === 'running' ? null : (kept?.site ?? null));

/** What the server says now; asked again while the site is being written. */
async function take(next: Promise<SiteDraftState>): Promise<void> {
  const before = shown?.draft?.at;
  const was = shown?.draft?.status;
  shown = await next;
  if (gone) return;
  if (timer) clearTimeout(timer);
  timer = shown.draft?.status === 'running' ? setTimeout(() => void attempt(() => take(api.siteDraft())), POLL_MS) : null;
  if (shown.draft && shown.draft.at !== before) description = shown.draft.description;
  if (shown.draft?.status === 'done' && (was !== 'done' || shown.draft.at !== before)) {
    change = '';
    await look('');
  }
}

async function attempt(work: () => Promise<unknown>): Promise<void> {
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

async function doing(work: () => Promise<unknown>): Promise<void> {
  busy = true;
  await attempt(work);
  busy = false;
}

async function look(slug: string): Promise<void> {
  looking = slug;
  const drawn = await api.siteDraftPage(slug);
  // Another page may have been chosen while this one was drawn.
  if (looking === slug) html = drawn.html;
}

const write = (event: SubmitEvent): void => {
  event.preventDefault();
  void doing(() => take(api.askSiteDraft({ description })));
};
const again = (event: SubmitEvent): void => {
  event.preventDefault();
  void doing(() => take(api.askSiteDraft({ change })));
};
const discard = (): void => void doing(() => take(api.dropSiteDraft()));
const use = (how: 'new' | 'style' | 'pages'): void =>
  void doing(async () => {
    const done = await api.takeSiteDraft(how);
    shown = done;
    ondone(done.report);
  });

onMount(() => void attempt(() => take(api.siteDraft())));
onDestroy(() => {
  gone = true;
  if (timer) clearTimeout(timer);
});
</script>

{#if shown}
  <section class="describe" data-describe aria-labelledby="describe-heading">
    <h2 id="describe-heading">{t.describe.heading}</h2>
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
    {#if !shown.by && !site}
      <p>{t.describe.needs}</p>
      <button type="button" onclick={onextensions} data-describe-extensions>{t.ready.needsTurnOn}</button>
    {:else if kept?.status === 'running'}
      <p role="status" data-describe-running>{say(t.describe.writing, { name: shown.by ?? '' })}</p>
      <button type="button" class="quiet" disabled={busy} onclick={discard}>{t.describe.stop}</button>
    {:else}
      {#if kept?.status === 'failed'}<p class="bad" role="alert" data-describe-failed>{say(t.describe.failed, { why: kept.error })}</p>{/if}
      {#if site}
        <p>{t.describe.look}</p>
        <div class="pages" role="group" aria-label={t.describe.pagesLabel}>
          {#each site.pages as page (page.slug)}
            <button type="button" aria-pressed={looking === page.slug} onclick={() => void attempt(() => look(page.slug))} data-describe-page={page.slug}>{page.title}</button>
          {/each}
        </div>
        <iframe srcdoc={html} title={site.pages.find((p) => p.slug === looking)?.title ?? ''} sandbox="allow-same-origin" data-describe-preview></iframe>
        {#if site.fill.length}
          <div data-describe-fill>
            <h3>{t.describe.fill}</h3>
            <p class="hint">{t.describe.fillHint}</p>
            <ul>{#each site.fill as one, i (i)}<li>{one.page}: {t.describe.parts[one.part] ?? one.part}</li>{/each}</ul>
          </div>
        {/if}
        {#if site.check.length}
          <div data-describe-check>
            <h3>{t.describe.check}</h3>
            <p class="hint">{t.describe.checkHint}</p>
            <ul>{#each site.check as one, i (i)}<li>{one.page}: “{one.text}”</li>{/each}</ul>
          </div>
        {/if}
        <p class="hint">{shown.blank ? t.ready.whole : t.describe.beside}</p>
        <div class="row">
          {#if shown.blank}
            <button type="button" class="primary" disabled={busy} onclick={() => use('new')} data-describe-take="new">{busy ? t.ready.working : t.ready.take}</button>
          {:else}
            <button type="button" class="primary" disabled={busy} onclick={() => use('pages')} data-describe-take="pages">{busy ? t.ready.working : t.describe.addPages}</button>
            <button type="button" disabled={busy} onclick={() => use('style')} data-describe-take="style">{t.ready.style}</button>
          {/if}
          <button type="button" class="quiet" disabled={busy} onclick={discard} data-describe-discard>{t.describe.discard}</button>
        </div>
        {#if shown.by}
          <form onsubmit={again}>
            <label><span>{t.describe.change}</span><textarea rows="2" maxlength="1000" required bind:value={change} placeholder={t.describe.changeExample} data-describe-change></textarea></label>
            <button type="submit" disabled={busy || !change.trim()} data-describe-again>{t.describe.again}</button>
          </form>
        {/if}
      {:else}
        <form onsubmit={write}>
          <label><span>{t.describe.ask}</span><textarea rows="5" minlength={MIN} maxlength="4000" required bind:value={description} placeholder={t.describe.example} data-describe-words></textarea></label>
          <p class="hint">{say(t.describe.hint, { name: shown.by ?? '' })}</p>
          <button type="submit" class="primary" disabled={busy || description.trim().length < MIN} data-describe-go>{t.describe.go}</button>
        </form>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .describe { margin: var(--sp-4) 0 var(--sp-6); padding: var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface-lowest); }
  h2 { font-size: var(--size-l); margin: 0 0 var(--sp-2); }
  h3 { font-size: var(--size-m); margin: var(--sp-4) 0 var(--sp-1); }
  .hint { color: var(--on-surface-variant); font-size: var(--size-m); }
  .bad { color: var(--error); }
  label span { display: block; margin-bottom: var(--sp-1); }
  textarea { box-sizing: border-box; width: 100%; }
  form { margin-top: var(--sp-4); }
  ul { margin: 0; padding-left: var(--sp-4); }
  .row, .pages { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin: var(--sp-3) 0; }
  .pages button[aria-pressed='true'] { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary); }
  iframe { display: block; box-sizing: border-box; width: 100%; height: 32rem; border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface-lowest); }
</style>
