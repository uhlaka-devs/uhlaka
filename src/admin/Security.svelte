<script lang="ts">
/**
 * Security (ADR 0133): how safe the site is, on one page, for the owner. Each
 * check is a line with a mark, a sentence, the people, keys or extensions it
 * names, and a button to the screen where it is fixed. Nothing is changed
 * here. Opening it is looking: the dot beside it in the menu goes until
 * something changes (d3).
 */
import { onMount } from 'svelte';
import { api, type SecurityCheck, type SecurityReport } from './api.ts';
import { say, t } from './messages.ts';

let { onopen }: { onopen?: (view: string) => void } = $props();

let report = $state<SecurityReport | null>(null);
let local = $state(false);
let problem = $state('');
let checking = $state(false);

const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function check(): Promise<void> {
  checking = true;
  try {
    const answered = (await api.security()) as SecurityReport & { local?: boolean };
    local = answered.local === true;
    report = answered;
    problem = '';
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    checking = false;
  }
}
onMount(check);

/** Where each check's fix is made; none for what is set on the server. */
const GO: Partial<Record<SecurityCheck['id'], string>> = { secondFactor: 'me', people: 'people', sessions: 'me', keys: 'me', extensions: 'extensions', backups: 'backups' };

const n = (value: unknown): number => Number(value ?? 0) || 0;
const text = (value: unknown): string => String(value ?? '');
const s = t.security;

/** The sentences a check says, from what it found. */
function sentences(c: SecurityCheck): string[] {
  const f = c.facts;
  switch (c.id) {
    case 'https':
      return [say(f.secure ? (f.plain ? s.https.plain : s.https.good) : f.local ? s.https.local : s.https.do, { address: text(f.address) })];
    case 'secondFactor':
      return c.state === 'good' ? [s.secondFactor.good] : [...(!f.mine ? [s.secondFactor.mine] : []), ...(!f.required ? [s.secondFactor.notRequired] : []), ...(n(f.without) ? [s.secondFactor.without] : [])];
    case 'people':
      return [say(s.people.counts, { owners: n(f.owners), editors: n(f.editors) }), ...(n(f.idle) ? [say(s.people.idle, { count: n(f.idle), days: n(f.days) })] : [])];
    case 'sessions':
      return [n(f.many) ? say(s.sessions.many, { most: n(f.most) }) : c.items.length ? s.sessions.good : s.sessions.none];
    case 'keys':
      if (!n(f.keys)) return [s.keys.none];
      return [n(f.idle) ? say(s.keys.idle, { count: n(f.idle), days: n(f.days) }) : say(s.keys.good, { count: n(f.keys) }), ...(n(f.publish) ? [say(s.keys.publish, { count: n(f.publish) })] : [])];
    case 'extensions':
      return [!n(f.on) ? s.extensions.none : n(f.others) ? say(s.extensions.others, { count: n(f.others) }) : s.extensions.good];
    case 'backups': {
      if (!f.kept) return [s.backups.notKept];
      if (!f.on) return [s.backups.off];
      const last = text(f.last) ? say(s.backups.last, { date: when(text(f.last)) }) : s.backups.none;
      if (c.state === 'do') return [s.backups.late, last];
      return [last, ...(!f.elsewhere ? [s.backups.notElsewhere] : !f.sealed ? [s.backups.notSealed] : text(f.last) ? [s.backups.good] : [])];
    }
    case 'proxy':
      return [c.state === 'look' ? say(s.proxy.look, { peer: text(f.peer) }) : s.proxy.good];
    case 'version':
      return [!text(f.latest) ? say(s.version.unknown, { version: text(f.version) }) : c.state === 'look' ? say(s.version.look, { latest: text(f.latest), version: text(f.version) }) : say(s.version.good, { version: text(f.version) })];
  }
  return [];
}

