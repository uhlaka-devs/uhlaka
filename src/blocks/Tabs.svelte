<script lang="ts">
/**
 * Tabs, or one under another (ADR 0107 d2). On the site each tab is the
 * browser's `details`, one open at a time by their shared name, so it works
 * without any script; on a wide screen "tabs" draws the titles in a row where
 * the browser can (base.css), and on a phone always one under another. In the
 * editor every tab is open, its title typed on the page.
 */
import type { Block, TabsContent } from '../core/index.ts';
import BlockView from './BlockView.svelte';
import { isEditing, marker } from './editing.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as TabsContent);
const editing = isEditing();
const mark = marker();
const children = $derived(block.children ?? []);
</script>

{#if editing}
  <div class="tabs" data-look="stack">
    {#each children as child, i (child.id)}
      <div class="tab">
        <p class="tab-title" data-edit={mark(`items.${i}.title`)}>{c.items[i]?.title ?? ''}</p>
        <div class="tab-body"><BlockView block={child} /></div>
      </div>
    {/each}
  </div>
{:else}
  <div class="tabs" data-look={c.look === 'stack' ? 'stack' : 'tabs'} style:--tabs={children.length}>
    {#each children as child, i (child.id)}
      <details class="tab" name={`tabs-${block.id}`} open={c.open && i === 0}>
        <summary class="tab-title">{c.items[i]?.title || String(i + 1)}</summary>
        <div class="tab-body"><BlockView block={child} /></div>
      </details>
    {/each}
  </div>
{/if}
