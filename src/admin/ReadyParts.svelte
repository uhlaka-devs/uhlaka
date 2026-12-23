<script lang="ts">
/**
 * The Ready-made tab of "Add a block" (ADR 0107 d1): parts of a page made of
 * blocks that already work together, in groups in the order a page is built,
 * each with a small picture of how it looks in the site's own style. A click
 * inserts a copy; nothing follows it afterwards.
 */
import { untrack } from 'svelte';
import { type KeptPart, PATTERN_GROUPS, PATTERNS, patternBlocks } from '../core/index.ts';
import { matches } from './blockGroups.ts';
import { api, proposalQuery } from './api.ts';
import { t } from './messages.ts';

let { onpick, mine = [], onmine, onforget }: { onpick: (id: string) => void; mine?: KeptPart[]; onmine?: (part: KeptPart) => void; onforget?: (id: string) => void } = $props();
/** The owner's own, kept from the page (ADR 0107 d8), as the search leaves them. */
const own = $derived(mine.filter((p) => matches(query, p.name, t.patterns.mine)));

let query = $state('');
/** Each part's picture, drawn by the server once the tab is open: the page's body and its own CSS. */
let drawn = $state<Record<string, string>>({});

const groups = $derived(
  PATTERN_GROUPS.map((group) => ({
    id: group,
    parts: PATTERNS.filter((p) => p.group === group && matches(query, t.patterns.names[p.id] ?? p.id, t.patterns.groups[group] ?? group, p.id)),
  })).filter((g) => g.parts.length > 0),
);

/** A whole page around the part's blocks: the canvas's stylesheet, then what the part asks of it. No script. */
const pictureOf = (body: string, css: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/admin/site.css${proposalQuery}"><style>${css}</style><style>html,body{margin:0;overflow:hidden;pointer-events:none}.cms-empty{min-height:14rem;border-radius:.5rem;background:color-mix(in srgb,currentColor 12%,transparent)}</style></head><body><div id="cms-root">${body}</div></body></html>`;

$effect(() => {
  let stopped = false;
  // Drawn once, when the tab opens; what is drawn already is not drawn again.
  untrack(() => void (async () => {
    for (const pattern of PATTERNS) {
      if (stopped || drawn[pattern.id]) continue;
      try {
        // Drawn as a landing page: no header and no footer, only the part.
        const { body, css } = await api.render({ slug: 'ready-made', title: '', description: '', inMenu: false, layout: 'landing', blocks: patternBlocks(pattern.id, t.patterns.words) } as never);
        if (!stopped) drawn = { ...drawn, [pattern.id]: pictureOf(body, css) };
      } catch {
        // A picture that could not be drawn leaves its name, which is enough to choose by.
      }
    }
  })());
  return () => {
    stopped = true;
  };
});
</script>

<input type="search" class="find" placeholder={t.patterns.search} aria-label={t.patterns.search} bind:value={query} data-ready-search />
{#if own.length}
  <details class="blocks" open data-ready-group="mine">
    <summary>{t.patterns.mine}</summary>
    <ul class="mine">
      {#each own as part (part.id)}
        <li>
          <button type="button" onclick={() => onmine?.(part)} data-ready-mine={part.id}>{part.name}</button>
          <button type="button" class="forget" aria-label={t.patterns.forget} title={t.patterns.forget} onclick={() => onforget?.(part.id)} data-ready-forget={part.id}>✕</button>
        </li>
      {/each}
    </ul>
  </details>
{/if}
{#each groups as group (group.id)}
  <details class="blocks" open data-ready-group={group.id}>
    <summary>{t.patterns.groups[group.id] ?? group.id}</summary>
    <ul class="parts">
      {#each group.parts as part (part.id)}
        <li>
          <button type="button" onclick={() => onpick(part.id)} data-ready={part.id}>
            <span class="picture" aria-hidden="true">
              {#if drawn[part.id]}<iframe title="" tabindex="-1" sandbox="" srcdoc={drawn[part.id]}></iframe>{/if}
            </span>
            <span class="name">{t.patterns.names[part.id] ?? part.id}</span>
          </button>
        </li>
      {/each}
    </ul>
  </details>
{:else}
  <p class="hint" data-no-ready>{t.patterns.none}</p>
{/each}
<p class="hint">{t.patterns.hint}</p>

<style>
  .find { width: 100%; min-height: var(--target); margin-bottom: var(--sp-3); padding: 0 var(--sp-4); border: 0; border-radius: var(--shape-full); background: var(--surface-high); color: inherit; font: var(--body-m); }
  .blocks { margin-bottom: var(--sp-2); }
  .blocks summary { cursor: pointer; padding: var(--sp-1) 0; font: var(--title-s); color: var(--on-surface-variant); }
  .parts { list-style: none; margin: var(--sp-1) 0 var(--sp-3); padding: 0; display: grid; gap: var(--sp-2); }
  .parts button { display: grid; gap: var(--sp-1); width: 100%; padding: var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: transparent; color: var(--on-surface); font: var(--body-m); text-align: start; cursor: pointer; }
  .parts button:hover { background-color: color-mix(in oklch, var(--on-surface) var(--state-hover), transparent); }
  /* The page drawn four times as wide as the panel, shown at a quarter: as a wide screen would show it. */
  .picture { display: block; position: relative; overflow: hidden; height: 8rem; border-radius: var(--shape-xs); background: var(--surface-lowest); }
  .picture iframe { position: absolute; top: 0; left: 0; width: 400%; height: 400%; border: 0; transform: scale(0.25); transform-origin: 0 0; pointer-events: none; }
  .name { font: var(--label-l); }
  .mine { list-style: none; margin: var(--sp-1) 0 var(--sp-3); padding: 0; display: grid; gap: var(--sp-1); }
  .mine li { display: flex; gap: var(--sp-1); }
  .mine button { flex: 1; padding: var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: transparent; color: var(--on-surface); font: var(--label-l); text-align: start; cursor: pointer; }
  .mine .forget { flex: none; width: var(--target); text-align: center; color: var(--on-surface-variant); }
  .hint { color: var(--on-surface-variant); font: var(--body-s); }
</style>
