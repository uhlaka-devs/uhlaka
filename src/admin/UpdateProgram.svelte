<script lang="ts">
/**
 * The update button (ADR 0167), under "Uhlaka's version" on the Security
 * screen: what the newer version brings, and either the button, which asks
 * the server and waits for the site to come back with the new version, or
 * how this installation is updated when the admin cannot do it.
 */
import { onDestroy, onMount } from 'svelte';
import { api, type ProgramUpdate } from './api.ts';
import { say, t } from './messages.ts';

let info = $state<ProgramUpdate | null>(null);
let confirming = $state(false);
let phase = $state<'idle' | 'running' | 'slow' | 'done' | 'failed' | 'newest'>('idle');
let problem = $state('');
let now = $state('');
let timer: ReturnType<typeof setTimeout> | null = null;

const u = t.security.update;
const COMMANDS: Partial<Record<ProgramUpdate['way'], string>> = {
  setup: 'sudo uhlaka update\nsudo systemctl restart uhlaka',
  docker: 'docker compose up -d --build',
  cloudflare: 'uhlaka update',
  sources: 'git pull && bun install',
  computer: 'uhlaka update',
};

onMount(async () => {
  try {
    info = await api.programUpdate();
    // An update asked for before this page was opened, still going.
    const ended = info.status && info.status.at >= info.asked && info.status.state !== 'running';
    if (info.asked && !ended) watch(info.asked, info.version, Date.now());
  } catch {
    info = null;
  }
});
onDestroy(() => {
  if (timer) clearTimeout(timer);
});

async function start(): Promise<void> {
  if (!info) return;
  confirming = false;
  problem = '';
  try {
    const { asked } = await api.updateProgram();
    watch(asked, info.version, Date.now());
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

/** Asks every few seconds until the site answers with another version, or root says the update failed. While it restarts, nothing answers: that is expected. */
function watch(asked: string, from: string, started: number): void {
  phase = Date.now() - started > 5 * 60_000 ? 'slow' : 'running';
  timer = setTimeout(async () => {
    try {
      const seen = await api.programUpdate();
      const after = seen.status && seen.status.at >= asked ? seen.status : null;
      if (seen.version !== from) {
        now = seen.version;
        phase = 'done';
        return;
      }
      if (after?.state === 'failed') {
        problem = (after.message ?? '').replace(/\.$/, '');
        phase = 'failed';
        return;
      }
      if (after?.state === 'newest') {
        phase = 'newest';
        return;
      }
    } catch {
      // The site is restarting.
    }
    watch(asked, from, started);
  }, 3000);
}
</script>

{#if info && (info.newer || phase !== 'idle')}
  <div class="update" data-program-update={info.way}>
    {#if info.notes?.body}
      <details>
        <summary>{say(u.whatsNew, { version: info.latest })}</summary>
        <div class="notes">{info.notes.body}</div>
      </details>
    {/if}
    {#if info.notes?.url}<p><a href={info.notes.url} target="_blank" rel="noreferrer">{say(u.notes, { version: info.latest })}</a></p>{/if}

    {#if phase === 'running' || phase === 'slow'}
      <p role="status" data-update-running>{say(u.running, { version: info.latest })}</p>
      {#if phase === 'slow'}<p class="hint">{u.slow}</p>{/if}
    {:else if phase === 'done'}
      <p role="status" data-update-done>{say(u.done, { version: now })}</p>
      <p class="hint">{u.extensions}</p>
      <button type="button" onclick={() => location.reload()}>{u.reload}</button>
    {:else if phase === 'failed'}
      <p class="bad" role="alert" data-update-failed>{say(u.failed, { message: problem })}</p>
    {:else if phase === 'newest'}
      <p role="status">{u.newest}</p>
    {:else if info.way === 'button'}
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      {#if confirming}
        <p>{u.confirm}</p>
        <div class="row">
          <button type="button" onclick={start} data-update-yes>{u.yes}</button>
          <button type="button" class="quiet" onclick={() => (confirming = false)}>{u.cancel}</button>
        </div>
      {:else}
        <button type="button" onclick={() => (confirming = true)} data-update-button>{say(u.button, { version: info.latest })}</button>
      {/if}
    {:else}
      <p>{say((u as Record<string, string>)[info.way] ?? '', { version: info.latest })}</p>
      {#if COMMANDS[info.way]}<pre data-update-command>{COMMANDS[info.way]}</pre>{/if}
    {/if}
  </div>
{/if}

<style>
  .update { margin-top: var(--sp-3); display: grid; gap: var(--sp-2); justify-items: start; }
  .update p { margin: 0; }
  details { width: 100%; }
  summary { cursor: pointer; font: var(--label-l); }
  .notes { white-space: pre-wrap; max-height: 20rem; overflow: auto; margin-top: var(--sp-2); padding: var(--sp-2) var(--sp-3); border-radius: var(--shape-sm); background: var(--surface-high); font: var(--body-s); }
  pre { margin: 0; padding: var(--sp-2) var(--sp-3); border-radius: var(--shape-sm); background: var(--surface-high); white-space: pre-wrap; user-select: all; }
  .row { display: flex; gap: var(--sp-2); }
  .bad { color: var(--error); }
</style>
