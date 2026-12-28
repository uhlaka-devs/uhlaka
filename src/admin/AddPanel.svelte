<script lang="ts">
/**
 * The panel at the left of the builder: the blocks to add, searched and in
 * groups (ADR 0073), the ready-made parts (ADR 0107 d1), and the page's tree.
 */
import type { Block, BlockType, ContentType, KeptPart, SitePage } from '../core/index.ts';
import type { Doc } from './api.ts';
import { BLOCK_GROUPS, BLOCK_WORDS, matches } from './blockGroups.ts';
import { t } from './messages.ts';
import PageTree from './PageTree.svelte';
import ReadyParts from './ReadyParts.svelte';

let {
  page,
  selected,
  leftTab = $bindable(),
  mine = $bindable(),
  selectFromTree,
  move,
  addPattern,
  addCopies,
  forgetPart,
  extensionBlocks,
  designed,
  sitePage,
  blockNeeds,
  add,
}: {
  page: Doc;
  selected: string | null;
  leftTab: 'blocks' | 'ready' | 'tree';
  mine: KeptPart[];
  selectFromTree: (id: string | null) => void;
  move: (id: string, parent: string | null, index: number) => void;
  addPattern: (id: string) => void;
  addCopies: (blocks: Block[]) => void;
  forgetPart: (id: string) => void;
  /** The blocks the extensions that are on add (ADR 0062 d6). */
  extensionBlocks: { id: string; group: string | undefined; label: string }[];
  /** The type whose template is open, if one is. */
  designed: ContentType | undefined;
  sitePage: SitePage | undefined;
  blockNeeds: (type: string) => string | null;
  add: (type: BlockType, content?: Record<string, unknown>) => void;
} = $props();

/** What is typed in the search over "Add a block" (ADR 0073). */
let blockQuery = $state('');
/**
 * The blocks offered, group by group, as the search leaves them; a group left
 * empty is not shown. An extension's block is in the group of what it does,
 * with the program's own (ADR 0089 d4): there is no group of extensions.
 */
const blockGroups = $derived(
  BLOCK_GROUPS.map((group) => ({
    id: group.id,
    // A part of the entry only on a type's page; a page of the site's own part only on that page, and once (ADR 0089 d5).
    types: group.types.filter((ty) => (ty !== 'entry' || !!designed) && (ty !== 'own' || (!!sitePage && !!page && !hasOwn(page.blocks))) && matches(blockQuery, t.types[ty] ?? ty, t.blockNames[ty] ?? '', t.blockHints[ty] ?? '', BLOCK_WORDS[ty] ?? '', ty)),
    extensions: extensionBlocks.filter((one) => one.group === group.id && matches(blockQuery, one.label, one.id)),
  })).filter((group) => group.types.length + group.extensions.length > 0),
);

/** Whether the page of the site holds its own part already. */
const hasOwn = (blocks: Block[]): boolean => blocks.some((b) => b.type === 'own' || hasOwn(b.children ?? []));
</script>

