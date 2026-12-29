<script lang="ts">
/**
 * Every file the site holds, in one place: images (ADR 0005), documents, sound
 * and video (ADR 0046). Upload, look, delete. A file a page still shows or
 * links to is not deleted; the server says where it is used. A file chosen
 * opens its details beside the list (ADR 0072): its name, the words a picture
 * is offered with, what it is, its address, and where it is used; for a
 * picture, the point that stays in sight when a page crops it (ADR 0100 d4).
 * The owner also chooses where the files are kept (ADR 0100 d2). A picture
 * is cropped, turned or flipped into a new one beside it (ADR 0127), its
 * light and colour changed (ADR 0144 d4); and a file is replaced by another
 * everywhere it is used (ADR 0144 d1). A document has a category, versions
 * and an address that does not change (ADR 0169): its details are
 * `DocumentDetails`; files dropped whose names documents already have become
 * their new versions once the list of what will happen is confirmed (d5).
 */
import { onMount } from 'svelte';
import { canEditPicture } from '../core/index.ts';
import { api, type MediaItem, signedIn } from './api.ts';
import MediaStorage from './MediaStorage.svelte';
import DocumentCategories from './DocumentCategories.svelte';
import DocumentDetails from './DocumentDetails.svelte';
import { categoryForFolders, categoryTree, foldersOf, indented, isDocumentFile, withBelow } from './documentTree.ts';
import type { DocumentCategory, DocumentPlan, LibraryDocument } from './api.ts';
import PictureEditor from './PictureEditor.svelte';
import { say, t } from './messages.ts';
import { ACCEPT_FILES, uploadFile } from './sizes.ts';

let { owner = false }: { owner?: boolean } = $props();

let items = $state.raw<MediaItem[] | null>(null);
let busy = $state(false);
let problem = $state('');
let fileInput: HTMLInputElement | undefined = $state();
/** Which kind of file is shown; empty for all. */
let only = $state<'' | MediaItem['kind']>('');
const kinds = $derived([...new Set((items ?? []).map((item) => item.kind))]);
/** The categories of documents (ADR 0169 d2), and the one shown: '' every file, '-' documents in none. */
let categories = $state.raw<DocumentCategory[]>([]);
let category = $state('');
const tree = $derived(categoryTree(categories));
const inCategory = $derived(category && category !== '-' ? withBelow(categories, category) : null);
const shown = $derived(
  (items ?? []).filter((item) => (!only || item.kind === only) && (!category || (item.document && (category === '-' ? !item.document.category : inCategory?.has(item.document.category))))),
);
const hasDocuments = $derived((items ?? []).some((item) => item.document));
const loadCategories = async (): Promise<void> => {
  categories = (await api.documents().catch(() => ({ categories: [] as DocumentCategory[] }))).categories;
};
/** What a file is, in a few letters: PDF, DOCX, MP3. */
const badge = (name: string): string => (name.split('.').pop() ?? '').toUpperCase();

/** The file whose details are open, and what is being written in them. */
let open = $state<string | null>(null);
const chosen = $derived(items?.find((item) => item.name === open) ?? null);
let label = $state('');
let alt = $state('');
let usedBy = $state<string[] | null>(null);
let note = $state('');
let copied = $state(false);
const changed = $derived(!!chosen && (label.trim() !== chosen.label || alt.trim() !== chosen.alt));

