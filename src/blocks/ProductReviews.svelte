<script lang="ts">
/**
 * What buyers said of a product (ADR 0126 d1): the average of the stars and
 * how many reviews, then the newest the owner approved, each with its stars,
 * its words, who wrote it ("Bought it", for only a buyer writes one) and the
 * shop's answer, and its pictures (ADR 0135 d7), each a link to itself.
 * Written from the buyer's order, never here: no form, no script. Drawn only
 * while the shop is on and the type takes reviews.
 */
import type { ProductReviews } from '../core/index.ts';
import { dateText, wordsFor } from './words.ts';

let { reviews, language }: { reviews: ProductReviews; language: string } = $props();
const said = $derived(wordsFor(language));
const stars = (n: number): string => `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;
const average = $derived(new Intl.NumberFormat(language || 'en', { maximumFractionDigits: 1 }).format(reviews.average));
</script>

<section class="reviews" id="reviews" aria-labelledby="reviews-title">
  <h2 id="reviews-title">{said.reviews}</h2>
  <p class="reviews-summary">
    <span class="stars" role="img" aria-label={said.reviewsAverage.replace('{average}', average)}>{stars(Math.round(reviews.average))}</span>
    {said.reviewsAverage.replace('{average}', average)} · {reviews.count === 1 ? said.reviewsOne : said.reviewsCount.replace('{count}', String(reviews.count))}
  </p>
  <ol class="reviews-list">
    {#each reviews.list as r (r.id)}
      <li class="review" id={`review-${r.id}`}>
        <p class="review-head">
          <span class="stars" role="img" aria-label={said.reviewStarsOf.replace('{stars}', String(r.stars))}>{stars(r.stars)}</span>
          <strong>{r.name}</strong> <span class="badge">{said.badgeBought}</span>
          <time datetime={r.at}>{dateText(r.at, language)}</time>
        </p>
        {#if r.body}<p class="review-body">{r.body}</p>{/if}
        {#if r.pictures?.length}<p class="review-pictures">{#each r.pictures as src (src)}<a href={src}><img {src} alt={said.reviewPictureOf.replace('{name}', r.name)} loading="lazy" decoding="async" width="160" height="160" /></a>{/each}</p>{/if}
        {#if r.answer}<blockquote class="review-answer"><p><strong>{said.reviewAnswer}</strong></p><p>{r.answer}</p></blockquote>{/if}
      </li>
    {/each}
  </ol>
</section>
