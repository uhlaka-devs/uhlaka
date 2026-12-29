<script lang="ts">
/** A form for one block's content, generated from the fields its type declares. */
import { cleanListWhere, type Field, type FileValue, type ImageValue, type MomentValue, SITE_ICONS, type TableValue, type TypeField } from '../core/index.ts';
import ListFilter from './ListFilter.svelte';
import FileField from './FileField.svelte';
import Self from './Fields.svelte';
import ImageField from './ImageField.svelte';
import PosterFromVideo from './PosterFromVideo.svelte';
import TableField from './TableField.svelte';
import { say, t } from './messages.ts';
import { api, type DocumentCategory } from './api.ts';
import { categoryTree, indented } from './documentTree.ts';
import { getPath } from './paths.ts';

let {
  fields,
  content,
  prefix = '',
  sources = [],
  parts = [],
  sections = [],
  forms = [],
  blocks = [],
  onform,
  onchange,
}: {
  fields: Record<string, Field>;
  content: unknown;
  prefix?: string;
  /** The content types a block can list, with their fields: what a list keeps and orders by (ADR 0109 d3). */ sources?: { id: string; name: string; fields?: TypeField[] }[];
  /** The parts of an entry a type's page can show. */ parts?: { id: string; name: string }[];
  /** The sections a block can show (ADR 0033). */ sections?: { slug: string; title: string }[];
  /** The forms a block can show (ADR 0049), and how to open one on its screen. */ forms?: { name: string; title: string }[];
  /** The blocks the extensions that are on add (ADR 0062 d6), as `<extension>/<block>`. */ blocks?: { id: string; label: string }[];
  onform?: (name: string) => void;
  onchange: (path: string, value: unknown) => void;
} = $props();

