<script lang="ts">
/**
 * Proposals (ADR 0166): changes to several pages, the menu and the style, made
 * by a colleague or an AI agent and kept apart from the site. Each is seen
 * whole at one link, worked on by the owner and the editors, and accepted,
 * refused or taken back by the owner in one click.
 */
import { onMount } from 'svelte';
import { api, enterProposal, type Proposal, type ProposalClash, type ProposedChange, SiteMoved } from './api.ts';
import { say, t } from './messages.ts';

let { owner, me, onwaiting, onsite }: { owner: boolean; me: string; onwaiting: (count: number) => void; onsite: () => void } = $props();

let proposals = $state<Proposal[] | null>(null);
let title = $state('');
let note = $state('');
let said = $state('');
let problem = $state('');
let busy = $state('');
/** The proposal whose refusal is being written, and its words. */
let refusing = $state('');
let answer = $state('');
/** What changed on the site under a proposal, asked about before it is replaced. */
let moved = $state<{ id: string; what: 'accept' | 'back'; clashes: ProposalClash[] } | null>(null);
let links = $state<Record<string, { url: string; until: string }>>({});
let copied = $state('');

const date = (at: string): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const day = (at: string): string => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
const DAY = 86_400_000;
/** Until when an accepted one can be taken back. */
const backUntil = (at: string): string => day(new Date(Date.parse(at) + 30 * DAY).toISOString());
const deciding = (one: Proposal): boolean => one.state === 'open' || one.state === 'sent';

async function attempt(id: string, work: () => Promise<void>): Promise<void> {
  problem = said = '';
  busy = id;
  try {
    await work();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    busy = '';
  }
}
function take(answered: { proposals: Proposal[]; waiting: number }): void {
  proposals = answered.proposals;
  onwaiting(answered.waiting);
}
onMount(() => attempt('', async () => take(await api.proposals())));

const start = () =>
  attempt('new', async () => {
    const { proposal } = await api.startProposal(title, note);
    enterProposal(proposal.id);
  });
const send = (one: Proposal) =>
  attempt(one.id, async () => {
    take(await api.sendProposal(one.id));
    said = say(t.proposals.sentNow, { title: one.title });
  });
const link = (one: Proposal) =>
  attempt(one.id, async () => {
    const made = await api.proposalLink(one.id);
    links = { ...links, [one.id]: { url: `${location.origin}${made.path}`, until: made.until } };
  });
const copy = (id: string) =>
  attempt(id, async () => {
    await navigator.clipboard.writeText(links[id]?.url ?? '');
    copied = id;
  });
/** Accepted or taken back; what changed on the site since is asked about first. */
const decide = (one: Proposal, what: 'accept' | 'back', anyway = false) =>
  attempt(one.id, async () => {
    try {
      const answered = what === 'accept' ? await api.acceptProposal(one.id, one.updatedAt, anyway) : await api.takeProposalBack(one.id, anyway);
      moved = null;
      take(answered);
      onsite();
      said = say(what === 'accept' ? t.proposals.acceptedNow : t.proposals.backNow, { title: one.title });
    } catch (error) {
      if (!(error instanceof SiteMoved)) {
        // Written to since it was shown here: shown again as it is now.
        take(await api.proposals());
        throw error;
      }
      moved = { id: one.id, what, clashes: error.clashes };
    }
  });
const refuse = (one: Proposal) =>
  attempt(one.id, async () => {
    take(await api.refuseProposal(one.id, answer));
    refusing = answer = '';
  });
const remove = (one: Proposal) => {
  if (!confirm(say(t.proposals.deleteConfirm, { title: one.title }))) return;
  return attempt(one.id, async () => take(await api.deleteProposal(one.id)));
};

