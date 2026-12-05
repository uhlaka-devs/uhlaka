<script lang="ts">
/**
 * Numbers (ADR 0107 d2): each in words a reader and a search engine see. Where
 * the browser can, CSS counts it up as it comes into view (base.css); without
 * that, or for a visitor who asked for less motion, it is there at once.
 */
import type { Block, NumbersContent } from '../core/index.ts';
import { isEditing, marker } from './editing.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as NumbersContent);
const editing = isEditing();
const mark = marker();
</script>

{#if c.title || editing}<h2 data-edit={mark('title')}>{c.title}</h2>{/if}
<ul class="numbers">
  {#each c.items as item, i}
    <li class="number">
      <p class="number-value">{item.before}<span class="number-n" style:--to={editing ? undefined : item.number}><span class="number-text">{item.number}</span></span>{item.after}</p>
      {#if item.label || editing}<p class="number-label" data-edit={mark(`items.${i}.label`)}>{item.label}</p>{/if}
    </li>
  {/each}
</ul>
