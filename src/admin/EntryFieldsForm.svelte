<script lang="ts">
/** The form for what an entry's content type asks for besides the usual (ADR 0010, ADR 0052): one input for each field, by its kind. */
import { type ContentType, fieldApplies, type FieldIssue, type FileValue, type ImageValue, type LinkValue, MAX_GROUP_ITEMS, MAX_LINKED, TEXT_LIMITS, type TypeField } from '../core/index.ts';
import type { PostInfo } from './api.ts';
import FileField from './FileField.svelte';
import ImageField from './ImageField.svelte';
import LinkedField from './LinkedField.svelte';
import { say, t } from './messages.ts';
import Self from './EntryFieldsForm.svelte';

let {
  type,
  values,
  onchange,
  types = [],
  entries = {},
  own = '',
  issues = [],
  prefix = '',
}: {
  type: ContentType;
  values: Record<string, unknown>;
  onchange: (values: Record<string, unknown>) => void;
  /** The site's types, for the ones a link field leads to. */
  types?: ContentType[];
  /** Each type's entries, by the type's name: what a link field offers. */
  entries?: Record<string, PostInfo[]>;
  /** The address of the entry being edited. */
  own?: string;
  /** What its fields break of their rules (ADR 0109 d1), each shown under its field. */
  issues?: FieldIssue[];
  /** Inside a repeating group's item: where its issues are, `dates.2.`. */
  prefix?: string;
} = $props();

// A field shown only when another holds a value is out of the way until it does (ADR 0109 d1).
const plain = $derived(type.fields.filter((f) => !f.trait && fieldApplies(type, f, values)));
const brought = $derived(type.fields.filter((f) => f.trait && fieldApplies(type, f, values)));
/** What the admin says of a broken rule, in its own words. */
const issueText = (issue: FieldIssue): string => {
  const w = t.ctypes.issue;
  if (issue.rule === 'required') return w.required;
  if (issue.rule === 'unique') return w.unique;
  if (issue.rule === 'notBefore') return say(w.notBefore, { field: String(issue.limit) });
  if (issue.rule === 'format') return w.formats[String(issue.limit)] ?? issue.message;
  const n = String(issue.limit);
  if (issue.counts === 'items') return say(issue.rule === 'min' ? w.minItems : w.maxItems, { n });
  if (issue.counts === 'value') return say(issue.rule === 'min' ? w.minValue : w.maxValue, { n });
  return say(issue.rule === 'min' ? w.minCharacters : w.maxCharacters, { n });
};
const issuesOf = (key: string): FieldIssue[] => issues.filter((i) => i.path === `${prefix}${key}`);
/** A repeating group's items as they stand. */
const items = (key: string): Record<string, unknown>[] => (Array.isArray(values[key]) ? (values[key] as Record<string, unknown>[]) : []);
const moveItem = (key: string, from: number, to: number): void => {
  const list = [...items(key)];
  const [one] = list.splice(from, 1);
  if (one) list.splice(to, 0, one);
  set(key, list);
};
const set = (key: string, value: unknown): void => onchange({ ...values, [key]: value });
const text = (key: string): string => (typeof values[key] === 'string' ? (values[key] as string) : '');
const link = (key: string): LinkValue => ({ label: '', href: '', ...((values[key] as LinkValue | null) ?? {}) });
const slugs = (key: string): string[] => (Array.isArray(values[key]) ? (values[key] as string[]) : []);
const yesno = (key: string): string => (values[key] === true ? 'yes' : values[key] === false ? 'no' : '');
</script>

