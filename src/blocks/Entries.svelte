<script lang="ts">
/**
 * A few entries of one content type on any page: the latest posts on the home
 * page, three projects under a service (ADR 0011). The block holds only which
 * type and how many; the entries are looked up when the page is drawn, so the
 * page is never out of date after a new post is published and exported.
 */
import type { Block, EntriesContent } from '../core/index.ts';
import { cleanListWhere, entryPath, listPath, postExcerpt, queryEntries, relatedIn } from '../core/index.ts';
import { getEntry, getLists, isEditing, marker, picture } from './editing.ts';
import { dateText, slideAttributes, wordsFor } from './words.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as EntriesContent);
const editing = isEditing();
const mark = marker();
const pic = picture();
const { lists, language } = getLists();
const slideLanguage = language;
const entry = getEntry();
const list = $derived(lists[c.source]);
// "Only those linked to the entry shown" (ADR 0052 d3): on an entry's page, either way; anywhere else, none.
const related = $derived(!list ? [] : !c.related ? list.entries : entry ? relatedIn(list, entry.type, entry.post) : []);
// Kept and ordered by a field (ADR 0109 d3): a condition the type cannot answer is left out.
const pool = $derived(list ? queryEntries(list.type, related, cleanListWhere(c.where), c.order ? { field: c.order, ...(c.desc ? { desc: true as const } : {}) } : undefined) : []);
const shown = $derived(pool.slice(0, c.count));
</script>

{#if c.title || editing}<h2 data-edit={mark('title')}>{c.title}</h2>{/if}
{#if list && shown.length}
  <ul class={['cards entries', c.slide && !editing && 'slides']} {...slideAttributes(c.slide && !editing, slideLanguage, c.title)}>
    {#each shown as entry (entry.slug)}
      <li class="card entry-card">
        {#if entry.cover}{const pa = $derived(pic(entry.cover.src, 'card'))}<a href={entryPath(list.type, entry.slug)} tabindex="-1" aria-hidden="true"><img src={entry.cover.src} srcset={pa.srcset} sizes={pa.sizes} width={pa.width} height={pa.height} style={pa.style} alt="" role="presentation" loading="lazy" decoding="async" /></a>{/if}
        {#if list.type.dated}<p class="post-meta"><time datetime={entry.date}>{dateText(entry.date, language)}</time></p>{/if}
        <h3><a href={entryPath(list.type, entry.slug)}>{entry.title}</a></h3>
        <p>{postExcerpt(entry)}</p>
      </li>
    {/each}
  </ul>
  {#if c.more || editing}<p class="entries-more"><a href={listPath(list.type)} data-edit={mark('more')}>{c.more}</a></p>{/if}
{:else if editing}
  <!-- Only the author is told; a visitor sees a page without the block's list, not an apology. -->
  <p class="lead">{wordsFor(language).noPosts}</p>
{/if}
