<script lang="ts">
/**
 * Settings → Deploy as static site (ADR 0086 d2, d3, d4): how visitors reach
 * the site, and when it is files on a host, the host in three steps (where,
 * the key, which site), the upload after each publish, and the last uploads.
 * The owner's only; the key is shown back as `***`.
 */
import { onMount } from 'svelte';
import type { Site } from '../core/index.ts';
import { api, type HostSite, type UploadSettings, type UploadShown } from './api.ts';
import { say, t } from './messages.ts';

let { site, onaddress, onchanged }: { site: Site; onaddress?: (url: string) => void; onchanged?: () => void } = $props();

const NETLIFY_TOKENS = 'https://app.netlify.com/user/applications#personal-access-tokens';
const EMPTY_HOST = { kind: 'netlify' as const, folder: '', token: '', siteId: '', siteName: '', address: '', label: '' };

let shown = $state<UploadShown | null>(null);
let settings = $state<UploadSettings | null>(null);
let busy = $state('');
let problem = $state('');
let note = $state('');
let tested = $state<{ ok: boolean; error: string } | null>(null);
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

const host = $derived(settings?.host ?? null);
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
  if (!settings || host?.kind === next) return;
  // Another host starts from nothing of the old one's, its key least of all.
  settings = { ...settings, host: { ...EMPTY_HOST, kind: next } };
  sites = null;
  tested = null;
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
</script>

<section class="deploy" data-deploy>
  <h2>{t.deploy.reach}</h2>
  {#if settings}
    <label class="choice">
      <input type="radio" name="reach" checked={settings.reach === 'served'} onchange={() => choose('served')} data-deploy-reach="served" />
      <span><strong>{t.deploy.served}</strong><small>{t.deploy.servedHint}</small></span>
    </label>
    <label class="choice">
      <input type="radio" name="reach" checked={settings.reach === 'files'} onchange={() => choose('files')} data-deploy-reach="files" />
      <span><strong>{t.deploy.files}</strong><small>{t.deploy.filesHint}</small></span>
    </label>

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

      <h4>{t.deploy.where}</h4>
      <div class="row" role="radiogroup" aria-label={t.deploy.where}>
        {#each ['netlify', 'folder'] as const as k (k)}
          <label class="pill"><input type="radio" name="host" checked={host?.kind === k} onchange={() => kind(k)} data-deploy-host={k} /> {t.deploy.hosts[k]}</label>
        {/each}
      </div>

      {#if host?.kind === 'folder'}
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
        </div>
      {:else if host?.kind === 'netlify'}
        <h4>{t.deploy.key}</h4>
        <ol class="steps">
          <li>{t.deploy.netlify1} <a href={NETLIFY_TOKENS} target="_blank" rel="noopener">{t.deploy.netlifyLink} ↗</a></li>
          <li>{t.deploy.netlify2}</li>
          <li>{t.deploy.netlify3}</li>
        </ol>
        <label class="field"><span>{t.deploy.token}</span>
          <input type="password" autocomplete="new-password" value={host.token} oninput={(e) => setHost({ token: e.currentTarget.value.trim() })} data-deploy-token />
          <small>{t.deploy.keyKept}</small>
        </label>
        <div class="row">
          <button type="button" onclick={test} disabled={busy !== '' || !host.token} data-deploy-test>{busy === 'test' ? t.deploy.testing : t.deploy.test}</button>
        </div>
        {#if tested}<p class:good={tested.ok} class:bad={!tested.ok} role="status" data-deploy-tested>{tested.ok ? t.deploy.tested : say(t.deploy.untested, { error: tested.error })}</p>{/if}

        <h4>{t.deploy.site}</h4>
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
      {#if tested && host?.kind === 'folder'}<p class:good={tested.ok} class:bad={!tested.ok} role="status" data-deploy-tested>{tested.ok ? t.deploy.tested : say(t.deploy.untested, { error: tested.error })}</p>{/if}

      <label class="check"><input type="checkbox" bind:checked={settings.auto} data-deploy-auto /> {t.deploy.auto}</label>
      <small class="hint">{t.deploy.autoHint}</small>
    {/if}

    <div class="row">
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
  .choice { display: flex; gap: var(--sp-2); align-items: flex-start; margin: var(--sp-2) 0; cursor: pointer; }
  .choice span { display: grid; gap: 0.1rem; }
  .choice small { color: var(--on-surface-variant); }
  .loses { margin: var(--sp-2) 0; padding: var(--sp-2) var(--sp-3); background: var(--warning-container); border: 1px solid var(--warning); border-radius: var(--shape-sm); font-size: var(--size-m); }
  .loses p { margin: 0 0 var(--sp-1); }
  .loses ul { margin: 0; padding-left: var(--sp-5); }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-2); align-items: center; }
  .pill { display: flex; gap: var(--sp-1); align-items: center; padding: var(--sp-1) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-full); font-size: var(--size-m); cursor: pointer; }
  .field { display: grid; gap: 0.15rem; margin-top: var(--sp-2); font-size: var(--size-s); }
  .steps { margin: 0 0 var(--sp-2); padding-left: var(--sp-5); font-size: var(--size-m); }
  .check { display: flex; gap: var(--sp-2); align-items: center; margin-top: var(--sp-4); font-size: var(--size-m); }
  .history { list-style: none; padding: 0; margin: 0; }
  .history li { display: grid; gap: 0.1rem; padding: var(--sp-1) 0; border-bottom: 1px solid var(--outline-variant); font-size: var(--size-m); }
  .good { color: var(--success); font-size: var(--size-m); }
  .bad { color: var(--error); font-size: var(--size-m); }
</style>
