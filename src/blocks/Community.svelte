<script lang="ts">
/**
 * The conversations across the site (ADR 0120 d2): a view over them, not a
 * place apart. It lists the topics visitors started and the entries of every
 * type that takes comments, pinned first, then by their newest activity, with
 * "All", "Unanswered" and "Answered" chosen without script (radio buttons the
 * stylesheet reads). Where a type lets visitors start a topic, its form is
 * kept between "who sees it" marks for those who may write, and a line to
 * sign in for everyone else: the page holds no visitor's name.
 */
import type { CommunityContent, ContentType, Post, ShownComment } from '../core/index.ts';
import { accountPath, contentTypes, entryPath, initialOf, pictureHref, whoMarks } from '../core/index.ts';
import { getLists, getSite, isEditing, marker } from './editing.ts';
import { dateText, wordsFor } from './words.ts';
import type { Block } from '../core/index.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as unknown as CommunityContent);
const editing = isEditing();
const mark = marker();
const { lists, language } = getLists();
const words = $derived(wordsFor(language));
const at = getSite();

interface Talk {
  type: ContentType;
  post: Post;
  replies: number;
  /** When something last happened: its newest comment, or the day it was published. */
  last: string;
  answered: boolean;
}

const latest = (post: Post): string => (post.comments ?? []).reduce((newest: string, one: ShownComment) => (one.at > newest ? one.at : newest), post.date);
const talks = $derived(
  Object.values(lists)
    .filter((list) => list.type.comments)
    .flatMap((list) =>
      list.entries.map((post): Talk => {
        const replies = (post.comments ?? []).length;
        return { type: list.type, post, replies, last: latest(post), answered: post.conversation?.question ? !!post.conversation.answer : replies > 0 };
      }),
    )
    .sort((a, b) => Number(!!b.post.conversation?.pinned) - Number(!!a.post.conversation?.pinned) || b.last.localeCompare(a.last) || a.post.title.localeCompare(b.post.title))
    .slice(0, c.count || 20),
);
/** The types a visitor may start a topic in. */
const open = $derived(at && c.start ? contentTypes(at.site).filter((t) => t.topics && t.commentsBy) : []);
const id = $derived(`community-${block.id}`);
const writers = (type: ContentType) => (type.commentsBy === 'members' ? { people: 'members' as const, levels: type.commentLevels ?? [] } : { people: 'signed' as const });
</script>

{#snippet start(type: ContentType)}
  {const key = $derived(`${block.id}-${type.id}`)}
  <details class="community-start">
    <summary>{open.length > 1 ? words.communityStartIn.replace('{type}', type.name) : words.communityStart}</summary>
    <form class="form" method="post" action="/_/topic" accept-charset="utf-8">
      <input type="hidden" name="back" value={at?.path ?? '/'} />
      <input type="hidden" name="type" value={type.id} />
      {#if language !== at?.site.language}<input type="hidden" name="language" value={language} />{/if}
      <p class="form-trap" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off" /></label></p>
      <p class="form-field"><label for={`topic-title-${key}`}>{words.topicTitle}</label><input id={`topic-title-${key}`} name="title" type="text" maxlength="160" required /></p>
      <p class="form-field"><label for={`topic-text-${key}`}>{words.topicText}</label><textarea id={`topic-text-${key}`} name="text" rows="6" maxlength="3000" required></textarea></p>
      {#if type.topicCategories?.length}
        <p class="form-field">
          <label for={`topic-category-${key}`}>{words.topicCategory}</label>
          <select id={`topic-category-${key}`} name="category" required>
            {#each type.topicCategories as category (category)}<option value={category}>{category}</option>{/each}
          </select>
        </p>
      {/if}
      <p class="form-consent"><input id={`topic-question-${key}`} name="question" type="checkbox" value="yes" /><label for={`topic-question-${key}`}>{words.topicQuestion}</label></p>
      <p class="form-consent"><input id={`topic-consent-${key}`} name="consent" type="checkbox" value="yes" required /><label for={`topic-consent-${key}`}>{words.topicConsent}</label></p>
      <p><button class="button" type="submit">{words.topicSend}</button></p>
    </form>
  </details>
{/snippet}

<div class="community" id={id} data-community>
  {#if c.title || editing}<h2 data-edit={mark('title')}>{c.title}</h2>{/if}
  {#if !editing && open.length}
    <p class="form-note form-sent" id="topic-sent" role="status">{words.topicSent}</p>
    <p class="form-note form-failed" id="topic-failed" role="alert">{words.topicFailed}</p>
    {#each open as type (type.id)}
      {@html whoMarks(`${id}-${type.id}`, writers(type)).open}{@render start(type)}{@html whoMarks(`${id}-${type.id}`, writers(type)).close}
    {/each}
    {@html whoMarks(`${id}-guest`, { people: 'guests' }).open}<p class="comment-sign-in">{open.every((t) => t.commentsBy === 'members') ? words.communityMembers : words.communitySignedOnly} <a href={at ? accountPath(at.site) : '/_/account'}>{words.commentSignIn}</a></p>{@html whoMarks(`${id}-guest`, { people: 'guests' }).close}
  {/if}
  {#if talks.length}
    <fieldset class="community-filter">
      <legend>{words.communityFilter}</legend>
      <label><input type="radio" name={`${id}-show`} value="all" checked />{words.communityAll}</label>
      <label><input type="radio" name={`${id}-show`} value="unanswered" />{words.communityUnanswered}</label>
      <label><input type="radio" name={`${id}-show`} value="answered" />{words.communityAnswered}</label>
    </fieldset>
    <ol class="community-list">
      {#each talks as talk (`${talk.type.id}/${talk.post.slug}`)}
        {const conversation = $derived(talk.post.conversation)}
        <li class="community-item" data-answered={talk.answered ? 'yes' : 'no'}>
          <h3><a href={entryPath(talk.type, talk.post.slug)}>{talk.post.title}</a></h3>
          <p class="post-meta">
            {#if conversation?.pinned}<span class="community-mark">{words.communityPinned}</span>{/if}
            {#if conversation?.question}<span class="community-mark">{talk.answered ? words.answeredMark : words.questionMark}</span>{/if}
            {#if conversation?.closed}<span class="community-mark">{words.communityClosed}</span>{/if}
            <span>{talk.post.categories[0] ?? talk.type.name}</span>
            {#if conversation?.by}<span class="community-by">{#if conversation.visitor}<span class="profile-picture" aria-hidden="true">{initialOf(conversation.by)}<img src={pictureHref(conversation.visitor)} alt="" role="presentation" width="40" height="40" loading="lazy" /></span>{/if}{words.communityStartedBy.replace('{name}', conversation.by)}</span>{/if}
            <span>{words.communityReplies.replace('{n}', String(talk.replies))}</span>
            <time datetime={talk.last}>{dateText(talk.last.slice(0, 10), language)}</time>
          </p>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="lead">{words.communityNone}</p>
  {/if}
</div>
