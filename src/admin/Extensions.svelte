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
import { api, type CatalogItem, type ExtensionInfo, type ExtensionOffer, type TrustedKeyInfo } from './api.ts';
import ExtensionOfferBox from './ExtensionOffer.svelte';
import { adminLanguage, say, t } from './messages.ts';
import TypeNaming, { type Naming } from './TypeNaming.svelte';
import type { ViewPlace } from '../view/index.ts';

let { extensions, shop, onchange, onplace, onparts, onsettings }: { extensions: ExtensionInfo[]; shop: boolean; onchange: (next: ExtensionInfo[]) => void; /** Opens the place where one of its screens is drawn. */ onplace: (place: ViewPlace, name: string, screen: string) => void; onparts: () => void; onsettings: () => void } = $props();

const word = (extension: ExtensionInfo, text: string): string => extension.messages[adminLanguage()]?.[text] || extension.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;
/** What an extension adds where it is not a screen: in the editor, on an order, in Add a block. */
const elsewhere = (extension: ExtensionInfo): string[] => [
  ...extension.actions.filter((a) => a.on).map((a) => say(a.on === 'block' ? t.ext.inEditorBlock : a.on === 'page' ? t.ext.inEditorPage : a.on === 'media' ? t.ext.inMedia : t.ext.onOrder, { action: word(extension, a.label) })),
  ...(extension.blocks ?? []).map((b) => say(t.ext.addBlock, { group: t.blockGroups[b.group] ?? b.group, block: word(extension, b.label) })),
  // A section of My account, on the site (ADR 0089 d6).
  ...(extension.account ? [say(t.ext.inAccount, { title: word(extension, extension.account) })] : []),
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

/**
 * The list of extensions (ADR 0096 d3): what it offers, installed or updated
 * by the owner after the same offer as a file's. `undefined` while it is read,
 * null when it cannot be reached.
 */
let catalog = $state.raw<CatalogItem[] | null | undefined>(undefined);
/**
 * The one whose offer is shown, with the offer: from the list, or the newer
 * version of the statistics the program carries (ADR 0062 d8).
 */
let listed = $state.raw<{ name: string; offer: ExtensionOffer; shipped?: boolean } | null>(null);
/** The newer statistics the program carries, offered when an older one is installed. */
let shipped = $state.raw<ExtensionOffer | null>(null);
const readShipped = (): Promise<void> => api.stats().then((read) => void (shipped = read.installed ? read.offer : null), () => void (shipped = null));
/** The keys the owner trusted (ADR 0096 d2). */
let keys = $state.raw<TrustedKeyInfo[]>([]);
$effect(() => {
  void api.extensionCatalog().then((read) => (catalog = read.catalog), () => (catalog = null));
  void api.extensionKeys().then((read) => (keys = read.keys), () => (keys = []));
});
// Read again whenever what is installed changes: an older statistics installed from a file is offered the newer one.
$effect(() => {
  void extensions;
  void readShipped();
});
/** Whether dotted version `a` comes after `b` (pre-releases are not told apart: extensions have none). */
const after = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split('-')[0]!.split('.').map((n) => Number(n) || 0));
  for (let i = 0; i < 3; i++) if ((x![i] ?? 0) !== (y![i] ?? 0)) return (x![i] ?? 0) > (y![i] ?? 0);
  return false;
};
/**
 * The newer version of an installed extension, offered on its own card: the
 * one the program carries, or the list's, whichever is newer.
 */