const attempt = async (work: () => Promise<{ media: MediaItem[] }>): Promise<void> => {
  problem = '';
  try {
    items = (await work()).media;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
};

let folderInput: HTMLInputElement | undefined = $state();

/**
 * Files dropped whose names documents already have, waiting for the author
 * to confirm (d5): each with what it will be, and whether it is kept in.
 */
let plan = $state<{ file: File; plan: DocumentPlan; keep: boolean }[] | null>(null);
let planCategory = $state('');

async function upload(event: Event): Promise<void> {
  const input = event.currentTarget as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  const documents = files.filter((file) => isDocumentFile(file.name));
  busy = true;
  for (const file of files.filter((file) => !isDocumentFile(file.name))) await attempt(() => uploadFile(file));
  if (documents.length) {
    try {
      const planned = (await api.planDocuments(documents.map((file) => file.name))).plan;
      const each = documents.map((file, i) => ({ file, plan: planned[i] as DocumentPlan, keep: true }));
      planCategory = category && category !== '-' ? category : '';
      // Nothing to replace: no list to confirm, they go straight into the category shown.
      if (each.some((one) => one.plan.replaces)) plan = each;
      else await saveDocuments(each);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  busy = false;
}

async function saveDocuments(each: { file: File; plan: DocumentPlan; keep: boolean }[]): Promise<void> {
  busy = true;
  problem = '';
  for (const one of each.filter((o) => o.keep)) {
    try {
      if (one.plan.replaces) await api.addDocumentVersion(one.plan.replaces.name, one.file);
      else {
        // A folder's own folders become categories inside the one chosen, as they were on the computer (d5).
        const into = await categoryForFolders(categories, planCategory, foldersOf(one.file), async (name, parent) => (await api.addDocumentCategory(name, parent)).category);
        categories = into.categories;
        await api.addDocument(one.file, one.file.name, into.id);
      }
    } catch (error) {
      problem = `${one.file.name}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  plan = null;
  await attempt(api.media);
  busy = false;
}

/** A document changed in its details: the list read again, the details kept open on it (its file changes with a version). */
async function documentChanged(changed: LibraryDocument): Promise<void> {
  await attempt(api.media);
  open = changed.file;
}

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const day = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(document.documentElement.lang || undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

/** The point being chosen on the picture, before it is saved. */
let focus = $state<{ x: number; y: number }>({ x: 50, y: 50 });
const focusChanged = $derived(!!chosen && (focus.x !== (chosen.focus?.x ?? 50) || focus.y !== (chosen.focus?.y ?? 50)));

/** A click or a tap on the picture puts the point there, in percent of its width and height. */
function pick(event: MouseEvent): void {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  focus = { x: Math.round(Math.min(100, Math.max(0, ((event.clientX - box.left) / box.width) * 100))), y: Math.round(Math.min(100, Math.max(0, ((event.clientY - box.top) / box.height) * 100))) };
}

/** The arrows move the point by 5, for whoever does not use a pointer. */
function nudge(event: KeyboardEvent): void {
  const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[event.key];
  if (!step) return;
  event.preventDefault();
  focus = { x: Math.min(100, Math.max(0, focus.x + (step[0] as number))), y: Math.min(100, Math.max(0, focus.y + (step[1] as number))) };
}

async function saveFocus(point: { x: number; y: number } | null): Promise<void> {
  if (!chosen) return;
  note = '';
  await attempt(() => api.setMedia(chosen.name, { focus: point }));
  if (!problem) {
    note = t.media.saved;
    focus = point ?? { x: 50, y: 50 };
  }
}

async function show(item: MediaItem): Promise<void> {
  open = item.name;
  label = item.label || item.name;
  alt = item.alt;
  focus = { ...(item.focus ?? { x: 50, y: 50 }) };
  note = '';
  copied = false;
  usedBy = null;
  replacing = false;
  replaceTo = null;
  editedFrom = null;
  try {
    const { usedBy: where } = await api.mediaUsedBy(item.name);
    if (open === item.name) usedBy = where;
  } catch {
    usedBy = null;
  }
}

/** The picture open in the editor (ADR 0127); the edited one opens in the details once saved. */
let editing = $state<MediaItem | null>(null);

function edited(item: MediaItem, media: MediaItem[]): void {
  // The original's places, when its details were open: the new picture may take them all (ADR 0144 d2).
  const from = editing && open === editing.name && usedBy?.length ? { name: editing.name, places: usedBy } : null;
  editing = null;
  items = media;
  void show(item);
  editedFrom = from;
}

/** Replacing the open file everywhere it is used (ADR 0144 d1): the panel, and the file chosen to take its place. */
let replacing = $state(false);
let replaceTo = $state<string | null>(null);
let replaceBusy = $state(false);
let replaceInput: HTMLInputElement | undefined = $state();
/** The picture just made from another in the editor, and where that one is used. */
let editedFrom = $state<{ name: string; places: string[] } | null>(null);
/** The files that may take the open one's place: the same kind, another file. */
const others = $derived(chosen ? (items ?? []).filter((item) => item.kind === chosen.kind && item.name !== chosen.name) : []);
const nameOf = (name: string): string => items?.find((item) => item.name === name)?.label || name;

async function uploadReplacement(event: Event): Promise<void> {
  const file = (event.currentTarget as HTMLInputElement).files?.[0];
  if (!file) return;
  replaceBusy = true;
  problem = '';
  try {
    const { item, media } = await uploadFile(file);
    items = media;
    replaceTo = item.name;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  replaceBusy = false;
  if (replaceInput) replaceInput.value = '';
}

/** Puts `to` where `from` is used, then opens `to`'s details, which now list those places. */
async function replace(from: string, to: string): Promise<void> {
  replaceBusy = true;
  problem = '';
  try {
    const done = await api.replaceMedia(from, to);
    items = done.media;
    const item = done.media.find((m) => m.name === to);
    if (item) await show(item);
    note = t.media.replaceDone;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  replaceBusy = false;
}

async function save(): Promise<void> {
  if (!chosen) return;
  note = '';
  await attempt(() => api.setMedia(chosen.name, { label: label.trim(), ...(chosen.kind === 'image' ? { alt: alt.trim() } : {}) }));
  if (!problem) note = t.media.saved;
}

async function remove(item: MediaItem): Promise<void> {
  // A document goes to the trash (ADR 0169 d12): asked first, as a page is (ADR 0155 d6).
  if (item.document && !confirm(say(item.document.published ? t.trash.confirmPublished : t.trash.confirm, { title: item.label || item.document.name }))) return;
  await attempt(() => api.removeMedia(item.name));
  if (!problem && open === item.name) open = null;
}

async function copy(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(new URL(path, location.origin).href);
    copied = true;
  } catch {
    copied = false;
  }
}

/**
 * The extension that describes pictures (ADR 0119), when one is on: it also
 * describes each picture uploaded, in the background, and here every picture
 * still without words, twelve at a time.
 */
let describer = $state<string | null>(null);
let describing = $state(false);
let described = $state('');
const waiting = $derived((items ?? []).filter((item) => item.kind === 'image' && !item.alt.trim()).length);

async function describeAll(): Promise<void> {
  describing = true;
  described = '';
  problem = '';
  const skip: string[] = [];
  let done = 0;
  try {
    for (;;) {
      const step = await api.describeNext(skip);
      items = step.media;
      skip.push(...step.tried);
      done += step.described.length;
      described = say(t.media.describing, { done, left: step.left });
      if (!step.tried.length || !step.left) break;
    }
    const missed = skip.length - done;
    described = missed ? say(t.media.describedSome, { done, missed }) : say(t.media.described, { done });
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
    described = done ? say(t.media.described, { done }) : '';
  } finally {
    describing = false;
  }
}

onMount(() => {
  void attempt(api.media);
  void loadCategories();
  if (signedIn.staff) void api.describer().then((r) => (describer = r.describer), () => (describer = null));
});
</script>

<section class="screen" data-list="media">
  <header>
    <h1>{t.nav.media}</h1>
    <button type="button" class="primary" onclick={() => fileInput?.click()} disabled={busy}>{busy ? t.media.uploading : t.media.uploadFile}</button>
    <input type="file" multiple accept={ACCEPT_FILES} bind:this={fileInput} onchange={upload} hidden data-library-file />
    <button type="button" onclick={() => folderInput?.click()} disabled={busy} data-library-folder>{t.documents.uploadFolder}</button>
    <input type="file" multiple webkitdirectory bind:this={folderInput} onchange={upload} hidden data-library-folder-file />
  </header>
  {#if plan}
    <section class="plan" aria-labelledby="documents-plan" data-documents-plan>
      <h2 id="documents-plan">{t.documents.planTitle}</h2>
      <p class="hint">{t.documents.planIntro}</p>
      <ul>
        {#each plan as one, i (i)}
          <li>
            <label class="check">
              <input type="checkbox" bind:checked={one.keep} aria-label={say(t.documents.planKeep, { name: one.file.name })} />
              <span>{one.file.webkitRelativePath || one.file.name}</span>
            </label>
            <small data-documents-plan-will={one.plan.replaces ? 'version' : 'new'}>{one.plan.replaces ? say(t.documents.planVersion, { title: one.plan.replaces.title }) : t.documents.planNew}</small>
          </li>
        {/each}
      </ul>
      {#if plan.some((one) => !one.plan.replaces)}
        <label class="field">
          <span>{t.documents.planCategory}</span>
          {#if plan.some((one) => !one.plan.replaces && foldersOf(one.file).length)}<small class="hint" data-documents-plan-folders>{t.documents.planFolders}</small>{/if}
          <select bind:value={planCategory}>
            <option value="">{t.documents.noCategory}</option>
            {#each tree as one (one.category.id)}<option value={one.category.id}>{indented(one)}</option>{/each}
          </select>
        </label>
      {/if}
      <p class="row">
        <button type="button" class="primary" onclick={() => plan && saveDocuments(plan)} disabled={busy || !plan.some((one) => one.keep)} data-documents-plan-go>{t.documents.planConfirm}</button>
        <button type="button" class="quiet" onclick={() => (plan = null)} disabled={busy}>{t.documents.planCancel}</button>
      </p>
    </section>
  {/if}
  <p class="hint">{t.media.accepts}</p>
  {#if describer && signedIn.staff && (waiting || described)}
    <p class="row describe" data-media-describe>
      <button type="button" onclick={describeAll} disabled={describing || !waiting} data-media-describe-all>{describing ? t.media.describeWorking : t.media.describeAll}</button>
      <span class="hint" role="status" data-media-described>{described || say(t.media.describeHint, { count: waiting, by: describer })}</span>
    </p>
  {/if}
  {#if kinds.length > 1}
    <div class="kinds" role="group">
      <button type="button" class="quiet" aria-pressed={only === ''} onclick={() => (only = '')}>{t.media.all}</button>
      {#each kinds as kind (kind)}<button type="button" class="quiet" aria-pressed={only === kind} onclick={() => (only = kind)} data-media-kind={kind}>{t.media.kinds[kind] ?? kind}</button>{/each}
    </div>
  {/if}
  {#if hasDocuments || categories.length}
    <p class="row filter">
      <label class="field">
        <span>{t.documents.category}</span>
        <select bind:value={category} data-media-category>
          <option value="">{t.documents.allCategories}</option>
          <option value="-">{t.documents.noCategory}</option>
          {#each tree as one (one.category.id)}<option value={one.category.id}>{indented(one)}</option>{/each}
        </select>
      </label>
    </p>
    {#if signedIn.staff}<DocumentCategories {categories} onchanged={(given) => (categories = given)} />{/if}
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if items && items.length === 0}
    <p class="hint">{t.media.empty}</p>
  {:else if items}
    <div class={['split', { open: chosen }]}>
      <ul>
        {#each shown as item (item.name)}
          <li data-media-item={item.name} class={{ current: item.name === open }}>
            {#if item.kind === 'image'}
              <button type="button" class="thumb" onclick={() => show(item)} aria-label={say(t.media.open, { name: item.label || item.name })} data-media-open={item.name}><img src={item.path} alt="" loading="lazy" /></button>
            {:else if item.kind === 'video'}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video src={item.path} preload="metadata" controls></video>
            {:else}
              <!-- Its kind, in letters; the name under it opens the same details, for the keyboard and screen readers. -->
              <button type="button" class="thumb file" onclick={() => show(item)} tabindex="-1" aria-hidden="true" data-media-open={item.name} data-kind={item.kind}>{badge(item.name)}</button>
            {/if}
            {#if item.kind === 'audio'}<audio src={item.path} preload="none" controls></audio>{/if}
            <button type="button" class="label" title={item.label} onclick={() => show(item)} data-media-name={item.name}>{item.label || item.name}</button>
            <small>{size(item.size)}{#if item.document && !item.document.published} · {t.documents.withdrawn}{/if}</small>
            {#if signedIn.staff}<button type="button" class="quiet" onclick={() => remove(item)}>{item.kind === 'image' ? t.media.remove : t.media.removeFile}</button>{/if}
          </li>
        {/each}
      </ul>
      {#if chosen}
        <aside class="details" aria-label={t.media.details} data-media-details={chosen.name}>
          <header>
            <h2>{t.media.details}</h2>
            <button type="button" class="quiet" onclick={() => (open = null)} aria-label={t.media.close}>✕</button>
          </header>
          {#if chosen.kind === 'image' && signedIn.staff}
            <div class="focus">
              <!-- A pointer chooses the point with a click; the keyboard with the arrows. -->
              <button type="button" class="pick" onclick={pick} onkeydown={nudge} aria-label={say(t.media.focusAt, focus)} data-media-focus-pick>
                <img class="big" src={chosen.path} alt={chosen.alt} />
                <span class="dot" style="left:{focus.x}%;top:{focus.y}%" aria-hidden="true"></span>
              </button>
              <small class="hint">{t.media.focusHint}</small>
              <div class="crops" aria-hidden="true">
                {#each ['wide', 'square', 'tall'] as shape (shape)}<img class={shape} src={chosen.path} alt="" style="object-position:{focus.x}% {focus.y}%" />{/each}
              </div>
              {#if canEditPicture(chosen.name)}
                <p class="row"><button type="button" onclick={() => (editing = chosen)} data-media-edit>{t.media.edit}</button></p>
              {/if}
              <p class="row">
                <button type="button" onclick={() => saveFocus(focus)} disabled={!focusChanged} data-media-focus-save>{t.media.focusSave}</button>
                {#if chosen.focus}<button type="button" class="quiet" onclick={() => saveFocus(null)} data-media-focus-reset>{t.media.focusReset}</button>{/if}
              </p>
            </div>
          {:else if chosen.kind === 'image'}
            <img class="big" src={chosen.path} alt={chosen.alt} />
          {:else if chosen.kind === 'video'}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video class="big" src={chosen.path} preload="metadata" controls></video>
          {:else if chosen.kind === 'audio'}
            <audio src={chosen.path} preload="none" controls></audio>
          {/if}
          {#if chosen.document}
            <DocumentDetails name={chosen.document.name} {categories} onchanged={documentChanged} />
          {:else if signedIn.staff}
            <form onsubmit={(e) => (e.preventDefault(), save())}>
              <label class="field">
                <span>{t.media.name}</span>
                <input type="text" maxlength="200" bind:value={label} required data-media-label />
                <small>{t.media.nameHint}</small>
              </label>
              {#if chosen.kind === 'image'}
                <label class="field">
                  <span>{t.media.alt}</span>
                  <textarea rows="3" maxlength="300" bind:value={alt} data-media-alt></textarea>
                  <small>{t.media.altHint}</small>
                </label>
              {/if}
              <p class="row">
                <button type="submit" class="primary" disabled={!changed || !label.trim()} data-media-save>{t.media.save}</button>
                {#if note}<span class="hint" role="status">{note}</span>{/if}
              </p>
            </form>
          {:else}
            <p class="title">{chosen.label || chosen.name}</p>
            {#if chosen.alt}<p class="hint">{chosen.alt}</p>{/if}
          {/if}
          <dl>
            <dt>{t.media.kind}</dt>
            <dd>{badge(chosen.name)}</dd>
            <dt>{t.media.fileSize}</dt>
            <dd>{size(chosen.size)}</dd>
            {#if chosen.width && chosen.height}
              <dt>{t.media.dimensions}</dt>
              <dd>{chosen.width} × {chosen.height} px</dd>
            {/if}
            {#if day(chosen.uploadedAt)}
              <dt>{t.media.uploaded}</dt>
              <dd>{day(chosen.uploadedAt)}</dd>
            {/if}
            <dt>{t.media.address}</dt>
            <dd class="address">
              <a href={chosen.path} target="_blank" rel="noopener" data-media-path>{chosen.path}</a>
              <button type="button" class="quiet" onclick={() => chosen && copy(chosen.path)} data-media-copy>{copied ? t.media.copied : t.media.copy}</button>
            </dd>
            <dt>{t.media.usedOn}</dt>
            <dd data-media-used>
              {#if usedBy === null}…{:else if usedBy.length === 0}<span class="hint">{t.media.unused}</span>{:else}<ul class="used">{#each usedBy as title, i (i)}<li>{title}</li>{/each}</ul>{/if}
            </dd>
          </dl>
          {#if signedIn.staff && editedFrom}
            <div class="replace" data-media-use-edited>
              <p class="hint">{say(t.media.useEditedHint, { places: editedFrom.places.join(', ') })}</p>
              <p class="row"><button type="button" onclick={() => editedFrom && chosen && replace(editedFrom.name, chosen.name)} disabled={replaceBusy}>{replaceBusy ? t.media.replaceWorking : t.media.useEdited}</button></p>
            </div>
          {/if}
          {#if signedIn.staff && usedBy?.length && !chosen.document}
            {#if !replacing}
              <p class="row"><button type="button" onclick={() => ((replacing = true), (replaceTo = null))} data-media-replace>{t.media.replace}</button></p>
            {:else}
              <section class="replace" aria-labelledby="media-replace-title" data-media-replace-panel>
                <h3 id="media-replace-title">{t.media.replaceTitle}</h3>
                <p class="hint">{t.media.replaceIntro}</p>
                {#if chosen.kind === 'image'}<p class="hint">{t.media.replaceWords}</p>{/if}
                <p class="row">
                  <button type="button" onclick={() => replaceInput?.click()} disabled={replaceBusy}>{t.media.replaceUpload}</button>
                  <input type="file" accept={chosen.kind === 'image' ? 'image/png,image/jpeg,image/gif,image/webp,image/avif' : ACCEPT_FILES} bind:this={replaceInput} onchange={uploadReplacement} hidden data-media-replace-file />
                </p>
                {#if others.length}
                  <p class="hint">{t.media.replaceChoose}</p>
                  <div class="others" role="group" aria-label={t.media.replaceChoose}>
                    {#each others as other (other.name)}
                      <button type="button" class="quiet" aria-pressed={replaceTo === other.name} onclick={() => (replaceTo = other.name)} title={other.label || other.name} data-media-replace-with={other.name}>
                        {#if other.kind === 'image'}<img src={other.path} alt="" loading="lazy" />{/if}
                        <span>{other.label || other.name}</span>
                      </button>
                    {/each}
                  </div>
                {:else}
                  <p class="hint">{t.media.replaceNone}</p>
                {/if}
                {#if replaceTo}<p class="title" role="status">{say(t.media.replaceWith, { name: nameOf(replaceTo) })}</p>{/if}
                <p class="row">
                  <button type="button" class="primary" onclick={() => chosen && replaceTo && replace(chosen.name, replaceTo)} disabled={!replaceTo || replaceBusy} data-media-replace-go>{replaceBusy ? t.media.replaceWorking : t.media.replaceConfirm}</button>
                  <button type="button" class="quiet" onclick={() => ((replacing = false), (replaceTo = null))} disabled={replaceBusy}>{t.media.replaceCancel}</button>
                </p>
              </section>
            {/if}
          {/if}
          {#if signedIn.staff}<button type="button" class="danger" onclick={() => chosen && remove(chosen)}>{chosen.kind === 'image' ? t.media.remove : t.media.removeFile}</button>{/if}
        </aside>
      {/if}
    </div>
  {/if}
  {#if editing}<PictureEditor src={editing.path} label={editing.label || editing.name} alt={editing.alt} onsaved={edited} onclose={() => (editing = null)} />{/if}
  {#if owner}<MediaStorage onmoved={() => attempt(api.media)} />{/if}
</section>

<style>
  header { display: flex; align-items: center; gap: var(--sp-4); margin-bottom: var(--sp-4); }
  h1 { margin: 0; font-size: var(--size-2xl); flex: 1; }
  .split { display: grid; gap: var(--sp-4); align-items: start; }
  .split.open { grid-template-columns: minmax(0, 1fr) 22rem; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: var(--sp-3); }
  li { display: grid; gap: var(--sp-1); padding: var(--sp-2); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  li.current { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary); }
  .thumb { display: block; width: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
  img, video, .file { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--shape-xs); background: var(--surface-container); }
  .file { display: grid; place-items: center; font-weight: 700; font-size: var(--size-xl); color: var(--on-surface-variant); }
  .thumb:focus-visible, .label:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  audio { width: 100%; }
  .kinds { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-bottom: var(--sp-4); }
  .kinds [aria-pressed='true'] { font-weight: 700; text-decoration: underline; }
  .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; padding: 0; border: 0; background: none; text-align: start; cursor: pointer; }
  .label:hover { color: var(--primary); text-decoration: underline; }
  .details { position: sticky; top: 0; display: grid; gap: var(--sp-3); padding: var(--sp-4); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .details header { margin: 0; }
  .details h2 { flex: 1; margin: 0; font-size: var(--size-l); }
  .details .big { aspect-ratio: auto; max-height: 16rem; object-fit: contain; }
  .details form { display: grid; }
  .details .title { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
  .row { display: flex; align-items: center; gap: var(--sp-2); margin: 0; }
  .describe { flex-wrap: wrap; margin-bottom: var(--sp-4); }
  .filter { margin-bottom: var(--sp-3); }
  .plan { display: grid; gap: var(--sp-2); margin-bottom: var(--sp-4); padding: var(--sp-4); border: 1px solid var(--primary); border-radius: var(--shape-sm); }
  .plan h2 { margin: 0; font-size: var(--size-l); }
  .plan ul { display: grid; grid-template-columns: 1fr; gap: var(--sp-1); }
  .plan li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--sp-2); padding: var(--sp-1) var(--sp-2); }
  .check { display: flex; align-items: center; gap: var(--sp-2); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-1) var(--sp-3); margin: 0; font-size: var(--size-m); }
  dt { color: var(--on-surface-variant); }
  dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .address { display: grid; justify-items: start; gap: 0.2rem; }
  .address a { max-width: 100%; color: var(--primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .address button { padding: 0.1rem 0; }
  .focus { display: grid; gap: var(--sp-2); }
  .pick { position: relative; display: block; padding: 0; border: 0; background: none; cursor: crosshair; line-height: 0; }
  .pick:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  .pick .big { width: 100%; height: auto; max-height: none; object-fit: fill; }
  .dot { position: absolute; width: 1.25rem; height: 1.25rem; margin: -0.625rem 0 0 -0.625rem; border: 2px solid var(--surface-lowest); border-radius: 50%; box-shadow: 0 0 0 2px var(--on-surface); pointer-events: none; }
  .crops { display: flex; gap: var(--sp-2); align-items: end; }
  .crops img { width: auto; height: 3.5rem; object-fit: cover; }
  .crops .wide { aspect-ratio: 2; }
  .crops .square { aspect-ratio: 1; }
  .crops .tall { aspect-ratio: 3 / 4; }
  .used { display: block; padding: 0; }
  .replace { display: grid; gap: var(--sp-2); padding: var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .replace h3 { margin: 0; font-size: var(--size-m); }
  .replace p { margin: 0; }
  .others { display: grid; grid-template-columns: repeat(auto-fill, minmax(5rem, 1fr)); gap: var(--sp-2); max-height: 16rem; overflow: auto; }
  .others button { display: grid; gap: 0.2rem; padding: var(--sp-1); min-width: 0; text-align: start; }
  .others img { aspect-ratio: 1; }
  .others span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--size-s); }
  .others [aria-pressed='true'] { outline: 2px solid var(--primary); outline-offset: 1px; font-weight: 700; }
  .used li { display: list-item; padding: 0; border: 0; background: none; list-style: disc inside; }
  @media (max-width: 900px) {
    .split.open { grid-template-columns: 1fr; }
    .details { position: static; order: -1; }
  }
</style>
