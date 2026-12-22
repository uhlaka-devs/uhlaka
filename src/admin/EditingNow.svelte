<script lang="ts">
/**
 * Who else has this page open (ADR 0098 d2), asked every 20 seconds while it
 * is open here, without anything pushed: the server is told this page is open,
 * and answers who else said so lately and when the page was last saved. A
 * save newer than the one opened here is passed on, so the builder can show
 * it when nothing here is waiting to be saved; so is a mark that changes with
 * the notes on it (ADR 0160 d4).
 */
import { onDestroy } from 'svelte';
import { api, type Kind } from './api.ts';
import { say, t } from './messages.ts';

let { slug, kind, onnewer, onnotes }: { slug: string; kind: Kind; onnewer: (revision: string) => void; onnotes: (mark: string) => void } = $props();

const EVERY = 20_000;
let editors = $state.raw<string[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;

async function look(): Promise<void> {
  clearTimeout(timer);
  try {
    const seen = await api.editing(slug, kind);
    editors = seen.editors.map((e) => e.name);
    if (seen.revision) onnewer(seen.revision);
    onnotes(seen.notes);
  } catch {
    // Not knowing who else is here never stops anyone from writing.
  }
  if (!document.hidden) timer = setTimeout(look, EVERY);
}

const visible = (): void => {
  if (!document.hidden) void look();
};

$effect(() => {
  void slug;
  void kind;
  editors = [];
  void look();
  document.addEventListener('visibilitychange', visible);
  return () => document.removeEventListener('visibilitychange', visible);
});

onDestroy(() => {
  clearTimeout(timer);
  void api.leaveEditing().catch(() => {});
});
</script>

{#if editors.length}
  <span class="editing" title={t.together.alsoHereHint} data-editing-now>{say(t.together.alsoHere, { names: editors.join(', ') })}</span>
{/if}

<style>
  .editing { padding: var(--sp-1) var(--sp-2); border-radius: var(--shape-full); background: var(--secondary-container); color: var(--on-secondary-container); font-size: var(--size-s); white-space: nowrap; }
</style>
