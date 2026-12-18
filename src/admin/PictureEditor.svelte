<script lang="ts">
/**
 * A picture cropped, turned and flipped (ADR 0127), its light and colour
 * changed (ADR 0144 d4), in the browser: the
 * picture is drawn on a canvas and uploaded as a new picture beside the
 * original, through the library's ordinary upload, so the server makes its
 * smaller copies as for any other. The original is never changed.
 *
 * The geometry and the colour matrix are the core's (`crop.ts`, `tone.ts`);
 * this is only the screen.
 */
import { onMount } from 'svelte';
import {
  applyTone,
  CROP_SHAPES,
  NEUTRAL_TONE,
  PICTURE_FILTERS,
  type PictureFilter,
  type PictureTone,
  TONE_SLIDES,
  type ToneSlide,
  toneChanged,
  toneMatrix,
  type CropCorner,
  type CropRect,
  type CropShape,
  clampCrop,
  dragCorner,
  drawPlan,
  fitCrop,
  flipPicture,
  moveCrop,
  type PictureEdit,
  pictureChanged,
  shapeRatio,
  turnedSize,
  turnPicture,
  UNEDITED,
} from '../core/index.ts';
import { api, type MediaItem } from './api.ts';
import { say, t } from './messages.ts';

let {
  src,
  label,
  alt = '',
  onsaved,
  onclose,
}: {
  /** The picture's address in the library (`/media/<name>`). */
  src: string;
  /** Its name in the library; the new one is named after it. */
  label: string;
  /** The words it is offered with, given to the new one too. */
  alt?: string;
  onsaved: (item: MediaItem, media: MediaItem[]) => void;
  onclose: () => void;
} = $props();

let bitmap = $state.raw<ImageBitmap | null>(null);
let kind = $state('');
let problem = $state('');
let saving = $state(false);
let edit = $state.raw<PictureEdit>(UNEDITED);
let shape = $state<CropShape>('free');
/** Light and colour; drawn over the preview and the result alike. */
const tone = $derived<PictureTone>(edit.tone ?? NEUTRAL_TONE);
/** Each filter shown on a small copy of the picture, to choose by sight. */
let swatches = $state.raw<Partial<Record<PictureFilter, string>>>({});
let preview: HTMLCanvasElement | undefined = $state();
let stage: HTMLElement | undefined = $state();

const W = $derived(bitmap?.width ?? 0);
const H = $derived(bitmap?.height ?? 0);
const seen = $derived(turnedSize(W, H, edit.turns));
/** The part kept; the whole picture until the frame is moved. */
const crop = $derived<CropRect>(edit.crop ?? { x: 0, y: 0, width: seen.width, height: seen.height });
const result = $derived(bitmap ? drawPlan(edit, W, H) : null);
const changed = $derived(!!bitmap && pictureChanged(edit, W, H));
const pct = (part: number, of: number): string => `${(part / of) * 100}%`;
const CORNERS: CropCorner[] = ['nw', 'ne', 'sw', 'se'];

onMount(() => {
  void (async () => {
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(t.media.editCannot);
      const blob = await response.blob();
      kind = blob.type;
      bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      swatches = filterSwatches(bitmap);
    } catch {
      problem = t.media.editCannot;
    }
  })();
  const away = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !saving) onclose();
  };
  addEventListener('keydown', away);
  return () => {
    removeEventListener('keydown', away);
    bitmap?.close();
  };
});

/** The picture turned and flipped, whole, as the frame is drawn over it. */
$effect(() => {
  if (!bitmap || !preview) return;
  const plan = drawPlan({ ...edit, crop: null }, W, H, 1200);
  preview.width = plan.width;
  preview.height = plan.height;
  const context = preview.getContext('2d');
  if (!context) return;
  context.setTransform(...plan.matrix);
  context.drawImage(bitmap, 0, 0);
  toned(context, plan.width, plan.height, tone);
});

