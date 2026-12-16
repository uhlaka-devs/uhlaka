<script lang="ts">
/**
 * A product's price in a list and in the bar that keeps "Add to cart" in view (ADR 0085 d8): the lowest, the old one struck through on sale.
 * In a shop with more than one currency (ADR 0134 d3), drawn in each; the language's currency shows, and the page's script shows the one the buyer chose.
 */
import { buyerCurrency, drawnCurrencies, moneyText, type Product, type ShopShown, shownPrice } from '../core/index.ts';
import { wordsFor } from './words.ts';

let {
  shop,
  shown,
  language,
  tag = 'p',
  product,
  type = '',
  slug = '',
}: { shop: ShopShown; shown: { price: number; sale: number | null; from: boolean }; language: string; tag?: 'p' | 'span'; product?: Product; type?: string; slug?: string } = $props();
const said = $derived(wordsFor(language));
/** Each currency's price; only the main one without other currencies or without the product. */
const each = $derived(
  product && shop.currencies?.length
    ? drawnCurrencies(shop).flatMap((c) => {
        const own = shownPrice(shop, product, type, slug, c.currency);
        return own ? [{ code: c.code, shown: own }] : [];
      })
    : [{ code: shop.currency, shown }],
);
const showing = $derived(buyerCurrency(shop.currency, shop.currencies ?? [], language));
</script>

{#snippet price(code: string, s: { price: number; sale: number | null; from: boolean })}
  {#if s.from}{said.shopFrom.replace('{price}', moneyText(s.sale ?? s.price, code, language))}
  {:else if s.sale !== null}<del><span class="site-hide">{said.shopWas}</span> {moneyText(s.price, code, language)}</del> <ins>{moneyText(s.sale, code, language)}</ins>
  {:else}{moneyText(s.price, code, language)}{/if}
{/snippet}

<svelte:element this={tag} class="post-price">
  {#if each.length > 1}{#each each as one (one.code)}<span data-currency={one.code} hidden={one.code !== showing}>{@render price(one.code, one.shown)}</span>{/each}
  {:else}{@render price(shop.currency, shown)}{/if}
</svelte:element>
