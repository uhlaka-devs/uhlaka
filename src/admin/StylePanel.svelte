<script lang="ts">
/** The style tab of a selected block: its variant, its own style, and how much of that is not the style's. */
import { type Block, type BlockStyle, ownValueCount, stylePropsFor, type SiteStyle, variantsOf, withoutOwnValues } from '../core/index.ts';
import { say, t } from './messages.ts';
import StyleEditor from './StyleEditor.svelte';

let {
  block,
  siteStyle,
  onstyle,
  onvariant,
  phone = false,
}: { block: Block; siteStyle: SiteStyle; onstyle: (style: BlockStyle) => void; onvariant: (variant: string) => void; /** The editor shows a phone (ADR 0107 d3). */ phone?: boolean } = $props();

const variants = $derived(variantsOf(siteStyle, block.type));
const free = $derived(ownValueCount(block.style));
/** Bumped by "reset", so the editor forgets values that were being typed. */
let round = $state(0);
</script>

{#if variants.length}
  <label class="field">
    <span>{t.inspector.variant}</span>
    <select value={block.variant ?? ''} onchange={(e) => onvariant(e.currentTarget.value)}>
      <option value="">{t.inspector.noVariant}</option>
      {#each variants as variant}<option value={variant}>{variant}</option>{/each}
    </select>
  </label>
{/if}

{#if phone}<p class="hint" data-phone-hint>{t.style.phoneHint}</p>{/if}
{#key round}<StyleEditor style={block.style} {siteStyle} {onstyle} {phone} props={stylePropsFor(block.type, true)} />{/key}

{#if free > 0}
  <p class="hint">{say(t.style.free, { count: free })}</p>
  <button
    type="button"
    onclick={() => {
      round += 1;
      onstyle(withoutOwnValues(block.style));
    }}>{t.style.reset}</button>
{/if}
