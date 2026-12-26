<script lang="ts">
/**
 * A block's fields filled from the entry or the site (ADR 0107 d7). On a
 * type's own page, an entry, or a section (which may be shown in any entry),
 * each field that may be filled offers "From the entry" with the fields that
 * fit (only a picture field for a picture); everywhere it offers the site's
 * own values. Kept as a name, never a formula. Folded away under "More", so
 * a beginner does not meet it.
 */
import { type Block, BLOCKS, type ContentType, entryChoices, fillableFields, siteChoices } from '../core/index.ts';
import { t } from './messages.ts';

let { block, types, onfrom }: { block: Block; types: ContentType[]; onfrom: (from: Record<string, string> | null) => void } = $props();

const fields = $derived(fillableFields(BLOCKS[block.type].fields));
const names = $derived(Object.keys(fields));
const label = (name: string): string => t.fields[name] ?? name;
/** Its choices are drawn only while it is open, so a closed panel adds nothing to the screen's controls. */
let shown = $state(false);
const own = (key: string): string => t.from.entry[key] ?? key;
function set(name: string, source: string): void {
  const next = { ...(block.from ?? {}) };
  if (source) next[name] = source;
  else delete next[name];
  onfrom(Object.keys(next).length ? next : null);
}
</script>

{#if names.length}
  <details class="from" open={!!block.from} ontoggle={(e) => (shown = e.currentTarget.open)} data-from-panel>
    <summary>{t.from.heading}</summary>
    {#if shown}
      <p class="hint">{types.length ? t.from.hintEntry : t.from.hintSite}</p>
      {#each names as name (name)}
        {const kind = $derived(fields[name] ?? 'text')}
        {const fromEntry = $derived(types.length ? entryChoices(kind, types) : [])}
        {const fromSite = $derived(siteChoices(kind))}
        {#if fromEntry.length || fromSite.length}
          <div class="field">
            <span aria-hidden="true">{label(name)}</span>
            <select aria-label={t.from.fieldFrom.replace('{field}', label(name))} value={block.from?.[name] ?? ''} onchange={(e) => set(name, e.currentTarget.value)} data-from={name}>
              <option value="">{t.from.written}</option>
              {#if fromEntry.length}
                <optgroup label={t.from.fromEntry}>
                  {#each fromEntry as one (`${one.type ?? ''}:${one.source}`)}<option value={one.source}>{one.type ? one.label : own(one.label)}{one.type && types.length > 1 ? ` (${types.find((ty) => ty.id === one.type)?.singular ?? one.type})` : ''}</option>{/each}
                </optgroup>
              {/if}
              {#if fromSite.length}
                <optgroup label={t.from.fromSite}>
                  {#each fromSite as one (one)}<option value={`site:${one}`}>{t.from.site[one]}</option>{/each}
                </optgroup>
              {/if}
            </select>
          </div>
        {/if}
      {/each}
    {/if}
  </details>
{/if}

<style>
  .from { margin-top: var(--sp-4); }
  .from summary { cursor: pointer; font-weight: 600; }
</style>
