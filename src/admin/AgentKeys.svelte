<script lang="ts">
/**
 * Me → AI agents, what each key can do (ADR 0108 d3): every key the person
 * may see (their own; everyone's, for the owner), each said in sentences:
 * what it may do, as whom it acts, when it was last used, and what it did
 * lately in the activity log. Paused, a key is refused at once and nothing
 * else of it changes; resumed, it works as it did. Removed, it is gone.
 */
import { onMount } from 'svelte';
import { api, type ApiKeyInfo, type ActivityLine } from './api.ts';
import { say, t } from './messages.ts';

let { owner, keys = $bindable([]) }: { owner: boolean; keys?: ApiKeyInfo[] } = $props();

const CAN = ['read', 'write', 'publish', 'media', 'activity', 'metrics'] as const;
let lately = $state<Record<string, Omit<ActivityLine, 'address'>[]>>({});
let problem = $state('');

const day = (at: string): string => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
const when = (at: string): string => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const roleWord = (role: string): string => (t.people as Record<string, unknown>)[role] as string ?? role;
/** An action in words, as People → Activity says it. */
function said(action: string): string {
  const own = (t.activity.actions as Record<string, string>)[action.replace(/[.-]/g, '_')];
  if (own) return own;
  const [area = '', verb = ''] = action.split('.');
  return `${(t.activity.areas as Record<string, string>)[area.replace(/-/g, '_')] ?? area}: ${(t.activity.verbs as Record<string, string>)[verb] ?? verb}`;
}
/** As whom a key acts, in a sentence. */
function actsAs(key: ApiKeyInfo): string {
  if (key.review) return t.agents.asContributor;
  const role = roleWord(key.role ?? '');
  return key.mine ? say(t.agents.asOwn, { role }) : say(t.agents.asPerson, { name: key.person ?? '', role });
}

async function attempt(work: () => Promise<void>): Promise<void> {
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

onMount(() =>
  attempt(async () => {
    keys = (await api.apiKeys()).keys;
  }),
);

const pause = (key: ApiKeyInfo, paused: boolean) =>
  attempt(async () => {
    keys = (await api.pauseApiKey(key.id, paused)).keys;
  });
const remove = (key: ApiKeyInfo) => {
  if (!confirm(say(t.keys.removeConfirm, { name: key.name }))) return;
  return attempt(async () => {
    keys = (await api.removeApiKey(key.id)).keys;
  });
};
const show = (key: ApiKeyInfo) =>
  attempt(async () => {
    if (lately[key.id]) {
      const { [key.id]: _gone, ...rest } = lately;
      lately = rest;
      return;
    }
    lately = { ...lately, [key.id]: (await api.keyActivity(key.id)).activity };
  });
</script>

<section class="agent-keys" data-agent-keys>
  <h3>{t.agents.listHeading}</h3>
  <p class="hint">{owner ? t.agents.listIntroOwner : t.agents.listIntro}</p>
  {#if keys.length}
    <ul>
      {#each keys as key (key.id)}
        <li class={{ paused: key.pausedAt }} data-agent-key={key.name}>
          <div class="head">
            <strong>{key.name}</strong>
            {#if key.pausedAt}<span class="tag" data-agent-key-paused>{t.keys.pausedTag}</span>{/if}
            {#if key.endsAt}<span class="tag" data-agent-key-ends>{say(Date.parse(key.endsAt) <= Date.now() ? t.keys.ended : t.keys.ends, { date: day(key.endsAt) })}</span>{/if}
          </div>
          <ul class="can">
            {#each CAN.filter((scope) => key.scopes.includes(scope)) as scope (scope)}<li>{t.agents.can[scope]}</li>{/each}
          </ul>
          <p>{actsAs(key)}</p>
          <small>{say(t.keys.created, { date: day(key.createdAt) })} · {key.usedAt ? say(t.keys.used, { date: day(key.usedAt) }) : t.keys.unused}</small>
          {#if key.pausedAt}<p class="hint" role="status">{say(t.agents.paused, { date: day(key.pausedAt) })}</p>{/if}
          {#if lately[key.id]}
            {#if lately[key.id]?.length}
              <ol class="lately" data-agent-key-lately>
                {#each lately[key.id] ?? [] as line (line.id)}<li><time datetime={line.at}>{when(line.at)}</time> {said(line.action)}{#if line.target} · {line.target}{/if}</li>{/each}
              </ol>
            {:else}
              <p class="hint" data-agent-key-lately>{t.agents.latelyNone}</p>
            {/if}
          {/if}
          <div class="actions">
            <button type="button" class="quiet" onclick={() => show(key)} data-agent-key-show>{lately[key.id] ? t.agents.latelyHide : t.agents.lately}</button>
            {#if key.pausedAt}
              <button type="button" onclick={() => pause(key, false)} data-agent-key-resume>{t.agents.resume}</button>
            {:else}
              <button type="button" onclick={() => pause(key, true)} data-agent-key-pause>{t.agents.pause}</button>
            {/if}
            <button type="button" class="quiet" onclick={() => remove(key)} data-agent-key-remove>{t.keys.remove}</button>
          </div>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="hint">{t.agents.none}</p>
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .agent-keys { display: grid; gap: var(--sp-2); }
  h3 { margin: var(--sp-2) 0 0; font-size: var(--size-l, 1.15rem); }
  p { margin: 0; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-2); }
  li[data-agent-key] { display: grid; gap: var(--sp-1); padding: var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--radius-m, 8px); }
  li.paused { border-style: dashed; }
  .head { display: flex; gap: var(--sp-2); align-items: center; }
  .tag { font-size: var(--size-s, 0.85rem); padding: 0 var(--sp-2); border-radius: 999px; background: var(--surface-container-high, var(--outline-variant)); }
  .can { list-style: disc; padding-left: 1.2rem; gap: 0; }
  small { color: var(--on-surface-variant); }
  .lately { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.15rem; font-size: var(--size-s, 0.85rem); }
  .lately time { color: var(--on-surface-variant); }
  .actions { display: flex; gap: var(--sp-2); flex-wrap: wrap; }
</style>
