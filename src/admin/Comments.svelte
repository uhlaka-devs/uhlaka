<script lang="ts">
/**
 * Conversations (ADR 0120 d9): the one moderation screen. What waits comes
 * first (topics visitors started, then comments), then what was reported;
 * "All" holds the rest. Approve, hide, delete, keep what was reported, reply
 * as the site, close or pin a conversation, mark a question's answer, and
 * turn a good reply into content (d4): an item of a page's questions or a new
 * draft entry. The writer's address is shown here, to answer them, and never
 * on the site. A reply says whose comment it answers; deleting a comment
 * deletes its replies.
 */
import { onMount } from 'svelte';
import { contentTypes, entryPath, type Site } from '../core/index.ts';
import { api, type Comment, type Moderation, type PageInfo } from './api.ts';
import { say, t } from './messages.ts';

let { site, entries, pages = [] }: { site: Site; entries: Record<string, { slug: string; title: string }[]>; pages?: PageInfo[] } = $props();
let shown = $state.raw<Moderation | null>(null);
let problem = $state('');
let done = $state('');
let tab = $state<'waiting' | 'reported' | 'all'>('waiting');
/** What the moderator is writing as the site, by comment. */
let replies = $state<Record<string, string>>({});
/** A summary's words as the moderator changes them before showing it (ADR 0120 d7), by conversation and language. */
let summaryWords = $state<Record<string, string>>({});
const summaryKey = (s: { type: string; slug: string; language: string }) => `${s.type}/${s.slug}/${s.language}`;

