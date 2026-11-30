<script module lang="ts">
/** A type to name: its key (an extension's trait, or `products`), and the names typed. */
export interface Naming {
  key: string;
  name: string;
  singular: string;
}
</script>

<script lang="ts">
/**
 * The step before something that brings content types is turned on (ADR 0089
 * d1): one name for each type, filled with the one proposed, and the address
 * it gets. Nothing is made until the owner confirms. Used for an extension's
 * types and for the shop's products.
 */
import { slugify } from '../core/index.ts';
import { t } from './messages.ts';

let {
  heading,
  hint,
  confirm,
  types,
  onconfirm,
  oncancel,
}: {
  heading: string;
  hint: string;
  confirm: string;
  /** The types to name, as proposed; copied, so typing changes nothing until confirmed. */
  types: Naming[];
  onconfirm: (types: Naming[]) => void;
  oncancel: () => void;
} = $props();

// svelte-ignore state_referenced_locally
let typed = $state(types.map((type) => ({ ...type })));
</script>

<form class="naming" data-name-types onsubmit={(e) => { e.preventDefault(); onconfirm(typed.map((type) => ({ ...type }))); }}>
  <strong>{heading}</strong>
  <p class="hint">{hint}</p>
  {#each typed as type (type.key)}
    <div class="type" data-name-type={type.key}>
      <label class="field"><span>{t.ctypes.name}</span><input type="text" maxlength="60" bind:value={type.name} required data-name-type-name /></label>
      <label class="field"><span>{t.ctypes.singular}</span><input type="text" maxlength="60" bind:value={type.singular} data-name-type-singular /></label>
      <small>/{slugify(type.name) || '…'}/</small>
    </div>
  {/each}
  <div class="actions">
    <button type="submit" class="primary" disabled={typed.some((type) => !slugify(type.name))} data-name-types-confirm>{confirm}</button>
    <button type="button" class="quiet" onclick={oncancel}>{t.app.cancel}</button>
  </div>
</form>

<style>
  .naming { flex: 1 0 100%; order: 2; display: grid; gap: var(--sp-2); padding: var(--sp-3) 0 0; border-top: 1px solid var(--outline-variant); }
  .hint { margin: 0; color: var(--on-surface-variant); }
  .type { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); align-items: end; }
  .type small { grid-column: 1 / -1; color: var(--on-surface-variant); }
  .actions { display: flex; gap: var(--sp-2); }
</style>
