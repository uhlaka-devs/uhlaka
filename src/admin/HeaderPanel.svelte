<script lang="ts">
/**
 * The header, whole (ADR 0082 d3): what it says (the logo, the menu, the
 * button) and how it looks (stays at the top, arrangement, colours). What it
 * says is kept with the site, how it looks with its style; this is only where
 * both are edited, opened by a click on the header.
 */
import { onMount } from 'svelte';
import { type BlockStyle, HEADER_ARRANGEMENTS, languageName, LOGO_SIZE_DEFAULT, LOGO_SIZE_MAX, LOGO_SIZE_MIN, type LinkValue, MENU_CURRENT, MENU_PHONE, type MenuList, PHONE_BUTTON, PHONE_TOOLS, type HeaderPhone, type Site, type SiteHeader, type SiteText, type SiteStyle } from '../core/index.ts';
import { api, type PageInfo, type SectionInfo } from './api.ts';
import ImageField from './ImageField.svelte';
import MenuBuilder from './MenuBuilder.svelte';
import { say, t } from './messages.ts';
import StyleEditor from './StyleEditor.svelte';
import { trySiteStyle } from './siteStyleEdit.ts';
import NeedsServer from './NeedsServer.svelte';

let {
  site,
  siteStyle,
  pages,
  lists,
  sections = [],
  shop = false,
  onsite,
  onsitestyle,
}: {
  site: Site;
  siteStyle: SiteStyle;
  pages: PageInfo[];
  lists: MenuList[];
  sections?: SectionInfo[];
  shop?: boolean;
  onsite: (site: Site) => void;
  onsitestyle: (siteStyle: SiteStyle) => void;
} = $props();

const set = (patch: Partial<Site>): void => onsite({ ...site, ...patch });
const link = (value: LinkValue | null, patch: Partial<LinkValue>): LinkValue => ({ label: value?.label ?? '', href: value?.href ?? '', ...patch });
const own = (language: string): SiteText => site.translations[language] ?? { footer: '', action: null, footerLinks: [] };
const setOwn = (language: string, patch: Partial<SiteText>): void => set({ translations: { ...site.translations, [language]: { ...own(language), ...patch } } });

let problem = $state('');
function apply(mutate: (draft: SiteStyle) => void): void {
  const tried = trySiteStyle(siteStyle, mutate, t.style.invalid);
  problem = tried.problem;
  if (tried.siteStyle) onsitestyle(tried.siteStyle);
}
/** What else the header shows (ADR 0085 d3): kept with the site, an empty choice left out. */
function setHeader(patch: Partial<Record<keyof SiteHeader, string | boolean>>): void {
  const next: Record<string, unknown> = { ...site.header, ...patch };
  for (const [key, value] of Object.entries(next)) if (!value) delete next[key];
  const { header: _was, ...rest } = site;
  onsite(Object.keys(next).length ? { ...rest, header: next as SiteHeader } : (rest as Site));
}
const setFlag = (flag: 'over' | 'shrink', on: boolean): void =>
  apply((d) => {
    if (on) d.layout.header[flag] = true;
    else delete d.layout.header[flag];
  });
const setMenu = (key: 'current' | 'phone', value: string): void =>
  apply((d) => {
    // The first choice is how a menu looked before, kept as an absence.
    if (value === (key === 'current' ? MENU_CURRENT[0] : MENU_PHONE[0])) delete d.layout.menu[key];
    else (d.layout.menu as Record<string, string>)[key] = value;
  });
/** The header on a phone (ADR 0118 d1): each list's first value is how it was before, kept as an absence. */
const setPhone = (key: keyof HeaderPhone, value: string): void =>
  apply((d) => {
    const first = key === 'button' ? PHONE_BUTTON[0] : key === 'logo' ? 'same' : PHONE_TOOLS[0];
    const next: Record<string, string> = { ...d.layout.header.phone };
    if (value === first) delete next[key];
    else next[key] = value;
    if (Object.keys(next).length) d.layout.header.phone = next as HeaderPhone;
    else delete d.layout.header.phone;
  });
