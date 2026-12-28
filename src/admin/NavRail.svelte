<script lang="ts">
/**
 * The menu at the side of the admin: the screens in groups, each named by what
 * it holds (ADR 0082 d5), or only what a proposal may change (ADR 0166 d3).
 * Hidden while the builder is open: the page needs the width.
 */
import { POSTS_TYPE, type ContentType } from '../core/index.ts';
import type { ExtensionInfo, State, UploadStatus } from './api.ts';
import Icon from './Icon.svelte';
import { adminLanguage, say, t } from './messages.ts';
import type { DesignPart } from './siteStyleEdit.ts';
import type { TypeAsked, View } from './views.ts';

let {
  site,
  view = $bindable(),
  typeAsked = $bindable(),
  formAsked = $bindable(),
  securityDot = $bindable(),
  design = $bindable(),
  proposal,
  owner,
  staff,
  types,
  waiting,
  upload,
  openDesign,
  openTemplates,
  signOut,
}: {
  site: State;
  view: View;
  typeAsked: TypeAsked;
  formAsked: string;
  securityDot: boolean;
  design: '' | DesignPart;
  proposal: State['proposal'];
  owner: boolean;
  staff: boolean;
  types: ContentType[];
  /** How many entries wait for a review. */
  waiting: number;
  upload: UploadStatus | null;
  openDesign: (part: DesignPart) => void;
  openTemplates: () => void;
  signOut: () => void;
} = $props();

/** Opens a type's fields, or a new type, from the side menu. */
const askType = (id: string): void => {
  typeAsked = { id, n: typeAsked.n + 1, from: view === 'types' ? typeAsked.from : view };
  view = 'types';
};

/** The extensions' screens of the Shop group (ADR 0114 d6), in the order they are on. */
const shopScreens = $derived((site?.extensions ?? []).filter((e) => e.enabled).flatMap((extension) => (extension.views ?? []).filter((doc) => doc.place === 'shop').map((doc) => ({ extension, doc }))));
/** The extensions' screens of the People group (ADR 0115 d4): the newsletter's subscribers. */
const peopleScreens = $derived((site?.extensions ?? []).filter((e) => e.enabled).flatMap((extension) => (extension.views ?? []).filter((doc) => doc.place === 'people').map((doc) => ({ extension, doc }))));
const screenTitle = (extension: ExtensionInfo, text: string): string => extension.messages[adminLanguage()]?.[text] || extension.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;
</script>

