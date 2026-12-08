<script lang="ts">
/**
 * Another service's player, in a frame that may run that service's script and
 * nothing of the site's (ADR 0047). On the site, unless the owner chose
 * otherwise, it is a card first (ADR 0125 d1): it names the service, says what
 * loading it means, and the site's script puts the player in its place only
 * when the visitor presses Load. Until then nothing is asked of the service.
 * Without the script, the card's link opens the player on the service's own
 * address. In the editor the player is drawn at once: the owner is looking.
 */
import { EMBED_NAMES, type Embed } from '../core/index.ts';
import { getSite, isEditing } from './editing.ts';
import { wordsFor } from './words.ts';

let { embed, title }: { embed: Embed; title: string } = $props();
const site = getSite()?.site;
const ask = !isEditing() && site?.embedsAtOnce !== true;
const words = wordsFor(site?.language ?? 'en');
const service = $derived(EMBED_NAMES[embed.provider]);
</script>

{#if ask}
  <div class={['embed', `embed-${embed.shape}`, 'embed-ask']} data-embed-src={embed.src} data-embed-title={title || service}>
    <p class="embed-ask-words">{words.embedAsk.replaceAll('{service}', service)}</p>
    <p class="embed-ask-do">
      <button type="button" class="button" data-embed-load hidden>{words.embedLoad}</button>
      <a href={embed.src} target="_blank" rel="noopener noreferrer">{words.embedOpen.replaceAll('{service}', service)}</a>
    </p>
  </div>
{:else}
  <div class={['embed', `embed-${embed.shape}`]}>
    <iframe
      src={embed.src}
      title={title || embed.provider}
      loading="lazy"
      referrerpolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowfullscreen
    ></iframe>
  </div>
{/if}