{#snippet one(field: TypeField)}
  <div class="field" class:required={field.required} class:wrong={issuesOf(field.key).length > 0} data-entry-field={field.key}>
    {#if field.kind === 'group'}
      <!-- A repeating group (ADR 0109 d2): its items one under another, each with its own fields. -->
      <fieldset class="group" data-entry-group={field.key}>
        <legend>{field.label}</legend>
        {#each items(field.key) as item, i (i)}
          <div class="item" data-entry-group-item>
            <p class="item-head">
              <span>{say(t.ctypes.item, { n: i + 1 })}</span>
              <button type="button" class="quiet" disabled={i === 0} onclick={() => moveItem(field.key, i, i - 1)} aria-label={t.ctypes.itemUp} title={t.ctypes.itemUp}>↑</button>
              <button type="button" class="quiet" disabled={i === items(field.key).length - 1} onclick={() => moveItem(field.key, i, i + 1)} aria-label={t.ctypes.itemDown} title={t.ctypes.itemDown}>↓</button>
              <button type="button" class="quiet" onclick={() => set(field.key, items(field.key).filter((_, j) => j !== i))} data-entry-group-remove>{t.ctypes.removeItem}</button>
            </p>
            <Self type={{ ...type, fields: field.fields ?? [] }} values={item} {issues} prefix={`${prefix}${field.key}.${i}.`} onchange={(next) => set(field.key, items(field.key).map((old, j) => (j === i ? next : old)))} />
          </div>
        {/each}
        {#if items(field.key).length < (field.max ?? MAX_GROUP_ITEMS)}
          <button type="button" onclick={() => set(field.key, [...items(field.key), {}])} data-entry-group-add>+ {t.ctypes.addItem}</button>
        {/if}
      </fieldset>
    {:else if field.kind === 'image'}
      <ImageField label={field.label} value={(values[field.key] as ImageValue | null) ?? null} onchange={(image) => set(field.key, image.src ? image : null)} />
    {:else if field.kind === 'file'}
      <FileField label={field.label} accept="document" value={(values[field.key] as FileValue | null) ?? null} onchange={(file) => set(field.key, file)} />
    {:else if field.kind === 'entries'}
      <LinkedField
        label={field.label}
        type={types.find((one) => one.id === field.to)}
        entries={entries[field.to ?? ''] ?? []}
        value={slugs(field.key)}
        max={field.many ? MAX_LINKED : 1}
        own={field.to === type.id ? own : ''}
        onchange={(next) => set(field.key, next)}
      />
    {:else if field.kind === 'link'}
      <fieldset>
        <legend>{field.label}</legend>
        <label><span>{t.inspector.linkLabel}</span><input type="text" maxlength="80" value={link(field.key).label} oninput={(e) => set(field.key, { ...link(field.key), label: e.currentTarget.value })} /></label>
        <label><span>{t.inspector.linkHref}</span><input type="text" value={link(field.key).href} placeholder="https://… /contact/" onchange={(e) => set(field.key, { ...link(field.key), href: e.currentTarget.value.trim() })} /></label>
        <label class="check"><input type="checkbox" checked={link(field.key).nofollow === true} onchange={(e) => set(field.key, { ...link(field.key), nofollow: e.currentTarget.checked ? true : undefined })} data-link-nofollow /><span>{t.format.linkNofollow}</span></label>
      </fieldset>
    {:else}
      <label>
        <span>{field.label}</span>
        {#if field.kind === 'longtext'}
          <textarea rows="3" maxlength={field.max ?? TEXT_LIMITS.longtext} value={text(field.key)} onchange={(e) => set(field.key, e.currentTarget.value)}></textarea>
        {:else if field.kind === 'date'}
          <input type="date" value={text(field.key)} onchange={(e) => set(field.key, e.currentTarget.value)} />
        {:else if field.kind === 'number'}
          <input type="text" inputmode="decimal" value={typeof values[field.key] === 'number' || typeof values[field.key] === 'string' ? String(values[field.key]) : ''} onchange={(e) => set(field.key, e.currentTarget.value)} />
        {:else if field.kind === 'yesno'}
          <select value={yesno(field.key)} onchange={(e) => set(field.key, e.currentTarget.value === 'yes' ? true : e.currentTarget.value === 'no' ? false : null)}>
            <option value="">{t.ctypes.unset}</option>
            <option value="yes">{t.ctypes.yes}</option>
            <option value="no">{t.ctypes.no}</option>
          </select>
        {:else if field.kind === 'choice'}
          <select value={text(field.key)} onchange={(e) => set(field.key, e.currentTarget.value)}>
            <option value="">{t.ctypes.unset}</option>
            {#each field.options ?? [] as option (option)}<option value={option}>{option}</option>{/each}
          </select>
        {:else}
          <input type={field.format === 'email' ? 'email' : field.format === 'url' ? 'url' : field.format === 'phone' ? 'tel' : 'text'} maxlength={field.max ?? TEXT_LIMITS.text} value={text(field.key)} onchange={(e) => set(field.key, e.currentTarget.value)} />
        {/if}
      </label>
    {/if}
    {#each issuesOf(field.key) as issue (issue.rule)}<p class="issue" role="alert" data-field-issue={issue.rule}>{issueText(issue)}</p>{/each}
  </div>
{/snippet}

{#each plain as field (field.key)}{@render one(field)}{/each}
{#if brought.length}
  <!-- What an extension's trait adds, in a section named by the type (ADR 0089 d2). -->
  <fieldset class="trait" data-trait-fields>
    <legend>{type.singular}</legend>
    {#each brought as field (field.key)}{@render one(field)}{/each}
  </fieldset>
{/if}

<style>
  .trait { min-width: 0; border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); padding: var(--sp-2); margin: var(--sp-3) 0; display: grid; gap: var(--sp-1); }
  .trait legend { font-weight: 600; font-size: var(--size-m); padding: 0 var(--sp-1); }
  .check { display: flex; align-items: center; gap: var(--sp-2); }
  .group { min-width: 0; border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); padding: var(--sp-2); display: grid; gap: var(--sp-2); }
  .group legend { font-weight: 600; font-size: var(--size-m); padding: 0 var(--sp-1); }
  .item { border-left: 2px solid var(--outline-variant); padding-left: var(--sp-2); }
  .item-head { display: flex; align-items: center; gap: var(--sp-1); margin: 0 0 var(--sp-1); font-size: var(--size-m); color: var(--on-surface-variant); }
  .item-head span { flex: 1; }
  .required > label > span::after, .required > fieldset > legend::after { content: ' *'; color: var(--error); }
  .wrong :global(input), .wrong :global(textarea), .wrong :global(select) { border-color: var(--error); }
  .issue { margin: 0.2rem 0 0; color: var(--error); font-size: var(--size-m); }
</style>
