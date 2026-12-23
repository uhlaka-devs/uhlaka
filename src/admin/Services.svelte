<script lang="ts">
/**
 * Settings → Statistics, adverts and chat (ADR 0156): the outside services a
 * site may use, each turned on by its id. Nothing here takes code. What is
 * typed is kept once it has its service's shape, and said to be wrong before.
 */
import { cleanServices, measures, serviceId, type Site, type SiteServices } from '../core/index.ts';
import { untrack } from 'svelte';
import { t } from './messages.ts';

let { site, onchange }: { site: Site; onchange: (services: SiteServices | undefined) => void } = $props();

const KINDS = ['analytics', 'ads', 'adsLabel', 'meta'] as const;
const EXAMPLES: Record<keyof SiteServices, string> = { analytics: 'G-XXXXXXXXXX', ads: 'AW-123456789', adsLabel: 'AbC-D_efGhIjKl', meta: '123456789012345', crisp: '00000000-0000-0000-0000-000000000000', tawk: 'https://tawk.to/chat/…/…' };
const services = $derived(site.services ?? {});
let typed = $state<Partial<Record<keyof SiteServices, string>>>(untrack(() => ({ ...site.services })));
let chat = $state<'' | 'crisp' | 'tawk'>(untrack(() => (site.services?.crisp ? 'crisp' : site.services?.tawk ? 'tawk' : '')));
// Open from the start when one is on; after that, as the owner leaves it.
let open = $state(untrack(() => !!site.services));
const wrong = (kind: keyof SiteServices): boolean => !!typed[kind]?.trim() && !serviceId(kind, typed[kind]);
const type = (kind: keyof SiteServices, value: string): void => {
  const id = serviceId(kind, value);
  typed[kind] = id || value.trim();
  // `AW-…/label`, as Google shows it, fills both.
  if (kind === 'ads' && id && value.includes('/')) typed.adsLabel = serviceId('adsLabel', value);
  const next: SiteServices = { ...services, [kind]: id || undefined, ...(kind === 'ads' && typed.adsLabel ? { adsLabel: typed.adsLabel } : {}) };
  onchange(cleanServices(next));
};
const chooseChat = (to: '' | 'crisp' | 'tawk'): void => {
  chat = to;
  const { crisp: _crisp, tawk: _tawk, ...rest } = services;
  onchange(cleanServices(to ? { ...rest, [to]: typed[to] } : rest));
};
</script>

<details class="services" bind:open data-site-services>
  <summary>{t.services.title}</summary>
  <p class="hint">{t.services.intro}</p>
  {#each KINDS as kind (kind)}
    {#if kind !== 'adsLabel' || services.ads}{@render id(kind)}{/if}
  {/each}
  {#if services.meta || services.ads}<p class="notice" data-services-own>{t.services.own}</p>{/if}
  <fieldset class="chat">
    <legend>{t.services.chat}</legend>
    {#each ['', 'crisp', 'tawk'] as const as one (one)}
      <label class="choice"><input type="radio" name="site-chat" checked={chat === one} onchange={() => chooseChat(one)} data-service-chat={one || 'none'} /><span>{one === 'crisp' ? 'Crisp' : one === 'tawk' ? 'tawk.to' : t.services.noChat}</span></label>
    {/each}
  </fieldset>
  {#if chat}{@render id(chat)}{/if}
  {#if measures(site.services)}<p class="notice" data-services-risk>{t.services.risk}</p>{/if}
</details>

{#snippet id(kind: keyof SiteServices)}
  <label class="field">
    <span>{t.services[kind]}</span>
    <input type="text" autocomplete="off" spellcheck="false" placeholder={EXAMPLES[kind]} value={typed[kind] ?? ''} onchange={(e) => type(kind, e.currentTarget.value)} aria-invalid={wrong(kind)} data-service={kind} />
    {#if wrong(kind)}<small class="wrong" role="alert">{t.services.wrong}</small>{:else}<small>{t.services[`${kind}Hint`]}</small>{/if}
  </label>
{/snippet}

<style>
  .services { margin: var(--sp-4) 0; }
  .services summary { cursor: pointer; font: var(--title-s); }
  .chat { border: 0; padding: 0; margin: 0 0 var(--sp-3); }
  .chat legend { font: var(--body-m); margin-bottom: var(--sp-2); }
  .choice { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-2); cursor: pointer; }
  .wrong { color: var(--error); }
  .notice { padding: var(--sp-3); border-radius: var(--shape-md); background: var(--warning-container); color: var(--on-warning-container); font: var(--body-s); }
</style>
