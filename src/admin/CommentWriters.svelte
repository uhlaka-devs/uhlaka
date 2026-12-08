<script lang="ts">
/**
 * Who may write under a type's entries (ADR 0120 d1): anyone, with a name and
 * an e-mail; visitors signed in; or members of chosen levels. The last two
 * are offered only while visitor accounts are on; a type that already asks
 * for them keeps its choice, said beside it, until the owner changes it.
 */
import type { CommentWriters, Level } from '../core/index.ts';
import { api } from './api.ts';
import { adminLanguage, t } from './messages.ts';

let { by, levels: chosen, change }: { by: CommentWriters | undefined; levels: string[] | undefined; change: (next: { commentsBy?: CommentWriters; commentLevels?: string[] }) => void } = $props();

/** The site's member levels; null while visitor accounts are off. */
let levels = $state<Level[] | null>(null);

$effect(() => {
  api.audiences(adminLanguage()).then(
    (shown) => (levels = shown.levels ?? null),
    () => (levels = null),
  );
});

function pick(value: string): void {
  if (value === 'signed') change({ commentsBy: 'signed', commentLevels: undefined });
  else if (value === 'members') change({ commentsBy: 'members', commentLevels: levels?.length ? [levels[0]?.id ?? ''] : [] });
  else change({ commentsBy: undefined, commentLevels: undefined });
}

function toggle(id: string, on: boolean): void {
  const now = chosen ?? [];
  const next = on ? [...new Set([...now, id])] : now.filter((l) => l !== id);
  change(next.length ? { commentsBy: 'members', commentLevels: next } : { commentsBy: 'signed', commentLevels: undefined });
}
</script>

<fieldset class="writers" data-comment-writers>
  <legend>{t.ctypes.writers}</legend>
  <label class="check"><input type="radio" name="comment-writers" value="anyone" checked={!by} onchange={() => pick('anyone')} /><span>{t.ctypes.writersAnyone}</span></label>
  {#if levels !== null || by}
    <label class="check"><input type="radio" name="comment-writers" value="signed" checked={by === 'signed'} disabled={levels === null} onchange={() => pick('signed')} data-writers-signed /><span>{t.ctypes.writersSigned}</span></label>
    {#if levels?.length || by === 'members'}
      <label class="check"><input type="radio" name="comment-writers" value="members" checked={by === 'members'} disabled={levels === null} onchange={() => pick('members')} data-writers-members /><span>{t.ctypes.writersMembers}</span></label>
    {/if}
    {#if by === 'members' && levels}
      <div class="levels">
        {#each levels as level (level.id)}
          <label class="check"><input type="checkbox" checked={(chosen ?? []).includes(level.id)} onchange={(e) => toggle(level.id, e.currentTarget.checked)} /><span>{level.name}</span></label>
        {/each}
      </div>
    {/if}
    {#if levels === null}<small>{t.ctypes.writersOff}</small>{/if}
  {:else}
    <small>{t.ctypes.writersOff}</small>
  {/if}
</fieldset>

<style>
  .writers {
    border: 0;
    margin: 0 0 0 1.75rem;
    padding: 0;
    display: grid;
    gap: 0.25rem;
  }
  .writers legend {
    padding: 0;
    font-weight: 600;
    margin-block-end: 0.25rem;
  }
  .check {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    font-size: var(--size-s);
  }
  .levels {
    margin-inline-start: 1.75rem;
    display: grid;
    gap: 0.25rem;
  }
  small {
    color: var(--on-surface-variant);
  }
</style>
