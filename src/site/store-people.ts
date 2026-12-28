import { authorPath, authorSlugs, typeAuthorPath, typeIn, mediaKindOf, mediaNameOf, mediaPath, type Redirect, contentTypes, prefixOf, isObject, listed, str } from '../core/index.ts';
import { API_KEY_DAYS, API_KEY_PREFIX, API_KEYS_MAX, API_ORIGINS, API_PREVIEW, type ApiKey, cleanOrigins, cleanPreviewUrl, cleanScopes, keyEnded } from './api-keys.ts';
import { API_LIMITS, type ApiLimitNumbers, cleanLimits } from './api-limits.ts';
import { timingSafeEqual } from 'node:crypto';
import { BACKUP_VERSION, backupMac, isSealed, matchBackupCode, openSecret, sealSecret } from './totp.ts';
import { type Role, type User, type SessionListed, type SessionAbout, type Passkey, type ActivityEntry, type LinkKind, cleanRole, BIO_MAX, PASSKEYS_MAX, ACTIVITY_DAYS, PASSWORD_MAX, cleanEmail, passwordProblem } from './store-types.ts';
import { type Kept, type Row, drawnKey, tryOpen, REQUIRE_SECOND_FACTOR, apiKeyOf, KNOWN_BROWSERS_MAX, passkeyOf, SESSION_DAYS, hashOf, newSecret, SECURITY_STATE, AUTH_KEY, AUTH_EARLIER } from './store-base.ts';
import { StoreMessages } from './store-messages.ts';

let activitySeq = 0;
/** Checked against when nobody has the address, so a wrong address takes as long as a wrong password. */
let decoy: Promise<string> | null = null;