const at = (name: string): string => (prefix ? `${prefix}.${name}` : name);
const text = (name: string): string => (getPath(content, name) as string | undefined) ?? '';
const part = (name: string, key: string): string => ((getPath(content, name) as Record<string, string> | null)?.[key] ?? '') as string;
/** A link field as it stands, its choice for search engines with it (ADR 0058 d6). */
const linkAt = (name: string): { label: string; href: string; nofollow?: true | undefined } => {
  const value = getPath(content, name) as { label?: string; href?: string; nofollow?: true } | null | undefined;
  return { label: value?.label ?? '', href: value?.href ?? '', ...(value?.nofollow ? { nofollow: true as const } : {}) };
};
const list = (name: string): Record<string, unknown>[] => (getPath(content, name) as Record<string, unknown>[] | undefined) ?? [];
/** A moment as the browser's date-and-time box shows it: in the author's own hours (ADR 0107 d2). */
const local = (value: MomentValue | null | undefined): string => {
  if (!value?.at) return '';
  const at = new Date(value.at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
};
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** What the author typed, as the instant it means, with the zone it was meant in. */
const moment = (typed: string): MomentValue | null => (typed && Number.isFinite(new Date(typed).getTime()) ? { at: new Date(typed).toISOString(), zone } : null);
/** The library's categories, for a block that may show one whole (ADR 0169 d9): asked for only by such a block. */
let categories = $state.raw<DocumentCategory[] | null>(null);
$effect(() => {
  if (categories === null && Object.values(fields).some((field) => field.kind === 'category')) {
    api.documents().then(
      (got) => (categories = got.categories),
      () => (categories = []),
    );
  }
});
/** A Documents block shows a category or the files chosen: only the fields of the one it shows (ADR 0169 d9). */
const shown = (name: string): boolean => {
  if (!('category' in fields)) return true;
  const whole = text('category') !== '';
  return name === 'items' ? !whole : name === 'below' || name === 'sort' ? whole : true;
};
const input = (e: Event): string => (e.currentTarget as HTMLInputElement | HTMLTextAreaElement).value;
</script>

{#each Object.entries(fields).filter(([name]) => !(('where' in fields) && (name === 'order' || name === 'desc')) && shown(name)) as [name, field] (name)}
  <div class="field">
    {#if name === 'where' && field.kind === 'list' && 'order' in fields}
      <!-- Kept and ordered by a field of the listed type (ADR 0109 d3), in one place. -->
      <ListFilter
        fields={sources.find((one) => one.id === text('source'))?.fields ?? []}
        where={cleanListWhere(getPath(content, 'where'))}
        order={text('order')}
        desc={getPath(content, 'desc') === true}
        onchange={(next) => {
          onchange(at('where'), next.where);
          onchange(at('order'), next.order);
          onchange(at('desc'), next.desc);
        }}
      />
    {:else}
    {#if field.kind === 'text'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        {#if field.code}
          <textarea class="code-input" rows="10" spellcheck="false" autocapitalize="off" maxlength={field.max} value={text(name)} oninput={(e) => onchange(at(name), input(e))} data-field-code></textarea>
        {:else if field.multiline}
          <textarea rows="3" maxlength={field.max} value={text(name)} oninput={(e) => onchange(at(name), input(e))}></textarea>
        {:else}
          <input type="text" maxlength={field.max} value={text(name)} oninput={(e) => onchange(at(name), input(e))} />
        {/if}
      </label>
    {:else if field.kind === 'source'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-source>
          {#each sources as source}<option value={source.id}>{source.name}</option>{/each}
          {#if !sources.some((s) => s.id === text(name))}<option value={text(name)}>{text(name)}</option>{/if}
        </select>
      </label>
    {:else if field.kind === 'section'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-section>
          <option value="">{t.sections.pick}</option>
          {#each sections as section (section.slug)}<option value={section.slug}>{section.title}</option>{/each}
        </select>
      </label>
    {:else if field.kind === 'category'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-category>
          <option value="">{t.documents.chosen}</option>
          {#each categoryTree(categories ?? []) as one (one.category.id)}<option value={one.category.id}>{indented(one)}</option>{/each}
          {#if text(name) && categories && !categories.some((c) => c.id === text(name))}<option value={text(name)}>{t.documents.noCategory}</option>{/if}
        </select>
      </label>
      {#if text(name)}<p class="hint">{t.documents.listHint}</p>{:else if categories && !categories.length}<p class="hint">{t.documents.noCategories}</p>{/if}
    {:else if field.kind === 'form'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-form>
          {#each forms as form (form.name)}<option value={form.name}>{form.title}</option>{/each}
          {#if !forms.some((f) => f.name === text(name))}<option value={text(name)}>{t.forms.missing}</option>{/if}
        </select>
      </label>
      {#if onform && forms.some((f) => f.name === text(name))}
        <button type="button" class="quiet" onclick={() => onform(text(name))} data-open-form>{t.forms.open}</button>
      {/if}
    {:else if field.kind === 'extension'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-extension>
          {#each blocks as one (one.id)}<option value={one.id}>{one.label}</option>{/each}
          {#if !blocks.some((b) => b.id === text(name))}<option value={text(name)}>{t.ext.blockMissing}</option>{/if}
        </select>
      </label>
    {:else if field.kind === 'part'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-part>
          {#each parts as part}<option value={part.id}>{part.name}</option>{/each}
          {#if !parts.some((p) => p.id === text(name))}<option value={text(name)}>{text(name)}</option>{/if}
        </select>
      </label>
    {:else if field.kind === 'number'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <input type="number" min={field.min} max={field.max} value={getPath(content, name) as number} onchange={(e) => onchange(at(name), Number(e.currentTarget.value))} />
      </label>
    {:else if field.kind === 'check'}
      <label class="check">
        <input type="checkbox" checked={getPath(content, name) === true} onchange={(e) => onchange(at(name), e.currentTarget.checked)} data-field-check={name} />
        <span>{t.fields[name] ?? name}</span>
      </label>
    {:else if field.kind === 'choice' && name === 'icon'}
      <fieldset class="icons" data-field-icons>
        <legend>{t.fields[name] ?? name}</legend>
        {#each Object.entries(SITE_ICONS) as [icon, drawing] (icon)}
          <label class={['icon', { on: text(name) === icon }]} title={t.icons[icon] ?? icon}>
            <input type="radio" name={at(name)} value={icon} checked={text(name) === icon} onchange={() => onchange(at(name), icon)} aria-label={t.icons[icon] ?? icon} data-icon={icon} />
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html drawing}</svg>
          </label>
        {/each}
      </fieldset>
    {:else if field.kind === 'choice'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <select value={text(name)} onchange={(e) => onchange(at(name), e.currentTarget.value)} data-field-choice={name}>
          {#each field.options as option (option)}<option value={option}>{t.choices[name]?.[option] ?? option}</option>{/each}
        </select>
      </label>
    {:else if field.kind === 'waiting'}
      {#if getPath(content, name)}<p class="hint" data-waiting>{t.fields.waiting}</p>{/if}
    {:else if field.kind === 'moment'}
      <label>
        <span>{t.fields[name] ?? name}</span>
        <input type="datetime-local" value={local(getPath(content, name) as MomentValue | null)} onchange={(e) => onchange(at(name), moment(e.currentTarget.value))} data-field-moment={name} />
      </label>
      <p class="hint">{say(t.moment.zone, { zone })}</p>
    {:else if field.kind === 'richtext'}
      <p class="hint">{t.inspector.onPage}</p>
    {:else if field.kind === 'image'}
      <ImageField label={t.fields[name] ?? name} value={(getPath(content, name) as ImageValue | null | undefined) ?? null} onchange={(value) => onchange(at(name), value)} />
      <!-- A video's poster from the video itself (ADR 0154 d7), for one the site keeps. -->
      {#if name === 'poster' && /^\/media\//.test(part('video', 'src'))}
        <PosterFromVideo src={part('video', 'src')} title={text('title')} onchange={(value) => onchange(at(name), value)} />
      {/if}
    {:else if field.kind === 'file'}
      <FileField label={t.fields[name] ?? name} accept={field.accept} value={(getPath(content, name) as FileValue | null | undefined) ?? null} onchange={(value) => onchange(at(name), value)} />
    {:else if field.kind === 'table'}
      <TableField label={t.fields[name] ?? name} value={(getPath(content, name) as TableValue | null | undefined) ?? null} onchange={(value) => onchange(at(name), value)} />
    {:else if field.kind === 'link'}
      <fieldset>
        <legend>{t.fields[name] ?? name}</legend>
        <label><span>{t.inspector.linkLabel}</span>
          <input type="text" value={part(name, 'label')} oninput={(e) => onchange(at(name), { ...linkAt(name), label: input(e) })} />
        </label>
        <label><span>{t.inspector.linkHref}</span>
          <input type="text" list="popup-links" value={part(name, 'href')} oninput={(e) => onchange(at(name), { ...linkAt(name), href: input(e) })} />
        </label>
        <label class="check"><input type="checkbox" checked={linkAt(name).nofollow === true} onchange={(e) => onchange(at(name), { ...linkAt(name), nofollow: e.currentTarget.checked ? true : undefined })} data-link-nofollow />
          <span>{t.format.linkNofollow}</span>
        </label>
      </fieldset>
    {:else if field.kind === 'list'}
      <fieldset>
        <legend>{t.fields[name] ?? name}</legend>
        {#each list(name) as item, i}
          <div class="item">
            <Self fields={field.item} content={item} prefix={at(`${name}.${i}`)} {onchange} />
            <button type="button" class="quiet" onclick={() => onchange(at(name), list(name).filter((_, j) => j !== i))}>{t.inspector.remove}</button>
          </div>
        {/each}
        {#if list(name).length < field.max}
          <button type="button" onclick={() => onchange(at(name), [...list(name), {}])}>{t.inspector.add}</button>
        {/if}
      </fieldset>
    {/if}
    {/if}
  </div>
{/each}

<style>
  .check { display: flex; align-items: center; gap: var(--sp-2); }
  .check span { margin: 0; }
  .icons { display: grid; grid-template-columns: repeat(auto-fill, minmax(2.25rem, 1fr)); gap: var(--sp-1); }
  .icons legend { grid-column: 1 / -1; }
  .icon { display: grid; place-items: center; height: 2.25rem; border: 1px solid var(--outline-variant); border-radius: var(--shape-s, 6px); cursor: pointer; }
  .icon.on { border-color: var(--primary); background: var(--secondary-container); color: var(--on-secondary-container); }
  .icon input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .icon:has(input:focus-visible) { outline: 2px solid var(--primary); outline-offset: 1px; }
  .code-input { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: var(--size-m); white-space: pre; overflow-x: auto; tab-size: 2; }
</style>