<nav class="rail" aria-label={t.nav.label} hidden={view === 'edit'}>
  {#if proposal}
    <!-- Working in a proposal (ADR 0166 d3): only what it may change. -->
    <span class="site"><strong>{site.site.name}</strong><small>{t.proposals.working}</small></span>
    <span class="group">{t.nav.groups.content}</span>
    <button type="button" aria-current={view === 'pages' ? 'page' : undefined} onclick={() => (view = 'pages')} data-nav="pages"><Icon name="file-text" />{t.nav.pages}</button>
    <button type="button" aria-current={view === 'media' ? 'page' : undefined} onclick={() => (view = 'media')} data-nav="media"><Icon name="image" />{t.nav.media}</button>
    <span class="group">{t.nav.groups.design}</span>
    <button type="button" onclick={() => openDesign('style')} data-nav="style"><Icon name="palette" />{t.look.parts.style}</button>
    <button type="button" onclick={() => openDesign('header')} data-nav="header"><Icon name="panel-top" />{t.look.parts.header}</button>
    <button type="button" onclick={() => openDesign('footer')} data-nav="footer"><Icon name="panel-bottom" />{t.look.parts.footer}</button>
  {:else}
  <!-- The way out to the site, as visitors see it, in a tab of its own (like the admin bar elsewhere). -->
  <a class="site" href="/" target="_blank" rel="noopener" data-view-site><strong>{site.site.name}</strong><small>{t.nav.viewSite} ↗</small></a>
  <!-- In groups, each named by what it holds (ADR 0082 d5). Content types come first: they are the site's own (ADR 0094). -->
  {#if owner}
    <!-- The group's name leads to all the types at once, with their templates. -->
    <button type="button" class="group" aria-current={view === 'types' && typeAsked.id === undefined ? 'page' : undefined} onclick={() => ((typeAsked = { n: typeAsked.n + 1, from: view }), (view = 'types'))} data-nav="types">{t.nav.groups.types}</button>
  {:else if types.length}
    <span class="group">{t.nav.groups.types}</span>
  {/if}
  {#each types as ty (ty.id)}
    <span class="type" data-nav-type={ty.id}>
      <button type="button" aria-current={view === `list:${ty.id}` || (view === 'types' && typeAsked.id === ty.id) ? 'page' : undefined} onclick={() => (view = `list:${ty.id}`)} data-nav={ty.id}><Icon name={ty.id === POSTS_TYPE ? 'newspaper' : 'folder'} />{ty.name}</button>
      {#if owner}<button type="button" class="gear" onclick={() => askType(ty.id)} aria-label={say(t.nav.typeFields, { type: ty.name })} title={say(t.nav.typeFields, { type: ty.name })} data-type-gear={ty.id}><Icon name="settings" /></button>{/if}
    </span>
  {/each}
  {#if owner}
    <button type="button" class="new-type" aria-current={view === 'types' && typeAsked.id === '' ? 'page' : undefined} onclick={() => askType('')} data-nav="new-type"><Icon name="plus" />{t.nav.newType}</button>
  {/if}
  <span class="group">{t.nav.groups.content}</span>
  {#if staff}
  <button type="button" aria-current={view === 'pages' ? 'page' : undefined} onclick={() => (view = 'pages')} data-nav="pages"><Icon name="file-text" />{t.nav.pages}</button>
  {/if}
  {#if staff}
  <button type="button" aria-current={view === 'sections' ? 'page' : undefined} onclick={() => (view = 'sections')} data-nav="sections"><Icon name="layout-template" />{t.nav.sections}</button>
  {/if}
  <button type="button" aria-current={view === 'media' ? 'page' : undefined} onclick={() => (view = 'media')} data-nav="media"><Icon name="image" />{t.nav.media}</button>
  {#if owner}
    <button type="button" aria-current={view === 'forms' ? 'page' : undefined} onclick={() => ((formAsked = ''), (view = 'forms'))} data-nav="forms"><Icon name="clipboard-list" />{t.nav.forms}</button>
  {/if}
  <button type="button" aria-current={view === 'trash' ? 'page' : undefined} onclick={() => (view = 'trash')} data-nav="trash"><Icon name="trash" />{t.nav.trash}</button>
  {#if owner}
    <span class="group">{t.nav.groups.design}</span>
    <button type="button" aria-current={view === 'ready' ? 'page' : undefined} onclick={() => (view = 'ready')} data-nav="ready"><Icon name="layout-grid" />{t.nav.ready}</button>
    <button type="button" onclick={() => openDesign('style')} data-nav="style"><Icon name="palette" />{t.look.parts.style}</button>
    <button type="button" onclick={() => openDesign('header')} data-nav="header"><Icon name="panel-top" />{t.look.parts.header}</button>
    <button type="button" onclick={() => openDesign('footer')} data-nav="footer"><Icon name="panel-bottom" />{t.look.parts.footer}</button>
    <button type="button" aria-current={view === 'layouts' ? 'page' : undefined} onclick={() => (view = 'layouts')} data-nav="layouts"><Icon name="layout-dashboard" />{t.nav.layouts}</button>
    <button type="button" onclick={() => openTemplates()} data-nav="templates"><Icon name="layout-list" />{t.look.parts.templates}</button>
  {/if}
  <span class="group">{t.nav.groups.people}</span>
  {#if staff}
  <button type="button" aria-current={view === 'review' ? 'page' : undefined} onclick={() => (view = 'review')} data-nav="review"><Icon name="clipboard-check" />{t.nav.review}{waiting ? ` (${waiting})` : ''}</button>
  <button type="button" aria-current={view === 'proposals' ? 'page' : undefined} onclick={() => (view = 'proposals')} data-nav="proposals"><Icon name="layers" />{t.nav.proposals}{site.proposalsWaiting ? ` (${site.proposalsWaiting})` : ''}</button>
  {/if}
  <!-- Notes from colleagues are everyone's, whatever their role (ADR 0160 d2). -->
  <button type="button" aria-current={view === 'notes' ? 'page' : undefined} onclick={() => (view = 'notes')} data-nav="notes"><Icon name="sticky-note" />{t.nav.notes}{site.notesWaiting ? ` (${site.notesWaiting})` : ''}</button>
  {#if owner}
    <button type="button" aria-current={view === 'messages' ? 'page' : undefined} onclick={() => (view = 'messages')} data-nav="messages"><Icon name="mail" />{t.nav.messages}</button>
  {/if}
  {#if staff && types.some((ty) => ty.comments)}
    <button type="button" aria-current={view === 'comments' ? 'page' : undefined} onclick={() => (view = 'comments')} data-nav="comments"><Icon name="message-square" />{t.nav.comments}</button>
  {/if}
  {#if owner && site.accounts}
    <button type="button" aria-current={view === 'people' ? 'page' : undefined} onclick={() => (view = 'people')} data-nav="people"><Icon name="users" />{t.nav.people}</button>
  {/if}
  {#if owner}
    {#each peopleScreens as { extension, doc } (`${extension.name}/${doc.id}`)}
      <!-- An extension's screen of the People group (ADR 0115 d4): the newsletter's subscribers. -->
      <button type="button" aria-current={view === `ext:${extension.name}/${doc.id}` ? 'page' : undefined} onclick={() => (view = `ext:${extension.name}/${doc.id}`)} data-nav={`people-${extension.name}-${doc.id}`}><Icon name="mail" />{screenTitle(extension, doc.title)}</button>
    {/each}
  {/if}
  <!-- With the shop off, the group still holds an extension's screens of it: free bookings need no shop (ADR 0114 d6). -->
  {#if (site.shop.on || shopScreens.length) && (owner || (staff && site.shop.editors))}
    <span class="group">{t.nav.groups.shop}</span>
    {#if site.shop.on}
      <button type="button" aria-current={view === 'orders' ? 'page' : undefined} onclick={() => (view = 'orders')} data-nav="orders"><Icon name="shopping-cart" />{t.nav.orders}</button>
      <button type="button" aria-current={view === 'coupons' ? 'page' : undefined} onclick={() => (view = 'coupons')} data-nav="coupons"><Icon name="ticket-percent" />{t.nav.coupons}</button>
      <button type="button" aria-current={view === 'giftcards' ? 'page' : undefined} onclick={() => (view = 'giftcards')} data-nav="giftcards"><Icon name="gift" />{t.nav.giftCards}</button>
      {#if site.site.types.some((ty) => ty.sells && ty.reviews)}
        <button type="button" aria-current={view === 'reviews' ? 'page' : undefined} onclick={() => (view = 'reviews')} data-nav="reviews"><Icon name="star" />{t.nav.reviews}</button>
      {/if}
    {/if}
    {#each shopScreens as { extension, doc } (`${extension.name}/${doc.id}`)}
      <!-- An extension's screen of the Shop (ADR 0114 d6): the bookings' calendar. -->
      <button type="button" aria-current={view === `ext:${extension.name}/${doc.id}` ? 'page' : undefined} onclick={() => (view = `ext:${extension.name}/${doc.id}`)} data-nav={`shop-${extension.name}-${doc.id}`}><Icon name={doc.type === 'calendar' ? 'calendar' : 'clipboard-list'} />{screenTitle(extension, doc.title)}</button>
    {/each}
  {/if}
  {#if staff}
  <span class="group">{t.nav.groups.tools}</span>
  {#if staff}<button type="button" aria-current={view === 'check' ? 'page' : undefined} onclick={() => (view = 'check')} data-nav="check"><Icon name="circle-check-big" />{t.check.heading}</button>{/if}
  <button type="button" aria-current={view === 'stats' ? 'page' : undefined} onclick={() => (view = 'stats')} data-nav="stats"><Icon name="chart-line" />{t.nav.stats}</button>
  <button type="button" aria-current={view === 'seo' ? 'page' : undefined} onclick={() => (view = 'seo')} data-nav="seo"><Icon name="search" />{t.nav.seo}</button>
  {/if}
  {#if owner}
    <button type="button" aria-current={view === 'import' ? 'page' : undefined} onclick={() => (view = 'import')} data-nav="import"><Icon name="upload" />{t.nav.import}</button>
    <button type="button" aria-current={view === 'export' ? 'page' : undefined} onclick={() => (view = 'export')} data-nav="export"><Icon name="download" />{t.nav.export}</button>
    <!-- Only on a site of files on a host (ADR 0086 d2): a served site sees nothing of hosts. -->
    {#if owner && upload?.reach === 'files'}<button type="button" aria-current={view === 'deploy' ? 'page' : undefined} onclick={() => (view = 'deploy')} data-nav="deploy"><Icon name="cloud-upload" />{t.deploy.heading}</button>{/if}
    <button type="button" aria-current={view === 'extensions' || view.startsWith('ext:') ? 'page' : undefined} onclick={() => (view = 'extensions')} data-nav="extensions"><Icon name="puzzle" />{t.ext.heading}</button>
    <button type="button" aria-current={view === 'backups' ? 'page' : undefined} onclick={() => (view = 'backups')} data-nav="backups"><Icon name="archive" />{t.nav.backups}</button>
    {#if site.accounts}<button type="button" aria-current={view === 'security' ? 'page' : undefined} onclick={() => ((securityDot = false), (view = 'security'))} data-nav="security"><Icon name="shield-check" />{t.nav.security}{#if securityDot}<span class="security-dot" role="img" aria-label={t.nav.securityDot} title={t.nav.securityDot} data-security-dot></span>{/if}</button>{/if}
    <button type="button" aria-current={view === 'settings' ? 'page' : undefined} onclick={() => ((design = ''), (view = 'settings'))} data-nav="settings"><Icon name="settings" />{t.nav.settings}</button>
  {/if}
  {#if site.accounts}
    <span class="grow"></span>
    <button type="button" aria-current={view === 'me' ? 'page' : undefined} onclick={() => (view = 'me')} data-nav="me"><Icon name="circle-user" />{t.nav.me}</button>
    <small class="me">{site.me.name || site.me.email}</small>
    <button type="button" onclick={signOut} data-sign-out>{t.door.signOut}</button>
  {/if}
  {/if}
</nav>

<style>
  .rail[hidden] { display: none; }
  /* The menu at the side: a light surface, a pill behind the screen you are on. */
  .rail { display: flex; flex-direction: column; gap: 2px; padding: var(--sp-3); overflow-y: auto; background: var(--surface-low); color: var(--on-surface-variant); }
  .rail .group { margin: var(--sp-4) var(--sp-4) var(--sp-1); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--on-surface-variant); }
  .rail .site + .group { margin-top: var(--sp-1); }
  /* A type, and its gear at the end: the fields are a click away, never in Tools. */
  .rail .type { display: flex; align-items: center; }
  .rail .me { padding: 0 var(--sp-4); color: var(--on-surface-variant); font: var(--body-s); overflow-wrap: anywhere; }
  .rail .site { display: grid; gap: 2px; padding: var(--sp-2) var(--sp-4) var(--sp-3); margin-bottom: var(--sp-2); border-radius: var(--shape-md); color: var(--on-surface); font: var(--title-m); text-decoration: none; overflow-wrap: anywhere; }
  .rail .site small { font: var(--body-s); color: var(--on-surface-variant); }
  .rail .site:hover { background: color-mix(in oklch, var(--on-surface) var(--state-hover), transparent); }
  .rail .site:hover small { text-decoration: underline; }
  .security-dot { width: 0.5rem; height: 0.5rem; margin-inline-start: auto; border-radius: 50%; background: var(--error); flex: none; }
  .grow { flex: 1; }
</style>
