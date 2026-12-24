/**
 * Conversations across the site (ADR 0120): what a visitor does besides
 * writing a comment, each a plain form that posts under `/_/` and comes back
 * to the page, with no script. A topic of their own (d2), a vote and the
 * answer on a question (d3), a report (d9), following (d5) and a reaction
 * (d6). Then what the site tells those who follow, in the site and by e-mail,
 * at once or in a digest (d5).
 *
 * Everything here but a report is for a visitor signed in, decided by the
 * runtime from their session: a page never holds who they are.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { type AccountSection, type CheckAnswer, checkReasons, commentKey, SIMILAR_CANDIDATES, strictest, type ContentType, contentTypes, entryIn, entryPath, initialOf, paragraphs, pictureHref, REACTIONS, slugify, type Site, typeIn } from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';
import { mayView } from '../core/audience.ts';
import { type CommentWriter, MAX_COMMENT, mayComment } from './forms.ts';
import { badgesOf, type NoticeMail, NOTICE_MAILS, publicId, siteWriterFor, type SiteEvent, type Store } from './store.ts';
import { escape, framed } from './framed.ts';

/** A topic's title, at most. */
export const MAX_TOPIC_TITLE = 160;
/** A report's reason, at most. */
const MAX_REASON = 300;

/** What the forms service lends the conversations. */
export interface TalkDeps {
  /** The visitor signed in on the request, or null. */
  visitor: (request: Request) => Promise<CommentWriter | null>;
  /** Whether this key sent too much lately. */
  tooMany: (key: string) => Promise<boolean>;
  /** Tells the owner by e-mail. */
  tell: (id: string, mail: { replyTo?: string; subject: string; text: string }) => Promise<void>;
  /** Asks the extensions that check what visitors write (ADR 0062 d3). */
  ask?: (question: 'comment.check', input: Record<string, unknown>) => Promise<CheckAnswer[]>;
  /** The questions already answered that ask the same as a new one, by their ids (ADR 0120 d7). */
  similar?: (input: { title: string; words: string; language: string; questions: { id: string; title: string; answer: string }[] }) => Promise<string[]>;
  /** A page of the site, in its frame, with its title and what it holds; null while nothing is published. */
  page?: (language: string, title: string, inside: string) => Promise<Response | null>;
}

/** The addresses the conversations answer, under `/_/`. */
export const TALK_PATHS = ['/topic', '/vote', '/answer', '/report', '/follow', '/react'] as const;
export const isTalkPath = (path: string): boolean => (TALK_PATHS as readonly string[]).includes(path);

/** What a visitor follows (ADR 0120 d5): a conversation, a topic's category, or the whole community. */
export function cleanFollow(raw: string): string | null {
  if (raw === 'community') return raw;
  const entry = /^entry:([a-z0-9-]{1,60})\/([a-z0-9-]{1,200})$/.exec(raw);
  if (entry) return raw;
  const category = /^category:([a-z0-9-]{1,60})\/([a-z0-9-]{1,80})$/.exec(raw);
  return category ? raw : null;
}

/** Whether a visitor may follow this: what they would be told of, they could read. */
async function mayFollow(store: Store, site: Site, what: string, writer: CommentWriter): Promise<boolean> {
  if (what === 'community') return true;
  const [kind, rest = ''] = what.split(':');
  const [typeId = '', slug = ''] = rest.split('/');
  const type = contentTypes(site).find((t) => t.id === typeId && t.comments);
  if (!type) return false;
  const audiences = await store.audiences();
  const typeAudience = audiences.types[typeId] ?? null;
  if (typeAudience && !mayView(typeAudience, writer.levels)) return false;
  if (kind === 'category') return true;
  if (!(await store.publishedEntry(typeId, slug))) return false;
  const audience = audiences.entries[`${typeId}/${slug}`] ?? null;
  return !audience || mayView(audience, writer.levels);
}

