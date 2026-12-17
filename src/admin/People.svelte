<script lang="ts">
/**
 * Who may sign in (ADR 0022), for the owner: invite by address, choose a
 * role, make a new link for someone who forgot their password, remove. An
 * invitation is a link the owner sends themselves; the site sends no email.
 */
import { onMount } from 'svelte';
import { api, type People, type Role } from './api.ts';
import ActivityLog from './ActivityLog.svelte';
import { say, t } from './messages.ts';

let people = $state.raw<People | null>(null);
let problem = $state('');
let email = $state('');
let role = $state<Role>('editor');
/** The link just made, and for whom. */
let made = $state<{ email: string; link: string } | null>(null);
let copied = $state(false);
/** Removing asks once more, on the same button, and to whom what they wrote goes (ADR 0055 d5). */
let removing = $state('');
let heir = $state('');
/** After an invitation: the offer to require a second factor of everyone. */
let suggest = $state(false);
const mine = $derived(people ? people.users.find((u) => u.id === people?.me.id) : undefined);

async function attempt(work: () => Promise<People>, linkFor = ''): Promise<void> {
  problem = '';
  try {
    people = await work();
    made = people.link ? { email: linkFor, link: people.link } : null;
    copied = false;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

function invite(event: SubmitEvent): void {
  event.preventDefault();
  const address = email.trim();
  void attempt(() => api.invite(address, role), address).then(() => {
    if (problem) return;
    email = '';
    // More than one person now: the owner is offered the rule for everyone (ADR 0106 d6).
    suggest = !people?.secondFactorRequired;
  });
}

async function copy(): Promise<void> {
  if (!made) return;
  try {
    await navigator.clipboard.writeText(made.link);
    copied = true;
  } catch {
    // Without the clipboard the link is still on the screen, selected by a click.
  }
}

onMount(() => void attempt(api.people));
</script>

<section class="screen" data-list="people">
  <h1>{t.people.heading}</h1>
  <p class="hint">{t.people.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}

  {#if made}
    <div class="made" data-made-link>
      <p>{say(t.people.link, { email: made.email })}</p>
      <div class="row">
        <input type="text" readonly aria-label={t.people.newLink} value={made.link} onfocus={(e) => e.currentTarget.select()} data-link-text />
        <button type="button" onclick={copy}>{copied ? t.people.copied : t.people.copy}</button>
      </div>
    </div>
  {/if}

  {#if suggest && people && !people.secondFactorRequired}
    <div class="made" data-suggest-second-factor>
      <p>{t.people.suggest}</p>
      {#if mine?.twoFactor || mine?.passkeys}
        <button type="button" class="primary" onclick={() => attempt(() => api.requireSecondFactor(true)).then(() => (suggest = false))} data-suggest-require>{t.people.suggestYes}</button>
      {:else}
        <p class="hint">{t.people.suggestFirst}</p>
      {/if}
      <button type="button" class="quiet" onclick={() => (suggest = false)} data-suggest-no>{t.people.suggestNo}</button>
    </div>
  {/if}

  {#if people}
    <ul class="people">
      {#each people.users as user (user.id)}
        <li data-user={user.email}>
          <span class="who">
            <strong>{user.name || user.email}</strong>
            {#if user.name}<small>{user.email}</small>{/if}
            {#if user.id === people.me.id}<small>{t.people.you}</small>{:else if !user.active}<small>{t.people.invited}</small>{/if}
            {#if user.twoFactor}<small data-has-two-factor>{t.people.twoFactor}</small>{/if}
            {#if user.passkeys}<small data-has-passkeys>{t.people.passkeys}</small>{/if}
          </span>
          <select value={user.role} disabled={user.id === people.me.id} onchange={(e) => attempt(() => api.setRole(user.id, e.currentTarget.value as Role))} aria-label={t.people.role} data-role>
            <option value="owner">{t.people.owner}</option>
            <option value="editor">{t.people.editor}</option>
            <option value="author">{t.people.author}</option>
            <option value="contributor">{t.people.contributor}</option>
          </select>
          {#if user.id !== people.me.id}
            <button type="button" class="quiet" onclick={() => attempt(() => api.newLink(user.id), user.email)} data-new-link>{t.people.newLink}</button>
            <!-- For someone who lost their phone and their backup codes (ADR 0105 d4). -->
            {#if user.twoFactor || user.passkeys}<button type="button" class="quiet" onclick={() => attempt(() => api.turnOffTwoFactorFor(user.id))} title={t.people.twoFactorOffHint} data-two-factor-off>{t.people.twoFactorOff}</button>{/if}
            <!-- A lost laptop, someone leaving (ADR 0106 d3). -->
            {#if user.active}<button type="button" class="quiet" onclick={() => attempt(() => api.signOutEverywhere(user.id))} title={t.people.signOutHint} data-sign-out-everywhere>{t.people.signOut}</button>{/if}
            {#if removing === user.id}
              <label class="inline">
                <span>{t.people.heir}</span>
                <select bind:value={heir} data-heir>
                  {#each people.users.filter((u) => u.id !== user.id) as other (other.id)}<option value={other.id}>{other.name || other.email}</option>{/each}
                </select>
              </label>
              <button type="button" class="quiet bad" onclick={() => attempt(() => api.removeUser(user.id, heir))} data-remove-sure>{t.people.removeSure}</button>
            {:else}
              <button type="button" class="quiet" onclick={() => ((removing = user.id), (heir = people?.me.id ?? ''))} data-remove>{t.people.remove}</button>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <h2>{t.people.invite}</h2>
  <form class="row" onsubmit={invite} data-invite>
    <input type="email" required placeholder={t.people.email} aria-label={t.people.email} bind:value={email} data-invite-email />
    <select bind:value={role} aria-label={t.people.role} data-invite-role>
      <option value="editor">{t.people.editor}</option>
      <option value="author">{t.people.author}</option>
      <option value="contributor">{t.people.contributor}</option>
      <option value="owner">{t.people.owner}</option>
    </select>
    <button type="submit" class="primary">{t.people.send}</button>
  </form>
  <p class="hint">{t.people.roles}</p>

  {#if people}
    <!-- A second factor for everyone (ADR 0106 d4). -->
    <h2>{t.people.secondFactor}</h2>
    <label class="check">
      <input type="checkbox" checked={people.secondFactorRequired === true} onchange={(e) => attempt(() => api.requireSecondFactor(e.currentTarget.checked))} data-require-second-factor />
      <span>{t.people.secondFactorRequire}<small>{t.people.secondFactorHint}</small></span>
    </label>
    <ActivityLog {people} />
  {/if}
</section>

<style>
  h1 { margin: 0 0 var(--sp-2); font-size: var(--size-2xl); }
  h2 { margin: var(--sp-8) 0 var(--sp-2); font-size: var(--size-l); }
  .people { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-2); max-width: 46rem; }
  .people li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); padding: var(--sp-3) var(--sp-4); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .who { flex: 1 1 14rem; display: flex; flex-wrap: wrap; gap: 0.2rem var(--sp-2); align-items: baseline; }
  .people select { width: auto; }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); max-width: 46rem; }
  .row input { flex: 1 1 16rem; }
  .row select { width: auto; }
  .made { max-width: 46rem; margin: var(--sp-4) 0; padding: var(--sp-3) var(--sp-4); background: var(--secondary-container); border: 1px solid var(--primary); border-radius: var(--shape-sm); }
  .made p { margin: 0 0 var(--sp-2); }
  .check { display: flex; gap: var(--sp-2); align-items: flex-start; max-width: 46rem; }
  .check input { margin-top: 0.2rem; width: auto; }
  .check span { display: grid; gap: 0.2rem; }
  .check small { color: var(--on-surface-variant); }
</style>