/** Passes what is drawn on a canvas through the tone's matrix; nothing when it changes nothing. */
function toned(context: CanvasRenderingContext2D, width: number, height: number, look: PictureTone): void {
  if (!toneChanged(look)) return;
  const pixels = context.getImageData(0, 0, width, height);
  applyTone(pixels.data, toneMatrix(look));
  context.putImageData(pixels, 0, 0);
}

/** A small square of the picture's middle in each filter. */
function filterSwatches(source: ImageBitmap): Partial<Record<PictureFilter, string>> {
  const side = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return {};
  const cut = Math.min(source.width, source.height);
  const out: Partial<Record<PictureFilter, string>> = {};
  for (const filter of PICTURE_FILTERS) {
    context.drawImage(source, (source.width - cut) / 2, (source.height - cut) / 2, cut, cut, 0, 0, side, side);
    toned(context, side, side, { ...NEUTRAL_TONE, filter });
    out[filter] = canvas.toDataURL();
  }
  return out;
}

/** The width typed, in pixels; empty takes it away. */
function setWidth(value: string): void {
  const n = Math.round(Number(value));
  const { width: _w, ...rest } = edit;
  edit = value.trim() && Number.isFinite(n) && n > 0 ? { ...rest, width: n } : rest;
}

const setSlide = (key: ToneSlide, value: number): void => void (edit = { ...edit, tone: { ...tone, [key]: value } });
const setFilter = (filter: PictureFilter): void => void (edit = { ...edit, tone: { ...tone, filter } });

function choose(next: CropShape): void {
  shape = next;
  const ratio = shapeRatio(next, seen.width, seen.height);
  edit = { ...edit, crop: ratio ? fitCrop(ratio, seen.width, seen.height) : edit.crop };
}

const turn = (way: 1 | -1): void => void (edit = turnPicture(edit, way, W, H, shape));
const flip = (axis: 'x' | 'y'): void => void (edit = flipPicture(edit, axis, W, H));

/** Where a pointer is, in the seen picture's pixels. */
function at(event: PointerEvent): { x: number; y: number } {
  const box = (stage as HTMLElement).getBoundingClientRect();
  return { x: ((event.clientX - box.left) / box.width) * seen.width, y: ((event.clientY - box.top) / box.height) * seen.height };
}

/** What a pointer is dragging: the frame, or one of its corners. */
let dragging: { corner: CropCorner | null; from: { x: number; y: number }; start: CropRect } | null = null;

function grab(event: PointerEvent, corner: CropCorner | null): void {
  event.preventDefault();
  event.stopPropagation();
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragging = { corner, from: at(event), start: crop };
}

function drag(event: PointerEvent): void {
  if (!dragging) return;
  const now = at(event);
  const ratio = shapeRatio(shape, seen.width, seen.height);
  edit = {
    ...edit,
    crop: dragging.corner
      ? dragCorner(dragging.start, dragging.corner, now.x, now.y, seen.width, seen.height, ratio)
      : moveCrop(dragging.start, now.x - dragging.from.x, now.y - dragging.from.y, seen.width, seen.height),
  };
}

const drop = (): void => void (dragging = null);

/** The arrows move the frame; Shift with them changes its size, from its bottom-right corner. */
function keys(event: KeyboardEvent): void {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!step) return;
  event.preventDefault();
  const by = Math.max(1, Math.round(Math.max(seen.width, seen.height) / 50));
  const [dx, dy] = [(step[0] as number) * by, (step[1] as number) * by];
  const ratio = shapeRatio(shape, seen.width, seen.height);
  edit = {
    ...edit,
    crop: event.shiftKey
      ? dragCorner(crop, 'se', crop.x + crop.width + dx, crop.y + crop.height + (ratio ? dx / ratio : dy), seen.width, seen.height, ratio)
      : moveCrop(crop, dx, dy, seen.width, seen.height),
  };
}

function again(): void {
  edit = UNEDITED;
  shape = 'free';
}

