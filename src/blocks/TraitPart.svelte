<script lang="ts">
/**
 * A part of the entry a trait adds to its type (ADR 0089 step 4), drawn by
 * the site in the theme: the entries one of its link fields leads to ("The
 * lessons of this course"), or the previous and the next among the entries
 * of the one it links to. Drawn by itself on the default page, before or
 * after the entry's blocks, or where its type's page puts it.
 */
import { type ContentType, entryPath, type Post, type TypePart, traitPartShown } from '../core/index.ts';
import { getLists, picture } from './editing.ts';
import { wordsFor } from './words.ts';

let { part, type, post, language, wrapped = true }: { part: TypePart; type: ContentType; post: Post; language: string; /** Drawn as a block of its own, not inside one. */ wrapped?: boolean } = $props();
const { lists } = getLists();
const pic = picture();
const shown = $derived(traitPartShown(part, type, post, lists));
const words = $derived(wordsFor(language));
</script>

{#snippet inner(s: NonNullable<typeof shown>)}
  {#if part.shows === 'links'}
    <h2>{part.label}</h2>
    <ul class="entry-links">
      {#each s.entries as entry (entry.slug)}
        <li>
          <a href={entryPath(s.type, entry.slug)}>
            {#if entry.cover}{@const pa = pic(entry.cover.src, 'card')}<img src={entry.cover.src} srcset={pa.srcset} sizes={pa.sizes} width={pa.width} height={pa.height} alt="" loading="lazy" decoding="async" />{/if}
            <span>{entry.title}</span>
          </a>
        </li>
      {/each}
    </ul>
  {:else}
    {#if s.previous}<a rel="prev" href={entryPath(type, s.previous.slug)}><small>{words.previousEntry}</small>{s.previous.title}</a>{/if}
    {#if s.next}<a rel="next" href={entryPath(type, s.next.slug)}><small>{words.nextEntry}</small>{s.next.title}</a>{/if}
  {/if}
{/snippet}

{#if shown && (part.shows === 'links' || shown.previous || shown.next)}
  {#if part.shows === 'siblings'}
    {#if wrapped}
      <nav class="b post-around" aria-label={part.label} data-entry-part={`trait:${part.id}`}><div class="b-in">{@render inner(shown)}</div></nav>
    {:else}
      <nav class="post-around-in" aria-label={part.label} data-entry-part={`trait:${part.id}`}>{@render inner(shown)}</nav>
    {/if}
  {:else if wrapped}
    <section class="b entry-related" data-entry-part={`trait:${part.id}`}><div class="b-in">{@render inner(shown)}</div></section>
  {:else}
    <div class="entry-related" data-entry-part={`trait:${part.id}`}>{@render inner(shown)}</div>
  {/if}
{/if}
