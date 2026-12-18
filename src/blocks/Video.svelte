<script lang="ts">
/**
 * A video (ADR 0047): from the library, played by the browser itself, or from
 * YouTube or Vimeo, by their player. From the library it may have captions, a
 * WebVTT file, and be the first of a playlist (ADR 0152 d6): the site's script
 * plays the one chosen in the same player and goes on to the next; without
 * it, each title opens its file.
 */
import { type Block, embedOf, mediaNameOf, type VideoContent } from '../core/index.ts';
import { getSite, isEditing, marker } from './editing.ts';
import Player from './Player.svelte';
import { wordsFor } from './words.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as VideoContent);
const editing = isEditing();
const mark = marker();
const language = getSite()?.site.language ?? 'en';
const words = wordsFor(language);
const embed = $derived(c.video ? embedOf(c.video.src) : null);
/** The playlist: the video and those after it, each a file of the library. */
const list = $derived(c.video && !embed ? [{ src: c.video.src, title: c.title }, ...(c.playlist ?? []).flatMap((m) => (m.video && mediaNameOf(m.video.src) ? [{ src: m.video.src, title: m.title }] : []))] : []);
</script>

{#if c.video}
  <figure class={['figure', list.length > 1 && 'playlist']} data-playlist={list.length > 1 ? '' : undefined}>
    {#if embed}
      <Player {embed} title={c.title} />
    {:else}
      <!-- Captions when the owner gave them (ADR 0152 d6); otherwise the caption below says what the video shows. -->
      <!-- svelte-ignore a11y_media_has_caption -->
      <video class="video" src={c.video.src} poster={c.poster?.src} title={c.title || undefined} controls preload="metadata" playsinline data-playlist-player={list.length > 1 ? '' : undefined}>
        {#if c.captions}<track kind="captions" src={c.captions.src} srclang={language} label={words.captions} default />{/if}
      </video>
    {/if}
    {#if list.length > 1}
      <ol class="playlist-items" aria-label={words.playlist}>
        {#each list as item, i (i)}
          <li><a href={item.src} data-play aria-current={i === 0 ? 'true' : undefined}>{item.title || `${words.playlistItem} ${i + 1}`}</a></li>
        {/each}
      </ol>
    {/if}
    {#if c.caption || editing}<figcaption data-edit={mark('caption')}>{c.caption}</figcaption>{/if}
  </figure>
{:else if editing}
  <div class="cms-empty" data-empty="video"></div>
{/if}
