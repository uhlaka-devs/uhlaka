<script lang="ts">
/**
 * Me → Passkeys (ADR 0106 d1): a passkey signs one in with a fingerprint,
 * a face or the device's PIN, and no password; after a password, it stands
 * as the second factor. Kept in the phone, the computer or a security key;
 * the site keeps only its public key.
 */
import { onMount } from 'svelte';
import { api, type PasskeyInfo } from './api.ts';
import { makePasskey, passkeyProblem, passkeysWork } from './passkey.ts';
import { t } from './messages.ts';

let { onchanged }: { onchanged?: () => void } = $props();

let keys = $state.raw<PasskeyInfo[] | null>(null);
let name = $state('');
let password = $state('');
let problem = $state('');
let busy = $state(false);
const works = passkeysWork();

const day = (iso: string): string => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

async function attempt(work: () => Promise<{ passkeys: PasskeyInfo[] }>, changes = true): Promise<void> {
  busy = true;
  problem = '';
  try {
    keys = (await work()).passkeys;
    if (changes) onchanged?.();
  } catch (error) {
    problem = passkeyProblem(error, t.passkeys.cancelled);
  } finally {
    busy = false;
  }
}

const add = (event: SubmitEvent): void => {
  event.preventDefault();
  void attempt(async () => {
    const { options } = await api.passkeyQuestion(password);
    const done = await api.addPasskey(name, await makePasskey(options));
    name = '';
    password = '';
    return done;
  });
};

onMount(() => void attempt(api.passkeys, false));
</script>

<section class="passkeys" data-passkeys>
  <h2>{t.passkeys.heading}</h2>
  <p class="hint">{t.passkeys.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  <p class="password">
    <label for="passkeys-password">{t.passkeys.password}</label>
    <input id="passkeys-password" type="password" autocomplete="current-password" bind:value={password} data-passkeys-password />
    <small>{t.passkeys.passwordHint}</small>
  </p>
  {#if keys?.length}
    <ul>
      {#each keys as key (key.id)}
        <li data-passkey={key.name}>
          <span><strong>{key.name}</strong> <small>{t.passkeys.added} {day(key.createdAt)}{#if key.usedAt} · {t.passkeys.used} {day(key.usedAt)}{/if}</small></span>
          <button type="button" class="quiet" disabled={busy} onclick={() => attempt(async () => { const done = await api.removePasskey(key.id, password); password = ''; return done; })} data-remove-passkey>{t.passkeys.remove}</button>
        </li>
      {/each}
    </ul>
  {:else if keys}
    <p data-no-passkeys>{t.passkeys.none}</p>
  {/if}
  {#if works}
    <form class="row" onsubmit={add} data-add-passkey>
      <input type="text" maxlength="80" placeholder={t.passkeys.namePlaceholder} aria-label={t.passkeys.name} bind:value={name} data-passkey-name />
      <button type="submit" class="primary" disabled={busy} data-add-passkey-go>{t.passkeys.add}</button>
    </form>
  {:else}
    <p class="hint">{t.passkeys.notHere}</p>
  {/if}
</section>

<style>
  .passkeys { max-width: 36rem; margin-top: var(--sp-8); }
  h2 { margin: 0 0 var(--sp-2); font-size: var(--size-l); }
  ul { list-style: none; margin: var(--sp-3) 0; padding: 0; display: grid; gap: var(--sp-2); }
  li { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; justify-content: space-between; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  small { color: var(--on-surface-variant); }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
  .row input { flex: 1 1 12rem; width: auto; }
  .bad { color: var(--error); }
  .password { display: grid; gap: var(--sp-1); margin: var(--sp-3) 0; }
</style>
