<script lang="ts">
/**
 * What visitors wrote under an entry (ADR 0040): the comments the owner
 * approved, each with its replies (ADR 0120 d1), then a plain HTML form for a
 * new one. Like a contact form, it posts to the site's form service, which
 * sends the visitor back here at `#comment-sent` or `#comment-failed`; no
 * script. A reply's form opens under its comment (`<details>`).
 *
 * Where only visitors signed in, or members, may write, the forms are kept
 * between marks for them and a line to sign in for everyone else: the server
 * leaves out what this visitor should not see (ADR 0107 d6), so a page built
 * once serves all of them, and never holds a visitor's name.
 */
import type { ContentType, Post, ShownComment, Site } from '../core/index.ts';
import { accountPath, entryPath, formsAddress, whoMarks } from '../core/index.ts';
import { dateText, wordsFor } from './words.ts';

let { site, type, post }: { site: Site; type: ContentType; post: Post } = $props();
const words = $derived(wordsFor(site.language));
const shown = $derived(post.comments ?? []);
const tops = $derived(shown.filter((c) => !c.parent));
const repliesTo = (id: string): ShownComment[] => shown.filter((c) => c.parent === id);
const action = $derived(`${formsAddress(site)}/comment`);
/** Anyone may write, with a name and an address; otherwise the account says who writes. */
const anyone = $derived(!type.commentsBy);
const writers = $derived(type.commentsBy === 'members' ? { people: 'members' as const, levels: type.commentLevels ?? [] } : { people: 'signed' as const });
const forWriters = (id: string) => whoMarks(id, writers);
const forGuests = (id: string) => whoMarks(id, { people: 'guests' });
const signIn = $derived(accountPath(site));
</script>

{#snippet form(parent: ShownComment | null)}
  {@const key = parent ? parent.id : 'new'}
  <form class="form" method="post" {action} accept-charset="utf-8">
    <input type="hidden" name="back" value={entryPath(type, post.slug)} />
    <input type="hidden" name="type" value={type.id} />
    <input type="hidden" name="entry" value={post.of ?? post.slug} />
    {#if post.language}<input type="hidden" name="language" value={post.language} />{/if}
    {#if parent}<input type="hidden" name="parent" value={parent.id} />{/if}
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

{#snippet one(c: ShownComment)}
  <p class="comment-by"><strong>{c.name}</strong> <time datetime={c.at}>{dateText(c.at.slice(0, 10), site.language)}</time></p>
  <p class="comment-body">{c.body}</p>
{/snippet}

<section class="b b-comments" id="comments" aria-labelledby="comments-heading">
  <div class="b-in">
    <h2 id="comments-heading">{words.comments}</h2>
    {#if tops.length}
      <ol class="comments">
        {#each tops as c (c.id)}
          {@const replies = repliesTo(c.id)}
          <li class="comment" id={`comment-${c.id}`}>
            {@render one(c)}
            {#if replies.length}
              <ol class="comment-replies" aria-label={words.commentReplies}>
                {#each replies as r (r.id)}
                  <li class="comment comment-reply" id={`comment-${r.id}`}>{@render one(r)}</li>
                {/each}
              </ol>
            {/if}
            {#if anyone}
              <details class="comment-answer"><summary>{words.commentReply}</summary>{@render form(c)}</details>
            {:else}
              {@html forWriters(`reply-${c.id}`).open}<details class="comment-answer"><summary>{words.commentReply}</summary>{@render form(c)}</details>{@html forWriters(`reply-${c.id}`).close}
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
    <h3>{words.commentWrite}</h3>
    <p class="form-note form-sent" id="comment-sent" role="status">{words.commentSent}</p>
    <p class="form-note form-failed" id="comment-failed" role="alert">{words.commentFailed}</p>
    {@render writable('comment-new', null)}
    {#if !anyone}
      {@html forGuests('comment-guest').open}<p class="comment-sign-in">{type.commentsBy === 'members' ? words.commentMembers : words.commentSignedOnly} <a href={signIn}>{words.commentSignIn}</a></p>{@html forGuests('comment-guest').close}
    {/if}
  </div>
</section>
