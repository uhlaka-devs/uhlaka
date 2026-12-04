<script lang="ts">
/**
 * A button's link (Buttons, a hero): a link, or, when it leads to a pop-up by
 * its name (ADR 0107 d4), a button that opens the pop-up through the browser's
 * popover, with no script. A pop-up that is not on this page leaves no button.
 */
import { type LinkValue, popupId, popupOfHref, relOf } from '../core/index.ts';
import { getPopups, isEditing } from './editing.ts';

let { link, class: className, edit }: { link: LinkValue; class: string; edit: string | undefined } = $props();
const editing = isEditing();
const here = getPopups();
const popup = $derived(editing ? null : popupOfHref(link.href));
</script>

{#if popup}
  {#if here.includes(popup)}<button type="button" class={className} popovertarget={popupId(popup)} data-opens={popup}><span data-edit={edit}>{link.label}</span></button>{/if}
{:else}<a class={className} href={link.href || undefined} rel={relOf(link)}><span data-edit={edit}>{link.label}</span></a>{/if}
