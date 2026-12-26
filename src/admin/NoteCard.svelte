<script lang="ts">
/**
 * One conversation between colleagues (ADR 0160): the note, its answers, and
 * what this person may do with it. What it is about is said by whoever shows
 * it, above the words.
 */
import type { Snippet } from 'svelte';
import { api, type NotePerson, type NoteShown, type NotesState, type NoteThread } from './api.ts';
import { say, t } from './messages.ts';

let { thread, me, about, onchange }: { thread: NoteThread; me: string; about: Snippet; onchange: (now: NotesState) => void } = $props();

let answer = $state('');
let answering = $state(false);
let editing = $state<{ id: string; text: string } | null>(null);
/** The note whose Delete was pressed once: the second press deletes it. */
let removing = $state('');
let busy = $state(false);
let problem = $state('');

const name = (person: NotePerson): string => (person.id === me ? t.notes.you : person.name || t.notes.someone);
const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function act(work: () => Promise<NotesState>, after: () => void = () => {}): Promise<void> {
  busy = true;
  problem = '';
  try {
    const now = await work();
    after();
    onchange(now);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}
const send = () => act(() => api.addNote({ kind: thread.kind, slug: thread.slug, parent: thread.id, text: answer }), () => ((answer = ''), (answering = false)));
const save = (edit: { id: string; text: string }) => act(() => api.editNote(edit.id, edit.text), () => (editing = null));
</script>

{#snippet one(note: NoteShown)}
  <p class="from">
    <strong>{name(note.by)}</strong>
    {#if note.via}<span>{say(t.notes.via, { key: note.via })}</span>{/if}
    <small><time datetime={note.at}>{when(note.at)}</time>{note.edited ? ` · ${t.notes.edited}` : ''}</small>
  </p>
  {#if editing?.id === note.id}
    {const edit = $derived(editing)}
    <textarea rows="3" maxlength="2000" aria-label={t.notes.text} bind:value={edit.text} data-note-edit-text></textarea>
    <div class="actions">
      <button type="button" disabled={busy || !edit.text.trim()} onclick={() => save(edit)} data-note-save>{t.notes.save}</button>
      <button type="button" class="quiet" onclick={() => (editing = null)}>{t.notes.cancel}</button>
    </div>
  {:else}
    <p class="words" dir="auto">{note.text}</p>
    {#if note.mine || note.removable}
      <div class="actions small">
        {#if note.mine}<button type="button" class="quiet" onclick={() => (editing = { id: note.id, text: note.text })} data-note-edit>{t.notes.edit}</button>{/if}
        {#if note.removable}
          <button type="button" class={['quiet', removing === note.id && 'bad']} disabled={busy} onclick={() => (removing === note.id ? act(() => api.deleteNote(note.id)) : (removing = note.id))} onblur={() => (removing = '')} data-note-remove>{removing === note.id ? t.notes.removeSure : t.notes.remove}</button>
        {/if}
      </div>
    {/if}
  {/if}
{/snippet}

<article class={['note', thread.waits && 'waits', thread.done && 'done']} data-note={thread.id} data-note-block={thread.block}>
  <div class="about">
    {@render about()}
    {#if thread.for}<span class="for" data-note-for>{say(t.notes.forWhom, { name: thread.for.id === me ? t.notes.you.toLowerCase() : thread.for.name || t.notes.someone.toLowerCase() })}</span>{/if}
  </div>
  {@render one(thread)}
  {#if thread.answers.length}
    <ul>
      {#each thread.answers as reply (reply.id)}<li data-note-answer={reply.id}>{@render one(reply)}</li>{/each}
    </ul>
  {/if}
  {#if thread.done}<p class="hint" data-note-done-by>{say(t.notes.doneBy, { name: name(thread.done.by) })} · {when(thread.done.at)}</p>{/if}
  {#if answering}
    <textarea rows="3" maxlength="2000" aria-label={t.notes.answer} bind:value={answer} data-note-answer-text></textarea>
  {/if}
  <div class="actions">
    {#if answering}
      <button type="button" disabled={busy || !answer.trim()} onclick={send} data-note-send>{t.notes.send}</button>
      <button type="button" class="quiet" onclick={() => (answering = false)}>{t.notes.cancel}</button>
    {:else}
      <button type="button" onclick={() => (answering = true)} data-note-reply>{t.notes.answer}</button>
      {#if thread.settles}<button type="button" class="quiet" disabled={busy} onclick={() => act(() => api.settleNote(thread.id, !thread.done))} data-note-settle>{thread.done ? t.notes.reopen : t.notes.done}</button>{/if}
    {/if}
  </div>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</article>

<style>
  .note { display: grid; gap: var(--sp-2); padding: var(--sp-3); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); }
  .note.waits { border-inline-start: 4px solid var(--primary); }
  .note.done { background: none; }
  .about { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-1) var(--sp-2); font-size: var(--size-s); }
  .for { padding: 0 var(--sp-2); border-radius: var(--shape-full); background: var(--secondary-container); color: var(--on-secondary-container); }
  .from { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-2); }
  .from span, .from small { color: var(--on-surface-variant); font-size: var(--size-s); }
  .words { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
  ul { list-style: none; margin: 0; padding: 0; padding-inline-start: var(--sp-3); border-inline-start: 2px solid var(--outline-variant); display: grid; gap: var(--sp-3); }
  li { display: grid; gap: var(--sp-1); }
  textarea { width: 100%; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .actions.small button { font: var(--label-m); padding: 0 var(--sp-1); min-height: 24px; }
  .hint { margin: 0; }
</style>
