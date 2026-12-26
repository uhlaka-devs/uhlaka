<script lang="ts">
/**
 * The colour palettes (ADR 0083). Each card shows its light and its dark side
 * by side; a click puts its colours in the style. The colours before it are
 * kept here until the panel closes, so one click brings them back. A palette
 * can also be made from one colour the owner picks.
 */
import { untrack } from 'svelte';
import { applyPalette, type ColorPalette, paletteFrom, paletteInUse, PALETTES, parseSiteStyle, type SiteStyle } from '../core/index.ts';
import { say, t } from './messages.ts';

let { siteStyle, onchange }: { siteStyle: SiteStyle; onchange: (siteStyle: SiteStyle) => void } = $props();

const inUse = $derived(paletteInUse(siteStyle));
/** The style as it was before the last palette, to bring its colours back. */
let before = $state.raw<SiteStyle | null>(null);
let applied = $state('');
/** The colour to make a palette from: the style's main colour, to start with. */
let own = $state(untrack(() => (/^#[0-9a-f]{6}$/i.test(siteStyle.tokens.color.primary ?? '') ? (siteStyle.tokens.color.primary as string) : '#2563eb')));

/** `name` is the palette's; none for one made from the owner's colour. */
function use(palette: Pick<ColorPalette, 'light' | 'dark'>, name: string | null): void {
  // Checked like any change to the style (ADR 0004 d2): a style left invalid is never handed on.
  const { siteStyle: next } = parseSiteStyle(applyPalette(siteStyle, palette));
  if (!next) return;
  before ??= siteStyle;
  applied = name === null ? t.palettes.appliedOwn : say(t.palettes.applied, { name });
  onchange(next);
}

function undo(): void {
  if (!before) return;
  const next = structuredClone(siteStyle);
  next.tokens.color = { ...before.tokens.color };
  delete next.light;
  delete next.dark;
  if (before.light) next.light = structuredClone(before.light);
  if (before.dark) next.dark = structuredClone(before.dark);
  before = null;
  applied = '';
  onchange(next);
}

function make(): void {
  const made = paletteFrom(own);
  if (made) use(made, null);
}

const SWATCHES = ['background', 'text', 'primary', 'muted'] as const;
</script>

<section class="palettes" data-palettes>
  <h3 class="part">{t.palettes.heading}</h3>
  <p class="hint">{t.palettes.intro}</p>
  <div class="grid">
    {#each PALETTES as palette (palette.id)}
      {const current = $derived(inUse?.id === palette.id)}
      <button type="button" class={['card', { current }]} aria-pressed={current} onclick={() => use(palette, t.palettes.names[palette.id] ?? palette.id)} data-palette={palette.id}>
        <span class="sides">
          {#each ['light', 'dark'] as const as scheme (scheme)}
            {const c = $derived(palette[scheme])}
            <span class="side" style:background={c.background} style:color={c.text} title={t.palettes[scheme]}>
              <span class="aa">Aa</span>
              <span class="dots" aria-hidden="true">{#each SWATCHES as name}<i style:background={c[name]}></i>{/each}</span>
              <span class="btn" style:background={c.primary} style:color={c['on-primary']} aria-hidden="true"></span>
            </span>
          {/each}
        </span>
        <span class="name">{t.palettes.names[palette.id] ?? palette.id}{#if current}<small>{t.palettes.inUse}</small>{/if}</span>
      </button>
    {/each}
  </div>
  <div class="mine">
    <strong>{t.palettes.fromColor}</strong>
    <p class="hint">{t.palettes.fromColorHint}</p>
    <span class="row">
      <input type="color" bind:value={own} aria-label={t.palettes.fromColor} data-palette-color />
      <button type="button" onclick={make} data-palette-make>{t.palettes.make}</button>
    </span>
  </div>
  {#if applied}
    <p class="hint done" role="status" data-palette-applied>{applied}</p>
  {/if}
  {#if before}
    <button type="button" class="quiet" onclick={undo} data-palette-undo>{t.palettes.undo}</button>
  {/if}
</section>

<style>
  .palettes { margin-bottom: var(--sp-3); }
  .part { display: block; margin: var(--sp-2) 0 var(--sp-1); font-size: var(--size-xs); letter-spacing: 0.08em; text-transform: uppercase; color: var(--primary); }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); margin-bottom: var(--sp-2); }
  .card { display: grid; gap: var(--sp-1); padding: var(--sp-1); margin: 0; text-align: start; background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); cursor: pointer; font: inherit; color: var(--on-surface); }
  .card:hover { border-color: var(--primary); }
  .card:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  .card.current { border: 2px solid var(--primary); padding: calc(var(--sp-1) - 1px); }
  .sides { display: grid; grid-template-columns: 1fr 1fr; border-radius: var(--shape-sm); overflow: hidden; border: 1px solid color-mix(in oklch, var(--on-surface) 8%, transparent); }
  .side { display: grid; gap: var(--sp-1); padding: var(--sp-2) var(--sp-2); }
  .aa { font-weight: 700; font-size: var(--size-l); line-height: 1; }
  .dots { display: flex; gap: 2px; }
  .dots i { width: 9px; height: 9px; border-radius: 50%; box-shadow: 0 0 0 1px color-mix(in oklch, var(--on-surface) 35%, transparent); }
  .btn { height: 7px; width: 70%; border-radius: var(--shape-full); }
  .name { display: flex; flex-direction: column; padding: 0 0.2rem 0.1rem; font-weight: 600; font-size: var(--size-m); }
  .name small { font-weight: 400; color: var(--on-surface-variant); }
  .mine { padding: var(--sp-2) var(--sp-2); border: 1px dashed var(--outline-variant); border-radius: var(--shape-sm); margin-bottom: var(--sp-2); }
  .mine .hint { margin: 0.2rem 0 var(--sp-2); }
  .row { display: flex; align-items: center; gap: var(--sp-2); }
  .row input[type='color'] { width: 2.6rem; height: 2rem; padding: 0; border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .row button { margin: 0; }
  .done { color: var(--success); }
</style>
