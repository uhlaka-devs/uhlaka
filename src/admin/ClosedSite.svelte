<script lang="ts">
/**
 * Who sees the site (ADR 0139): everyone, or one page while it is coming soon
 * or under maintenance; when it opens by itself; the link that lets someone
 * see it without an account; and the way to the page visitors get. The
 * owner's alone, like the rest of Settings.
 */
import { onMount } from 'svelte';
import type { Closed, ClosedHow, MomentValue } from '../core/index.ts';
import { api } from './api.ts';
import NeedsServer from './NeedsServer.svelte';
import { say, t } from './messages.ts';

let { closed, onchange, ondesign }: { closed: Closed | null; onchange: () => void; ondesign: () => void } = $props();

let link = $state('');
let problem = $state('');
let working = $state(false);
let copied = $state(false);

onMount(async () => {
  try {
    link = (await api.closedState()).link;
  } catch {
    link = '';
  }
});

/** A moment as the browser's date-and-time box shows it: in the owner's own hours (ADR 0107 d2). */
const local = (value: MomentValue | undefined): string => {
  if (!value?.at) return '';
  const at = new Date(value.at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
};
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const momentOf = (typed: string): MomentValue | undefined => (typed && Number.isFinite(new Date(typed).getTime()) ? { at: new Date(typed).toISOString(), zone } : undefined);

async function save(next: Closed | null): Promise<void> {
  working = true;
  problem = '';
  try {
    await api.setClosed(next);
    onchange();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    working = false;
  }
}

const choose = (how: ClosedHow | ''): Promise<void> => save(how ? { how, ...(closed?.until ? { until: closed.until } : {}) } : null);
const setUntil = (typed: string): Promise<void> => {
  if (!closed) return Promise.resolve();
  const until = momentOf(typed);
  return save({ how: closed.how, ...(until ? { until } : {}) });
};
const past = $derived(!!closed?.until && Date.parse(closed.until.at) <= Date.now());

async function makeLink(): Promise<void> {
  problem = '';
  try {
    link = (await api.newClosedLink()).link;
    copied = false;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
const whole = $derived(link ? `${location.origin}${link}` : '');
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(whole);
    copied = true;
  } catch {
    copied = false;
  }
}
</script>

<fieldset class="closed" data-closed>
  <legend>{t.closed.heading}</legend>
  {#each [['', t.closed.everyone, ''], ['soon', t.closed.soon, t.closed.soonHint], ['maintenance', t.closed.maintenance, t.closed.maintenanceHint]] as const as [how, label, hint] (how)}
    <label class="choice">
      <input type="radio" name="closed-how" checked={(closed?.how ?? '') === how} disabled={working} onchange={() => choose(how)} data-closed-how={how || 'everyone'} />
      <span><strong>{label}</strong>{#if hint}<small>{hint}</small>{/if}</span>
    </label>
  {/each}
  {#if closed}
    <p class="hint">{t.closed.youSee}</p>
    <label class="field">
      <span>{closed.how === 'soon' ? t.closed.opens : t.closed.back}</span>
      <input type="datetime-local" value={local(closed.until)} disabled={working} onchange={(e) => setUntil(e.currentTarget.value)} data-closed-until />
      <small>{say(t.closed.untilHint, { zone })}</small>
      {#if past}<small class="bad" data-closed-past>{t.closed.past}</small>{/if}
    </label>
    <p><button type="button" onclick={ondesign} data-closed-design>{t.closed.design}</button></p>
    <h4>{t.closed.link}</h4>
    <p class="hint">{t.closed.linkHint}</p>
    {#if whole}
      <div class="custom">
        <input type="text" readonly aria-label={t.closed.link} value={whole} class="grow" data-closed-link />
        <button type="button" onclick={copy} data-closed-copy>{copied ? t.closed.copied : t.closed.copy}</button>
      </div>
      <button type="button" class="quiet" onclick={makeLink} data-closed-link-new>{t.closed.linkNew}</button>
    {:else}
      <button type="button" onclick={makeLink} data-closed-link-make>{t.closed.linkMake}</button>
    {/if}
    <NeedsServer what="closed" />
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</fieldset>

<style>
  .closed { border: 0; padding: 0; margin: 0 0 var(--sp-4); }
  .closed legend { font: var(--title-s); margin-bottom: var(--sp-2); }
  .closed .choice { display: flex; align-items: flex-start; gap: var(--sp-2); margin-bottom: var(--sp-2); cursor: pointer; }
  .closed .choice input { margin-top: 0.2rem; }
  .closed .choice span { display: grid; gap: 2px; }
  .closed small { display: block; color: var(--on-surface-variant); }
  .closed .bad { color: var(--error); }
  .closed h4 { margin: var(--sp-3) 0 var(--sp-1); }
</style>
