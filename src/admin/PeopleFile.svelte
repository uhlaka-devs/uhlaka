<script lang="ts">
/**
 * A list of people brought from another service (ADR 0159), for an
 * extension's action that takes one: the file is read here, the owner sees
 * who would be asked and who is left out, says they agreed, and the list is
 * sent a part at a time. The words are the program's, because what it
 * promises is held by the program: each is written to once until they agree.
 */
import { PEOPLE_AT_ONCE, PEOPLE_MAX, type PeopleRead, readPeople } from '../core/index.ts';
import { api } from './api.ts';
import { say, t } from './messages.ts';

let { extension, action, label, submit }: { extension: string; action: string; label: string; submit: string } = $props();

let file = $state('');
let read = $state.raw<PeopleRead | null>(null);
let agreed = $state(false);
let problem = $state('');
let done = $state(0);
let working = $state(false);
let result = $state.raw<{ added: number; skipped: number } | null>(null);

async function choose(event: Event): Promise<void> {
  const chosen = (event.currentTarget as HTMLInputElement).files?.[0];
  read = null;
  result = null;
  problem = '';
  agreed = false;
  if (!chosen) return;
  file = chosen.name;
  try {
    read = readPeople(await chosen.text(), chosen.name);
  } catch (error) {
    problem = error instanceof Error && error.message === 'too many' ? say(t.people.brought.tooMany, { count: PEOPLE_MAX }) : t.people.brought.noAddresses;
  }
}

async function bring(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (!read || !agreed) return;
  working = true;
  problem = '';
  done = 0;
  let added = 0;
  try {
    for (let i = 0; i < read.people.length; i += PEOPLE_AT_ONCE) {
      const part = read.people.slice(i, i + PEOPLE_AT_ONCE);
      added += (await api.bringPeople(extension, action, part, file)).added;
      done = i + part.length;
    }
    result = { added, skipped: read.people.length - added };
    read = null;
  } catch (error) {
    // What was sent before stays; bringing the same file again takes up the rest.
    problem = error instanceof Error ? error.message : String(error);
  }
  working = false;
}
</script>

<form onsubmit={bring} data-people-form>
  <p class="hint">{t.people.brought.intro}</p>
  <label class="field"><span>{label}</span><input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onchange={choose} disabled={working} data-people-file /></label>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if result}
    <p role="status" data-people-done>{say(t.people.brought.added, { count: result.added })}{result.skipped ? ` ${say(t.people.brought.skipped, { count: result.skipped })}` : ''}</p>
  {/if}
  {#if read}
    <p data-people-found><strong>{say(t.people.brought.found, { count: read.people.length })}</strong></p>
    {#if read.left || read.unread || read.twice}
      <ul>
        {#if read.left}<li data-people-left>{say(t.people.brought.left, { count: read.left })}</li>{/if}
        {#if read.twice}<li>{say(t.people.brought.twice, { count: read.twice })}</li>{/if}
        {#if read.unread}<li>{say(t.people.brought.unread, { count: read.unread })}</li>{/if}
      </ul>
    {/if}
    {#if read.people.length}
      <label class="check"><input type="checkbox" bind:checked={agreed} disabled={working} data-people-agreed /> <span>{t.people.brought.agreed}</span></label>
      {#if working}<progress value={done} max={read.people.length}></progress>{/if}
      <div><button type="submit" class="primary" disabled={!agreed || working} data-people-bring>{working ? t.ext.working : submit}</button></div>
    {/if}
  {/if}
</form>

<style>
  form { display: grid; gap: var(--sp-3); max-width: 40rem; justify-items: start; }
  .field { display: grid; gap: var(--sp-1); }
  .check { display: flex; gap: var(--sp-2); align-items: flex-start; }
  .hint { margin: 0; color: var(--on-surface-variant); }
  p, ul { margin: 0; }
  .bad { color: var(--error); }
</style>
