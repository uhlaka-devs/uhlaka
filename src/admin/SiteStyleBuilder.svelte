<script lang="ts">
/**
 * The style builder (ADR 0001 d8). A style is a document; this edits it.
 *
 * Every change is tried against the core's own check first (`parseSiteStyle`, the
 * same one the server runs). A change that would leave the style invalid is
 * not made: the field says why, and the site keeps the style it had. So the
 * canvas never shows a half-applied style.
 */
import {
  BLOCK_TYPES,
  type BlockStyle,
  contrastIssues,
  otherPalette,
  otherScheme,
  ownScheme,
  proposePalette,
  shownBy,
  SHOWS,
  type Shows,
  type BlockType,
  FONT_STACKS,
  isFreeValue,
  isTokenName,
  parseSiteStyle,
  REQUIRED_TOKENS,
  type SiteStyle,
  TOKEN_GROUPS,
  type TokenGroup,
} from '../core/index.ts';
import { say, t } from './messages.ts';
import StyleEditor from './StyleEditor.svelte';
import PaletteGallery from './PaletteGallery.svelte';
import StyleGallery from './StyleGallery.svelte';
import { trySiteStyle } from './siteStyleEdit.ts';

let {
  siteStyle,
  onchange,
  handPicked = 0,
  ready = [],
  readyFrom = {},
  onchoose,
  trying = '',
  ontry,
}: {
  siteStyle: SiteStyle;
  onchange: (siteStyle: SiteStyle) => void;
  /** Colours chosen by hand on the page in the canvas: they follow neither scheme (ADR 0074 d5). */
  handPicked?: number;
  /** The ready-made styles (ADR 0082 d4). */
  ready?: SiteStyle[];
  /** The ready-made styles an extension brought, by name: the extension's (ADR 0123 p4). */
  readyFrom?: Record<string, string>;
  /** A ready-made style taken in place of this one. */
  onchoose?: (siteStyle: SiteStyle) => void;
  /** The ready-made style shown on the page before it is chosen (ADR 0147 d8). */
  trying?: string;
  ontry?: (name: string) => void;
} = $props();

/** What is typed in a field but not valid yet, by field. */
let drafts = $state<Record<string, string>>({});
let adding = $state<Record<string, { name: string; value: string }>>({});
let problem = $state('');
let blockType = $state<BlockType>('hero');
let newVariant = $state('');
let fileInput: HTMLInputElement | undefined = $state();

const entry = $derived(siteStyle.blocks[blockType] ?? {});

/** Try a changed copy of the style; keep it only if it is a valid style. */
function apply(mutate: (draft: SiteStyle) => void): boolean {
  const tried = trySiteStyle(siteStyle, mutate, t.style.invalid);
  problem = tried.problem;
  if (tried.siteStyle) onchange(tried.siteStyle);
  return !!tried.siteStyle;
}

function setToken(group: TokenGroup, name: string, value: string): void {
  const key = `${group}.${name}`;
  if (isFreeValue(group, value)) {
    delete drafts[key];
    apply((d) => {
      d.tokens[group][name] = value;
    });
  } else {
    drafts[key] = value;
  }
}

function addToken(group: TokenGroup): void {
  const { name, value } = adding[group] ?? { name: '', value: '' };
  if (!isTokenName(name) || Object.hasOwn(siteStyle.tokens[group], name) || !isFreeValue(group, value)) return;
  if (apply((d) => { d.tokens[group][name] = value; })) delete adding[group];
}

const removeToken = (group: TokenGroup, name: string): boolean =>
  apply((d) => {
    delete d.tokens[group][name];
    // The second palette names only tokens the style has.
    if (group === 'color') delete d[otherScheme(d)]?.color[name];
  });

/* Light and dark (ADR 0074 d2, d5). */
const other = $derived(otherScheme(siteStyle));
const palette = $derived(otherPalette(siteStyle));
const shows = $derived(shownBy(siteStyle));
const unreadable = $derived(contrastIssues(siteStyle));

const setShows = (next: Shows): boolean =>
  apply((d) => {
    if (next === ownScheme(d)) delete d.shows;
    else d.shows = next;
  });

/** "Make the dark colours for me": a palette made from the style's own; `link` joins the style's colours when it has none. */
function propose(): void {
  const { palette: made, link } = proposePalette(siteStyle);
  apply((d) => {
    if (link) d.tokens.color.link = link;
    d[otherScheme(d)] = { color: made };
  });
}

