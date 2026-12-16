<script lang="ts">
/**
 * Me → API keys (ADR 0101 d2): keys another program uses to act as this
 * person, with no more than their role and only what the key allows. The
 * secret is shown once, when the key is made. The owner sees everyone's keys
 * and may remove any, and chooses which other sites' pages may call the API
 * from a browser (d4).
 */
import { onMount } from 'svelte';
import { api, type ApiKeyInfo, type ApiLimits } from './api.ts';
import { say, t } from './messages.ts';
import { API_KEY_DAYS } from '../site/api-keys.ts';

let { owner }: { owner: boolean } = $props();

const SCOPES = ['read', 'write', 'publish', 'media', 'activity', 'metrics'] as const;
/** Reading the activity log and the server's numbers is for the owner's keys only (ADR 0108 d2, ADR 0110 d4). */
const offered = $derived(SCOPES.filter((scope) => (scope !== 'activity' && scope !== 'metrics') || owner));
let keys = $state<ApiKeyInfo[]>([]);
let name = $state('');
let scopes = $state<Record<string, boolean>>({ read: true, write: false, publish: false, media: false, activity: false, metrics: false });
let review = $state(false);
/** How long the key works (ADR 0133 d4): 0 for no end. */
let days = $state(0);
let secret = $state('');
let copied = $state(false);
let origins = $state('');
let preview = $state('');
let originsSaved = $state(false);
/** How often the API may be called (ADR 0140 d4), and the program's own numbers beside them. */
let limits = $state<ApiLimits>({ address: 120, key: 600, writes: 60 });
let defaults = $state<ApiLimits>({ address: 120, key: 600, writes: 60 });
let problem = $state('');

const day = (at: string): string => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });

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
    if (owner) {
      const shown = await api.apiOrigins();
      origins = shown.origins.join('\n');
      preview = shown.preview;
      limits = shown.limits;
      defaults = shown.defaults;
    }
  }),
);

const make = (event: SubmitEvent) => {
  event.preventDefault();
  return attempt(async () => {
    const made = await api.makeApiKey(name, offered.filter((s) => scopes[s]), review, days);
    keys = made.keys;
    secret = made.secret;
    copied = false;
    name = '';
  });
};
const copy = () =>
  attempt(async () => {
    await navigator.clipboard.writeText(secret);
    copied = true;
  });
const remove = (key: ApiKeyInfo) => {
  if (!confirm(say(t.keys.removeConfirm, { name: key.name }))) return;
  return attempt(async () => {
    keys = (await api.removeApiKey(key.id)).keys;
  });
};
const saveOrigins = (event: SubmitEvent) => {
  event.preventDefault();
  return attempt(async () => {
    const saved = await api.setApiOrigins(origins, preview, limits);
    origins = saved.origins.join('\n');
    preview = saved.preview;
    limits = saved.limits;
    originsSaved = true;
  });
};
</script>

