<script lang="ts">
/**
 * The trash (ADR 0155): the pages, sections, entries and documents (ADR 0169
 * d12) deleted in the last
 * days, the newest first, each put back as it was or deleted for good. The
 * owner and the editors see everything; the others what they deleted.
 */
import { onMount } from 'svelte';
import type { ContentType } from '../core/index.ts';
import { api, type Lists, type Person, type TrashItem } from './api.ts';
import { say, t } from './messages.ts';

let { types, people, onback }: { types: ContentType[]; people: Person[]; onback: (lists: Lists) => void } = $props();

let trash = $state<TrashItem[] | null>(null);
let days = $state(30);
let said = $state('');
let problem = $state('');

const DAY = 86_400_000;
const date = (at: string): string => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
const left = (at: string): number => Math.max(1, Math.ceil((new Date(at).getTime() + days * DAY - Date.now()) / DAY));
const nameOf = (id: string): string => people.find((p) => p.id === id)?.name ?? '';
const kindOf = (kind: string): string => (kind === 'page' ? t.trash.page : kind === 'section' ? t.trash.section : kind === '_document' ? t.trash.document : (types.find((type) => type.id === kind)?.singular ?? kind));

async function attempt(work: () => Promise<void>): Promise<void> {
  problem = said = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

onMount(() => attempt(async () => void ({ trash, days } = await api.trash())));

const restore = (item: TrashItem) =>
  attempt(async () => {
    const answer = await api.putBack(item.id);
    trash = answer.trash;
    said = say(item.published ? t.trash.backPublished : item.kind === '_document' ? t.trash.backDocument : t.trash.back, { title: item.title });
    onback(answer);
  });
const forGood = (item: TrashItem) => {
  if (!confirm(say(t.trash.forGoodConfirm, { title: item.title }))) return;
  return attempt(async () => void ({ trash } = await api.deleteForGood(item.id)));
};
</script>

<section class="screen" data-list="trash">
  <h1>{t.trash.heading}</h1>
  <p class="hint">{say(t.trash.intro, { days })}</p>
  {#if said}<p role="status" data-trash-said>{said}</p>{/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if trash?.length === 0}
    <p class="hint" data-trash-none>{t.trash.none}</p>
  {:else if trash}
    <ul>
      {#each trash as item (item.id)}
        <li data-trashed={`${item.kind}/${item.slug}`}>
          <div>
            <strong>{item.title}</strong>
            <small>{kindOf(item.kind)} · {item.published ? t.trash.wasPublished : t.trash.wasDraft}</small>
            <small>{nameOf(item.userId) ? say(t.trash.deletedBy, { date: date(item.at), name: nameOf(item.userId) }) : say(t.trash.deleted, { date: date(item.at) })} · {say(t.trash.left, { count: left(item.at) })}</small>
          </div>
          <div class="actions">
            <button type="button" onclick={() => restore(item)} aria-label={say(t.trash.restoreNamed, { title: item.title })} data-trash-restore>{t.trash.restore}</button>
            <button type="button" class="danger" onclick={() => forGood(item)} aria-label={say(t.trash.forGoodNamed, { title: item.title })} data-trash-for-good>{t.trash.forGood}</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  h1 { margin: 0 0 var(--sp-2); font-size: var(--size-2xl); }
  ul { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-2); max-width: 46rem; }
  li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2) var(--sp-4); padding: var(--sp-3) var(--sp-4); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  li > div:first-child { display: grid; gap: 0.15rem; overflow-wrap: anywhere; }
  small { color: var(--on-surface-variant); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .actions button.danger { margin: 0; }
</style>
