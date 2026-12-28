<script lang="ts">
/**
 * What every page of a site shares: the header, the footer, and between them
 * whatever this page is.
 *
 * What the header and footer say belongs to the site (its name or logo, one
 * button, the footer's words and links). How they are laid out belongs to the
 * style, and reaches them only through the stylesheet (ADR 0006): this markup
 * is the same under every style.
 *
 * The menu works without script (ADR 0008). An item that holds others is a
 * <details>: a click, a tap or the keyboard opens it. On a narrow screen the
 * whole menu folds behind a checkbox and its label.
 */
import { getContext, type Snippet } from 'svelte';
import type { Alternate, MenuLink, Site } from '../core/index.ts';
import { areaBlock, buyerCurrency, choicePath, currenciesShown, popupHere, popupId, popupOfHref, holdsCurrent, isLink, isMega, layoutOf, measureFor, menuLeadsAway, pictureIn, profileName } from '../core/index.ts';
import BlockView from './BlockView.svelte';
import { type EntryLists, marker, setEditing, setLists, setMeasure, setPopups, setSite } from './editing.ts';
import { ALTERNATES, wordsFor } from './words.ts';
import { HOME_MARK, holdsMark, LANGUAGES_END, LANGUAGES_MARK, linkMark, MAIN_END, MAIN_MARK, POPUP_END, popupMark, SPLIT } from './split.ts';

let {
  site,
  menu,
  current,
  editing = false,
  lists = {},
  layout = '',
  here,
  children,
}: {
  site: Site;
  menu: MenuLink[];
  /** What a block that lists entries can list. */
  lists?: EntryLists;
  /** The address of this page, to mark it in the menu. */
  current: string;
  editing?: boolean;
  /** The layout this page is drawn in (ADR 0035): what is around its blocks. */
  layout?: string;
  /** This page's own address, when it is one of the site's pages: what a pop-up chosen for pages goes by (ADR 0107 d4). */
  here?: string;
  children: Snippet;
} = $props();
// svelte-ignore state_referenced_locally
setEditing(editing);
// svelte-ignore state_referenced_locally
setLists(lists, site.language);
// svelte-ignore state_referenced_locally
setSite(site, current);
// svelte-ignore state_referenced_locally
setMeasure(layoutOf(site.layouts, layout).width, measureFor(site.pictures?.widths ?? {}, layoutOf(site.layouts, layout).width));
const mark = marker();
/**
 * A page drawn in two parts for a site the server keeps (ADR 0113): a frame
 * marks what each page fills when it is served; a page's own part says what
 * it fills them with.
 */
// svelte-ignore state_referenced_locally
const split = editing ? null : SPLIT.now;
const framing = split?.mode === 'frame';
/** Where the visitor is, as the menu compares it: in a frame, nowhere; each page marks its own when it is served. */
// svelte-ignore state_referenced_locally
const at = framing ? '\uE003' : current;
/** Every address an item of the menu holds, itself included: the page that is one of them marks the item as current. */
const hrefsIn = (item: MenuLink): string[] => [...(item.href ? [item.href] : []), ...item.children.flatMap(hrefsIn)];
/** A link of the header to a pop-up (ADR 0107 d4): its name when the pop-up is on this page, '' when it is not (nothing is drawn), null for any other link. */
const popupOf = (href: string): string | null => {
  const name = editing ? null : popupOfHref(href);
  return name === null ? null : popups.some((p) => p.slug === name) ? name : '';
};
const words = $derived(wordsFor(site.language));
const footerLinks = $derived(site.footerLinks.filter(isLink));
/** The same page in the site's other languages; none when it has one. */
const others: Alternate[] = getContext(ALTERNATES) ?? [];
const home = others.find((a) => a.current)?.home ?? '/';
const frame = $derived(layoutOf(site.layouts, layout));
/**
 * The pop-ups this page draws (ADR 0107 d4): never in the editor, never on the
 * page for an address that does not exist (the frame the cart, checkout, an
 * order and the account are drawn in, ADR 0065). A translation answers for its page.
 */
