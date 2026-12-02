<script lang="ts">
/**
 * A link to this draft for someone without an account (ADR 0098 d3): made
 * here, copied, open for 7 days. The owner and the editors can stop every
 * link made so far at once.
 */
import { api, type Kind } from './api.ts';
import { say, t } from './messages.ts';

let { slug, kind, stopper }: { slug: string; kind: Kind; stopper: boolean } = $props();

let link = $state('');
/** The same draft on the site's own front end (ADR 0104 d3); '' when the owner named none. */
let outside = $state('');
let until = $state('');
let copied = $state(false);
let stopped = $state(false);
let problem = $state('');

async function attempt(work: () => Promise<void>): Promise<void> {
  problem = '';
  copied = false;
  stopped = false;
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}
const make = () =>
  attempt(async () => {
    const made = await api.previewLink(slug, kind);
    link = `${location.origin}${made.path}`;
    outside = made.outside ?? '';
    until = new Date(made.until).toLocaleDateString(undefined, { dateStyle: 'medium' });
  });
const copy = () =>
  attempt(async () => {
    await navigator.clipboard.writeText(outside || link);
    copied = true;
  });
const stop = () =>
  attempt(async () => {
    await api.stopPreviews();
    link = '';
    outside = '';
    stopped = true;
  });
</script>

<div class="preview" data-preview-link>
  <h3>{t.together.preview}</h3>
  <p class="hint">{t.together.previewHint}</p>
  {#if link}
    {#if outside}<p class="hint" data-preview-outside>{t.together.previewOutside}</p>{/if}
    <div class="row">
      <input type="text" readonly value={outside || link} aria-label={t.together.preview} onfocus={(e) => e.currentTarget.select()} data-preview-url />
      <button type="button" onclick={copy} data-preview-copy>{copied ? t.together.copied : t.together.copy}</button>
    </div>
    <p class="hint">{say(t.together.previewMade, { date: until })}</p>
  {:else}
    <button type="button" class="quiet" onclick={make} data-preview-make>{t.together.preview}</button>
  {/if}
  {#if stopper}<button type="button" class="quiet" onclick={stop} data-preview-stop>{t.together.stopPreviews}</button>{/if}
  {#if stopped}<p class="good" role="status">{t.together.stopped}</p>{/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</div>

<style>
  .preview { display: grid; gap: var(--sp-2); margin-top: var(--sp-5); padding-top: var(--sp-3); border-top: 1px solid var(--outline-variant); }
  h3 { margin: 0; font-size: var(--size-m); color: var(--on-surface-variant); text-transform: uppercase; letter-spacing: 0.04em; }
  p { margin: 0; }
  .row { display: flex; gap: var(--sp-2); }
  .row input { flex: 1; min-width: 0; }
  .preview > button { justify-self: start; }
  .good { color: var(--success); }
</style>
