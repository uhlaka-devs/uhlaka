<script lang="ts">
/**
 * The part the program draws itself on a page of the site (ADR 0089 d5): the
 * cart, checkout, an order or My account. The runtime puts it in place of the
 * mark; the builder shows an example, which cannot be typed into. On any other
 * page it draws nothing.
 */
import type { Block } from '../core/index.ts';
import { getOwn, OWN_MARK } from './editing.ts';

let { block: _block }: { block: Block } = $props();
const own = getOwn();
</script>

{#if own === OWN_MARK}{@html OWN_MARK}{:else if own !== undefined}<div class="own-part" data-frozen>{@html own}</div>{/if}
