<script lang="ts">
/**
 * Features (ADR 0107 d2): an icon, a title, a line and a link each, in
 * columns or as a list. The icons come from a closed set and are written into
 * the page as SVG, hidden from readers: nothing is loaded from elsewhere.
 */
import { type Block, type FeaturesContent, iconSvg, isLink, relOf } from '../core/index.ts';
import { isEditing, marker } from './editing.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as FeaturesContent);
const editing = isEditing();
const mark = marker();
const look = $derived(`features-${c.look || '3'}`);
</script>

{#if c.title || editing}<h2 data-edit={mark('title')}>{c.title}</h2>{/if}
{#if c.intro || editing}<p class="lead" data-edit={mark('intro')} data-multiline={mark('1')}>{c.intro}</p>{/if}
<ul class={['features', look]}>
  {#each c.items as item, i}
    {#if item.title || item.text || editing}
      <li class="feature">
        {#if item.icon}<span class="feature-icon">{@html iconSvg(item.icon)}</span>{/if}
        <div class="feature-words">
          {#if item.title || editing}<h3 data-edit={mark(`items.${i}.title`)}>{item.title}</h3>{/if}
          {#if item.text || editing}<p data-edit={mark(`items.${i}.text`)} data-multiline={mark('1')}>{item.text}</p>{/if}
          {#if item.link && isLink(item.link)}<p class="feature-link"><a href={item.link.href} rel={relOf(item.link)}>{item.link.label}</a></p>{/if}
        </div>
      </li>
    {/if}
  {/each}
</ul>
