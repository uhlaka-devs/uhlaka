<script lang="ts">
/**
 * A document of the library, in the details of Media (ADR 0169): its title,
 * the address that does not change, its category, whether it is published and
 * who may open it (d6), and its versions: a new one uploaded over it keeps the
 * address, and an earlier one can be brought back (d4).
 */
import type { Level } from '../core/index.ts';
import { api, type DocumentCategory, type DocumentLimit, type LibraryDocument, signedIn } from './api.ts';
import { categoryTree, indented } from './documentTree.ts';
import { adminLanguage, say, t } from './messages.ts';

let { name, categories, onchanged }: { name: string; categories: DocumentCategory[]; onchanged: (document: LibraryDocument) => void } = $props();

let document = $state<LibraryDocument | null>(null);
let title = $state('');
let address = $state('');
let category = $state('');
let published = $state(true);
let who = $state<'' | 'signed' | 'members'>('');
/** The member levels that may open it, when `who` is members; the levels the owner named, null while visitor accounts are off. */
let chosen = $state<string[]>([]);
let levels = $state<Level[] | null>(null);
let busy = $state(false);
let problem = $state('');
let note = $state('');
let versionInput: HTMLInputElement | undefined = $state();
const tree = $derived(categoryTree(categories));

function fill(given: LibraryDocument): void {
  document = given;
  title = given.title;
  address = given.name;
  category = given.category;
  published = given.published;
  who = given.limit?.who ?? '';
  chosen = given.limit?.who === 'members' ? [...given.limit.levels] : [];
}

// The levels come from visitor accounts (ADR 0064 d3), as for a page's "Who sees it".
$effect(() => {
  void api.audiences(adminLanguage()).then(
    (shown) => (levels = shown.levels ?? null),
    () => (levels = null),
  );
});

/** A level ticked or not: one at least stays, or members would mean nobody. */
function toggleLevel(id: string, on: boolean): void {
  const next = on ? [...chosen, id] : chosen.filter((l) => l !== id);
  if (next.length) chosen = next;
}

$effect(() => {
  const asked = name;
  void api.document(asked).then(
    (read) => {
      if (asked === name) fill(read.document);
    },
    (error: unknown) => (problem = error instanceof Error ? error.message : String(error)),
  );
});

const limitOf = (): DocumentLimit => (who === 'signed' ? { who: 'signed' } : who === 'members' && chosen.length ? { who: 'members', levels: [...chosen] } : null);
const sameLevels = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l) => b.includes(l));
const changed = $derived(
  !!document &&
    (title.trim() !== document.title ||
      address.trim() !== document.name ||
      category !== document.category ||
      published !== document.published ||
      who !== (document.limit?.who ?? '') ||
      (who === 'members' && !sameLevels(chosen, document.limit?.who === 'members' ? document.limit.levels : []))),
);

