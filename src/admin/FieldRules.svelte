<script lang="ts">
/**
 * A field's rules, under it on the content type's screen (ADR 0109 d1): must
 * be filled in, the fewest and most, what a short text must be, no two
 * entries the same, and "shown only when". Only what the field's kind can
 * keep is offered.
 */
import { FIELD_FORMATS, type FieldFormat, MAX_GROUP_ITEMS, slugify, TEXT_LIMITS, type TypeField } from '../core/index.ts';
import { say, t } from './messages.ts';

let {
  field,
  siblings = [],
  inGroup = false,
  disabled = false,
  onchange,
}: {
  field: TypeField;
  /** The type's other fields: what "shown only when" may name. */
  siblings?: TypeField[];
  inGroup?: boolean;
  disabled?: boolean;
  onchange: (change: Partial<TypeField>) => void;
} = $props();

const counts = $derived(field.kind === 'text' || field.kind === 'longtext' || field.kind === 'number' || field.kind === 'group');
const top = $derived(field.kind === 'group' ? MAX_GROUP_ITEMS : field.kind === 'text' || field.kind === 'longtext' ? TEXT_LIMITS[field.kind] : undefined);
const minLabel = $derived(field.kind === 'number' ? t.ctypes.minNumber : field.kind === 'group' ? t.ctypes.minItems : t.ctypes.minText);
const maxLabel = $derived(field.kind === 'number' ? t.ctypes.maxNumber : field.kind === 'group' ? t.ctypes.maxItems : t.ctypes.maxText);
/** A field's key: kept once it is saved, made from its name as the site will make it before. */
const keyOf = (f: TypeField): string => f.key || slugify(f.label).replace(/-/g, '_').slice(0, 40);
/** The fields "shown only when" may name: a yes-or-no or a choice that is itself always shown. */
const switches = $derived(inGroup ? [] : siblings.filter((f) => keyOf(f) && f !== field && (f.kind === 'yesno' || f.kind === 'choice') && !f.when));
const on = $derived(switches.find((f) => keyOf(f) === field.when?.field));
/** The fields "not before" may name (ADR 0154 d8): another of the same kind, a number or a date. */
const earlier = $derived(inGroup || (field.kind !== 'number' && field.kind !== 'date') ? [] : siblings.filter((f) => keyOf(f) && f !== field && f.kind === field.kind && keyOf(f) !== keyOf(field)));
const before = $derived(earlier.find((f) => keyOf(f) === field.notBefore));
const valuesOf = (f: TypeField | undefined): { value: string; label: string }[] =>
  !f ? [] : f.kind === 'yesno' ? [{ value: 'yes', label: t.ctypes.yes }, { value: 'no', label: t.ctypes.no }] : (f.options ?? []).map((o) => ({ value: o, label: o }));
/** Some rule is set: the rules are shown open, and named in the summary. */
const set = $derived(field.required === true || field.min !== undefined || field.max !== undefined || !!field.format || field.unique === true || !!field.when || !!field.notBefore);
const summary = $derived(
  [field.required && t.ctypes.required, field.format && t.ctypes.formats[field.format], field.unique && t.ctypes.unique, before && say(t.ctypes.notBeforeShort, { field: before.label }), field.when && on && `${say(t.ctypes.whenOn, { field: on.label })} ${field.when.is === 'yes' ? t.ctypes.yes : field.when.is === 'no' ? t.ctypes.no : field.when.is}`]
    .filter(Boolean)
    .join(' · '),
);
/** A number box as typed: a number, or nothing. */
const number = (e: Event): number | undefined => {
  const n = (e.currentTarget as HTMLInputElement).valueAsNumber;
  return Number.isFinite(n) ? n : undefined;
};
</script>

