<script lang="ts">
/**
 * "Ready to publish" (ADR 0162): every check of the site on one screen, what
 * needs doing first, each finding with where it is and what fixes it. A fix is
 * made here when one answer is enough (where a link leads, what a picture
 * shows); the rest open the page, on the block it is about.
 */
import { onMount } from 'svelte';
import { languageName, LONG_TITLE } from '../core/index.ts';
import type { Finding, FindingPlace, Readiness, Waiting } from '../site/readiness.ts';
import { api, ExamplesLeft, FieldsRefused, type Lists } from './api.ts';
import { say, t } from './messages.ts';
import { SECURITY_GO, securitySentences } from './security.ts';

let {
  owner,
  pages,
  statement = false,
  onstatement,
  onedit,
  onopen,
  onlists,
  onfixed,
}: {
  owner: boolean;
  /** How many pages and entries the site has: a small site is read as the screen opens. */
  pages: number;
  /** Whether the site has no accessibility statement yet, and how to start one (ADR 0132 d5): offered, never made alone. */
  statement?: boolean;
  onstatement?: () => void;
  onedit: (place: { kind: string; slug: string; block?: string }) => void;
  onopen: (view: string) => void;
  onlists: (lists: Lists) => void;
  /** Something on the site changed: what the admin holds is read again. */
  onfixed: () => Promise<void>;
} = $props();

/** Up to how many pages the site is read without being asked. */
const SMALL = 500;
/** How long a check may take and still be made again by itself after a fix. */
const QUICK_MS = 3000;

let check = $state.raw<Readiness | null>(null);
let problem = $state('');
let working = $state(false);
let took = 0;
/** What was typed for each finding, which are done, and what a fix answered when it was refused. */
let typed = $state<Record<string, string>>({});
let done = $state<Record<string, boolean>>({});
let refused = $state<Record<string, string>>({});
let busy = $state('');

const GROUPS = ['visitors', 'links', 'pictures', 'access', 'search', 'languages'] as const;
const c = t.check;
const keyOf = (f: Finding): string => [f.id, f.text ?? '', f.to ?? '', f.language ?? '', f.count === 1 ? (f.places[0]?.path ?? '') : ''].join('|');
const groups = $derived(GROUPS.map((id) => ({ id, findings: (check?.findings ?? []).filter((f) => f.group === id) })).filter((g) => g.findings.length || (g.id === 'access' && statement && !!onstatement)));
const nothing = $derived(!!check && check.needs + check.looks === 0);

async function run(): Promise<void> {
  working = true;
  problem = '';
  const from = performance.now();
  try {
    check = (await api.check()).check;
    took = performance.now() - from;
    done = {};
    refused = {};
    typed = {};
    for (const f of check.findings) if (f.suggest) typed[keyOf(f)] = f.suggest;
  } catch (error) {
    check = null;
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    working = false;
  }
}
onMount(() => {
  if (pages <= SMALL) void run();
});

/** One fix made; a small site is then read again, so the list says what is left. */
async function attempt(key: string, change: () => Promise<unknown>): Promise<void> {
  busy = key;
  delete refused[key];
  try {
    await change();
    done[key] = true;
  } catch (error) {
    refused[key] =
      error instanceof ExamplesLeft ? say(t.patterns.examplesLeft, { words: error.examples.slice(0, 3).join('", "') })
      : error instanceof FieldsRefused ? say(t.ctypes.cannotPublish, { count: error.issues.length })
      : error instanceof Error ? error.message : String(error);
    return;
  } finally {
    busy = '';
  }
  // What was typed beside another finding is not lost to a new reading.
  const writing = Object.entries(typed).some(([k, v]) => k !== key && !done[k] && v.trim() && v !== (check?.findings.find((f) => keyOf(f) === k)?.suggest ?? ''));
  if (took < QUICK_MS && !writing) await run();
}
const fix = (key: string, body: { fix: string } & Record<string, string>): Promise<void> =>
  attempt(key, async () => {
    await api.fix(body);
    await onfixed();
  });
const publish = (key: string, target: { kind: string; slug: string }): Promise<void> => attempt(key, async () => onlists(await api.publish(target.slug, target.kind)));

