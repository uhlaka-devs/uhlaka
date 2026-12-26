<script lang="ts">
/**
 * The conversation under an entry (ADR 0040, ADR 0120): the comments the
 * owner approved, each with its replies (d1), then a plain HTML form for a
 * new one. Like a contact form, it posts to the site's form service, which
 * sends the visitor back here at `#comment-sent` or `#comment-failed`; no
 * script. A reply's form opens under its comment (`<details>`).
 *
 * On a question (d3) the answers are voted up and the one marked as the
 * answer comes first; the asker's "Mark as the answer" is kept between marks
 * only they pass. Everyone may report a comment (d9); visitors signed in
 * follow the conversation (d5) and react (d6). A closed conversation takes
 * no more.
 *
 * A long conversation's summary a moderator approved (ADR 0120 d7) is drawn
 * at its top. On a site its own server serves, the list listens for new
 * replies (d8, `data-live`): the site's script fetches the page again and puts
 * the new list in place, or offers it with a button while the visitor is
 * writing a reply. Without the script, a reload shows them.
 *
 * Where only visitors signed in, or members, may write, the forms are kept
 * between marks for them and a line to sign in for everyone else: the server
 * leaves out what this visitor should not see (ADR 0107 d6), so a page built
 * once serves all of them, and never holds a visitor's name.
 */
import type { ContentType, Post, ShownComment, Site } from '../core/index.ts';
import { accountPath, entryPath, formsAddress, initialOf, pictureHref, REACTION_EMOJI, REACTIONS, visitorMarks, whoMarks } from '../core/index.ts';
import { dateText, wordsFor } from './words.ts';

let { site, type, post }: { site: Site; type: ContentType; post: Post } = $props();
const words = $derived(wordsFor(site.language));
const talk = $derived(post.conversation ?? {});
const shown = $derived(post.comments ?? []);
const score = (c: ShownComment): number => (c.id === talk.answer ? 1e9 : 0) + (c.votes ?? 0);
/** On a question, the answer first, then by votes; otherwise as they were written. */
const tops = $derived(talk.question ? shown.filter((c) => !c.parent).sort((a, b) => score(b) - score(a) || a.at.localeCompare(b.at)) : shown.filter((c) => !c.parent));
const repliesTo = (id: string): ShownComment[] => shown.filter((c) => c.parent === id);
const action = $derived(`${formsAddress(site)}/comment`);
const here = $derived(entryPath(type, post.slug));
const entryKey = $derived(`${type.id}/${post.of ?? post.slug}`);
/** Anyone may write, with a name and an address; otherwise the account says who writes. */
const anyone = $derived(!type.commentsBy);
const writers = $derived(type.commentsBy === 'members' ? { people: 'members' as const, levels: type.commentLevels ?? [] } : { people: 'signed' as const });
const forWriters = (id: string) => whoMarks(id, writers);
const forSigned = (id: string) => whoMarks(id, { people: 'signed' });
const forGuests = (id: string) => whoMarks(id, { people: 'guests' });
const signIn = $derived(accountPath(site));
const label: Record<string, () => string> = { like: () => words.reactLike, love: () => words.reactLove, celebrate: () => words.reactCelebrate, laugh: () => words.reactLaugh, think: () => words.reactThink };
/** The summary for the language these comments are in (d7). */
const summary = $derived(talk.summaries?.[post.language ?? ''] ?? '');
/** Where the page listens for new replies (d8): only a site its own server serves; a static host keeps no answer open. */
const live = $derived(site.served ? `/_/live?e=${encodeURIComponent(type.id)}/${encodeURIComponent(post.of ?? post.slug)}${post.language ? `&l=${encodeURIComponent(post.language)}` : ''}&n=${shown.length}` : '');
const badgeText = (badge: string): string => (badge === 'bought' ? words.badgeBought : badge === 'moderator' ? words.badgeModerator : badge.startsWith('member:') ? badge.slice(7) : '');
</script>

