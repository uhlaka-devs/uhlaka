<script lang="ts">
/**
 * "Only entries where" and "Ordered by" (ADR 0109 d3), for the block that
 * lists entries and for a type's own list: the type's fields that a list can
 * keep or order by, the comparisons each kind offers, and a value as that
 * kind is written (a choice from its list, yes or no, a day, a number).
 */
import { FILTER_KINDS, type ListWhere, type ListWhereOp, MAX_LIST_WHERE, ORDER_KINDS, TODAY, type TypeField, whereOpsFor } from '../core/index.ts';
import { t } from './messages.ts';

let {
  fields,
  where,
  order,
  desc,
  onchange,
}: {
  /** The listed type's fields. */
  fields: TypeField[];
  where: ListWhere[];
  /** The field's key; '' for the type's own order. */
  order: string;
  desc: boolean;
  onchange: (next: { where: ListWhere[]; order: string; desc: boolean }) => void;
} = $props();

const keepable = $derived(fields.filter((f) => FILTER_KINDS.includes(f.kind)));
const orderable = $derived(fields.filter((f) => ORDER_KINDS.includes(f.kind)));
const fieldOf = (key: string): TypeField | undefined => fields.find((f) => f.key === key);
const send = (change: Partial<{ where: ListWhere[]; order: string; desc: boolean }>): void => onchange({ where, order, desc, ...change });
const patch = (i: number, change: Partial<ListWhere>): void => send({ where: where.map((w, j) => (j === i ? { ...w, ...change } : w)) });
/** A condition on another field starts with that field's first comparison and an empty value. */
const pick = (i: number, key: string): void => {
  const field = fieldOf(key);
  if (field) patch(i, { field: key, op: whereOpsFor(field.kind)[0] as ListWhereOp, value: field.kind === 'yesno' ? 'yes' : field.kind === 'choice' ? (field.options?.[0] ?? '') : '' });
};
</script>

<fieldset class="filter" data-list-filter>
  <legend>{t.ctypes.listWhere}</legend>
  {#if !keepable.length}
    <p class="hint">{t.ctypes.listWhereNone}</p>
  {:else}
    {#each where as one, i (i)}
      {const field = $derived(fieldOf(one.field))}
      <div class="condition" data-list-where>
        <select value={one.field} onchange={(e) => pick(i, e.currentTarget.value)} aria-label={t.ctypes.fieldLabel} data-list-where-field>
          {#if !field}<option value={one.field}>{one.field}</option>{/if}
          {#each keepable as f (f.key)}<option value={f.key}>{f.label}</option>{/each}
        </select>
        <select value={one.op} onchange={(e) => patch(i, { op: e.currentTarget.value as ListWhereOp })} aria-label={t.ctypes.listWhere} data-list-where-op>
          {#each field ? whereOpsFor(field.kind) : [one.op] as op (op)}<option value={op}>{t.ctypes.ops[op]}</option>{/each}
        </select>
        {#if one.op !== 'set' && one.op !== 'empty'}
          {#if field?.kind === 'yesno'}
            <select value={one.value} aria-label={field?.label ?? one.field} onchange={(e) => patch(i, { value: e.currentTarget.value })} data-list-where-value>
              <option value="yes">{t.ctypes.yes}</option><option value="no">{t.ctypes.no}</option>
            </select>
          {:else if field?.kind === 'choice'}
            <select value={one.value} aria-label={field?.label ?? one.field} onchange={(e) => patch(i, { value: e.currentTarget.value })} data-list-where-value>
              {#each field.options ?? [] as option (option)}<option value={option}>{option}</option>{/each}
            </select>
          {:else}
            {#if one.value !== TODAY}<input type={field?.kind === 'date' ? 'date' : field?.kind === 'number' ? 'number' : 'text'} step="any" value={one.value} aria-label={field?.label ?? one.field} onchange={(e) => patch(i, { value: e.currentTarget.value })} data-list-where-value />{/if}
            <!-- "Today" (ADR 0109 d3, amended): the day the list is drawn, so "from today" keeps only what is to come. -->
            {#if field?.kind === 'date'}<label class="check"><input type="checkbox" checked={one.value === TODAY} onchange={(e) => patch(i, { value: e.currentTarget.checked ? TODAY : '' })} data-list-where-today /> <span>{t.ctypes.listToday}</span></label>{/if}
          {/if}
        {/if}
        <button type="button" class="quiet" onclick={() => send({ where: where.filter((_, j) => j !== i) })} aria-label={t.inspector.remove} title={t.inspector.remove}>✕</button>
      </div>
    {/each}
    {#if where.length < MAX_LIST_WHERE}
      <button type="button" onclick={() => {
        const first = keepable[0] as TypeField;
        send({ where: [...where, { field: first.key, op: whereOpsFor(first.kind)[0] as ListWhereOp, value: first.kind === 'yesno' ? 'yes' : first.kind === 'choice' ? (first.options?.[0] ?? '') : '' }] });
      }} data-list-where-add>+ {t.ctypes.listWhereAdd}</button>
    {/if}
  {/if}
</fieldset>
{#if orderable.length}
  <label class="order">
    <span>{t.ctypes.listOrder}</span>
    <select value={order} onchange={(e) => send({ order: e.currentTarget.value })} data-list-order>
      <option value="">{t.ctypes.listOrderOwn}</option>
      {#each orderable as f (f.key)}<option value={f.key}>{f.label}</option>{/each}
    </select>
  </label>
  {#if order}
    <label class="check"><input type="checkbox" checked={desc} onchange={(e) => send({ desc: e.currentTarget.checked })} data-list-desc /><span>{t.ctypes.listDesc}</span></label>
  {/if}
{/if}

<style>
  .filter { min-width: 0; border: 0; padding: 0; margin: 0 0 var(--sp-2); display: grid; gap: var(--sp-1); }
  .filter legend { font-size: var(--size-m); color: var(--on-surface-variant); padding: 0; margin-bottom: 0.2rem; }
  .condition { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: var(--sp-1); align-items: center; }
  .condition select, .condition input { width: 100%; min-width: 0; }
  .order { display: block; margin-bottom: var(--sp-2); }
  .order span { display: block; font-size: var(--size-m); color: var(--on-surface-variant); margin-bottom: 0.2rem; }
  .order select { width: 100%; }
  .check { display: flex; align-items: center; gap: var(--sp-2); }
</style>
