<script lang="ts">
/**
 * Reviews (ADR 0126 d1): what buyers said of the products, those waiting
 * first. Each is approved to be shown on its product's page, hidden again,
 * answered once in the shop's words, or deleted. Whoever handles the orders
 * handles them.
 */
import { onMount } from 'svelte';
import type { ContentType } from '../core/index.ts';
import { api, type PostInfo, type ShopReview } from './api.ts';
import { say, t } from './messages.ts';

let { types = [], entries = {} }: { types?: ContentType[]; entries?: Record<string, PostInfo[]> } = $props();

let reviews = $state.raw<ShopReview[] | null>(null);
let filter = $state<'' | 'waiting' | 'shown'>('');
let problem = $state('');
let note = $state('');
let answers = $state<Record<string, string>>({});
/** The pictures of a review (ADR 0135 d7), read when asked for. */
let pictures = $state<Record<string, string[]>>({});
const seePictures = (r: ShopReview): Promise<void> =>
  attempt(async () => {
    pictures = { ...pictures, [r.id]: await Promise.all((r.pictures ?? []).map((p) => api.reviewPicture(p))) };
  });

const shown = $derived((reviews ?? []).filter((r) => !filter || r.state === filter));
/** A product's title, from the entries the admin knows; its address when it is gone. */
const titleOf = (product: string): string => {
  const [type, ...rest] = product.split('/');
  const slug = rest.join('/');
  return (entries[type ?? ''] ?? []).find((e) => e.slug === slug)?.title ?? `${types.find((x) => x.id === type)?.singular ?? type} / ${slug}`;
};
const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

const attempt = async (work: () => Promise<void>): Promise<void> => {
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
    note = '';
  }
};
const take = (list: ShopReview[]): void => {
  reviews = list;
  answers = Object.fromEntries(list.map((r) => [r.id, r.answer]));
};
const setState = (r: ShopReview, state: 'waiting' | 'shown'): Promise<void> =>
  attempt(async () => {
    take((await api.setShopReview(r.id, { state })).reviews);
    note = t.shopReviews.saved;
  });
const saveAnswer = (r: ShopReview): Promise<void> =>
  attempt(async () => {
    take((await api.setShopReview(r.id, { answer: answers[r.id] ?? '' })).reviews);
    note = t.shopReviews.saved;
  });
const remove = (r: ShopReview): Promise<void> =>
  attempt(async () => {
    if (!confirm(t.shopReviews.removeConfirm)) return;
    take((await api.deleteShopReview(r.id)).reviews);
  });

onMount(() => void attempt(async () => take((await api.shopReviews()).reviews)));
</script>

<section class="reviews" data-screen="reviews">
  <h2>{t.shopReviews.heading}</h2>
  <p class="hint">{t.shopReviews.intro}</p>
  <div class="row" role="group">
    {#each [['', t.shopReviews.all], ['waiting', t.shopReviews.waiting], ['shown', t.shopReviews.shown]] as [value, label] (value)}
      <button type="button" class={{ quiet: filter !== value }} aria-pressed={filter === value} onclick={() => (filter = value as typeof filter)}>{label}</button>
    {/each}
  </div>
  {#if note}<p role="status">{note}</p>{/if}
  {#if reviews && !shown.length}
    <p data-reviews-none>{t.shopReviews.none}</p>
  {:else}
    <ul class="list">
      {#each shown as r (r.id)}
        <li data-review={r.id} data-review-state={r.state}>
          <p class="head">
            <strong>{titleOf(r.product)}</strong>
            <span class="stars" role="img" aria-label={say(t.shopReviews.stars, { stars: r.stars })}>{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</span>
            <span class={['badge', { waiting: r.state === 'waiting' }]}>{r.state === 'shown' ? t.shopReviews.shown : t.shopReviews.waiting}</span>
          </p>
          <p class="who">{r.name} · {day(r.updated)}{r.order ? ` · ${say(t.shopReviews.order, { number: r.order })}` : r.orderId.startsWith('woo:') ? ` · ${t.shopReviews.imported}` : ''}</p>
          {#if r.body}<p class="body">{r.body}</p>{/if}
          {#if pictures[r.id]}<p class="pictures" data-review-pictures>{#each pictures[r.id] as src, n (n)}<img {src} alt={say(t.shopReviews.picture, { n: n + 1 })} width="120" />{/each}</p>
          {:else if r.pictures?.length}<p><button type="button" class="quiet" onclick={() => seePictures(r)} data-review-see-pictures>{say(t.shopReviews.pictures, { count: r.pictures.length })}</button></p>{/if}
          <label class="field"><span>{t.shopReviews.answer}</span><textarea rows="2" maxlength="3000" bind:value={answers[r.id]} data-review-answer></textarea></label>
          <div class="row">
            {#if r.state === 'waiting'}
              <button type="button" class="primary" onclick={() => setState(r, 'shown')} data-review-show>{t.shopReviews.show}</button>
            {:else}
              <button type="button" onclick={() => setState(r, 'waiting')} data-review-hide>{t.shopReviews.hide}</button>
            {/if}
            {#if (answers[r.id] ?? '') !== r.answer}<button type="button" onclick={() => saveAnswer(r)} data-review-save-answer>{t.shopReviews.saveAnswer}</button>{/if}
            <button type="button" class="quiet" onclick={() => remove(r)} data-review-remove>{t.shopReviews.remove}</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .reviews { max-width: 56rem; margin: 0 auto; padding: var(--sp-4); }
  .row { display: flex; gap: var(--sp-2); flex-wrap: wrap; align-items: center; }
  .pictures { display: flex; gap: var(--sp-2); flex-wrap: wrap; }
  .pictures img { height: auto; border-radius: var(--radius-1, 4px); }
  .list { list-style: none; padding: 0; margin: var(--sp-3) 0 0; display: grid; gap: var(--sp-3); }
  .list li { border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); padding: var(--sp-2) var(--sp-3); display: grid; gap: var(--sp-1); }
  .head { display: flex; gap: var(--sp-2); align-items: baseline; flex-wrap: wrap; margin: 0; }
  .stars { color: var(--primary); letter-spacing: 0.05em; }
  .badge { font-size: var(--size-xs); border-radius: 999px; padding: 0 var(--sp-1); background: var(--surface-container-high); }
  .badge.waiting { background: var(--tertiary-container, var(--surface-container-high)); }
  .who { margin: 0; font-size: var(--size-s); color: var(--on-surface-variant); }
  .body { margin: 0; white-space: pre-line; }
  .field { display: grid; gap: 0.2rem; font-size: var(--size-s); }
  textarea { font: inherit; }
  .bad { color: var(--error); }
</style>
