<script lang="ts">
/**
 * A type's own page in the site's other languages (ADR 0147 d5): each place
 * of it that holds words, with what it says in the main language and what it
 * says in the language chosen. A place left empty shows the main language's
 * words. Saved as a draft; publishing the page publishes them.
 */
import { languageName, paragraphs, richTextPlain, type RichText, type Words } from '../core/index.ts';
import { api, type Lists } from './api.ts';
import { t } from './messages.ts';

let { id, languages, onlists }: { id: string; languages: string[]; onlists: (lists: Lists) => void } = $props();

let language = $state('');
let places = $state<{ key: string; value: Words }[]>([]);
let all = $state<Record<string, Record<string, Words>>>({});
let typed = $state<Record<string, string>>({});
let problem = $state('');
let done = $state(false);

/** Rich text is written as plain paragraphs, one empty line between them. */
const plain = (value: Words | undefined): string => (value === undefined ? '' : typeof value === 'string' ? value : (value as RichText).map((node) => richTextPlain([node])).join('\n\n'));
const rich = (place: { value: Words }) => Array.isArray(place.value);

function pick(next: string): void {
  language = next;
  typed = Object.fromEntries(places.map((p) => [p.key, plain(all[next]?.[p.key])]));
  done = false;
}

$effect(() => {
  void api
    .templateWords(id)
    .then((answer) => {
      places = answer.places;
      all = answer.words;
      pick(language || languages[0] || '');
    })
    .catch((error: unknown) => (problem = error instanceof Error ? error.message : String(error)));
});

async function save(): Promise<void> {
  problem = '';
  done = false;
  const words: Record<string, Words> = {};
  for (const place of places) {
    const text = (typed[place.key] ?? '').trim();
    if (text) words[place.key] = rich(place) ? paragraphs(...text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) : text;
  }
  try {
    const { words: saved, ...lists } = await api.setTemplateWords(id, language, words);
    all = saved;
    onlists(lists);
    done = true;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
</script>

<section class="words" data-template-words>
  <h3>{t.templateWords.heading}</h3>
  <p class="hint">{t.templateWords.hint}</p>
  {#if places.length === 0}
    <p class="hint" data-template-words-none>{t.templateWords.none}</p>
  {:else}
    <label class="field">
      <span>{t.templateWords.language}</span>
      <select value={language} onchange={(e) => pick(e.currentTarget.value)} data-template-words-language>
        {#each languages as code (code)}<option value={code}>{languageName(code)}</option>{/each}
      </select>
    </label>
    {#each places as place (place.key)}
      <label class="field">
        <span>{plain(place.value).slice(0, 80)}</span>
        {#if rich(place)}
          <textarea rows="3" bind:value={typed[place.key]} data-template-word={place.key}></textarea>
        {:else}
          <input type="text" bind:value={typed[place.key]} data-template-word={place.key} />
        {/if}
      </label>
    {/each}
    <button type="button" onclick={save} data-template-words-save>{t.templateWords.save}</button>
  {/if}
  {#if done}<p class="good" role="status">{t.templateWords.saved}</p>{/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .words { display: grid; gap: var(--sp-2); margin-top: var(--sp-5); padding-top: var(--sp-3); border-top: 1px solid var(--outline-variant); }
  h3 { margin: 0; font-size: var(--size-m); color: var(--on-surface-variant); text-transform: uppercase; letter-spacing: 0.04em; }
  p { margin: 0; }
  .words > button { justify-self: start; }
  .good { color: var(--success); }
</style>
