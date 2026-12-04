<script lang="ts">
/**
 * Me → Where you are signed in (ADR 0106 d3): each session with its browser,
 * its address and when it was last used; one ended at a time, or all but
 * this one.
 */
import { onMount } from 'svelte';
import { api, type SessionInfo } from './api.ts';
import { say, t } from './messages.ts';

let sessions = $state.raw<SessionInfo[] | null>(null);
let problem = $state('');
let said = $state('');
let busy = $state(false);

const when = (iso: string): string => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const how = (value: string): string => (t.sessions.how as Record<string, string>)[value] ?? '';

async function attempt(work: () => Promise<{ sessions: SessionInfo[]; ended?: number }>): Promise<void> {
  busy = true;
  problem = '';
  said = '';
  try {
    const done = await work();
    sessions = done.sessions;
    if (done.ended !== undefined) said = say(t.sessions.ended, { count: done.ended });
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}

onMount(() => void attempt(api.sessions));
</script>

<section class="sessions" data-sessions>
  <h2>{t.sessions.heading}</h2>
  <p class="hint">{t.sessions.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if said}<p class="good" role="status" data-sessions-ended>{said}</p>{/if}
  {#if sessions}
    <ul>
      {#each sessions as session (session.id)}
        <li data-session={session.current ? 'current' : 'other'}>
          <span>
            <strong>{session.agent || t.sessions.unknown}</strong>
            {#if session.current}<small class="good">{t.sessions.current}</small>{/if}
            <small>{[session.address, how(session.how), session.seenAt ? `${t.sessions.seen} ${when(session.seenAt)}` : ''].filter(Boolean).join(' · ')}</small>
          </span>
          {#if !session.current}<button type="button" class="quiet" disabled={busy} onclick={() => attempt(() => api.endSession(session.id))} data-end-session>{t.sessions.end}</button>{/if}
        </li>
      {/each}
    </ul>
    {#if sessions.length > 1}
      <button type="button" disabled={busy} onclick={() => attempt(api.endOtherSessions)} data-end-others>{t.sessions.endOthers}</button>
    {/if}
  {/if}
</section>

<style>
  .sessions { max-width: 36rem; margin-top: var(--sp-8); }
  h2 { margin: 0 0 var(--sp-2); font-size: var(--size-l); }
  ul { list-style: none; margin: var(--sp-3) 0; padding: 0; display: grid; gap: var(--sp-2); }
  li { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; justify-content: space-between; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  li span { display: flex; flex-wrap: wrap; gap: 0.2rem var(--sp-2); align-items: baseline; }
  small { color: var(--on-surface-variant); }
  .good { color: var(--success); }
  .bad { color: var(--error); }
</style>