const settingName = (name: string): string => (t.proposals.settings as Record<string, string>)[name] ?? name;
const nameOf = (what: string, page: string): string => (what === 'style' ? t.proposals.style : what.startsWith('site:') ? settingName(what.slice(5)) : page || t.app.home);
/** The menu's words, the footer's and the header's are several settings: each is named once. */
const named = (changes: ProposedChange[]) => {
  const out = new Map<string, { label: string; how: ProposedChange['how'] }>();
  for (const change of changes) {
    const label = nameOf(change.what, change.title);
    out.set(change.kind === 'page' ? change.what : label, { label, how: change.how });
  }
  return [...out.values()];
};
</script>

<section class="screen" data-list="proposals">
  <h1>{t.proposals.heading}</h1>
  <p class="hint">{t.proposals.intro}</p>

  <form
    class="new"
    onsubmit={(e) => {
      e.preventDefault();
      if (title.trim()) void start();
    }}
  >
    <label class="field"><span>{t.proposals.title}</span><input type="text" maxlength="200" bind:value={title} placeholder={t.proposals.titleHint} data-proposal-title /></label>
    <label class="field"><span>{t.proposals.note}</span><textarea rows="2" maxlength="2000" bind:value={note} data-proposal-note></textarea></label>
    <button type="submit" class="primary" disabled={!title.trim() || busy === 'new'} data-proposal-start>{t.proposals.start}</button>
  </form>

  {#if said}<p role="status" data-proposal-said>{said}</p>{/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if proposals?.length === 0}
    <p class="hint" data-proposals-none>{t.proposals.none}</p>
  {:else if proposals}
    <ul class="list">
      {#each proposals as one (one.id)}
        <li data-proposal={one.title} data-proposal-state={one.state}>
          <header>
            <h2>{one.title}</h2>
            <span class={['state', { waiting: one.state === 'sent' }]}>{t.proposals.states[one.state]}</span>
          </header>
          <small>{one.via ? say(t.proposals.byKey, { name: one.by || '?', key: one.via, date: date(one.madeAt) }) : one.by ? say(t.proposals.by, { name: one.by, date: date(one.madeAt) }) : date(one.madeAt)}</small>
          {#if one.note}<p class="note">{one.note}</p>{/if}
          {#if one.answer}<p class="note answer" data-proposal-answer>{say(t.proposals.answer, { note: one.answer })}</p>{/if}
          {#if one.changes.length}
            <ul class="changes" aria-label={t.proposals.changes}>
              {#each named(one.changes) as change (change.label + change.how)}<li class={{ gone: change.how === 'removed' }}><span>{change.label}</span> <small>{t.proposals.how[change.how]}</small></li>{/each}
            </ul>
          {:else}
            <p class="hint">{t.proposals.empty}</p>
          {/if}

          {#if links[one.id] && (deciding(one) || one.state === 'refused')}
            <div class="row">
              <a class="open" href={links[one.id]?.url} target="_blank" rel="noopener" data-proposal-open>{t.proposals.open} ↗</a>
              <input type="text" readonly value={links[one.id]?.url} aria-label={t.proposals.preview} onfocus={(e) => e.currentTarget.select()} data-proposal-url />
              <button type="button" onclick={() => copy(one.id)}>{copied === one.id ? t.together.copied : t.together.copy}</button>
            </div>
            <p class="hint">{say(t.proposals.linkUntil, { date: day(links[one.id]?.until ?? '') })}</p>
          {/if}

          {#if moved?.id === one.id}
            <div class="moved" role="alertdialog" aria-label={t.proposals.movedTitle} data-proposal-moved>
              <p><strong>{moved.what === 'accept' ? t.proposals.movedTitle : t.proposals.movedBackTitle}</strong></p>
              <ul>{#each moved.clashes as clash (clash.what)}<li>{nameOf(clash.what, clash.title)}: {clash.why === 'draft' ? t.proposals.clashDraft : t.proposals.clashMoved}</li>{/each}</ul>
              <p class="hint">{moved.what === 'accept' ? t.proposals.movedHint : t.proposals.movedBackHint}</p>
              <div class="actions">
                <button type="button" onclick={() => (moved = null)}>{t.app.cancel}</button>
                <button type="button" class="danger" onclick={() => moved && decide(one, moved.what, true)} data-proposal-anyway>{moved.what === 'accept' ? t.proposals.acceptAnyway : t.proposals.backAnyway}</button>
              </div>
            </div>
          {:else if refusing === one.id}
            <label class="field"><span>{t.proposals.refuseNote}</span><textarea rows="3" maxlength="2000" bind:value={answer} data-proposal-refuse-note></textarea></label>
            <div class="actions">
              <button type="button" onclick={() => (refusing = '')}>{t.app.cancel}</button>
              <button type="button" class="danger" disabled={busy === one.id} onclick={() => refuse(one)} data-proposal-refuse-now>{t.proposals.refuse}</button>
            </div>
          {:else}
            <div class="actions">
              {#if deciding(one) && owner && one.changes.length}
                <button type="button" class="primary" disabled={busy === one.id} onclick={() => decide(one, 'accept')} data-proposal-accept>{t.proposals.accept}</button>
              {/if}
              {#if (deciding(one) || one.state === 'refused') && one.changes.length && !links[one.id]}<button type="button" onclick={() => link(one)} data-proposal-preview>{t.proposals.preview}</button>{/if}
              {#if deciding(one) || one.state === 'refused'}<button type="button" onclick={() => enterProposal(one.id)} data-proposal-work>{t.proposals.work}</button>{/if}
              {#if !owner && (one.state === 'open' || one.state === 'refused') && one.changes.length}<button type="button" class="primary" disabled={busy === one.id} onclick={() => send(one)} data-proposal-send>{t.proposals.send}</button>{/if}
              {#if deciding(one) && owner && one.changes.length}<button type="button" onclick={() => ((refusing = one.id), (answer = ''))} data-proposal-refuse>{t.proposals.refuse}</button>{/if}
              {#if one.state === 'accepted' && owner}<button type="button" disabled={busy === one.id} onclick={() => decide(one, 'back')} data-proposal-back>{t.proposals.back}</button>{/if}
              {#if one.state !== 'accepted' && (owner || one.userId === me)}<button type="button" class="danger" onclick={() => remove(one)} data-proposal-delete>{t.proposals.delete}</button>{/if}
            </div>
            {#if one.state === 'accepted'}<p class="hint">{say(t.proposals.backUntil, { date: backUntil(one.decidedAt) })}</p>{/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  h1 { margin: 0 0 var(--sp-2); font-size: var(--size-2xl); }
  h2 { margin: 0; font-size: var(--size-l); text-transform: none; letter-spacing: normal; color: var(--on-surface); }
  .new { display: grid; gap: var(--sp-3); max-width: 46rem; margin: var(--sp-4) 0; }
  .new .field { margin: 0; }
  .new button { justify-self: start; }
  .list { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-3); max-width: 46rem; }
  .list > li { display: grid; gap: var(--sp-2); padding: var(--sp-4); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); overflow-wrap: anywhere; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2); }
  .state { padding: 0.1rem var(--sp-3); border-radius: 999px; background: var(--surface-container); color: var(--on-surface-variant); font-size: var(--size-s); }
  .state.waiting { background: var(--warning-container); color: var(--on-warning-container); }
  small { color: var(--on-surface-variant); }
  .note { margin: 0; white-space: pre-line; }
  .answer { padding-inline-start: var(--sp-3); border-inline-start: 3px solid var(--outline); }
  .changes { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-2); }
  .changes li { padding: var(--sp-1) var(--sp-3); border-radius: var(--shape-sm); background: var(--surface-container); }
  .changes li.gone span { text-decoration: line-through; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .row input { flex: 1; min-width: 10rem; }
  .hint { margin: 0; }
  .moved { display: grid; gap: var(--sp-2); padding: var(--sp-3); border-radius: var(--shape-sm); background: var(--warning-container); color: var(--on-warning-container); }
  .moved p, .moved ul { margin: 0; }
  .moved .hint { color: inherit; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .actions button.danger { margin: 0; }
</style>
