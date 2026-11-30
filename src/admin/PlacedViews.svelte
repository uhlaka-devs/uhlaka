<script lang="ts">
/**
 * The extensions' screens that name this place (ADR 0089 d2): drawn here, in
 * the admin's own place, as sections of it. A section shows its title, never
 * the extension's name; what it shows and does is its view's (ADR 0031).
 */
import { listRows, type View, type ViewContext, type ViewDocument, type ViewPlace } from '../view/index.ts';
import { api, type ExtensionInfo } from './api.ts';
import { adminLanguage } from './messages.ts';
import ViewPart from './ViewPart.svelte';

let {
  extensions,
  place,
  context = {},
  level = 3,
  onopen = () => {},
}: {
  extensions: readonly ExtensionInfo[];
  place: ViewPlace;
  /** On an order's page, the order. */
  context?: ViewContext;
  /** The heading each section has: under a heading of Settings, or of the shop's settings. */
  level?: 3 | 4;
  /** A button that opens another of the extension's views. */
  onopen?: (name: string, view: string) => void;
} = $props();

const all = $derived(extensions.filter((e) => e.enabled).flatMap((extension) => (extension.views ?? []).filter((doc) => doc.place === place).map((doc) => ({ extension, doc }))));
/**
 * On an order's page, only the sections that have something of this order:
 * an order paid by transfer shows no card payments, one sent by one courier
 * no other courier's shipments.
 */
let having = $state.raw<Set<string> | null>(null);
$effect(() => {
  if (place !== 'orders') return;
  const asked = all;
  const at = context;
  void Promise.all(
    asked.map(async ({ extension, doc }) => {
      if (doc.type !== 'list') return '';
      const rows = (await api.extensionRows(extension.name, doc.collection).catch(() => ({ rows: [] }))).rows;
      return listRows(rows, doc.filter, undefined, at).length ? `${extension.name}/${doc.id}` : '';
    }),
  ).then((keys) => (having = new Set(keys.filter(Boolean))));
});
const placed = $derived(place === 'orders' ? all.filter(({ extension, doc }) => having?.has(`${extension.name}/${doc.id}`)) : all);
const word = (extension: ExtensionInfo, text: string): string => extension.messages[adminLanguage()]?.[text] || extension.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;
/** The section's heading is the document's title, so the view under it draws none. */
const body = (doc: ViewDocument): View => ({ ...doc, title: undefined });
</script>

{#each placed as { extension, doc } (`${extension.name}/${doc.id}`)}
  <section class="placed" data-placed={`${extension.name}/${doc.id}`} id={`placed-${extension.name}-${doc.id}`}>
    <svelte:element this={`h${level}`}>{word(extension, doc.title)}</svelte:element>
    <ViewPart {extension} view={body(doc)} {context} onnavigate={(id) => onopen(extension.name, id)} />
  </section>
{/each}

<style>
  .placed { margin-top: var(--sp-4); }
  .placed :global(h3) { margin: var(--sp-5) 0 var(--sp-2); font: var(--title-s); }
  .placed :global(h4) { margin: var(--sp-3) 0 var(--sp-1); font-size: var(--size-s); }
</style>
