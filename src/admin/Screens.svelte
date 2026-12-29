<script lang="ts">
/**
 * The admin's screens other than the builder: what the side menu opens, under
 * the notes that hold for every screen (a second factor to set up, the top bar
 * of a site of files, a closed site, a proposal being worked in).
 */
import { type ContentType, type Layout, type Site, READY_LAYOUTS, SECTION_KIND, SITE_PAGE_KIND, languageOf, slugify } from '../core/index.ts';
import type { Kind, PostInfo, State, UploadStatus } from './api.ts';
import type { UploadRecord } from '../site/upload.ts';
import { findView, type ViewPlace } from '../view/index.ts';
import Backups from './Backups.svelte';
import ClosedSite from './ClosedSite.svelte';
import Comments from './Comments.svelte';
import ContentList from './ContentList.svelte';
import ContentTypes from './ContentTypes.svelte';
import Coupons from './Coupons.svelte';
import ExportScreen from './ExportScreen.svelte';
import Extensions from './Extensions.svelte';
import ExtensionScreen from './ExtensionScreen.svelte';
import Forms from './Forms.svelte';
import GiftCards from './GiftCards.svelte';
import Icon from './Icon.svelte';
import ImportScreen from './ImportScreen.svelte';
import Layouts from './Layouts.svelte';
import MediaLibrary from './MediaLibrary.svelte';
import Messages from './Messages.svelte';
import { say, t } from './messages.ts';
import NotesScreen from './NotesScreen.svelte';
import Orders from './Orders.svelte';
import People from './People.svelte';
import Profile from './Profile.svelte';
import Proposals from './Proposals.svelte';
import ReadySites from './ReadySites.svelte';
import Reviews from './Reviews.svelte';
import Sections from './Sections.svelte';
import Security from './Security.svelte';
import SeoTable from './SeoTable.svelte';
import ShopReviews from './ShopReviews.svelte';
import SiteCheck from './SiteCheck.svelte';
import type { DesignPart } from './siteStyleEdit.ts';
import SitePanel from './SitePanel.svelte';
import StaticHost from './StaticHost.svelte';
import Stats from './Stats.svelte';
import Trash from './Trash.svelte';
import UploadBar from './UploadBar.svelte';
import type { TypeAsked, View } from './views.ts';

let {
  site = $bindable(),
  view = $bindable(),
  adding = $bindable(),
  design = $bindable(),
  uploadDone = $bindable(),
  owner,
  staff,
  proposal,
  types,
  upload,
  typeAsked,
  formAsked,
  edit,
  createPage,
  translatePage,
  duplicatePage,
  takeProducts,
  reload,
  editSite,
  downloadLanguage,
  setAdminLanguage,
  openExtensionView,
  onplace,
  saveLayouts,
  saveTypes,
  openTemplates,
  followUpload,
  editAt,
  openFromCheck,
  takeLists,
  rereadAll,
  openAtNotes,
  uploadNow,
  previewProposal,
  finishProposal,
}: {
  site: State;
  view: View;
  /** The list whose "New" form is open, by kind ('' for none). */
  adding: string;
  design: '' | DesignPart;
  uploadDone: UploadRecord | null;
  owner: boolean;
  staff: boolean;
  proposal: State['proposal'];
  types: ContentType[];
  upload: UploadStatus | null;
  /** The type the Content types screen opens on. */
  typeAsked: TypeAsked;
  /** The form the Forms screen opens on (ADR 0049). */
  formAsked: string;
  edit: (slug: string, next: Kind) => Promise<void>;
  createPage: (title: string, newKind: Kind, layout?: string, start?: string, only?: string) => Promise<void>;
  translatePage: (slug: string, language: string, of?: Kind) => Promise<void>;
  duplicatePage: (slug: string, of: Kind) => Promise<void>;
  takeProducts: (of: string, path: string) => Promise<void>;
  reload: () => Promise<void>;
  editSite: (next: Site) => void;
  downloadLanguage: (language: string) => Promise<boolean>;
  setAdminLanguage: (adminLanguage: string) => Promise<void>;
  openExtensionView: (name: string, id: string) => void;
  onplace: (place: ViewPlace, name: string, id: string) => void;
  saveLayouts: (next: Layout[]) => Promise<string>;
  saveTypes: (next: ContentType[]) => Promise<string>;
  openTemplates: (id?: string) => Promise<void>;
  followUpload: () => Promise<void>;
  editAt: (place: { kind: string; slug: string; block?: string }) => Promise<void>;
  openFromCheck: (to: string) => void;
  takeLists: (lists: Pick<State, 'pages' | 'sections' | 'posts' | 'entries' | 'templates'>) => void;
  rereadAll: () => Promise<void>;
  openAtNotes: (slug: string, next: Kind) => Promise<void>;
  uploadNow: () => Promise<void>;
  previewProposal: () => Promise<void>;
  finishProposal: (send: boolean) => Promise<void>;
} = $props();