<!-- Folded until a rule is set, so a type with many fields stays short to read. -->
<details class="rules" open={set} data-field-rules>
  <summary>{t.ctypes.rules}{#if set}: {summary}{/if}</summary>
  <label class="check"><input type="checkbox" checked={field.required === true} {disabled} onchange={(e) => onchange({ required: e.currentTarget.checked ? true : undefined })} data-rule-required /><span>{t.ctypes.required}</span></label>
  {#if counts}
    <div class="pair">
      <label><span>{minLabel}</span><input type="number" min={field.kind === 'number' ? undefined : 0} max={top} step={field.kind === 'number' ? 'any' : 1} value={field.min ?? ''} {disabled} onchange={(e) => onchange({ min: number(e) })} data-rule-min /></label>
      <label><span>{maxLabel}</span><input type="number" min={field.kind === 'number' ? undefined : 1} max={top} step={field.kind === 'number' ? 'any' : 1} value={field.max ?? ''} {disabled} onchange={(e) => onchange({ max: number(e) })} data-rule-max /></label>
    </div>
  {/if}
  {#if field.kind === 'text'}
    <label><span>{t.ctypes.format}</span>
      <select value={field.format ?? ''} {disabled} onchange={(e) => onchange({ format: (e.currentTarget.value || undefined) as FieldFormat | undefined })} data-rule-format>
        <option value="">{t.ctypes.formats.any}</option>
        {#each FIELD_FORMATS as format (format)}<option value={format}>{t.ctypes.formats[format]}</option>{/each}
      </select>
    </label>
  {/if}
  {#if !inGroup && (field.kind === 'text' || field.kind === 'number')}
    <label class="check"><input type="checkbox" checked={field.unique === true} {disabled} onchange={(e) => onchange({ unique: e.currentTarget.checked ? true : undefined })} data-rule-unique /><span>{t.ctypes.unique}</span></label>
  {/if}
  {#if earlier.length}
    <label><span>{field.kind === 'date' ? t.ctypes.notBeforeDate : t.ctypes.notBeforeNumber}</span>
      <select value={before ? keyOf(before) : ''} {disabled} onchange={(e) => onchange({ notBefore: e.currentTarget.value || undefined })} data-rule-not-before>
        <option value="">{t.ctypes.notBeforeNone}</option>
        {#each earlier as one (keyOf(one))}<option value={keyOf(one)}>{one.label}</option>{/each}
      </select>
    </label>
  {/if}
  {#if switches.length}
    <div class="pair">
      <label><span>{t.ctypes.when}</span>
        <select value={on ? keyOf(on) : ''} {disabled} onchange={(e) => {
          const next = switches.find((f) => keyOf(f) === e.currentTarget.value);
          onchange({ when: next ? { field: keyOf(next), is: valuesOf(next)[0]?.value ?? '' } : undefined });
        }} data-rule-when>
          <option value="">{t.ctypes.whenAlways}</option>
          {#each switches as one (keyOf(one))}<option value={keyOf(one)}>{say(t.ctypes.whenOn, { field: one.label })}</option>{/each}
        </select>
      </label>
      {#if on}
        <label><span>&nbsp;</span>
          <select value={field.when?.is ?? ''} {disabled} onchange={(e) => onchange({ when: { field: keyOf(on), is: e.currentTarget.value } })} data-rule-when-is>
            {#each valuesOf(on) as one (one.value)}<option value={one.value}>{one.label}</option>{/each}
          </select>
        </label>
      {/if}
    </div>
  {/if}
</details>

<style>
  .rules { min-width: 0; margin: var(--sp-1) 0 0; }
  .rules[open] { display: grid; gap: var(--sp-2); }
  .rules summary { cursor: pointer; font-size: var(--size-m); color: var(--on-surface-variant); }
  .rules label { display: block; margin: 0; }
  .rules label span { display: block; font-size: var(--size-m); color: var(--on-surface-variant); margin-bottom: 0.2rem; }
  .rules .check { display: flex; align-items: center; gap: var(--sp-2); }
  .rules .check span { display: inline; margin: 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); }
  .pair input, .pair select, .rules select { width: 100%; }
</style>
