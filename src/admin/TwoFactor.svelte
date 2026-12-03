<script lang="ts">
/**
 * Me → Two-factor (ADR 0105 d2): a code from an app on one's phone after the
 * password. Turned on by scanning a QR code drawn here and typing the code
 * the app shows; ten backup codes are shown once. Turning it off, or new
 * backup codes, ask for a code.
 */
import { onMount } from 'svelte';
import { api, type TwoFactorState } from './api.ts';
import { qrMatrix, qrPath } from './qr.ts';
import { say, t } from './messages.ts';

let { onchanged }: { onchanged?: () => void } = $props();

let current = $state.raw<TwoFactorState | null>(null);
/** Turning it on: the secret and its link, while the first code is awaited. */
let started = $state.raw<{ secret: string; uri: string } | null>(null);
let code = $state('');
let codes = $state.raw<string[]>([]);
let problem = $state('');
let busy = $state(false);
let copied = $state(false);

const qr = $derived(started ? qrMatrix(started.uri) : null);
const drawn = $derived(qr ? qrPath(qr) : null);
/** The secret in groups of four, as apps that take it typed show it. */
const grouped = $derived(started ? (started.secret.match(/.{1,4}/g) ?? []).join(' ') : '');

async function attempt(work: () => Promise<unknown>): Promise<void> {
  busy = true;
  problem = '';
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}

const shown = (next: TwoFactorState): void => {
  current = next;
  codes = next.backupCodes ?? [];
  code = '';
  copied = false;
  onchanged?.();
};

const start = () => attempt(async () => ((started = await api.startTwoFactor()), (code = '')));
const confirm = (event: SubmitEvent): void => {
  event.preventDefault();
  void attempt(async () => {
    shown(await api.confirmTwoFactor(code));
    started = null;
  });
};
const withCode = (work: (code: string) => Promise<TwoFactorState>) => (event: SubmitEvent): void => {
  event.preventDefault();
  void attempt(async () => shown(await work(code)));
};

async function copyCodes(): Promise<void> {
  try {
    await navigator.clipboard.writeText(codes.join('\n'));
    copied = true;
  } catch {
    // Without the clipboard the codes are still on the screen to write down.
  }
}

onMount(() => void attempt(async () => (current = await api.twoFactor())));
</script>

<section class="two-factor" data-two-factor>
  <h2>{t.twoFactor.heading}</h2>
  <p class="hint">{t.twoFactor.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}

  {#if codes.length}
    <div class="codes" data-backup-codes>
      <p><strong>{t.twoFactor.codesTitle}</strong></p>
      <p class="hint">{t.twoFactor.codesHint}</p>
      <ol>{#each codes as one (one)}<li><code>{one}</code></li>{/each}</ol>
      <button type="button" onclick={copyCodes} data-copy-codes>{copied ? t.twoFactor.copied : t.twoFactor.copy}</button>
      <button type="button" class="quiet" onclick={() => (codes = [])} data-codes-kept>{t.twoFactor.kept}</button>
    </div>
  {/if}

  {#if current?.on}
    <p class="good" data-two-factor-on>{say(t.twoFactor.on, { count: current.codesLeft })}</p>
    <form class="row" onsubmit={withCode(api.newBackupCodes)} data-two-factor-manage>
      <input type="text" inputmode="numeric" autocomplete="one-time-code" required maxlength="20" placeholder={t.twoFactor.codePlaceholder} aria-label={t.twoFactor.codeLabel} bind:value={code} data-manage-code />
      <button type="submit" disabled={busy} data-new-codes>{t.twoFactor.newCodes}</button>
      <button type="button" class="quiet bad" disabled={busy || !code} onclick={() => attempt(async () => shown(await api.turnOffTwoFactor(code)))} data-turn-off>{t.twoFactor.turnOff}</button>
    </form>
    <p class="hint">{t.twoFactor.manageHint}</p>
  {:else if started}
    <ol class="steps">
      <li>{t.twoFactor.step1}</li>
      <li>
        {t.twoFactor.step2}
        {#if drawn}
          <svg class="qr" viewBox="0 0 {drawn.size} {drawn.size}" role="img" aria-label={t.twoFactor.qrLabel} shape-rendering="crispEdges" data-qr><rect width={drawn.size} height={drawn.size} fill="#fff" /><path d={drawn.path} fill="#000" /></svg>
        {/if}
        <p class="hint">{t.twoFactor.typeInstead} <code class="secret" data-secret>{grouped}</code></p>
        <p class="hint"><a href={started.uri} data-otpauth>{t.twoFactor.onThisPhone}</a></p>
      </li>
      <li>
        <form class="row" onsubmit={confirm} data-two-factor-confirm>
          <input type="text" inputmode="numeric" autocomplete="one-time-code" required maxlength="10" placeholder="123 456" aria-label={t.twoFactor.step3} bind:value={code} data-confirm-code />
          <button type="submit" class="primary" disabled={busy} data-confirm>{t.twoFactor.confirm}</button>
          <button type="button" class="quiet" onclick={() => (started = null)}>{t.twoFactor.cancel}</button>
        </form>
        <p class="hint">{t.twoFactor.step3}</p>
      </li>
    </ol>
  {:else if current}
    <p data-two-factor-off>{t.twoFactor.off}</p>
    <button type="button" class="primary" disabled={busy} onclick={start} data-turn-on>{t.twoFactor.turnOn}</button>
  {/if}
</section>

<style>
  .two-factor { max-width: 36rem; margin-top: var(--sp-8); }
  h2 { margin: 0 0 var(--sp-2); font-size: var(--size-l); }
  .row { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
  .row input { flex: 1 1 10rem; width: auto; }
  .steps { display: grid; gap: var(--sp-4); padding-left: 1.2rem; }
  /* Dark on white in either scheme: a scanner reads it best so. */
  .qr { display: block; width: 12rem; height: 12rem; margin: var(--sp-2) 0; border-radius: var(--shape-sm); }
  .secret { word-break: break-all; font-size: var(--size-m); }
  .codes { margin: var(--sp-3) 0; padding: var(--sp-3) var(--sp-4); background: var(--secondary-container); border: 1px solid var(--primary); border-radius: var(--shape-sm); }
  .codes p { margin: 0 0 var(--sp-2); }
  .codes ol { columns: 2; margin: 0 0 var(--sp-3); padding-left: 1.6rem; font-size: var(--size-m); }
  .good { color: var(--success); }
  .bad { color: var(--error); }
</style>
