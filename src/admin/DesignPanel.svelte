<script lang="ts">
/**
 * Design (ADR 0082): the one place for how the site looks and what it says
 * around every page. Five parts: the style of the
 * whole site, the header with its menu, text and buttons, the footer, and
 * the templates of the content types the site has (ADR 0088). A click on
 * the header or the footer in the canvas opens its part.
 */
import type { BroughtReady, MenuList, Site, SitePage, SiteStyle } from '../core/index.ts';
import type { PageInfo, SectionInfo } from './api.ts';
import FooterPanel from './FooterPanel.svelte';
import HeaderPanel from './HeaderPanel.svelte';
import PagePanel from './PagePanel.svelte';
import { t } from './messages.ts';
import TemplatesPanel from './TemplatesPanel.svelte';
import TextPanel from './TextPanel.svelte';
import SiteStyleBuilder from './SiteStyleBuilder.svelte';
import { DESIGN_PARTS, type DesignPart } from './siteStyleEdit.ts';

let {
  part,
  site,
  siteStyle,
  ready,
  readyFrom = {},
  changed,
  pages,
  lists,
  sections = [],
  shop = false,
  accounts = false,
  handPicked = 0,
  templateType = $bindable(''),
  templateTab = $bindable('list'),
  custom = {},
  categories = {},
  brought = [],
  onpage,
  onsitepage,
  ontype,
  onpart,
  onsite,
  onsitestyle,
  onchoose,
  trying = '',
  ontry,
  onpublish,
  proposing = false,
}: {
  part: DesignPart;
  site: Site;
  siteStyle: SiteStyle;
  ready: SiteStyle[];
  /** The ready-made styles an extension brought, by name: the extension's (ADR 0123 p4). */
  readyFrom?: Record<string, string>;
  /** The style differs from the one visitors see. */
  changed: boolean;
  pages: PageInfo[];
  lists: MenuList[];
  /** The sections the bar above the header may show (ADR 0085 d3). */
  sections?: SectionInfo[];
  /** Whether the shop is on: the header may then show the cart. */
  shop?: boolean;
  /** Whether visitor accounts are on: My account is then a page of the site (ADR 0089 d5). */
  accounts?: boolean;
  handPicked?: number;
  /** The content type whose template is open (ADR 0088). */
  templateType?: string;
  /** Its open tab (ADR 0088 d2): what the canvas shows. */
  templateTab?: 'list' | 'entry';
  /** Which types have a page of their own (ADR 0015). */
  custom?: Record<string, { custom: boolean }>;
  /** The categories each type's entries are in (ADR 0152 d4). */
  categories?: Record<string, string[]>;
  /** The ready-made templates the extensions that are on bring for their types (ADR 0090 d5). */
  brought?: BroughtReady[];
  /** Opens a type's own page in the builder. */
  onpage: (id: string) => void;
  /** Opens a page of the site in the builder (ADR 0089 d5). */
  onsitepage: (id: SitePage) => void;
  /** Another type's template was chosen: the canvas shows one of its entries. */
  ontype?: (id: string) => void;
  onpart: (part: DesignPart) => void;
  onsite: (site: Site) => void;
  onsitestyle: (siteStyle: SiteStyle) => void;
  onchoose: (siteStyle: SiteStyle) => void;
  /** The ready-made style shown on the page before it is chosen (ADR 0149 d8), by name; '' for none. */
  trying?: string;
  ontry?: (name: string) => void;
  onpublish: () => void;
  /** Inside a proposal (ADR 0166): the templates are not part of one, and nothing is published here. */
  proposing?: boolean;
} = $props();

</script>

<h2>{t.look.heading}</h2>
<div class="parts" role="tablist" aria-label={t.look.heading}>
  {#each DESIGN_PARTS.filter((one) => !proposing || one !== 'templates') as one (one)}
    <button type="button" role="tab" aria-selected={part === one} onclick={() => onpart(one)} data-design-part={one}>{t.look.parts[one]}</button>
  {/each}
</div>

{#if !proposing}
<div class="saved" data-site-style-state={changed ? 'changed' : 'published'}>
  <p class="hint">{changed ? t.look.savedDraft : t.look.savedLive}</p>
  {#if changed}<button type="button" class="primary" onclick={onpublish} data-site-style-publish-here>{t.siteStyle.publish}</button>{/if}
</div>
{/if}

<div role="tabpanel" data-design={part}>
  {#if part === 'style'}
    <p class="hint" data-panel-intro="style">{t.look.styleIntro}</p>
    <SiteStyleBuilder {siteStyle} onchange={onsitestyle} {handPicked} {ready} {readyFrom} {onchoose} {trying} {ontry} />
    <PagePanel {site} {siteStyle} {onsite} {onsitestyle} />
  {:else if part === 'text'}
    <TextPanel {siteStyle} {onsitestyle} />
  {:else if part === 'header'}
    <HeaderPanel {site} {siteStyle} {pages} {lists} {sections} {shop} {onsite} {onsitestyle} />
  {:else if part === 'templates'}
    <TemplatesPanel {site} {siteStyle} {sections} {shop} {accounts} {custom} {categories} {brought} {onsite} {onsitestyle} {onpage} {onsitepage} {ontype} bind:type={templateType} bind:tab={templateTab} />
  {:else}
    <FooterPanel {site} {siteStyle} {sections} {onsite} {onsitestyle} />
  {/if}
</div>

<style>
  /* Five parts as tabs, with an indicator under the chosen one (ADR 0084). */
  .parts { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; margin: 0 0 var(--sp-4); border-bottom: 1px solid var(--outline-variant); }
  .parts button { position: relative; margin: 0; min-height: 48px; padding: var(--sp-1) var(--sp-1); border: 0; border-radius: 0; background: transparent; font: var(--title-s); color: var(--on-surface-variant); line-height: 1.2; }
  .parts button::after { content: ''; position: absolute; inset-inline: 20%; bottom: 0; height: 3px; border-radius: 3px 3px 0 0; background: var(--primary); transform: scaleX(0); transition: transform var(--dur-medium) var(--ease-decel); }
  .parts button[aria-selected='true'] { color: var(--primary); }
  .parts button[aria-selected='true']::after { transform: scaleX(1); }
  .saved { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); margin: 0 0 var(--sp-4); padding: var(--sp-3) var(--sp-4); border-radius: var(--shape-md); background: var(--surface-container); color: var(--on-surface-variant); }
  .saved[data-site-style-state='changed'] { background: var(--warning-container); color: var(--on-warning-container); }
  .saved p { margin: 0; flex: 1 1 12rem; }
</style>