/** Back to the page, at a place on it: only an address of this site. */
const backTo = (home: string, back: string, at: string): Response =>
  home ? new Response(null, { status: 303, headers: { location: `${home}${back}#${at}` } }) : new Response(at.endsWith('failed') ? 'Not done.\n' : 'Done.\n', { status: at.endsWith('failed') ? 400 : 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** An address for a new topic, from its title, not taken by another entry of its type. */
async function freeSlug(store: Store, type: string, title: string): Promise<string> {
  const base = slugify(title).slice(0, 60).replace(/-+$/, '') || 'topic';
  for (let n = 1; n < 1000; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await store.entryDraft(type, slug))) return slug;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

/** Answers one of the conversations' forms. */
export async function talk(store: Store, path: string, fields: URLSearchParams, site: Site, home: string, back: string, ip: string, request: Request, deps: TalkDeps): Promise<Response> {
  const field = (name: string): string => (fields.get(name) ?? '').trim();
  const writer = await deps.visitor(request).catch(() => null);
  if (field('website')) return backTo(home, back, `${path.slice(1)}-sent`);

  if (path === '/report') {
    // Anyone may report what is shown; once each, a few at a time.
    const comment = await store.comment(field('comment'));
    if (!comment?.approved || field('reason').length > MAX_REASON || (await deps.tooMany(`report:${ip || 'unknown'}`))) return backTo(home, back, 'report-failed');
    const reporter = writer ? writer.id : `ip:${createHmac('sha256', 'uhlaka-report').update(ip || 'unknown').digest('hex').slice(0, 32)}`;
    await store.reportComment(comment.id, reporter, field('reason'));
    await deps.tell(`report-${comment.id}`, { subject: `${site.name}: a comment was reported`, text: `A visitor reported ${comment.name}'s comment:\n\n${comment.body}\n\n${field('reason') ? `Why: ${field('reason')}\n\n` : ''}It is shown first under Conversations in the admin.\n` });
    return backTo(home, back, 'report-sent');
  }

  // The rest is for a visitor signed in.
  if (!writer) return backTo(home, back, `${path.slice(1)}-failed`);

  if (path === '/topic') return topic(store, fields, site, home, back, ip, writer, deps);

  if (path === '/follow') {
    const what = cleanFollow(field('what'));
    if (!what) return backTo(home, back, 'follow-failed');
    // Followed only where the visitor may read: a published conversation, of a type that takes them, not behind an audience they are not in.
    const on = field('on') !== 'no';
    if (on && !(await mayFollow(store, site, what, writer))) return backTo(home, back, 'follow-failed');
    await store.setFollow(writer.id, what, on);
    return backTo(home, back, 'follow-sent');
  }

  if (path === '/react') {
    const reaction = field('reaction');
    if (!(REACTIONS as readonly string[]).includes(reaction)) return backTo(home, back, 'react-failed');
    const target = field('target');
    if (target.includes('/')) {
      // An entry: published, of a type that takes comments.
      const [typeId = '', slug = ''] = target.split('/');
      const type = contentTypes(site).find((t) => t.id === typeId && t.comments);
      if (!type || !mayComment(type, writer) || !(await store.publishedEntry(type.id, slug))) return backTo(home, back, 'react-failed');
      await store.toggleReaction(`${type.id}/${slug}`, writer.id, reaction);
      return backTo(home, back, 'reactions');
    }
    const comment = await store.comment(target);
    const type = comment ? contentTypes(site).find((t) => t.id === comment.type) : undefined;
    if (!comment?.approved || !type || !mayComment(type, writer)) return backTo(home, back, 'react-failed');
    await store.toggleReaction(comment.id, writer.id, reaction);
    return backTo(home, back, `comment-${comment.id}`);
  }

  // A vote, or the answer: a reply to a question, shown, answering the question itself.
  const comment = await store.comment(field('comment'));
  const conversation = comment ? await store.conversation(comment.type, comment.entry) : null;
  if (!comment?.approved || comment.parent || !conversation?.question) return backTo(home, back, `${path.slice(1)}-failed`);
  if (path === '/vote') {
    const type = contentTypes(site).find((t) => t.id === comment.type);
    // A visitor does not vote for what they wrote.
    if (!type || !mayComment(type, writer) || comment.visitor === writer.id) return backTo(home, back, 'vote-failed');
    await store.toggleVote(comment.id, writer.id);
    return backTo(home, back, `comment-${comment.id}`);
  }
  // Only the asker marks the answer here; a moderator does it from the admin. Pressed again, it is no longer the answer.
  if (conversation.visitor !== writer.id) return backTo(home, back, 'answer-failed');
  await store.setConversation(comment.type, comment.entry, { answer: conversation.answer === comment.id ? '' : comment.id, by: 'asker' });
  return backTo(home, back, `comment-${comment.id}`);
}

/** A topic a visitor starts (ADR 0120 d2): an entry of a type that lets them, kept as a draft until it is approved. */
async function topic(store: Store, fields: URLSearchParams, site: Site, home: string, back: string, ip: string, writer: CommentWriter, deps: TalkDeps): Promise<Response> {
  const field = (name: string): string => (fields.get(name) ?? '').trim();
  const failed = backTo(home, back, 'topic-failed');
  const type = contentTypes(site).find((t) => t.id === field('type') && t.topics);
  const title = field('title').replace(/\s+/g, ' ');
  const text = field('text').replace(/\r\n?/g, '\n');
  const category = field('category');
  if (!type || !mayComment(type, writer) || !title || title.length > MAX_TOPIC_TITLE || !text || text.length > MAX_COMMENT || field('consent') !== 'yes') return failed;
  if (type.topicCategories?.length && !type.topicCategories.includes(category)) return failed;
  if (await deps.tooMany(ip || 'unknown')) return failed;
  const language = site.languages.includes(field('language')) && field('language') !== site.language ? field('language') : '';
  const question = field('question') === 'yes';

  // Before a question is posted (ADR 0120 d7): those already answered that ask the same, with a way to post it all the same.
  if (question && deps.similar && deps.page && field('seen') !== 'yes') {
    const found = await similarQuestions(store, site, type, title, text, language || site.language, deps.similar);
    if (found.length) {
      const words = wordsFor(language || site.language);
      const kept = ['back', 'type', 'title', 'text', 'category', 'language', 'question', 'consent'].map((name) => `<input type="hidden" name="${name}" value="${escape(fields.get(name) ?? '')}" />`).join('');
      const inside = `<p>${escape(words.similarIntro)}</p><ul class="account-rows">${found.map((q) => `<li><a href="${escape(q.href)}">${escape(q.title)}</a></li>`).join('')}</ul><form class="form" method="post" action="/_/topic" accept-charset="utf-8">${kept}<input type="hidden" name="seen" value="yes" /><p><button class="button" type="submit">${escape(words.similarPost)}</button> <a class="button quiet" href="${escape(back || '/')}">${escape(words.similarBack)}</a></p></form>`;
      const drawn = await deps.page(language || site.language, words.similarTitle, inside);
      if (drawn) return drawn;
    }
  }
  const answers = deps.ask ? await deps.ask('comment.check', { name: writer.name, words: `${title}\n\n${text}`, language: language || site.language, entry: '', title }) : [];
  const said = strictest(answers);
  const why = checkReasons(answers, said);
  const slug = await freeSlug(store, type.id, title);
  await store.saveEntry(type.id, {
    slug,
    title,
    date: new Date().toISOString().slice(0, 10),
    ...(type.topicCategories?.length ? { categories: [category] } : {}),
    ...(language ? { only: language } : {}),
    blocks: [{ type: 'text', content: { body: paragraphs(...text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) } }],
  });
  await store.startConversation({ type: type.id, slug, visitor: writer.id, name: writer.name || writer.email.split('@')[0] || '', question });
  // What they started, they follow (d5).
  await store.setFollow(writer.id, `entry:${type.id}/${slug}`, true);
  // Shown at once for a writer the owner already let speak, as their comments are (ADR 0040 d3); held when an extension says so.
  const trusted = said !== 'spam' && said !== 'hold' && (said === 'approve' || (await store.visitorApprovedCount(writer.id)) >= (site.conversationTrust ?? 1));
  if (trusted) await store.publishEntry(type.id, slug).catch(() => {});
  const where = entryPath(typeIn(site, type, language || site.language), slug);
  await deps.tell(`topic-${type.id}/${slug}`, {
    replyTo: writer.email,
    subject: `${site.name}: ${question ? 'a question' : 'a new conversation'} from ${writer.name}`,
    text: `${writer.name} <${writer.email}> started "${title}" in ${type.name}:\n\n${text}\n\n${trusted ? `It is shown already, at ${site.url}${where}.` : `It waits for your approval, under Conversations in the admin.${why.length ? `\n${why.join('\n')}` : ''}`}\n`,
  });
  return backTo(home, back, 'topic-sent');
}

/**
 * The questions of a type already answered that ask the same as a new one
 * (ADR 0120 d7): each published question with its answer is given to the
 * extensions, at most SIMILAR_CANDIDATES, newest first; what they name comes
 * back with its title and address.
 */
async function similarQuestions(store: Store, site: Site, type: ContentType, title: string, text: string, language: string, similar: NonNullable<TalkDeps['similar']>): Promise<{ title: string; href: string }[]> {
  const answered = Object.entries(await store.conversations()).filter(([key, c]) => key.startsWith(`${type.id}/`) && c.question && c.answer);
  const questions: { id: string; title: string; answer: string; date: string }[] = [];
  for (const [key, c] of answered) {
    const slug = key.slice(type.id.length + 1);
    const entry = await store.publishedEntry(type.id, slug);
    const answer = c.answer ? await store.comment(c.answer) : null;
    if (entry && answer?.approved) questions.push({ id: slug, title: entry.title, answer: answer.body.slice(0, 600), date: entry.date ?? '' });
  }
  questions.sort((a, b) => b.date.localeCompare(a.date));
  const given = questions.slice(0, SIMILAR_CANDIDATES);
  const ids = await similar({ title, words: text, language, questions: given.map(({ id, title: t, answer }) => ({ id, title: t, answer })) }).catch(() => []);
  const kind = typeIn(site, type, language);
  return ids.map((id) => given.find((q) => q.id === id)).filter((q) => q !== undefined).map((q) => ({ title: q.title, href: entryPath(kind, q.id) }));
}

// Notices (d5): who is told what, in the site and by e-mail.

/** What the conversations need to tell a visitor by e-mail. */
export interface NoticeDeps {
  /** A visitor's account: their address, name and language; null once it is gone. */
  member: (id: string) => Promise<{ email: string; name: string; language: string } | null>;
  /** Puts a message in the site's mail queue (ADR 0064 d5). */
  queue: (to: string, what: string, message: { subject: string; text: string; unsubscribe?: string }) => Promise<void>;
  log?: (line: string) => void;
}

/** The token of a visitor's link to stop the e-mails, signed by the site's key. */
export const noticeToken = (secret: string, visitor: string): string => createHmac('sha256', secret).update(`notices:${visitor}`).digest('base64url').slice(0, 32);

/** Whether a link's token is this visitor's. */
export function noticeTokenOk(secret: string, visitor: string, token: string): boolean {
  const want = Buffer.from(noticeToken(secret, visitor));
  const given = Buffer.from(token);
  return want.length === given.length && timingSafeEqual(want, given);
}

/** The address that stops the e-mails, for a message to this visitor. */
async function stopLink(store: Store, site: Site, visitor: string): Promise<string> {
  const secret = await store.previewSecret();
  return `${site.url}/_/notices/off?v=${encodeURIComponent(visitor)}&t=${noticeToken(secret, visitor)}`;
}

/** Tells each follower, in the site, and by e-mail at once for those who chose that. */
async function tellFollowers(store: Store, deps: NoticeDeps, site: Site, followers: string[], notice: { what: string; title: (language: string) => string; href: string }): Promise<void> {
  for (const visitor of followers) {
    const member = await deps.member(visitor).catch(() => null);
    if (!member) continue;
    const said = notice.title(member.language || site.language);
    await store.addNotice(visitor, { what: notice.what, title: said, href: notice.href });
    const { mail } = await store.noticeMail(visitor);
    if (mail !== 'now' || !site.url) continue;
    const words = wordsFor(member.language || site.language);
    const stop = await stopLink(store, site, visitor);
    await deps.queue(member.email, 'conversation', {
      subject: `${site.name}: ${said}`,
      text: `${said}\n${site.url}${notice.href}\n\n${words.noticeMailEnd.replace('{site}', site.name).replace('{account}', `${site.url}/_/account`)}\n${stop}\n`,
      unsubscribe: stop,
    });
    const fresh = (await store.notices(visitor)).find((n) => n.href === notice.href && !n.mailed);
    if (fresh) await store.mailedNotices([fresh.id]);
  }
}

/** Where an entry is, as a visitor opens it. */
function entryHref(site: Site, type: ContentType, slug: string): string {
  return entryPath(typeIn(site, type, site.language), slug);
}

/**
 * Hears the site's events and tells those who follow (ADR 0120 d5): a reply
 * shown in a conversation, a new topic in a category or the community. The
 * writer is never told of what they wrote.
 */
export function conversationNotices(store: Store, deps: NoticeDeps): () => void {
  const log = deps.log ?? ((line: string) => console.error(line));
  const heard = async (event: SiteEvent): Promise<void> => {
    const shown = event.name === 'comment.approved' || (event.name === 'comment.created' && event.data.approved === true);
    if (shown) {
      const comment = await store.comment(String(event.data.id));
      if (!comment?.approved) return;
      const site = await store.site();
      const type = contentTypes(site).find((t) => t.id === comment.type);
      const entry = type ? await store.publishedEntry(type.id, comment.entry) : null;
      if (!type || !entry) return;
      // A comment that waited, approved: its writer is told once, at the address they gave with it (ADR 0152 d3).
      if (event.name === 'comment.approved' && comment.email.includes('@') && !comment.visitor?.startsWith('@') && site.url) {
        const language = comment.language && site.languages.includes(comment.language) ? comment.language : site.language;
        const words = wordsFor(language);
        const shownEntry = entryIn(site, type, entry, language) ?? entry;
        const link = `${site.url}${entryPath(typeIn(site, type, language), shownEntry.slug)}#comment-${comment.id}`;
        const fill = (text: string): string => text.replaceAll('{name}', comment.name).replaceAll('{title}', shownEntry.title).replaceAll('{link}', link).replaceAll('{site}', site.name);
        await deps.queue(comment.email, 'comment', { subject: `${site.name}: ${fill(words.commentShownSubject)}`, text: `${fill(words.commentShownMail)}\n` });
      }
      const followers = (await store.followers([`entry:${type.id}/${comment.entry}`])).filter((v) => v !== comment.visitor);
      await tellFollowers(store, deps, site, followers, {
        what: `entry:${type.id}/${comment.entry}`,
        title: (language) => wordsFor(language).noticeReply.replace('{name}', comment.name).replace('{title}', entry.title),
        href: `${entryHref(site, type, comment.entry)}#comment-${comment.id}`,
      });
      // Who wrote it follows the conversation from now on (d5: on by default for what they wrote).
      if (comment.visitor && !comment.visitor.startsWith('@')) await store.setFollow(comment.visitor, `entry:${type.id}/${comment.entry}`, true);
      return;
    }
    if (event.name === 'comment.answered') {
      // A question answered (ADR 0124 d6): those who follow it, but not the asker who marked it.
      const typeId = String(event.data.type);
      const slug = String(event.data.entry);
      const site = await store.site();
      const type = contentTypes(site).find((t) => t.id === typeId);
      const entry = type ? await store.publishedEntry(typeId, slug) : null;
      const started = await store.conversation(typeId, slug);
      if (!type || !entry || !started?.question) return;
      const followers = (await store.followers([`entry:${typeId}/${slug}`])).filter((v) => !(event.data.by === 'asker' && v === started.visitor));
      await tellFollowers(store, deps, site, followers, {
        what: `entry:${typeId}/${slug}`,
        title: (language) => wordsFor(language).noticeAnswered.replace('{title}', entry.title).replace('{name}', String(event.data.name ?? '')),
        href: `${entryHref(site, type, slug)}#comment-${String(event.data.id)}`,
      });
      return;
    }
    if (event.name === 'entry.published') {
      const typeId = String(event.data.type);
      const slug = String(event.data.slug);
      const started = await store.conversation(typeId, slug);
      const site = await store.site();
      const type = contentTypes(site).find((t) => t.id === typeId);
      const entry = type ? await store.publishedEntry(typeId, slug) : null;
      // Told once: when a visitor's topic is first published.
      if (!started?.visitor || !type || !entry || (await store.versions(typeId, slug)).length > 1) return;
      const category = entry.categories[0] ? slugify(entry.categories[0]) : '';
      const followers = (await store.followers(['community', ...(category ? [`category:${typeId}/${category}`] : [])])).filter((v) => v !== started.visitor);
      await tellFollowers(store, deps, site, followers, {
        what: category ? `category:${typeId}/${category}` : 'community',
        title: (language) => wordsFor(language).noticeTopic.replace('{title}', entry.title),
        href: entryHref(site, type, slug),
      });
    }
  };
  return store.onEvent((event) => void heard(event).catch((error: unknown) => log(`Followers could not be told: ${error instanceof Error ? error.message : String(error)}`)));
}

/** A conversation is long, and gets a summary, from this many comments shown in its language (ADR 0120 d7). */
export const SUMMARY_FROM = 20;
/** And a new one after this many more. */
export const SUMMARY_EVERY = 10;
/** The comments a summary is written from, at most: the newest. */
const SUMMARY_READS = 200;

/** What the summaries need of the extensions (ADR 0120 d7). */
export interface SummaryDeps {
  /** Whether an extension that is on answers `conversation.summary`. */
  answers: () => Promise<boolean>;
  summarize: (input: { title: string; language: string; comments: { name: string; words: string; answer?: boolean }[] }) => Promise<{ summary: string; by: string } | null>;
  log?: (line: string) => void;
}

/**
 * Hears each comment shown and, once a conversation is long, asks the
 * extensions for its summary (ADR 0120 d7): from SUMMARY_FROM comments in a
 * language, again after SUMMARY_EVERY more. What comes back waits for a
 * moderator under Conversations; nothing an extension writes is shown by
 * itself. One conversation is asked once at a time.
 */
export function conversationSummaries(store: Store, deps: SummaryDeps): () => void {
  const log = deps.log ?? ((line: string) => console.error(line));
  const asking = new Set<string>();
  const heard = async (event: SiteEvent): Promise<void> => {
    const shown = event.name === 'comment.approved' || (event.name === 'comment.created' && event.data.approved === true);
    if (!shown || !(await deps.answers())) return;
    const comment = await store.comment(String(event.data.id));
    if (!comment?.approved) return;
    const language = comment.language ?? '';
    const key = commentKey(comment.type, comment.entry, language);
    if (asking.has(key)) return;
    const said = (await store.shownComments())[key] ?? [];
    const before = (await store.conversationSummaries()).find((one) => one.type === comment.type && one.slug === comment.entry && one.language === language);
    if (said.length < SUMMARY_FROM || said.length - (before?.count ?? 0) < (before ? SUMMARY_EVERY : SUMMARY_FROM)) return;
    const entry = await store.publishedEntry(comment.type, comment.entry);
    if (!entry) return;
    const site = await store.site();
    const answer = (await store.conversation(comment.type, comment.entry))?.answer;
    asking.add(key);
    try {
      const written = await deps.summarize({
        title: entry.title,
        language: language || site.language,
        comments: said.slice(-SUMMARY_READS).map((c) => ({ name: c.site ? site.name : c.name, words: c.body.slice(0, 1500), ...(c.id === answer ? { answer: true } : {}) })),
      });
      if (written) await store.addSummary(comment.type, comment.entry, language, written.summary, written.by, said.length);
    } finally {
      asking.delete(key);
    }
  };
  return store.onEvent((event) => void heard(event).catch((error: unknown) => log(`A conversation's summary was not written: ${error instanceof Error ? error.message : String(error)}`)));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Sends each digest that is due (ADR 0120 d5): the notices not yet sent, in one message a day or a week. */
export async function sendDigests(store: Store, deps: NoticeDeps, now = new Date()): Promise<void> {
  const site = await store.site();
  if (!site.url) return;
  for (const reader of await store.digestReaders()) {
    const every = reader.mail === 'weekly' ? 7 * DAY_MS : DAY_MS;
    if (reader.sentAt && now.getTime() - new Date(reader.sentAt).getTime() < every) continue;
    const waiting = (await store.notices(reader.visitor)).filter((n) => !n.mailed);
    if (!waiting.length) {
      if (!reader.sentAt) await store.setNoticeMail(reader.visitor, reader.mail, now.toISOString());
      continue;
    }
    const member = await deps.member(reader.visitor).catch(() => null);
    if (!member) continue;
    const words = wordsFor(member.language || site.language);
    const stop = await stopLink(store, site, reader.visitor);
    const lines = waiting.slice(0, 50).map((n) => `- ${n.title}\n  ${site.url}${n.href}`);
    await deps.queue(member.email, 'conversation-digest', {
      subject: words.noticeDigest.replace('{site}', site.name),
      text: `${lines.join('\n')}\n\n${words.noticeMailEnd.replace('{site}', site.name).replace('{account}', `${site.url}/_/account`)}\n${stop}\n`,
      unsubscribe: stop,
    });
    await store.mailedNotices(waiting.map((n) => n.id));
    await store.setNoticeMail(reader.visitor, reader.mail, now.toISOString());
  }
}

/** A visitor's choice of how they are told by e-mail, cleaned. */
export const cleanNoticeMail = (raw: string): NoticeMail | null => ((NOTICE_MAILS as readonly string[]).includes(raw) ? (raw as NoticeMail) : null);

// The moderation screen (d9, d4): what a moderator does from Conversations in the admin.

/** What the screen shows: every comment, the topics waiting, what was reported, and each conversation's state. */
export async function moderation(store: Store): Promise<Record<string, unknown>> {
  const conversations: Record<string, unknown> = {};
  for (const [key, one] of Object.entries(await store.conversations())) {
    const [type = '', slug = ''] = key.split('/');
    const raw = await store.conversation(type, slug);
    conversations[key] = { ...one, ...(raw?.visitor ? { visitor: raw.visitor } : {}) };
  }
  // Summaries (d7): those waiting for a moderator, and those shown, with the entry's title.
  const summaries = [];
  for (const one of await store.conversationSummaries()) {
    if (!one.waiting && !one.shown) continue;
    const entry = (await store.publishedEntry(one.type, one.slug)) ?? (await store.entryDraft(one.type, one.slug));
    summaries.push({ ...one, title: entry?.title ?? one.slug });
  }
  return { comments: await store.comments(), topics: await store.waitingTopics(), reports: await store.reports(), conversations, summaries, trust: (await store.site()).conversationTrust ?? 1 };
}

/** The words of a reply, as paragraphs. */
const paragraphsOf = (text: string) => paragraphs(...text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean));

/**
 * One thing a moderator does (d9): hide, keep what was reported, reply as the
 * site, close or pin a conversation, mark its answer, approve or delete a
 * topic, how many approved posts make a writer trusted; and turn a reply into
 * content (d4), an item of a page's questions or a new draft entry.
 * Returns what the screen shows after it, with what was made. `by` is the
 * admin's person who acts: a reply carries them, for their picture (ADR 0149 d9).
 */
export async function moderate(store: Store, body: Record<string, unknown>, by = ''): Promise<Record<string, unknown>> {
  const text = (name: string, most = 3000): string => (typeof body[name] === 'string' ? (body[name] as string).trim().slice(0, most) : '');
  const site = await store.site();
  const comment = text('comment', 40) ? await store.comment(text('comment', 40)) : null;
  const type = text('type', 60);
  const slug = text('entry', 200);
  let made: Record<string, unknown> = {};
  switch (body.do) {
    case 'hide':
      if (!comment) throw new Error('no such comment');
      await store.hideComment(comment.id);
      break;
    case 'keep':
      if (!comment) throw new Error('no such comment');
      await store.clearReports(comment.id);
      break;
    case 'reply': {
      // Under the comment, or under its own comment when it is a reply: one level deep.
      if (!comment?.approved || !text('text')) throw new Error('a reply is some words under a comment that is shown');
      const parent = comment.parent ?? comment.id;
      const kept = await store.addComment({ type: comment.type, entry: comment.entry, name: site.name, email: '', body: text('text'), consent: '', ...(comment.language ? { language: comment.language } : {}), parent, visitor: siteWriterFor(by) }, new Date(), 'approve');
      made = { reply: kept.id };
      break;
    }
    case 'close':
    case 'open':
      await store.setConversation(type, slug, { closed: body.do === 'close' });
      break;
    case 'pin':
    case 'unpin':
      await store.setConversation(type, slug, { pinned: body.do === 'pin' });
      break;
    case 'answer':
      await store.setConversation(type, slug, { answer: text('comment', 40) });
      break;
    case 'approveTopic':
      await store.publishEntry(type, slug);
      break;
    case 'deleteTopic':
      if (!(await store.conversation(type, slug))?.visitor) throw new Error('only a topic a visitor started is deleted here');
      await store.deleteEntry(type, slug);
      break;
    case 'summaryShow':
      // The words the moderator read, as they changed them (d7).
      await store.setSummary(type, slug, text('language', 20), { show: text('text', 4000) });
      break;
    case 'summaryDrop':
      await store.setSummary(type, slug, text('language', 20), { drop: true });
      break;
    case 'summaryHide':
      await store.setSummary(type, slug, text('language', 20), { hide: true });
      break;
    case 'trust': {
      const trust = Number(body.trust);
      if (!Number.isInteger(trust) || trust < 1 || trust > 20) throw new Error('trusted after 1 to 20 approved posts');
      const { conversationTrust: _old, ...rest } = site;
      await store.setSite(trust > 1 ? { ...rest, conversationTrust: trust } : rest);
      break;
    }
    case 'faq': {
      // An item of the first questions block of a page's draft, or a new one at its end (d4).
      if (!comment?.approved) throw new Error('only a comment that is shown is turned into content');
      const page = await store.draft(text('page', 200));
      if (!page) throw new Error('no such page');
      const question = await questionOf(store, comment);
      const item = { question, answer: comment.body };
      const blocks = [...page.blocks];
      const at = blocks.findIndex((b) => b.type === 'faq');
      if (at >= 0) {
        const faq = blocks[at] as (typeof blocks)[number];
        blocks[at] = { ...faq, content: { ...faq.content, items: [...((faq.content.items as unknown[]) ?? []), item] } };
      } else blocks.push({ id: newBlockId(), type: 'faq', content: { title: '', intro: '', items: [item] } } as (typeof blocks)[number]);
      await store.savePage({ ...page, blocks });
      made = { page: page.slug };
      break;
    }
    case 'draft': {
      // A new draft entry of a chosen type, its words the reply's, with a line back to where it was said (d4).
      if (!comment?.approved) throw new Error('only a comment that is shown is turned into content');
      const target = contentTypes(site).find((t) => t.id === text('to', 60));
      if (!target) throw new Error('no such type');
      const from = contentTypes(site).find((t) => t.id === comment.type);
      const title = await questionOf(store, comment);
      const slug = await freeSlug(store, target.id, title);
      const link = from && site.url ? `${site.url}${entryPath(typeIn(site, from, site.language), comment.entry)}#comment-${comment.id}` : '';
      await store.saveEntry(target.id, {
        slug,
        title,
        date: new Date().toISOString().slice(0, 10),
        blocks: [
          { type: 'text', content: { body: paragraphsOf(comment.body) } },
          ...(link ? [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: `${wordsFor(site.language).fromConversation} ` }, { text: link, href: link }] }] } }] : []),
        ],
      });
      made = { type: target.id, slug };
      break;
    }
    default:
      throw new Error('nothing to do');
  }
  return { ...(await moderation(store)), made };
}

