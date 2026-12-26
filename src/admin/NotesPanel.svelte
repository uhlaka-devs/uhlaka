<script lang="ts">
/**
 * Notes between colleagues, beside the page open in the builder (ADR 0160):
 * a new one, on the whole page or on the block selected, then the open
 * conversations, then those done. Pressing what a note is about selects that
 * block on the page.
 */
import { type Block, blocksText, findById, languageName } from '../core/index.ts';
import { api, type Kind, type NotesState, type NoteThread, type Person } from './api.ts';
import { say, t } from './messages.ts';
import NoteCard from './NoteCard.svelte';

let { slug, kind, notes, blocks, selected, me, people, mails, onselect, onchange, onclose }: { slug: string; kind: Kind; notes: NoteThread[]; blocks: Block[]; selected: string | null; me: string; people: Person[]; mails: boolean; onselect: (id: string | null) => void; onchange: (now: NotesState) => void; onclose: () => void } = $props();

let text = $state('');
let to = $state('');
let busy = $state(false);
let problem = $state('');

const open = $derived(notes.filter((n) => !n.done));
const done = $derived(notes.filter((n) => n.done));
const others = $derived(people.filter((p) => p.id !== me));
const target = $derived(selected ? findById(blocks, selected) : null);

/** A block by its kind and first words, as the page's tree names it. */
const named = (block: Block): string => {
  const words = blocksText([{ ...block, children: [] }], 40);
  return `${t.types[block.type] ?? block.type}${words ? `: ${words}` : ''}`;
};

async function add(): Promise<void> {
  busy = true;
  problem = '';
  try {
    const now = await api.addNote({ slug, kind, text, ...(target ? { block: target.id } : {}), ...(to ? { for: to } : {}) });
    text = '';
    to = '';
    onchange(now);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}
</script>

{#snippet card(thread: NoteThread)}
  {const on = $derived(thread.block ? findById(blocks, thread.block) : null)}
  <NoteCard {thread} {me} {onchange}>
    {#snippet about()}
      {#if on}<button type="button" class="on-block" onclick={() => onselect(on.id)} data-note-goto>{named(on)}</button>
      {:else}<span class="what">{thread.block ? t.notes.gone : t.notes.whole}</span>{/if}
      {#if thread.language}<span class="what">{languageName(thread.language)}</span>{/if}
    {/snippet}
  </NoteCard>
{/snippet}

<section class="notes" data-notes-panel>
  <header>
    <h2>{t.notes.heading}</h2>
    <button type="button" class="quiet" onclick={onclose} data-notes-close>{t.look.done}</button>
  </header>
  <p class="hint">{t.notes.hint}</p>

  <form onsubmit={(e) => (e.preventDefault(), void add())}>
    <p class="target" data-note-target={target?.id ?? ''}>
      <span>{t.notes.about}: <strong>{target ? named(target) : t.notes.whole}</strong></span>
      {#if target}<button type="button" class="quiet" onclick={() => onselect(null)} data-note-whole>{t.notes.whole}</button>{/if}
    </p>
    {#if !target}<p class="hint">{t.notes.pick}</p>{/if}
    <label class="field">
      <span>{t.notes.text}</span>
      <textarea rows="3" maxlength="2000" bind:value={text} data-note-text></textarea>
    </label>
    {#if others.length}
      <label class="field">
        <span>{t.notes.for}</span>
        <select bind:value={to} data-note-to>
          <option value="">{t.notes.anyone}</option>
          {#each others as person (person.id)}<option value={person.id}>{person.name || t.notes.someone}</option>{/each}
        </select>
        {#if to && mails}<small>{t.notes.emailed}</small>{/if}
      </label>
    {/if}
    <button type="submit" class="primary" disabled={busy || !text.trim()} data-note-add>{t.notes.add}</button>
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  </form>

  {#each open as thread (thread.id)}{@render card(thread)}{:else}<p class="hint" data-notes-none>{t.notes.none}</p>{/each}
  {#if done.length}
    <details data-notes-done>
      <summary>{say(t.notes.showDone, { count: done.length })}</summary>
      <div class="list">{#each done as thread (thread.id)}{@render card(thread)}{/each}</div>
    </details>
  {/if}
</section>

<style>
  .notes, form, .list { display: grid; gap: var(--sp-3); }
  form { padding-bottom: var(--sp-3); border-bottom: 1px solid var(--outline-variant); }
  form > button { justify-self: start; }
  header { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); }
  h2, p { margin: 0; }
  textarea, select { width: 100%; }
  .target { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--sp-1) var(--sp-2); }
  .target button { font: var(--label-m); padding: 0 var(--sp-1); min-height: 24px; }
  .on-block { border: 0; padding: 0; min-height: 24px; background: none; color: var(--primary); font-size: var(--size-s); font-weight: 600; text-align: start; cursor: pointer; }
  .what { color: var(--on-surface-variant); }
  details summary { cursor: pointer; margin-bottom: var(--sp-2); }
</style>
