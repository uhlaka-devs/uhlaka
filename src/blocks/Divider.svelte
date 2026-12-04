<script lang="ts">
/** A divider (ADR 0107 d2): a line, or only space, its room one of the theme's space tokens. */
import type { Block, DividerContent } from '../core/index.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as DividerContent);
</script>

{#if c.look === 'space'}
  <div class="divider" data-size={c.size || 'md'} aria-hidden="true"></div>
{:else}
  <hr class="divider" data-size={c.size || 'md'} />
{/if}
