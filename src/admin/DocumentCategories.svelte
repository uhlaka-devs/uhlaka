<script lang="ts">
/**
 * The categories of documents (ADR 0169 d2), in Media: a tree, each named by
 * the author. Add one, rename it, move it into another, delete one that holds
 * nothing (the server says when it still does).
 */
import { api, type DocumentCategory } from './api.ts';
import { categoryTree, indented, withBelow } from './documentTree.ts';
import { t } from './messages.ts';

let { categories, onchanged }: { categories: DocumentCategory[]; onchanged: (categories: DocumentCategory[]) => void } = $props();

let name = $state('');
let parent = $state('');
let problem = $state('');
let busy = $state(false);
/** The category being renamed or moved, and what is written for it. */
let editing = $state<string | null>(null);
let editName = $state('');
let editParent = $state('');
const tree = $derived(categoryTree(categories));

async function work(step: () => Promise<{ categories: DocumentCategory[] }>): Promise<boolean> {
  busy = true;
  problem = '';
  try {
    onchanged((await step()).categories);
    return true;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
    return false;
  } finally {
    busy = false;
  }
}

async function add(): Promise<void> {
  if (await work(() => api.addDocumentCategory(name.trim(), parent))) name = '';
}

function edit(category: DocumentCategory): void {
  editing = category.id;
  editName = category.name;
  editParent = category.parent;
}

async function saveEdit(id: string): Promise<void> {
  if (await work(() => api.setDocumentCategory(id, { name: editName.trim(), parent: editParent }))) editing = null;
}
</script>

<details class="categories" data-document-categories>
  <summary>{t.documents.categories}</summary>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  <ul>
    {#each tree as shown (shown.category.id)}
      <li style="padding-inline-start:{shown.depth * 1.25}rem" data-document-category-row={shown.category.id}>
        {#if editing === shown.category.id}
          <form class="row" onsubmit={(e) => (e.preventDefault(), saveEdit(shown.category.id))}>
            <input type="text" maxlength="100" bind:value={editName} required aria-label={t.documents.categoryName} />
            <select bind:value={editParent} aria-label={t.documents.categoryIn}>
              <option value="">{t.documents.top}</option>
              {#each tree.filter((other) => !withBelow(categories, shown.category.id).has(other.category.id)) as other (other.category.id)}<option value={other.category.id}>{indented(other)}</option>{/each}
            </select>
            <button type="submit" disabled={busy || !editName.trim()}>{t.documents.save}</button>
            <button type="button" class="quiet" onclick={() => (editing = null)}>{t.documents.planCancel}</button>
          </form>
        {:else}
          <span>{shown.category.name}</span>
          <button type="button" class="quiet" onclick={() => edit(shown.category)} disabled={busy}>{t.documents.rename}</button>
          <button type="button" class="quiet" onclick={() => work(() => api.removeDocumentCategory(shown.category.id))} disabled={busy} data-document-category-remove={shown.category.id}>{t.documents.removeCategory}</button>
        {/if}
      </li>
    {/each}
  </ul>
  <form class="row" onsubmit={(e) => (e.preventDefault(), add())}>
    <label class="field">
      <span>{t.documents.categoryName}</span>
      <input type="text" maxlength="100" bind:value={name} required data-document-category-name />
    </label>
    <label class="field">
      <span>{t.documents.categoryIn}</span>
      <select bind:value={parent} data-document-category-parent>
        <option value="">{t.documents.top}</option>
        {#each tree as shown (shown.category.id)}<option value={shown.category.id}>{indented(shown)}</option>{/each}
      </select>
    </label>
    <button type="submit" disabled={busy || !name.trim()} data-document-category-add>{t.documents.addCategory}</button>
  </form>
</details>

<style>
  .categories { margin-bottom: var(--sp-4); padding: var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  summary { cursor: pointer; font-weight: 600; }
  ul { list-style: none; margin: var(--sp-2) 0; padding: 0; display: grid; gap: var(--sp-1); }
  li { display: flex; align-items: center; gap: var(--sp-2); }
  li span { flex: 1; }
  .row { display: flex; flex-wrap: wrap; align-items: end; gap: var(--sp-2); margin: 0; }
</style>
