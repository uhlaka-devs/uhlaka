/**
 * Notes between colleagues (ADR 0160): what the people of the admin say to
 * each other about a page, a section or an entry while it is written. A note
 * is on the whole page or on one block, may be for one person, is answered in
 * a conversation and marked done. Visitors never see any of it: notes are in
 * a table of their own that no page, export or public reading asks for.
 */
import { type ColleagueNote, type Store, type User, writesAll } from './store.ts';

/** Someone in a note, as another person of the admin sees them. */
export interface NotePerson {
  id: string;
  /** '' when they gave none, or on one's own computer. */
  name: string;
}
export interface NoteShown {
  id: string;
  by: NotePerson;
  /** The key it was written with, when a program or an agent wrote it. */
  via?: string;
  text: string;
  at: string;
  edited: boolean;
  /** The caller wrote it, and may change its words. */
  mine: boolean;
  /** The caller may delete it. */
  removable: boolean;
}
/** A note with its answers. */
export interface NoteThread extends NoteShown {
  kind: string;
  slug: string;
  /** The block it is about; '' for the whole page. */
  block: string;
  /** The translation it was written on; '' for the main language. */
  language: string;
  for: NotePerson | null;
  done: { at: string; by: NotePerson } | null;
  /** The caller may mark it done, or open it again. */
  settles: boolean;
  /** It waits for the caller: open, theirs to see to, and someone else spoke last (d3). */
  waits: boolean;
  answers: NoteShown[];
}

export interface NotesHost {
  /** The row an address the builder names is kept in, with the language of a translation; null for what takes no notes. */
  rowOf: (kind: string, slug: string) => Promise<{ kind: string; slug: string; language: string } | null>;
  /** Tells people of a note by email; nothing without a mail server. */
  tell: (to: User[], note: { kind: string; address: string; title: string; who: string; text: string }) => Promise<void>;
}

const json = (data: unknown, status = 200): Response => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const refused = (error: string, status = 403): Response => json({ error }, status);

