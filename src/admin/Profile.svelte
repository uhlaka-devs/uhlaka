<script lang="ts">
/**
 * Me (ADR 0055 d3, ADR 0056 d2): the name the site shows under what someone
 * writes, a few words about them and their picture, at the end of their posts
 * and on their page. Each person sets their own.
 */
import { api, type State } from './api.ts';
import AiAgents from './AiAgents.svelte';
import ApiKeys from './ApiKeys.svelte';
import Webhooks from './Webhooks.svelte';
import ImageField from './ImageField.svelte';
import { t } from './messages.ts';
import SchemeChoice from './SchemeChoice.svelte';
import TwoFactor from './TwoFactor.svelte';
import Passkeys from './Passkeys.svelte';
import Sessions from './Sessions.svelte';

let { me, accounts = false, siteFile = '', onsaved }: { me: State['me']; accounts?: boolean; siteFile?: string; onsaved: (state: State) => void } = $props();

/** A key made for an agent shows in the list of keys at once. */
let keysMade = $state(0);

// svelte-ignore state_referenced_locally
let name = $state(me.name);
// svelte-ignore state_referenced_locally
let bio = $state(me.bio);
// svelte-ignore state_referenced_locally
let picture = $state(me.picture);
// svelte-ignore state_referenced_locally
let bar = $state(me.bar !== false);
let problem = $state('');
let saved = $state(false);

async function save(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  problem = '';
  saved = false;
  try {
    onsaved(await api.setProfile(name, bio, picture, bar));
    saved = true;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
/** The admin's state again, after a second factor was added or removed. */
async function refresh(): Promise<void> {
  try {
    onsaved(await api.state());
  } catch {
    // Shown again at the next load.
  }
}
</script>

<section class="screen" data-list="me">
  <h1>{t.me.heading}</h1>
  <p class="hint">{t.me.intro}</p>
  <form onsubmit={save} data-profile>
    <label class="field">
      <span>{t.me.name}</span>
      <input type="text" maxlength="120" bind:value={name} oninput={() => (saved = false)} data-profile-name />
    </label>
    <label class="field">
      <span>{t.me.bio}</span>
      <textarea rows="4" maxlength="300" bind:value={bio} oninput={() => (saved = false)} data-profile-bio></textarea>
      <small>{t.me.bioHint}</small>
    </label>
    <div class="field" data-profile-picture>
      <ImageField label={t.me.picture} value={picture ? { src: picture, alt: name } : null} onchange={(value) => ((picture = value.src), (saved = false))} library />
    </div>
    <!-- The bar over the site (ADR 0075): only for this person. -->
    <label class="check">
      <input type="checkbox" bind:checked={bar} onchange={() => (saved = false)} data-profile-bar />
      <span>{t.me.bar}<small>{t.me.barHint}</small></span>
    </label>
    <button type="submit" class="primary">{t.me.save}</button>
    {#if saved}<span role="status" data-profile-saved>{t.me.saved}</span>{/if}
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  </form>
  <!-- Kept on this device as soon as it is chosen, not with the form (ADR 0084 d4). -->
  <SchemeChoice />
  <!-- Two-factor sign-in (ADR 0105): only where people sign in. -->
  {#if accounts}<TwoFactor onchanged={refresh} />{/if}
  <!-- Passkeys and where one is signed in (ADR 0106 d1, d3); the admin learns of a new second factor at once (d6). -->
  {#if accounts}<Passkeys onchanged={refresh} /><Sessions />{/if}
  <!-- AI agents through MCP (ADR 0103 d5): a key for one on a served site, the command on one's own computer. -->
  <AiAgents {accounts} owner={me.role === 'owner'} {siteFile} onmade={() => keysMade++} />
  <!-- Keys for the public API (ADR 0101 d2): only where people have accounts. -->
  {#if accounts}{#key keysMade}<ApiKeys owner={me.role === 'owner'} />{/key}{/if}
  <!-- Webhooks (ADR 0102): the owner's. -->
  {#if accounts && me.role === 'owner'}<Webhooks />{/if}
</section>

<style>
  h1 { margin: 0 0 var(--sp-2); font-size: var(--size-2xl); }
  form { max-width: 36rem; display: grid; gap: var(--sp-3); justify-items: start; }
  form .field { width: 100%; }
  .check { display: flex; gap: var(--sp-2); align-items: flex-start; }
  .check input { margin-top: 0.2rem; }
  .check span { display: grid; gap: 0.2rem; }
  .check small { color: var(--muted, var(--on-surface-variant)); }
</style>
