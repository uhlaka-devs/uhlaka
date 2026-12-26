<script lang="ts">
/**
 * Settings → Performance (ADR 0044 d4): where the site's processes share the
 * pages they built, the counters that limit tries, the clock's lock and who is
 * signed in. Valkey on a server; without it, each process keeps its own.
 */
import { onMount } from 'svelte';
import { api, type Performance } from './api.ts';
import { say, t } from './messages.ts';
import type { RequestKind } from '../site/metrics.ts';

let shown = $state<Performance | null>(null);
let address = $state('');
let tested = $state('');
let good = $state(false);
let problem = $state('');

onMount(async () => {
  try {
    shown = await api.performance();
    address = shown.address;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
});

async function test(): Promise<void> {
  tested = '…';
  const { test: answer } = await api.testValkey(address.trim());
  good = answer.ok;
  tested = answer.ok ? say(t.performance.answered, { ms: answer.ms }) : say(t.performance.silent, { error: answer.error });
}

/** The kinds of request, in the order they are shown. */
const KINDS: RequestKind[] = ['page', 'visitor', 'extension', 'api', 'mcp', 'admin', 'operator'];

/** Hours and minutes since this process started, in words a person reads. */
const uptime = (seconds: number): string => (seconds >= 3600 ? `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min` : `${Math.max(1, Math.floor(seconds / 60))} min`);

async function save(): Promise<void> {
  try {
    shown = { ...(shown ?? {}), ...(await api.setValkey(address.trim())) };
    address = shown.address;
    problem = '';
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
</script>

<h3>{t.performance.heading}</h3>
{#if shown}
  <p class="hint" data-valkey-state={shown.status.kind === 'local' ? 'local' : shown.status.up ? 'up' : 'down'}>
    {#if shown.status.kind === 'local'}
      {t.performance.local}
    {:else if shown.status.up}
      {say(t.performance.up, { address: shown.status.address })}
    {:else}
      <strong class="bad">{say(t.performance.down, { address: shown.status.address, error: shown.status.error })}</strong>
    {/if}
  </p>
  <label class="field">
    <span>{t.performance.address}</span>
    <input type="text" inputmode="url" bind:value={address} placeholder="redis://127.0.0.1:6379" readonly={shown.fromEnvironment} data-valkey-address />
  </label>
  {#if shown.fromEnvironment}<small>{t.performance.fromEnvironment}</small>{/if}
  <div class="row">
    <button type="button" onclick={test} data-valkey-test>{t.performance.test}</button>
    {#if !shown.fromEnvironment}<button type="button" onclick={save} disabled={address.trim() === shown.address} data-valkey-save>{t.performance.save}</button>{/if}
  </div>
  {#if tested}<p class={{ bad: !good && tested !== '…' }} role="status" data-valkey-tested>{tested}</p>{/if}
{/if}
{#if shown?.health}
  {const health = $derived(shown.health)}
  {const checks = $derived(health.checks)}
  <h3>{t.performance.healthHeading}</h3>
  <p class={{ bad: health.status !== 'ok' }} data-health={health.status}>
    {health.status === 'ok' ? t.performance.healthOk : health.status === 'degraded' ? t.performance.healthDegraded : t.performance.healthDown}
  </p>
  <dl class="checks">
    <dt>{t.performance.database}</dt>
    <dd class={{ bad: !checks.database.ok }} data-health-check="database">{checks.database.ok ? say(t.performance.databaseOk, { ms: checks.database.ms ?? 0 }) : t.performance.databaseDown}</dd>
    <dt>{t.performance.shared}</dt>
    <dd class={{ bad: !checks.shared.ok }} data-health-check="shared">{checks.shared.kind === 'local' ? t.performance.sharedLocal : checks.shared.kind === 'd1' ? t.performance.sharedD1 : checks.shared.ok ? t.performance.sharedValkey : t.performance.sharedValkeyDown}</dd>
    {#if checks.clock}
      <dt>{t.performance.clock}</dt>
      <dd class={{ bad: !checks.clock.ok }} data-health-check="clock">{!checks.clock.ok ? t.performance.clockLate : checks.clock.secondsAgo === null ? t.performance.clockFirst : say(t.performance.clockOk, { seconds: checks.clock.secondsAgo })}</dd>
    {/if}
    <dt>{t.performance.extensions}</dt>
    <dd class={{ bad: !checks.extensions.ok }} data-health-check="extensions">{checks.extensions.stopped ? say(t.performance.extensionsStopped, { on: checks.extensions.on, stopped: checks.extensions.stopped }) : say(t.performance.extensionsOk, { on: checks.extensions.on })}</dd>
    {#if checks.backup}
      <dt>{t.performance.backup}</dt>
      <dd class={{ bad: !checks.backup.ok }} data-health-check="backup">
        {!checks.backup.on ? t.performance.backupOff : !checks.backup.ok ? t.performance.backupLate : checks.backup.hoursAgo === null ? t.performance.backupNone : say(t.performance.backupOk, { hours: checks.backup.hoursAgo })}
      </dd>
    {/if}
  </dl>
{/if}
{#if shown?.numbers}
  {const numbers = $derived(shown.numbers)}
  {const all = $derived(numbers.cache.hits + numbers.cache.misses)}
  <h3>{t.performance.numbersHeading}</h3>
  <p class="hint">{say(t.performance.numbersIntro, { time: uptime(numbers.uptimeSeconds), memory: Math.round(numbers.memory.rss / 1024 / 1024) })}</p>
  {#if numbers.times.length}
    <table data-metrics-requests>
      <thead><tr><th>{t.performance.kind}</th><th>{t.performance.count}</th><th>{t.performance.average}</th><th>{t.performance.p95}</th></tr></thead>
      <tbody>
        {#each KINDS.filter((k) => numbers.times.some((one) => one.kind === k)) as kind (kind)}
          {const one = $derived(numbers.times.find((x) => x.kind === kind))}
          {#if one}<tr><td>{t.performance.kinds[kind]}</td><td>{one.count}</td><td>{one.averageMs} ms</td><td>{one.p95Ms === null ? '> 10 s' : `${one.p95Ms} ms`}</td></tr>{/if}
        {/each}
      </tbody>
    </table>
  {/if}
  <p>{say(t.performance.builds, { count: numbers.builds.count, ms: numbers.builds.lastMs ?? 0, failed: numbers.builds.failed })}</p>
  <p>{say(t.performance.cache, { share: all ? Math.round((numbers.cache.hits / all) * 100) : 0, hits: numbers.cache.hits, all })}</p>
  {#if shown.waiting}<p data-metrics-waiting>{say(t.performance.waiting, { later: shown.waiting.later, mail: shown.waiting.mail, webhooks: shown.waiting.webhooks })}</p>{/if}
  {#if Object.keys(numbers.extensions).length}
    <table data-metrics-extensions>
      <thead><tr><th>{t.performance.extensionRuns}</th><th>{t.performance.runs}</th><th>{t.performance.kept}</th><th>{t.performance.dropped}</th><th>{t.performance.crashes}</th><th>{t.performance.busy}</th></tr></thead>
      <tbody>
        {#each Object.entries(numbers.extensions) as [name, one] (name)}
          <tr><td>{name}</td><td>{one.runs}</td><td>{one.kept}</td><td>{one.dropped}</td><td class={{ bad: one.crashes > 0 }}>{one.crashes}</td><td>{one.refused}</td></tr>
        {/each}
      </tbody>
    </table>
  {/if}
  <p class="hint">{say(t.performance.monitor, { health: '/_/health', metrics: '/_/metrics' })}</p>
{/if}
{#if problem}<p class="bad" role="alert">{problem}</p>{/if}

<style>
  h3 { margin: var(--sp-4) 0 var(--sp-2); font-size: var(--size-m); }
  .field { display: grid; gap: 0.15rem; font-size: var(--size-s); }
  .row { display: flex; gap: var(--sp-2); margin-top: var(--sp-2); }
  p { font-size: var(--size-m); }
  .bad { color: var(--error); }
  .checks { display: grid; grid-template-columns: max-content 1fr; gap: 0.15rem var(--sp-3); margin: 0; font-size: var(--size-s); }
  .checks dt { color: var(--on-surface-variant); }
  .checks dd { margin: 0; }
  table { border-collapse: collapse; font-size: var(--size-s); margin: var(--sp-2) 0; }
  th, td { text-align: start; padding: 0.15rem var(--sp-2) 0.15rem 0; }
  th { font-weight: 600; }
</style>
