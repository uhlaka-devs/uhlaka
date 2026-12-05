<script lang="ts">
/**
 * A section shown as a pop-up (ADR 0107 d4): where, when, how often and how
 * it looks, each from a closed list. Kept on the section, so it is published
 * with it and has its versions.
 */
import { type Layout, NEW_POPUP, type Popup, POPUP_LOOK, POPUP_OFTEN, POPUP_WHEN, POPUP_WHERE } from '../core/index.ts';
import { layoutName } from './layouts.ts';
import { say, t } from './messages.ts';

let {
  popup,
  name,
  layouts,
  pages,
  onchange,
}: {
  popup: Popup | undefined;
  /** The section's title, to say how a button names it. */
  name: string;
  layouts: readonly Layout[];
  /** The site's pages in its main language. */
  pages: { slug: string; title: string }[];
  onchange: (popup: Popup | undefined) => void;
} = $props();

const set = (patch: Partial<Popup>): void => {
  const next: Popup = { ...(popup ?? NEW_POPUP), ...patch };
  if (next.where !== 'layout') delete next.layout;
  else next.layout ??= layouts[0]?.id;
  if (next.where !== 'pages') delete next.pages;
  else next.pages ??= [];
  onchange(next);
};
const toggle = (slug: string, on: boolean): void => {
  const chosen = new Set(popup?.pages ?? []);
  if (on) chosen.add(slug);
  else chosen.delete(slug);
  set({ pages: pages.map((p) => p.slug).filter((s) => chosen.has(s)) });
};
</script>

<fieldset class="popup" data-popup-panel>
  <legend>{t.sections.popup}</legend>
  <label class="check">
    <input type="checkbox" checked={!!popup} onchange={(e) => onchange(e.currentTarget.checked ? { ...NEW_POPUP } : undefined)} data-popup-on />
    <span>{t.sections.popupShow}</span>
  </label>
  {#if popup}
    <label class="field">
      <span>{t.sections.popupWhere}</span>
      <select value={popup.where} onchange={(e) => set({ where: e.currentTarget.value as Popup['where'] })} data-popup-where>
        {#each POPUP_WHERE as one (one)}<option value={one}>{t.sections.where[one]}</option>{/each}
      </select>
    </label>
    {#if popup.where === 'layout'}
      <label class="field">
        <span>{t.sections.popupLayout}</span>
        <select value={popup.layout ?? ''} onchange={(e) => set({ layout: e.currentTarget.value })} data-popup-layout>
          {#each layouts as layout (layout.id)}<option value={layout.id}>{layoutName(layout)}</option>{/each}
        </select>
      </label>
    {:else if popup.where === 'pages'}
      <div class="field">
        <span>{t.sections.popupPages}</span>
        <ul class="pages" data-popup-pages>
          {#each pages as page (page.slug)}
            <li><label class="check"><input type="checkbox" checked={popup.pages?.includes(page.slug)} onchange={(e) => toggle(page.slug, e.currentTarget.checked)} data-popup-page={page.slug} /><span>{page.title}</span></label></li>
          {/each}
        </ul>
      </div>
    {/if}
    <label class="field">
      <span>{t.sections.popupWhen}</span>
      <select value={popup.when} onchange={(e) => set({ when: e.currentTarget.value as Popup['when'] })} data-popup-when>
        {#each POPUP_WHEN as one (one)}<option value={one}>{t.sections.when[one]}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span>{t.sections.popupOften}</span>
      <select value={popup.often} onchange={(e) => set({ often: e.currentTarget.value as Popup['often'] })} data-popup-often>
        {#each POPUP_OFTEN as one (one)}<option value={one}>{t.sections.often[one]}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span>{t.sections.popupLook}</span>
      <select value={popup.look} onchange={(e) => set({ look: e.currentTarget.value as Popup['look'] })} data-popup-look>
        {#each POPUP_LOOK as one (one)}<option value={one}>{t.sections.look[one]}</option>{/each}
      </select>
    </label>
    <small>{say(t.sections.popupButton, { name })}</small>
  {/if}
  <small>{t.sections.popupHint}</small>
</fieldset>

<style>
  fieldset { border: 0; padding: 0; margin: var(--sp-3) 0 0; display: grid; gap: var(--sp-2); }
  legend { font-weight: 600; padding: 0; margin-bottom: var(--sp-1); }
  .check { display: flex; align-items: center; gap: var(--sp-2); }
  .pages { list-style: none; margin: 0; padding: 0; max-height: 12rem; overflow: auto; display: grid; gap: var(--sp-1); }
</style>
