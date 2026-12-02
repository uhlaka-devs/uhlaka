<script lang="ts">
/**
 * Webhooks (ADR 0102), the owner's: an address told of what happens in the
 * site, signed with a secret shown once, tried with a ping, and what was
 * sent to it lately, each with a way to send it again.
 */
import { onMount } from 'svelte';
import { api, type WebhookInfo } from './api.ts';
import { say, t } from './messages.ts';

let hooks = $state<WebhookInfo[]>([]);
let events = $state<string[]>([]);
let url = $state('');
let chosen = $state<Record<string, boolean>>({});
let secret = $state('');
let problem = $state('');

const when = (at: string): string => new Date(at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

async function attempt(work: () => Promise<void>): Promise<void> {
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
const take = (listed: { hooks: WebhookInfo[]; events: string[] }) => {
  hooks = listed.hooks;
  events = listed.events;
};

onMount(() => attempt(async () => take(await api.webhooks())));

const make = (event: SubmitEvent) => {
  event.preventDefault();
  return attempt(async () => {
    const made = await api.makeWebhook(url, events.filter((e) => chosen[e]));
    take(made);
    secret = made.secret;
    url = '';
  });
};
const test = (id: string) => attempt(async () => take(await api.testWebhook(id)));
const again = (id: string) => attempt(async () => take(await api.webhookAgain(id)));
const toggle = (hook: WebhookInfo) => attempt(async () => take(await api.changeWebhook(hook.id, { active: !hook.active })));
const remove = (hook: WebhookInfo) => {
  if (!confirm(say(t.hooks.removeConfirm, { url: hook.url }))) return;
  return attempt(async () => take(await api.removeWebhook(hook.id)));
};
</script>

<section class="hooks" data-webhooks>
  <h2>{t.hooks.heading}</h2>
  <p class="hint">{t.hooks.intro}</p>

  {#if secret}
    <div class="made" role="status" data-webhook-made>
      <strong>{t.hooks.secret}</strong>
      <input type="text" readonly value={secret} aria-label={t.hooks.secret} onfocus={(e) => e.currentTarget.select()} data-webhook-secret />
      <p class="hint">{t.hooks.secretHint}</p>
      <button type="button" class="quiet" onclick={() => (secret = '')}>{t.keys.done}</button>
    </div>
  {/if}

  {#each hooks as hook (hook.id)}
    <article data-webhook={hook.url}>
      <header>
        <strong>{hook.url}</strong>
        <small>{hook.events.join(', ')}{hook.active ? '' : ` · ${t.hooks.off}`}</small>
      </header>
      <div class="actions">
        <button type="button" class="quiet" onclick={() => test(hook.id)} data-webhook-test>{t.hooks.test}</button>
        <button type="button" class="quiet" onclick={() => toggle(hook)} data-webhook-toggle>{hook.active ? t.hooks.turnOff : t.hooks.turnOn}</button>
        <button type="button" class="quiet" onclick={() => remove(hook)} data-webhook-remove>{t.keys.remove}</button>
      </div>
      {#if hook.deliveries.length}
        <ul>
          {#each hook.deliveries as d (d.id)}
            <li data-delivery={d.state}>
              <span class={d.state === 'sent' ? 'good' : d.state === 'failed' ? 'bad' : ''}>{t.hooks[d.state]}</span>
              <code>{d.event}</code>
              <small>{when(d.createdAt)} · {say(t.hooks.tries, { count: d.tries })}{d.error ? ` · ${d.error}` : ''}</small>
              {#if d.state !== 'sent'}<button type="button" class="quiet" onclick={() => again(d.id)} data-delivery-again>{t.hooks.again}</button>{/if}
            </li>
          {/each}
        </ul>
      {:else}
        <p class="hint">{t.hooks.nothingSent}</p>
      {/if}
    </article>
  {/each}

  <form onsubmit={make} data-webhook-form>
    <label class="field">
      <span>{t.hooks.url}</span>
      <input type="url" required placeholder="https://" bind:value={url} data-webhook-url />
    </label>
    <fieldset>
      <legend>{t.hooks.events}</legend>
      {#each events as event (event)}
        <label class="check"><input type="checkbox" bind:checked={chosen[event]} data-webhook-event={event} /><code>{event}</code></label>
      {/each}
    </fieldset>
    <button type="submit" class="primary">{t.hooks.make}</button>
  </form>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .hooks { display: grid; gap: var(--sp-3); max-width: 44rem; margin-top: var(--sp-6); padding-top: var(--sp-4); border-top: 1px solid var(--outline-variant); }
  h2 { margin: 0; font-size: var(--size-xl); }
  p { margin: 0; }
  article { display: grid; gap: var(--sp-2); padding: var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--radius-m, 8px); }
  header { display: grid; gap: 0.15rem; overflow-wrap: anywhere; }
  header small, li small { color: var(--on-surface-variant); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-1); }
  li { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: baseline; }
  form { display: grid; gap: var(--sp-3); justify-items: start; }
  form .field { width: 100%; }
  fieldset { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: var(--sp-1); width: 100%; }
  legend { padding: 0; margin-bottom: var(--sp-1); }
  .check { display: flex; gap: var(--sp-2); align-items: center; }
  .made { display: grid; gap: var(--sp-2); padding: var(--sp-3); border: 1px solid var(--primary); border-radius: var(--radius-m, 8px); }
  .made input { font-family: var(--font-mono, monospace); }
  .made > button { justify-self: start; }
  .good { color: var(--success); }
</style>