function setOther(name: string, value: string): void {
  const key = `${other}.${name}`;
  if (isFreeValue('color', value)) {
    delete drafts[key];
    apply((d) => {
      const scheme = otherScheme(d);
      d[scheme] = { color: { ...d[scheme]?.color, [name]: value } };
    });
  } else {
    drafts[key] = value;
  }
}

const removeOther = (): boolean =>
  apply((d) => {
    delete d[otherScheme(d)];
    delete d.shows;
  });

const otherShown = (name: string): string => drafts[`${other}.${name}`] ?? palette?.[name] ?? siteStyle.tokens.color[name] ?? '';

const setBlockStyle = (style: BlockStyle): boolean =>
  apply((d) => {
    d.blocks[blockType] = { ...d.blocks[blockType], style };
  });

const setVariantStyle = (variant: string, style: BlockStyle): boolean =>
  apply((d) => {
    d.blocks[blockType] = { ...d.blocks[blockType], variants: { ...d.blocks[blockType]?.variants, [variant]: style } };
  });

function addVariant(): void {
  const name = newVariant.trim();
  if (!isTokenName(name) || entry.variants?.[name]) return;
  if (setVariantStyle(name, {})) newVariant = '';
}

const removeVariant = (variant: string): boolean =>
  apply((d) => {
    delete d.blocks[blockType]?.variants?.[variant];
  });

/** A colour or typeface by what it is for, when the style uses one of the usual names; its own name otherwise. */
const tokenLabel = (group: TokenGroup, name: string): string => (group === 'color' ? t.look.colours[name] : group === 'font' ? t.look.faces[name] : undefined) ?? name;
const MAIN_GROUPS: readonly TokenGroup[] = ['color', 'font'];
const MORE_GROUPS = TOKEN_GROUPS.filter((g) => !MAIN_GROUPS.includes(g));