/** What a finding says, in one sentence. */
function sentence(f: Finding): string {
  const text = f.text ?? '';
  switch (f.id) {
    case 'closed': return f.closed === 'soon' ? c.closedSoon : c.closedMaintenance;
    case 'home': return c.home;
    case 'examples': return say(c.examples, { text });
    case 'footer': return say(c.footer, { text });
    case 'unpublished': return say(c.unpublished, { title: f.to ?? '', text });
    case 'broken': return say(c.broken, { text });
    case 'unnamed': return c.unnamed;
    case 'redirect': return say(c.redirect, { from: text, to: f.to ?? '', problem: c[f.redirect === 'missing' ? 'lost' : (f.redirect ?? 'loop')] ?? '' });
    case 'skipped': return say(c.accessSkipped, { text });
    case 'vague': return say(c.accessVague, { text });
    case 'empty': return c.accessEmpty;
    case 'contrast': return say(c.accessContrast, { text });
    case 'long': return say(c.seoLong, { title: text, count: LONG_TITLE });
    case 'duplicate': return say(c.seoDuplicate, { title: text });
    case 'hidden': return c.seoHidden;
    case 'blocked': return c.seoBlocked;
    case 'untranslated': return say(c.untranslated, { count: f.missing ?? 0, language: languageName(f.language ?? '') });
  }
}
const named = (place: FindingPlace): string => place.title || place.path;
const edit = (place: FindingPlace): void => {
  if (place.kind !== undefined && place.slug !== undefined) onedit({ kind: place.kind, slug: place.slug, ...(place.block ? { block: place.block } : {}) });
};

const waitingName = (w: Waiting): string => (w.kind === 'style' ? (t.look.parts.style ?? '') : w.kind === 'template' ? say(c.templateOf, { name: w.title }) : w.title || w.slug);
function openWaiting(w: Waiting): void {
  if (w.kind === 'style') onopen('design/style');
  else if (w.kind === 'template') onopen(`templates/${w.slug}`);
  else onedit({ kind: w.kind, slug: w.slug });
}
/** The style and the types' pages are the owner's, published from Design. */
const publishedHere = (w: Waiting): boolean => w.kind !== 'style' && w.kind !== 'template';
</script>