/** What a reply answers, as a question: the comment it answers, or the topic's title. */
async function questionOf(store: Store, comment: { parent?: string; type: string; entry: string }): Promise<string> {
  const parent = comment.parent ? await store.comment(comment.parent) : null;
  if (parent) return parent.body.split('\n')[0]?.slice(0, 300) ?? '';
  const entry = (await store.publishedEntry(comment.type, comment.entry)) ?? (await store.entryDraft(comment.type, comment.entry));
  return entry?.title.slice(0, 300) ?? comment.entry;
}

const newBlockId = (): string => `b_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

// The pages a visitor opens (d5): a writer's public profile, and their notices, what they follow and how they are told.

/** What the runtime lends the conversations' pages. */
export interface TalkPageDeps {
  /** The site's frame in a language, or null while nothing is published. */
  frame: (language: string) => Promise<string | null>;
  headers: Record<string, string>;
  /** The visitor signed in, by id; null. */
  visitor: (request: Request) => Promise<{ id: string } | null>;
  /** A visitor's name and language; null once their account is gone. */
  member: (id: string) => Promise<{ name: string; language: string } | null>;
}

/** The cookie the site's small script reads for the count in the header (ADR 0117 d4): how many notices are new. */
export const NOTICES_COOKIE = 'uhlaka_notices';

/** The cookie that says the count, for a visitor signed in. */
export const noticesCookie = (count: number, secure: boolean): string => `${NOTICES_COOKIE}=${Math.min(count, 99)}; Path=/; Max-Age=${count ? 30 * 86400 : 0}; SameSite=Lax${secure ? '; Secure' : ''}`;

/** What `/_/people/<id>/picture` gives for a writer who gave no picture (ADR 0130): nothing to see, so the letter drawn under it shows. */
export const NO_PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
/** How long a browser keeps a writer's picture: a new one is seen within minutes, and a page of many comments asks once. */
const PICTURE_SECONDS = 300;

/**
 * `/_/people/<id>`, `/_/people/<id>/picture`, `/_/notices` and
 * `/_/notices/off`: the pages drawn in the site's frame, kept by no cache;
 * null for any other address.
 */
export async function talkPage(store: Store, request: Request, url: URL, deps: TalkPageDeps): Promise<Response | null> {
  const picture = /^\/_\/people\/([0-9a-f]{16})\/picture$/.exec(url.pathname);
  if (picture) {
    // A writer's picture (ADR 0130), by their profile's id; the same answer whether or not the id is anyone's.
    const bytes = await store.pictureOf(picture[1] as string);
    const headers = { 'cache-control': `public, max-age=${PICTURE_SECONDS}`, 'x-content-type-options': 'nosniff' };
    return bytes
      ? new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { ...headers, 'content-type': 'image/webp' } })
      : new Response(NO_PICTURE, { headers: { ...headers, 'content-type': 'image/svg+xml' } });
  }
  const profile = /^\/_\/people\/([0-9a-f]{16})$/.exec(url.pathname);
  if (!profile && url.pathname !== '/_/notices' && url.pathname !== '/_/notices/off') return null;
  const site = await store.site();
  const language = site.languages.includes(url.searchParams.get('l') ?? '') ? (url.searchParams.get('l') as string) : site.language;
  const words = wordsFor(language);
  const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const page = async (title: string, inside: string, status = 200, cookie = ''): Promise<Response> => {
    const frame = await deps.frame(language);
    const body = frame === null ? `${title}\n` : framed(frame, title, inside);
    return new Response(body, { status, headers: { 'content-type': frame === null ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8', 'cache-control': 'private, no-store', ...deps.headers, ...(cookie ? { 'set-cookie': cookie } : {}) } });
  };
  const notFound = () => page(words.notFound, '', 404);

  if (profile) {
    // A writer's public part (d5): their name, their badges, what they wrote that is shown. No address, no account.
    const visitor = await store.visitorOf(profile[1] as string);
    const member = visitor ? await deps.member(visitor).catch(() => null) : null;
    if (!visitor || !member) return notFound();
    const posts = await store.visitorPosts(visitor);
    const types = contentTypes(site);
    const badges = await store.conversationBadges();
    const marks = badgesOf(badges, visitor, '').badges ?? [];
    const titleOf = async (type: string, slug: string): Promise<{ title: string; href: string } | null> => {
      const kind = types.find((t) => t.id === type);
      const entry = kind ? await store.publishedEntry(type, slug) : null;
      return kind && entry ? { title: entry.title, href: entryHref(site, kind, slug) } : null;
    };
    const topics = (await Promise.all(posts.topics.slice(0, 50).map((t) => titleOf(t.type, t.slug)))).filter((t) => t !== null);
    const comments = (await Promise.all(posts.comments.slice(0, 50).map(async (c) => ({ c, on: await titleOf(c.type, c.entry) })))).filter((one) => one.on !== null);
    const list = (rows: string[]): string => (rows.length ? `<ul class="account-rows">${rows.join('')}</ul>` : `<p>${escape(words.profileNone)}</p>`);
    const badgeText = (badge: string): string => (badge === 'moderator' ? words.badgeModerator : badge.slice(7));
    const face = `<span class="profile-picture profile-picture-large" aria-hidden="true">${escape(initialOf(member.name))}<img src="${pictureHref(profile[1] as string)}" alt="" role="presentation" width="96" height="96"></span>`;
    const inside =
      face +
      (marks.length ? `<p class="comment-tools" data-profile-badges>${marks.map((b) => `<span class="comment-badge">${escape(badgeText(b))}</span>`).join(' ')}</p>` : '') +
      `<h2>${escape(words.profileTopics)}</h2>${list(topics.map((t) => `<li><a href="${escape(t.href)}">${escape(t.title)}</a></li>`))}` +
      `<h2>${escape(words.profileComments)}</h2>${list(comments.map(({ c, on }) => `<li><a href="${escape(`${on?.href}#comment-${c.id}`)}">${escape(on?.title ?? '')}</a> · <span class="account-state">${escape(c.body.slice(0, 140))}${c.body.length > 140 ? '…' : ''}</span></li>`))}`;
    return page(member.name, `<div data-profile>${inside}</div>`);
  }

  if (url.pathname === '/_/notices/off') {
    // The link in each e-mail (d5): one press stops them, without signing in. A mail scanner that only opens the link stops nothing.
    const visitor = url.searchParams.get('v') ?? '';
    const secret = await store.keptPreviewSecret();
    if (!visitor || !secret || !noticeTokenOk(secret, visitor, url.searchParams.get('t') ?? '')) return notFound();
    if (request.method === 'POST') {
      await store.setNoticeMail(visitor, 'off');
      return page(words.noticesMail, `<p class="lead" data-notices-off>${escape(words.noticeOff)}.</p>`);
    }
    return page(words.noticesMail, `<form class="form" method="post" action="${escape(`${url.pathname}${url.search}`)}"><p><button class="button" type="submit">${escape(words.noticesMail)}: ${escape(words.noticeOff)}</button></p></form>`);
  }

  // `/_/notices`: what is new, what they follow, and how they are told.
  const me = await deps.visitor(request).catch(() => null);
  if (!me) return new Response(null, { status: 303, headers: { location: `/_/account${language !== site.language ? `?l=${language}` : ''}`, 'cache-control': 'private, no-store' } });
  if (request.method === 'POST') {
    const fields = new URLSearchParams((await request.text()).slice(0, 4096));
    const mail = cleanNoticeMail(fields.get('mail') ?? '');
    if (mail) await store.setNoticeMail(me.id, mail);
    const stop = cleanFollow(fields.get('unfollow') ?? '');
    if (stop) await store.setFollow(me.id, stop, false);
    return new Response(null, { status: 303, headers: { location: `/_/notices${language !== site.language ? `?l=${language}` : ''}`, 'cache-control': 'private, no-store' } });
  }
  const notices = (await store.notices(me.id)).slice(0, 50);
  const follows = await store.follows(me.id);
  const { mail } = await store.noticeMail(me.id);
  await store.seeNotices(me.id);
  const types = contentTypes(site);
  const followName = async (what: string): Promise<string> => {
    if (what === 'community') return words.followCommunity;
    const [kind = '', rest = ''] = what.split(':');
    const [type = '', slug = ''] = rest.split('/');
    if (kind === 'category') return words.followCategory.replace('{category}', types.find((t) => t.id === type)?.topicCategories?.find((c) => slugify(c) === slug) ?? slug);
    return (await store.publishedEntry(type, slug))?.title ?? slug;
  };
  const action = `/_/notices${language !== site.language ? `?l=${language}` : ''}`;
  const choice = (value: NoticeMail, label: string): string => `<label><input type="radio" name="mail" value="${value}"${mail === value ? ' checked' : ''}> ${escape(label)}</label>`;
  const inside =
    (notices.length
      ? `<ul class="account-rows" data-notices>${notices.map((n) => `<li><a href="${escape(n.href)}">${escape(n.title)}</a>${n.seen ? '' : ` · <span class="account-state">${escape(words.noticeNew)}</span>`} · <time datetime="${escape(n.at)}">${escape(n.at.slice(0, 10))}</time></li>`).join('')}</ul>`
      : `<p data-notices>${escape(words.noticesNone)}</p>`) +
    `<h2>${escape(words.following)}</h2>` +
    (follows.length
      ? `<ul class="account-rows" data-follows>${(await Promise.all(follows.map(async (what) => `<li>${escape(await followName(what))} <form method="post" action="${escape(action)}" style="display:inline"><input type="hidden" name="unfollow" value="${escape(what)}"><button class="button quiet" type="submit">${escape(words.unfollow)}</button></form></li>`))).join('')}</ul>`
      : `<p data-follows>${escape(words.followingNone)}</p>`) +
    (types.some((t) => t.topics) ? `<form method="post" action="/_/follow"><input type="hidden" name="back" value="/_/notices"><input type="hidden" name="what" value="community"><button class="button quiet" type="submit" name="on" value="yes">${escape(words.followCommunity)}</button></form>` : '') +
    `<h2>${escape(words.noticesMail)}</h2><form class="form" method="post" action="${escape(action)}" data-notice-mail><fieldset class="form-field">${choice('now', words.noticeNow)} ${choice('daily', words.noticeDaily)} ${choice('weekly', words.noticeWeekly)} ${choice('off', words.noticeOff)}</fieldset><p><button class="button" type="submit">${escape(words.noticeSave)}</button></p></form>` +
    `<p><a href="/_/people/${publicId(me.id)}">${escape(words.profileLink)}</a></p>`;
  return page(words.notices, inside, 200, noticesCookie(0, secure));
}

/** The section of My account (ADR 0089 d6) that leads to them: the newest notices, then the page of the rest. */
export async function noticesSection(store: Store, visitor: string, language: string): Promise<AccountSection> {
  const words = wordsFor(language);
  const notices = (await store.notices(visitor)).slice(0, 5);
  const unseen = await store.unseenNotices(visitor);
  return {
    id: 'conversations/notices',
    title: words.notices,
    empty: words.noticesNone,
    rows: [
      ...notices.map((n) => ({ title: n.title, href: n.href, state: n.seen ? '' : words.noticeNew, progress: null })),
      { title: `${words.following} · ${words.noticesMail}${unseen ? ` · ${words.noticesNew.replace('{n}', String(unseen))}` : ''}`, href: '/_/notices', state: '', progress: null },
      { title: words.profileLink, href: `/_/people/${publicId(visitor)}`, state: '', progress: null },
    ],
  };
}