/** What an item's detail says: an extension's reach and what it uses, put in words; anything else as it is. */
const detail = (d: string): string => (d.startsWith('net:') ? say(s.extensions.net, { host: d.slice(4) }) : d.startsWith('uses:') ? say(s.extensions.uses, { what: d.slice(5) }) : d);
const tag = (name: string): string => (s.tags as Record<string, string>)[name] ?? name;
/** The date beside an item, said as what it is for that check. */
function dated(c: SecurityCheck, item: SecurityCheck['items'][number]): string {
  if (!item.at) return '';
  if (c.id === 'sessions') return say(s.sessions.item, { count: item.count ?? 0, date: day(item.at) });
  if (c.id === 'keys') return say(item.tags.includes('noEnd') ? s.used : s.ends, { date: day(item.at) });
  return say(s.seen, { date: day(item.at) });
}
</script>

<section class="screen security" data-screen="security">
  <h1>{s.heading}</h1>
  <p class="hint">{s.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if local}
    <p class="hint" data-security-local>{s.local}</p>
  {:else if report}
    <p class="summary" data-security-summary>
      {report.needs || report.looks ? say(s.summary, { needs: report.needs, looks: report.looks }) : s.allGood}
      <small>{say(s.checked, { when: when(report.at) })}</small>
      <button type="button" class="quiet" onclick={check} disabled={checking} data-security-again>{s.again}</button>
    </p>
    <ul class="checks">
      {#each report.checks as c (c.id)}
        <li class="check {c.state}" data-security-check={c.id} data-state={c.state}>
          <div class="head">
            <span class="mark" aria-hidden="true">{c.state === 'good' ? '✓' : c.state === 'look' ? '!' : '✕'}</span>
            <h2>{s[c.id].title}</h2>
            <span class="state">{s.states[c.state]}</span>
            {#if GO[c.id] && c.state !== 'good'}<button type="button" class="quiet" onclick={() => onopen?.(GO[c.id] as string)} data-security-go={c.id}>{s.go}</button>{/if}
          </div>
          {#each sentences(c) as line, i (i)}<p>{line}</p>{/each}
          {#if c.items.length}
            <ul class="items">
              {#each c.items as item, i (i)}
                <li>
                  <strong>{item.name}</strong>
                  {#each item.tags as name (name)}<span class="tag {name}">{tag(name)}</span>{/each}
                  {#if dated(c, item)}<small>{dated(c, item)}</small>{/if}
                  {#if item.detail?.filter(Boolean).length}<small class="detail">{item.detail.filter(Boolean).map(detail).join(' · ')}</small>{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .security { max-width: 46rem; }
  .summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-2) var(--sp-3); font: var(--title-s); }
  .summary small { font: var(--body-s); color: var(--on-surface-variant); }
  .checks { list-style: none; padding: 0; margin: var(--sp-4) 0 0; display: grid; gap: var(--sp-3); }
  .check { padding: var(--sp-3) var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface); }
  .check.look { border-color: var(--warning); }
  .check.do { border-color: var(--error); }
  .head { display: flex; align-items: center; gap: var(--sp-2); }
  .head h2 { margin: 0; font: var(--title-s); flex: 1; }
  .mark { display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; font-weight: 700; background: var(--surface-high); color: var(--on-surface); }
  .good .mark { background: var(--success-container); color: var(--on-success-container); }
  .look .mark { background: var(--warning-container); color: var(--on-warning-container); }
  .do .mark { background: var(--error-container); color: var(--on-error-container); }
  .state { font: var(--label-m); color: var(--on-surface-variant); }
  .check p { margin: var(--sp-2) 0 0; }
  .items { list-style: none; padding: 0; margin: var(--sp-2) 0 0; display: grid; gap: var(--sp-1); }
  .items li { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-1) var(--sp-2); }
  .items small { color: var(--on-surface-variant); }
  .detail { flex-basis: 100%; }
  .tag { font: var(--label-s); padding: 0 var(--sp-2); border-radius: var(--shape-full, 999px); background: var(--surface-high); }
  .tag.idle, .tag.many, .tag.byHand, .tag.unsigned, .tag.publishes { background: var(--warning-container); color: var(--on-warning-container); }
  .bad { color: var(--error); }
</style>
