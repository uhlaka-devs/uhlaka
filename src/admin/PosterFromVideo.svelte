<script lang="ts">
/**
 * A video's poster made from the video itself (ADR 0154 d7): the author plays
 * or scrubs the video here, then keeps the moment they see as a picture,
 * drawn in the browser and uploaded to the library like any other, which
 * becomes the poster. Only a video the site keeps (`/media/…`): one on
 * another site cannot be drawn by the browser, and a player from another
 * service has its own picture.
 */
import { type ImageValue } from '../core/index.ts';
import { t } from './messages.ts';
import { uploadImage } from './sizes.ts';

let { src, title = '', onchange }: { src: string; title?: string; onchange: (value: ImageValue) => void } = $props();

let player = $state<HTMLVideoElement | null>(null);
let busy = $state(false);
let problem = $state('');

async function keep(): Promise<void> {
  if (!player || !player.videoWidth) return;
  busy = true;
  problem = '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = player.videoWidth;
    canvas.height = player.videoHeight;
    canvas.getContext('2d')?.drawImage(player, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.86));
    if (!blob) throw new Error(t.poster.failed);
    const name = `${(src.split('/').pop() ?? 'video').replace(/\.[a-z0-9]{2,4}$/i, '')}-${Math.round(player.currentTime)}s.jpg`;
    const { item } = await uploadImage(new File([blob], name, { type: 'image/jpeg' }));
    onchange({ src: item.path, alt: title || item.alt || '' });
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}
</script>

<details class="poster-from" data-poster-from>
  <summary>{t.poster.make}</summary>
  <!-- svelte-ignore a11y_media_has_caption -->
  <video bind:this={player} {src} controls preload="metadata" playsinline muted data-poster-video></video>
  <p class="hint">{t.poster.hint}</p>
  <button type="button" onclick={() => void keep()} disabled={busy} data-poster-keep>{busy ? t.media.uploading : t.poster.keep}</button>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</details>

<style>
  .poster-from { margin-block: var(--sp-1); }
  .poster-from video { display: block; width: 100%; max-height: 14rem; margin-block: var(--sp-1); background: var(--surface-highest, var(--outline-variant)); border-radius: var(--radius-s, 4px); }
  .bad { color: var(--error); }
</style>