<aside class="left">
  <h2>{t.app.blocks}</h2>
  <div class="devices left-tabs" role="group" aria-label={t.app.blocks}>
    <button type="button" aria-pressed={leftTab === 'blocks'} onclick={() => (leftTab = 'blocks')} data-left-tab="blocks">{t.patterns.tabBlocks}</button>
    <button type="button" aria-pressed={leftTab === 'ready'} onclick={() => (leftTab = 'ready')} data-left-tab="ready">{t.patterns.tabReady}</button>
    <button type="button" aria-pressed={leftTab === 'tree'} onclick={() => (leftTab = 'tree')} data-left-tab="tree">{t.patterns.tabTree}</button>
  </div>
  {#if leftTab === 'tree'}
    <PageTree blocks={page?.blocks ?? []} {selected} onselect={selectFromTree} onmove={move} />
  {:else if leftTab === 'ready'}
    <ReadyParts onpick={addPattern} {mine} onmine={(part) => addCopies(part.blocks)} onforget={forgetPart} />
  {:else}
  <input type="search" class="find" placeholder={t.app.blockSearch} aria-label={t.app.blockSearch} bind:value={blockQuery} data-block-search />
  {#each blockGroups as group (group.id)}
    <details class="blocks" open data-block-group={group.id}>
      <summary>{t.blockGroups[group.id] ?? group.id}</summary>
      <ul class="library">
        {#each group.types as type (type)}
          <li>
            <button
              type="button"
              draggable="true"
              title={blockNeeds(type) ? t.staticMarks[blockNeeds(type) ?? ''] : (t.blockHints[type] ?? '')}
              data-needs-server={blockNeeds(type) ?? undefined}
              ondragstart={(e) => {
                e.dataTransfer?.setData('application/x-uhlaka-type', type);
                if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
              }}
              onclick={() => add(type)}
              data-add={type}>{t.blockNames[type] ?? t.types[type] ?? type}{#if blockNeeds(type)}<span class="needs-server" aria-label={t.staticMarks.badge}>!</span>{/if}</button>
          </li>
        {/each}
        {#each group.extensions as one (one.id)}
          <li>
            <button
              type="button"
              draggable="true"
              title={one.label}
              ondragstart={(e) => {
                e.dataTransfer?.setData('application/x-uhlaka-type', `extension:${one.id}`);
                if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
              }}
              onclick={() => add('extension', { block: one.id })}
              data-add-extension={one.id}>{one.label}</button>
          </li>
        {/each}
      </ul>
    </details>
  {:else}
    <p class="hint" data-no-block>{t.app.noBlock}</p>
  {/each}
  <p class="hint">{t.app.blocksHint}</p>
  {/if}
</aside>

<style>
  .left { --under: var(--surface-lowest); overflow-y: auto; padding: var(--sp-4); background: var(--surface-lowest); }
  .left { grid-area: left; border-right: 1px solid var(--outline-variant); }
  /* Segmented buttons: the devices, light and dark. */
  .devices { display: inline-flex; }
  .devices button { border-radius: 0; margin-inline-start: -1px; padding: 0 var(--sp-3); color: var(--on-surface); }
  .devices button:first-child { border-start-start-radius: var(--shape-full); border-end-start-radius: var(--shape-full); padding-inline-start: var(--sp-4); }
  .devices button:last-child { border-start-end-radius: var(--shape-full); border-end-end-radius: var(--shape-full); padding-inline-end: var(--sp-4); }
  .devices button[aria-pressed='true'] { background: var(--secondary-container); color: var(--on-secondary-container); position: relative; }
  h2 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--on-surface-variant); }
  h2:first-child { margin-top: 0; }
  ul { list-style: none; margin: 0 0 var(--sp-3); padding: 0; display: grid; gap: var(--sp-1); }
  .library { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .left-tabs { display: flex; margin-bottom: var(--sp-3); }
  .left-tabs button { flex: 1; white-space: nowrap; }
  .left-tabs button:first-child, .left-tabs button:last-child { padding-inline: var(--sp-2); }
  .find { width: 100%; min-height: var(--target); margin-bottom: var(--sp-3); padding: 0 var(--sp-4); border: 0; border-radius: var(--shape-full); background: var(--surface-high); color: inherit; font: var(--body-m); }
  .blocks { margin-bottom: var(--sp-2); }
  .blocks summary { cursor: pointer; padding: var(--sp-1) 0; font: var(--title-s); color: var(--on-surface-variant); }
  .blocks .library { margin-top: var(--sp-1); }
  /* The blocks to add: small cards, not pills. */
  .library button { width: 100%; height: 100%; min-height: var(--target); padding: var(--sp-2) var(--sp-3); justify-content: flex-start; border-color: var(--outline-variant); border-radius: var(--shape-sm); color: var(--on-surface); font: var(--body-m); text-align: start; line-height: 1.25; }
  .library button:hover:not(:disabled) { background-color: color-mix(in oklch, var(--on-surface) var(--state-hover), transparent); }
  /* A block a static host cannot answer (ADR 0086 d7): a small mark, the reason in its title. It can still be added. */
  .library .needs-server { display: inline-grid; place-items: center; flex: none; width: 1.1rem; height: 1.1rem; margin-inline-start: auto; border-radius: 50%; background: var(--warning-container); color: var(--on-surface); font: var(--label-s); }
</style>