async function save(): Promise<void> {
  if (!bitmap || !result) return;
  saving = true;
  problem = '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = result.width;
    canvas.height = result.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error(t.media.editCannot);
    context.setTransform(...result.matrix);
    context.drawImage(bitmap, 0, 0);
    toned(context, result.width, result.height, tone);
    // A PNG stays a PNG (a logo's sharp edges); a photograph becomes WebP, as an upload does.
    const png = kind === 'image/png';
    let blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, png ? 'image/png' : 'image/webp', 0.9));
    if (!blob) blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (!blob) throw new Error(t.media.editCannot);
    let { item, media } = await api.upload(blob, say(t.media.editedName, { name: label }).slice(0, 200));
    if (alt.trim() && !item.alt) ({ item, media } = await api.setMedia(item.name, { alt: alt.trim() }));
    onsaved(item, media);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    saving = false;
  }
}
</script>

<div class="veil">
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="picture-editor-title" data-picture-editor>
    <header>
      <h2 id="picture-editor-title">{t.media.editTitle}</h2>
      <button type="button" class="quiet" onclick={onclose} aria-label={t.media.close} disabled={saving}>✕</button>
    </header>
    {#if !bitmap}
      <p class={problem ? 'bad' : 'hint'} role={problem ? 'alert' : 'status'}>{problem || t.media.editOpening}</p>
    {:else}
      <div class="tools" role="toolbar" aria-label={t.media.editTitle}>
        <button type="button" onclick={() => turn(-1)} data-edit-turn="left">↺ {t.media.turnLeft}</button>
        <button type="button" onclick={() => turn(1)} data-edit-turn="right">↻ {t.media.turnRight}</button>
        <button type="button" onclick={() => flip('x')} data-edit-flip="x">⇋ {t.media.flipX}</button>
        <button type="button" onclick={() => flip('y')} data-edit-flip="y">⇵ {t.media.flipY}</button>
      </div>
      <div class="shapes" role="group" aria-label={t.media.cropShape}>
        <span class="hint">{t.media.cropShape}</span>
        {#each CROP_SHAPES as one (one)}
          <button type="button" class="quiet" aria-pressed={shape === one} onclick={() => choose(one)} data-edit-shape={one}>{t.media.shapes[one] ?? one}</button>
        {/each}
      </div>
      <div class="room">
        <div class="stage" bind:this={stage} style="aspect-ratio:{seen.width} / {seen.height};width:min(100%, calc(55vh * {seen.width / seen.height}))">
          <canvas bind:this={preview} aria-hidden="true"></canvas>
          <button
            type="button"
            class="frame"
            aria-label={say(t.media.cropFrame, { width: crop.width, height: crop.height })}
            style="left:{pct(crop.x, seen.width)};top:{pct(crop.y, seen.height)};width:{pct(crop.width, seen.width)};height:{pct(crop.height, seen.height)}"
            onpointerdown={(e) => grab(e, null)}
            onpointermove={drag}
            onpointerup={drop}
            onpointercancel={drop}
            onkeydown={keys}
            data-edit-crop
          >
            {#each CORNERS as corner (corner)}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <span class="handle {corner}" onpointerdown={(e) => grab(e, corner)} onpointermove={drag} onpointerup={drop} onpointercancel={drop} data-edit-corner={corner}></span>
            {/each}
          </button>
        </div>
      </div>
      <p class="hint">{t.media.cropHint}</p>
      <fieldset class="tone" data-edit-tone>
        <legend>{t.media.tone}</legend>
        <div class="slides">
          {#each TONE_SLIDES as key (key)}
            <label>
              <span>{t.media.slides[key] ?? key}</span>
              <input type="range" min="-100" max="100" step="5" value={tone[key]} oninput={(e) => setSlide(key, Number(e.currentTarget.value))} data-edit-slide={key} />
              <output>{tone[key] > 0 ? `+${tone[key]}` : tone[key]}</output>
            </label>
          {/each}
        </div>
        <div class="filters" role="group" aria-label={t.media.filter}>
          {#each PICTURE_FILTERS as filter (filter)}
            <button type="button" class="quiet" aria-pressed={tone.filter === filter} onclick={() => setFilter(filter)} data-edit-filter={filter}>
              {#if swatches[filter]}<img src={swatches[filter]} alt="" />{/if}
              <span>{t.media.filters[filter] ?? filter}</span>
            </button>
          {/each}
        </div>
      </fieldset>
      <!-- An exact width (ADR 0148 d6): the height follows the part kept; never larger than it. -->
      <label class="exact">
        <span>{t.media.exactWidth}</span>
        <input type="number" min="16" max={crop.width} step="1" value={edit.width ?? ''} placeholder={String(crop.width)} oninput={(e) => setWidth(e.currentTarget.value)} data-edit-width />
        <small>{say(t.media.exactHint, { width: crop.width })}</small>
      </label>
      {#if result}<p class="size" data-edit-size>{say(t.media.newSize, { width: result.width, height: result.height })}</p>{/if}
      <p class="hint">{t.media.editNote}</p>
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      <footer>
        <button type="button" class="quiet" onclick={again} disabled={!changed || saving} data-edit-again>{t.media.startAgain}</button>
        <span class="grow"></span>
        <button type="button" onclick={onclose} disabled={saving}>{t.media.editCancel}</button>
        <button type="button" class="primary" onclick={save} disabled={!changed || saving} data-edit-save>{saving ? t.media.editSaving : t.media.editSave}</button>
      </footer>
    {/if}
  </div>
</div>

<style>
  .veil { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; padding: var(--sp-4); background: var(--scrim); }
  .sheet { display: grid; gap: var(--sp-3); width: min(56rem, 100%); max-height: 100%; overflow: auto; padding: var(--sp-4); background: var(--surface-lowest); color: var(--on-surface); border-radius: var(--shape-lg); box-shadow: var(--elev-3); }
  header, footer, .tools, .shapes { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  h2 { flex: 1; margin: 0; font-size: var(--size-l); }
  .shapes [aria-pressed='true'] { font-weight: 700; text-decoration: underline; }
  .room { display: grid; place-items: center; padding: var(--sp-3); background: var(--surface-container); border-radius: var(--shape-sm); }
  .stage { position: relative; overflow: hidden; touch-action: none; user-select: none; }
  .stage canvas { display: block; width: 100%; height: 100%; }
  .frame { position: absolute; padding: 0; margin: 0; background: none; border-radius: 0; min-width: 0; min-height: 0; box-sizing: border-box; border: 2px solid var(--inverse-on-surface); outline: 1px solid var(--inverse-surface); box-shadow: 0 0 0 100vmax var(--scrim); cursor: move; }
  .frame:focus-visible { outline: 3px solid var(--primary); }
  .handle { position: absolute; width: 1rem; height: 1rem; background: var(--inverse-on-surface); border: 1px solid var(--inverse-surface); border-radius: 2px; }
  .nw { left: -0.5rem; top: -0.5rem; cursor: nwse-resize; }
  .ne { right: -0.5rem; top: -0.5rem; cursor: nesw-resize; }
  .sw { left: -0.5rem; bottom: -0.5rem; cursor: nesw-resize; }
  .se { right: -0.5rem; bottom: -0.5rem; cursor: nwse-resize; }
  p { margin: 0; }
  .size { font-weight: 600; }
  .exact { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .exact input { width: 7rem; }
  .exact small { color: var(--on-surface-variant); }
  .tone { display: grid; gap: var(--sp-2); margin: 0; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .tone legend { font-weight: 600; padding: 0 var(--sp-1); }
  .slides { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: var(--sp-2) var(--sp-4); }
  .slides label { display: grid; grid-template-columns: 6.5rem 1fr 2.5rem; align-items: center; gap: var(--sp-2); }
  .slides output { text-align: end; font-variant-numeric: tabular-nums; }
  .filters { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .filters button { display: grid; justify-items: center; gap: 0.2rem; padding: var(--sp-1); }
  .filters img { width: 3.5rem; height: 3.5rem; border-radius: var(--shape-xs); }
  .filters [aria-pressed='true'] { font-weight: 700; outline: 2px solid var(--primary); outline-offset: 1px; }
  .grow { flex: 1; }
</style>
