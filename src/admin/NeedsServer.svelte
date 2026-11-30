<script lang="ts">
/**
 * One line, where something is chosen on a static site, saying that a static
 * host will not do it (ADR 0086 d7). Nothing on a dynamic site.
 */
import type { ServerOnly } from '../site/check.ts';
import { t } from './messages.ts';
import { needs, staticSite } from './staticSite.ts';

let { what }: { what: ServerOnly } = $props();
const site = staticSite();
const need = $derived(needs(site, what));
</script>

{#if need}<p class="needs" data-needs-server={need}>{t.staticMarks[need]}</p>{/if}

<style>
  .needs { margin: var(--sp-1) 0 0; padding: var(--sp-1) var(--sp-2); border-inline-start: 3px solid var(--warning); background: var(--warning-container); color: var(--on-surface); font-size: var(--size-s); border-radius: 0 var(--shape-xs) var(--shape-xs) 0; }
</style>