{#snippet field(key: string, label: string, button: string, go: () => void, list = '', max = 2000)}
  <form class="fix" onsubmit={(event) => (event.preventDefault(), go())}>
    <label><span>{label}</span> <input type="text" list={list || undefined} maxlength={max} bind:value={typed[key]} data-fix-value /></label>
    <button type="submit" disabled={!!busy || !(typed[key] ?? '').trim()} data-fix-go>{button}</button>
  </form>
{/snippet}

<section class="screen check" data-screen="check" data-site-check>
  <h1>{c.heading}</h1>
  <p class="hint">{c.intro}{#if pages > SMALL} {c.large}{/if}</p>
  <p class="summary">
    {#if check}<strong class={{ good: nothing }} data-check-summary data-needs={check.needs} data-looks={check.looks}>{nothing ? c.fine : say(t.security.summary, { needs: check.needs, looks: check.looks })}</strong>{/if}
    <button type="button" class={{ primary: !check }} onclick={run} disabled={working} data-check-run>{working ? c.working : check ? t.security.again : c.run}</button>
  </p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}

  {#if check}
    {#each groups as group (group.id)}
      <h2>{c.groups[group.id]}</h2>
      <ul class="findings" data-check-group={group.id}>
        {#each group.findings as f, i (`${i}${keyOf(f)}`)}
          {const key = $derived(keyOf(f))}
          <li class={[`finding ${f.state}`, { done: done[key] }]} data-finding={f.id} data-state={f.state}>
            <span class="mark" aria-hidden="true">{done[key] ? '✓' : f.state === 'do' ? '✕' : '!'}</span>
            <div class="body">
              <p class="said"><span class="state">{t.security.states[f.state]}</span> <span class="words">{sentence(f)}</span></p>
              {#if f.id === 'unnamed'}<img src={f.text} alt="" loading="lazy" />{/if}
              {#if f.places.length && f.id !== 'home'}
                <p class="places">
                  <span>{c.on}</span>
                  {#each f.places as place (place.path)}
                    {#if place.kind !== undefined}<button type="button" class="quiet" onclick={() => edit(place)} aria-label={say(c.open, { title: named(place) })} title={place.path} data-finding-open={place.path}>{named(place)}</button>{:else}<code>{place.path}</code>{/if}
                  {/each}
                  {#if f.count > f.places.length}<small>{say(c.morePlaces, { count: f.count - f.places.length })}</small>{/if}
                </p>
              {/if}
              {#if done[key]}
                <p class="good" role="status" data-finding-done>{c.fixed}</p>
              {:else if f.fix === 'publish' && f.target}
                {const target = $derived(f.target)}
                <button type="button" onclick={() => publish(key, target)} disabled={!!busy} data-fix-go>{c.publish}</button>
              {:else if f.id === 'footer'}
                <button type="button" onclick={() => onopen('design/footer')} data-finding-go>{t.look.parts.footer}</button>
              {:else if f.id === 'home'}
                <button type="button" onclick={() => onopen('pages')} data-finding-go>{t.nav.pages}</button>
              {:else if f.fix === 'link'}
                {@render field(key, c.leadTo, c.leadGo, () => fix(key, { fix: 'link', from: f.text ?? '', to: typed[key] ?? '' }), 'popup-links')}
              {:else if f.fix === 'describe'}
                {@render field(key, c.shows, c.save, () => fix(key, { fix: 'describe', src: f.text ?? '', alt: typed[key] ?? '' }), '', 300)}
              {:else if f.fix === 'colours'}
                {const place = $derived(f.places[0])}
                <button type="button" onclick={() => fix(key, { fix: 'colours', kind: 'page', slug: place?.slug ?? '' })} disabled={!!busy} data-fix-go>{c.colours}</button>
              {:else if f.fix === 'show'}
                <button type="button" onclick={() => fix(key, { fix: 'show', kind: 'page', slug: '' })} disabled={!!busy} data-fix-go>{c.show}</button>
              {:else if f.fix === 'title'}
                {#each f.places.filter((p) => p.main) as place (place.path)}
                  {const own = $derived(`${key}|${place.path}`)}
                  {#if done[own]}<p class="good" role="status">{c.fixed}</p>
                  {:else}{@render field(own, say(c.titleOf, { title: named(place) }), c.save, () => fix(own, { fix: 'title', kind: place.kind ?? 'page', slug: place.slug ?? '', title: typed[own] ?? '' }), '', LONG_TITLE)}{/if}
                  {#if refused[own]}<p class="bad" role="alert">{refused[own]}</p>{/if}
                {/each}
              {:else if f.fix === 'redirect' && owner}
                {#if f.redirect !== 'shadowed'}{@render field(key, c.leadTo, c.redirectGo, () => fix(key, { fix: 'redirect', from: f.text ?? '', to: typed[key] ?? '' }), 'popup-links')}{/if}
                <button type="button" class="quiet" onclick={() => fix(key, { fix: 'redirect', from: f.text ?? '' })} disabled={!!busy} data-fix-remove>{c.remove}</button>
              {:else if (f.id === 'closed' || f.id === 'blocked') && owner}
                <button type="button" onclick={() => onopen('settings')} data-finding-go>{c.settings}</button>
              {/if}
              {#if refused[key]}<p class="bad" role="alert" data-finding-refused>{refused[key]}</p>{/if}
            </div>
          </li>
        {/each}
      </ul>
      {#if group.id === 'access' && statement && onstatement}
        <p class="hint" data-check-statement>{c.statement} <button type="button" class="quiet" onclick={onstatement} data-check-statement-make>{c.statementMake}</button></p>
      {/if}
    {/each}
    {#if check.more}<p class="hint" data-check-more>{say(c.more, { count: check.more })}</p>{/if}

    {#if check.security.length}
      <h2>{c.groups.security}</h2>
      <ul class="findings" data-check-group="security">
        {#each check.security as one (one.id)}
          <li class="finding {one.state}" data-finding={one.id} data-state={one.state}>
            <span class="mark" aria-hidden="true">{one.state === 'do' ? '✕' : '!'}</span>
            <div class="body">
              <p class="said"><span class="state">{t.security.states[one.state]}</span> <strong>{t.security[one.id].title}</strong></p>
              {#each securitySentences(one) as line, i (i)}<p>{line}</p>{/each}
              <!-- Each person, key or extension by name is on the Security screen; one fixed on the server has only that. -->
              <button type="button" onclick={() => onopen(SECURITY_GO[one.id] ?? 'security')} data-finding-go>{t.security.go}</button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}

    {#if check.waiting.length}
      <h2>{c.waiting}</h2>
      <p class="hint">{c.waitingHint}</p>
      <ul class="waiting" data-check-waiting>
        {#each check.waiting as w (`${w.kind}/${w.slug}`)}
          {const key = $derived(`waiting|${w.kind}/${w.slug}`)}
          {#if owner || publishedHere(w)}
            <li data-waiting={`${w.kind}/${w.slug}`}>
              <button type="button" class="quiet name" onclick={() => openWaiting(w)} aria-label={say(c.open, { title: waitingName(w) })}>{waitingName(w)}</button>
              <small>{w.changed ? c.isChanged : c.isNew}</small>
              {#if done[key]}<span class="good" role="status">{c.fixed}</span>
              {:else if publishedHere(w)}<button type="button" onclick={() => publish(key, w)} disabled={!!busy} aria-label={`${c.publish}: ${waitingName(w)}`} data-waiting-publish>{c.publish}</button>{/if}
              {#if refused[key]}<p class="bad" role="alert">{refused[key]}</p>{/if}
            </li>
          {/if}
        {/each}
      </ul>
      {#if check.waitingCount > check.waiting.length}<p class="hint">{say(c.waitingMore, { count: check.waitingCount - check.waiting.length })}</p>{/if}
    {/if}

    {#if check.server.length}
      <details data-check-server>
        <summary>{c.server}</summary>
        <ul>
          {#each check.server as what (what)}<li data-server-only={what}>{c.serverOnly[what]}</li>{/each}
        </ul>
      </details>
    {/if}
  {/if}
</section>

<style>
  .check { max-width: 52rem; }
  .summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); font: var(--title-s); }
  h2 { margin: var(--sp-6) 0 var(--sp-2); font: var(--title-m, var(--title-s)); }
  .findings, .waiting { list-style: none; padding: 0; margin: 0; display: grid; gap: var(--sp-3); }
  .finding { display: flex; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface); }
  .finding.do { border-color: var(--error); }
  .finding.look { border-color: var(--warning); }
  .finding.done { border-color: var(--outline-variant); }
  .mark { flex: none; display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; font-weight: 700; }
  .do .mark { background: var(--error-container); color: var(--on-error-container); }
  .look .mark { background: var(--warning-container); color: var(--on-warning-container); }
  .done .mark { background: var(--success-container); color: var(--on-success-container); }
  .body { flex: 1; min-width: 0; display: grid; gap: var(--sp-2); justify-items: start; }
  .body p { margin: 0; overflow-wrap: anywhere; }
  .words { display: inline-block; }
  .words::first-letter { text-transform: uppercase; }
  .state { font: var(--label-m); color: var(--on-surface-variant); margin-inline-end: var(--sp-1); }
  .places { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-1); color: var(--on-surface-variant); }
  img { max-width: 10rem; max-height: 7rem; border-radius: var(--shape-sm, 4px); }
  .fix { display: flex; flex-wrap: wrap; align-items: end; gap: var(--sp-2); width: 100%; }
  .fix label { flex: 1 1 16rem; display: grid; gap: var(--sp-1); min-width: 0; }
  .fix label span { justify-self: start; }
  .fix input { width: 100%; box-sizing: border-box; }
  .waiting { gap: 0; }
  .waiting li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1) var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px solid var(--outline-variant); }
  .waiting .name { text-align: start; }
  .waiting li > :last-child:is(button) { margin-inline-start: auto; }
  .waiting p { flex-basis: 100%; margin: 0; }
  details { margin-top: var(--sp-6); }
  .good { color: var(--success); }
  .bad { color: var(--error); }
</style>