// svelte-ignore state_referenced_locally
const paths = here ? [here, ...others.filter((a) => a.translated).map((a) => a.href)] : [];
// svelte-ignore state_referenced_locally
const popups =
  editing || here === '/404/' || here === '/_/'
    ? []
    : // A frame holds every pop-up a page of its layout may show, each marked; the page's addresses say which it shows.
      (site.popups ?? []).filter((p) => (framing ? p.popup.where !== 'layout' || popupHere(p.popup, { paths: [], layout: layoutOf(site.layouts, layout).id }) : popupHere(p.popup, { paths, layout: layoutOf(site.layouts, layout).id })));
setPopups(popups.map((p) => p.slug));
if (split && !framing) {
  // svelte-ignore state_referenced_locally
  split.current = current;
  split.home = home;
  split.paths = paths;
}
const hasMenu = $derived(menuLeadsAway(menu, home));
/** A place of the layout, with what its section holds in this language; nothing when it shows none. */
const area = (section: string) => (section ? { ...areaBlock(section), children: site.areas?.[section] ?? [] } : null);
const top = $derived(area(frame.top));
const side = $derived(frame.sidebar === 'none' ? null : area(frame.side));
const bottom = $derived(area(frame.bottom));
/** The bar above the header, and what else the header holds (ADR 0085 d3): the site's choice, drawn wherever the layout has a header. */
const bar = $derived(frame.header ? area(site.header?.bar ?? '') : null);
const search = $derived(site.header?.search === true);
const cart = $derived(site.header?.cart === true && site.shop !== undefined);
/** The currencies the shop sells in (ADR 0134 d3), beside the languages; the one of this page's language marked. */
const moneys = $derived(site.shop?.currencies?.length ? currenciesShown(site.shop.currency, site.shop.currencies) : []);
const money = $derived(site.shop ? buyerCurrency(site.shop.currency, site.shop.currencies ?? [], site.language) : '');
/** What is new where a visitor signed in follows (ADR 0120 d5): shown by the site's small script only while there is something. */
const notices = $derived((site.types ?? []).some((t) => t.comments && t.commentsBy));
/** A Call button on a phone (ADR 0118 d2): to the phone of the business details, drawn only while there is one. */
const call = $derived(site.header?.call === true && site.business?.phone?.replace(/[^\d+]/g, '') ? `tel:${site.business.phone.replace(/[^\d+]/g, '')}` : '');
/** The business's profiles elsewhere (ADR 0152 d7): in the menu's panel on a phone when there is one, else beside the header's tools. */
const profiles = $derived(site.header?.social === true ? (site.business?.profiles ?? []) : []);
const inNav = $derived(profiles.length > 0 && (hasMenu || isLink(site.action)));
/** The footer's section, above its line (ADR 0085 d7). */
const footerArea = $derived(frame.footer ? area(site.footerSection ?? '') : null);
</script>

