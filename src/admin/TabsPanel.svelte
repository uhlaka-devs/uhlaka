<script lang="ts">
/**
 * The panel of a Tabs block (ADR 0107 d2): how it shows, whether the first
 * starts open, and its tabs. Each tab is a title and a group at the same
 * place, so adding or removing one adds or removes both together.
 */
import { BLOCKS, type Block, createBlock, type Field, TABS_MAX } from '../core/index.ts';
import Fields from './Fields.svelte';
import { say, t } from './messages.ts';
import { setPath } from './paths.ts';

let { block, onpatch }: { block: Block; onpatch: (change: (b: Block) => Block) => void } = $props();

const fields = BLOCKS.tabs.fields as Record<string, Field>;
const settings = { look: fields.look, open: fields.open } as Record<string, Field>;
const items = $derived((block.content.items as { title: string }[] | undefined) ?? []);

const setTitle = (i: number, title: string): void =>
  onpatch((b) => ({ ...b, content: { ...b.content, items: (b.content.items as { title: string }[]).map((item, j) => (j === i ? { ...item, title } : item)) } }));

const addTab = (): void =>
  onpatch((b) => ({
    ...b,
    content: { ...b.content, items: [...(b.content.items as { title: string }[]), { title: say(t.tabsPanel.title, { n: items.length + 1 }) }] },
    children: [...(b.children ?? []), createBlock('group')],
  }));

const removeTab = (i: number): void =>
  onpatch((b) => ({
    ...b,
    content: { ...b.content, items: (b.content.items as { title: string }[]).filter((_, j) => j !== i) },
    children: (b.children ?? []).filter((_, j) => j !== i),
  }));
</script>

<Fields fields={settings} content={block.content} onchange={(path, value) => onpatch((b) => ({ ...b, content: setPath(b.content, path, value) }))} />
<fieldset class="field" data-tabs-items>
  <legend>{t.tabsPanel.tabs}</legend>
  <p class="hint">{t.tabsPanel.hint}</p>
  {#each items as item, i (i)}
    <div class="item">
      <label><span>{say(t.tabsPanel.title, { n: i + 1 })}</span>
        <input type="text" maxlength="120" value={item.title} oninput={(e) => setTitle(i, e.currentTarget.value)} data-tab-title={i} />
      </label>
      {#if items.length > 1}<button type="button" class="quiet" onclick={() => removeTab(i)} data-tab-remove={i}>{t.tabsPanel.remove}</button>{/if}
    </div>
  {/each}
  {#if items.length < TABS_MAX}<button type="button" onclick={addTab} data-tab-add>{t.tabsPanel.add}</button>{/if}
</fieldset>