/** The people of the admin: accounts, sessions, second factors, passkeys, keys and links. */
export abstract class StorePeople extends StoreMessages {
  /** Someone new. Without a password they are invited, and choose one through their link. */
  async addUser(input: { email: string; name?: string; role: Role; password?: string }): Promise<User> {
    const email = cleanEmail(input.email);
    if (!email) throw new Error('that is not an email address');
    if ((await this.users()).some((u) => u.email === email)) throw new Error('someone with this address already has an account');
    const id = crypto.randomUUID();
    const password = input.password === undefined ? '' : await this.hashPassword(input.password);
    await this.run('INSERT INTO users (id, email, name, role, password, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      email,
      str(input.name ?? '', 120).trim(),
      cleanRole(input.role),
      password,
      new Date().toISOString(),
    ]);
    return (await this.user(id)) as User;
  }

  protected async hashPassword(password: string): Promise<string> {
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    return Bun.password.hash(password, { algorithm: 'argon2id' });
  }

  /** Sets someone's password and name, and signs them out everywhere else. */
  async setPassword(id: string, password: string, name?: string): Promise<void> {
    const hash = await this.hashPassword(password);
    if (name !== undefined) await this.run('UPDATE users SET password = ?, name = ? WHERE id = ?', [hash, str(name, 120).trim(), id]);
    else await this.run('UPDATE users SET password = ? WHERE id = ?', [hash, id]);
    await this.run('DELETE FROM sessions WHERE user_id = ?', [id]);
  }

  /** The person this address and password belong to, or null. It takes as long either way. */
  async checkPassword(email: string, password: string): Promise<User | null> {
    const row = await this.row<Row>('SELECT id, password FROM users WHERE email = ?', [email.trim().toLowerCase()]);
    const hash = row && String(row.password) ? String(row.password) : await (decoy ??= Bun.password.hash(newSecret(), { algorithm: 'argon2id' }));
    const right = password.length <= PASSWORD_MAX && (await Bun.password.verify(password, hash));
    return right && row && String(row.password) ? this.user(String(row.id)) : null;
  }

  /** Changes what someone may do. The site always keeps an owner. */
  async setRole(id: string, role: Role): Promise<void> {
    const users = await this.users();
    if (role !== 'owner' && users.filter((u) => u.role === 'owner' && u.active && u.id !== id).length === 0) throw new Error('the site needs an owner');
    await this.run('UPDATE users SET role = ? WHERE id = ?', [cleanRole(role), id]);
  }

  /** Someone's name and the few words about them (ADR 0055 d3), set by themselves. */
  async setProfile(id: string, name: unknown, bio: unknown, picture?: unknown, bar?: unknown): Promise<User> {
    if (!(await this.user(id))) throw new Error('nobody has that account');
    const before = authorSlugs(await this.users());
    await this.run('UPDATE users SET name = ? WHERE id = ?', [str(name, 120).trim(), id]);
    await this.run(this.dialect.upsert('user_bios', ['id', 'bio'], ['id'], ['bio']), [id, str(bio, BIO_MAX).trim()]);
    // A picture is one of the library's images (ADR 0056 d2); left out, it stays as it was.
    if (picture !== undefined) {
      const name = typeof picture === 'string' ? mediaNameOf(picture) : '';
      if (picture && !(name && mediaKindOf(name) === 'image')) throw new Error('a picture of someone is an image from the media library');
      if (name) await this.run(this.dialect.upsert('user_pictures', ['id', 'src'], ['id'], ['src']), [id, mediaPath(name)]);
      else await this.run('DELETE FROM user_pictures WHERE id = ?', [id]);
    }
    // The admin bar over the site (ADR 0075): left out, it stays as it was.
    if (typeof bar === 'boolean') await this.run(this.dialect.upsert('user_bar', ['id', 'shown'], ['id'], ['shown']), [id, bar ? 1 : 0]);
    await this.keepAuthorAddresses(before);
    // Shown on every post of theirs at once, without publishing them again (ADR 0055 d3).
    await this.touch();
    return (await this.user(id)) as User;
  }

  /**
   * A person whose name changed keeps their old pages' addresses (ADR 0056 d1):
   * each leads to the new one, as a redirect the owner sees with the others.
   */
  protected async keepAuthorAddresses(before: Map<string, string>): Promise<void> {
    const after = authorSlugs(await this.users());
    const moved = [...before].flatMap(([id, old]): [string, string][] => {
      const now = after.get(id);
      return now && now !== old ? [[old, now]] : [];
    });
    if (!moved.length) return;
    const site = await this.site();
    const prefixes = ['', ...site.languages.map((language) => `/${prefixOf(language)}`)];
    const dated = [site.language, ...site.languages].flatMap((language) => contentTypes(site).filter((t) => t.dated).map((t) => typeIn(site, t, language)));
    const found: Redirect[] = moved.flatMap(([old, now]) => [
      ...prefixes.map((prefix) => ({ from: authorPath(prefix, old), to: authorPath(prefix, now) })),
      ...dated.map((t) => ({ from: typeAuthorPath(t, old), to: typeAuthorPath(t, now) })),
    ]);
    // An address someone has now is theirs again, not a way to somewhere else.
    const current = new Set([...after.values()]);
    const stale = (r: Redirect): boolean => found.some((f) => f.from === r.from) || [...current].some((slug) => prefixes.some((p) => r.from === authorPath(p, slug)) || dated.some((t) => r.from === typeAuthorPath(t, slug)));
    await this.setRedirects([...(await this.redirects()).filter((r) => !stale(r)), ...found]);
  }

  /**
   * Removes someone, with their sessions and links. The last owner stays.
   * What they wrote passes to `heir` (ADR 0055 d5): nothing is unpublished.
   */
  async removeUser(id: string, heir = ''): Promise<void> {
    const users = await this.users();
    if (users.find((u) => u.id === id)?.role === 'owner' && users.filter((u) => u.role === 'owner' && u.active && u.id !== id).length === 0) throw new Error('the site needs an owner');
    if (heir === id || (heir && !users.some((u) => u.id === heir))) throw new Error('give what they wrote to someone who stays');
    if (heir) await this.run('UPDATE entry_authors SET user_id = ? WHERE user_id = ?', [heir, id]);
    else await this.run('DELETE FROM entry_authors WHERE user_id = ?', [id]);
    // What they proposed stays, with nobody's name (ADR 0166).
    await this.run("UPDATE proposals SET user_id = '' WHERE user_id = ?", [id]);
    // Their notes stay, under the name they had (ADR 0160 d2); nothing waits for someone who left.
    const gone = users.find((u) => u.id === id);
    if (gone?.name) await this.run('UPDATE notes SET name = ? WHERE user_id = ?', [gone.name, id]);
    await this.run("UPDATE notes SET user_id = '' WHERE user_id = ?", [id]);
    await this.run("UPDATE notes SET for_id = '' WHERE for_id = ?", [id]);
    await this.run('DELETE FROM user_bios WHERE id = ?', [id]);
    await this.run('DELETE FROM user_pictures WHERE id = ?', [id]);
    await this.run('DELETE FROM user_bar WHERE id = ?', [id]);
    await this.run('DELETE FROM sessions WHERE user_id = ?', [id]);
    await this.run('DELETE FROM links WHERE user_id = ?', [id]);
    await this.run('DELETE FROM api_key_paused WHERE id IN (SELECT id FROM api_keys WHERE user_id = ?)', [id]);
    await this.run('DELETE FROM api_key_ends WHERE id IN (SELECT id FROM api_keys WHERE user_id = ?)', [id]);
    await this.run('DELETE FROM api_keys WHERE user_id = ?', [id]);
    await this.run('DELETE FROM known_browsers WHERE user_id = ?', [id]);
    await this.deleteTwoFactor(id);
    await this.run('DELETE FROM passkeys WHERE user_id = ?', [id]);
    await this.run('DELETE FROM session_info WHERE user_id = ?', [id]);
    await this.run('DELETE FROM users WHERE id = ?', [id]);
    await this.touch();
  }

  /**
   * A new session: the secret goes in the person's cookie, its hash stays here.
   * With it, what the person's list of sessions shows (ADR 0106 d3): how it
   * was started, the browser and the address it came from.
   */
  async startSession(userId: string, now = new Date(), about: SessionAbout = {}): Promise<string> {
    const secret = newSecret();
    const at = now.toISOString();
    await this.run('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', [hashOf(secret), userId, new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString()]);
    await this.run('INSERT INTO session_info (id, user_id, how, agent, address, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [hashOf(secret), userId, (about.how ?? '').slice(0, 40), (about.agent ?? '').slice(0, 255), (about.address ?? '').slice(0, 64), at, at]);
    return secret;
  }

  /** Someone's sessions that have not run out, newest first (ADR 0106 d3). The id is the secret's hash: it signs nobody in. */
  async sessions(userId: string, now = new Date()): Promise<SessionListed[]> {
    await this.run('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', [userId, now.toISOString()]);
    await this.run('DELETE FROM session_info WHERE user_id = ? AND id NOT IN (SELECT id FROM sessions WHERE user_id = ?)', [userId, userId]);
    const rows = await this.rows<Row>('SELECT s.id, s.expires_at, i.how, i.agent, i.address, i.created_at, i.seen_at FROM sessions s LEFT JOIN session_info i ON i.id = s.id WHERE s.user_id = ?', [userId]);
    return rows
      .map((r) => ({ id: String(r.id), how: r.how ? String(r.how) : '', agent: r.agent ? String(r.agent) : '', address: r.address ? String(r.address) : '', createdAt: r.created_at ? String(r.created_at) : '', seenAt: r.seen_at ? String(r.seen_at) : '', expiresAt: String(r.expires_at) }))
      .sort((a, b) => b.seenAt.localeCompare(a.seenAt) || b.createdAt.localeCompare(a.createdAt));
  }

  /** The hash a session is listed by, for telling which one is the request's own. */
  sessionId(secret: string): string {
    return secret ? hashOf(secret) : '';
  }

  /** Notes that a session was used now; written at most once a minute. */
  async sessionSeen(secret: string, now = new Date()): Promise<void> {
    if (!secret) return;
    await this.run('UPDATE session_info SET seen_at = ? WHERE id = ? AND seen_at < ?', [now.toISOString(), hashOf(secret), new Date(now.getTime() - 60_000).toISOString()]);
  }

  /** Ends one of someone's sessions by its listed id: whether it was theirs. */
  async endSessionById(userId: string, id: string): Promise<boolean> {
    await this.run('DELETE FROM session_info WHERE id = ? AND user_id = ?', [id, userId]);
    return (await this.changed('DELETE FROM sessions WHERE id = ? AND user_id = ?', [id, userId])) === 1;
  }

  /** Ends every session of someone's (ADR 0106 d3, the owner's "sign out everywhere"): how many there were. */
  async endAllSessions(userId: string): Promise<number> {
    await this.run('DELETE FROM session_info WHERE user_id = ?', [userId]);
    return this.changed('DELETE FROM sessions WHERE user_id = ?', [userId]);
  }

  /** Who a session's secret signs in, while it has not run out. */
  async sessionUser(secret: string, now = new Date()): Promise<User | null> {
    if (!secret) return null;
    const row = await this.row<Row>('SELECT user_id, expires_at FROM sessions WHERE id = ?', [hashOf(secret)]);
    if (!row) return null;
    if (String(row.expires_at) <= now.toISOString()) {
      await this.endSession(secret);
      return null;
    }
    const user = await this.user(String(row.user_id));
    return user?.active ? user : null;
  }

  async endSession(secret: string): Promise<void> {
    await this.run('DELETE FROM sessions WHERE id = ?', [hashOf(secret)]);
    await this.run('DELETE FROM session_info WHERE id = ?', [hashOf(secret)]);
  }

  /** Ends someone's sessions but the one whose secret is given: how many ended. */
  async endOtherSessions(userId: string, keep: string): Promise<number> {
    await this.run('DELETE FROM session_info WHERE user_id = ? AND id <> ?', [userId, hashOf(keep)]);
    return this.changed('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, hashOf(keep)]);
  }

  // Passkeys (ADR 0106 d1): a credential's id, its public key and the count its authenticator keeps. Nothing secret.

  async addPasskey(userId: string, key: { id: string; name: string; publicKey: string; alg: number; signCount: number; transports: string[] }, now = new Date()): Promise<void> {
    if (await this.row('SELECT id FROM passkeys WHERE id = ?', [key.id])) throw new Error('this passkey is already kept here');
    if ((await this.rows('SELECT id FROM passkeys WHERE user_id = ?', [userId])).length >= PASSKEYS_MAX) throw new Error(`a person has at most ${PASSKEYS_MAX} passkeys; remove one first`);
    const name = key.name.trim().slice(0, 80) || 'Passkey';
    await this.run('INSERT INTO passkeys (id, user_id, name, public_key, alg, sign_count, transports, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [key.id, userId, name, key.publicKey, key.alg, key.signCount, key.transports.join(' ').slice(0, 255), now.toISOString(), null]);
  }

  /** Someone's passkeys, or the one with a credential id, whoever's it is. */
  async passkeys(userId: string): Promise<Passkey[]> {
    return (await this.rows<Row>('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at', [userId])).map(passkeyOf);
  }

  async passkey(id: string): Promise<Passkey | null> {
    const row = await this.row<Row>('SELECT * FROM passkeys WHERE id = ?', [id]);
    return row ? passkeyOf(row) : null;
  }

  /** After a right signature: the authenticator's new count, and when. */
  async passkeyUsed(id: string, signCount: number, now = new Date()): Promise<void> {
    await this.run('UPDATE passkeys SET sign_count = ?, used_at = ? WHERE id = ?', [signCount, now.toISOString(), id]);
  }

  async removePasskey(userId: string, id: string): Promise<boolean> {
    return (await this.changed('DELETE FROM passkeys WHERE id = ? AND user_id = ?', [id, userId])) === 1;
  }

  /** When each person was last seen in the admin (ADR 0133 d2.3): a session's last use or a line of the activity log, whichever is later. */
  async lastSeen(): Promise<Map<string, string>> {
    const seen = new Map<string, string>();
    const later = (id: string, at: unknown): void => {
      const when = at ? String(at) : '';
      if (when && when > (seen.get(id) ?? '')) seen.set(id, when);
    };
    for (const r of await this.rows<Row>('SELECT user_id, MAX(seen_at) AS at FROM session_info GROUP BY user_id')) later(String(r.user_id), r.at);
    for (const r of await this.rows<Row>('SELECT user_id, MAX(at) AS at FROM activity GROUP BY user_id')) later(String(r.user_id), r.at);
    return seen;
  }

  /** What the security checks found last (ADR 0133 d3), for health and the admin's dot; null before they first ran. */
  async securityState(): Promise<{ at: string; needs: number; looks: number; signature: string; seen: string } | null> {
    const kept = await this.getMeta(SECURITY_STATE);
    if (!isObject(kept)) return null;
    return { at: String(kept.at ?? ''), needs: Number(kept.needs ?? 0) || 0, looks: Number(kept.looks ?? 0) || 0, signature: String(kept.signature ?? ''), seen: String(kept.seen ?? '') };
  }

  /** Keeps what the checks found; `seen` is kept unless the owner just looked. */
  async setSecurityState(state: { at: string; needs: number; looks: number; signature: string }, looked = false): Promise<void> {
    const before = await this.securityState();
    await this.setMeta(SECURITY_STATE, { ...state, seen: looked ? state.signature : (before?.seen ?? '') });
  }

  /** Whether everyone who signs in to the admin must have a second factor (ADR 0106 d4). */
  async secondFactorRequired(): Promise<boolean> {
    return (await this.getMeta(REQUIRE_SECOND_FACTOR)) === true;
  }

  async setSecondFactorRequired(on: boolean): Promise<void> {
    await this.setMeta(REQUIRE_SECOND_FACTOR, on);
  }

  // Browsers that signed someone in (ADR 0108 d1): only the hash of each one's secret, by person.

  /**
   * Whether a browser signed this person in before, remembering it now if not.
   * `first` is true when the person had no browser remembered at all: the
   * first is learned without telling them.
   */
  async knownBrowser(userId: string, secret: string, now = new Date()): Promise<{ known: boolean; first: boolean }> {
    const hash = hashOf(secret);
    const at = now.toISOString();
    if ((await this.changed('UPDATE known_browsers SET seen_at = ? WHERE user_id = ? AND hash = ?', [at, userId, hash])) === 1) return { known: true, first: false };
    const kept = await this.rows<Row>('SELECT hash FROM known_browsers WHERE user_id = ? ORDER BY seen_at', [userId]);
    for (const old of kept.slice(0, Math.max(0, kept.length - KNOWN_BROWSERS_MAX + 1))) await this.run('DELETE FROM known_browsers WHERE user_id = ? AND hash = ?', [userId, String(old.hash)]);
    await this.run('INSERT INTO known_browsers (user_id, hash, seen_at) VALUES (?, ?, ?)', [userId, hash, at]);
    return { known: false, first: kept.length === 0 };
  }

  // The activity log (ADR 0106 d2): who did what, when. Kept ACTIVITY_DAYS days.

  async addActivity(entry: Omit<ActivityEntry, 'id' | 'at'>, now = new Date()): Promise<void> {
    const at = now.toISOString();
    await this.run('INSERT INTO activity (id, at, user_id, who, action, target, via, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      // Ordered by the key: the time, then a count that grows within this process, for lines of the same millisecond.
      `${at}-${String(activitySeq++ % 1e9).padStart(9, '0')}-${newSecret().slice(0, 6)}`,
      at,
      entry.userId.slice(0, 40),
      entry.who.slice(0, 255),
      entry.action.slice(0, 64),
      entry.target.slice(0, 255),
      entry.via.slice(0, 255),
      entry.address.slice(0, 64),
    ]);
    // Older entries go now and then, not on every write.
    if (Math.random() < 0.02) await this.run('DELETE FROM activity WHERE id < ?', [new Date(now.getTime() - ACTIVITY_DAYS * 86_400_000).toISOString()]);
  }

  /** The newest entries first, a page at a time: before an entry's id, for one person or for everyone, or written with one key. */
  async activity(options: { userId?: string; before?: string; limit?: number; via?: string } = {}): Promise<ActivityEntry[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (options.userId) (where.push('user_id = ?'), params.push(options.userId));
    // The lines one key wrote (ADR 0108 d2, d3): by its name, which each of a person's keys has of its own.
    if (options.via) (where.push('via = ?'), params.push(options.via));
    if (options.before) (where.push('id < ?'), params.push(options.before));
    const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
    const rows = await this.rows<Row>(`SELECT * FROM activity${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${limit}`, params);
    return rows.map((r) => ({ id: String(r.id), at: String(r.at), userId: String(r.user_id), who: String(r.who), action: String(r.action), target: String(r.target), via: String(r.via), address: String(r.address) }));
  }

  // Two-factor sign-in (ADR 0105): the app's secret, sealed, the last step used, and what is kept of the backup codes.

  /** A key drawn from the site's key for what signs people in (HKDF-SHA-256), one for each use. */
  protected async authKey(use: 'totp' | 'backup'): Promise<Buffer> {
    return drawnKey((await this.siteKey()).key, use);
  }

  /** The site's key and the keys that sealed before it, settled once in each process (`settleSiteKey`). */
  protected siteKey(): Promise<{ key: Buffer; earlier: Buffer[] }> {
    this.keyReady ??= this.settleSiteKey().catch((error: unknown) => {
      this.keyReady = null;
      throw error;
    });
    return this.keyReady;
  }

  /**
   * The key kept in the database (until 2026-12-20, and still on a Worker
   * given no key), or null; `make` makes it there when it is not. Of two
   * processes that make it at once, the first one written is kept.
   */
  protected async keyInDatabase(make: boolean): Promise<Buffer | null> {
    let kept = await this.getMeta(AUTH_KEY);
    if ((typeof kept !== 'string' || kept.length < 43) && make) {
      const made = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
      await this.run(this.dialect.insertNew('meta', [this.dialect.key, 'value']), [AUTH_KEY, JSON.stringify(made)]);
      kept = await this.getMeta(AUTH_KEY);
    }
    return typeof kept === 'string' && kept.length >= 43 ? Buffer.from(kept, 'base64url') : null;
  }

  /**
   * Settles the site's key (ADR 0106, amended 2026-12-20). The key is the one
   * kept outside the database. Every secret sealed with a key from before
   * (the one in the database, or the file's when `UHLAKA_AUTH_KEY` takes its
   * place) is sealed again with it, and that key is kept among the earlier
   * ones, sealed, only for the backup codes made under it; the one in the
   * database is then deleted. A secret no key opens (the key was lost, or the
   * database came from elsewhere) cannot be checked: that person's two-factor
   * is turned off, as on a new installation (ADR 0105 d5), and it is said.
   * Running it again, or in two processes at once, changes nothing more.
   */
  protected async settleSiteKey(): Promise<{ key: Buffer; earlier: Buffer[] }> {
    if (!this.keyPlace) return { key: (await this.keyInDatabase(true)) as Buffer, earlier: [] };
    const key = await this.keyPlace.key();
    const inDatabase = await this.keyInDatabase(false);
    const before = [inDatabase, ...(await this.keyPlace.earlier())].filter((k): k is Buffer => !!k && !k.equals(key));
    // The earlier keys, sealed with whichever key was in use when they were kept.
    const sealedEarlier = await this.getMeta(AUTH_EARLIER);
    let earlier: Buffer[] = [];
    if (typeof sealedEarlier === 'string') {
      for (const opener of [key, ...before]) {
        const opened = tryOpen(drawnKey(opener, 'earlier'), AUTH_EARLIER, sealedEarlier);
        if (opened === null) continue;
        earlier = opened.split(' ').filter(Boolean).map((k) => Buffer.from(k, 'base64url'));
        break;
      }
    }
    const totp = drawnKey(key, 'totp');
    const lost: string[] = [];
    for (const row of await this.rows<Row>('SELECT id, secret FROM two_factor')) {
      const id = String(row.id);
      const kept = String(row.secret);
      // One kept as it was before 2026-12-18: sealed now.
      if (!isSealed(kept)) {
        await this.run('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(totp, id, kept), id, kept]);
        continue;
      }
      if (tryOpen(totp, id, kept) !== null) continue;
      let secret: string | null = null;
      for (const old of [...before, ...earlier]) {
        secret = tryOpen(drawnKey(old, 'totp'), id, kept);
        if (secret !== null) break;
      }
      if (secret !== null) await this.run('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(totp, id, secret), id, kept]);
      else lost.push(id);
    }
    const all = [...earlier];
    for (const old of before) if (!all.some((k) => k.equals(old))) all.push(old);
    // Kept again, sealed with the key in use, whenever a key from before was found.
    if (before.length) {
      await this.setMeta(AUTH_EARLIER, sealSecret(drawnKey(key, 'earlier'), AUTH_EARLIER, all.map((k) => k.toString('base64url')).join(' ')));
    }
    if (inDatabase) {
      await this.run(`DELETE FROM meta WHERE ${this.dialect.key} = ?`, [AUTH_KEY]);
      this.say(`The site's key for signing in was moved out of the database, to ${this.keyPlace.where}.`);
    }
    for (const id of lost) await this.deleteTwoFactor(id);
    if (lost.length) {
      this.say(
        `Two-factor sign-in was turned off for ${lost.length} ${lost.length === 1 ? 'person' : 'people'}: their codes were sealed with a key for signing in that is not ${this.keyPlace.where}. ` +
          'They sign in with their password and turn it on again.',
      );
    }
    return { key, earlier: all };
  }

  /** Makes the site's key settle now: the schema step that moves it out of the database (version 20). */
  async settleKeyForSigningIn(): Promise<void> {
    await this.siteKey();
  }

  /**
   * Writes the site's key back into the database, where a program from before
   * 2026-12-20 looks for it: what `uhlaka rollback` does before going back
   * past schema version 20. The next start of a newer program moves it out again.
   */
  async keyForOlderProgram(): Promise<void> {
    if (!this.keyPlace) return;
    const { key } = await this.siteKey();
    await this.setMeta(AUTH_KEY, key.toString('base64url'));
  }

  /** Turns it on with a secret the person's app has shown a right code for, and new backup codes. The secret is kept sealed. */
  async setTwoFactor(userId: string, secret: string, step: number, codes: string[], now = new Date()): Promise<void> {
    await this.deleteTwoFactor(userId);
    await this.run('INSERT INTO two_factor (id, secret, last_step, created_at) VALUES (?, ?, ?, ?)', [userId, sealSecret(await this.authKey('totp'), userId, secret), step, now.toISOString()]);
    await this.setBackupCodes(userId, codes);
  }

  /** Someone's secret, opened only to check a code, and the last step a code was taken for; null when it is off. */
  async twoFactor(userId: string): Promise<{ secret: string; lastStep: number } | null> {
    // The key first: settling it may seal the row again, or turn it off.
    const key = await this.authKey('totp');
    const row = await this.row<Row>('SELECT secret, last_step FROM two_factor WHERE id = ?', [userId]);
    if (!row) return null;
    const kept = String(row.secret);
    // One written by a program from before 2026-12-18 after the schema step: sealed now.
    if (!isSealed(kept)) await this.run('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(key, userId, kept), userId, kept]);
    return { secret: isSealed(kept) ? openSecret(key, userId, kept) : kept, lastStep: Number(row.last_step) };
  }

  /** Seals every secret kept as it was before 2026-12-18 (the schema step to version 19); how many. */
  async sealTwoFactorSecrets(): Promise<number> {
    const key = await this.authKey('totp');
    let sealed = 0;
    for (const row of await this.rows<Row>('SELECT id, secret FROM two_factor')) {
      const kept = String(row.secret);
      if (isSealed(kept)) continue;
      sealed += await this.changed('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(key, String(row.id), kept), String(row.id), kept]);
    }
    return sealed;
  }

  /** Takes a step's code once: false when that step, or a later one, was already used. The database's one answer, for two requests at once. */
  async useTwoFactorStep(userId: string, step: number): Promise<boolean> {
    return (await this.changed('UPDATE two_factor SET last_step = ? WHERE id = ? AND last_step < ?', [step, userId, step])) === 1;
  }

  /**
   * Takes a backup code once: whether it was one of theirs. Each of the
   * person's codes is compared in constant time, by its own version (1, the
   * SHA-256 of the codes made before 2026-12-18; 2, the HMAC under the site's
   * key), and the one that matched is deleted: the database's one answer, so
   * two requests with the same code do not both get in.
   */
  async useBackupCode(userId: string, typed: string): Promise<boolean> {
    const rows = await this.rows<Row>('SELECT hash, version FROM two_factor_codes WHERE user_id = ?', [userId]);
    const { key, earlier } = await this.siteKey();
    // A code made under a key from before is still taken, until used or replaced (ADR 0106, amended 2026-12-20).
    const keys = [key, ...earlier].map((k) => drawnKey(k, 'backup'));
    const found = matchBackupCode(rows.map((r) => ({ hash: String(r.hash), version: Number(r.version) })), typed, keys);
    return found !== '' && (await this.changed('DELETE FROM two_factor_codes WHERE hash = ? AND user_id = ?', [found, userId])) === 1;
  }

  /** Replaces someone's backup codes; only each one's HMAC under the site's key is kept. */
  async setBackupCodes(userId: string, codes: string[]): Promise<void> {
    const key = await this.authKey('backup');
    await this.run('DELETE FROM two_factor_codes WHERE user_id = ?', [userId]);
    for (const code of codes) await this.run('INSERT INTO two_factor_codes (hash, user_id, version) VALUES (?, ?, ?)', [backupMac(key, code), userId, BACKUP_VERSION]);
  }

  /** How many backup codes someone has left. */
  async backupCodesLeft(userId: string): Promise<number> {
    return (await this.rows('SELECT hash FROM two_factor_codes WHERE user_id = ?', [userId])).length;
  }

  /** Turns it off, with the backup codes. */
  async deleteTwoFactor(userId: string): Promise<void> {
    await this.run('DELETE FROM two_factor_codes WHERE user_id = ?', [userId]);
    await this.run('DELETE FROM two_factor WHERE id = ?', [userId]);
  }

  // Keys for the public API (ADR 0101 d2): each a person's, with what it may do. Only the hash of its secret is kept.

  /** A new key for someone: what it is, and the secret, shown once and never again. */
  async makeApiKey(userId: string, input: unknown, now = new Date()): Promise<{ key: ApiKey; secret: string }> {
    const user = await this.user(userId);
    if (!user?.active) throw new Error('no such person');
    const raw = isObject(input) ? input : {};
    const name = String(raw.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) throw new Error('a key has a name, to know it by later');
    const scopes = cleanScopes(raw.scopes);
    if (!scopes.length) throw new Error('a key may do at least one thing');
    // The activity log is the owner's (ADR 0108 d2): only the owner's keys may read it.
    if (scopes.includes('activity') && user.role !== 'owner') throw new Error('only the owner\'s keys may read the activity log');
    // The server's numbers (ADR 0110 d4) are the owner's too.
    if (scopes.includes('metrics') && user.role !== 'owner') throw new Error('only the owner\'s keys may read the server\'s numbers');
    // The log tells keys apart by their name (ADR 0108 d3): each of a person's keys has its own.
    if (await this.row('SELECT id FROM api_keys WHERE user_id = ? AND name = ?', [userId, name])) throw new Error('you have a key by that name already: give each its own, so the activity log tells them apart');
    if ((await this.rows('SELECT id FROM api_keys WHERE user_id = ?', [userId])).length >= API_KEYS_MAX) throw new Error(`a person has at most ${API_KEYS_MAX} keys; remove one first`);
    const id = Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString('base64url');
    const secret = newSecret();
    const review = raw.review === true;
    // An end date (ADR 0133 d4): none unless asked, then one of the lengths the admin offers.
    const days = Number(raw.days ?? 0);
    if (days && !(API_KEY_DAYS as readonly number[]).includes(days)) throw new Error(`a key runs for ${API_KEY_DAYS.join(', ')} days, or has no end`);
    const endsAt = days ? new Date(now.getTime() + days * 86_400_000).toISOString() : '';
    await this.run('INSERT INTO api_keys (id, hash, user_id, name, scopes, review, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, hashOf(secret), userId, name, scopes.join(' '), review ? 1 : 0, now.toISOString(), null]);
    if (endsAt) await this.run('INSERT INTO api_key_ends (id, ends_at) VALUES (?, ?)', [id, endsAt]);
    return { key: { id, userId, name, scopes, review, createdAt: now.toISOString(), usedAt: '', pausedAt: '', endsAt }, secret: `${API_KEY_PREFIX}${id}_${secret}` };
  }

  /** Someone's keys, or everyone's when no one is named; newest first. */
  async apiKeys(userId?: string): Promise<ApiKey[]> {
    const rows = await this.rows<Row>(
      `SELECT k.id, k.user_id, k.name, k.scopes, k.review, k.created_at, k.used_at, p.paused_at, e.ends_at FROM api_keys k LEFT JOIN api_key_paused p ON p.id = k.id LEFT JOIN api_key_ends e ON e.id = k.id${userId === undefined ? '' : ' WHERE k.user_id = ?'} ORDER BY k.created_at DESC, k.id`,
      userId === undefined ? [] : [userId],
    );
    return rows.map(apiKeyOf);
  }

  /** One key, whoever's it is; null when there is none. */
  async apiKey(id: string): Promise<ApiKey | null> {
    const row = await this.row<Row>('SELECT k.id, k.user_id, k.name, k.scopes, k.review, k.created_at, k.used_at, p.paused_at, e.ends_at FROM api_keys k LEFT JOIN api_key_paused p ON p.id = k.id LEFT JOIN api_key_ends e ON e.id = k.id WHERE k.id = ?', [id]);
    return row ? apiKeyOf(row) : null;
  }

  /** Pauses a key, or lets it work again (ADR 0108 d3). Nothing else of it changes. */
  async pauseApiKey(id: string, paused: boolean, now = new Date()): Promise<void> {
    await this.run('DELETE FROM api_key_paused WHERE id = ?', [id]);
    if (paused) await this.run('INSERT INTO api_key_paused (id, paused_at) VALUES (?, ?)', [id, now.toISOString()]);
  }

  /** Removes a key; only its person's when one is named. Whether there was one. */
  async deleteApiKey(id: string, userId?: string): Promise<boolean> {
    const gone = (await this.changed(`DELETE FROM api_keys WHERE id = ?${userId === undefined ? '' : ' AND user_id = ?'}`, userId === undefined ? [id] : [id, userId])) === 1;
    if (gone) {
      await this.run('DELETE FROM api_key_paused WHERE id = ?', [id]);
      await this.run('DELETE FROM api_key_ends WHERE id = ?', [id]);
    }
    return gone;
  }

  /** Who a key's secret acts as, with the key, while that person is still here. Its last use is kept to the minute. */
  async apiKeyUser(token: string, now = new Date()): Promise<{ user: User; key: ApiKey } | null> {
    const found = /^uhk_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/.exec(token);
    if (!found) return null;
    const [, id = '', secret = ''] = found;
    const row = await this.row<Row>('SELECT k.id, k.hash, k.user_id, k.name, k.scopes, k.review, k.created_at, k.used_at, p.paused_at, e.ends_at FROM api_keys k LEFT JOIN api_key_paused p ON p.id = k.id LEFT JOIN api_key_ends e ON e.id = k.id WHERE k.id = ?', [id]);
    if (!row) return null;
    const given = Buffer.from(hashOf(secret));
    const kept = Buffer.from(String(row.hash));
    if (given.length !== kept.length || !timingSafeEqual(given, kept)) return null;
    const user = await this.user(String(row.user_id));
    if (!user?.active) return null;
    // A paused key (ADR 0108 d3), or one past its end (ADR 0133 d4), is given back as it is, for the caller to refuse; its last use stays as it was.
    if (row.paused_at || keyEnded(apiKeyOf(row), now)) return { user, key: apiKeyOf(row) };
    const usedAt = row.used_at ? String(row.used_at) : '';
    if (!usedAt || now.getTime() - Date.parse(usedAt) > 60_000) await this.run('UPDATE api_keys SET used_at = ? WHERE id = ?', [now.toISOString(), id]);
    return { user, key: { ...apiKeyOf(row), usedAt: now.toISOString() } };
  }

  /** The sites whose pages may call the API from a browser (ADR 0101 d4). */
  async apiOrigins(): Promise<string[]> {
    return cleanOrigins(await this.getMeta(API_ORIGINS));
  }

  async setApiOrigins(input: unknown): Promise<string[]> {
    const origins = cleanOrigins(input);
    await this.setMeta(API_ORIGINS, origins);
    return origins;
  }

  /** How many calls a minute the public API takes (ADR 0140 d4): the owner's numbers, or the defaults. */
  async apiLimits(): Promise<ApiLimitNumbers> {
    return cleanLimits(await this.getMeta(API_LIMITS));
  }

  async setApiLimits(input: unknown): Promise<ApiLimitNumbers> {
    const limits = cleanLimits(input);
    await this.setMeta(API_LIMITS, limits);
    return limits;
  }

  /** The address of a front end of the site's own where a draft is previewed (ADR 0104 d3); '' for none. */
  async apiPreviewUrl(): Promise<string> {
    const kept = await this.getMeta(API_PREVIEW);
    return typeof kept === 'string' ? kept : '';
  }

  /** Refused, with why, when it is not one; '' clears it. */
  async setApiPreviewUrl(input: unknown): Promise<string> {
    const url = cleanPreviewUrl(input);
    await this.setMeta(API_PREVIEW, url);
    return url;
  }

  /** A link that works once, for a while. A new link of the same kind for the same person replaces the old one. */
  async makeLink(kind: LinkKind, userId: string, hours: number, now = new Date()): Promise<string> {
    const secret = newSecret();
    await this.run('DELETE FROM links WHERE kind = ? AND user_id = ?', [kind, userId]);
    await this.run('DELETE FROM links WHERE expires_at <= ?', [now.toISOString()]);
    await this.run('INSERT INTO links (id, kind, user_id, expires_at) VALUES (?, ?, ?, ?)', [hashOf(secret), kind, userId, new Date(now.getTime() + hours * 3_600_000).toISOString()]);
    return secret;
  }

  /**
   * A link whose secret was chosen elsewhere (the Cloudflare installer, ADR
   * 0116 d9), made only if it is not there yet: the others are left as they are.
   */
  async keepLink(kind: LinkKind, userId: string, secret: string, hours: number, now = new Date()): Promise<string> {
    const found = await this.row<Row>('SELECT expires_at FROM links WHERE id = ?', [hashOf(secret)]);
    if (!found) await this.run(this.dialect.insertNew('links', ['id', 'kind', 'user_id', 'expires_at']), [hashOf(secret), kind, userId, new Date(now.getTime() + hours * 3_600_000).toISOString()]);
    return secret;
  }

  /** What a link is for, while it works. `use` spends it. */
  async link(secret: string, use = false, now = new Date()): Promise<{ kind: LinkKind; user: User | null } | null> {
    if (!secret) return null;
    const row = await this.row<Row>('SELECT kind, user_id, expires_at FROM links WHERE id = ?', [hashOf(secret)]);
    if (!row || String(row.expires_at) <= now.toISOString()) return null;
    // Spent by whoever deletes it: of two requests with the same link, one gets nothing.
    if (use && (await this.changed('DELETE FROM links WHERE id = ?', [hashOf(secret)])) !== 1) return null;
    const kind = String(row.kind) as LinkKind;
    return { kind, user: kind === 'setup' ? null : await this.user(String(row.user_id)) };
  }
}
