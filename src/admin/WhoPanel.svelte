<script lang="ts">
/**
 * Who sees a block, and when (ADR 0107 d6), under the block's content: every
 * visitor (absent), visitors signed in or not, members of chosen levels; in
 * one language only; between two dates, chosen in this browser's time zone
 * and kept as instants. Each from a closed list or a date picker, never
 * written. The levels come from visitor accounts; while those are off, only
 * the language and the dates are offered.
 */
import { onMount } from 'svelte';
import { type Block, type Level, languageName, normalizeWho, type Who } from '../core/index.ts';
import { api } from './api.ts';
import { adminLanguage, t } from './messages.ts';
import NeedsServer from './NeedsServer.svelte';

let { block, language, languages, onwho }: { block: Block; language: string; languages: string[]; onwho: (who: Who | null) => void } = $props();

let levels = $state<Level[] | null>(null);
onMount(() => {
  api.audiences(adminLanguage()).then(
    (shown) => (levels = shown.levels ?? null),
    () => (levels = null),
  );
});

const who = $derived(block.who ?? {});
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** An instant as the date picker shows it, in this browser's time zone. */
function local(iso: string | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
function set(change: Partial<Who>): void {
  const next: Record<string, unknown> = { ...who, ...change, zone };
  for (const [key, value] of Object.entries(next)) if (value === undefined || value === '') delete next[key];
  onwho(normalizeWho(next));
}
function people(value: string): void {
  if (value === 'members') set({ people: 'members', levels: who.levels?.length ? who.levels : levels?.slice(0, 1).map((l) => l.id) });
  else set({ people: (value || undefined) as Who['people'], levels: undefined });
}
function level(id: string, on: boolean): void {
  const now = new Set(who.levels ?? []);
  if (on) now.add(id);
  else now.delete(id);
  set({ people: 'members', levels: [...now] });
}
const instant = (value: string): string | undefined => (value ? new Date(value).toISOString() : undefined);
</script>

<details class="who" open={!!block.who} data-who-panel>
  <summary>{t.who.heading}</summary>
  {#if levels !== null}
    <label class="field">
      <span>{t.who.people}</span>
      <select value={who.people ?? ''} onchange={(e) => people(e.currentTarget.value)} data-who-people>
        <option value="">{t.who.everyone}</option>
        <option value="signed">{t.who.signed}</option>
        <option value="guests">{t.who.guests}</option>
        <option value="members" disabled={!levels.length}>{t.who.members}</option>
      </select>
    </label>
    {#if !levels.length}<p class="hint">{t.audience.noLevels}</p>{/if}
    {#if who.people === 'members'}
      <fieldset class="levels" data-who-levels>
        {#each levels as one (one.id)}
          <label><input type="checkbox" checked={who.levels?.includes(one.id)} onchange={(e) => level(one.id, e.currentTarget.checked)} data-who-level={one.id} /> {one.name}</label>
        {/each}
      </fieldset>
    {/if}
    {#if who.people}<NeedsServer what="who" />{/if}
  {:else}
    <p class="hint">{t.who.noAccounts}</p>
  {/if}
  {#if languages.length > 1}
    <label class="field">
      <span>{t.who.language}</span>
      <select value={who.language ?? ''} onchange={(e) => set({ language: e.currentTarget.value || undefined })} data-who-language>
        <option value="">{t.who.everyLanguage}</option>
        {#each languages as one (one)}<option value={one}>{one === language ? `${languageName(one)} (${t.who.main})` : languageName(one)}</option>{/each}
      </select>
    </label>
  {/if}
  <label class="field">
    <span>{t.who.from}</span>
    <input type="datetime-local" value={local(who.from)} onchange={(e) => set({ from: instant(e.currentTarget.value) })} data-who-from />
  </label>
  <label class="field">
    <span>{t.who.until}</span>
    <input type="datetime-local" value={local(who.until)} onchange={(e) => set({ until: instant(e.currentTarget.value) })} data-who-until />
  </label>
  <p class="hint">{t.who.hint}</p>
</details>

<style>
  .who { margin-top: var(--sp-4); }
  .who summary { cursor: pointer; font-weight: 600; }
  .levels { border: 0; margin: 0; padding: 0; display: grid; gap: var(--sp-1); }
  .levels label { display: flex; gap: var(--sp-2); align-items: center; }
</style>