const attempt = async (work: () => Promise<Moderation & { made?: Record<string, string> }>, said?: (made: Record<string, string>) => string): Promise<void> => {
  problem = '';
  done = '';
  try {
    const next = await work();
    shown = next;
    if (said && next.made) done = said(next.made);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
};
const act = (what: Record<string, unknown>, said?: (made: Record<string, string>) => string) => attempt(() => api.moderate(what), said);
/** The classic calls, which answer the comments alone: the rest of the screen is asked again. */
const classic = (work: () => Promise<unknown>) => attempt(async () => (await work(), await api.conversations()));

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const typeOf = (id: string) => contentTypes(site).find((ty) => ty.id === id);
/** The entry a comment is on, by its title, and where it is on the site. */
const where = (type: string, entry: string): { title: string; href: string } => {
  const kind = typeOf(type);
  const title = entries[type]?.find((e) => e.slug === entry)?.title ?? entry;
  return { title, href: kind && site.url ? `${site.url}${entryPath(kind, entry)}` : '' };
};
const talkOf = (c: Comment) => shown?.conversations[`${c.type}/${c.entry}`] ?? {};
const reportsOf = (c: Comment) => shown?.reports[c.id];
const list = $derived.by((): Comment[] => {
  const all = shown?.comments ?? [];
  if (tab === 'waiting') return all.filter((c) => !c.approved && !c.spam && !c.hidden);
  if (tab === 'reported') return all.filter((c) => reportsOf(c)).sort((a, b) => (reportsOf(b)?.count ?? 0) - (reportsOf(a)?.count ?? 0));
  return all;
});
const reportedCount = $derived(Object.keys(shown?.reports ?? {}).length);
const waitingSummaries = $derived((shown?.summaries ?? []).filter((s) => s.waiting));
const waitingCount = $derived((shown?.comments ?? []).filter((c) => !c.approved && !c.spam && !c.hidden).length + (shown?.topics.length ?? 0) + waitingSummaries.length);

onMount(() => {
  void attempt(api.conversations).then(() => {
    // Something reported is shown first (d9).
    if (reportedCount && !waitingCount) tab = 'reported';
  });
});
/** A reply by the site (ADR 0120 d9), and since ADR 0149 d9 with who of the admin wrote it: `@site:<id>`. */
const fromSite = (visitor: string | undefined): boolean => visitor === '@site' || !!visitor?.startsWith('@site:');
</script>

<section class="screen" data-list="comments">
  <header>
    <h1>{t.comments.heading}</h1>
  </header>
  <p class="hint">{t.comments.intro}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  {#if done}<p class="good" role="status" data-moderated>{done}</p>{/if}
  {#if shown}
    <div class="tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'waiting'} onclick={() => (tab = 'waiting')} data-tab="waiting">{t.comments.tabWaiting}{#if waitingCount} ({waitingCount}){/if}</button>
      <button type="button" role="tab" aria-selected={tab === 'reported'} onclick={() => (tab = 'reported')} data-tab="reported">{t.comments.tabReported}{#if reportedCount} ({reportedCount}){/if}</button>
      <button type="button" role="tab" aria-selected={tab === 'all'} onclick={() => (tab = 'all')} data-tab="all">{t.comments.tabAll}</button>
    </div>

    {#if tab === 'waiting' && shown.topics.length}
      <h2>{t.comments.topics}</h2>
      <ul class="comments">
        {#each shown.topics as topic (`${topic.type}/${topic.slug}`)}
          <li data-topic={`${topic.type}/${topic.slug}`}>
            <p class="from">
              <span class="state waiting">{t.comments.waiting}</span>
              {#if topic.question}<span class="signed">{t.comments.question}</span>{/if}
              <strong>{topic.title}</strong>
              <small>{say(t.comments.topicBy, { name: topic.name })} · {when(topic.at)} · {typeOf(topic.type)?.name ?? topic.type}</small>
            </p>
            <p class="body">{topic.text}</p>
            <div class="actions">
              <button type="button" onclick={() => act({ do: 'approveTopic', type: topic.type, entry: topic.slug })} data-topic-approve>{t.comments.approveTopic}</button>
              <button type="button" class="quiet" onclick={() => act({ do: 'deleteTopic', type: topic.type, entry: topic.slug })} data-topic-delete>{t.comments.removeTopic}</button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}

    {#if (tab === 'waiting' && waitingSummaries.length) || (tab === 'all' && shown.summaries.some((s) => s.shown))}
      <!-- Long conversations' summaries (d7): written by an extension, shown only once a moderator says so. -->
      <h2>{t.comments.summaries}</h2>
      <ul class="comments">
        {#each tab === 'waiting' ? waitingSummaries : shown.summaries.filter((s) => s.shown) as summary (summaryKey(summary))}
          {const key = $derived(summaryKey(summary))}
          {const place = $derived(where(summary.type, summary.slug))}
          <li data-summary={key}>
            <p class="from">
              <span class={['state', { waiting: tab === 'waiting' }]}>{tab === 'waiting' ? t.comments.waiting : t.comments.summaryShown}</span>
              {#if place.href}<a href={place.href} target="_blank" rel="noopener">{summary.title}</a>{:else}<strong>{summary.title}</strong>{/if}
              {#if summary.language}<small>{summary.language.toUpperCase()}</small>{/if}
            </p>
            {#if tab === 'waiting'}
              <p class="hint">{say(t.comments.summaryHint, { by: summary.by, count: summary.count })}</p>
              <textarea rows="5" aria-label={t.comments.summaries} value={summaryWords[key] ?? summary.waiting} oninput={(e) => (summaryWords[key] = e.currentTarget.value)} data-summary-words></textarea>
              <div class="actions">
                <button type="button" onclick={() => act({ do: 'summaryShow', type: summary.type, entry: summary.slug, language: summary.language, text: summaryWords[key] ?? summary.waiting })} data-summary-show>{t.comments.summaryShow}</button>
                <button type="button" class="quiet" onclick={() => act({ do: 'summaryDrop', type: summary.type, entry: summary.slug, language: summary.language })} data-summary-drop>{t.comments.summaryDrop}</button>
              </div>
            {:else}
              <p class="body">{summary.shown}</p>
              <div class="actions">
                <button type="button" class="quiet" onclick={() => act({ do: 'summaryHide', type: summary.type, entry: summary.slug, language: summary.language })} data-summary-hide>{t.comments.summaryHide}</button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if list.length === 0 && !(tab === 'waiting' && (shown.topics.length || waitingSummaries.length))}
      <p class="hint">{tab === 'reported' ? t.comments.nothingReported : t.comments.empty}</p>
    {:else if list.length}
      <ul class="comments">
        {#each list as c (c.id)}
          {const on = $derived(where(c.type, c.entry))}
          {const talk = $derived(talkOf(c))}
          {const reported = $derived(reportsOf(c))}
          <li data-comment={c.id} data-approved={c.approved ? 'yes' : c.spam ? 'spam' : c.hidden ? 'hidden' : 'no'}>
            <p class="from">
              <span class={['state', { waiting: !c.approved }]}>{c.approved ? t.comments.shown : c.spam ? t.comments.spam : c.hidden ? t.comments.hidden : t.comments.waiting}</span>
              {#if fromSite(c.visitor)}<strong>{t.comments.fromSite}</strong>{:else}<strong>{c.name}</strong> {#if c.email}<a href={`mailto:${c.email}`}>{c.email}</a>{/if}{/if}
              <small>{when(c.at)} · {#if on.href}<a href={on.href} target="_blank" rel="noopener">{say(t.comments.on, { entry: on.title })}</a>{:else}{say(t.comments.on, { entry: on.title })}{/if}</small>
            </p>
            {#if c.parent || (c.visitor && !fromSite(c.visitor)) || reported || talk.answer === c.id || talk.closed || talk.pinned}
              <p class="about">
                {#if c.parent}{const answered = $derived(shown.comments.find((one) => one.id === c.parent))}<span data-comment-reply>{say(t.comments.replyTo, { name: answered?.name ?? '…' })}</span>{/if}
                {#if c.visitor && !fromSite(c.visitor)}<span class="signed">{t.comments.signed}</span>{/if}
                {#if reported}<span class="reported" data-reported={reported.count}>{say(t.comments.reported, { count: reported.count })}{#if reported.reasons.length}: {reported.reasons.join(' · ')}{/if}</span>{/if}
                {#if talk.answer === c.id}<span class="signed">{t.comments.isAnswer}</span>{/if}
                {#if talk.closed}<span class="signed">{t.comments.closed}</span>{/if}
                {#if talk.pinned}<span class="signed">{t.comments.pinned}</span>{/if}
              </p>
            {/if}
            <p class="body">{c.body}</p>
            <div class="actions">
              {#if !c.approved}<button type="button" onclick={() => classic(() => api.approveComment(c.id))} data-comment-approve>{t.comments.approve}</button>{/if}
              {#if reported}<button type="button" onclick={() => act({ do: 'keep', comment: c.id })} data-comment-keep>{t.comments.keep}</button>{/if}
              {#if c.approved}<button type="button" onclick={() => act({ do: 'hide', comment: c.id })} data-comment-hide>{t.comments.hide}</button>{/if}
              <button type="button" class="quiet" onclick={() => classic(() => api.removeComment(c.id))} data-comment-delete>{t.comments.remove}</button>
              {#if c.approved && talk.question && !c.parent}
                <button type="button" class="quiet" onclick={() => act({ do: 'answer', type: c.type, entry: c.entry, comment: talk.answer === c.id ? '' : c.id })} data-comment-answer>{talk.answer === c.id ? t.comments.unanswer : t.comments.answer}</button>
              {/if}
              <button type="button" class="quiet" onclick={() => act({ do: talk.closed ? 'open' : 'close', type: c.type, entry: c.entry })} data-conversation-close>{talk.closed ? t.comments.open : t.comments.close}</button>
              <button type="button" class="quiet" onclick={() => act({ do: talk.pinned ? 'unpin' : 'pin', type: c.type, entry: c.entry })} data-conversation-pin>{talk.pinned ? t.comments.unpin : t.comments.pin}</button>
            </div>
            {#if c.approved}
              <details class="more">
                <summary>{t.comments.reply}</summary>
                <textarea rows="3" maxlength="3000" aria-label={t.comments.reply} bind:value={replies[c.id]} data-site-reply-text></textarea>
                <button type="button" disabled={!replies[c.id]?.trim()} onclick={() => act({ do: 'reply', comment: c.id, text: replies[c.id] }).then(() => (replies[c.id] = ''))} data-site-reply>{t.comments.replySend}</button>
              </details>
              <details class="more">
                <summary>{t.comments.content}</summary>
                <label>{t.comments.toFaq}
                  <select onchange={(e) => { const page = e.currentTarget.value; e.currentTarget.value = ''; if (page) void act({ do: 'faq', comment: c.id, page }, () => say(t.comments.toFaqDone, { page: pages.find((p) => p.slug === page)?.title ?? page })); }} data-to-faq>
                    <option value="">{t.comments.choose}</option>
                    {#each pages as page (page.slug)}<option value={page.slug}>{page.title}</option>{/each}
                  </select>
                </label>
                <label>{t.comments.toDraft}
                  <select onchange={(e) => { const to = e.currentTarget.value; e.currentTarget.value = ''; if (to) void act({ do: 'draft', comment: c.id, to }, () => t.comments.toDraftDone); }} data-to-draft>
                    <option value="">{t.comments.choose}</option>
                    {#each contentTypes(site) as type (type.id)}<option value={type.id}>{type.name}</option>{/each}
                  </select>
                </label>
              </details>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    <p class="trust">
      <label>{t.comments.trust}
        <input type="number" min="1" max="20" value={shown.trust} onchange={(e) => act({ do: 'trust', trust: Number(e.currentTarget.value) })} data-conversation-trust />
      </label>
      <small>{t.comments.trustHint}</small>
    </p>
  {/if}
</section>

<style>
  header { margin-bottom: var(--sp-2); }
  h1 { margin: 0; font-size: var(--size-2xl); }
  h2 { margin: var(--sp-5) 0 0; font-size: var(--size-l); }
  .tabs { display: flex; gap: var(--sp-2); margin-top: var(--sp-3); }
  .tabs button[aria-selected='true'] { background: var(--secondary-container); color: var(--on-secondary-container); }
  .comments { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-3); max-width: 46rem; }
  .comments li { padding: var(--sp-4) var(--sp-5); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .from { margin: 0 0 var(--sp-2); display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-3); align-items: baseline; }
  .from small { color: var(--on-surface-variant); }
  .state { font-size: var(--size-s); padding: 0.1rem var(--sp-2); border-radius: var(--shape-full); background: var(--success-container); color: var(--success); }
  .state.waiting { background: var(--warning-container); color: var(--warning); }
  .body { margin: 0 0 var(--sp-2); white-space: pre-line; }
  .about { margin: 0 0 var(--sp-2); display: flex; flex-wrap: wrap; gap: var(--sp-3); color: var(--on-surface-variant); font-size: var(--size-s); }
  .signed { padding: 0.1rem var(--sp-2); border-radius: var(--shape-full); background: var(--surface-container); }
  .reported { padding: 0.1rem var(--sp-2); border-radius: var(--shape-full); background: var(--error-container); color: var(--on-error-container); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .more { margin-top: var(--sp-2); font-size: var(--size-s); }
  .more summary { cursor: pointer; color: var(--on-surface-variant); }
  .more textarea { display: block; width: 100%; margin: var(--sp-2) 0; }
  li[data-summary] textarea { display: block; width: 100%; margin: var(--sp-2) 0; }
  .more label { display: grid; gap: var(--sp-1); margin-top: var(--sp-2); }
  .trust { margin-top: var(--sp-5); display: grid; gap: var(--sp-1); max-width: 46rem; }
  .trust input { width: 5rem; }
  .trust small { color: var(--on-surface-variant); }
  .good { color: var(--success); }
</style>
