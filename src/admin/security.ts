/** What each security check says (ADR 0133) and where it is fixed, for the Security screen and for "Ready to publish" (ADR 0162). */
import type { SecurityCheck } from './api.ts';
import { say, t } from './messages.ts';

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Where each check's fix is made; none for what is set on the server. */
export const SECURITY_GO: Partial<Record<SecurityCheck['id'], string>> = { secondFactor: 'me', people: 'people', sessions: 'me', keys: 'me', extensions: 'extensions', backups: 'backups' };

const n = (value: unknown): number => Number(value ?? 0) || 0;
const text = (value: unknown): string => String(value ?? '');
const s = t.security;

/** The sentences a check says, from what it found. */
export function securitySentences(c: SecurityCheck): string[] {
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
