<script lang="ts">
/**
 * Every open note of the site (ADR 0160 d3): those that wait for this person
 * first, then the others. A note is answered here, or its page is opened
 * with its notes beside it.
 */
import { onMount } from 'svelte';
import { type ContentType, languageName, SECTION_KIND } from '../core/index.ts';
import { api, type Kind, type NotesState, type NoteThread, type State } from './api.ts';
import { t } from './messages.ts';
import NoteCard from './NoteCard.svelte';

let { site, types, onopen, onwaiting }: { site: State; types: ContentType[]; onopen: (slug: string, kind: Kind) => void; onwaiting: (count: number) => void } = $props();

let notes = $state.raw<NoteThread[] | null>(null);
let problem = $state('');
const waiting = $derived((notes ?? []).filter((n) => n.waits));
const others = $derived((notes ?? []).filter((n) => !n.waits));

async function look(): Promise<void> {
  try {
    const now = await api.notes();
    notes = now.notes;
    onwaiting(now.waiting);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
onMount(look);
/** A write answers with its page's notes; the list is every page's, so it is asked again. */
const changed = (_now: NotesState): void => void look();

/** What a note is on, by its title, and what that is. */
function place(note: NoteThread): { title: string; what: string } {
  const type = types.find((ty) => ty.id === note.kind);
  const list = type ? site.entries[type.id] : note.kind === SECTION_KIND ? site.sections : site.pages;
  const found = list?.find((one) => one.slug === note.slug);
  return { title: found?.title || note.slug || t.app.home, what: type ? type.singular : note.kind === SECTION_KIND ? t.activity.areas.section : t.inspector.page };
}
</script>

{#snippet card(thread: NoteThread)}
  {const on = $derived(place(thread))}
  <li>
    <NoteCard {thread} me={site.me.id} onchange={changed}>
      {#snippet about()}
        <button type="button" class="open" onclick={() => onopen(thread.slug, thread.kind)} data-note-open={thread.slug}>{on.title}</button>
        <span class="what">{on.what}{thread.language ? ` · ${languageName(thread.language)}` : ''}</span>
      {/snippet}
    </NoteCard>
  </li>
{/snippet}

<section class="screen" data-list="notes">
  <h1>{t.notes.heading}</h1>
  <p class="hint">{t.notes.listIntro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if notes && !notes.length}<p class="hint" data-notes-none>{t.notes.nothingOpen}</p>{/if}
  {#if waiting.length}
    <h2>{t.notes.waiting}</h2>
    <ul data-notes-waiting>{#each waiting as thread (thread.id)}{@render card(thread)}{/each}</ul>
  {/if}
  {#if others.length}
    {#if waiting.length}<h2>{t.notes.others}</h2>{/if}
    <ul data-notes-others>{#each others as thread (thread.id)}{@render card(thread)}{/each}</ul>
  {/if}
</section>

<style>
  h1 { margin: 0 0 var(--sp-2); font-size: var(--size-2xl); }
  h2 { margin: var(--sp-5) 0 0; font-size: var(--size-l); }
  ul { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-3); max-width: 46rem; }
  .open { border: 0; padding: 0; min-height: 24px; background: none; color: var(--primary); font-weight: 600; text-align: start; cursor: pointer; }
  .what { color: var(--on-surface-variant); }
</style>