function download(): void {
  const blob = new Blob([`${JSON.stringify(siteStyle, null, 2)}\n`], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${siteStyle.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'style'}.style.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function upload(event: Event): Promise<void> {
  const file = (event.currentTarget as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    // A style file is data. It is checked like any other input, and a file with any issue is refused whole.
    const { siteStyle: valid, issues } = parseSiteStyle(JSON.parse(await file.text()));
    if (!valid) {
      problem = `${t.siteStyle.notASiteStyle} ${issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')}`;
    } else {
      problem = '';
      drafts = {};
      onchange(valid);
    }
  } catch {
    problem = t.siteStyle.notASiteStyle;
  }
  if (fileInput) fileInput.value = '';
}

const shown = (group: TokenGroup, name: string): string => drafts[`${group}.${name}`] ?? siteStyle.tokens[group][name] ?? '';
const invalid = (group: TokenGroup, name: string): boolean => `${group}.${name}` in drafts;
const isRequired = (group: TokenGroup, name: string): boolean => REQUIRED_TOKENS[group].includes(name);
const pending = (group: TokenGroup): { name: string; value: string } => adding[group] ?? { name: '', value: '' };
const canAdd = (group: TokenGroup): boolean =>
  isTokenName(pending(group).name) && !Object.hasOwn(siteStyle.tokens[group], pending(group).name) && isFreeValue(group, pending(group).value);
const hex6 = (value: string): string => (/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000');
</script>

{#if onchoose && ready.length}
  <h3 class="part">{t.look.ready}</h3>
  <StyleGallery {siteStyle} {ready} from={readyFrom} onchoose={onchoose} ondownload={download} {trying} {ontry} />
{/if}
<!-- A style as a file, beside the ready-made ones (ADR 0123 p4): kept, shared, or taken from elsewhere. -->
<div class="style-file" data-style-file>
  <p class="hint">{t.siteStyle.fileHint}</p>
  <button type="button" onclick={download}>{t.siteStyle.download}</button>
  <button type="button" onclick={() => fileInput?.click()}>{t.siteStyle.upload}</button>
  <input type="file" accept="application/json,.json" bind:this={fileInput} onchange={upload} hidden data-site-style-file />
</div>

{#if problem}<p class="bad problem" role="alert">{problem}</p>{/if}

{#snippet tokens(group: TokenGroup, open: boolean)}
  <details open={open} data-token-group={group}>
    <summary>{t.siteStyle.groups[group]}</summary>
    {#each Object.keys(siteStyle.tokens[group]) as name (name)}
      <div class="token">
        <label>
          <span>{tokenLabel(group, name)}</span>
          <span class="custom">
            {#if group === 'font'}
              <select value={siteStyle.tokens.font[name]} onchange={(e) => setToken(group, name, e.currentTarget.value)} data-token={`${group}.${name}`}>
                {#each Object.keys(FONT_STACKS) as font}<option value={font}>{font}</option>{/each}
              </select>
            {:else}
              {#if group === 'color'}
                <input type="color" value={hex6(shown(group, name))} oninput={(e) => setToken(group, name, e.currentTarget.value)} aria-label={name} />
              {/if}
              <input
                type="text"
                value={shown(group, name)}
                oninput={(e) => setToken(group, name, e.currentTarget.value.trim())}
                aria-invalid={invalid(group, name)}
                data-token={`${group}.${name}`}
              />
            {/if}
            {#if !isRequired(group, name)}
              <button type="button" class="quiet" onclick={() => removeToken(group, name)} title={t.inspector.remove} aria-label={`${t.inspector.remove} ${name}`}>✕</button>
            {/if}
          </span>
        </label>
        {#if invalid(group, name)}<small class="bad">{t.style.invalid}</small>{/if}
      </div>
    {/each}
    <div class="token add">
      <span class="custom">
        <input
          type="text"
          placeholder={t.siteStyle.tokenName}
          value={pending(group).name}
          oninput={(e) => (adding[group] = { ...pending(group), name: e.currentTarget.value.trim() })}
          data-new-token-name={group}
        />
        {#if group === 'font'}
          <select aria-label={t.siteStyle.groups.font} value={pending(group).value} onchange={(e) => (adding[group] = { ...pending(group), value: e.currentTarget.value })}>
            <option value=""></option>
            {#each Object.keys(FONT_STACKS) as font}<option value={font}>{font}</option>{/each}
          </select>
        {:else}
          <input
            type="text"
            placeholder={group === 'color' ? '#1a73e8' : '2rem'}
            value={pending(group).value}
            oninput={(e) => (adding[group] = { ...pending(group), value: e.currentTarget.value.trim() })}
            data-new-token-value={group}
          />
        {/if}
        <button type="button" onclick={() => addToken(group)} disabled={!canAdd(group)} data-add-token={group}>{t.inspector.add}</button>
      </span>
    </div>
  </details>
{/snippet}

<PaletteGallery {siteStyle} onchange={(next) => { problem = ''; drafts = {}; onchange(next); }} />

{@render tokens('color', true)}
{@render tokens('font', true)}

<details data-site-style-schemes>
  <summary>{t.siteStyle.schemes.heading}</summary>
  <fieldset class="shows">
    <legend>{t.siteStyle.schemes.shows}</legend>
    {#each SHOWS as option (option)}
      <label class="check">
        <input type="radio" name="style-shows" value={option} checked={shows === option} disabled={option !== ownScheme(siteStyle) && !palette} onchange={() => setShows(option)} data-site-style-shows={option} />
        <span>{t.siteStyle.schemes[option]}</span>
      </label>
    {/each}
  </fieldset>
  {#if shows === 'visitor'}<p class="hint">{t.siteStyle.schemes.visitorHint}</p>{/if}
  {#if !palette}
    <p class="hint">{t.siteStyle.schemes.only[ownScheme(siteStyle)]}</p>
    <button type="button" onclick={propose} data-site-style-propose>{t.siteStyle.schemes.propose[other]}</button>
  {:else}
    <h3>{t.siteStyle.schemes.colors[other]}</h3>
    <p class="hint">{t.siteStyle.schemes.colorsHint}</p>
    {#each Object.keys(siteStyle.tokens.color) as name (name)}
      <div class="token">
        <label>
          <span>{name}</span>
          <span class="custom">
            <input type="color" value={hex6(otherShown(name))} oninput={(e) => setOther(name, e.currentTarget.value)} aria-label={`${t.siteStyle.schemes.colors[other]}: ${name}`} />
            <input type="text" value={otherShown(name)} oninput={(e) => setOther(name, e.currentTarget.value.trim())} aria-invalid={`${other}.${name}` in drafts} data-other-token={name} />
          </span>
        </label>
        {#if `${other}.${name}` in drafts}<small class="bad">{t.style.invalid}</small>{/if}
      </div>
    {/each}
    <p class="row">
      <button type="button" class="quiet" onclick={propose} data-site-style-propose>{t.siteStyle.schemes.proposeAgain}</button>
      <button type="button" class="quiet" onclick={removeOther} data-site-style-remove-other>{t.siteStyle.schemes.remove}</button>
    </p>
  {/if}
  {#if unreadable.length}
    <div class="unreadable" role="status" data-contrast>
      <strong>{t.siteStyle.schemes.unreadable}</strong>
      <ul>
        {#each unreadable as issue}<li>{say(t.siteStyle.schemes.pair, { text: issue.text, on: issue.on, scheme: issue.scheme === 'dark' ? t.siteStyle.schemes.previewDark : t.siteStyle.schemes.previewLight, ratio: issue.ratio.toLocaleString() })}</li>{/each}
      </ul>
    </div>
  {:else}
    <p class="hint good" data-contrast="ok">{t.siteStyle.schemes.readable}</p>
  {/if}
  {#if handPicked > 0 && palette}<p class="hint" data-hand-picked>{say(t.siteStyle.schemes.handPicked, { count: handPicked })}</p>{/if}
</details>

<details class="more" data-site-style-more>
  <summary>{t.look.more}</summary>
  <p class="hint">{t.look.moreHint}</p>
  {#each MORE_GROUPS as group (group)}{@render tokens(group, false)}{/each}
<details>
  <summary>{t.siteStyle.blocks}</summary>
  <label class="field">
    <span>{t.siteStyle.blockType}</span>
    <select bind:value={blockType} data-site-style-block>
      {#each BLOCK_TYPES as type}<option value={type}>{t.types[type] ?? type}</option>{/each}
    </select>
  </label>
  {#key blockType}
    <h3>{t.siteStyle.defaultStyle}</h3>
    <div data-site-style-style="default">
      <StyleEditor style={entry.style} {siteStyle} onstyle={setBlockStyle} defaultLabel={t.siteStyle.unset} />
    </div>
    {#each Object.entries(entry.variants ?? {}) as [variant, style] (variant)}
      <h3>
        {t.inspector.variant}: {variant}
        <button type="button" class="quiet" onclick={() => removeVariant(variant)} aria-label={`${t.inspector.remove} ${variant}`}>✕</button>
      </h3>
      <div data-site-style-style={variant}>
        <StyleEditor {style} {siteStyle} onstyle={(next) => setVariantStyle(variant, next)} defaultLabel={t.siteStyle.unset} />
      </div>
    {/each}
    <div class="token add">
      <span class="custom">
        <input type="text" placeholder={t.siteStyle.variantName} bind:value={newVariant} data-new-variant />
        <button type="button" onclick={addVariant} disabled={!isTokenName(newVariant.trim()) || !!entry.variants?.[newVariant.trim()]}>{t.siteStyle.addVariant}</button>
      </span>
    </div>
  {/key}
</details>
<label class="field">
  <span>{t.siteStyle.name}</span>
  <input
    type="text"
    maxlength="80"
    value={siteStyle.name}
    data-site-style-name
    oninput={(e) => {
      const name = e.currentTarget.value;
      if (name.trim()) apply((d) => { d.name = name; });
    }}
  />
</label>
</details>

<style>
  .problem { position: sticky; top: -0.9rem; z-index: 1; margin: 0 -0.9rem var(--sp-2); padding: var(--sp-2) var(--sp-4); background: var(--error-container); }
  .part { display: block; margin: 0 0 var(--sp-2); font-size: var(--size-xs); letter-spacing: 0.08em; text-transform: uppercase; color: var(--primary); }
  .more { background: var(--surface-low); }
  details { margin-bottom: var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); padding: var(--sp-2) var(--sp-2); }
  summary { cursor: pointer; font-weight: 600; }
  details[open] > summary { margin-bottom: var(--sp-2); }
  .token { margin-bottom: var(--sp-2); }
  .token.add { padding-top: var(--sp-2); border-top: 1px dashed var(--outline-variant); }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-3); }
  .check span { margin: 0; }
  .shows { border: 0; padding: 0; margin: 0 0 var(--sp-2); }
  .shows legend { font-weight: 600; font-size: var(--size-m); margin-bottom: var(--sp-2); }
  .shows .check { align-items: flex-start; margin-bottom: var(--sp-2); }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .unreadable { margin-top: var(--sp-2); padding: var(--sp-2) var(--sp-2); border-radius: var(--shape-sm); background: var(--warning-container); }
  .unreadable ul { margin: var(--sp-1) 0 0; padding-inline-start: var(--sp-4); }
  .good { color: var(--success); }
  h3 { display: flex; align-items: center; justify-content: space-between; margin: var(--sp-4) 0 var(--sp-2); font-size: var(--size-m); }
  .style-file { margin: var(--sp-3) 0 var(--sp-4); }
  .style-file button { margin: 0 var(--sp-2) var(--sp-2) 0; }
</style>
