<script lang="ts">
/**
 * Where the site stands on its static host (ADR 0086 d4), always in the same
 * place of the top bar, as the record's sketch draws it: "3 changes not
 * uploaded" and **Upload to Netlify** beside it, or "Everything is uploaded ·
 * 2 minutes ago". While it goes, and once it is done, a panel lists the steps
 * with a mark each: the check, the files prepared, the files sent.
 */
import type { UploadRecord } from '../site/upload.ts';
import type { UploadStatus } from './api.ts';
import { adminLanguage, say, t } from './messages.ts';

let {
  status,
  done = null,
  compact = false,
  onupload,
  onclose,
  onsettings,
}: {
  status: UploadStatus;
  /** The upload just finished, said until it is closed. */
  done?: UploadRecord | null;
  /** In the editor's bar, where the page needs the room: the count rides on the button. */
  compact?: boolean;
  onupload: () => void;
  onclose: () => void;
  /** Where the host is chosen, when none is. */
  onsettings?: () => void;
} = $props();

/** "2 minutes ago", in the admin's language. */
function ago(iso: string): string {
  const seconds = Math.round((Date.parse(iso) - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(adminLanguage(), { numeric: 'auto' });
  if (seconds > -60) return format.format(0, 'second');
  if (seconds > -3600) return format.format(Math.round(seconds / 60), 'minute');
  if (seconds > -86_400) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.round(seconds / 86_400), 'day');
}
const count = $derived(status.pending ? status.pending.changed + status.pending.removed : 0);
const name = $derived(status.host?.name ?? '');
const running = $derived(status.running);
const problem = (record: UploadRecord): string => say(t.deploy.problems[record.problem || 'other'] ?? t.deploy.problems.other, { host: record.host, error: record.error });

/** The three steps of the panel, each done, going, waiting or failed. */
type Mark = 'done' | 'going' | 'waiting' | 'failed';
const rows = $derived.by((): { mark: Mark; text: string }[] => {
  const host = done?.host || name;
  if (running) {
    const at = ['checking', 'preparing', 'sending', 'finishing'].indexOf(running.step);
    const mark = (i: number): Mark => (at > i ? 'done' : at === i ? 'going' : 'waiting');
    return [
      { mark: mark(0), text: at > 0 ? t.deploy.checked : t.deploy.checking },
      { mark: mark(1), text: running.files ? say(t.deploy.prepared, { count: running.files, changed: running.changed, removed: running.removed }) : t.deploy.preparing },
      { mark: running.step === 'finishing' ? 'done' : mark(2), text: running.step === 'sending' ? say(t.deploy.sending, { host, sent: running.sent, changed: running.changed }) : say(t.deploy.sent, { host }) },
    ];
  }
  if (!done) return [];
  // Where it stopped: at the check, before the files were counted, or while sending.
  const stopped = done.ok ? 3 : done.problem === 'check' || done.problem === 'limit' ? 0 : done.files === 0 ? 1 : 2;
  const mark = (i: number): Mark => (i < stopped ? 'done' : i === stopped ? 'failed' : 'waiting');
  return [
    { mark: mark(0), text: t.deploy.checked },
    { mark: mark(1), text: done.files ? say(t.deploy.prepared, { count: done.files, changed: done.changed, removed: done.removed }) : t.deploy.preparing },
    { mark: mark(2), text: say(t.deploy.sent, { host }) },
  ];
});
/** How far it went, for the bar under the steps. */
const share = $derived(running ? (running.step === 'checking' ? 0.1 : running.step === 'preparing' ? 0.25 : running.step === 'finishing' ? 1 : 0.3 + 0.7 * (running.changed ? running.sent / running.changed : 1)) : done?.ok ? 1 : 0);
</script>

<span class="upload" data-upload-bar data-upload-state={running ? 'running' : !status.host ? 'unset' : count > 0 ? 'pending' : 'uploaded'}>
  {#if !status.host}
    <button type="button" onclick={() => onsettings?.()} data-upload-settings>{t.deploy.notSet}</button>
  {:else if running}
    <span class="chip" role="status">{say(t.deploy.uploading, { host: name })}</span>
  {:else if status.blocked}
    <span class="chip bad" title={status.blocked} data-upload-blocked>{say(t.deploy.blocked, { error: status.blocked.split('\n')[0] ?? '' })}</span>
  {:else if count > 0 || (status.last && !status.last.ok)}
    {#if count > 0 && !compact}<span class="chip warn" data-upload-pending={count}>{say(t.deploy.pending, { count })}</span>{/if}
    <button type="button" class="primary" onclick={onupload} title={count > 0 ? say(t.deploy.pending, { count }) : undefined} data-upload-now>{say(t.deploy.upload, { host: name })}{#if count > 0 && compact}<span class="count" data-upload-pending={count}>{count}</span>{/if}</button>
  {:else if !status.last}
    <button type="button" class="primary" onclick={onupload} data-upload-now>{say(t.deploy.upload, { host: name })}</button>
  {:else}
    <span class="chip good" data-upload-done>✓ {compact ? t.deploy.allUploaded : say(t.deploy.allUploadedAt, { when: ago(status.last.at) })}</span>
  {/if}

  {#if running || done}
    <div class="panel" role="status" aria-live="polite" data-upload-panel>
      <strong class="title">{say(t.deploy.upload, { host: done?.host || name })}</strong>
      <ul class="rows">
        {#each rows as row, i (i)}
          <li data-upload-row={row.mark}><span class="dot {row.mark}" aria-hidden="true">{row.mark === 'done' ? '✓' : row.mark === 'failed' ? '!' : ''}</span>{row.text}</li>
        {/each}
      </ul>
      <div class={['progress', { failed: done && !done.ok }]}><i style:width={`${Math.round(share * 100)}%`}></i></div>
      {#if done}
        {#if done.ok}
          <p class="good" data-upload-result="ok">
            {done.changed + done.removed === 0 ? t.deploy.doneNothing : t.deploy.done}
            {#if /^https?:\/\//.test(done.address)}<a href={done.address} target="_blank" rel="noopener">{done.address}</a>{:else}<code>{done.address}</code>{/if}
          </p>
        {:else}
          <p class="bad" data-upload-result="failed">{t.deploy.failed} {problem(done)}</p>
        {/if}
      {/if}
      <p class="auto">{t.deploy.autoLine} {status.auto ? '☑' : '☐'} {t.deploy.auto}</p>
      {#if done}<button type="button" class="quiet" onclick={onclose} data-upload-close>{t.deploy.close}</button>{/if}
    </div>
  {/if}
</span>

<style>
  .upload { position: relative; display: inline-flex; flex-wrap: nowrap; flex: none; align-items: center; gap: var(--sp-2); }
  .chip { padding: var(--sp-1) var(--sp-3); border-radius: var(--shape-full); background: var(--surface-container); color: var(--on-surface-variant); font: var(--label-l); white-space: nowrap; }
  .count { min-width: 1.4rem; padding: 0 var(--sp-1); border-radius: var(--shape-full); background: var(--warning-container); color: var(--on-surface); font: var(--label-m); }
  .chip.warn { background: var(--warning-container); color: var(--on-surface); }
  .chip.good { background: var(--success-container); color: var(--on-success-container); }
  .chip.bad { background: var(--error-container); color: var(--on-error-container); max-width: 22rem; overflow: hidden; text-overflow: ellipsis; }
  .panel { position: absolute; top: calc(100% + var(--sp-2)); right: 0; z-index: 30; width: min(28rem, 92vw); padding: var(--sp-4); background: var(--surface); color: var(--on-surface); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); box-shadow: var(--elev-3); font-size: var(--size-m); }
  .title { display: block; margin-bottom: var(--sp-2); font: var(--title-s); }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-2); }
  .rows li { display: flex; align-items: center; gap: var(--sp-2); }
  .dot { flex: none; display: grid; place-items: center; width: 1.25rem; height: 1.25rem; border-radius: 50%; font-size: var(--size-xs); color: var(--on-primary); background: var(--outline-variant); }
  .dot.done { background: var(--success); }
  .dot.going { background: var(--primary); }
  .dot.failed { background: var(--error); }
  .progress { height: 6px; margin: var(--sp-3) 0; border-radius: 3px; background: var(--surface-container); overflow: hidden; }
  .progress i { display: block; height: 100%; background: var(--success); transition: width var(--dur-short-2) var(--ease-standard); }
  .progress.failed i { background: var(--error); }
  .panel p { margin: 0 0 var(--sp-2); overflow-wrap: anywhere; }
  .auto { color: var(--on-surface-variant); font-size: var(--size-s); }
  .good { color: var(--success); font-weight: 600; }
  .bad { color: var(--error); }
</style>
