<script lang="ts">
/**
 * A countdown (ADR 0107 d2). The page always says when it ends, in words
 * ("Until 12 December 2026, 18:00"); the site's small script (`/assets/site.js`)
 * turns that into the days, hours and minutes left, and at the end hides the
 * block or says its line. Without the script the words stay, which is correct.
 */
import { type Block, type CountdownContent, format } from '../core/index.ts';
import { getLists, isEditing, marker } from './editing.ts';
import { momentText, wordsFor } from './words.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as CountdownContent);
const editing = isEditing();
const mark = marker();
const { language } = getLists();
const words = $derived(wordsFor(language));
// Already over when the page is drawn: the script would say the same at once.
const over = $derived(!editing && !!c.until && Date.parse(c.until.at) <= Date.now());
</script>

{#if !over || c.end === 'text'}
  {#if c.title || editing}<p class="countdown-title" data-edit={mark('title')}>{c.title}</p>{/if}
  {#if over}
    {#if c.ended}<p class="countdown countdown-ended">{c.ended}</p>{/if}
  {:else if c.until}
    <p class="countdown" data-until={c.until.at} data-end={c.end === 'text' ? 'text' : 'hide'} data-ended={c.end === 'text' ? c.ended : undefined} data-units={`${words.countdownDays}|${words.countdownHours}|${words.countdownMinutes}`}>
      <time datetime={c.until.at}>{format(words.countdownUntil, { date: momentText(c.until.at, c.until.zone, language) }, language)}</time>
    </p>
  {:else if editing}
    <div class="cms-empty" data-empty="countdown"></div>
  {/if}
{/if}
