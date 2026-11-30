<script lang="ts">
/**
 * The extensions (ADR 0026), for the owner: what is installed, turned on or
 * off, removed; a new one installed from its file, after the owner has seen
 * what it asks for and accepted that very file. Above them, the parts of
 * Uhlaka (ADR 0076 d6): the shop and visitor accounts, our own code shipped
 * with the program, turned on and off here as an extension is.
 *
 * Nothing is used from here (ADR 0089 d2): each extension says where it
 * shows, each place a link to it, and its screens are drawn there.
 */
import { api, type ExtensionInfo, type ExtensionOffer } from './api.ts';
import ExtensionOfferBox from './ExtensionOffer.svelte';
import { adminLanguage, say, t } from './messages.ts';
import { slugify } from '../core/index.ts';
import type { ViewPlace } from '../view/index.ts';

let { extensions, shop, onchange, onplace, onparts, onsettings }: { extensions: ExtensionInfo[]; shop: boolean; onchange: (next: ExtensionInfo[]) => void; /** Opens the place where one of its screens is drawn. */ onplace: (place: ViewPlace, name: string, screen: string) => void; onparts: () => void; onsettings: () => void } = $props();

const word = (extension: ExtensionInfo, text: string): string => extension.messages[adminLanguage()]?.[text] || extension.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;
/** What an extension adds where it is not a screen: in the editor, on an order, in Add a block. */
const elsewhere = (extension: ExtensionInfo): string[] => [
  ...extension.actions.filter((a) => a.on).map((a) => say(a.on === 'block' ? t.ext.inEditorBlock : a.on === 'page' ? t.ext.inEditorPage : t.ext.onOrder, { action: word(extension, a.label) })),
  ...(extension.blocks ?? []).map((b) => say(t.ext.addBlock, { group: t.blockGroups[b.group] ?? b.group, block: word(extension, b.label) })),
];

/** Whether visitor accounts are on, read once the screen opens. */
let accounts = $state<boolean | null>(null);
$effect(() => {
  void api.visitors().then((shown) => (accounts = shown.settings.on), () => (accounts = null));
});

