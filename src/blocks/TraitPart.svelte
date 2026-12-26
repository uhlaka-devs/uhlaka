<script lang="ts">
/**
 * A part of the entry a trait adds to its type (ADR 0089 step 4), drawn by
 * the site in the style: the entries one of its link fields leads to ("The
 * lessons of this course"), or the previous and the next among the entries
 * of the one it links to. Drawn by itself on the default page, before or
 * after the entry's blocks, or where its type's page puts it.
 */
import { type ContentType, entryPath, type Post, type TypePart, traitPartShown, visitorMark } from '../core/index.ts';
import { getEntry, getLists, isEditing, picture } from './editing.ts';
import { wordsFor } from './words.ts';

let { part, type, post, language, wrapped = true }: { part: TypePart; type: ContentType; post: Post; language: string; /** Drawn as a block of its own, not inside one. */ wrapped?: boolean } = $props();
const { lists } = getLists();
const pic = picture();
const shown = $derived(traitPartShown(part, type, post, lists));
const words = $derived(wordsFor(language));
/** In the editor, whichever part of the page is being changed. */
const editing = isEditing() || !!getEntry()?.editing;
/** For the visitor signed in (ADR 0089 d5): a mark the runtime fills only in the answer to them. */
const mark = $derived(part.shows === 'visitor' ? visitorMark(part.trait.split('/')[0] as string, `part:${part.id}`, `${type.id}/${post.of ?? post.slug}`) : '');
</script>

{#snippet inner(s: NonNullable<typeof shown>)}
  {#if part.shows === 'links'}
    <h2>{part.label}</h2>
    <ul class="entry-links">
      {#each s.entries as entry (entry.slug)}
        <li>
          <a href={entryPath(s.type, entry.slug)}>
            {#if entry.cover}{const pa = $derived(pic(entry.cover.src, 'card'))}<img src={entry.cover.src} srcset={pa.srcset} sizes={pa.sizes} width={pa.width} height={pa.height} style={pa.style} alt="" role="presentation" loading="lazy" decoding="async" />{/if}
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

{#if part.shows === 'visitor'}
  {#if editing}
    <div class={wrapped ? 'b visitor-part' : 'visitor-part'} data-entry-part={`trait:${part.id}`}><div class="b-in"><h2>{part.label}</h2><p class="lead">{words.visitorPartHint}</p></div></div>
  {:else if wrapped}
    <section class="b visitor-part" data-entry-part={`trait:${part.id}`}><div class="b-in">{@html mark}</div></section>
  {:else}
    <div class="visitor-part" data-entry-part={`trait:${part.id}`}>{@html mark}</div>
  {/if}
{:else if shown && (part.shows === 'links' || shown.previous || shown.next)}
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
