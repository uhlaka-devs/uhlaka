<script lang="ts">
/**
 * Deploy as static site (ADR 0086 d3, d4): the host of a static site, set in
 * three steps (where, the key, which site), one at a time; the upload by
 * itself after each publish; the last uploads. Its own screen in the
 * navigation of a static site. The owner's only; the key is shown back as `***`.
 * When the check before uploading finds what the host does not take, the
 * files' own storage is offered (d9); a site that fits never sees it.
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
  alone = false,
  onkeep,
}: {
  site: Site;
  /** When the last upload ended: the history is read again after each. */
  last?: string;
  onaddress?: (url: string) => void;
  onchanged?: () => void;
  /** No copy of the site is kept elsewhere yet (ADR 0086 d8): the last step says so. */
  alone?: boolean;
  /** "Keep a copy": to Backups. */
  onkeep?: () => void;
} = $props();

/** The hosts that take a key: where it is made, how it looks, and the three lines that say how. */
const KEYS = {
  netlify: { link: 'https://app.netlify.com/user/applications#personal-access-tokens', shown: 'app.netlify.com', placeholder: 'nfp_…', lines: () => [t.deploy.netlify1, t.deploy.netlify2, t.deploy.netlify3] },
  cloudflare: { link: 'https://dash.cloudflare.com/profile/api-tokens', shown: 'dash.cloudflare.com', placeholder: '', lines: () => [t.deploy.cloudflare1, t.deploy.cloudflare2, t.deploy.cloudflare3] },
  github: { link: 'https://github.com/settings/personal-access-tokens/new', shown: 'github.com', placeholder: 'github_pat_…', lines: () => [t.deploy.github1, t.deploy.github2, t.deploy.github3] },
} as const;
type Kind = keyof typeof KEYS | 'ftp' | 'folder';
/** How Uhlaka reaches an account on a server, the encrypted first (ADR 0086 d5). */
const PROTOCOLS = ['sftp', 'ftps', 'ftp'] as const;
const EMPTY_HOST = { kind: 'netlify' as const, folder: '', token: '', siteId: '', siteName: '', address: '', label: '', branch: '', protocol: '' as const, server: '', port: 0, user: '', pin: '' };
/** The hosts of the record, in its order. */
const HOSTS = ['netlify', 'cloudflare', 'github', 'ftp', 'folder'] as const;
const EMPTY_STORAGE = { on: true, endpoint: '', bucket: '', region: '', accessKeyId: '', secretAccessKey: '', prefix: '', publicUrl: '' };

