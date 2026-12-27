<script lang="ts">
/**
 * The site's settings (ADR 0082 d6): who it is, its languages and address,
 * what search engines are told, and how it works (forms, accounts, the shop,
 * e-mail, old addresses, speed). What it says around every page (logo, menu,
 * footer) and how it looks are in Design.
 */
import { type Business, BUSINESS_KINDS, cleanBusiness, cleanOutsideFormsAddress, WEEKDAYS, cleanRobots, languageName, MAX_LANGUAGES, prefixOf, type ShopSettings, type Site, verificationCode } from '../core/index.ts';
import { untrack } from 'svelte';
import type { ExtensionInfo, LanguageInfo, OfferedLanguage } from './api.ts';
import PlacedViews from './PlacedViews.svelte';
import ImageField from './ImageField.svelte';
import { say, t } from './messages.ts';

let {
  site,
  languages = [],
  offered = [],
  ondownload,
  onchange,
  onadminlanguage,
  shop,
  onshop,
  extensions = [],
  onopen,
}: {
  site: Site;
  languages?: LanguageInfo[];
  /** The community's languages not downloaded yet (ADR 0137 d4): choosing one downloads it first. */
  offered?: OfferedLanguage[];
  ondownload?: (language: string) => Promise<boolean>;
  onchange: (site: Site) => void;
  /** The admin's words are read when it starts, so choosing its language saves and opens it again. */
  onadminlanguage?: (language: string) => void;
  /** The shop's settings (ADR 0065), and what to do once they are saved: the site is read again. */
  shop?: ShopSettings;
  onshop?: () => void;
  /** The extensions, whose settings are sections here (ADR 0089 d2), and how one opens another of its views. */
  extensions?: readonly ExtensionInfo[];
  onopen?: (name: string, view: string) => void;
} = $props();
/** A language's name, with how much is translated and, until people reviewed 90% of it, that they have not (ADR 0137 d7). */
const named = (l: { name: string; coverage?: number; translated?: number; reviewed: number }): string => {
  const share = l.coverage ?? l.translated ?? 1;
  const notes = [share < 1 ? say(t.site.partial, { count: Math.floor(share * 100) }) : '', l.reviewed < 0.9 ? t.site.notReviewed : ''].filter(Boolean);
  return notes.length ? `${l.name} (${notes.join(', ')})` : l.name;
};
/** A language of the community's list is downloaded before the site or the admin is set to it; false when that failed. */
const fetched = async (language: string): Promise<boolean> => (offered.some((o) => o.language === language) && ondownload ? ondownload(language) : true);

const set = (patch: Partial<Site>): void => onchange({ ...site, ...patch });
/** The business as a place people come to (ADR 0061 d2): each part cleaned as it is left, so the field shows what is kept. */
const business = $derived(site.business ?? {});
const setBusiness = (patch: Record<string, unknown>): void => set({ business: cleanBusiness({ ...business, ...patch }) });
/** Where the forms' messages go (ADR 0086 d6): to Uhlaka, to a Uhlaka form service elsewhere, or to an outside service, never the default. */
// Read once: the choice stays while its address is still being typed.
let formsTo = $state<'uhlaka' | 'service' | 'outside'>(untrack(() => (site.formsOutside ? 'outside' : site.forms ? 'service' : 'uhlaka')));
let outsideTyped = $state(untrack(() => site.formsOutside ?? ''));
const outsideWrong = $derived(outsideTyped.trim() !== '' && !cleanOutsideFormsAddress(outsideTyped));
const chooseFormsTo = (to: 'uhlaka' | 'service' | 'outside'): void => {
  formsTo = to;
  if (to === 'uhlaka') set({ forms: '', formsOutside: undefined });
  else if (to === 'service') set({ formsOutside: undefined });
  else set({ forms: '', ...(cleanOutsideFormsAddress(outsideTyped) ? { formsOutside: cleanOutsideFormsAddress(outsideTyped) } : {}) });
};
const setOutside = (value: string): void => {
  outsideTyped = value.trim();
  const clean = cleanOutsideFormsAddress(outsideTyped);
  set({ forms: '', formsOutside: clean || undefined });
};
let adding = $state('');
/** The site's languages already (main and others), by address prefix: they are not offered again to add. */
const taken = $derived(new Set([site.language, ...site.languages].map(prefixOf)));
const free = (l: { language: string }): boolean => !taken.has(prefixOf(l.language));
const addLanguage = async (): Promise<void> => {
  const language = adding.trim();
  if (language && taken.has(prefixOf(language))) {
    adding = '';
    return;
  }
  if (!language || !(await fetched(language))) return;
  set({ languages: [...site.languages, language] });
  adding = '';
};
import Performance from './Performance.svelte';
import ShopSettingsPanel from './ShopSettings.svelte';
import Visitors from './Visitors.svelte';
import EmailSettings from './EmailSettings.svelte';
import Services from './Services.svelte';
import SchemeChoice from './SchemeChoice.svelte';
import Redirects from './Redirects.svelte';
import NeedsServer from './NeedsServer.svelte';
</script>

