import { commentKey, type Answer, type Block, listed, type ShownComment, type Conversation, blocksText, str } from '../core/index.ts';
import { marks } from './store-schema.ts';
import { type Message, type MessageFile, type Comment, type Badges, type ConversationSummary, type NoticeMail, badgesOf, SITE_WRITER, isSiteWriter, CHECKER, NOTICE_MAILS, publicId } from './store-types.ts';
import { type Kept, type Row, TRASHED, VISITOR_SETTINGS } from './store-base.ts';
import { StoreDocuments } from './store-documents.ts';



/** What visitors send: messages, comments, conversations, notices and their pictures. */
export abstract class StoreMessages extends StoreDocuments {
  /**
   * Keeps what a visitor sent through a form (ADR 0019), with the words of the
   * consent they ticked, exactly as the page showed them.
   */
  async addMessage(
    input: { form: string; page: string; name: string; email: string; body: string; consent: string; answers?: Answer[]; files?: { field: string; name: string; type: string; bytes: Uint8Array }[] },
    at = new Date(),
  ): Promise<Message> {
    const message: Message = {
      id: crypto.randomUUID(),
      receivedAt: at.toISOString(),
      form: str(input.form, 60),
      page: str(input.page, 300),
      name: str(input.name, 120).trim(),
      email: str(input.email, 254).trim(),
      body: str(input.body, 20000).trim(),
      consent: str(input.consent, 600).trim(),
      ...(input.answers ? { answers: input.answers.map((a) => ({ id: str(a.id, 40), label: str(a.label, 200), value: str(a.value, 5000) })) } : {}),
    };
    await this.run('INSERT INTO messages (id, received_at, form, page, name, email, body, consent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      message.id,
      message.receivedAt,
      message.form,
      message.page,
      message.name,
      message.email,
      message.body,
      message.consent,
    ]);
    if (message.answers) await this.run('INSERT INTO message_answers (id, answers) VALUES (?, ?)', [message.id, JSON.stringify(message.answers)]);
    // Its files are kept privately, beside it, never in the media library (ADR 0107 d5).
    const files: MessageFile[] = [];
    for (const [i, file] of (input.files ?? []).entries()) {
      // The id starts with the file's place, so that they are listed in the order they were sent.
      const kept: MessageFile = { id: `${String(i).padStart(2, '0')}-${crypto.randomUUID()}`, field: str(file.field, 40), name: str(file.name, 255), type: str(file.type, 100) || 'application/octet-stream', size: file.bytes.length };
      await this.run('INSERT INTO message_files (id, message, field, name, type, size, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)', [kept.id, message.id, kept.field, kept.name, kept.type, kept.size, file.bytes]);
      files.push(kept);
    }
    if (files.length) message.files = files;
    this.emit('message.received', { id: message.id, form: message.form, page: message.page, name: message.name, body: message.body });
    return message;
  }

  /** Every message kept, newest first; or those one address sent, for answering a request to see or erase them. */
  async messages(email?: string): Promise<Message[]> {
    const files = new Map<string, MessageFile[]>();
    for (const f of await this.rows<Row>('SELECT id, message, field, name, type, size FROM message_files ORDER BY message, id')) {
      const list = files.get(String(f.message)) ?? [];
      list.push({ id: String(f.id), field: String(f.field), name: String(f.name), type: String(f.type), size: Number(f.size) });
      files.set(String(f.message), list);
    }
    const rows = await this.rows<Row>(
      `SELECT m.id, m.received_at, m.form, m.page, m.name, m.email, m.body, m.consent, a.answers FROM messages m LEFT JOIN message_answers a ON a.id = m.id${email ? ' WHERE LOWER(m.email) = ?' : ''} ORDER BY m.received_at DESC, m.id`,
      email ? [email.trim().toLowerCase()] : [],
    );
    return rows.map((r) => ({
      id: String(r.id),
      receivedAt: String(r.received_at),
      form: String(r.form),
      page: String(r.page),
      name: String(r.name),
      email: String(r.email),
      body: String(r.body),
      consent: String(r.consent),
      ...(r.answers ? { answers: JSON.parse(String(r.answers)) as Answer[] } : {}),
      ...(files.has(String(r.id)) ? { files: files.get(String(r.id)) } : {}),
    }));
  }

  /** One file a visitor sent, with its bytes, for the owner (ADR 0107 d5). */
  async messageFile(id: string): Promise<(MessageFile & { message: string; bytes: Uint8Array }) | null> {
    const r = await this.row<{ id: string; message: string; field: string; name: string; type: string; size: number | string; bytes: Uint8Array }>('SELECT * FROM message_files WHERE id = ?', [id]);
    return r ? { id: r.id, message: r.message, field: r.field, name: r.name, type: r.type, size: Number(r.size), bytes: new Uint8Array(r.bytes) } : null;
  }

  async deleteMessage(id: string): Promise<void> {
    await this.run('DELETE FROM messages WHERE id = ?', [id]);
    await this.forgetLooseAnswers();
  }

  /** Erases everything one address sent. Returns how many were erased. */
  async deleteMessagesFrom(email: string): Promise<number> {
    const found = (await this.messages(email)).length;
    await this.run('DELETE FROM messages WHERE LOWER(email) = ?', [email.trim().toLowerCase()]);
    await this.forgetLooseAnswers();
    return found;
  }

  /** Deletes what was kept longer than the site keeps messages: messages, and comments nobody approved. */
  async forgetOldMessages(now = new Date()): Promise<void> {
    const days = (await this.site()).keepMessages;
    const before = new Date(now.getTime() - days * 86_400_000).toISOString();
    await this.run('DELETE FROM messages WHERE received_at < ?', [before]);
    await this.run('DELETE FROM comments WHERE approved <> 1 AND at < ?', [before]);
    await this.forgetLooseAnswers();
  }

  /** A message's answers go with it. */
  protected async forgetLooseAnswers(): Promise<void> {
    await this.run('DELETE FROM message_answers WHERE id NOT IN (SELECT id FROM messages)');
    await this.run('DELETE FROM message_files WHERE message NOT IN (SELECT id FROM messages)');
    await this.forgetLooseComments();
  }

  // Comments (ADR 0040).

  /**
   * Keeps a comment, with the consent its writer ticked. It waits for the
   * owner, unless an earlier comment from the same address was approved:
   * someone the owner already let speak is not held each time.
   */
  async addComment(
    input: { type: string; entry: string; name: string; email: string; body: string; consent: string; language?: string; parent?: string; visitor?: string },
    at = new Date(),
    /** What the extensions that check comments answered (ADR 0062 d3); the strictest wins. */
    judged: 'hold' | 'approve' | 'spam' | null = null,
  ): Promise<Comment> {
    const email = str(input.email, 254).trim();
    const known = judged === 'approve' ? true : judged ? null : await this.row('SELECT 1 AS found FROM comments WHERE LOWER(email) = ? AND approved = 1', [email.toLowerCase()]);
    const comment: Comment = {
      id: crypto.randomUUID(),
      type: str(input.type, 60),
      entry: str(input.entry, 200),
      name: str(input.name, 120).trim(),
      email,
      body: str(input.body, 3000).trim(),
      consent: str(input.consent, 600).trim(),
      at: at.toISOString(),
      approved: known !== null,
      ...(judged === 'spam' ? { spam: true } : {}),
      ...(input.language ? { language: str(input.language, 20) } : {}),
      ...(input.parent ? { parent: str(input.parent, 40) } : {}),
      ...(input.visitor ? { visitor: str(input.visitor, 64) } : {}),
    };
    await this.run('INSERT INTO comments (id, type, entry, name, email, body, consent, at, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      comment.id,
      comment.type,
      comment.entry,
      comment.name,
      comment.email,
      comment.body,
      comment.consent,
      comment.at,
      comment.approved ? 1 : comment.spam ? -1 : 0,
    ]);
    // Kept beside it, as a message's answers are: a comment is shown under the entry in the language it was written in.
    if (comment.language) await this.run('INSERT INTO comment_languages (id, language) VALUES (?, ?)', [comment.id, comment.language]);
    // Whom it answers and who wrote it, beside it too (ADR 0120 d1): a comment as ADR 0040 made it has neither.
    if (comment.parent || comment.visitor) await this.run('INSERT INTO comment_threads (id, parent, visitor) VALUES (?, ?, ?)', [comment.id, comment.parent ?? '', comment.visitor ?? '']);
    this.emit('comment.created', { id: comment.id, type: comment.type, entry: comment.entry, name: comment.name, body: comment.body, approved: comment.approved, spam: comment.spam === true, ...(comment.parent ? { parent: comment.parent } : {}) });
    return comment;
  }

  /** Every comment, those waiting first and then newest first; or those one address sent, on entries in the trash too (`trashed`). */
  async comments(email?: string, trashed = email !== undefined): Promise<Comment[]> {
    const rows = await this.rows<Row>(
      `SELECT c.id, c.type, c.entry, c.name, c.email, c.body, c.consent, c.at, c.approved, l.language, t.parent, t.visitor FROM comments c LEFT JOIN comment_languages l ON l.id = c.id LEFT JOIN comment_threads t ON t.id = c.id${email ? ' WHERE LOWER(c.email) = ?' : ' WHERE 1 = 1'}${trashed ? '' : ` AND c.entry NOT LIKE '${TRASHED}%'`} ORDER BY CASE c.approved WHEN 0 THEN 0 WHEN 1 THEN 1 ELSE 2 END, c.at DESC, c.id`,
      email ? [email.trim().toLowerCase()] : [],
    );
    return rows.map((r) => ({
      id: String(r.id),
      type: String(r.type),
      entry: String(r.entry),
      name: String(r.name),
      email: String(r.email),
      body: String(r.body),
      consent: String(r.consent),
      at: String(r.at),
      approved: Number(r.approved) === 1,
      ...(Number(r.approved) === -1 ? { spam: true } : {}),
      ...(Number(r.approved) === 2 ? { hidden: true } : {}),
      ...(r.language ? { language: String(r.language) } : {}),
      ...(r.parent ? { parent: String(r.parent) } : {}),
      ...(r.visitor ? { visitor: String(r.visitor) } : {}),
    }));
  }

  /** One comment, as `comments` gives it; null when there is none. */
  async comment(id: string): Promise<Comment | null> {
    return (await this.comments()).find((one) => one.id === id) ?? null;
  }

  /** Whether this visitor signed in has a comment the owner approved (ADR 0120 d1): theirs are then shown at once. */
  async visitorApproved(visitor: string): Promise<boolean> {
    return (await this.visitorApprovedCount(visitor)) > 0;
  }

  async approveComment(id: string): Promise<void> {
    if ((await this.changed('UPDATE comments SET approved = 1 WHERE id = ? AND approved <> 1', [id])) !== 1) return;
    // What an extension flagged, the moderator has now looked at (ADR 0120 d7).
    await this.run('DELETE FROM comment_reports WHERE comment = ? AND reporter = ?', [id, CHECKER]);
    const c = (await this.comments()).find((one) => one.id === id);
    if (c) this.emit('comment.approved', { id, type: c.type, entry: c.entry, name: c.name, body: c.body });
  }

  /** Deletes a comment, and the replies to it (ADR 0120 d1). */
  async deleteComment(id: string): Promise<void> {
    await this.run('DELETE FROM comments WHERE id = ? OR id IN (SELECT id FROM comment_threads WHERE parent = ?)', [id, id]);
    await this.forgetLooseComments();
  }

  /** Erases every comment one address sent. Returns how many were erased. */
  async deleteCommentsFrom(email: string): Promise<number> {
    const found = (await this.comments(email)).length;
    await this.run('DELETE FROM comments WHERE LOWER(email) = ?', [email.trim().toLowerCase()]);
    await this.forgetLooseComments();
    return found;
  }

  /**
   * Keeps a comment that was already shown on another site (ADR 0057 d3): approved, at the time it
   * was written, and without the address it was sent from, which a content export never holds.
   */
  async keepShownComment(input: { type: string; entry: string; name: string; body: string; at: string; language?: string; parent?: string }): Promise<string> {
    const at = new Date(input.at);
    const id = crypto.randomUUID();
    await this.run('INSERT INTO comments (id, type, entry, name, email, body, consent, at, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      str(input.type, 60),
      str(input.entry, 200),
      str(input.name, 120).trim(),
      '',
      str(input.body, 3000).trim(),
      '',
      (Number.isNaN(at.getTime()) ? new Date() : at).toISOString(),
      1,
    ]);
    if (input.language) await this.run('INSERT INTO comment_languages (id, language) VALUES (?, ?)', [id, str(input.language, 20)]);
    if (input.parent) await this.run('INSERT INTO comment_threads (id, parent, visitor) VALUES (?, ?, ?)', [id, str(input.parent, 40), '']);
    return id;
  }

  /**
   * Every page, section or entry as it is kept: its draft and what is published, as stored
   * (ADR 0057 d1). What a content export writes, before it is cleaned for the file.
   */
  async documents(table: 'pages' | 'sections' | 'entries'): Promise<{ type: string; slug: string; draft: unknown; published: unknown }[]> {
    const order = table === 'entries' ? 'type, slug' : 'position, slug';
    const rows = await this.rows<Row>(`SELECT ${table === 'entries' ? 'type, ' : ''}slug, draft, published FROM ${table} ORDER BY ${order}`);
    return rows.map((r) => ({ type: table === 'entries' ? String(r.type) : '', slug: String(r.slug), draft: JSON.parse(String(r.draft)), published: r.published === null || r.published === undefined ? null : JSON.parse(String(r.published)) }));
  }

  /** What the site shows: the approved comments of each entry, by `type/entry`, oldest first, without their addresses. */
  async shownComments(): Promise<Record<string, ShownComment[]>> {
    const rows = await this.rows<Row>(
      `SELECT c.id, c.type, c.entry, c.name, c.body, c.at, l.language, t.parent, t.visitor FROM comments c LEFT JOIN comment_languages l ON l.id = c.id LEFT JOIN comment_threads t ON t.id = c.id WHERE c.approved = 1 AND c.entry NOT LIKE '${TRASHED}%' ORDER BY c.at, c.id`,
    );
    // What visitors added to each (ADR 0120 d3, d6): counted here, never who.
    const votes = new Map((await this.rows<Row>('SELECT comment, COUNT(*) AS n FROM comment_votes GROUP BY comment')).map((r) => [String(r.comment), Number(r.n)]));
    const reactions = await this.reactionCounts();
    const badges = rows.some((r) => r.visitor && !isSiteWriter(String(r.visitor))) ? await this.conversationBadges() : null;
    // The pictures of the admin's people (ADR 0056 d2), drawn beside the site's replies they wrote (ADR 0149 d9).
    const faces = rows.some((r) => r.visitor && String(r.visitor).startsWith(`${SITE_WRITER}:`)) ? new Map((await this.users()).filter((u) => u.picture).map((u) => [u.id, u.picture as string])) : null;
    const out: Record<string, ShownComment[]> = {};
    const shown = new Set(rows.filter((r) => !r.parent).map((r) => String(r.id)));
    for (const r of rows) {
      // A reply is shown only under a comment that is shown (ADR 0120 d1).
      if (r.parent && !shown.has(String(r.parent))) continue;
      const id = String(r.id);
      const visitor = r.visitor ? String(r.visitor) : '';
      (out[commentKey(String(r.type), String(r.entry), r.language ? String(r.language) : '')] ??= []).push({
        id,
        name: String(r.name),
        body: String(r.body),
        at: String(r.at),
        ...(r.parent ? { parent: String(r.parent) } : {}),
        ...(isSiteWriter(visitor) ? { site: true as const, ...(faces?.get(visitor.slice(SITE_WRITER.length + 1)) ? { face: faces.get(visitor.slice(SITE_WRITER.length + 1)) } : {}) } : visitor ? { by: publicId(visitor) } : {}),
        ...(votes.get(id) ? { votes: votes.get(id) } : {}),
        ...(reactions.has(id) ? { reactions: reactions.get(id) } : {}),
        ...(badges && visitor && !isSiteWriter(visitor) ? badgesOf(badges, visitor, `${r.type}/${r.entry}`) : {}),
      });
    }
    return out;
  }

  /**
   * What the site already knows of the visitors who write (ADR 0120 d5): the
   * member levels they hold, by name; whether they are one of the site's
   * people (a moderator); and what they bought and paid for. No points.
   */
  async conversationBadges(): Promise<Badges> {
    const levels = new Map<string, string[]>();
    const moderators = new Set<string>();
    const bought = new Set<string>();
    // The accounts' and the shop's tables are there only once each was turned on.
    if (await this.hasTable('visitor_levels')) {
      const names = new Map(((await this.visitorSettings()) as { levels?: { id: string; name: string }[] } | null)?.levels?.map((l) => [l.id, l.name]) ?? []);
      for (const r of await this.rows<Row>('SELECT visitor_id, level FROM visitor_levels ORDER BY level')) {
        const name = names.get(String(r.level));
        if (name) levels.set(String(r.visitor_id), [...(levels.get(String(r.visitor_id)) ?? []), name]);
      }
      for (const r of await this.rows<Row>('SELECT v.id FROM visitors v JOIN users u ON LOWER(u.email) = LOWER(v.email)')) moderators.add(String(r.id));
    }
    if (await this.hasTable('shop_orders')) {
      for (const r of await this.rows<Row>("SELECT visitor_id, data FROM shop_orders WHERE visitor_id <> '' AND state IN ('paid', 'preparing', 'sent', 'completed')")) {
        try {
          for (const line of (JSON.parse(String(r.data)) as { lines?: { product?: unknown }[] }).lines ?? []) if (typeof line.product === 'string') bought.add(`${r.visitor_id} ${line.product}`);
        } catch {
          // An order that cannot be read gives no badge.
        }
      }
    }
    return { levels, moderators, bought };
  }

  // Conversations (ADR 0120): topics, questions, votes, reports, reactions, following and notices.

  /** Keeps what a visitor's topic is (ADR 0120 d2): who started it, and whether they asked a question (d3). */
  async startConversation(input: { type: string; slug: string; visitor: string; name: string; question?: boolean }, at = new Date()): Promise<void> {
    await this.run(this.dialect.upsert('conversations', ['type', 'slug', 'visitor', 'name', 'question', 'closed', 'pinned', 'answer', 'at'], ['type', 'slug'], ['visitor', 'name', 'question']), [
      input.type,
      input.slug,
      str(input.visitor, 64),
      str(input.name, 120),
      input.question ? 1 : 0,
      0,
      0,
      '',
      at.toISOString(),
    ]);
  }

  /** What is known of one entry's conversation, with the visitor who started it; null when nothing is. */
  async conversation(type: string, slug: string): Promise<(Conversation & { visitor?: string; started: string }) | null> {
    const r = await this.row<Row>('SELECT visitor, name, question, closed, pinned, answer, at FROM conversations WHERE type = ? AND slug = ?', [type, slug]);
    if (!r) return null;
    return {
      ...(r.visitor ? { visitor: String(r.visitor), by: String(r.name) } : {}),
      ...(Number(r.question) === 1 ? { question: true as const } : {}),
      ...(Number(r.closed) === 1 ? { closed: true as const } : {}),
      ...(Number(r.pinned) === 1 ? { pinned: true as const } : {}),
      ...(r.answer ? { answer: String(r.answer) } : {}),
      started: String(r.at),
    };
  }

  /** Every entry's conversation, by `type/slug`, as the site draws it: the visitor named only by their public profile's id. */
  async conversations(): Promise<Record<string, Conversation>> {
    const rows = await this.rows<Row>('SELECT type, slug, visitor, name, question, closed, pinned, answer FROM conversations');
    const reactions = await this.reactionCounts();
    const out: Record<string, Conversation> = {};
    for (const r of rows) {
      const key = `${r.type}/${r.slug}`;
      out[key] = {
        ...(r.visitor ? { visitor: publicId(String(r.visitor)), by: String(r.name) } : {}),
        ...(Number(r.question) === 1 ? { question: true as const } : {}),
        ...(Number(r.closed) === 1 ? { closed: true as const } : {}),
        ...(Number(r.pinned) === 1 ? { pinned: true as const } : {}),
        ...(r.answer ? { answer: String(r.answer) } : {}),
      };
    }
    // An entry the owner wrote has no row, but may have reactions all the same (d6).
    for (const [target, counts] of reactions) if (target.includes('/')) out[target] = { ...(out[target] ?? {}), reactions: counts };
    // And a summary a moderator approved (d7).
    for (const r of await this.rows<Row>("SELECT type, slug, language, shown FROM conversation_summaries WHERE shown <> ''")) {
      const key = `${r.type}/${r.slug}`;
      const one = (out[key] ??= {});
      one.summaries = { ...(one.summaries ?? {}), [String(r.language)]: String(r.shown) };
    }
    return out;
  }

  /** The summaries of long conversations (ADR 0120 d7): what is shown, what waits for a moderator, how many comments the last one read. */
  async conversationSummaries(): Promise<ConversationSummary[]> {
    return (await this.rows<Row>(`SELECT type, slug, language, shown, waiting, writer, count, at FROM conversation_summaries WHERE slug NOT LIKE '${TRASHED}%' ORDER BY at DESC`)).map((r) => ({
      type: String(r.type),
      slug: String(r.slug),
      language: String(r.language),
      shown: String(r.shown),
      waiting: String(r.waiting),
      by: String(r.writer),
      count: Number(r.count),
      at: String(r.at),
    }));
  }

  /** A new summary, written by an extension: it waits for a moderator, and what was shown stays until then. */
  async addSummary(type: string, slug: string, language: string, words: string, by: string, count: number, at = new Date()): Promise<void> {
    await this.run(this.dialect.insertNew('conversation_summaries', ['type', 'slug', 'language', 'shown', 'waiting', 'writer', 'count', 'at']), [str(type, 255), str(slug, 255), str(language, 20), '', '', '', 0, at.toISOString()]);
    await this.run('UPDATE conversation_summaries SET waiting = ?, writer = ?, count = ?, at = ? WHERE type = ? AND slug = ? AND language = ?', [str(words, 4000), str(by, 120), count, at.toISOString(), type, slug, language]);
  }

  /** A moderator shows the summary that waits (its words as they edited them), drops it, or takes the shown one away (d7). */
  async setSummary(type: string, slug: string, language: string, change: { show: string } | { drop: true } | { hide: true }): Promise<void> {
    if ('show' in change) {
      if (!change.show.trim()) throw new Error('a summary has some words');
      if ((await this.changed("UPDATE conversation_summaries SET shown = ?, waiting = '' WHERE type = ? AND slug = ? AND language = ?", [str(change.show.trim(), 4000), type, slug, language])) !== 1) throw new Error('no such summary');
      await this.touch();
    } else if ('drop' in change) await this.run("UPDATE conversation_summaries SET waiting = '' WHERE type = ? AND slug = ? AND language = ?", [type, slug, language]);
    else {
      await this.run("UPDATE conversation_summaries SET shown = '' WHERE type = ? AND slug = ? AND language = ?", [type, slug, language]);
      await this.touch();
    }
  }

  /** Closes, opens, pins or unpins an entry's conversation, or marks its answer ('' for none) (ADR 0120 d3, d9). */
  async setConversation(type: string, slug: string, change: { closed?: boolean; pinned?: boolean; answer?: string; by?: 'asker' | 'site' }): Promise<void> {
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [type, slug]))) throw new Error(`no entry "${slug}"`);
    if (!(await this.row('SELECT 1 AS found FROM conversations WHERE type = ? AND slug = ?', [type, slug]))) {
      await this.run('INSERT INTO conversations (type, slug, visitor, name, question, closed, pinned, answer, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [type, slug, '', '', 0, 0, 0, '', new Date().toISOString()]);
    }
    if (change.closed !== undefined) await this.run('UPDATE conversations SET closed = ? WHERE type = ? AND slug = ?', [change.closed ? 1 : 0, type, slug]);
    if (change.pinned !== undefined) await this.run('UPDATE conversations SET pinned = ? WHERE type = ? AND slug = ?', [change.pinned ? 1 : 0, type, slug]);
    if (change.answer !== undefined) {
      // The answer is a comment shown under this entry, or none.
      const answer = change.answer ? await this.comment(change.answer) : null;
      if (change.answer && (!answer || !answer.approved || answer.type !== type || answer.entry !== slug)) throw new Error('the answer is a comment shown under this entry');
      await this.run('UPDATE conversations SET answer = ? WHERE type = ? AND slug = ?', [answer ? answer.id : '', type, slug]);
      // A question answered is told (ADR 0124 d6): those who follow it hear of it; who marked it, the asker or the site, comes with it.
      if (answer) this.emit('comment.answered', { id: answer.id, type, entry: slug, name: answer.name, by: change.by ?? 'site' });
    }
  }

  /** Topics visitors started that wait for approval (ADR 0120 d2), the oldest first. */
  async waitingTopics(): Promise<{ type: string; slug: string; title: string; text: string; name: string; question: boolean; at: string }[]> {
    const rows = await this.rows<Row>("SELECT c.type, c.slug, c.name, c.question, c.at, e.draft FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor <> '' AND e.published IS NULL ORDER BY c.at, c.slug");
    return rows.map((r) => {
      const draft = JSON.parse(String(r.draft)) as { title?: unknown; blocks?: Block[] };
      return { type: String(r.type), slug: String(r.slug), title: String(draft.title ?? ''), text: blocksText(draft.blocks ?? []).trim(), name: String(r.name), question: Number(r.question) === 1, at: String(r.at) };
    });
  }

  /** How many posts of this visitor the owner let be shown: approved comments and published topics (ADR 0120 d1, d9). */
  async visitorApprovedCount(visitor: string): Promise<number> {
    const comments = Number((await this.row<Row>(`SELECT COUNT(*) AS n FROM comments c JOIN comment_threads t ON t.id = c.id WHERE t.visitor = ? AND c.approved = 1 AND c.entry NOT LIKE '${TRASHED}%'`, [visitor]))?.n ?? 0);
    const topics = Number((await this.row<Row>('SELECT COUNT(*) AS n FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor = ? AND e.published IS NOT NULL', [visitor]))?.n ?? 0);
    return comments + topics;
  }

  /** A vote for a reply, by a visitor signed in, or taken back when they voted already (ADR 0120 d3). True when it is now given. */
  async toggleVote(comment: string, visitor: string): Promise<boolean> {
    if ((await this.changed('DELETE FROM comment_votes WHERE comment = ? AND visitor = ?', [comment, visitor])) > 0) return false;
    await this.run(this.dialect.insertNew('comment_votes', ['comment', 'visitor']), [comment, str(visitor, 64)]);
    return true;
  }

  /** A reaction on a comment (by its id) or an entry (`type/slug`), given or taken back (ADR 0120 d6). True when it is now given. */
  async toggleReaction(target: string, visitor: string, reaction: string): Promise<boolean> {
    if ((await this.changed('DELETE FROM reactions WHERE target = ? AND visitor = ? AND reaction = ?', [target, visitor, reaction])) > 0) return false;
    await this.run(this.dialect.insertNew('reactions', ['target', 'visitor', 'reaction']), [str(target, 255), str(visitor, 64), str(reaction, 20)]);
    return true;
  }

  /** Each target's reactions, counted. */
  protected async reactionCounts(): Promise<Map<string, Record<string, number>>> {
    const out = new Map<string, Record<string, number>>();
    for (const r of await this.rows<Row>('SELECT target, reaction, COUNT(*) AS n FROM reactions GROUP BY target, reaction')) {
      const counts = out.get(String(r.target)) ?? {};
      counts[String(r.reaction)] = Number(r.n);
      out.set(String(r.target), counts);
    }
    return out;
  }

  /** A post reported by a visitor (ADR 0120 d9): once by each, with their reason. */
  async reportComment(comment: string, reporter: string, reason: string, at = new Date()): Promise<void> {
    await this.run(this.dialect.insertNew('comment_reports', ['comment', 'reporter', 'reason', 'at']), [comment, str(reporter, 64), str(reason, 300).trim(), at.toISOString()]);
  }

  /** What was reported, by comment: how many times, and the reasons given. */
  async reports(): Promise<Record<string, { count: number; reasons: string[] }>> {
    const out: Record<string, { count: number; reasons: string[] }> = {};
    for (const r of await this.rows<Row>('SELECT comment, reason FROM comment_reports ORDER BY at')) {
      const one = (out[String(r.comment)] ??= { count: 0, reasons: [] });
      one.count++;
      if (r.reason && one.reasons.length < 5) one.reasons.push(String(r.reason));
    }
    return out;
  }

  /** The moderator has seen what was reported of a comment and kept it. */
  async clearReports(comment: string): Promise<void> {
    await this.run('DELETE FROM comment_reports WHERE comment = ?', [comment]);
  }

  /** Hides a comment from the site without deleting it (ADR 0120 d9): approving it shows it again. */
  async hideComment(id: string): Promise<void> {
    await this.run('UPDATE comments SET approved = 2 WHERE id = ?', [id]);
    await this.run('DELETE FROM comment_reports WHERE comment = ?', [id]);
  }

  /** What a visitor follows (ADR 0120 d5): `entry:<type>/<slug>`, `category:<type>/<category>` or `community`. */
  async follows(visitor: string): Promise<string[]> {
    return (await this.rows<Row>('SELECT what FROM follows WHERE visitor = ? ORDER BY what', [visitor])).map((r) => String(r.what));
  }

  /** Follows something, or stops. */
  async setFollow(visitor: string, what: string, on: boolean): Promise<void> {
    if (!on) await this.run('DELETE FROM follows WHERE visitor = ? AND what = ?', [visitor, what]);
    else await this.run(this.dialect.insertNew('follows', ['visitor', 'what']), [str(visitor, 64), str(what, 255)]);
  }

  /** Who follows any of these. */
  async followers(whats: string[]): Promise<string[]> {
    if (!whats.length) return [];
    const rows = await this.rows<Row>(`SELECT DISTINCT visitor FROM follows WHERE what IN (${whats.map(() => '?').join(', ')})`, whats);
    return rows.map((r) => String(r.visitor));
  }

  /** Tells a visitor of something new where they follow (ADR 0120 d5): in the site at once, by e-mail as they chose. */
  async addNotice(visitor: string, notice: { what: string; title: string; href: string }, at = new Date()): Promise<void> {
    await this.run('INSERT INTO notices (id, visitor, what, title, href, at, seen, mailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [crypto.randomUUID(), str(visitor, 64), str(notice.what, 255), str(notice.title, 300), str(notice.href, 500), at.toISOString(), 0, 0]);
    // A visitor keeps their last hundred.
    const old = await this.rows<Row>('SELECT id FROM notices WHERE visitor = ? ORDER BY at DESC, id LIMIT 1000 OFFSET 100', [visitor]);
    for (const r of old) await this.run('DELETE FROM notices WHERE id = ?', [String(r.id)]);
  }

  /** A visitor's notices, newest first. */
  async notices(visitor: string): Promise<{ id: string; what: string; title: string; href: string; at: string; seen: boolean; mailed: boolean }[]> {
    return (await this.rows<Row>('SELECT id, what, title, href, at, seen, mailed FROM notices WHERE visitor = ? ORDER BY at DESC, id', [visitor])).map((r) => ({
      id: String(r.id),
      what: String(r.what),
      title: String(r.title),
      href: String(r.href),
      at: String(r.at),
      seen: Number(r.seen) === 1,
      mailed: Number(r.mailed) === 1,
    }));
  }

  /** How many notices a visitor has not seen: the count in the header. */
  async unseenNotices(visitor: string): Promise<number> {
    return Number((await this.row<Row>('SELECT COUNT(*) AS n FROM notices WHERE visitor = ? AND seen = 0', [visitor]))?.n ?? 0);
  }

  /** The visitor saw them all, in My account. */
  async seeNotices(visitor: string): Promise<void> {
    await this.run('UPDATE notices SET seen = 1 WHERE visitor = ?', [visitor]);
  }

  /** Marks notices as sent by e-mail. */
  async mailedNotices(ids: string[]): Promise<void> {
    for (const id of ids) await this.run('UPDATE notices SET mailed = 1 WHERE id = ?', [id]);
  }

  /** How a visitor is told by e-mail: at once, a daily or weekly digest, or not; and when a digest last went. */
  async noticeMail(visitor: string): Promise<{ mail: NoticeMail; sentAt: string }> {
    const r = await this.row<Row>('SELECT mail, sent_at FROM notice_settings WHERE visitor = ?', [visitor]);
    return { mail: NOTICE_MAILS.includes(r?.mail as NoticeMail) ? (r?.mail as NoticeMail) : 'now', sentAt: r ? String(r.sent_at) : '' };
  }

  async setNoticeMail(visitor: string, mail: NoticeMail, sentAt?: string): Promise<void> {
    const now = await this.noticeMail(visitor);
    await this.run(this.dialect.upsert('notice_settings', ['visitor', 'mail', 'sent_at'], ['visitor'], ['mail', 'sent_at']), [str(visitor, 64), mail, sentAt ?? now.sentAt]);
  }

  /** The visitors who chose a digest, with when it last went. */
  async digestReaders(): Promise<{ visitor: string; mail: NoticeMail; sentAt: string }[]> {
    return (await this.rows<Row>("SELECT visitor, mail, sent_at FROM notice_settings WHERE mail IN ('daily', 'weekly')")).map((r) => ({ visitor: String(r.visitor), mail: r.mail as NoticeMail, sentAt: String(r.sent_at) }));
  }

  /** The visitor behind a public profile's id, among those who wrote something; null when none is. */
  async visitorOf(id: string): Promise<string | null> {
    const rows = await this.rows<Row>("SELECT DISTINCT visitor FROM comment_threads WHERE visitor <> '' UNION SELECT DISTINCT visitor FROM conversations WHERE visitor <> ''");
    return rows.map((r) => String(r.visitor)).find((v) => !isSiteWriter(v) && publicId(v) === id) ?? null;
  }

  /** A visitor's picture (ADR 0130): the small square WebP kept beside their account, or null. */
  async visitorPicture(visitor: string): Promise<{ bytes: Uint8Array; at: string } | null> {
    if (!visitor || !(await this.hasTable('visitor_pictures'))) return null;
    const row = await this.row<{ bytes: Uint8Array; updated_at: string }>('SELECT bytes, updated_at FROM visitor_pictures WHERE visitor_id = ?', [str(visitor, 64)]);
    return row ? { bytes: new Uint8Array(row.bytes), at: String(row.updated_at) } : null;
  }

  /** The picture behind a public profile's id (ADR 0130), or null when that visitor gave none. */
  async pictureOf(id: string): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{16}$/.test(id) || !(await this.hasTable('visitor_pictures'))) return null;
    const visitor = (await this.rows<Row>('SELECT visitor_id FROM visitor_pictures')).map((r) => String(r.visitor_id)).find((v) => publicId(v) === id);
    return visitor ? ((await this.visitorPicture(visitor))?.bytes ?? null) : null;
  }

  /** Keeps a visitor's picture, already made small and square (ADR 0130); null takes it away. The accounts' tables must exist. */
  async setVisitorPicture(visitor: string, bytes: Uint8Array | null): Promise<void> {
    if (!(await this.hasTable('visitor_pictures'))) return;
    if (!bytes) {
      await this.run('DELETE FROM visitor_pictures WHERE visitor_id = ?', [str(visitor, 64)]);
      return;
    }
    await this.run(this.dialect.upsert('visitor_pictures', ['visitor_id', 'bytes', 'updated_at'], ['visitor_id'], ['bytes', 'updated_at']), [str(visitor, 64), bytes, new Date().toISOString()]);
  }

  /** The visitors who gave a picture (ADR 0130), for the admin's list of accounts. */
  async visitorsWithPictures(): Promise<Set<string>> {
    if (!(await this.hasTable('visitor_pictures'))) return new Set();
    return new Set((await this.rows<Row>('SELECT visitor_id FROM visitor_pictures')).map((r) => String(r.visitor_id)));
  }

  /** What a visitor wrote that is shown (ADR 0120 d5): their topics and comments, newest first, for their profile. */
  async visitorPosts(visitor: string): Promise<{ topics: { type: string; slug: string }[]; comments: { id: string; type: string; entry: string; body: string; at: string; language?: string }[] }> {
    const topics = (await this.rows<Row>('SELECT c.type, c.slug FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor = ? AND e.published IS NOT NULL ORDER BY c.at DESC', [visitor])).map((r) => ({ type: String(r.type), slug: String(r.slug) }));
    const comments = (await this.comments()).filter((c) => c.visitor === visitor && c.approved).map((c) => ({ id: c.id, type: c.type, entry: c.entry, body: c.body, at: c.at, ...(c.language ? { language: c.language } : {}) }));
    return { topics, comments };
  }

  /** Everything a visitor did in conversations, for "download my data" (ADR 0120 d9, ADR 0064 d6). */
  async visitorConversations(visitor: string): Promise<Record<string, unknown>> {
    return {
      comments: (await this.comments(undefined, true)).filter((c) => c.visitor === visitor).map(({ email: _e, consent: _c, visitor: _v, ...kept }) => kept),
      topics: (await this.rows<Row>('SELECT type, slug, question, at FROM conversations WHERE visitor = ?', [visitor])).map((r) => ({ type: String(r.type), slug: String(r.slug), question: Number(r.question) === 1, at: String(r.at) })),
      votes: (await this.rows<Row>('SELECT comment FROM comment_votes WHERE visitor = ?', [visitor])).map((r) => String(r.comment)),
      reactions: (await this.rows<Row>('SELECT target, reaction FROM reactions WHERE visitor = ?', [visitor])).map((r) => ({ on: String(r.target), reaction: String(r.reaction) })),
      follows: await this.follows(visitor),
      notices: (await this.notices(visitor)).map(({ title, href, at }) => ({ title, href, at })),
      mail: (await this.noticeMail(visitor)).mail,
    };
  }

  /** Erases everything a visitor did in conversations, with their account (ADR 0120 d9): what they wrote, voted, followed. */
  async forgetVisitorConversations(visitor: string): Promise<void> {
    const topics = await this.rows<Row>('SELECT type, slug FROM conversations WHERE visitor = ?', [visitor]);
    // A topic of theirs in the trash goes for good too (ADR 0155 d4).
    for (const r of topics) {
      const slug = String(r.slug);
      if (slug.startsWith(TRASHED)) await this.deleteForGood(slug.slice(TRASHED.length));
      else await this.deleteEntry(String(r.type), slug);
    }
    for (const r of await this.rows<Row>('SELECT id FROM comment_threads WHERE visitor = ?', [visitor])) await this.run('DELETE FROM comments WHERE id = ?', [String(r.id)]);
    await this.forgetLooseComments();
    for (const table of ['comment_votes', 'reactions', 'follows', 'notices', 'notice_settings']) await this.run(`DELETE FROM ${table} WHERE visitor = ?`, [visitor]);
    await this.run('DELETE FROM comment_reports WHERE reporter = ?', [visitor]);
  }

  /** Runs a query as it is written, for a test that needs to put a row in a state the store never would. */
  // Accounts (ADR 0022).

  /** Visitor accounts' settings as saved (ADR 0064 d2, d8); the accounts read them whole. */
  async visitorSettings(): Promise<unknown> {
    return this.getMeta(VISITOR_SETTINGS);
  }
}