function updateFor(extension: ExtensionInfo): { version: string; item?: CatalogItem; offer?: ExtensionOffer } | null {
  const item = catalog?.find((i) => i.name === extension.name && i.newer && !i.outside);
  const own = shipped?.manifest.name === extension.name ? shipped : null;
  if (own && !(item && after(item.version, own.manifest.version))) return { version: own.manifest.version, offer: own };
  return item ? { version: item.version, item } : null;
}
function getUpdate(extension: ExtensionInfo, update: NonNullable<ReturnType<typeof updateFor>>): void {
  if (update.item) void fromList(update.item);
  else if (update.offer) {
    problem = '';
    listed = { name: extension.name, offer: update.offer, shipped: true };
  }
}
async function fromList(item: CatalogItem): Promise<void> {
  problem = '';
  listed = null;
  try {
    listed = { name: item.name, offer: (await api.offerFromCatalog(item.name)).offer };
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
async function acceptListed(): Promise<void> {
  if (!listed) return;
  const { name, offer: shown, shipped: carried } = listed;
  problem = '';
  try {
    if (carried) {
      const done = await api.installStats(shown.sha256);
      onchange(done.extensions);
      shipped = done.installed ? done.offer : null;
      catalog = (await api.extensionCatalog()).catalog;
    } else {
      const done = await api.installFromCatalog(name, shown.sha256);
      onchange(done.extensions);
      catalog = done.catalog;
    }
    listed = null;
    keys = (await api.extensionKeys()).keys;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
async function removeKey(key: TrustedKeyInfo): Promise<void> {
  problem = '';
  try {
    keys = (await api.removeExtensionKey(key.publicKey)).keys;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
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
    void api.extensionKeys().then((read) => (keys = read.keys), () => {});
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
/** The shop's products, named before it is turned on when it would make their type (ADR 0089 d1). */
let namingShop = $state<Naming[] | null>(null);
async function turnShop(on: boolean, box: HTMLInputElement): Promise<void> {
  if (on) {
    box.checked = false;
    try {
      const { products } = await api.shop();
      if (products) {
        namingShop = [{ key: 'products', ...products }];
        return;
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      return;
    }
  }
  await part(() => api.setShop({ on }));
}
async function confirmShop(types: Naming[]): Promise<void> {
  const [named] = types;
  await part(() => api.setShop({ on: true, ...(named ? { products: { name: named.name, singular: named.singular } } : {}) }));
  if (!problem) namingShop = null;
}

let naming = $state<{ extension: string; types: Naming[] } | null>(null);
function nameTypes(extension: ExtensionInfo): void {
  naming = { extension: extension.name, types: (extension.unnamed ?? []).map((type) => ({ key: type.trait, name: word(extension, type.name), singular: word(extension, type.singular) })) };
}
function turn(extension: ExtensionInfo, on: boolean, box: HTMLInputElement): void {
  if (on && extension.unnamed?.length) {
    box.checked = false;
    nameTypes(extension);
    return;
  }
  void attempt(() => api.enableExtension(extension.name, on));
}
async function confirmNames(types: Naming[]): Promise<void> {
  if (!naming) return;
  const { extension } = naming;
  await attempt(() => api.enableExtension(extension, true, Object.fromEntries(types.map((type) => [type.key, { name: type.name, singular: type.singular }]))));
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
        <input type="checkbox" checked={shop} onchange={(e) => turnShop(e.currentTarget.checked, e.currentTarget)} data-part-on />
        <span>{shop ? t.ext.on : t.ext.off}</span>
      </label>
      {#if shop}<button type="button" class="quiet" onclick={onsettings} data-part-settings>{t.ext.partSettings}</button>{/if}
      {#if namingShop}
        <TypeNaming heading={t.shop.nameProducts} hint={t.shop.nameProductsHint} confirm={t.shop.nameProductsConfirm} types={namingShop} onconfirm={(types) => void confirmShop(types)} oncancel={() => (namingShop = null)} />
      {/if}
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
          {const update = $derived(updateFor(extension))}
          <div class="who">
            <strong>{extension.displayName}</strong>
            <small>{extension.version}{extension.publisher ? ` · ${say(t.ext.by, { publisher: extension.publisher })}` : ''}</small>
            {#if extension.description}<p>{extension.description}</p>{/if}
            {#if update}
              <p data-extension-newer><strong>{say(update.offer ? t.ext.newerCarried : t.ext.newerOut, { version: update.version })}</strong></p>
              {#if update.item?.changes.length}
                <details>
                  <summary>{t.ext.changes}</summary>
                  {#each update.item.changes as change (change.version)}<p class="change"><strong>{change.version}</strong> {change.notes}</p>{/each}
                </details>
              {/if}
            {/if}
          </div>
          {#if update && listed?.name !== extension.name}
            <button type="button" class="primary" onclick={() => getUpdate(extension, update)} data-extension-update>{say(t.ext.update, { version: update.version })}</button>
          {/if}
          <label class="check">
            <input type="checkbox" checked={extension.enabled} disabled={!!extension.outside} onchange={(e) => turn(extension, e.currentTarget.checked, e.currentTarget)} data-extension-on />
            <span>{extension.enabled ? t.ext.on : t.ext.off}</span>
          </label>
          {#if extension.outside}<p class="outside" data-extension-outside>{say(t.ext.outside, { why: extension.outside })}</p>{/if}
          {#if extension.stopped && !extension.enabled}<p class="outside" role="status" data-extension-stopped>{say(t.ext.stopped, { count: extension.stopped.crashes, reason: extension.stopped.reason, date: new Date(extension.stopped.at).toLocaleString() })}</p>{/if}
          {#if naming?.extension === extension.name}
            <TypeNaming
              heading={say(t.ext.nameTypes, { extension: extension.displayName })}
              hint={t.ext.nameTypesHint}
              confirm={t.ext.nameTypesConfirm}
              types={naming.types}
              onconfirm={(types) => void confirmNames(types)}
              oncancel={() => (naming = null)}
            />
          {/if}
          {#if listed?.name === extension.name}
            <div class="offered"><ExtensionOfferBox offer={listed.offer} onaccept={acceptListed} oncancel={() => (listed = null)} /></div>
          {/if}
          {#if extension.enabled}
            {const others = $derived(elsewhere(extension))}
            <div class="where" data-extension-where>
              <strong>{t.ext.where}</strong>
              {#if !(extension.views ?? []).length && !others.length}
                <p class="hint">{t.ext.whereNothing}</p>
              {:else}
                <ul>
                  {#each extension.views ?? [] as screen (screen.id)}
                    {#if screen.place}
                      {const place = $derived(screen.place)}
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

  {#if catalog !== undefined}
    <h2>{t.ext.available}</h2>
    {#if catalog === null}
      <p class="hint" data-catalog-off>{t.ext.availableOff}</p>
    {:else}
      <p class="hint">{t.ext.availableIntro}</p>
      <ul class="cards" data-list="catalog">
        {#each catalog as item (item.name)}
          <li data-catalog={item.name}>
            <div class="who">
              <strong>{item.displayName}</strong>
              <small>{item.installed ? say(t.ext.installedVersion, { version: item.installed }) : item.version}</small>
              {#if item.description}<p>{item.description}</p>{/if}
              {#if item.newer}<p data-catalog-newer><strong>{say(t.ext.newerOut, { version: item.version })}</strong> {t.ext.updateAbove}</p>{/if}
              {#if !item.installed && item.changes.length}
                <details>
                  <summary>{t.ext.changes}</summary>
                  {#each item.changes as change (change.version)}<p class="change"><strong>{change.version}</strong> {change.notes}</p>{/each}
                </details>
              {/if}
              {#if item.outside && !item.installed}<p class="outside">{say(t.ext.notForThis, { why: item.outside })}</p>{/if}
            </div>
            {#if !item.outside && !item.installed}
              <button type="button" onclick={() => fromList(item)} data-catalog-get>{say(t.ext.installVersion, { version: item.version })}</button>
            {/if}
            {#if listed?.name === item.name && !item.installed}
              <div class="offered"><ExtensionOfferBox offer={listed.offer} onaccept={acceptListed} oncancel={() => (listed = null)} /></div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  <h2>{t.ext.fromFile}</h2>
  <p class="hint">{t.ext.fromFileHint}</p>
  <label class="field">
    <span>{t.ext.file}</span>
    <input type="file" accept=".uhlaka-extension,.thecms-extension,application/json" onchange={(e) => choose(e.currentTarget.files?.[0])} data-extension-file />
  </label>
  {#if offer}
    <ExtensionOfferBox {offer} onaccept={accept} oncancel={() => ((offer = null), (file = null))} />
  {/if}

  {#if keys.length}
    <h2>{t.ext.keys}</h2>
    <p class="hint">{t.ext.keysIntro}</p>
    <ul class="cards" data-list="keys">
      {#each keys as key (key.publicKey)}
        <li data-key={key.key}>
          <div class="who"><span>{say(t.ext.keyOf, { publisher: key.publisher, key: key.key, fingerprint: key.fingerprint })}</span></div>
          <button type="button" class="quiet" onclick={() => removeKey(key)} data-key-remove>{t.ext.keyRemove}</button>
        </li>
      {/each}
    </ul>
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
  .outside { flex: 1 0 100%; margin: 0; color: var(--error); }
  .offered { flex: 1 0 100%; }
  .change { margin: var(--sp-1) 0 0; white-space: pre-line; }
  .link { background: none; border: 0; padding: 0; color: var(--primary); cursor: pointer; font: inherit; text-align: start; }
  .link:hover { text-decoration: underline; }
</style>