{#snippet hidden(name: string, value: string)}<input type="hidden" {name} {value} />{/snippet}

{#snippet form(parent: ShownComment | null)}
  {const key = $derived(parent ? parent.id : 'new')}
  <form class="form" method="post" {action} accept-charset="utf-8">
    {@render hidden('back', here)}
    {@render hidden('type', type.id)}
    {@render hidden('entry', post.of ?? post.slug)}
    {#if post.language}{@render hidden('language', post.language)}{/if}
    {#if parent}{@render hidden('parent', parent.id)}{/if}
    <!-- Left empty by people; a robot that fills every field gives itself away. -->
    <p class="form-trap" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off" /></label></p>
    {#if anyone}
      <p class="form-field"><label for={`comment-name-${key}`}>{words.formName}</label><input id={`comment-name-${key}`} name="name" type="text" maxlength="120" autocomplete="name" required /></p>
      <p class="form-field"><label for={`comment-email-${key}`}>{words.formEmail}</label><input id={`comment-email-${key}`} name="email" type="email" maxlength="254" autocomplete="email" required /></p>
    {/if}
    <p class="form-field"><label for={`comment-text-${key}`}>{parent ? words.commentReply : words.comment}</label><textarea id={`comment-text-${key}`} name="comment" rows={parent ? 3 : 5} maxlength="3000" required></textarea></p>
    <p class="form-consent"><input id={`comment-consent-${key}`} name="consent" type="checkbox" value="yes" required /><label for={`comment-consent-${key}`}>{anyone ? words.commentConsent : words.commentConsentSigned}</label></p>
    <p><button class="button" type="submit">{parent ? words.commentReplySend : words.commentSend}</button></p>
  </form>
{/snippet}

{#snippet writable(id: string, parent: ShownComment | null)}
  {#if anyone}
    {@render form(parent)}
  {:else}
    {@html forWriters(id).open}{@render form(parent)}{@html forWriters(id).close}
  {/if}
{/snippet}

<!-- Reactions (d6): counted for everyone; a visitor who may write gives or takes one back with each button. -->
{#snippet reactions(target: string, counts: Record<string, number> | undefined, id: string)}
  {const given = $derived(REACTIONS.filter((r) => counts?.[r]))}
  {#if anyone}
    {#if given.length}<p class="reactions" aria-label={words.reactions}>{#each given as r (r)}<span class="reaction" title={label[r]?.()}>{REACTION_EMOJI[r]} {counts?.[r]}</span>{/each}</p>{/if}
  {:else}
    {@html forWriters(`react-${id}`).open}<form class="reactions" method="post" action="/_/react" aria-label={words.reactions}>{@render hidden('back', here)}{@render hidden('target', target)}{#each REACTIONS as r (r)}<button type="submit" class="reaction" name="reaction" value={r} title={label[r]?.()} aria-label={label[r]?.()}>{REACTION_EMOJI[r]}{#if counts?.[r]} {counts[r]}{/if}</button>{/each}</form>{@html forWriters(`react-${id}`).close}
    {#if given.length}{@html forGuests(`reacted-${id}`).open}<p class="reactions" aria-label={words.reactions}>{#each given as r (r)}<span class="reaction" title={label[r]?.()}>{REACTION_EMOJI[r]} {counts?.[r]}</span>{/each}</p>{@html forGuests(`reacted-${id}`).close}{/if}
  {/if}
{/snippet}

{#snippet one(c: ShownComment, top: boolean)}
  <p class="comment-by">
    <!-- The writer's picture (ADR 0130): their initial, and over it the picture a visitor signed in gave; an empty one when they gave none. -->
    <span class="profile-picture" aria-hidden="true">{initialOf(c.site ? site.name : c.name)}{#if c.by}<img src={pictureHref(c.by)} alt="" role="presentation" width="40" height="40" loading="lazy" />{:else if c.face}<img src={c.face} alt="" role="presentation" width="40" height="40" loading="lazy" />{/if}</span>
    {#if c.site}<strong>{site.name}</strong> <span class="comment-badge">{words.fromTheSite}</span>
    {:else if c.by}<strong><a href={`/_/people/${c.by}`}>{c.name}</a></strong>
    {:else}<strong>{c.name}</strong>{/if}
    {#each c.badges ?? [] as badge (badge)}{#if badgeText(badge)}<span class="comment-badge">{badgeText(badge)}</span>{/if}{/each}
    {#if top && c.id === talk.answer}<span class="comment-badge comment-answer-mark">{words.theAnswer}</span>{/if}
    <time datetime={c.at}>{dateText(c.at.slice(0, 10), site.language)}</time>
  </p>
  <p class="comment-body">{c.body}</p>
  <div class="comment-tools">
    {#if top && talk.question}
      <!-- Votes (d3): counted for everyone, given by those who may write; the asker marks the answer. -->
      <span class="comment-votes">{words.votes.replace('{n}', String(c.votes ?? 0))}</span>
      {@html forWriters(`vote-${c.id}`).open}<form class="comment-vote" method="post" action="/_/vote">{@render hidden('back', here)}{@render hidden('comment', c.id)}<button type="submit" class="button quiet" aria-label={`${words.vote}: ${c.name}`}>▲ {words.vote}</button></form>{@html forWriters(`vote-${c.id}`).close}
      {#if talk.visitor}{@html visitorMarks(`answer-${c.id}`, talk.visitor).open}<form class="comment-mark" method="post" action="/_/answer">{@render hidden('back', here)}{@render hidden('comment', c.id)}<button type="submit" class="button quiet">{words.markAnswer}</button></form>{@html visitorMarks(`answer-${c.id}`, talk.visitor).close}{/if}
    {/if}
    {@render reactions(c.id, c.reactions, c.id)}
    <details class="comment-report"><summary>{words.report}</summary><form class="form" method="post" action="/_/report">{@render hidden('back', here)}{@render hidden('comment', c.id)}<p class="form-trap" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off" /></label></p><p class="form-field"><label for={`report-${c.id}`}>{words.reportReason}</label><input id={`report-${c.id}`} name="reason" type="text" maxlength="300" /></p><p><button class="button quiet" type="submit">{words.reportSend}</button></p></form></details>
  </div>
{/snippet}

<section class="b b-comments" id="comments" aria-labelledby="comments-heading">
  <div class="b-in">
    <h2 id="comments-heading">{words.comments}</h2>
    {#if talk.by || talk.question || talk.closed}
      <p class="post-meta comment-topic">
        {#if talk.question}<span class="community-mark">{talk.answer ? words.answeredMark : words.questionMark}</span>{/if}
        {#if talk.by}<span>{#if talk.visitor}{words.communityStartedBy.split('{name}')[0]}<a href={`/_/people/${talk.visitor}`}>{talk.by}</a>{words.communityStartedBy.split('{name}')[1]}{:else}{words.communityStartedBy.replace('{name}', talk.by)}{/if}</span>{/if}
      </p>
    {/if}
    <div id="reactions">{@render reactions(entryKey, talk.reactions, 'entry')}</div>
    <p class="form-note form-sent" id="report-sent" role="status">{words.reported}</p>
    <p class="form-note form-sent" id="follow-sent" role="status">{words.followed}</p>
    {#if summary}
      <!-- A long conversation's summary (d7): written with the AI extension, shown once a moderator approved it. -->
      <div class="comment-summary"><h3>{words.summaryTitle}</h3>{#each summary.split(/\n{2,}/) as part, i (i)}<p>{part}</p>{/each}<p class="comment-summary-note"><small>{words.summaryNote}</small></p></div>
    {/if}
    {#if live}
      <!-- New replies (d8): the site's script says so here, and offers them while a reply is being written. -->
      <p class="comment-live" data-live-new hidden><span role="status">{words.liveNew}</span> <button type="button" class="button quiet" data-live-show>{words.liveShow}</button></p>
    {/if}
    <div class="comment-list" data-live={live || undefined}>
    {#if tops.length}
      <ol class="comments">
        {#each tops as c (c.id)}
          {const replies = $derived(repliesTo(c.id))}
          <li class={['comment', c.id === talk.answer && 'comment-is-answer']} id={`comment-${c.id}`}>
            {@render one(c, true)}
            {#if replies.length}
              <ol class="comment-replies" aria-label={words.commentReplies}>
                {#each replies as r (r.id)}
                  <li class="comment comment-reply" id={`comment-${r.id}`}>{@render one(r, false)}</li>
                {/each}
              </ol>
            {/if}
            {#if talk.closed}
              <!-- Closed (d9): no more replies. -->
            {:else if anyone}
              <details class="comment-answer"><summary>{words.commentReply}</summary>{@render form(c)}</details>
            {:else}
              {@html forWriters(`reply-${c.id}`).open}<details class="comment-answer"><summary>{words.commentReply}</summary>{@render form(c)}</details>{@html forWriters(`reply-${c.id}`).close}
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
    </div>
    {#if talk.closed}
      <p class="comment-closed">{words.conversationClosed}</p>
    {:else}
      <h3>{words.commentWrite}</h3>
      <p class="form-note form-sent" id="comment-sent" role="status">{words.commentSent}</p>
      <p class="form-note form-failed" id="comment-failed" role="alert">{words.commentFailed}</p>
      {@render writable('comment-new', null)}
      {#if !anyone}
        {@html forGuests('comment-guest').open}<p class="comment-sign-in">{type.commentsBy === 'members' ? words.commentMembers : words.commentSignedOnly} <a href={signIn}>{words.commentSignIn}</a></p>{@html forGuests('comment-guest').close}
      {/if}
    {/if}
    {#if !anyone}
      <!-- Following (d5): a visitor signed in is told of new replies, here and by e-mail. -->
      {@html forSigned('follow').open}<form class="comment-follow" method="post" action="/_/follow">{@render hidden('back', here)}{@render hidden('what', `entry:${entryKey}`)}<button type="submit" class="button quiet" name="on" value="yes">{words.follow}</button> <button type="submit" class="button quiet" name="on" value="no">{words.unfollow}</button> <small>{words.followHint}</small></form>{@html forSigned('follow').close}
    {/if}
  </div>
</section>
