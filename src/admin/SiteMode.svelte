<script lang="ts">
/**
 * A new site's first screen (ADR 0086 d2): how visitors reach it, asked once,
 * before anything else in the admin. The choice is made for the person from
 * where Uhlaka runs: files on their own computer, served on a server. With
 * files, the host's steps follow (d3), or are left for later. After it, the
 * admin shows only what belongs to the choice, and Settings does not carry it.
 */
import { onMount } from 'svelte';
import type { Site } from '../core/index.ts';
import { api, type UploadStatus } from './api.ts';
import StaticHost from './StaticHost.svelte';
import { say, t } from './messages.ts';

let { site, status, ondone }: { site: Site; status: UploadStatus; ondone: () => void } = $props();

let reach = $state<'served' | 'files'>('served');
let step = $state(1);
let busy = $state(false);
let problem = $state('');
/** What a static host will not do on this site, said under the choice (d2). */
let loses = $state<string[] | null>(null);

onMount(() => {
  reach = status.local ? 'files' : 'served';
  void api
    .check()
    .then((answer) => (loses = answer.check.server ?? []))
    .catch(() => (loses = null));
});

/** Served, or files with the host left for later: the way is saved, and the admin opens. */
async function keep(chosen: 'served' | 'files'): Promise<void> {
  busy = true;
  problem = '';
  try {
    const shown = await api.deploy();
    await api.setDeploy({ ...shown.settings, reach: chosen, host: null, chosen: true });
    ondone();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}
</script>

<main class="first" data-site-mode>
  <div class="box">
    <p class="step">{say(t.deploy.firstStep, { n: step, of: reach === 'files' ? 2 : 1 })}</p>
    {#if step === 1}
      <h1>{t.deploy.reachAsk}</h1>
      <div class="cards two" role="radiogroup" aria-label={t.deploy.reach}>
        <button type="button" class="card" class:sel={reach === 'served'} role="radio" aria-checked={reach === 'served'} onclick={() => (reach = 'served')} data-deploy-reach="served">
          <strong>{t.deploy.served}</strong><small>{t.deploy.servedHint}</small>
        </button>
        <button type="button" class="card" class:sel={reach === 'files'} role="radio" aria-checked={reach === 'files'} onclick={() => (reach = 'files')} data-deploy-reach="files">
          <strong>{t.deploy.files}</strong><small>{t.deploy.filesHint}</small>
        </button>
      </div>
      <p class="note" data-site-mode-where>{status.local ? t.deploy.firstLocal : t.deploy.firstServer}</p>
      {#if reach === 'files' && loses}
        <div class:loses={loses.length > 0} data-deploy-loses>
          {#if loses.length}
            <p>{t.deploy.loses}</p>
            <ul>{#each loses as what (what)}<li data-server-only={what}>{t.check.serverOnly[what]}</li>{/each}</ul>
          {:else}
            <p class="hint">{t.deploy.losesNone}</p>
          {/if}
        </div>
      {/if}
      <p class="hint">{t.deploy.firstOnce}</p>
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      <div class="row">
        {#if reach === 'files'}
          <button type="button" class="primary" onclick={() => (step = 2)} data-site-mode-next>{t.deploy.next}</button>
        {:else}
          <button type="button" class="primary" onclick={() => keep('served')} disabled={busy} data-site-mode-served>{t.deploy.firstDone}</button>
        {/if}
      </div>
    {:else}
      <h1>{t.deploy.firstWhere}</h1>
      <p class="hint">{t.deploy.intro}</p>
      <StaticHost {site} first onchanged={ondone} onlater={() => keep('files')} />
      <button type="button" class="quiet back" onclick={() => (step = 1)} data-site-mode-back>← {t.deploy.back}</button>
    {/if}
  </div>
</main>

<style>
  .first { display: grid; justify-items: center; align-content: start; min-height: 100vh; padding: var(--sp-8) var(--sp-4); box-sizing: border-box; background: var(--surface-container); }
  .box { box-sizing: border-box; width: min(100%, 46rem); padding: var(--sp-6); background: var(--surface); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); }
  h1 { margin: 0 0 var(--sp-3); font: var(--headline-s); }
  .step { margin: 0 0 var(--sp-1); color: var(--on-surface-variant); font: var(--label-l); }
  .hint { color: var(--on-surface-variant); font-size: var(--size-m); }
  .note { margin: var(--sp-2) 0; padding: var(--sp-2) var(--sp-3); border-radius: var(--shape-sm); background: var(--primary-container); color: var(--on-primary-container); font-size: var(--size-m); }
  .cards { display: grid; gap: var(--sp-2); margin: var(--sp-2) 0 var(--sp-3); }
  .cards.two { grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); }
  :global(.editor) .card { display: grid; justify-content: stretch; justify-items: start; align-content: start; gap: var(--sp-1); min-height: 5rem; padding: var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface); color: var(--on-surface); font: var(--title-s); text-align: start; }
  :global(.editor) .card small { font: var(--body-s); color: var(--on-surface-variant); }
  :global(.editor) .card.sel { border: 2px solid var(--primary); background: var(--primary-container); color: var(--on-primary-container); }
  .loses { margin: var(--sp-2) 0; padding: var(--sp-2) var(--sp-3); background: var(--warning-container); border: 1px solid var(--warning); border-radius: var(--shape-sm); font-size: var(--size-m); }
  .loses p { margin: 0 0 var(--sp-1); }
  .loses ul { margin: 0; padding-left: var(--sp-5); }
  .row { display: flex; gap: var(--sp-2); margin-top: var(--sp-3); }
  .back { margin-top: var(--sp-4); }
  .bad { color: var(--error); }
</style>
