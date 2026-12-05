<script lang="ts">
/** Where this page is, from home (ADR 0050 d4): each step a link, the last one this page. */
import type { Crumb } from '../core/index.ts';
import { CRUMBS_END, CRUMBS_MARK, SPLIT } from './split.ts';
import { wordsFor } from './words.ts';

let { crumbs, language }: { crumbs: Crumb[]; language: string } = $props();
/** A page's own part draws its breadcrumbs, marked: the frame says whether the site shows them (ADR 0113 d2). */
const split = SPLIT.now?.mode === 'page';
</script>

{#if split}{@html CRUMBS_MARK}{/if}{#if crumbs.length}
  <nav class="b crumbs" aria-label={wordsFor(language).breadcrumbs}>
    <ol class="b-in">
      {#each crumbs as crumb, i (crumb.href)}
        <li>{#if i < crumbs.length - 1}<a href={crumb.href}>{crumb.name}</a>{:else}<span aria-current="page">{crumb.name}</span>{/if}</li>
      {/each}
    </ol>
  </nav>
{/if}{#if split}{@html CRUMBS_END}{/if}
