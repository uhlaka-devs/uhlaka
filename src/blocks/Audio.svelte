<script lang="ts">
/**
 * Sound (ADR 0047): a file from the library, played by the browser, or a song
 * or a show from Spotify or SoundCloud. From the library it may be the first
 * of a playlist (ADR 0147 d6): the site's script plays the one chosen in the
 * same player and goes on to the next; without it, each title opens its file.
 */
import { type AudioContent, type Block, embedOf, mediaNameOf } from '../core/index.ts';
import { getSite, isEditing, marker } from './editing.ts';
import Player from './Player.svelte';
import { wordsFor } from './words.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as AudioContent);
const editing = isEditing();
const mark = marker();
const words = wordsFor(getSite()?.site.language ?? 'en');
const embed = $derived(c.audio ? embedOf(c.audio.src) : null);
/** The playlist: the sound and what comes after it, each a file of the library. */
const list = $derived(c.audio && !embed ? [{ src: c.audio.src, title: c.title }, ...(c.playlist ?? []).flatMap((m) => (m.audio && mediaNameOf(m.audio.src) ? [{ src: m.audio.src, title: m.title }] : []))] : []);
</script>

{#if c.audio}
  <figure class={['figure', list.length > 1 && 'playlist']} data-playlist={list.length > 1 ? '' : undefined}>
    {#if c.title || editing}<h3 data-edit={mark('title')}>{c.title}</h3>{/if}
    {#if embed}
      <Player {embed} title={c.title} />
    {:else}
      <audio class="audio" src={c.audio.src} title={c.title || undefined} controls preload="metadata" data-playlist-player={list.length > 1 ? '' : undefined}></audio>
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
  <div class="cms-empty" data-empty="audio"></div>
{/if}