<section class="keys" data-api-keys>
  <h2>{t.keys.heading}</h2>
  <p class="hint">{t.keys.intro}</p>
  <p class="hint">{say(t.keys.docs, { address: `${location.origin}/api/v1/openapi.json` })}</p>

  {#if secret}
    <div class="made" role="status" data-api-key-made>
      <strong>{t.keys.madeTitle}</strong>
      <div class="row">
        <input type="text" readonly value={secret} aria-label={t.keys.madeTitle} onfocus={(e) => e.currentTarget.select()} data-api-key-secret />
        <button type="button" onclick={copy}>{copied ? t.keys.copied : t.keys.copy}</button>
      </div>
      <p class="hint">{t.keys.madeHint}</p>
      <button type="button" class="quiet" onclick={() => (secret = '')}>{t.keys.done}</button>
    </div>
  {/if}

  {#if keys.length}
    <ul data-api-key-list>
      {#each keys as key (key.id)}
        <li>
          <div>
            <strong>{key.name}</strong>
            {#if !key.mine && key.person}<span class="hint">{say(t.keys.of, { name: key.person })}</span>{/if}
            <small>
              {key.scopes.map((s) => t.keys[s as (typeof SCOPES)[number]]).join(', ')}{#if key.review} · {t.keys.reviewTag}{/if}{#if key.pausedAt} · <span data-api-key-paused>{t.keys.pausedTag}</span>{/if}{#if key.endsAt} · <span data-api-key-ends>{say(Date.parse(key.endsAt) <= Date.now() ? t.keys.ended : t.keys.ends, { date: day(key.endsAt) })}</span>{/if}
              · {say(t.keys.created, { date: day(key.createdAt) })} · {key.usedAt ? say(t.keys.used, { date: day(key.usedAt) }) : t.keys.unused}
            </small>
          </div>
          <button type="button" class="quiet" onclick={() => remove(key)} data-api-key-remove>{t.keys.remove}</button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="hint">{t.keys.none}</p>
  {/if}

  <form onsubmit={make} data-api-key-form>
    <label class="field">
      <span>{t.keys.name}</span>
      <input type="text" maxlength="80" required bind:value={name} data-api-key-name />
      <small>{t.keys.nameHint}</small>
    </label>
    <fieldset>
      <legend>{t.keys.may}</legend>
      {#each offered as scope (scope)}
        <label class="check"><input type="checkbox" bind:checked={scopes[scope]} data-api-key-scope={scope} /><span>{t.keys[scope]}</span></label>
      {/each}
      <small class="hint">{t.keys.readHint}</small>
    </fieldset>
    <label class="check">
      <input type="checkbox" bind:checked={review} data-api-key-review />
      <span>{t.keys.review}<small>{t.keys.reviewHint}</small></span>
    </label>
    <label class="field">
      <span>{t.keys.runs}</span>
      <select bind:value={days} data-api-key-days>
        <option value={0}>{t.keys.runsAlways}</option>
        {#each API_KEY_DAYS as d (d)}<option value={d}>{say(t.keys.runsDays, { count: d })}</option>{/each}
      </select>
      <small>{t.keys.runsHint}</small>
    </label>
    <button type="submit" class="primary">{t.keys.make}</button>
  </form>

  {#if owner}
    <form onsubmit={saveOrigins} data-api-origins>
      <label class="field">
        <span>{t.keys.originsHeading}</span>
        <textarea rows="3" bind:value={origins} oninput={() => (originsSaved = false)}></textarea>
        <small>{t.keys.originsHint}</small>
      </label>
      <label class="field">
        <span>{t.keys.previewHeading}</span>
        <input type="url" bind:value={preview} oninput={() => (originsSaved = false)} placeholder="https://www.example.com/api/preview?slug=&#123;slug&#125;&amp;token=&#123;token&#125;" data-api-preview />
        <small>{t.keys.previewHint}</small>
      </label>
      <fieldset class="limits" data-api-limits>
        <legend>{t.keys.limitsHeading}</legend>
        {#each [['address', t.keys.limitsAddress, 10], ['key', t.keys.limitsKey, 10], ['writes', t.keys.limitsWrites, 1]] as const as [which, label, least] (which)}
          <label class="field">
            <span>{label}</span>
            <input type="number" min={least} max="100000" step="1" required bind:value={limits[which]} oninput={() => (originsSaved = false)} data-api-limit={which} />
            <small>{say(t.keys.limitsDefault, { count: defaults[which] })}</small>
          </label>
        {/each}
        <small>{t.keys.limitsHint}</small>
      </fieldset>
      <button type="submit">{t.keys.originsSave}</button>
      {#if originsSaved}<span role="status">{t.keys.originsSaved}</span>{/if}
    </form>
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .keys { display: grid; gap: var(--sp-3); max-width: 36rem; margin-top: var(--sp-6); padding-top: var(--sp-4); border-top: 1px solid var(--outline-variant); }
  h2 { margin: 0; font-size: var(--size-xl); }
  p { margin: 0; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-2); }
  li { display: flex; gap: var(--sp-3); justify-content: space-between; align-items: center; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--radius-m, 8px); }
  li div { display: grid; gap: 0.15rem; min-width: 0; }
  li small { color: var(--on-surface-variant); }
  form { display: grid; gap: var(--sp-3); justify-items: start; }
  form .field { width: 100%; }
  fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: var(--sp-1); }
  legend { padding: 0; margin-bottom: var(--sp-1); }
  .check { display: flex; gap: var(--sp-2); align-items: flex-start; }
  .check input { margin-top: 0.2rem; }
  .check span { display: grid; gap: 0.2rem; }
  .check small { color: var(--on-surface-variant); }
  .made { display: grid; gap: var(--sp-2); padding: var(--sp-3); border: 1px solid var(--primary); border-radius: var(--radius-m, 8px); }
  .made > button { justify-self: start; }
  .row { display: flex; gap: var(--sp-2); }
  .row input { flex: 1; min-width: 0; font-family: var(--font-mono, monospace); }
</style>