<label class="field">
  <span>{t.site.name}</span>
  <input type="text" maxlength="120" value={site.name} oninput={(e) => e.currentTarget.value.trim() && set({ name: e.currentTarget.value })} data-site-name />
</label>
<label class="field">
  <span>{t.site.language}</span>
  <input type="text" maxlength="20" value={site.language} list="cms-languages" onchange={async (e) => {
    const language = e.currentTarget.value.trim();
    if (await fetched(language)) set({ language });
  }} data-site-language />
  <datalist id="cms-languages">{#each languages as l (l.language)}<option value={l.language}>{named(l)}</option>{/each}{#each offered as l (l.language)}<option value={l.language}>{named(l)} · {t.site.toDownload}</option>{/each}</datalist>
  <small>{t.site.languageHint}</small>
</label>
<fieldset class="field" data-site-languages>
  <legend>{t.site.otherLanguages}</legend>
  {#each site.languages as language (language)}
    <div class="custom" data-site-other={language}>
      <span class="grow">{languageName(language)} <small>/{prefixOf(language)}/</small></span>
      <button type="button" class="quiet" onclick={() => set({ languages: site.languages.filter((l) => l !== language) })} data-language-remove>{t.inspector.remove}</button>
    </div>
  {/each}
  {#if site.languages.length < MAX_LANGUAGES}
    <div class="custom">
      <input type="text" maxlength="20" list="cms-other-languages" placeholder="ro, de, fr" bind:value={adding} onkeydown={(e) => e.key === 'Enter' && void addLanguage()} data-language-new />
      <button type="button" onclick={() => void addLanguage()} data-language-add>{t.inspector.add}</button>
      <datalist id="cms-other-languages">{#each languages.filter(free) as l (l.language)}<option value={l.language}>{named(l)}</option>{/each}{#each offered.filter(free) as l (l.language)}<option value={l.language}>{named(l)} · {t.site.toDownload}</option>{/each}</datalist>
    </div>
  {/if}
  <small>{t.site.otherLanguagesHint}</small>
</fieldset>
{#if site.languages.length}
  <label class="check">
    <input type="checkbox" checked={site.visitorLanguage !== false} onchange={(e) => set({ visitorLanguage: e.currentTarget.checked ? undefined : false })} data-site-visitor-language />
    <span>{t.site.visitorLanguage}</span>
  </label>
  <small>{t.site.visitorLanguageHint}</small>
  {#if site.visitorLanguage !== false}<NeedsServer what="language" />{/if}
{/if}
<label class="field">
  <span>{t.site.adminLanguage}</span>
  <select
    value={site.adminLanguage}
    onchange={async (e) => {
      const language = e.currentTarget.value;
      if (await fetched(language)) onadminlanguage?.(language);
    }}
    data-admin-language
  >
    <option value="">{t.site.sameAsSite}</option>
    {#each languages as l (l.language)}<option value={l.language}>{named(l)}</option>{/each}
    {#if offered.length}
      <optgroup label={t.site.toDownload}>{#each offered as l (l.language)}<option value={l.language}>{named(l)}</option>{/each}</optgroup>
    {/if}
  </select>
</label>
{#if offered.length || languages.some((l) => l.reviewed < 0.9)}<small data-languages-community>{t.site.communityHint}</small>{/if}
<SchemeChoice />
<label class="field">
  <span>{t.site.url}</span>
  <input type="url" value={site.url} onchange={(e) => set({ url: e.currentTarget.value.trim() })} />
  <small>{t.site.urlHint}</small>
</label>

<h3>{t.site.sharing}</h3>
<div class="field">
  <ImageField label={t.site.shareImage} value={site.shareImage ?? null} onchange={(image) => set({ shareImage: image.src ? image : undefined })} />
  <small>{t.site.shareImageHint}</small>
</div>
<div class="field">
  <ImageField label={t.site.icon} value={site.icon ?? null} onchange={(image) => set({ icon: image.src ? image : undefined })} />
  <small>{t.site.iconHint}</small>
</div>
<label class="check">
  <input type="checkbox" checked={site.breadcrumbs !== false} onchange={(e) => set({ breadcrumbs: e.currentTarget.checked ? undefined : false })} data-site-breadcrumbs />
  <span>{t.site.breadcrumbs}</span>
</label>
<small>{t.site.breadcrumbsHint}</small>
<label class="field"><span>{t.site.verifyGoogle}</span>
  <input type="text" maxlength="300" value={site.verify?.google ?? ''} onchange={(e) => set({ verify: { ...site.verify, google: verificationCode(e.currentTarget.value) || undefined } })} data-site-verify-google />
</label>
<label class="field"><span>{t.site.verifyBing}</span>
  <input type="text" maxlength="300" value={site.verify?.bing ?? ''} onchange={(e) => set({ verify: { ...site.verify, bing: verificationCode(e.currentTarget.value) || undefined } })} data-site-verify-bing />
</label>
<small>{t.site.verifyHint}</small>
<label class="field"><span>{t.site.robots}</span>
  <textarea rows="3" maxlength="5000" value={site.robots ?? ''} onchange={(e) => set({ robots: cleanRobots(e.currentTarget.value) || undefined })} data-site-robots></textarea>
</label>
<small>{t.site.robotsHint}</small>
<label class="check">
  <input type="checkbox" checked={site.indexNow === true} onchange={(e) => set({ indexNow: e.currentTarget.checked ? true : undefined })} data-site-indexnow />
  <span>{t.site.indexNow}</span>
</label>
<small>{t.site.indexNowHint}</small>
<label class="check">
  <input type="checkbox" checked={site.data !== false} onchange={(e) => set({ data: e.currentTarget.checked ? undefined : false })} data-site-data />
  <span>{t.site.data}</span>
</label>
<small>{t.site.dataHint}</small>

<details class="business" data-business>
  <summary>{t.business.heading}</summary>
  <p class="hint">{t.business.intro}</p>
  <label class="field"><span>{t.business.kind}</span>
    <select value={business.kind ?? ''} onchange={(e) => setBusiness({ kind: (e.currentTarget.value || undefined) as Business['kind'] })} data-business-kind>
      <option value="">{t.business.kindNone}</option>
      {#each BUSINESS_KINDS as kind}<option value={kind}>{t.business.kinds[kind] ?? kind}</option>{/each}
    </select>
  </label>
  {#each ['street', 'city', 'region', 'postalCode', 'country', 'phone', 'email', 'priceRange', 'currency'] as const as key}
    <label class="field"><span>{t.business[key]}</span>
      <input type="text" maxlength="200" value={business[key] ?? ''} onchange={(e) => setBusiness({ [key]: e.currentTarget.value })} data-business-field={key} />
    </label>
  {/each}
  <p class="label">{t.business.hours}</p>
  {#each WEEKDAYS as day, i}
    <label class="day"><span>{t.business.days[day] ?? day}</span>
      <input type="text" maxlength="60" placeholder={t.business.closed} value={business.hours?.[i] ?? ''} onchange={(e) => setBusiness({ hours: Array.from({ length: 7 }, (_, j) => (j === i ? e.currentTarget.value : (business.hours?.[j] ?? ''))) })} data-business-day={i} />
    </label>
  {/each}
  <small>{t.business.hoursHint}</small>
  <label class="field"><span>{t.business.profiles}</span>
    <textarea rows="3" maxlength="3200" value={(business.profiles ?? []).join('\n')} onchange={(e) => setBusiness({ profiles: e.currentTarget.value.split(/\s+/).filter(Boolean) })} data-business-profiles></textarea>
  </label>
  <small>{t.business.profilesHint}</small>
</details>

<h3>{t.site.forms}</h3>
<fieldset class="forms-to" data-forms-to>
  <legend>{t.site.formsTo}</legend>
  <label class="choice"><input type="radio" name="forms-to" value="uhlaka" checked={formsTo === 'uhlaka'} onchange={() => chooseFormsTo('uhlaka')} />
    <span><strong>{t.site.formsToUhlaka}</strong><small>{t.site.formsToUhlakaHint}</small></span></label>
  <label class="choice"><input type="radio" name="forms-to" value="service" checked={formsTo === 'service'} onchange={() => chooseFormsTo('service')} />
    <span><strong>{t.site.formsToService}</strong><small>{t.site.formsToServiceHint}</small></span></label>
  <label class="choice"><input type="radio" name="forms-to" value="outside" checked={formsTo === 'outside'} onchange={() => chooseFormsTo('outside')} />
    <span><strong>{t.site.formsToOutside}</strong><small>{t.site.formsToOutsideHint}</small></span></label>
</fieldset>
{#if formsTo === 'service'}
  <label class="field">
    <span>{t.site.formsAddress}</span>
    <input type="text" inputmode="url" value={site.forms} onchange={(e) => set({ forms: e.currentTarget.value.trim() })} data-site-forms />
    <small>{t.site.formsHint}</small>
  </label>
{:else if formsTo === 'outside'}
  <label class="field">
    <span>{t.site.formsOutsideAddress}</span>
    <input type="text" inputmode="url" placeholder="https://formspree.io/f/…" value={outsideTyped} onchange={(e) => setOutside(e.currentTarget.value)} aria-invalid={outsideWrong} data-site-forms-outside />
    {#if outsideWrong}<small class="wrong" role="alert">{t.site.formsOutsideWrong}</small>{/if}
  </label>
  <p class="notice" data-forms-outside-note>{t.site.formsOutsideNote}</p>
{/if}
{#if formsTo !== 'outside'}
  <label class="field">
    <span>{t.site.keep}</span>
    <input type="number" min="1" max="3650" value={site.keepMessages} onchange={(e) => set({ keepMessages: Number(e.currentTarget.value) })} data-site-keep />
  </label>
{/if}
<label class="check">
  <input type="checkbox" checked={site.embedsAtOnce !== true} onchange={(e) => set({ embedsAtOnce: e.currentTarget.checked ? undefined : true })} data-site-embeds-ask />
  <span>{t.site.embedsAsk}</span>
</label>
<small>{t.site.embedsAskHint}</small>

<Services {site} onchange={(services) => set({ services })} />

<Visitors languages={[site.language, ...site.languages]} />

{#if shop}<ShopSettingsPanel settings={shop} onchange={() => onshop?.()} {extensions} {onopen} />{/if}

<PlacedViews {extensions} place="settings" {onopen} />

<EmailSettings />

<Redirects />

<Performance />

<p class="hint">{t.site.live}</p>

<style>
  h3 { margin: var(--sp-5) 0 var(--sp-2); font: var(--title-s); }
  .grow { flex: 1; }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-3); }
  .check span { margin: 0; }
  .business { margin: var(--sp-4) 0; }
  .business summary { cursor: pointer; font: var(--title-s); }
  .day { display: grid; grid-template-columns: 7rem 1fr; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-1); }
  .label { margin: var(--sp-3) 0 var(--sp-1); }
  .forms-to { border: 0; padding: 0; margin: 0 0 var(--sp-3); }
  .forms-to legend { font: var(--body-m); margin-bottom: var(--sp-2); }
  .forms-to .choice { display: flex; align-items: flex-start; gap: var(--sp-2); margin-bottom: var(--sp-2); cursor: pointer; }
  .forms-to .choice input { margin-top: 0.2rem; }
  .forms-to .choice span { display: grid; gap: 2px; }
  .forms-to small { color: var(--on-surface-variant); }
  .wrong { color: var(--error); }
  .notice { padding: var(--sp-3); border-radius: var(--shape-md); background: var(--warning-container); color: var(--on-warning-container); font: var(--body-s); }
</style>
