<script lang="ts">
/** A page's frame alone (ADR 0113): what every page of a layout shares in a language, with nothing of its own. */
import type { MenuLink, Site } from '../core/index.ts';
import type { EntryLists } from './editing.ts';
import Shell from './Shell.svelte';

let { site, menu, lists = {}, layout = '' }: { site: Site; menu: MenuLink[]; lists?: EntryLists; layout?: string } = $props();
</script>

<Shell {site} {menu} current="" {lists} {layout}>{''}</Shell>
