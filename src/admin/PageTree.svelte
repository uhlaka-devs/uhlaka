<script lang="ts">
/**
 * The page's tree (ADR 0107 d8): the page's blocks as a tree, by their names
 * and first words, beside the canvas. A click selects one on the page;
 * dragging moves it, before or after another, or into a group. It helps when
 * a block sits inside a group inside columns and is hard to click.
 */
import { type Block, blocksText, isContainerType, isSelfOrDescendant, parentIdOf } from '../core/index.ts';
import { t } from './messages.ts';

let { blocks, selected, onselect, onmove }: { blocks: Block[]; selected: string | null; onselect: (id: string) => void; onmove: (id: string, parent: string | null, index: number) => void } = $props();

let dragging = $state<string | null>(null);
/** Where a drop would go, for the line drawn there. */
let over = $state<{ id: string; where: 'before' | 'after' | 'into' } | null>(null);

const words = (block: Block): string => blocksText([{ ...block, children: [] }], 48);

function whereOn(event: DragEvent, block: Block): 'before' | 'after' | 'into' {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const y = (event.clientY - box.top) / Math.max(1, box.height);
  if (isContainerType(block.type) && block.type !== 'tabs' && y > 0.3 && y < 0.7) return 'into';
  return y < 0.5 ? 'before' : 'after';
}

function drop(target: Block, where: 'before' | 'after' | 'into'): void {
  const id = dragging;
  dragging = null;
  over = null;
  if (!id || id === target.id || isSelfOrDescendant(blocks, id, target.id)) return;
  if (where === 'into') {
    onmove(id, target.id, (target.children ?? []).filter((b) => b.id !== id).length);
    return;
  }
  const parent = parentIdOf(blocks, target.id) ?? null;
  const siblings = (parent ? (findIn(blocks, parent)?.children ?? []) : blocks).filter((b) => b.id !== id);
  const at = siblings.findIndex((b) => b.id === target.id);
  onmove(id, parent, where === 'before' ? at : at + 1);
}

function findIn(list: Block[], id: string): Block | null {
  for (const b of list) {
    if (b.id === id) return b;
    const inner = findIn(b.children ?? [], id);
    if (inner) return inner;
  }
  return null;
}
</script>

{#snippet branch(list: Block[])}
  <ul role="group">
    {#each list as block (block.id)}
      <li role="treeitem" aria-selected={selected === block.id} aria-expanded={block.children?.length ? true : undefined}>
        <button
          type="button"
          class={['row', selected === block.id && 'on', over?.id === block.id && `over-${over.where}`]}
          draggable="true"
          onclick={() => onselect(block.id)}
          ondragstart={(e) => {
            dragging = block.id;
            e.dataTransfer?.setData('text/plain', block.id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          }}
          ondragend={() => ((dragging = null), (over = null))}
          ondragover={(e) => {
            if (!dragging) return;
            e.preventDefault();
            over = { id: block.id, where: whereOn(e, block) };
          }}
          ondragleave={() => over?.id === block.id && (over = null)}
          ondrop={(e) => {
            e.preventDefault();
            drop(block, whereOn(e, block));
          }}
          data-tree-block={block.id}
        >
          <strong>{t.types[block.type] ?? block.type}</strong>
          {#if words(block)}<span>{words(block)}</span>{/if}
        </button>
        {#if block.children?.length}{@render branch(block.children)}{/if}
      </li>
    {/each}
  </ul>
{/snippet}

<nav class="tree" aria-label={t.tree.heading} data-page-tree>
  <p class="hint">{t.tree.hint}</p>
  {#if blocks.length}
    <div role="tree">{@render branch(blocks)}</div>
  {:else}
    <p class="hint">{t.tree.empty}</p>
  {/if}
</nav>

<style>
  .tree ul { list-style: none; margin: 0; padding: 0; }
  .tree ul ul { padding-inline-start: var(--sp-4); border-inline-start: 1px solid var(--outline-variant); margin-inline-start: var(--sp-2); }
  .row { display: flex; flex-direction: column; align-items: flex-start; gap: 0; width: 100%; padding: var(--sp-1) var(--sp-2); border: 0; border-radius: var(--shape-xs); background: none; color: inherit; font: var(--body-s); text-align: start; cursor: grab; }
  .row:hover { background: var(--surface-container); }
  .row.on { background: var(--secondary-container); color: var(--on-secondary-container); }
  .row strong { font: var(--label-m); }
  .row span { color: var(--on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .row.over-before { box-shadow: inset 0 2px 0 var(--primary); }
  .row.over-after { box-shadow: inset 0 -2px 0 var(--primary); }
  .row.over-into { outline: 2px solid var(--primary); outline-offset: -2px; }
</style>
