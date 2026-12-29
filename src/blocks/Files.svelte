<script lang="ts">
/**
 * Documents to read or download (ADR 0047), each with its kind in letters: a
 * PDF opens, the others are saved. Either the files chosen one by one, or a
 * whole category of the library (ADR 0169 d9), filled when the page is drawn
 * (`fillDocuments`): every row is in the page, so a short list needs nothing
 * more. Past {@link DOCUMENT_PAGE}, the site's script adds a search by title,
 * an order and pages; without it the whole list is there.
 */
import type { Block, FilesContent } from '../core/index.ts';
import { DOCUMENT_PAGE } from '../core/index.ts';
import { getLists, isEditing, marker } from './editing.ts';
import { dateText, wordsFor } from './words.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as FilesContent);
const editing = isEditing();
const mark = marker();
const { language } = getLists();
const words = wordsFor(language);
/** The file's kind as its address ends: PDF, DOCX. Nothing for an address that does not say. */
const kind = (src: string): string => /\.([a-z0-9]{2,4})$/i.exec(src.split(/[?#]/)[0] ?? '')?.[1]?.toUpperCase() ?? '';
const whole = $derived(!!c.category);
const listed = $derived(c.listed ?? []);
/** Long enough for a search and pages; never while editing, where every row is shown. */
const long = $derived(!editing && listed.length > DOCUMENT_PAGE);
const sort = $derived(c.sort || 'title');
/** A title as the search compares it: lower case, without accents, so "lista" finds "Listă". */
const plain = (title: string): string => title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const orders = $derived([
  ['title', words.documentsByTitle],
  ['title-desc', words.documentsByTitleDesc],
  ['date', words.documentsOldest],
  ['date-desc', words.documentsNewest],
] as const);
</script>

{#if c.title || editing}<h2 data-edit={mark('title')}>{c.title}</h2>{/if}
{#if c.intro || editing}<p class="lead" data-edit={mark('intro')} data-multiline={mark('1')}>{c.intro}</p>{/if}
{#if whole}
  {#if listed.length}
    <div class="documents" data-documents={long ? String(DOCUMENT_PAGE) : undefined} data-count={long ? words.documentsCount : undefined}>
      {#if long}
        <div class="documents-tools" hidden>
          <label><span>{words.documentsSearch}</span><input type="search" data-documents-search /></label>
          <label><span>{words.documentsSort}</span><select data-documents-sort>{#each orders as [value, label] (value)}<option {value} selected={value === sort}>{label}</option>{/each}</select></label>
        </div>
      {/if}
      <ul class="files">
        {#each listed as one (one.href)}
          <li data-title={long ? plain(one.title) : undefined} data-at={long ? one.at : undefined}>
            <a href={one.href}><span>{one.title}</span><small class="file-kind">{one.ext.toUpperCase()}</small></a>
            <p><time datetime={one.at.slice(0, 10)}>{dateText(one.at.slice(0, 10), language)}</time></p>
          </li>
        {/each}
      </ul>
      {#if long}
        <p class="documents-none" hidden data-documents-none>{words.documentsNone}</p>
        <p class="documents-pages" hidden data-documents-pages>
          <button type="button" class="button quiet" data-documents-previous>{words.previousEntry}</button>
          <span aria-live="polite" data-documents-shown></span>
          <button type="button" class="button quiet" data-documents-next>{words.nextEntry}</button>
        </p>
      {/if}
    </div>
  {:else}
    <p class="documents-none">{words.documentsEmpty}</p>
  {/if}
{:else if c.items.some((item) => item.file)}
  <ul class="files">
    {#each c.items as item, i}
      {#if item.file}
        <li>
          <a href={item.file.src}><span data-edit={mark(`items.${i}.file.label`)}>{item.file.label || kind(item.file.src) || item.file.src}</span>{#if kind(item.file.src)}<small class="file-kind">{kind(item.file.src)}</small>{/if}</a>
          {#if item.text || editing}<p data-edit={mark(`items.${i}.text`)} data-multiline={mark('1')}>{item.text}</p>{/if}
        </li>
      {/if}
    {/each}
  </ul>
{:else if editing}
  <div class="cms-empty" data-empty={c.waiting ? 'filesWaiting' : 'files'}></div>
{/if}
