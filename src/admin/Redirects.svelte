<script lang="ts">
/**
 * Old addresses that lead to new ones (ADR 0036): those an import brought,
 * those made when a page moved, and those the owner writes here. Each change
 * is kept at once; the site cleans what it is given. Below them, the addresses
 * visitors asked for that the site does not have (ADR 0063 d1): one is a
 * redirect away from the right page. A list is brought or taken whole as
 * CSV; one may lead a whole section, for a while, to another site, or say an
 * address is gone (ADR 0142).
 */
import { onMount } from 'svelte';
import { codeOf, isPattern, type Redirect, redirectsCsv } from '../core/index.ts';
import { api, type NotFound } from './api.ts';
import { say, t } from './messages.ts';

let redirects = $state<Redirect[]>([]);
let from = $state('');
let to = $state('');
let problem = $state('');
let code = $state<'301' | '302' | '410'>('301');
let brought = $state('');
let missing = $state<(NotFound & { likely?: string })[] | null>(null);
let toInput = $state<HTMLInputElement>();

onMount(async () => {
  try {
    redirects = (await api.redirects()).redirects;
    missing = (await api.notFound()).notFound;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
});

async function keep(next: Redirect[]): Promise<boolean> {
  try {
    const before = next.length;
    redirects = (await api.setRedirects(next)).redirects;
    problem = redirects.length < before ? t.redirects.refused : '';
    return true;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
    return false;
  }
}

async function add(): Promise<void> {
  const path = (value: string): string => (value.trim().startsWith('/') || /^https?:\/\//i.test(value.trim()) ? value.trim() : `/${value.trim()}`);
  const gone = code === '410';
  if (!from.trim() || (!gone && !to.trim())) return;
  const made: Redirect = gone ? { from: path(from), to: '', code: 410 } : { from: path(from), to: path(to), ...(code === '302' ? { code: 302 as const } : {}) };
  if (await keep([...redirects.filter((r) => r.from !== made.from), made])) {
    from = to = '';
    code = '301';
    // A redirect made takes its address off the list.
    missing = (await api.notFound()).notFound;
  }
}

async function forget(path: string | null): Promise<void> {
  try {
    missing = (await api.forgetNotFound(path)).notFound;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

function lead(path: string, likely = ''): void {
  from = path;
  to = likely;
  code = '301';
  toInput?.focus();
}

/** A file the browser saves, made here from what the screen already holds. */
function save(name: string, text: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const notFoundCsv = (list: (NotFound & { likely?: string })[]): string =>
  ['path,hits,last,from,likely', ...list.map((n) => [n.path, String(n.hits), n.lastAt, n.referrer, n.likely ?? ''].map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(','))].join('\n') + '\n';

async function bring(file: File | undefined): Promise<void> {
  if (!file) return;
  try {
    const answer = await api.importRedirects(await file.text());
    redirects = answer.redirects;
    brought = say(t.redirects.brought, { added: answer.added, replaced: answer.replaced, refused: answer.refused.length });
    problem = answer.refused.length ? `${t.redirects.notKept} ${answer.refused.slice(0, 5).map((r) => say(t.redirects.line, { line: r.line, text: r.text })).join('; ')}${answer.refused.length > 5 ? '…' : ''}` : '';
    missing = (await api.notFound()).notFound;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
}

const shownTo = (r: Redirect): string => (codeOf(r) === 410 ? t.redirects.gone : r.to);
</script>

<h3>{t.redirects.heading}</h3>
<p class="hint">{t.redirects.intro}</p>
{#if redirects.length}
  <ul class="redirects" data-redirects>
    {#each redirects as redirect (redirect.from)}
      <li data-redirect={redirect.from}>
        <code>{redirect.from}</code> → <code>{shownTo(redirect)}</code>
        {#if codeOf(redirect) === 302}<small class="kind">{t.redirects.awhile}</small>{/if}
        {#if isPattern(redirect)}<small class="kind">{t.redirects.section}</small>{/if}
        <button type="button" class="quiet" title={t.redirects.remove} aria-label={t.redirects.remove} onclick={() => keep(redirects.filter((r) => r.from !== redirect.from))} data-redirect-remove={redirect.from}>✕</button>
      </li>
    {/each}
  </ul>
{/if}
<form
  class="add"
  onsubmit={(e) => {
    e.preventDefault();
    add();
  }}
>
  <label><span>{t.redirects.from}</span><input type="text" bind:value={from} placeholder="/servicii/" data-redirect-from /></label>
  <label><span>{t.redirects.how}</span>
    <select bind:value={code} data-redirect-code>
      <option value="301">{t.redirects.code301}</option>
      <option value="302">{t.redirects.code302}</option>
      <option value="410">{t.redirects.code410}</option>
    </select>
  </label>
  {#if code !== '410'}
    <label><span>{t.redirects.to}</span><input type="text" bind:value={to} bind:this={toInput} placeholder="/ce-facem/" data-redirect-to /></label>
  {/if}
  <p class="hint">{t.redirects.patternHint}</p>
  <button type="submit" disabled={!from.trim() || (code !== '410' && !to.trim())} data-redirect-add>{t.redirects.add}</button>
</form>
<div class="whole">
  <label class="file">
    <span>{t.redirects.bring}</span>
    <input type="file" accept=".csv,.txt,text/csv,text/plain" onchange={(e) => bring(e.currentTarget.files?.[0])} data-redirect-import />
  </label>
  <button type="button" class="quiet" disabled={!redirects.length} onclick={() => save('redirects.csv', redirectsCsv(redirects))} data-redirect-export>{t.redirects.take}</button>
</div>
<p class="hint">{t.redirects.bringHint}</p>
{#if brought}<p class="hint" role="status" data-redirect-brought>{brought}</p>{/if}
{#if problem}<p class="bad" role="alert">{problem}</p>{/if}

{#if missing}
  <h3>{t.notFound.heading}</h3>
  <p class="hint">{t.notFound.intro}</p>
  {#if missing.length}
    <ul class="redirects" data-not-found>
      {#each missing as item (item.path)}
        <li data-not-found-path={item.path}>
          <span class="missing">
            <code>{item.path}</code>
            <small>{say(t.notFound.hits, { count: item.hits })} · {new Date(item.lastAt).toLocaleDateString()}{#if item.referrer} · {say(t.notFound.from, { page: item.referrer })}{/if}</small>
          </span>
          <button type="button" class="quiet" onclick={() => lead(item.path, item.likely ?? '')} data-not-found-lead={item.path}>{item.likely ? say(t.notFound.leadTo, { page: item.likely }) : t.notFound.lead}</button>
          <button type="button" class="quiet" title={t.notFound.forget} aria-label={t.notFound.forget} onclick={() => forget(item.path)} data-not-found-forget={item.path}>✕</button>
        </li>
      {/each}
    </ul>
    <button type="button" class="quiet" onclick={() => forget(null)} data-not-found-forget-all>{t.notFound.forgetAll}</button>
    <button type="button" class="quiet" onclick={() => missing && save('not-found.csv', notFoundCsv(missing))} data-not-found-export>{t.notFound.take}</button>
  {:else}
    <p class="hint" data-not-found-none>{t.notFound.none}</p>
  {/if}
{/if}

<style>
  h3 { margin: var(--sp-4) 0 var(--sp-2); font-size: var(--size-m); }
  .redirects { list-style: none; padding: 0; margin: 0 0 var(--sp-2); display: grid; gap: var(--sp-1); font-size: var(--size-m); }
  .redirects li { display: flex; align-items: center; gap: var(--sp-1); overflow-wrap: anywhere; }
  .redirects button { margin-inline-start: auto; padding: 0 var(--sp-2) !important; }
  .missing { flex: 1; display: grid; gap: 0.1rem; }
  .missing small { color: var(--on-surface-variant); font-size: var(--size-xs); }
  .add { display: grid; gap: var(--sp-2); }
  .add label { display: grid; gap: 0.15rem; font-size: var(--size-s); }
  .bad { color: var(--error); font-size: var(--size-m); }
  .kind { color: var(--on-surface-variant); font-size: var(--size-xs); }
  .whole { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: end; margin-top: var(--sp-3); }
  .file { display: grid; gap: 0.15rem; font-size: var(--size-s); }
</style>
