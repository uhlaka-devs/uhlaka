<script lang="ts">
/**
 * Statistics (ADR 0053), kept by an extension the program carries (ADR 0062
 * d8): its report, drawn here for the owner and the editors. Without it, the
 * owner is shown what it asks for and installs it with one button; nothing is
 * counted until then, and what was counted before waits for it. Every other
 * extension's report is a tab here, beside the visits (ADR 0089 d2).
 */
import { onMount } from 'svelte';
import { api, type ExtensionInfo, type StatsState } from './api.ts';
import ExtensionOfferBox from './ExtensionOffer.svelte';
import { adminLanguage, say, t } from './messages.ts';
import ViewPart from './ViewPart.svelte';
import NeedsServer from './NeedsServer.svelte';

let { onchange, onopen = () => {} }: { onchange?: (next: ExtensionInfo[]) => void; /** A button that opens another of an extension's views. */ onopen?: (name: string, view: string) => void } = $props();

let shown = $state.raw<StatsState | null>(null);
let problem = $state('');

async function attempt(work: () => Promise<StatsState>): Promise<void> {
  problem = '';
  try {
    shown = await work();
    onchange?.(shown.extensions);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
onMount(() => void attempt(() => api.stats()));

const extension = $derived(shown?.extensions.find((e) => e.name === 'stats') ?? null);
const report = $derived(extension?.views?.find((v) => v.type === 'report') ?? null);
/** The other extensions' screens placed in Statistics, each a tab after the visits. */
const others = $derived((shown?.extensions ?? []).filter((e) => e.enabled && e.name !== 'stats').flatMap((e) => (e.views ?? []).filter((v) => v.place === 'stats').map((doc) => ({ extension: e, doc }))));
/** The tab open: '' for the visits, or an extension's screen. */
let tab = $state('');
const opened = $derived(others.find(({ extension, doc }) => `${extension.name}/${doc.id}` === tab) ?? null);
const word = (e: ExtensionInfo, text: string): string => e.messages[adminLanguage()]?.[text] || e.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;
</script>

<section class="stats" data-stats>
  <h1>{t.stats.heading}</h1>
  <NeedsServer what="stats" />
  <p class="hint">{t.stats.intro}</p>
  {#if others.length}
    <div class="tabs" role="tablist" data-stats-tabs>
      <button type="button" role="tab" aria-selected={tab === ''} class={{ on: tab === '' }} onclick={() => (tab = '')} data-stats-tab="">{t.stats.visits}</button>
      {#each others as { extension: e, doc } (`${e.name}/${doc.id}`)}
        <button type="button" role="tab" aria-selected={tab === `${e.name}/${doc.id}`} class={{ on: tab === `${e.name}/${doc.id}` }} onclick={() => (tab = `${e.name}/${doc.id}`)} data-stats-tab={`${e.name}/${doc.id}`}>{word(e, doc.title)}</button>
      {/each}
    </div>
  {/if}
  {#if opened}
    {#key tab}<ViewPart extension={opened.extension} view={{ ...opened.doc, title: undefined }} onnavigate={(id) => onopen(opened.extension.name, id)} />{/key}
  {:else if shown}
    {#if shown.offer}
      <p data-stats-offer={shown.installed ? 'update' : 'install'}>{shown.installed ? t.stats.update : t.stats.extension}</p>
      {const offer = $derived(shown.offer)}
      <ExtensionOfferBox {offer} onaccept={() => attempt(() => api.installStats(offer.sha256))} />
    {:else if !shown.installed}
      <p data-stats-missing>{t.stats.ownerInstalls}</p>
    {/if}
    {#if shown.installed && !shown.installed.enabled}
      <p data-stats-off>{t.stats.off}</p>
    {:else if extension && report}
      {#key extension.version}<ViewPart {extension} view={{ ...report, title: undefined }} onnavigate={() => {}} />{/key}
      <p class="hint">{t.stats.visitorsHint}</p>
      <p class="hint" data-stats-zone>{say(t.stats.zone, { zone: shown.zone })}</p>
    {/if}
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .stats { max-width: 920px; padding: var(--sp-6) var(--sp-8); }
  h1 { font-size: var(--size-xl); margin: 0 0 var(--sp-2); }
  .hint { color: var(--on-surface-variant); font-size: var(--size-m); }
  .bad { color: var(--error); font-size: var(--size-m); }
  .tabs { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin: var(--sp-3) 0 var(--sp-3); border-bottom: 1px solid var(--outline-variant); }
  .tabs button { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
  .tabs button.on { background: var(--secondary-container); border-color: var(--primary); }
</style>
