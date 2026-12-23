<script lang="ts">
/**
 * A product's Buy part (ADR 0065 d3): its price, its sale price with the old
 * one crossed through, whether it is in stock, its combinations to choose
 * from, a quantity and "Add to cart", a plain form posted to the site's cart.
 * Drawn only while the shop is on, and never in a static export.
 */
import { buyerCurrency, combinations, convert, drawnCurrencies, inStock, moneyText, onBackorder, paid, type Post, priceIn, type ShopCurrency, type ShopShown, stockKey, VARIANT_JOIN } from '../core/index.ts';
import { wordsFor } from './words.ts';

let { shop, post, typeId, language }: { shop: ShopShown; post: Post; typeId: string; language: string } = $props();
const said = $derived(wordsFor(language));
const product = $derived(post.product);
const slug = $derived(post.of ?? post.slug);
/**
 * What it costs in one currency (ADR 0134 d1): each combination as it is
 * offered, with whether it is left (none without options), the product's
 * own price, the lowest and whether they differ.
 */
const pricesIn = (currency: ShopCurrency | null) => {
  if (!product) return null;
  const offered = combinations(product.options)
    .map((key) => ({ key, ...priceIn(product, key, currency), left: inStock(shop, product, stockKey(typeId, slug, key)) }))
    .filter((c) => c.price !== null);
  return {
    offered,
    own: { ...priceIn(product, '', currency), left: inStock(shop, product, stockKey(typeId, slug)) },
    lowest: offered.length ? Math.min(...offered.map((c) => paid(c) as number)) : null,
    differ: new Set(offered.map((c) => paid(c))).size > 1,
  };
};
/** Every currency the shop sells in (ADR 0134 d3), the main one first; the language's shows, the page's script shows the buyer's. */
const each = $derived(drawnCurrencies(shop).map((c) => ({ code: c.code, p: pricesIn(c.currency) })));
const main = $derived(each[0]?.p ?? null);
const offered = $derived(main?.offered ?? []);
const own = $derived(main?.own ?? null);
const differ = $derived(main?.differ ?? false);
const showing = $derived(buyerCurrency(shop.currency, shop.currencies ?? [], language));
const many = $derived(each.length > 1);
/** A combination's words in the list in one currency: its name, its price when they differ, and whether it is left. */
const optionText = (key: string, code: string, p: ReturnType<typeof pricesIn>): string => {
  const c = p?.offered.find((o) => o.key === key);
  if (!c) return key;
  const later = product ? onBackorder(shop, product, stockKey(typeId, slug, key)) : false;
  return `${key}${p?.differ ? ` — ${moneyText(paid(c) as number, code, language)}` : ''}${c.left ? (later ? ` (${said.shopBackorder})` : '') : ` (${said.shopOutOfStock})`}`;
};
/** What buyers said of it (ADR 0126 d1): their stars beside the price, leading to the reviews. */
const rated = $derived(shop.reviews?.[`${typeId}/${slug}`] ?? null);
const any = $derived(product?.options.length ? offered.some((c) => c.left) : (own?.left ?? false));
/** Bought only on backorder now (ADR 0151 d2): counted, none left of any combination, and the owner lets it be ordered. */
const later = $derived(!!product?.backorders && (product.options.length ? offered.every((c) => onBackorder(shop, product, stockKey(typeId, slug, c.key))) : onBackorder(shop, product, stockKey(typeId, slug))));
/** A gift card of the buyer's own value (ADR 0135 d2): the limits in each currency, the main one's first. */
const giftOwn = $derived(product?.giftCard && !product.options.length ? (product.giftOwn ?? null) : null);
const limits = $derived(
  giftOwn
    ? drawnCurrencies(shop).map((c) => {
        const at = (n: number): number => (c.currency ? convert(n, { ...c.currency, rounding: 'none' }) : n);
        return { code: c.code, text: said.giftAmountRange.replace('{min}', moneyText(at(giftOwn.min), c.code, language)).replace('{max}', moneyText(at(giftOwn.max), c.code, language)) };
      })
    : [],
);
/** The last day of a planned sale (ADR 0151 d1), said while it holds, in the page's language. */
const saleUntil = $derived.by(() => {
  if (!product?.saleUntil || !(own?.sale !== null || offered.some((c) => c.sale !== null))) return '';
  try {
    // Ending at an hour (ADR 0154 d2): the day and the hour, in the time zone the owner chose them in.
    const timed = product.saleUntil.length > 10;
    const shown = timed
      ? new Intl.DateTimeFormat(language || 'en', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: product.saleZone || 'UTC', ...(product.saleZone ? {} : { timeZoneName: 'short' as const }) }).format(new Date(product.saleUntil))
      : new Intl.DateTimeFormat(language || 'en', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${product.saleUntil}T12:00:00Z`));
    return said.shopSaleUntil.replace('{day}', shown);
  } catch {
    return said.shopSaleUntil.replace('{day}', product.saleUntil);
  }
});
/** What it costs in cents in each currency, the one shown first: what a service the visitor agreed to is told (ADR 0156 d3). */
const worth = $derived(JSON.stringify(Object.fromEntries([...each].sort((a, b) => Number(b.code === showing) - Number(a.code === showing)).flatMap((one) => { const at = product?.options.length ? one.p?.lowest : one.p ? paid(one.p.own) : null; return typeof at === 'number' ? [[one.code, at]] : []; }))));
const uid = $derived(`buy-${typeId}-${slug}`.replace(/[^A-Za-z0-9_-]/g, '-'));
/** What is sold out of a product whose stock is counted (ADR 0135 d4): its combinations, or '' for the product itself. */
const soldOut = $derived(product?.counted ? (product.options.length ? offered.filter((c) => !c.left).map((c) => c.key) : own && !own.left && own.price !== null ? [''] : []) : []);
</script>

{#if product && own && (product.options.length ? offered.length > 0 : own.price !== null || giftOwn)}
  <form class="buy" id="buy" method="post" action="/_/cart" data-product={`${typeId}/${slug}`} data-worth={worth}>
    <input type="hidden" name="product" value={`${typeId}/${slug}`} />
    {#if language}<input type="hidden" name="language" value={language} />{/if}
    <p class="buy-price">
      {#if giftOwn}{#each limits as one (one.code)}<span data-currency={many ? one.code : undefined} hidden={many && one.code !== showing}>{one.text}</span>{/each}
      {:else if many}{#each each as one (one.code)}{#if one.p}<span data-currency={one.code} hidden={one.code !== showing}>{@render priced(one.code, one.p)}</span>{/if}{/each}
      {:else if main}{@render priced(shop.currency, main)}{/if}
      {#if shop.vat}<small>{said.shopVat}</small>{/if}
      {#if saleUntil}<small class="buy-sale-until" data-sale-until={product.saleUntil}>{saleUntil}</small>{/if}
    </p>
    {#if rated}<p class="buy-rating"><a href="#reviews"><span class="stars" aria-hidden="true">{'★'.repeat(Math.round(rated.average))}{'☆'.repeat(5 - Math.round(rated.average))}</span> {said.reviewsAverage.replace('{average}', String(rated.average))} · {rated.count === 1 ? said.reviewsOne : said.reviewsCount.replace('{count}', String(rated.count))}</a></p>{/if}
    {#if product.counted}<p class="buy-stock" data-left={any ? '' : undefined} data-backorder={later ? '' : undefined}>{later ? said.shopBackorder : any ? said.shopInStock : said.shopOutOfStock}</p>{/if}
    {#if product.options.length}
      <label>{product.options.map((o) => o.name).join(VARIANT_JOIN)}
        <select name="variant" required>
          <option value="">{said.shopChoose}…</option>
          {#each offered as c (c.key)}<option value={c.key} disabled={!c.left} data-money={many ? JSON.stringify(Object.fromEntries(each.map((one) => [one.code, optionText(c.key, one.code, one.p)]))) : undefined}>{optionText(c.key, many ? showing : shop.currency, many ? (each.find((one) => one.code === showing)?.p ?? main) : main)}</option>{/each}
        </select>
      </label>
    {/if}
    {#if giftOwn}
      <label class="buy-gift-amount">{said.giftAmount} <input type="text" name="amount" inputmode="decimal" required autocomplete="off" /></label>
    {/if}
    {#if product.giftCard}
      <details class="buy-gift" data-gift-to>
        <summary>{said.giftSend}</summary>
        <p><label for={`${uid}-name`}>{said.giftName}</label> <input id={`${uid}-name`} type="text" name="giftName" maxlength="80" autocomplete="off" /></p>
        <p><label for={`${uid}-email`}>{said.giftEmail}</label> <input id={`${uid}-email`} type="email" name="giftEmail" maxlength="254" autocomplete="off" /></p>
        <p><label for={`${uid}-from`}>{said.giftFrom}</label> <input id={`${uid}-from`} type="text" name="giftFrom" maxlength="80" autocomplete="name" /></p>
        <p><label for={`${uid}-message`}>{said.giftMessage}</label> <textarea id={`${uid}-message`} name="giftMessage" rows="3" maxlength="500"></textarea></p>
        <p><label for={`${uid}-day`}>{said.giftDay}</label> <input id={`${uid}-day`} type="date" name="giftDay" aria-describedby={`${uid}-day-hint`} /> <small id={`${uid}-day-hint`}>{said.giftDayHint}</small></p>
      </details>
    {/if}
    <label class="buy-quantity">{said.shopQuantity} <input type="number" name="quantity" value="1" min="1" max="999" inputmode="numeric" /></label>
    <button type="submit" disabled={!any}>{said.shopBuy}</button>
    <!-- The wishlist (ADR 0135 d5): kept in the browser by the page's script, which shows the heart; nothing is sent until the list is looked at. -->
    {#if shop.wishlist}<span class="buy-wish"><button type="button" class="wish" data-wish={`${typeId}/${slug}`} aria-pressed="false" hidden><span aria-hidden="true">♡</span> {said.wishlistKeep}</button> <a href="/_/wishlist" data-wish-link hidden>{said.wishlistLink}</a></span>{/if}
  </form>
  <!-- "E-mail me when it's back" (ADR 0135 d4): for the product sold out, or for each combination sold out. -->
  {#if shop.back && product.counted && soldOut.length}
    <form class="form buy-back" method="post" action="/_/stock" data-stock-back>
      <input type="hidden" name="product" value={`${typeId}/${slug}`} />
      {#if language}<input type="hidden" name="language" value={language} />{/if}
      {#if product.options.length}
        <p class="form-field"><label for={`${uid}-back-which`}>{said.stockBackWhich}</label> <select id={`${uid}-back-which`} name="variant" required>{#each soldOut as key (key)}<option value={key}>{key}</option>{/each}</select></p>
      {:else}<input type="hidden" name="variant" value="" />{/if}
      <p class="form-field"><label for={`${uid}-back-email`}>{said.stockBackAsk}</label> <input id={`${uid}-back-email`} type="email" name="email" maxlength="254" autocomplete="email" required placeholder={said.stockBackEmail} /> <button class="button button-quiet" type="submit">{said.stockBackSend}</button></p>
    </form>
  {/if}
{/if}

{#snippet priced(code: string, p: NonNullable<ReturnType<typeof pricesIn>>)}
  {#if product?.options.length}
    {#if p.differ && p.lowest !== null}{said.shopFrom.replace('{price}', moneyText(p.lowest, code, language))}{:else if p.offered[0]}{#if p.offered[0].sale !== null}<del><span class="buy-said">{said.shopWas}</span> {moneyText(p.offered[0].price as number, code, language)}</del> <ins>{moneyText(p.offered[0].sale, code, language)}</ins>{:else}{moneyText(p.offered[0].price as number, code, language)}{/if}{/if}
  {:else if p.own.sale !== null}
    <del><span class="buy-said">{said.shopWas}</span> {moneyText(p.own.price as number, code, language)}</del> <ins>{moneyText(p.own.sale, code, language)}</ins>
  {:else}
    {moneyText(p.own.price as number, code, language)}
  {/if}
{/snippet}