let shown = $state<UploadShown | null>(null);
let settings = $state<UploadSettings | null>(null);
let step = $state(1);
let busy = $state('');
let problem = $state('');
let note = $state('');
let tested = $state<{ ok: boolean; error: string; who?: string; pin?: string; untrusted?: string } | null>(null);
/** SFTP: a private key pasted in place of the password. */
let withKey = $state(false);
let sites = $state<HostSite[] | null>(null);
/** The files' own storage, opened from the offer (d9). */
let storageOpen = $state(false);
let storageTested = $state<{ ok: boolean; error: string; who?: string } | null>(null);

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function show(next: UploadShown): void {
  shown = next;
  settings = { ...next.settings, host: next.settings.host ? { ...next.settings.host } : null, storage: next.settings.storage ? { ...next.settings.storage } : null };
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

onMount(() =>
  void attempt('load', async () => {
    show(await api.deploy());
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
const steps = $derived(
  host?.kind === 'folder' ? [t.deploy.steps.where, t.deploy.steps.folder] : host?.kind === 'ftp' ? [t.deploy.steps.where, t.deploy.steps.account] : [t.deploy.steps.where, t.deploy.steps.key, t.deploy.steps.site],
);
const setHost = (patch: Partial<NonNullable<UploadSettings['host']>>): void => {
  if (!settings) return;
  settings = { ...settings, host: { ...EMPTY_HOST, ...(settings.host ?? {}), ...patch } };
  tested = null;
};
function kind(next: Kind): void {
  if (!settings) return;
  // Another host starts from nothing of the old one's, its key least of all.
  if (host?.kind !== next) settings = { ...settings, host: { ...EMPTY_HOST, kind: next, ...(next === 'ftp' ? { protocol: 'sftp' as const } : {}) } };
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
    // The server's key, met for the first time: kept, and checked at each upload after.
    if (tested.ok && tested.pin && settings?.host && !settings.host.pin) settings = { ...settings, host: { ...settings.host, pin: tested.pin } };
  });
/** A certificate this computer does not trust, trusted by the owner for its fingerprint, and tested again. */
function trust(pin: string): void {
  setHost({ pin });
  void test();
}
const storage = $derived(settings?.storage ?? null);
/** Shown once it is set, or offered when the check finds what the host does not take. */
const storageShown = $derived(storageOpen || !!storage);
const setStorage = (patch: Partial<NonNullable<UploadSettings['storage']>>): void => {
  if (!settings) return;
  settings = { ...settings, storage: { ...EMPTY_STORAGE, ...(settings.storage ?? {}), ...patch } };
  storageTested = null;
};
function openStorage(): void {
  storageOpen = true;
  setStorage({ on: true });
}
const testStorage = () =>
  attempt('storage', async () => {
    storageTested = (await api.testStorage(settings as UploadSettings)).test;
  });
/** Cloudflare's own r2.dev address: for trying, not for a site. */
const trial = $derived.by(() => {
  try {
    return !!storage?.publicUrl && /(^|\.)r2\.dev$/i.test(new URL(storage.publicUrl).hostname);
  } catch {
    return false;
  }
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
const testedSays = (result: { ok: boolean; error: string; who?: string; untrusted?: string }): string =>
  result.untrusted ? say(t.deploy.untrustedCert, { error: result.error }) : !result.ok ? say(t.deploy.untested, { error: result.error }) : !result.who ? t.deploy.tested : host?.kind === 'folder' || host?.kind === 'ftp' ? say(t.deploy.testedWhere, { who: result.who }) : say(t.deploy.testedWho, { who: result.who });
/** The host's key, when it takes one; its name, said in the texts that name it. */
const keyed = $derived(host && host.kind in KEYS ? KEYS[host.kind as keyof typeof KEYS] : null);
const hostTitle = $derived(host ? t.deploy.hosts[host.kind as keyof typeof t.deploy.hosts] : '');
/** A line split at its link, so that the link sits where the line puts it. */
const linked = (line: string): [string, string] => {
  const [before = '', after = ''] = line.split('{link}');
  return [before, after];
};
/**
 * GitHub Pages serves a project's site under the repository's name, where the
 * site's links from the root lead nowhere: said, unless the site has an
 * address of its own (sent as CNAME) or the repository is owner.github.io.
 */
const underName = $derived.by(() => {
  if (host?.kind !== 'github' || !host.address) return '';
  let path = '/';
  try { path = new URL(host.address).pathname; } catch { return ''; }
  const own = !!site.url && !/\.github\.io$/i.test(new URL(site.url, 'https://x').hostname);
  return path === '/' || own ? '' : say(t.deploy.subpath, { address: host.address, owner: host.siteId.split('/')[0] ?? '' });
});
</script>

<section class="deploy" data-deploy>
  {#if settings}
    <div class="tabs" role="tablist" aria-label={t.deploy.heading}>
      {#each steps as name, i (name)}
        <button type="button" role="tab" class="tab" class:on={step === i + 1} aria-selected={step === i + 1} disabled={i > 0 && !host} onclick={() => (step = i + 1)} data-deploy-step={i + 1}>{i + 1} {name}</button>
      {/each}
    </div>

    {#if step === 1}
      <div class="cards three" role="radiogroup" aria-label={t.deploy.steps.where}>
        {#each HOSTS as id (id)}
          <button
            type="button"
            class="card"
            class:sel={host?.kind === id}
            role="radio"
            aria-checked={host?.kind === id}
            onclick={() => kind(id)}
            data-deploy-host={id}>
            <strong>{t.deploy.hosts[id]}</strong>
            {#if id === 'folder'}<small>{t.deploy.folderCardHint}</small>{:else if id === 'ftp'}<small>{t.deploy.ftpCardHint}</small>{/if}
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
    {:else if step === 2 && host?.kind === 'ftp'}
      <div class="cards three" role="radiogroup" aria-label={t.deploy.protocol}>
        {#each PROTOCOLS as p (p)}
          <button type="button" class="card" class:sel={host.protocol === p} role="radio" aria-checked={host.protocol === p} onclick={() => setHost({ protocol: p, pin: '' })} data-deploy-protocol={p}>
            <strong>{t.deploy.protocols[p]}</strong><small>{t.deploy.protocolHints[p]}</small>
          </button>
        {/each}
      </div>
      {#if host.protocol === 'ftp'}<p class="warn" role="note" data-deploy-plain>{t.deploy.plainWarning}</p>{/if}
      <div class="pair">
        <label class="field"><span>{t.deploy.server}</span>
          <input type="text" class="mono" value={host.server} placeholder="ftp.atelier-ana.ro" oninput={(e) => setHost({ server: e.currentTarget.value.trim(), pin: '' })} data-deploy-server />
        </label>
        <label class="field port"><span>{t.deploy.port}</span>
          <input type="number" min="1" max="65535" value={host.port || ''} placeholder={host.protocol === 'sftp' ? '22' : '21'} oninput={(e) => setHost({ port: Number(e.currentTarget.value) || 0, pin: '' })} data-deploy-port />
        </label>
      </div>
      <label class="field"><span>{t.deploy.user}</span>
        <input type="text" class="mono" autocomplete="off" value={host.user} oninput={(e) => setHost({ user: e.currentTarget.value.trim() })} data-deploy-user />
      </label>
      {#if host.protocol === 'sftp' && withKey}
        <label class="field"><span>{t.deploy.privateKey}</span>
          <textarea class="mono" rows="4" value={host.token} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" oninput={(e) => setHost({ token: e.currentTarget.value })} data-deploy-private-key></textarea>
        </label>
      {:else}
        <label class="field"><span>{t.deploy.password}</span>
          <input type="password" autocomplete="new-password" value={host.token} oninput={(e) => setHost({ token: e.currentTarget.value })} data-deploy-token />
        </label>
      {/if}
      {#if host.protocol === 'sftp'}
        <button type="button" class="quiet" onclick={() => (withKey = !withKey)} data-deploy-use-key>{withKey ? t.deploy.usePassword : t.deploy.useKey}</button>
      {/if}
      <label class="field"><span>{t.deploy.remoteFolder}</span>
        <input type="text" class="mono" value={host.folder} placeholder="public_html" oninput={(e) => setHost({ folder: e.currentTarget.value.trim() })} data-deploy-remote-folder />
        <small>{t.deploy.remoteFolderHint}</small>
      </label>
      <label class="field"><span>{t.deploy.label}</span>
        <input type="text" maxlength="60" value={host.label} placeholder="atelier-ana.ro" oninput={(e) => setHost({ label: e.currentTarget.value })} data-deploy-label />
        <small>{t.deploy.remoteLabelHint}</small>
      </label>
      <div class="row">
        <button type="button" onclick={test} disabled={busy !== '' || !host.server || !host.user} data-deploy-test>{busy === 'test' ? t.deploy.testing : t.deploy.test}</button>
        {#if tested}<span class="chip" class:good={tested.ok} class:bad={!tested.ok} role="status" data-deploy-tested>{#if tested.ok}✓ {/if}{testedSays(tested)}</span>{/if}
      </div>
      {#if tested?.untrusted}
        <p class="hint" data-deploy-untrusted>{say(t.deploy.trustHint, { pin: tested.untrusted })}
          <button type="button" class="quiet" onclick={() => trust(tested?.untrusted ?? '')} data-deploy-trust>{t.deploy.trust}</button>
        </p>
      {/if}
      {#if host.pin}<p class="hint pin" data-deploy-pin>{say(host.protocol === 'sftp' ? t.deploy.pinnedKey : t.deploy.pinnedCert, { pin: host.pin })}</p>{/if}
      <small class="hint">{t.deploy.keyKept}</small>
    {:else if step === 2 && host && keyed}
      <label class="field"><span>{say(t.deploy.token, { host: hostTitle })}</span>
        <input type="password" class="mono" autocomplete="new-password" value={host.token} placeholder={keyed.placeholder} oninput={(e) => setHost({ token: e.currentTarget.value.trim() })} data-deploy-token />
      </label>
      <ol class="steps">
        {#each keyed.lines() as line, i (i)}
          {@const [before, after] = linked(line)}
          <li>{before}{#if line.includes('{link}')}<a href={keyed.link} target="_blank" rel="noopener">{keyed.shown}</a>{/if}{after}</li>
        {/each}
      </ol>
      <div class="row">
        <button type="button" onclick={test} disabled={busy !== '' || !host.token} data-deploy-test>{busy === 'test' ? t.deploy.testing : t.deploy.test}</button>
        {#if tested}<span class="chip" class:good={tested.ok} class:bad={!tested.ok} role="status" data-deploy-tested>{#if tested.ok}✓ {/if}{testedSays(tested)}</span>{/if}
      </div>
      <small class="hint">{t.deploy.keyKept}</small>
    {:else if step === 3 && host && keyed}
      {#if sites}
        <label class="field"><span>{say(t.deploy.sitePick, { host: hostTitle })}</span>
          <select value={host.siteId} onchange={(e) => pick(e.currentTarget.value)} data-deploy-site>
            <option value="">{t.deploy.siteNone}</option>
            {#each sites as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
          </select>
        </label>
      {:else if host.siteId}
        <p data-deploy-site-chosen><strong>{host.siteName}</strong></p>
      {/if}
      <div class="row">
        <button type="button" onclick={() => loadSites()} disabled={busy !== '' || !host.token} data-deploy-sites>{say(t.deploy.sitesLoad, { host: hostTitle })}</button>
        <button type="button" onclick={() => loadSites(true)} disabled={busy !== '' || !host.token} data-deploy-new-site>{t.deploy.siteNew}</button>
      </div>
      {#if host.kind === 'github'}
        <label class="field"><span>{t.deploy.branch}</span>
          <input type="text" class="mono" maxlength="100" value={host.branch} placeholder="gh-pages" oninput={(e) => setHost({ branch: e.currentTarget.value.trim() })} data-deploy-branch />
          <small>{t.deploy.branchHint}</small>
        </label>
      {/if}
      {#if host.address}
        <p class="hint" data-deploy-address>{say(t.deploy.hostAddress, { host: hostTitle, address: host.address })}
          {#if !site.url && !underName}<button type="button" class="quiet" onclick={() => onaddress?.(host.address)} data-deploy-use-address>{t.deploy.useAddress}</button>{/if}
        </p>
      {/if}
      {#if underName}<p class="warn" role="note" data-deploy-under-name>{underName}</p>{/if}
    {/if}

    {#if alone && host && step === steps.length}
      <p class="warn" role="note" data-deploy-alone>{t.deploy.alone} <button type="button" onclick={() => onkeep?.()} data-deploy-keep-copy>{t.backups.keepCopy}</button></p>
    {/if}

    <label class="check"><input type="checkbox" bind:checked={settings.auto} data-deploy-auto /> {t.deploy.auto}</label>
    <small class="hint">{t.deploy.autoHint}</small>

    {#if shown?.status.over && !storage?.on}
      <div class="warn offer" role="note" data-deploy-over>
        <p>{say(t.deploy.storage.offer, { host: hostTitle || (shown.status.host?.name ?? '') })}</p>
        <ul>{#each shown.status.blocked.split('\n') as line, i (i)}<li>{line}</li>{/each}</ul>
        <button type="button" onclick={openStorage} data-deploy-storage-open>{t.deploy.storage.offerOpen}</button>
      </div>
    {/if}
    {#if storageShown && storage}
      <fieldset class="storage" data-deploy-storage>
        <legend>{t.deploy.storage.title}</legend>
        <p class="hint">{say(t.deploy.storage.intro, { host: shown?.status.host?.name || hostTitle })}</p>
        <label class="check"><input type="checkbox" checked={storage.on} onchange={(e) => setStorage({ on: e.currentTarget.checked })} data-deploy-storage-on /> {t.deploy.storage.on}</label>
        <label class="field"><span>{t.deploy.storage.publicUrl}</span>
          <input type="text" inputmode="url" class="mono" value={storage.publicUrl} placeholder="https://media.example.com" oninput={(e) => setStorage({ publicUrl: e.currentTarget.value.trim() })} data-storage="publicUrl" />
          <small>{t.deploy.storage.publicUrlHint}</small>
        </label>
        {#if trial}<p class="warn" role="note" data-deploy-storage-trial>{t.deploy.storage.trial}</p>{/if}
        <label class="field"><span>{t.backups.endpoint}</span><input type="text" inputmode="url" class="mono" value={storage.endpoint} placeholder="https://<account>.r2.cloudflarestorage.com" oninput={(e) => setStorage({ endpoint: e.currentTarget.value.trim() })} data-storage="endpoint" /></label>
        <div class="pair even">
          <label class="field"><span>{t.backups.bucket}</span><input type="text" class="mono" value={storage.bucket} oninput={(e) => setStorage({ bucket: e.currentTarget.value.trim() })} data-storage="bucket" /></label>
          <label class="field"><span>{t.backups.region}</span><input type="text" class="mono" value={storage.region} placeholder="auto" oninput={(e) => setStorage({ region: e.currentTarget.value.trim() })} data-storage="region" /></label>
        </div>
        <label class="field"><span>{t.backups.prefix}</span><input type="text" class="mono" value={storage.prefix} placeholder="media/" oninput={(e) => setStorage({ prefix: e.currentTarget.value.trim() })} data-storage="prefix" /></label>
        <label class="field"><span>{t.backups.accessKeyId}</span><input type="text" class="mono" autocomplete="off" value={storage.accessKeyId} oninput={(e) => setStorage({ accessKeyId: e.currentTarget.value.trim() })} data-storage="accessKeyId" /></label>
        <label class="field"><span>{t.backups.secretAccessKey}</span><input type="password" autocomplete="new-password" value={storage.secretAccessKey} oninput={(e) => setStorage({ secretAccessKey: e.currentTarget.value.trim() })} data-storage="secretAccessKey" /></label>
        <div class="row">
          <button type="button" onclick={testStorage} disabled={busy !== '' || !storage.bucket || !storage.publicUrl} data-deploy-storage-test>{busy === 'storage' ? t.deploy.testing : t.deploy.test}</button>
          {#if storageTested}<span class="chip" class:good={storageTested.ok} class:bad={!storageTested.ok} role="status" data-deploy-storage-tested>{#if storageTested.ok}✓ {say(t.deploy.storage.tested, { who: storageTested.who ?? '' })}{:else}{say(t.deploy.untested, { error: storageTested.error })}{/if}</span>{/if}
        </div>
        <small class="hint">{t.deploy.storage.testHint} {t.deploy.keyKept}</small>
      </fieldset>
    {/if}

    <div class="row">
      {#if host && step < steps.length}
        <button type="button" onclick={() => (step += 1)} data-deploy-next>{t.deploy.next}</button>
      {/if}
      <button type="button" class="primary" onclick={save} disabled={busy !== ''} data-deploy-save>{t.deploy.save}</button>
    </div>

    {#if shown}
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
  h4 { font-size: var(--size-m); margin: var(--sp-4) 0 var(--sp-1); }
  .hint { color: var(--on-surface-variant); font-size: var(--size-m); }
  .deploy { max-width: 48rem; }
  .cards { display: grid; gap: var(--sp-2); margin: var(--sp-2) 0 var(--sp-3); }
  .cards.three { grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); }
  :global(.editor) .card { display: grid; justify-content: stretch; justify-items: start; align-content: start; gap: 2px; min-height: 3.5rem; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface); color: var(--on-surface); font: var(--title-s); text-align: start; }
  :global(.editor) .card small { font: var(--body-s); color: var(--on-surface-variant); }
  :global(.editor) .card.sel { border: 2px solid var(--primary); background: var(--primary-container); color: var(--on-primary-container); }
  .tabs { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin: var(--sp-3) 0 var(--sp-2); }
  :global(.editor) .tab { min-height: 2rem; padding: 0 var(--sp-3); border: 0; border-radius: var(--shape-full); background: var(--surface-container); color: var(--on-surface); font: var(--label-l); }
  :global(.editor) .tab.on { background: var(--primary); color: var(--on-primary); }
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
  .pair { display: grid; grid-template-columns: 1fr 7rem; gap: var(--sp-2); }
  .pair.even { grid-template-columns: 1fr 1fr; }
  .storage { margin: var(--sp-4) 0 0; padding: var(--sp-3) var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .storage legend { padding: 0 var(--sp-1); font: var(--title-s); }
  .offer { margin-top: var(--sp-4); }
  .offer p, .offer ul { margin: 0 0 var(--sp-2); }
  .offer ul { padding-left: var(--sp-5); overflow-wrap: anywhere; }
  textarea.mono { font-size: var(--size-s); }
  .pin { overflow-wrap: anywhere; }
  .warn { padding: var(--sp-2) var(--sp-3); border-radius: var(--shape-sm); background: var(--error-container); color: var(--on-error-container); font-size: var(--size-m); }
</style>
