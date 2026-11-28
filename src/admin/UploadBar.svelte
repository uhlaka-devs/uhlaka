<script lang="ts">
/**
 * Where the site stands on its static host (ADR 0086 d4), always in the same
 * place of the top bar: "Everything is uploaded", or "3 changes not uploaded"
 * and **Upload to Netlify** beside it; while it goes, what happens, in words.
 */
import type { UploadRecord } from '../site/upload.ts';
import type { UploadStatus } from './api.ts';
import { say, t } from './messages.ts';

let {
  status,
  done = null,
  inline = false,
  onupload,
  onclose,
  onsettings,
}: {
  status: UploadStatus;
  /** The upload just finished, said until it is closed. */
  done?: UploadRecord | null;
  /** In the side rail: the panel in the flow, under the status, rather than floating under the bar. */
  inline?: boolean;
  onupload: () => void;
  onclose: () => void;
  /** Where the host is chosen, when none is. */
  onsettings?: () => void;
} = $props();

const time = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const count = $derived(status.pending ? status.pending.changed + status.pending.removed : 0);
const name = $derived(status.host?.name ?? '');
const running = $derived(status.running);
const problem = (record: UploadRecord): string => say(t.deploy.problems[record.problem || 'other'] ?? t.deploy.problems.other, { host: record.host, error: record.error });
</script>

<span class="upload" class:inline data-upload-bar data-upload-state={running ? 'running' : !status.host ? 'unset' : count > 0 ? 'pending' : 'uploaded'}>
  {#if !status.host}
    <button type="button" class="quiet" onclick={() => onsettings?.()} data-upload-settings>{t.deploy.notSet}</button>
  {:else if running}
    <span class="state" role="status">{t.deploy.uploading}</span>
  {:else if status.blocked}
    <span class="state bad" title={status.blocked} data-upload-blocked>{say(t.deploy.blocked, { error: status.blocked.split('\n')[0] ?? '' })}</span>
  {:else if count > 0 || !status.last?.ok}
    {#if count > 0}<span class="state" data-upload-pending={count}>{say(t.deploy.pending, { count })}</span>{/if}
    <button type="button" class="primary" onclick={onupload} data-upload-now>{say(t.deploy.upload, { host: name })}</button>
  {:else}
    <span class="state good" data-upload-done>{status.last ? say(t.deploy.allUploadedAt, { when: time(status.last.at) }) : t.deploy.allUploaded}</span>
  {/if}

  {#if running || done}
    <div class="panel" role="status" aria-live="polite" data-upload-panel>
      {#if running}
        {#if running.step === 'preparing' && running.files === 0}
          <p>{t.deploy.preparing}</p>
        {:else}
          <p>{say(t.deploy.counted, { count: running.files, changed: running.changed, removed: running.removed })}</p>
          {#if running.step === 'sending'}<p>{say(t.deploy.sending, { sent: running.sent, changed: running.changed })}</p>{/if}
          {#if running.step === 'finishing'}<p>{t.deploy.finishing}</p>{/if}
        {/if}
      {:else if done}
        {#if done.ok}
          <p class="good" data-upload-result="ok">
            {done.changed + done.removed === 0 ? t.deploy.doneNothing : t.deploy.done}
            {#if /^https?:\/\//.test(done.address)}<a href={done.address} target="_blank" rel="noopener">{done.address}</a>{:else}<code>{done.address}</code>{/if}
          </p>
        {:else}
          <p class="bad" data-upload-result="failed">{t.deploy.failed} {problem(done)}</p>
        {/if}
        <button type="button" class="quiet" onclick={onclose} data-upload-close>{t.deploy.close}</button>
      {/if}
    </div>
  {/if}
</span>

<style>
  .upload { position: relative; display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .state { font-size: var(--size-s); color: var(--on-surface-variant); }
  .state.good { color: var(--success); }
  .state.bad { color: var(--error); max-width: 22rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .panel { position: absolute; top: calc(100% + var(--sp-2)); right: 0; z-index: 30; width: min(24rem, 90vw); padding: var(--sp-3); background: var(--surface); color: var(--on-surface); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); box-shadow: var(--elev-3); font-size: var(--size-m); }
  .inline .panel { position: static; width: 100%; box-shadow: none; }
  .panel p { margin: 0 0 var(--sp-1); overflow-wrap: anywhere; }
  .good { color: var(--success); }
  .bad { color: var(--error); }
</style>