/** Put off until this time, on this device (ADR 0106 d6): the reminder to set up a second factor. */
const LATER_KEY = 'uhlaka:second-factor-later';
const LATER_DAYS = 7;
let secondFactorLater = $state(Number(globalThis.localStorage?.getItem(LATER_KEY) ?? 0) > Date.now());
function putOffSecondFactor(): void {
  try {
    localStorage.setItem(LATER_KEY, String(Date.now() + LATER_DAYS * 86_400_000));
  } catch {
    // Without storage, it is put off until the admin is opened again.
  }
  secondFactorLater = true;
}

/** The entries a list shows: all of them, or for an author and a contributor their own. */
const listedOf = (id: string): PostInfo[] => (site?.entries[id] ?? []).filter((e) => staff || e.author === site?.me.id);
</script>

<div class="main">
  <!-- A nudge, not a rule (ADR 0106 d6): whoever has no second factor is reminded, and may put it off for a week. -->
  {#if site.accounts && !site.me.twoFactor && !site.me.passkeys && !secondFactorLater && view !== 'me'}
    <p class="nudge" role="status" data-second-factor-nudge>
      <span>{t.secondFactorNudge.text}</span>
      <button type="button" class="text" onclick={() => (view = 'me')} data-second-factor-nudge-go>{t.secondFactorNudge.go}</button>
      <button type="button" class="text" onclick={putOffSecondFactor} data-second-factor-nudge-later>{t.secondFactorNudge.later}</button>
    </p>
  {/if}
  {#if upload?.reach === 'files'}
    <!-- The top bar on a site that is files on a host: where it stands, always in the same place (ADR 0086 d4). -->
    <header class="topbar" data-topbar>
      <strong class="brand">UH</strong><span class="where">{site.site.name}</span><span class="grow"></span>
      {#if site.alone}<button type="button" class="alone" onclick={() => (view = 'backups')} title={t.backups.keepCopy} data-site-alone>{t.backups.alone} · {t.backups.keepCopy}</button>{/if}
      <UploadBar status={upload} done={uploadDone} onupload={uploadNow} onclose={() => (uploadDone = null)} onsettings={() => (view = 'deploy')} />
    </header>
  {/if}
  {#if site.closed}
    <!-- The site closed to visitors (ADR 0139 d8): said at the top of every screen, so it is never forgotten. -->
    <p class="closed-note" role="status" data-closed-note><strong>{site.closed.how === 'soon' ? t.closed.badgeSoon : t.closed.badgeMaintenance}</strong> {t.closed.badgeHint}{#if owner} <button type="button" class="text" onclick={() => ((design = ''), (view = 'settings'))} data-closed-open>{t.closed.change}</button>{/if}</p>
  {/if}
  {#if proposal}
    <div class="proposal" role="status" data-proposal-band>
      <span><strong>{say(t.proposals.band, { title: proposal.title })}</strong> {t.proposals.bandHint}</span>
      <span class="grow"></span>
      <button type="button" onclick={previewProposal} data-proposal-band-preview>{t.proposals.preview}</button>
      <button type="button" onclick={() => finishProposal(false)} data-proposal-leave>{t.proposals.leave}</button>
      <button type="button" class="primary" onclick={() => finishProposal(!owner)} data-proposal-finish>{owner ? t.proposals.toAccept : t.proposals.send}</button>
    </div>
  {/if}
  <div class="content">
    {#if view === 'pages'}
      <div class="stack">
        <ContentList kind="page" items={site.pages} site={site.site} adding={adding === 'page'} onadding={() => (adding = '')} onopen={(slug) => edit(slug, 'page')} layouts={site.site.layouts ?? READY_LAYOUTS} oncreate={(title, layout, start) => createPage(title, 'page', layout, start)} ontranslate={translatePage} onduplicate={staff ? (slug) => duplicatePage(slug, 'page') : undefined} />
        {#if !proposal}<p class="to-check"><button type="button" onclick={() => (view = 'check')} data-to-check><Icon name="circle-check-big" />{t.check.heading}</button></p>{/if}
      </div>
    {:else if view === 'sections'}
      <Sections sections={site.sections} site={site.site} onopen={(slug) => edit(slug, SECTION_KIND)} oncreate={(title) => createPage(title, SECTION_KIND)} ontranslate={(slug, language) => translatePage(slug, language, SECTION_KIND)} />
    {:else if view === 'settings'}
      <section class="screen settings" data-screen="settings">
        <h1>{t.site.heading}</h1>
        <p class="hint" data-panel-intro="site">{t.site.intro}</p>
        <ClosedSite closed={site.closed} onchange={reload} ondesign={() => ((design = ''), edit('closed', `${SITE_PAGE_KIND}closed`))} />
        <SitePanel site={site.site} languages={site.languages} offered={site.offeredLanguages ?? []} ondownload={downloadLanguage} onchange={editSite} onadminlanguage={setAdminLanguage} shop={site.shop} onshop={reload} extensions={site.extensions} onopen={openExtensionView} />
      </section>
    {:else if view === 'layouts'}
      <Layouts site={site.site} sections={site.sections} onsave={saveLayouts} />
    {:else if view === 'types'}
      {#key typeAsked.n}<ContentTypes open={typeAsked.id} onclose={(id) => (view = id && types.some((ty) => ty.id === id) ? `list:${id}` : typeAsked.from === 'types' ? 'pages' : typeAsked.from)} site={site.site} shop={site.shop.on} counts={Object.fromEntries(types.map((ty) => [ty.id, site?.entries[ty.id]?.length ?? 0]))} templates={site.templates} terms={Object.fromEntries(types.map((ty) => [ty.id, [...new Set((site?.entries[ty.id] ?? []).flatMap((e) => e.terms ?? []))]]))} onsave={saveTypes} ontemplate={(id) => openTemplates(id)} />{/key}
    {:else if view.startsWith('list:')}
      {const listed = $derived(types.find((ty) => `list:${ty.id}` === view))}
      {#if listed}
        {#key listed.id}
          <ContentList kind={listed.id} type={listed} adding={adding === listed.id} onadding={() => (adding = '')} items={listedOf(listed.id)} people={site.people} site={site.site} onopen={(slug) => edit(slug, listed.id)} oncreate={(title, _layout, _start, only) => createPage(title, listed.id, '', 'empty', only)} ontranslate={(slug, language) => translatePage(slug, language, listed.id)} onduplicate={(slug) => duplicatePage(slug, listed.id)} ontake={staff ? () => void takeProducts(listed.id, listed.path) : undefined} />
        {/key}
      {/if}
    {:else if view === 'media'}
      <MediaLibrary {owner} />
    {:else if view === 'trash'}
      <Trash {types} people={site.people} onback={({ pages, sections, posts, entries, templates }) => site && (site = { ...site, pages, sections, posts, entries, templates })} />
    {:else if view === 'proposals'}
      <Proposals {owner} me={site.me.id} onwaiting={(count) => site && (site = { ...site, proposalsWaiting: count })} onsite={() => void reload()} />
    {:else if view === 'forms'}
      {#key formAsked}<Forms site={site.site} open={formAsked} pages={site.pages.filter((p) => !p.translated && languageOf(site!.site, p.slug) === site!.site.language)} onchange={(forms) => site && (site = { ...site, forms: forms.map((f) => ({ name: f.name, title: f.title })) })} />{/key}
    {:else if view === 'messages'}
      <Messages />
    {:else if view === 'orders'}
      <Orders extensions={site.extensions} onopen={openExtensionView} />
    {:else if view === 'giftcards'}
      <GiftCards currency={site.site.business?.currency || 'RON'} currencies={(site.shop.currencies ?? []).map((c) => c.code)} />
    {:else if view === 'coupons'}
      <Coupons currency={site.site.business?.currency || 'RON'} />
    {:else if view === 'reviews'}
      <ShopReviews types={site.site.types} entries={site.entries} />
    {:else if view === 'deploy' && owner && upload?.reach === 'files'}
      <section class="screen" data-screen="deploy">
        <h1>{t.deploy.heading}</h1>
        <p class="hint">{t.deploy.intro}</p>
        {#if !upload?.host}<p class="hint" data-deploy-moving>{t.deploy.moving} <button type="button" class="move-link" onclick={() => (view = 'backups')} data-deploy-move>{t.deploy.moveLink}</button></p>{/if}
        <StaticHost site={site.site} last={upload?.last?.at ?? ''} alone={site.alone} onkeep={() => (view = 'backups')} onaddress={(url) => site && editSite({ ...site.site, url })} onchanged={followUpload} />
      </section>
    {:else if view === 'check' && staff}
      <SiteCheck {owner} pages={site.pages.length + Object.values(site.entries).reduce((n, list) => n + list.length, 0)} statement={!site.pages.some((p) => p.slug === slugify(t.patterns.words.accessibilityPage ?? ''))} onstatement={() => createPage(t.patterns.words.accessibilityPage ?? '', 'page', '', 'accessibility')} onedit={editAt} onopen={openFromCheck} onlists={takeLists} onfixed={rereadAll} />
    {:else if view === 'security'}
      <Security onopen={(to) => (view = to as typeof view)} />
    {:else if view === 'backups'}
      <Backups alone={site.alone} staticSite={upload?.reach === 'files'} onchanged={reload} />
    {:else if view === 'stats'}
      <Stats onchange={(next) => site && (site = { ...site, extensions: next })} onopen={openExtensionView} />
    {:else if view === 'seo'}
      <SeoTable extensions={site.extensions} onopen={(slug, kind) => edit(slug, kind)} />
    {:else if view === 'comments'}
      <Comments site={site.site} entries={site.entries} pages={site.pages.filter((p) => !p.translated && languageOf(site!.site, p.slug) === site!.site.language)} />
    {:else if view === 'import'}
      <ImportScreen ondone={reload} />
    {:else if view === 'ready'}
      <ReadySites siteStyle={site.siteStyle} ondone={reload} onextensions={() => (view = 'extensions')} />
    {:else if view === 'export'}
      <ExportScreen site={site.site} />
    {:else if view === 'people'}
      <People />
    {:else if view === 'notes'}
      <NotesScreen {site} {types} onopen={openAtNotes} onwaiting={(count) => site && (site = { ...site, notesWaiting: count })} />
    {:else if view === 'review'}
      <Reviews {types} entries={site.entries} people={site.people} onopen={(slug, of) => edit(slug, of)} />
    {:else if view === 'me'}
      <Profile me={site.me} accounts={site.accounts} siteFile={site.siteFile} onsaved={(next) => (site = next)} />
    {:else if view === 'extensions'}
      <Extensions extensions={site.extensions} shop={site.shop.on} onchange={(next) => site && (site = { ...site, extensions: next })} {onplace} onparts={reload} onsettings={() => ((design = ''), (view = 'settings'))} />
    {:else if view.startsWith('ext:')}
      {const [name, screen] = $derived(view.slice(4).split('/'))}
      {const extension = $derived(site.extensions.find((e) => e.name === name))}
      {const found = $derived(extension ? findView(extension.views ?? [], screen ?? '') : null)}
      {#if extension && found}
        {#key view}<ExtensionScreen {extension} doc={found.view === found.doc ? found.doc : { ...found.view, spec: found.doc.spec, id: screen ?? '', title: found.view.title ?? found.doc.title }} onnavigate={(id) => (view = `ext:${extension.name}/${id}`)} />{/key}
      {/if}
    {/if}
  </div>
</div>

<style>
  .move-link { margin: 0; padding: 0; border: 0; background: none; color: var(--primary); text-decoration: underline; cursor: pointer; font: inherit; }
  .stack { min-width: 0; overflow-y: auto; }
  .to-check { margin: 0 var(--sp-8) var(--sp-8); }
  /* Settings: one column at reading width, each group of settings a card of its own. */
  .settings { max-width: 46rem; }
  .settings :global(h3) { margin-top: var(--sp-6); padding-top: var(--sp-5); border-top: 1px solid var(--outline-variant); font: var(--title-m); }
  .stack > :global(.screen) { overflow-y: visible; }
  /* In the flow above the screen, not over it: it covers nothing. */
  .nudge { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); margin: 0; padding: var(--sp-2) var(--sp-8); background: var(--secondary-container); color: var(--on-secondary-container, var(--on-surface)); border-bottom: 1px solid var(--outline-variant); font-size: var(--size-s); }
  .nudge span { flex: 1 1 20rem; }
  .nudge button { min-height: 0; padding: var(--sp-1) var(--sp-2); border: 0; background: none; color: var(--primary); font-weight: 700; cursor: pointer; }
  .main { display: flex; flex-direction: column; min-width: 0; height: 100vh; }
  .content { flex: 1; min-height: 0; overflow-y: auto; }
  .topbar { display: flex; align-items: center; gap: var(--sp-3); min-height: 3.5rem; padding: var(--sp-2) var(--sp-6); border-bottom: 1px solid var(--outline-variant); background: var(--surface); }
  .topbar .brand { color: var(--primary); font: var(--title-m); font-weight: 800; }
  .topbar .where { font: var(--title-s); }
  .proposal { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); padding: var(--sp-2) var(--sp-4); background: var(--warning-container); color: var(--on-warning-container); }
  .closed-note { margin: 0; padding: var(--sp-1) var(--sp-3); border-inline-start: 3px solid var(--warning); background: var(--warning-container); color: var(--on-surface); font-size: var(--size-s); }
  .topbar .grow { flex: 1; }
  .topbar .alone { padding: var(--sp-1) var(--sp-3); border: 1px solid var(--warning); border-radius: var(--shape-full); background: var(--warning-container); color: var(--on-surface); font: var(--label-l); white-space: nowrap; }
  .grow { flex: 1; }
</style>