async function work(step: () => Promise<{ document: LibraryDocument }>, said = t.documents.saved): Promise<void> {
  busy = true;
  problem = '';
  note = '';
  try {
    const done = await step();
    const read = await api.document(done.document.name);
    fill(read.document);
    note = said;
    onchanged(read.document);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  busy = false;
}

const save = (): Promise<void> =>
  work(() => api.setDocument(name, { title: title.trim(), category, published, limit: limitOf(), ...(address.trim() !== document?.name ? { name: address.trim().toLowerCase() } : {}) }));

async function newVersion(event: Event): Promise<void> {
  const file = (event.currentTarget as HTMLInputElement).files?.[0];
  if (file) await work(() => api.addDocumentVersion(name, file));
  if (versionInput) versionInput.value = '';
}

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const when = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(globalThis.document?.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' });
};
</script>

<div class="document" data-document={name}>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if document}
    {#if signedIn.staff}
      <form onsubmit={(e) => (e.preventDefault(), save())}>
        <label class="field">
          <span>{t.documents.title}</span>
          <input type="text" maxlength="200" bind:value={title} required data-document-title />
        </label>
        <label class="field">
          <span>{t.documents.name}</span>
          <input type="text" maxlength="120" bind:value={address} required spellcheck="false" data-document-name />
          <small>{t.documents.nameHint}</small>
        </label>
        <label class="field">
          <span>{t.documents.category}</span>
          <select bind:value={category} data-document-category>
            <option value="">{t.documents.noCategory}</option>
            {#each tree as shown (shown.category.id)}<option value={shown.category.id}>{indented(shown)}</option>{/each}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" bind:checked={published} data-document-published />
          <span>{t.documents.published}</span>
        </label>
        {#if !published}<small class="hint">{t.documents.publishedHint}</small>{/if}
        <label class="field">
          <span>{t.documents.who}</span>
          <select
            bind:value={who}
            onchange={() => {
              if (who === 'members' && !chosen.length && levels?.[0]) chosen = [levels[0].id];
            }}
            data-document-who
          >
            <option value="">{t.documents.everyone}</option>
            <option value="signed">{t.documents.signed}</option>
            {#if levels?.length || document.limit?.who === 'members'}<option value="members">{t.documents.membersOf}</option>{/if}
          </select>
        </label>
        {#if who === 'members'}
          <fieldset class="levels" data-document-levels>
            <legend>{t.documents.levels}</legend>
            {#each levels ?? [] as level (level.id)}
              <label class="check"><input type="checkbox" checked={chosen.includes(level.id)} onchange={(e) => toggleLevel(level.id, e.currentTarget.checked)} data-document-level={level.id} /><span>{level.name}</span></label>
            {/each}
            <!-- A level the document names that is no longer among the owner's: shown, so it can be taken off. -->
            {#each chosen.filter((id) => !(levels ?? []).some((l) => l.id === id)) as gone (gone)}
              <label class="check"><input type="checkbox" checked onchange={(e) => toggleLevel(gone, e.currentTarget.checked)} data-document-level={gone} /><span>{gone}</span></label>
            {/each}
          </fieldset>
        {/if}
        <p class="row">
          <button type="submit" class="primary" disabled={!changed || busy || !title.trim()} data-document-save>{t.documents.save}</button>
          {#if note}<span class="hint" role="status">{note}</span>{/if}
        </p>
      </form>
    {:else}
      <p class="title">{document.title}</p>
    {/if}
    <section aria-labelledby="document-versions">
      <h3 id="document-versions">{t.documents.versions}</h3>
      <ol class="versions" data-document-versions>
        {#each document.history ?? [] as version (version.file)}
          <li>
            <span>{version.by ? say(t.documents.versionBy, { at: when(version.at), by: version.by }) : when(version.at)} · {size(version.size)}</span>
            {#if version.file === document.file}
              <strong>{t.documents.current}</strong>
            {:else if signedIn.staff}
              <button type="button" class="quiet" disabled={busy} onclick={() => work(() => api.restoreDocumentVersion(name, version.file))} data-document-restore={version.file}>{t.documents.bringBack}</button>
            {/if}
          </li>
        {/each}
      </ol>
      {#if signedIn.staff}
        <p class="row">
          <button type="button" onclick={() => versionInput?.click()} disabled={busy} data-document-version>{busy ? t.documents.uploading : t.documents.newVersion}</button>
          <input type="file" bind:this={versionInput} onchange={newVersion} hidden data-document-version-file />
        </p>
        <small class="hint">{t.documents.versionHint}</small>
      {/if}
    </section>
  {/if}
</div>

<style>
  .document { display: grid; gap: var(--sp-3); }
  form { display: grid; gap: var(--sp-2); }
  .check { display: flex; align-items: center; gap: var(--sp-2); }
  .levels { display: grid; gap: 0.2rem; margin: 0; padding: 0 0 0 var(--sp-6); border: 0; }
  .levels legend { padding: 0; margin-bottom: var(--sp-1); color: var(--on-surface-variant); font-size: var(--size-s); }
  .row { display: flex; align-items: center; gap: var(--sp-2); margin: 0; }
  .title { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
  h3 { margin: 0 0 var(--sp-2); font-size: var(--size-m); }
  .versions { margin: 0 0 var(--sp-2); padding: 0; list-style: none; display: grid; gap: var(--sp-1); font-size: var(--size-s); }
  .versions li { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); }
</style>
