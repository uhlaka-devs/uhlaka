<script lang="ts">
import { type Block, type HeroContent, isLink } from '../core/index.ts';
import Action from './Action.svelte';
import { isEditing, marker, picture } from './editing.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as HeroContent);
const editing = isEditing();
const mark = marker();
const pic = picture();
// In the editor a button shows as soon as it has words, so it can be seen while its address is still missing.
const shown = (link: HeroContent['action']): link is NonNullable<HeroContent['action']> => (editing ? !!link?.label : isLink(link));
</script>

<div class={['hero', { 'has-image': c.image }]}>
  <div class="hero-text">
    {#if c.eyebrow || editing}<p class="eyebrow" data-edit={mark('eyebrow')}>{c.eyebrow}</p>{/if}
    <h1 data-edit={mark('title')}>{c.title}</h1>
    {#if c.subtitle || editing}<p class="lead" data-edit={mark('subtitle')} data-multiline={mark('1')}>{c.subtitle}</p>{/if}
    {#if shown(c.action) || shown(c.secondaryAction)}
      <p class="actions">
        {#if shown(c.action)}<Action link={c.action} class="button" edit={mark('action.label')} />{/if}
        {#if shown(c.secondaryAction)}<Action link={c.secondaryAction} class="button quiet" edit={mark('secondaryAction.label')} />{/if}
      </p>
    {/if}
  </div>
  {#if c.image}{const pa = $derived(pic(c.image.src, 'half'))}<img class="hero-image" src={c.image.src} srcset={pa.srcset} sizes={pa.sizes} width={pa.width} height={pa.height} style={pa.style} alt={c.image.alt} />{/if}
</div>
