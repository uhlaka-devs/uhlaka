<script lang="ts">
/**
 * People → Activity (ADR 0106 d2), for the owner: who did what, when, newest
 * first; everyone's or one person's, fifty at a time. A change made with a
 * key says the key's name: a program or an AI agent did it.
 */
import { onMount } from 'svelte';
import { api, type ActivityLine, type People } from './api.ts';
import { t } from './messages.ts';

let { people }: { people: People } = $props();

let lines = $state.raw<ActivityLine[]>([]);
let who = $state('');
let more = $state(false);
let problem = $state('');

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** An action in words: one of the account's, or a part of the site and what was done to it. */
function said(action: string): string {
  const own = (t.activity.actions as Record<string, string>)[action.replace(/[.-]/g, '_')];
  if (own) return own;
  const [area = '', verb = ''] = action.split('.');
  const areaWord = (t.activity.areas as Record<string, string>)[area.replace(/-/g, '_')] ?? area;
  const verbWord = (t.activity.verbs as Record<string, string>)[verb] ?? verb;
  return `${areaWord}: ${verbWord}`;
}

/** Signing in says how: with a password, a code, a passkey. */
const HOW_OF = new Set(['signed-in', 'sign-in-failed']);
const how = (value: string): string => (t.sessions.how as Record<string, string>)[value] ?? value;

async function load(before = ''): Promise<void> {
  problem = '';
  try {
    const page = (await api.activity({ user: who, before })).activity;
    lines = before ? [...lines, ...page] : page;
    more = page.length === 50;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

onMount(() => void load());
</script>

<section class="activity" data-activity>
  <h2>{t.activity.heading}</h2>
  <p class="hint">{t.activity.intro}</p>
  <label class="field">
    <span>{t.activity.whose}</span>
    <select bind:value={who} onchange={() => load()} data-activity-who>
      <option value="">{t.activity.everyone}</option>
      {#each people.users as user (user.id)}<option value={user.id}>{user.name || user.email}</option>{/each}
    </select>
  </label>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if lines.length}
    <table>
      <thead><tr><th>{t.activity.when}</th><th>{t.activity.who}</th><th>{t.activity.what}</th><th>{t.activity.where}</th></tr></thead>
      <tbody>
        {#each lines as line (line.id)}
          <tr data-activity-line={line.action}>
            <td>{when(line.at)}</td>
            <td>{line.who || '—'}{#if line.via}<small> · {t.activity.via} {line.via}</small>{/if}</td>
            <td>{said(line.action)}{#if line.target}{' · '}{#if HOW_OF.has(line.action)}{how(line.target)}{:else}<code>{line.target}</code>{/if}{/if}</td>
            <td><small>{line.address}</small></td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if more}<button type="button" class="quiet" onclick={() => load(lines.at(-1)?.id ?? '')} data-activity-more>{t.activity.more}</button>{/if}
  {:else if !problem}
    <p data-activity-empty>{t.activity.empty}</p>
  {/if}
</section>

<style>
  .activity { max-width: 56rem; margin-top: var(--sp-8); }
  h2 { margin: 0 0 var(--sp-2); font-size: var(--size-l); }
  .field { display: inline-grid; gap: 0.2rem; margin: var(--sp-2) 0 var(--sp-3); }
  .field span { font-size: var(--size-s); color: var(--on-surface-variant); }
  table { width: 100%; border-collapse: collapse; font-size: var(--size-s); }
  th, td { text-align: left; padding: var(--sp-1) var(--sp-2); border-bottom: 1px solid var(--outline-variant); vertical-align: top; }
  th { color: var(--on-surface-variant); font-weight: 500; }
  code { word-break: break-all; }
  small { color: var(--on-surface-variant); }
  .bad { color: var(--error); }
</style>