{#snippet social(kind: string)}
  <nav class={kind} aria-label={words.social}>
    <ul>{#each profiles as href}<li><a {href} rel="me noopener">{profileName(href)}</a></li>{/each}</ul>
  </nav>
{/snippet}
{#if site.background}{const pa = $derived(pictureIn(site, layout, site.background.src, 'full'))}
<!-- Around the box while the style puts the page in one (ADR 0085 d8); faintly behind a page that is not boxed (ADR 0152 d7). -->
<div class="site-backdrop" aria-hidden="true"><img src={site.background.src} srcset={pa.srcset} sizes="100vw" style={pa.style} alt="" role="presentation" decoding="async" /></div>
{/if}
<a class="skip-link" href="#main">{words.skipToContent}</a>
{#if bar && bar.children.length}
<div class="site-bar" data-site={mark('header')}><BlockView block={bar} /></div>
{/if}
{#if frame.header}
<header class="site-header" data-site={mark('header')}>
  <div class="site-in">
    <a class="site-name" href={framing ? HOME_MARK : home}>
      {#if site.logo}<img class={['site-logo', { 'logo-light': !!site.logoDark }]} src={site.logo.src} alt={site.logo.alt || site.name} style:--uh-logo={site.logoSize ? `${site.logoSize}px` : undefined} />{#if site.logoDark}<img class="site-logo logo-dark" src={site.logoDark.src} alt={site.logoDark.alt || site.logo.alt || site.name} style:--uh-logo={site.logoSize ? `${site.logoSize}px` : undefined} />{/if}{:else}{site.name}{/if}
    </a>
    {#if isLink(site.action) && popupOf(site.action.href) === null}
      <!-- The header's button for a phone, shown beside the menu button only when the style says so (ADR 0118 d1). -->
      <a class="button site-action-phone" href={site.action.href}>{site.action.label}</a>
    {/if}
    {#if hasMenu || isLink(site.action)}
      <input class="menu-check" type="checkbox" id="site-menu" aria-label={words.menu} />
      <label class="menu-button" for="site-menu">{words.menu}</label>
      <div class="site-nav">
        <label class="menu-close" for="site-menu"><span aria-hidden="true">×</span><span class="site-hide">{words.menuClose}</span></label>
        {#if hasMenu}
          <nav aria-label={words.mainMenu}>
            <ul class="menu">
              {#each menu as item}
                {#if item.children.length === 0}
                  <li>{@render link(item)}</li>
                {:else}
                  <li class={isMega(item) ? 'mega' : undefined}>
                    <details name="site-menu">
                      {#if framing}{@html holdsMark(hrefsIn(item))}{/if}<summary class={holdsCurrent(item, at) ? 'current' : undefined}>{item.title}</summary>
                      <div class="sub">
                        {#if isMega(item)}
                          {#if item.href}<p class="sub-own">{@render link(item)}</p>{/if}
                          <div class="cols">
                            {#each item.children as column}
                              <div class="col">
                                <p class="col-title">{#if column.href}{@render link(column)}{:else}{column.title}{/if}</p>
                                {#if column.children.length}{@render list(column.children)}{/if}
                              </div>
                            {/each}
                          </div>
                        {:else}
                          {@render list(item.href ? [{ ...item, children: [] }, ...item.children] : item.children)}
                        {/if}
                      </div>
                    </details>
                  </li>
                {/if}
              {/each}
            </ul>
          </nav>
        {/if}
        {#if isLink(site.action)}{const opens = $derived(popupOf(site.action.href))}{#if opens === null}<a class="button" href={site.action.href}>{site.action.label}</a>{:else if opens}{#if framing}{@html popupMark(opens)}{/if}<button type="button" class="button" popovertarget={popupId(opens)} data-opens={opens}>{site.action.label}</button>{#if framing}{@html POPUP_END}{/if}{/if}{/if}
        {#if inNav}{@render social('site-social social-phone')}{/if}
      </div>
    {/if}
    <div class="site-tools">
    {#if profiles.length}{@render social(inNav ? 'site-social social-wide' : 'site-social')}{/if}
    {#if call}
      <a class="site-call" href={call}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg><span class="site-hide">{words.call}</span></a>
    {/if}
    {#if search}
      <details class="site-search">
        <summary><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><span class="site-hide">{words.search}</span></summary>
        <form role="search" method="get" action={editing ? undefined : '/_/search'}>
          <label class="site-hide" for="site-search-q">{words.search}</label>
          {#if !editing && site.languages.includes(site.language)}<input type="hidden" name="l" value={site.language} />{/if}
          <input id="site-search-q" name="q" type="search" maxlength="200" required disabled={editing} />
          <button class="button" type={editing ? 'button' : 'submit'}>{words.search}</button>
        </form>
      </details>
    {/if}
    {#if notices && !editing}
      <a class="site-cart site-notices" href="/_/notices" data-notices-link hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg><span class="site-hide">{words.notices}</span><span class="site-cart-count" data-notice-count></span></a>
    {/if}
    {#if cart}
      <a class="site-cart" href="/_/cart"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2" /><circle cx="9.5" cy="20" r="1.3" /><circle cx="17" cy="20" r="1.3" /></svg><span class="site-hide">{words.cart}</span><span class="site-cart-count" data-cart-count hidden></span></a>
    {/if}
    {#if !!split}{@html LANGUAGES_MARK}{/if}{#if !framing && others.length > 1}
      <!-- The languages fold into one small button, as the search does: its code, and the list under it (ADR 0168). -->
      {const now = $derived((others.find((o) => o.current) ?? others[0]) as Alternate)}
      <nav class="site-languages" aria-label={words.languages}>
        <details class="site-languages-pick">
          <summary><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg><span class="lang-short" aria-hidden="true">{now.language.toUpperCase()}</span><span class="site-hide">{words.languages}: {now.name}</span></summary>
          <ul>{#each others as other}<li><a href={site.served && !editing ? choicePath(other.language, other.href) : other.href} hreflang={other.language} lang={other.language} aria-current={other.current ? 'true' : undefined}>{other.name}</a></li>{/each}</ul>
        </details>
      </nav>
    {/if}{#if !!split && !framing}{@html LANGUAGES_END}{/if}
    {#if moneys.length > 1}
      <!-- The buyer's currency (ADR 0134 d3): kept in a cookie by the site; the page's script marks it and shows its prices. -->
      <nav class="site-currencies" aria-label={words.currencies}>
        {#each moneys as code}<a href={editing ? undefined : `/_/currency?c=${code}`} data-currency-to={code} aria-current={code === money ? 'true' : undefined}>{code}</a>{/each}
      </nav>
    {/if}
    {#if site.schemeSwitch}
      <!-- Shown by the site's one script, which turns the colours (ADR 0074 d4); without it, the device decides. -->
      <button class="scheme-switch" type="button" hidden={!editing}>
        <span class="scheme-to-dark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" /></svg><span class="scheme-label">{words.schemeDark}</span></span>
        <span class="scheme-to-light"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" /><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" /></svg><span class="scheme-label">{words.schemeLight}</span></span>
      </button>
    {/if}
    </div>
  </div>
</header>
{/if}
<div class={[`layout layout-${frame.width}`, { 'layout-side': frame.sidebar !== 'none' }]} data-layout={frame.id} data-sidebar={frame.sidebar}>
  {#if top}<div class="layout-top" data-area="top"><BlockView block={top} /></div>{/if}
  {#if frame.sidebar === 'none'}
    <main id="main" tabindex="-1">
      {#if !!split}{@html MAIN_MARK}{/if}{@render children()}{#if !!split && !framing}{@html MAIN_END}{/if}
    </main>
  {:else}
    <div class="layout-body">
      <main id="main" tabindex="-1">
        {#if !!split}{@html MAIN_MARK}{/if}{@render children()}{#if !!split && !framing}{@html MAIN_END}{/if}
      </main>
      <aside class="layout-aside" data-area="side">{#if side}<BlockView block={side} />{/if}</aside>
    </div>
  {/if}
  {#if bottom}<div class="layout-bottom" data-area="bottom"><BlockView block={bottom} /></div>{/if}
</div>
{#if frame.footer}
<footer class="site-footer" data-site={mark('footer')}>
  {#if footerArea && footerArea.children.length}<div class="footer-area"><BlockView block={footerArea} /></div>{/if}
  <div class="site-in">
    <p>{site.footer || site.name}</p>
    {#if footerLinks.length}
      <nav aria-label={words.footerMenu}>
        {#each footerLinks as link}<a href={link.href}>{link.label}</a>{/each}
      </nav>
    {/if}
    {#if site.backToTop}<a class="to-top" href="#top"><span class="to-top-words">{words.backToTop}</span><span aria-hidden="true"> ↑</span></a>{/if}
  </div>
</footer>
{/if}

{#each popups as p (p.slug)}
{#if framing}{@html popupMark(p.slug)}{/if}<div popover="auto" id={popupId(p.slug)} class="popup popup-{p.popup.look}" role="dialog" aria-label={p.title} tabindex="-1" data-popup={p.popup.when} data-often={p.popup.often}>
  <button type="button" class="popup-close" popovertarget={popupId(p.slug)} popovertargetaction="hide"><span aria-hidden="true">×</span><span class="site-hide">{words.popupClose}</span></button>
  <BlockView block={{ id: `p_${p.slug.replace(/-/g, '_')}`.slice(0, 40), type: 'section', content: { section: p.slug }, children: p.blocks }} />
</div>{#if framing}{@html POPUP_END}{/if}
{/each}

{#snippet link(item: MenuLink)}{const opens = $derived(popupOf(item.href))}{#if opens === null}{#if framing}{@html linkMark(item.href)}{/if}<a href={item.href} aria-current={item.href === at ? 'page' : undefined}>{item.title}</a>{:else if opens}{#if framing}{@html popupMark(opens)}{/if}<button type="button" class="menu-popup" popovertarget={popupId(opens)} data-opens={opens}>{item.title}</button>{#if framing}{@html POPUP_END}{/if}{/if}{/snippet}

{#snippet list(items: MenuLink[])}
  <ul>
    {#each items as item}{#if item.href}<li>{@render link(item)}</li>{/if}{/each}
  </ul>
{/snippet}
