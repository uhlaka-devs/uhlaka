<script lang="ts">
/**
 * Settings → Deploy as static site (ADR 0086 d2, d3, d4), as the record's
 * sketch draws it: how visitors reach the site, as two cards; when it is
 * files on a host, the host set once in three steps (where, the key, which
 * site), one at a time; the upload by itself after each publish; the last
 * uploads. The owner's only; the key is shown back as `***`.
 */
import { onMount } from 'svelte';
import type { Site } from '../core/index.ts';
import { api, type HostSite, type UploadSettings, type UploadShown } from './api.ts';
import { say, t } from './messages.ts';

let {
  site,
  last = '',
  onaddress,
  onchanged,
}: {
  site: Site;
  /** When the last upload ended: the history is read again after each. */
  last?: string;
  onaddress?: (url: string) => void;
  onchanged?: () => void;
} = $props();

const NETLIFY_TOKENS = 'https://app.netlify.com/user/applications#personal-access-tokens';
const EMPTY_HOST = { kind: 'netlify' as const, folder: '', token: '', siteId: '', siteName: '', address: '', label: '' };
/** The hosts of the record, in its order; the ones not built yet are shown, and cannot be chosen. */
const HOSTS = [
  { id: 'netlify', ready: true },
  { id: 'cloudflare', ready: false },
  { id: 'github', ready: false },
  { id: 'ftp', ready: false },
  { id: 'folder', ready: true },
] as const;

let shown = $state<UploadShown | null>(null);
let settings = $state<UploadSettings | null>(null);
let step = $state(1);
let busy = $state('');
let problem = $state('');
let note = $state('');
let tested = $state<{ ok: boolean; error: string; who?: string } | null>(null);
let sites = $state<HostSite[] | null>(null);
/** What a static host will not do on this site, said before it is chosen (d2). */
let loses = $state<string[] | null>(null);

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function show(next: UploadShown): void {
  shown = next;
  settings = { ...next.settings, host: next.settings.host ? { ...next.settings.host } : null };
}

async function attempt(what: string, work: () => Promise<void>): Promise<void> {
  busy = what;
  problem = '';
  note = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = '';
  }
}

async function readLoses(): Promise<void> {
  try {
    loses = (await api.check()).check.server ?? [];
  } catch {
    loses = null;
  }
}

onMount(() =>
  void attempt('load', async () => {
    show(await api.deploy());
    if (settings?.reach === 'files') await readLoses();
  }),
);

// An upload ended (by the button, or by itself): its line joins the history.
let seen = '';
$effect(() => {
  const at = last;
  if (!at || at === seen || !shown) return;
  seen = at;
  void api.deploy().then((next) => shown && (shown = { ...shown, history: next.history, status: next.status }));
});

const host = $derived(settings?.host ?? null);
/** A folder needs no key and no site: its second step is the folder itself, and there is no third. */
const steps = $derived(host?.kind === 'folder' ? [t.deploy.steps.where, t.deploy.steps.folder] : [t.deploy.steps.where, t.deploy.steps.key, t.deploy.steps.site]);
const setHost = (patch: Partial<NonNullable<UploadSettings['host']>>): void => {
  if (!settings) return;
  settings = { ...settings, host: { ...EMPTY_HOST, ...(settings.host ?? {}), ...patch } };
  tested = null;
};
function choose(reach: 'served' | 'files'): void {
  if (!settings) return;
  settings = { ...settings, reach, host: reach === 'files' ? (settings.host ?? { ...EMPTY_HOST }) : settings.host };
  if (reach === 'files') void readLoses();
}
function kind(next: 'netlify' | 'folder'): void {
  if (!settings) return;
  // Another host starts from nothing of the old one's, its key least of all.
  if (host?.kind !== next) settings = { ...settings, host: { ...EMPTY_HOST, kind: next } };
  sites = null;
  tested = null;
  step = 2;
}

const save = () =>
  attempt('save', async () => {
    show(await api.setDeploy(settings as UploadSettings));
    note = t.deploy.saved;
    onchanged?.();
  });
const test = () =>
  attempt('test', async () => {
    tested = (await api.testDeploy(settings as UploadSettings)).test;
  });
const loadSites = (create = false) =>
  attempt('sites', async () => {
    const answer = await api.hostSites(settings as UploadSettings, create);
    sites = answer.sites;
    if (answer.made) pick(answer.made.id);
  });
function pick(id: string): void {
  const chosen = sites?.find((s) => s.id === id);
  setHost({ siteId: chosen?.id ?? '', siteName: chosen?.name ?? '', address: chosen?.address ?? '' });
}
const testedSays = (result: { ok: boolean; error: string; who?: string }): string =>
  !result.ok ? say(t.deploy.untested, { error: result.error }) : !result.who ? t.deploy.tested : host?.kind === 'folder' ? say(t.deploy.testedWhere, { who: result.who }) : say(t.deploy.testedWho, { who: result.who });
/** The first line of the Netlify steps, with the link where the record's sketch puts it. */
const [netlifyBefore, netlifyAfter] = t.deploy.netlify1.split('{link}');
</script>