const phone = $derived(siteStyle.layout.header.phone ?? {});
const hasPhone = $derived(!!site.business?.phone);
const setStyle = (part: 'header' | 'menu' | 'bar', style: BlockStyle): void =>
  apply((d) => {
    if (Object.keys(style).length) d.layout[part].style = style;
    else delete d.layout[part].style;
  });

/** Whether visitor accounts are on: the menu may then lead to "My account" (ADR 0064 d4, d8). */
let accounts = $state(false);
onMount(() => {
  api.visitors().then((shown) => (accounts = shown.settings.on)).catch(() => {});
});
</script>

<p class="hint">{t.look.headerIntro}</p>
{#if problem}<p class="bad problem" role="alert">{problem}</p>{/if}

<label class="switch" data-header-sticky>
  <input type="checkbox" role="switch" checked={siteStyle.layout.header.sticky} onchange={(e) => apply((d) => { d.layout.header.sticky = e.currentTarget.checked; })} data-layout-sticky />
  <span><strong>{t.layout.sticky}</strong><small>{t.layout.stickyHint}</small></span>
</label>
{#if siteStyle.layout.header.sticky}
  <label class="switch" data-header-shrink>
    <input type="checkbox" role="switch" checked={siteStyle.layout.header.shrink === true} onchange={(e) => setFlag('shrink', e.currentTarget.checked)} data-layout-shrink />
    <span><strong>{t.layout.shrink}</strong><small>{t.layout.shrinkHint}</small></span>
  </label>
{/if}

<h3>{t.look.says}</h3>
<div class="field">
  <ImageField label={t.site.logo} value={site.logo} named={false} onchange={(logo) => set({ logo: logo.src ? logo : null })} />
  <small>{t.site.logoHint}</small>
  {#if site.logo || site.logoDark}
    <ImageField label={t.site.logoDark} value={site.logoDark ?? null} named={false} onchange={(logo) => { const next: Site = { ...site }; if (logo.src) next.logoDark = logo; else delete next.logoDark; onsite(next); }} />
    <small>{t.site.logoDarkHint}</small>
    <!-- The logo's height (ADR 0149 d4): drawn at once on the canvas; a smaller one on a phone when the style says so. -->
    <label class="logo-size">
      <span>{t.site.logoSize}</span>
      <input type="range" min={LOGO_SIZE_MIN} max={LOGO_SIZE_MAX} step="4" value={site.logoSize ?? LOGO_SIZE_DEFAULT} oninput={(e) => { const n = Number(e.currentTarget.value); const next: Site = { ...site }; if (n === LOGO_SIZE_DEFAULT) delete next.logoSize; else next.logoSize = n; onsite(next); }} data-logo-size />
      <output>{site.logoSize ?? LOGO_SIZE_DEFAULT} px</output>
    </label>
  {/if}
</div>

<div class="field" data-menu-builder>
  <span class="label">{t.menu.title}</span>
  <MenuBuilder {site} {pages} {lists} {accounts} nodes={site.menu} onchange={(menu) => set({ menu })} />
</div>

<fieldset class="field" data-site-action>
  <legend>{t.site.action}</legend>
  <label><span>{t.inspector.linkLabel}</span>
    <input type="text" maxlength="80" value={site.action?.label ?? ''} oninput={(e) => set({ action: link(site.action, { label: e.currentTarget.value }) })} />
  </label>
  <label><span>{t.inspector.linkHref}</span>
    <input type="text" list="popup-links" value={site.action?.href ?? ''} oninput={(e) => set({ action: link(site.action, { href: e.currentTarget.value }) })} />
  </label>
</fieldset>

<div class="field" data-header-bar>
  <label><span class="label">{t.layout.bar}</span>
    <select value={site.header?.bar ?? ''} onchange={(e) => setHeader({ bar: e.currentTarget.value })} data-site-bar>
      <option value="">{t.layout.barNone}</option>
      {#each sections as section (section.slug)}<option value={section.slug}>{section.title}</option>{/each}
    </select>
  </label>
  <small>{t.layout.barHint}</small>
</div>

<label class="switch" data-header-search>
  <input type="checkbox" role="switch" checked={site.header?.search === true} onchange={(e) => setHeader({ search: e.currentTarget.checked })} data-site-search />
  <span><strong>{t.layout.search}</strong><small>{t.layout.searchHint}</small></span>
</label>
{#if site.header?.search === true}<NeedsServer what="search" />{/if}
<label class={['switch', { off: !shop }]} data-header-cart>
  <input type="checkbox" role="switch" checked={site.header?.cart === true} disabled={!shop} onchange={(e) => setHeader({ cart: e.currentTarget.checked })} data-site-cart />
  <span><strong>{t.layout.cart}</strong><small>{shop ? t.layout.cartHint : t.layout.cartOff}</small></span>
</label>
<label class={['switch', { off: !site.business?.profiles?.length }]} data-header-social>
  <input type="checkbox" role="switch" checked={site.header?.social === true} disabled={!site.business?.profiles?.length && site.header?.social !== true} onchange={(e) => setHeader({ social: e.currentTarget.checked })} data-site-social />
  <span><strong>{t.layout.social}</strong><small>{site.business?.profiles?.length ? t.layout.socialHint : t.layout.socialOff}</small></span>
</label>

{#each site.languages as language (language)}
  <fieldset class="field" data-own-action={language}>
    <legend>{say(t.look.actionIn, { language: languageName(language) })}</legend>
    <label><span>{t.inspector.linkLabel}</span>
      <input type="text" maxlength="80" value={own(language).action?.label ?? ''} oninput={(e) => setOwn(language, { action: link(own(language).action, { label: e.currentTarget.value }) })} />
    </label>
    <label><span>{t.inspector.linkHref}</span>
      <input type="text" list="popup-links" value={own(language).action?.href ?? ''} oninput={(e) => setOwn(language, { action: link(own(language).action, { href: e.currentTarget.value }) })} />
    </label>
    <small>{t.site.inLanguageHint}</small>
  </fieldset>
{/each}

<h3>{t.look.looks}</h3>
<fieldset class="field arrangements" data-layout="header">
  <legend>{t.layout.arrangement}</legend>
  <div class="choices">
    {#each HEADER_ARRANGEMENTS as name (name)}
      <label class={['choice', { on: siteStyle.layout.header.arrangement === name }]}>
        <input type="radio" name="header-arrangement" value={name} checked={siteStyle.layout.header.arrangement === name} onchange={() => apply((d) => { d.layout.header.arrangement = name; })} data-layout-header={name} />
        <span class="pic {name}" aria-hidden="true"><i class="logo"></i><i class="nav"></i><i class="nav"></i><i class="nav"></i></span>
        <span>{t.layout.arrangements[name] ?? name}</span>
      </label>
    {/each}
  </div>
</fieldset>

<label class="switch" data-header-over>
  <input type="checkbox" role="switch" checked={siteStyle.layout.header.over === true} onchange={(e) => setFlag('over', e.currentTarget.checked)} data-layout-over />
  <span><strong>{t.layout.over}</strong><small>{t.layout.overHint}</small></span>
</label>

<h3>{t.layout.onPhone}</h3>
<p class="hint">{t.layout.onPhoneHint}</p>
<div data-header-phone>
  <label class={['switch', { off: !hasPhone }]} data-header-call>
    <input type="checkbox" role="switch" checked={site.header?.call === true} disabled={!hasPhone && site.header?.call !== true} onchange={(e) => setHeader({ call: e.currentTarget.checked })} data-site-call />
    <span><strong>{t.layout.call}</strong><small>{hasPhone ? t.layout.callHint : t.layout.callOff}</small></span>
  </label>
  {#if site.header?.search === true}
    <label class="field" data-phone-search><span class="label">{t.layout.phoneSearch}</span>
      <select value={phone.search ?? PHONE_TOOLS[0]} onchange={(e) => setPhone('search', e.currentTarget.value)} data-layout-phone-search>
        {#each PHONE_TOOLS as name (name)}<option value={name}>{t.layout.phoneTools[name] ?? name}</option>{/each}
      </select>
    </label>
  {/if}
  {#if site.header?.cart === true && shop}
    <label class="field" data-phone-cart><span class="label">{t.layout.phoneCart}</span>
      <select value={phone.cart ?? PHONE_TOOLS[0]} onchange={(e) => setPhone('cart', e.currentTarget.value)} data-layout-phone-cart>
        {#each PHONE_TOOLS as name (name)}<option value={name}>{t.layout.phoneTools[name] ?? name}</option>{/each}
      </select>
    </label>
  {/if}
  <label class="switch" data-phone-logo>
    <input type="checkbox" role="switch" checked={phone.logo === 'smaller'} onchange={(e) => setPhone('logo', e.currentTarget.checked ? 'smaller' : 'same')} data-layout-phone-logo />
    <span><strong>{t.layout.phoneLogo}</strong><small>{t.layout.phoneLogoHint}</small></span>
  </label>
  {#if site.action?.href}
    <label class="field" data-phone-button><span class="label">{t.layout.phoneButton}</span>
      <select value={phone.button ?? PHONE_BUTTON[0]} onchange={(e) => setPhone('button', e.currentTarget.value)} data-layout-phone-button>
        {#each PHONE_BUTTON as name (name)}<option value={name}>{t.layout.phoneButtons[name] ?? name}</option>{/each}
      </select>
    </label>
  {/if}
</div>

<details class="more" data-header-more>
  <summary>{t.look.more}</summary>
<fieldset class="field" data-menu-current>
  <legend>{t.layout.current}</legend>
  <select aria-label={t.layout.current} value={siteStyle.layout.menu.current ?? MENU_CURRENT[0]} onchange={(e) => setMenu('current', e.currentTarget.value)} data-layout-current>
    {#each MENU_CURRENT as name (name)}<option value={name}>{t.layout.currents[name] ?? name}</option>{/each}
  </select>
</fieldset>
<fieldset class="field" data-menu-phone>
  <legend>{t.layout.phone}</legend>
  <select aria-label={t.layout.phone} value={siteStyle.layout.menu.phone ?? MENU_PHONE[0]} onchange={(e) => setMenu('phone', e.currentTarget.value)} data-layout-phone>
    {#each MENU_PHONE as name (name)}<option value={name}>{t.layout.phones[name] ?? name}</option>{/each}
  </select>
</fieldset>
<details>
  <summary>{t.look.headerColours}</summary>
  <div data-layout-style="header">
    <StyleEditor style={siteStyle.layout.header.style} {siteStyle} onstyle={(style) => setStyle('header', style)} defaultLabel={t.siteStyle.unset} />
  </div>
</details>
<details>
  <summary>{t.menu.panel}</summary>
  <p class="hint">{t.look.menuPanelHint}</p>
  <div data-layout-style="menu">
    <StyleEditor style={siteStyle.layout.menu.style} {siteStyle} onstyle={(style) => setStyle('menu', style)} defaultLabel={t.siteStyle.unset} />
  </div>
</details>
<details>
  <summary>{t.layout.barColours}</summary>
  <div data-layout-style="bar">
    <StyleEditor style={siteStyle.layout.bar.style} {siteStyle} onstyle={(style) => setStyle('bar', style)} defaultLabel={t.siteStyle.unset} />
  </div>
</details>
</details>

<style>
  h3 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--primary); }
  .label { display: block; font: var(--title-s); margin-bottom: var(--sp-1); }
  .problem { position: sticky; top: calc(-1 * var(--sp-4)); z-index: 1; margin: 0 calc(-1 * var(--sp-4)) var(--sp-3); padding: var(--sp-2) var(--sp-4); background: var(--error-container); color: var(--on-error-container); }
  .switch { display: flex; gap: var(--sp-3); align-items: center; justify-content: space-between; padding: var(--sp-3) var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface-lowest); cursor: pointer; }
  .switch strong { display: block; font: var(--title-s); }
  .switch small { display: block; color: var(--on-surface-variant); margin-top: 2px; }
  /* The switch: the thumb grows and moves when it is on. */
  .switch input { appearance: none; order: 2; flex: none; width: 52px; height: 32px; margin: 0; border: 2px solid var(--outline); border-radius: var(--shape-full); background: var(--surface-highest); position: relative; cursor: pointer; transition: background var(--dur-medium) var(--ease-standard), border-color var(--dur-medium) var(--ease-standard); }
  .switch input::after { content: ''; position: absolute; top: 50%; left: 6px; width: 16px; height: 16px; border-radius: 50%; background: var(--outline); transform: translateY(-50%); transition: all var(--dur-medium) var(--ease-decel); }
  .switch input:checked { background: var(--primary); border-color: var(--primary); }
  .switch input:checked::after { left: 22px; width: 24px; height: 24px; background: var(--on-primary); }
  .switch input:active::after { left: 2px; width: 28px; height: 28px; }
  .switch input:checked:active::after { left: 18px; }
  .switch + .switch, .switch + .field, .field + .switch, .field + .field { margin-top: var(--sp-2); }
  .switch.off { opacity: 0.65; cursor: default; }
  select { width: 100%; }
  .more > summary { color: var(--primary); }
  .choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-2); }
  .choice { display: grid; gap: var(--sp-1); justify-items: center; padding: var(--sp-2) var(--sp-1); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); font: var(--label-m); text-align: center; cursor: pointer; background: var(--surface-lowest); transition: background-color var(--dur-short-2) var(--ease-standard); }
  .choice:hover { background: color-mix(in oklch, var(--on-surface) var(--state-hover), var(--surface-lowest)); }
  .choice.on { border: 2px solid var(--primary); padding: calc(var(--sp-2) - 1px) calc(var(--sp-1) - 1px); background: var(--secondary-container); color: var(--on-secondary-container); }
  .choice input { position: absolute; opacity: 0; pointer-events: none; }
  .choice:has(input:focus-visible) { outline: 3px solid var(--primary); outline-offset: 2px; }
  .pic { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; width: 100%; max-width: 72px; height: 30px; padding: var(--sp-1); border-radius: var(--shape-xs); background: var(--surface-container); }
  .pic i { display: block; height: 5px; border-radius: 2px; background: var(--outline-variant); }
  .pic .logo { width: 18px; background: var(--primary); }
  .pic .nav { width: 9px; }
  .pic.inline .logo { margin-inline-end: auto; }
  .pic.centered, .pic.stacked { justify-content: center; }
  .pic.centered .logo, .pic.stacked .logo { flex-basis: 100%; max-width: 18px; margin: 0 calc(50% - 9px); }
  .pic.stacked { align-content: center; }
  .pic.stacked .logo { width: 24px; max-width: 24px; margin: 0 calc(50% - 12px); }
  .pic.menu-centre .logo { margin-inline-end: auto; }
  .pic.menu-centre .nav:nth-of-type(4) { margin-inline-start: auto; }
  .pic.logo-centre { justify-content: center; }
  .pic.logo-centre .logo { order: 2; margin: 0 var(--sp-1); }
  .pic.logo-centre .nav:nth-of-type(2), .pic.logo-centre .nav:nth-of-type(3) { order: 1; }
  .pic.logo-centre .nav:nth-of-type(4) { order: 3; }
  details { margin: var(--sp-3) 0; border: 1px solid var(--outline-variant); border-radius: var(--shape-md); padding: var(--sp-2) var(--sp-3); }
  summary { cursor: pointer; font: var(--title-s); min-height: var(--target-dense); display: flex; align-items: center; }
  details[open] > summary { margin-bottom: var(--sp-3); }
  .logo-size { display: grid; grid-template-columns: auto 1fr 4rem; align-items: center; gap: var(--sp-2); }
  .logo-size output { text-align: end; font-variant-numeric: tabular-nums; }
</style>