export function colleagueNotes(store: Store, host: NotesHost) {
  /** The last word is the person's own; what a key of theirs wrote is not (an agent's answer is news to them). */
  const spokeLast = (thread: ColleagueNote[], me: string): boolean => {
    const last = thread.at(-1);
    return last?.userId === me && !last.via;
  };
  const waitsFor = (thread: ColleagueNote[], me: string, author: string): boolean => {
    const first = thread[0] as ColleagueNote;
    return !first.doneAt && !spokeLast(thread, me) && (first.forId === me || author === me || thread.some((n) => n.userId === me));
  };
  /** Each note that starts a conversation, followed by its answers. */
  const threadsOf = (notes: ColleagueNote[]): ColleagueNote[][] => notes.filter((n) => !n.parent).map((first) => [first, ...notes.filter((n) => n.parent === first.id)]);
  const authorOf = (authors: Map<string, string>, note: ColleagueNote): string => authors.get(`${note.kind}/${note.slug}`) ?? '';

  async function shown(notes: ColleagueNote[], me: User): Promise<NoteThread[]> {
    if (!notes.length) return [];
    const [users, authors] = await Promise.all([store.users(), store.entryAuthors()]);
    const staff = writesAll(me.role);
    const byId = new Map(users.map((u) => [u.id, u]));
    // An address is told only to those who are told it elsewhere in the admin.
    const person = (id: string, kept = ''): NotePerson => {
      const user = byId.get(id);
      return { id, name: user ? user.name || (staff ? user.email : '') : kept };
    };
    return threadsOf(notes).map((thread) => {
      const first = thread[0] as ColleagueNote;
      const one = (n: ColleagueNote): NoteShown => {
        const mine = n.userId === me.id;
        // Its writer takes back their own words, but not a conversation others are in.
        const alone = n.parent !== '' || thread.every((o) => o.userId === me.id);
        return { id: n.id, by: person(n.userId, n.name), ...(n.via ? { via: n.via } : {}), text: n.text, at: n.at, edited: n.editedAt !== '', mine, removable: staff || (mine && alone) };
      };
      return {
        ...one(first),
        kind: first.kind,
        slug: first.slug,
        block: first.block,
        language: first.language,
        for: first.forId ? person(first.forId) : null,
        done: first.doneAt ? { at: first.doneAt, by: person(first.doneBy) } : null,
        settles: settles(first, me, authorOf(authors, first)),
        waits: waitsFor(thread, me.id, authorOf(authors, first)),
        answers: thread.slice(1).map(one),
      };
    });
  }

  /** Who marks a conversation done: the owner and the editors, who started it, whom it is for, and the entry's author. */
  const settles = (first: ColleagueNote, me: User, author: string): boolean => writesAll(me.role) || [first.userId, first.forId, author].includes(me.id);

  /** How many conversations wait for someone. */
  async function waiting(me: User): Promise<number> {
    const open = await store.colleagueNotes();
    if (!open.length) return 0;
    const authors = await store.entryAuthors();
    return threadsOf(open).filter((thread) => waitsFor(thread, me.id, authorOf(authors, thread[0] as ColleagueNote))).length;
  }

  /** Whom a new note is told to: the one it is for, the entry's author, and whoever spoke in the conversation. */
  async function told(note: ColleagueNote, me: User): Promise<void> {
    const first = note.parent ? await store.colleagueNote(note.parent) : note;
    if (!first) return;
    const all = note.parent ? (await store.colleagueNotes({ kind: note.kind, slug: note.slug })).filter((n) => n.id === first.id || n.parent === first.id) : [note];
    const author = note.kind === 'page' || note.kind === '_section' ? '' : await store.entryAuthor(note.kind, note.slug);
    const ids = new Set([first.forId, author, ...all.filter((n) => n.id !== note.id).map((n) => n.userId)]);
    if (!note.via) ids.delete(me.id);
    const to = (await store.users()).filter((u) => ids.has(u.id) && u.active && u.email);
    if (!to.length) return;
    const doc = note.kind === 'page' ? await store.draft(note.slug) : note.kind === '_section' ? (await store.locateSection(note.slug)) : await store.entryDraft(note.kind, note.slug);
    const who = `${me.name || me.email}${note.via ? ` (${note.via})` : ''}`;
    await host.tell(to, { kind: note.kind, address: note.slug, title: doc?.title || note.slug, who, text: note.text });
  }

  /**
   * `GET` the conversations: of one page (`kind`, `slug`), done ones too, or
   * every open one. `POST` a note, or an answer (`parent`). `PUT` its words
   * (`text`) or whether it is done (`done`). `DELETE` it. Each write answers
   * with the page's conversations as they are now, and how many wait for the
   * caller.
   */
  async function api(request: Request, url: URL, me: User, via = ''): Promise<Response> {
    const answer = async (at?: { kind: string; slug: string }, more: Record<string, unknown> = {}, status = 200) => json({ notes: await shown(await store.colleagueNotes(at), me), waiting: await waiting(me), ...more }, status);
    if (request.method === 'GET') {
      const kind = url.searchParams.get('kind');
      if (kind === null) return answer();
      const at = await host.rowOf(kind, url.searchParams.get('slug') ?? '');
      return at ? answer(at) : json({ notes: [], waiting: await waiting(me) });
    }
    if (request.method === 'DELETE') {
      const note = await store.colleagueNote(url.searchParams.get('id') ?? '');
      if (!note) return refused('no such note', 404);
      const thread = (await shown((await store.colleagueNotes(note)), me)).find((t) => t.id === (note.parent || note.id));
      if (![thread, ...(thread?.answers ?? [])].find((n) => n?.id === note.id)?.removable) return refused('only the owner and the editors delete what others wrote');
      await store.deleteColleagueNote(note.id);
      return answer(note);
    }
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (request.method === 'PUT') {
      const note = await store.colleagueNote(String(body.id ?? ''));
      if (!note) return refused('no such note', 404);
      if (typeof body.done === 'boolean') {
        if (note.parent) return refused('a conversation is marked done by the note that starts it', 400);
        const author = (await store.entryAuthors()).get(`${note.kind}/${note.slug}`) ?? '';
        if (!settles(note, me, author)) return refused('this note is between others');
        await store.settleColleagueNote(note.id, body.done, me.id);
      } else {
        if (note.userId !== me.id) return refused('only who wrote a note changes its words');
        if (typeof body.text !== 'string' || !body.text.trim()) return refused('a note says something', 400);
        await store.editColleagueNote(note.id, body.text);
      }
      return answer(note);
    }
    if (request.method !== 'POST') return refused('not found', 404);
    if (typeof body.text !== 'string' || !body.text.trim()) return refused('a note says something', 400);
    const parent = typeof body.parent === 'string' && body.parent ? await store.colleagueNote(body.parent) : null;
    if (body.parent && (!parent || parent.parent)) return refused('no such note to answer', 404);
    const at = parent ?? (await host.rowOf(String(body.kind ?? 'page'), String(body.slug ?? '')));
    if (!at || (await store.revision(at.kind, at.slug)) === null) return refused('a note is left on a page or an entry that is saved', 404);
    const forId = !parent && typeof body.for === 'string' ? body.for : '';
    if (forId && !(await store.user(forId))) return refused('nobody has that account', 400);
    const note = await store.addColleagueNote({
      kind: at.kind,
      slug: at.slug,
      language: at.language,
      block: parent ? parent.block : typeof body.block === 'string' ? body.block : '',
      parent: parent?.id ?? '',
      userId: me.id,
      name: me.name,
      via,
      forId,
      text: body.text,
    });
    // Said by email when the site sends any; a note is kept whether or not the message leaves.
    await told(note, me).catch(() => {});
    return answer(note, { id: note.id }, 201);
  }

  return { api, waiting };
}