<section class="deploy" data-deploy>
  <h2>{t.deploy.reach}</h2>
  {#if settings}
    <div class="cards two" role="radiogroup" aria-label={t.deploy.reach}>
      <button type="button" class="card" class:sel={settings.reach === 'served'} role="radio" aria-checked={settings.reach === 'served'} onclick={() => choose('served')} data-deploy-reach="served">
        <strong>{t.deploy.served}</strong><small>{t.deploy.servedHint}</small>
      </button>
      <button type="button" class="card" class:sel={settings.reach === 'files'} role="radio" aria-checked={settings.reach === 'files'} onclick={() => choose('files')} data-deploy-reach="files">
        <strong>{t.deploy.files}</strong><small>{t.deploy.filesHint}</small>
      </button>
    </div>

    {#if settings.reach === 'files'}
      {#if loses}
        <div class:loses={loses.length > 0} data-deploy-loses>
          {#if loses.length}
            <p>{t.deploy.loses}</p>
            <ul>{#each loses as what (what)}<li data-server-only={what}>{t.check.serverOnly[what]}</li>{/each}</ul>
          {:else}
            <p class="hint">{t.deploy.losesNone}</p>
          {/if}
        </div>
      {/if}

      <h3>{t.deploy.heading}</h3>
      <p class="hint">{t.deploy.intro}</p>

      <div class="tabs" role="tablist" aria-label={t.deploy.heading}>
        {#each steps as name, i (name)}
          <button type="button" role="tab" class="tab" class:on={step === i + 1} aria-selected={step === i + 1} disabled={i > 0 && !host} onclick={() => (step = i + 1)} data-deploy-step={i + 1}>{i + 1} {name}</button>
        {/each}
      </div>

      {#if step === 1}
        <div class="cards three" role="radiogroup" aria-label={t.deploy.steps.where}>
          {#each HOSTS as h (h.id)}
            <button
              type="button"
              class="card"
              class:sel={host?.kind === h.id}
              role="radio"
              aria-checked={host?.kind === h.id}
              disabled={!h.ready}
              onclick={() => h.ready && kind(h.id as 'netlify' | 'folder')}
              data-deploy-host={h.id}>
              <strong>{t.deploy.hosts[h.id]}</strong>
              {#if !h.ready}<small>{t.deploy.soon}</small>{:else if h.id === 'folder'}<small>{t.deploy.folderCardHint}</small>{/if}
            </button>
          {/each}
        </div>
      {:else if step === 2 && host?.kind === 'folder'}
        <label class="field"><span>{t.deploy.folder}</span>
          <input type="text" value={host.folder} placeholder="/Users/ana/Dropbox/site" oninput={(e) => setHost({ folder: e.currentTarget.value })} data-deploy-folder />
          <small>{t.deploy.folderHint}</small>
        </label>
        <label class="field"><span>{t.deploy.label}</span>
          <input type="text" maxlength="60" value={host.label} placeholder="atelier-ana.ro" oninput={(e) => setHost({ label: e.currentTarget.value })} data-deploy-label />
          <small>{t.deploy.labelHint}</small>
        </label>
        <div class="row">
          <button type="button" onclick={test} disabled={busy !== '' || !host.folder.trim()} data-deploy-test>{busy === 'test' ? t.deploy.testing : t.deploy.test}</button>
          {#if tested}<span class="chip" class:good={tested.ok} class:bad={!tested.ok} role="status" data-deploy-tested>{#if tested.ok}✓ {/if}{testedSays(tested)}</span>{/if}
        </div>
      {:else if step === 2 && host?.kind === 'netlify'}
        <label class="field"><span>{t.deploy.token}</span>
          <input type="password" class="mono" autocomplete="new-password" value={host.token} placeholder="nfp_…" oninput={(e) => setHost({ token: e.currentTarget.value.trim() })} data-deploy-token />
        </label>
        <ol class="steps">
          <li>{netlifyBefore}<a href={NETLIFY_TOKENS} target="_blank" rel="noopener">app.netlify.com</a>{netlifyAfter}</li>
          <li>{t.deploy.netlify2}</li>
          <li>{t.deploy.netlify3}</li>
        </ol>
        <div class="row">
          <button type="button" onclick={test} disabled={busy !== '' || !host.token} data-deploy-test>{busy === 'test' ? t.deploy.testing : t.deploy.test}</button>
          {#if tested}<span class="chip" class:good={tested.ok} class:bad={!tested.ok} role="status" data-deploy-tested>{#if tested.ok}✓ {/if}{testedSays(tested)}</span>{/if}
        </div>
        <small class="hint">{t.deploy.keyKept}</small>
      {:else if step === 3 && host?.kind === 'netlify'}
        {#if sites}
          <label class="field"><span>{t.deploy.sitePick}</span>
            <select value={host.siteId} onchange={(e) => pick(e.currentTarget.value)} data-deploy-site>
              <option value="">{t.deploy.siteNone}</option>
              {#each sites as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
            </select>
          </label>
        {:else if host.siteId}
          <p data-deploy-site-chosen><strong>{host.siteName}</strong></p>
        {/if}
        <div class="row">
          <button type="button" onclick={() => loadSites()} disabled={busy !== '' || !host.token} data-deploy-sites>{t.deploy.sitesLoad}</button>
          <button type="button" onclick={() => loadSites(true)} disabled={busy !== '' || !host.token} data-deploy-new-site>{t.deploy.siteNew}</button>
        </div>
        {#if host.address}
          <p class="hint" data-deploy-address>{say(t.deploy.hostAddress, { address: host.address })}
            {#if !site.url}<button type="button" class="quiet" onclick={() => onaddress?.(host.address)} data-deploy-use-address>{t.deploy.useAddress}</button>{/if}
          </p>
        {/if}
      {/if}

      <label class="check"><input type="checkbox" bind:checked={settings.auto} data-deploy-auto /> {t.deploy.auto}</label>
      <small class="hint">{t.deploy.autoHint}</small>
    {/if}

    <div class="row">
      {#if settings.reach === 'files' && host && step < steps.length}
        <button type="button" onclick={() => (step += 1)} data-deploy-next>{t.deploy.next}</button>
      {/if}
      <button type="button" class="primary" onclick={save} disabled={busy !== ''} data-deploy-save>{t.deploy.save}</button>
    </div>

    {#if shown && settings.reach === 'files'}
      <h4>{t.deploy.history}</h4>
      {#if shown.history.length === 0}
        <p class="hint">{t.deploy.historyEmpty}</p>
      {:else}
        <ul class="history" data-deploy-history>
          {#each shown.history as one (one.at)}
            <li class:bad={!one.ok} data-upload-record={one.ok ? 'ok' : 'failed'}>
              <strong>{when(one.at)}</strong>
              <small>{one.host} · {one.by ? say(t.deploy.by, { name: one.by }) : t.deploy.byItself} · {one.ok ? say(t.deploy.historyRow, { changed: one.changed, removed: one.removed }) : `${t.deploy.failed} ${one.error}`}</small>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
  {#if note}<p class="good" role="status" data-deploy-note>{note}</p>{/if}
  {#if problem}<p class="bad" role="alert" data-deploy-problem>{problem}</p>{/if}
</section>

<style>
  .deploy { margin-bottom: var(--sp-6); padding-bottom: var(--sp-4); border-bottom: 1px solid var(--outline-variant); }
  h2 { font: var(--title-s); margin: 0 0 var(--sp-2); }
  h3 { font: var(--title-s); margin: var(--sp-5) 0 var(--sp-1); }
  h4 { font-size: var(--size-m); margin: var(--sp-4) 0 var(--sp-1); }
  .hint { color: var(--on-surface-variant); font-size: var(--size-m); }
  .cards { display: grid; gap: var(--sp-2); margin: var(--sp-2) 0 var(--sp-3); }
  .cards.two { grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); max-width: 40rem; }
  .cards.three { grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); }
  :global(.editor) .card { display: grid; justify-content: stretch; justify-items: start; align-content: start; gap: 2px; min-height: 3.5rem; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface); color: var(--on-surface); font: var(--title-s); text-align: start; }
  :global(.editor) .card small { font: var(--body-s); color: var(--on-surface-variant); }
  :global(.editor) .card.sel { border: 2px solid var(--primary); background: var(--primary-container); color: var(--on-primary-container); }
  :global(.editor) .card:disabled { opacity: 0.55; cursor: default; }
  .tabs { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin: var(--sp-3) 0 var(--sp-2); }
  :global(.editor) .tab { min-height: 2rem; padding: 0 var(--sp-3); border: 0; border-radius: var(--shape-full); background: var(--surface-container); color: var(--on-surface); font: var(--label-l); }
  :global(.editor) .tab.on { background: var(--primary); color: var(--on-primary); }
  .loses { margin: var(--sp-2) 0; padding: var(--sp-2) var(--sp-3); background: var(--warning-container); border: 1px solid var(--warning); border-radius: var(--shape-sm); font-size: var(--size-m); }
  .loses p { margin: 0 0 var(--sp-1); }
  .loses ul { margin: 0; padding-left: var(--sp-5); }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-2); align-items: center; }
  .field { display: grid; gap: 0.15rem; margin-top: var(--sp-2); font-size: var(--size-s); }
  .mono { font-family: var(--mono); }
  .steps { margin: var(--sp-1) 0 var(--sp-2); padding-left: var(--sp-5); font-size: var(--size-m); color: var(--on-surface-variant); }
  .chip { padding: var(--sp-1) var(--sp-3); border-radius: var(--shape-full); font-size: var(--size-m); }
  .chip.good { background: var(--success-container); }
  .chip.bad { background: var(--error-container); }
  .check { display: flex; gap: var(--sp-2); align-items: center; margin-top: var(--sp-4); font-size: var(--size-m); }
  .history { list-style: none; padding: 0; margin: 0; }
  .history li { display: grid; gap: 0.1rem; padding: var(--sp-1) 0; border-bottom: 1px solid var(--outline-variant); font-size: var(--size-m); }
  .good { color: var(--success); font-size: var(--size-m); }
  .bad { color: var(--error); font-size: var(--size-m); }
</style>
