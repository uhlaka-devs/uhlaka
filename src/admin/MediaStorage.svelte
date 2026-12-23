<script lang="ts">
/**
 * Where the library's files are kept (ADR 0100 d2): the folder on the server,
 * the default, or an S3 storage with a public address on a domain of the
 * owner's. Moving the files is one button; the site keeps the old place until
 * every file is in the new one. The owner's only, under the media library.
 */
import { onDestroy, onMount } from 'svelte';
import { api, type MediaStorageSettings, type MediaStorageState } from './api.ts';
import { say, t } from './messages.ts';

let { onmoved }: { onmoved?: () => void } = $props();

const EMPTY: MediaStorageSettings = { on: false, endpoint: '', bucket: '', region: 'auto', accessKeyId: '', secretAccessKey: '', prefix: 'media/', publicUrl: '', privateBucket: '' };
let kept = $state<MediaStorageState | null>(null);
let storage = $state<MediaStorageSettings>({ ...EMPTY });
let open = $state(false);
let busy = $state('');
let problem = $state('');
let tested = $state<{ ok: boolean; text: string } | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

const inS3 = $derived(kept?.place.kind === 's3');
const running = $derived(!!kept?.moving && !kept.moving.ended);

function show(next: MediaStorageState): void {
  const was = running;
  kept = next;
  if (next.storage) storage = { ...next.storage };
  clearTimeout(timer);
  // A move goes on in the background: asked again until it ends.
  if (next.moving && !next.moving.ended) timer = setTimeout(refresh, 1000);
  else if (was) onmoved?.();
}

async function refresh(): Promise<void> {
  try {
    show(await api.mediaStorage());
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

async function attempt(what: string, work: () => Promise<void>): Promise<void> {
  busy = what;
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  busy = '';
}

const test = () =>
  attempt('test', async () => {
    tested = null;
    try {
      const { address } = await api.testMediaStorage(storage);
      tested = { ok: true, text: say(t.mediaStorage.tested, { address }) };
    } catch (error) {
      tested = { ok: false, text: error instanceof Error ? error.message : String(error) };
    }
  });

const save = () => attempt('save', async () => show(await api.setMediaStorage(storage)));

const move = (to: 'disk' | 's3') =>
  attempt('move', async () => {
    if (to === 's3') show(await api.setMediaStorage(storage));
    show(await api.moveMedia(to));
  });

onMount(refresh);
onDestroy(() => clearTimeout(timer));
</script>

{#if kept && kept.place.kind !== 'memory' && kept.place.kind !== 'r2'}
  <section class="storage" aria-labelledby="media-storage-title" data-media-storage={kept.place.kind}>
    <h2 id="media-storage-title">{t.mediaStorage.title}</h2>
    <p data-media-storage-where>
      {#if inS3}{say(t.mediaStorage.inS3, { where: kept.place.where })}{:else}{say(t.mediaStorage.onServer, { where: kept.place.where })}{/if}
    </p>
    {#if inS3}
      <p class="hint" data-media-storage-shop>{say(kept.storage?.privateBucket ? t.mediaStorage.shopPrivate : t.mediaStorage.shopOnServer, { where: kept.place.shop })}</p>
    {/if}
    {#if kept.moving}
      <p class="hint" role="status" data-media-storage-moving>
        {#if !kept.moving.ended}{say(t.mediaStorage.moving, { done: kept.moving.done, of: kept.moving.of })}
        {:else if kept.moving.ended === 'ok'}{t.mediaStorage.moved}
        {:else}<span class="bad">{say(t.mediaStorage.stopped, { error: kept.moving.ended })}</span>{/if}
      </p>
    {/if}
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
    {#if !open && !inS3}
      <p><button type="button" class="quiet" onclick={() => (open = true)} data-media-storage-open>{t.mediaStorage.choose}</button></p>
    {:else}
      <p class="hint">{t.mediaStorage.intro}</p>
      <label class="field"><span>{t.deploy.storage.publicUrl}</span>
        <input type="text" inputmode="url" class="mono" bind:value={storage.publicUrl} placeholder="https://media.example.com" data-media-storage-field="publicUrl" />
        <small>{t.deploy.storage.publicUrlHint}</small>
      </label>
      {#if kept.trial}<p class="warn" role="note">{t.deploy.storage.trial}</p>{/if}
      <label class="field"><span>{t.backups.endpoint}</span><input type="text" inputmode="url" class="mono" bind:value={storage.endpoint} placeholder="https://<account>.r2.cloudflarestorage.com" disabled={inS3} data-media-storage-field="endpoint" /></label>
      <div class="pair">
        <label class="field"><span>{t.backups.bucket}</span><input type="text" class="mono" bind:value={storage.bucket} disabled={inS3} data-media-storage-field="bucket" /></label>
        <label class="field"><span>{t.backups.region}</span><input type="text" class="mono" bind:value={storage.region} placeholder="auto" data-media-storage-field="region" /></label>
      </div>
      <label class="field"><span>{t.backups.prefix}</span><input type="text" class="mono" bind:value={storage.prefix} placeholder="media/" disabled={inS3} data-media-storage-field="prefix" /></label>
      <label class="field"><span>{t.mediaStorage.privateBucket}</span>
        <input type="text" class="mono" bind:value={storage.privateBucket} data-media-storage-field="privateBucket" />
        <small>{t.mediaStorage.privateBucketHint}</small>
      </label>
      <label class="field"><span>{t.backups.accessKeyId}</span><input type="text" class="mono" autocomplete="off" bind:value={storage.accessKeyId} data-media-storage-field="accessKeyId" /></label>
      <label class="field"><span>{t.backups.secretAccessKey}</span><input type="password" autocomplete="new-password" bind:value={storage.secretAccessKey} data-media-storage-field="secretAccessKey" /></label>
      <div class="row">
        <button type="button" onclick={test} disabled={busy !== '' || running || !storage.bucket || !storage.publicUrl} data-media-storage-test>{busy === 'test' ? t.deploy.testing : t.deploy.test}</button>
        {#if inS3}
          <button type="button" onclick={save} disabled={busy !== '' || running} data-media-storage-save>{t.media.save}</button>
          <button type="button" onclick={() => move('disk')} disabled={busy !== '' || running} data-media-storage-back>{t.mediaStorage.moveBack}</button>
        {:else}
          <button type="button" class="primary" onclick={() => move('s3')} disabled={busy !== '' || running || !tested?.ok} data-media-storage-move>{t.mediaStorage.move}</button>
        {/if}
      </div>
      {#if tested}<p class="chip" class:good={tested.ok} class:bad={!tested.ok} role="status" data-media-storage-tested>{#if tested.ok}✓ {/if}{tested.text}</p>{/if}
      <small class="hint">{t.mediaStorage.testFirst} {t.deploy.keyKept}</small>
    {/if}
  </section>
{/if}

<style>
  .storage { display: grid; gap: var(--sp-2); margin-top: var(--sp-6); padding-top: var(--sp-4); border-top: 1px solid var(--outline-variant); max-width: 40rem; }
  h2 { margin: 0; font-size: var(--size-l); }
  p { margin: 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
  .mono { font-family: var(--font-mono, monospace); }
  .chip.good { color: var(--success, inherit); }
  @media (max-width: 600px) {
    .pair { grid-template-columns: 1fr; }
  }
</style>
