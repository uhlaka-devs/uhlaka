<script lang="ts">
/**
 * Gift cards (ADR 0135 d2): every card the shop made, with what is left on
 * it, until when, who it was for and where it paid; one made by hand (a gift,
 * store credit), its code shown once; one stopped, or started again. Whoever
 * handles the orders handles them. A code is never kept, so it is never shown
 * again.
 */
import { onMount } from 'svelte';
import { moneyText } from '../core/index.ts';
import { api, type GiftCardShown, type GiftCardUse } from './api.ts';
import { adminLanguage, say, t } from './messages.ts';

let { currency = 'RON', currencies = [] }: { currency?: string; currencies?: string[] } = $props();

let cards = $state.raw<GiftCardShown[] | null>(null);
let problem = $state('');
let made = $state('');
let open = $state(false);
let value = $state('');
let inCurrency = $state('');
let name = $state('');
let email = $state('');
let message = $state('');
/** The card opened, with where it was used. */
let shown = $state<{ id: string; uses: GiftCardUse[] } | null>(null);

const money = (n: number, code: string): string => moneyText(n, code, adminLanguage());
const today = new Date().toISOString().slice(0, 10);
const all = $derived([currency, ...currencies.filter((c) => c !== currency)]);

const attempt = async (work: () => Promise<void>): Promise<void> => {
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
};

const make = (): Promise<void> =>
  attempt(async () => {
    const answer = await api.makeGiftCard({ value, currency: inCurrency || currency, to: { name, email, message } });
    cards = answer.cards;
    made = answer.code;
    open = false;
    value = name = email = message = '';
  });

const setState = (card: GiftCardShown, state: 'active' | 'stopped'): Promise<void> =>
  attempt(async () => {
    if (state === 'stopped' && !confirm(say(t.giftCards.stopConfirm, { last4: card.last4 }))) return;
    cards = (await api.setGiftCard(card.id, state)).cards;
  });

const uses = (card: GiftCardShown): Promise<void> =>
  attempt(async () => {
    if (shown?.id === card.id) {
      shown = null;
      return;
    }
    shown = { id: card.id, uses: (await api.giftCard(card.id)).uses };
  });

const stateOf = (c: GiftCardShown): string => (c.state === 'stopped' ? t.giftCards.stopped : c.ends && c.ends < today ? t.giftCards.ended : c.balance <= 0 ? t.giftCards.spent : c.sentAt || c.source === 'owner' ? t.giftCards.active : say(t.giftCards.waits, { day: c.sendOn }));

onMount(() => void attempt(async () => void (cards = (await api.giftCards()).cards)));
</script>

<section class="gift-cards">
  <h2>{t.giftCards.heading}</h2>
  <p class="hint">{t.giftCards.intro}</p>
  {#if made}
    <p class="made" role="status" data-gift-card-code>{t.giftCards.madeCode} <strong>{made}</strong><br /><small>{t.giftCards.madeOnce}</small></p>
  {/if}
  {#if open}
    <form class="write" onsubmit={(e) => (e.preventDefault(), void make())} data-gift-card-form>
      <div class="pair">
        <label class="field"><span>{t.giftCards.value}</span><input type="text" inputmode="decimal" required bind:value data-gift-card-value /></label>
        {#if all.length > 1}
          <label class="field"><span>{t.giftCards.currency}</span><select bind:value={inCurrency}>{#each all as c (c)}<option value={c}>{c}</option>{/each}</select></label>
        {/if}
      </div>
      <label class="field"><span>{t.giftCards.name}</span><input type="text" maxlength="80" bind:value={name} /></label>
      <label class="field"><span>{t.giftCards.email}</span><input type="email" maxlength="254" bind:value={email} data-gift-card-email /><small>{t.giftCards.emailHint}</small></label>
      <label class="field"><span>{t.giftCards.message}</span><textarea rows="3" maxlength="500" bind:value={message}></textarea></label>
      <div class="row">
        <button type="submit" class="primary" data-gift-card-make>{t.giftCards.make}</button>
        <button type="button" class="quiet" onclick={() => (open = false)}>{t.coupons.cancel}</button>
      </div>
    </form>
  {:else}
    <p><button type="button" class="primary" onclick={() => ((open = true), (made = ''))} data-gift-card-add>{t.giftCards.add}</button></p>
  {/if}
  {#if cards && !cards.length}
    <p data-gift-cards-none>{t.giftCards.none}</p>
  {:else if cards}
    <table data-gift-cards>
      <thead><tr><th>{t.giftCards.card}</th><th>{t.giftCards.balance}</th><th>{t.giftCards.for}</th><th>{t.giftCards.ends}</th><th>{t.giftCards.state}</th><th></th></tr></thead>
      <tbody>
        {#each cards as c (c.id)}
          <tr data-gift-card={c.last4}>
            <td><strong>••••{c.last4}</strong><br /><small>{t.giftCards.sources[c.source]}</small></td>
            <td>{money(c.balance, c.currency)}<br /><small>{say(t.giftCards.of, { value: money(c.value, c.currency) })}</small></td>
            <td>{c.to.name || c.to.email || t.giftCards.buyer}</td>
            <td>{c.ends || t.coupons.never}</td>
            <td>{stateOf(c)}</td>
            <td class="n">
              <button type="button" class="link" onclick={() => uses(c)} aria-expanded={shown?.id === c.id}>{t.giftCards.used}</button>
              {#if c.state === 'active'}
                <button type="button" class="link" onclick={() => setState(c, 'stopped')} data-gift-card-stop={c.last4}>{t.giftCards.stop}</button>
              {:else}
                <button type="button" class="link" onclick={() => setState(c, 'active')}>{t.giftCards.start}</button>
              {/if}
            </td>
          </tr>
          {#if shown?.id === c.id}
            <tr class="uses"><td colspan="6">
              {#if shown.uses.length}
                <ul>{#each shown.uses as u (u.at)}<li>{say(u.value < 0 ? t.giftCards.usedBack : t.giftCards.usedOn, { number: u.number, sum: money(Math.abs(u.value), c.currency), date: u.at.slice(0, 10) })}</li>{/each}</ul>
              {:else}{t.giftCards.notUsed}{/if}
            </td></tr>
          {/if}
        {/each}
      </tbody>
    </table>
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .gift-cards { max-width: 60rem; margin: 0 auto; padding: var(--sp-4); }
  .write { display: grid; gap: var(--sp-2); max-width: 28rem; margin: var(--sp-2) 0 var(--sp-4); }
  .pair { display: flex; gap: var(--sp-2); }
  .field { display: grid; gap: 0.2rem; }
  .field small, td small { color: var(--on-surface-variant); }
  .made { padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--radius-m, 0.5rem); }
  .made strong { font-family: var(--font-mono, monospace); letter-spacing: 0.05em; }
  table { width: 100%; border-collapse: collapse; font-size: var(--size-m); }
  th, td { text-align: start; padding: var(--sp-1) var(--sp-2); border-bottom: 1px solid var(--outline-variant); vertical-align: top; }
  .n { text-align: end; white-space: nowrap; }
  .row { display: flex; gap: var(--sp-2); flex-wrap: wrap; }
  .link { background: none; border: 0; padding: 0; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; margin-inline-start: var(--sp-2); }
  .bad { color: var(--error); }
</style>