async function part(work: () => Promise<unknown>): Promise<void> {
  problem = '';
  try {
    await work();
    onparts();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

let problem = $state('');
let file = $state.raw<File | null>(null);
let offer = $state.raw<ExtensionOffer | null>(null);
/** Removing asks once more, on the same button. */
let removing = $state('');

async function attempt(work: () => Promise<{ extensions: ExtensionInfo[] }>): Promise<void> {
  problem = '';
  try {
    onchange((await work()).extensions);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

async function choose(chosen: File | undefined): Promise<void> {
  problem = '';
  offer = null;
  file = chosen ?? null;
  if (!chosen) return;
  try {
    offer = (await api.offerExtension(chosen)).offer;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

async function accept(): Promise<void> {
  if (!file || !offer) return;
  const [sent, sha, name] = [file, offer.sha256, offer.manifest.name];
  await attempt(() => api.installExtension(sent, sha));
  if (!problem) {
    file = null;
    offer = null;
    // Installed off because it brings types: the step that names them comes at once (ADR 0089 d1).
    const installed = extensions.find((e) => e.name === name);
    if (installed && !installed.enabled && installed.unnamed?.length) nameTypes(installed);
  }
}

/**
 * The step before an extension that brings types is turned on (ADR 0089 d1):
 * a name for each type the site lacks, filled with the one it proposes.
 * Nothing is made until the owner confirms.
 */
let naming = $state<{ extension: string; types: { trait: string; name: string; singular: string }[] } | null>(null);
function nameTypes(extension: ExtensionInfo): void {
  naming = { extension: extension.name, types: (extension.unnamed ?? []).map((type) => ({ trait: type.trait, name: word(extension, type.name), singular: word(extension, type.singular) })) };
}
function turn(extension: ExtensionInfo, on: boolean, box: HTMLInputElement): void {
  if (on && extension.unnamed?.length) {
    box.checked = false;
    nameTypes(extension);
    return;
  }
  void attempt(() => api.enableExtension(extension.name, on));
}
async function confirmNames(): Promise<void> {
  if (!naming) return;
  const { extension, types } = naming;
  await attempt(() => api.enableExtension(extension, true, Object.fromEntries(types.map((type) => [type.trait, { name: type.name, singular: type.singular }]))));
  if (!problem) {
    naming = null;
    // The new types join the side menu.
    onparts();
  }
}
</script>

<section class="screen" data-list="extensions">
  <h1>{t.ext.heading}</h1>
  <p class="hint">{t.ext.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}

  <h2>{t.ext.parts}</h2>
  <p class="hint">{t.ext.partsIntro}</p>
  <ul class="cards" data-list="parts">
    <li data-part="shop">
      <div class="who"><strong>{t.ext.partShop}</strong><p>{t.ext.partShopHint}</p></div>
      <label class="check">
        <input type="checkbox" checked={shop} onchange={(e) => part(() => api.setShop({ on: e.currentTarget.checked }))} data-part-on />
        <span>{shop ? t.ext.on : t.ext.off}</span>
      </label>
      {#if shop}<button type="button" class="quiet" onclick={onsettings} data-part-settings>{t.ext.partSettings}</button>{/if}
    </li>
    {#if accounts !== null}
      <li data-part="visitors">
        <div class="who"><strong>{t.ext.partVisitors}</strong><p>{t.ext.partVisitorsHint}</p></div>
        <label class="check">
          <input type="checkbox" checked={accounts} onchange={(e) => part(async () => { accounts = (await api.setVisitors({ on: e.currentTarget.checked })).settings.on; })} data-part-on />
          <span>{accounts ? t.ext.on : t.ext.off}</span>
        </label>
        {#if accounts}<button type="button" class="quiet" onclick={onsettings} data-part-settings>{t.ext.partSettings}</button>{/if}
      </li>
    {/if}
  </ul>

  <h2>{t.ext.installed}</h2>
  {#if extensions.length === 0}
    <p data-no-extensions>{t.ext.none}</p>
  {:else}
    <ul class="cards">
      {#each extensions as extension (extension.name)}
        <li data-extension={extension.name}>
          <div class="who">
            <strong>{extension.displayName}</strong>
            <small>{extension.version}{extension.publisher ? ` · ${say(t.ext.by, { publisher: extension.publisher })}` : ''}</small>
            {#if extension.description}<p>{extension.description}</p>{/if}
          </div>
          <label class="check">
            <input type="checkbox" checked={extension.enabled} onchange={(e) => turn(extension, e.currentTarget.checked, e.currentTarget)} data-extension-on />
            <span>{extension.enabled ? t.ext.on : t.ext.off}</span>
          </label>
          {#if naming?.extension === extension.name}
            <form class="naming" data-name-types onsubmit={(e) => { e.preventDefault(); void confirmNames(); }}>
              <strong>{say(t.ext.nameTypes, { extension: extension.displayName })}</strong>
              <p class="hint">{t.ext.nameTypesHint}</p>
              {#each naming.types as type (type.trait)}
                <div class="type" data-name-type={type.trait}>
                  <label class="field"><span>{t.ctypes.name}</span><input type="text" maxlength="60" bind:value={type.name} required data-name-type-name /></label>
                  <label class="field"><span>{t.ctypes.singular}</span><input type="text" maxlength="60" bind:value={type.singular} data-name-type-singular /></label>
                  <small>/{slugify(type.name) || '…'}/</small>
                </div>
              {/each}
              <div class="actions">
                <button type="submit" class="primary" disabled={naming.types.some((type) => !slugify(type.name))} data-name-types-confirm>{t.ext.nameTypesConfirm}</button>
                <button type="button" class="quiet" onclick={() => (naming = null)}>{t.app.cancel}</button>
              </div>
            </form>
          {/if}
          {#if extension.enabled}
            {@const others = elsewhere(extension)}
            <div class="where" data-extension-where>
              <strong>{t.ext.where}</strong>
              {#if !(extension.views ?? []).length && !others.length}
                <p class="hint">{t.ext.whereNothing}</p>
              {:else}
                <ul>
                  {#each extension.views ?? [] as screen (screen.id)}
                    {#if screen.place}
                      {@const place = screen.place}
                      <li><button type="button" class="link" onclick={() => onplace(place, extension.name, screen.id)} data-extension-place={screen.id}>{say(t.ext.placed, { place: t.ext.places[place] ?? place, title: word(extension, screen.title) })} ↗</button></li>
                    {/if}
                  {/each}
                  {#each others as line (line)}<li>{line}</li>{/each}
                </ul>
              {/if}
            </div>
          {/if}
          {#if removing === extension.name}
            <button type="button" class="quiet bad" onclick={() => attempt(() => api.uninstallExtension(extension.name))} data-extension-remove-sure>{t.ext.removeSure}</button>
          {:else}
            <button type="button" class="quiet" onclick={() => (removing = extension.name)} data-extension-remove>{t.ext.remove}</button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <h2>{t.ext.install}</h2>
  <label class="field">
    <span>{t.ext.file}</span>
    <input type="file" accept=".uhlaka-extension,.thecms-extension,application/json" onchange={(e) => choose(e.currentTarget.files?.[0])} data-extension-file />
  </label>
  {#if offer}
    <ExtensionOfferBox {offer} onaccept={accept} oncancel={() => ((offer = null), (file = null))} />
  {/if}
</section>

<style>
  h1 { margin: 0 0 var(--sp-2); font-size: var(--size-2xl); }
  h2 { margin: var(--sp-8) 0 var(--sp-2); font-size: var(--size-l); }
  .cards { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-2); max-width: 46rem; }
  .cards > li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); padding: var(--sp-3) var(--sp-4); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .who { flex: 1 1 16rem; }
  .who p { margin: 0.2rem 0 0; color: var(--on-surface-variant); }
  .who small { margin-inline-start: var(--sp-2); color: var(--on-surface-variant); }
  .field { display: grid; gap: var(--sp-1); max-width: 46rem; }
  .where { flex: 1 0 100%; order: 3; }
  .where ul { list-style: none; margin: var(--sp-1) 0 0; padding: 0; display: grid; gap: 0.2rem; }
  .where .hint { margin: var(--sp-1) 0 0; color: var(--on-surface-variant); }
  .naming { flex: 1 0 100%; order: 2; display: grid; gap: var(--sp-2); padding: var(--sp-3) 0 0; border-top: 1px solid var(--outline-variant); }
  .naming .hint { margin: 0; color: var(--on-surface-variant); }
  .naming .type { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); align-items: end; }
  .naming .type small { grid-column: 1 / -1; color: var(--on-surface-variant); }
  .naming .actions { display: flex; gap: var(--sp-2); }
  .link { background: none; border: 0; padding: 0; color: var(--primary); cursor: pointer; font: inherit; text-align: start; }
  .link:hover { text-decoration: underline; }
</style>
