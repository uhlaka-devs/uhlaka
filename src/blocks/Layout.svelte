<script lang="ts">
/** A page: its blocks, inside what every page shares. */
import type { Block, MenuLink, Page, Site } from '../core/index.ts';
import type { EntryLists } from './editing.ts';
import { pagePath } from '../core/index.ts';
import BlockView from './BlockView.svelte';
import Shell from './Shell.svelte';

let {
  site,
  page,
  menu,
  editing = false,
  lists = {},
}: { site: Site; page: Page; menu: MenuLink[]; editing?: boolean; lists?: EntryLists } = $props();

/**
 * Every page has a first heading (ADR 0132): a hero's title is it; a page
 * without one is given its title as a heading that only screen readers say,
 * so the page is named however the owner started it.
 */
const titled = (blocks: readonly Block[]): boolean => blocks.some((b) => (b.type === 'hero' && typeof b.content.title === 'string' && b.content.title.trim() !== '') || titled(b.children ?? []));
const named = $derived(editing || titled(page.blocks));
</script>

<Shell {site} {menu} current={pagePath(page.slug)} here={pagePath(page.slug)} {editing} {lists} layout={page.layout}>
  {#if !named}<h1 class="site-hide">{page.title}</h1>{/if}
  {#each page.blocks as block, i (block.id)}<BlockView {block} over={i === 0 && page.over !== undefined ? (page.over ? 'yes' : 'no') : undefined} />{/each}
  {#if editing && page.blocks.length === 0}<div class="cms-empty" data-empty="page"></div>{/if}
</Shell>
