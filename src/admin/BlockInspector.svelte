<script lang="ts">
/**
 * The right panel of the builder when a block is chosen: its tools, then its
 * content (fields, what fills it, who sees it) or its style, in two tabs.
 */
import type { Block, BlockDef, BlockStyle, ContentType, Field } from '../core/index.ts';
import type { Doc, State } from './api.ts';
import BlockTools from './BlockTools.svelte';
import ExtensionTools from './ExtensionTools.svelte';
import Fields from './Fields.svelte';
import FromPanel from './FromPanel.svelte';
import GroupPanel from './GroupPanel.svelte';
import { t } from './messages.ts';
import { setPath } from './paths.ts';
import StylePanel from './StylePanel.svelte';
import TabsPanel from './TabsPanel.svelte';
import type { Device } from './views.ts';
import WhoPanel from './WhoPanel.svelte';

let {
  tab = $bindable(),
  block,
  def,
  page,
  site,
  types,
  type,
  designed,
  sectioning,
  designing,
  owner,
  proposal,
  device,
  parts,
  extensionBlocks,
  siteLanguages,
  patch,
  showNotes,
  pasteBlock,
  keepPart,
  openForm,
  runOnBlock,
}: {
  /** The block's content or its style. */
  tab: 'content' | 'style';
  block: Block;
  def: BlockDef;
  page: Doc;
  site: State;
  types: ContentType[];
  type: ContentType | undefined;
  designed: ContentType | undefined;
  sectioning: boolean;
  designing: boolean;
  owner: boolean;
  proposal: State['proposal'];
  device: Device;
  /** What the entry block can show on the page being designed. */
  parts: { id: string; name: string }[];
  /** The blocks the extensions that are on add (ADR 0062 d6). */
  extensionBlocks: { id: string; label: string; asks?: 'questions' }[];
  siteLanguages: { language: string; name: string }[];
  patch: (id: string, fn: (b: Block) => Block, options?: { redraw?: boolean; step?: boolean }) => void;
  showNotes: () => void;
  pasteBlock: (copied: Block) => void;
  keepPart: (block: Block, name: string) => Promise<void>;
  openForm: (name: string) => void;
  runOnBlock: (name: string, action: string, ask: Record<string, string>) => Promise<void>;
} = $props();

/** An extension's block that is not a Test asks no questions (ADR 0089 step 6). */
const withoutTest = (fields: Record<string, Field>): Record<string, Field> => Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'questions' && key !== 'pass'));
</script>

<h2>{t.types[block.type] ?? block.type}</h2>
{#key block.id}
  <BlockTools
    {block}
    onnote={designing ? undefined : () => showNotes()}
    onpaste={pasteBlock}
    onstyle={(style) =>
      patch(block.id, (b) => {
        const { style: _old, ...rest } = b;
        return Object.keys(style).length ? { ...rest, style } : rest;
      })}
    onkeep={(name) => keepPart(block, name)}
  />
{/key}
<div class="tabs" role="tablist">
  <button type="button" role="tab" aria-selected={tab === 'content'} onclick={() => (tab = 'content')}>{t.inspector.content}</button>
  <button type="button" role="tab" aria-selected={tab === 'style'} onclick={() => (tab = 'style')}>{t.inspector.style}</button>
</div>
{#if tab === 'content' && block.type === 'group'}
  {#key block.id}
    <GroupPanel {block} siteStyle={site.siteStyle} onpatch={(change) => patch(block.id, change)} />
  {/key}
{:else if tab === 'content' && block.type === 'tabs'}
  {#key block.id}
    <TabsPanel {block} onpatch={(change) => patch(block.id, change)} />
  {/key}
{:else if tab === 'content'}
  {#key block.id}
    <Fields
      fields={block.type === 'extension' && !extensionBlocks.find((one) => one.id === block.content.block)?.asks ? withoutTest(def.fields) : def.fields}
      content={block.content}
      sources={types}
      sections={site.sections.filter((one) => !sectioning || one.slug !== page?.slug)}
      forms={site.forms}
      blocks={extensionBlocks}
      onform={owner ? openForm : undefined}
      {parts}
      onchange={(path, value) => patch(block.id, (b) => ({ ...b, content: setPath(b.content, path, value) }))}
    />
  {/key}
  <ExtensionTools extensions={proposal ? [] : site.extensions} on="block" languages={siteLanguages} onrun={runOnBlock} />
  {#key block.id}
    <FromPanel
      {block}
      types={designed ? [designed] : type ? [type] : sectioning ? types : []}
      onfrom={(from) =>
        patch(block.id, (b) => {
          const { from: _old, ...rest } = b;
          return from ? { ...rest, from } : rest;
        })}
    />
    <WhoPanel
      {block}
      language={site.site.language}
      languages={[site.site.language, ...site.site.languages]}
      onwho={(who) =>
        patch(block.id, (b) => {
          const { who: _old, ...rest } = b;
          return who ? { ...rest, who } : rest;
        })}
    />
  {/key}
{:else}
  {#key block.id}
    <StylePanel
      {block}
      siteStyle={site.siteStyle}
      phone={device === 'phone'}
      onstyle={(style: BlockStyle) =>
        patch(block.id, (b) => {
          const { style: _old, ...rest } = b;
          return Object.keys(style).length ? { ...rest, style } : rest;
        })}
      onvariant={(variant) =>
        patch(block.id, (b) => {
          const { variant: _old, ...rest } = b;
          return variant ? { ...rest, variant } : rest;
        })}
    />
  {/key}
{/if}

<style>
  h2 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--on-surface-variant); }
  h2:first-child { margin-top: 0; }
  /* Tabs: an indicator under the chosen one. */
  .tabs { display: flex; margin-bottom: var(--sp-4); border-bottom: 1px solid var(--outline-variant); }
  .tabs button { flex: 1; position: relative; min-height: 48px; border: 0; border-radius: 0; color: var(--on-surface-variant); font: var(--title-s); }
  .tabs button::after { content: ''; position: absolute; inset-inline: 25%; bottom: 0; height: 3px; border-radius: 3px 3px 0 0; background: var(--primary); transform: scaleX(0); transition: transform var(--dur-medium) var(--ease-decel); }
  .tabs button[aria-selected='true'] { color: var(--primary); }
  .tabs button[aria-selected='true']::after { transform: scaleX(1); }
</style>
