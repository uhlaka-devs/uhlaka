/**
 * The site's clock (ADR 0037 d2, ADR 0039): what has to happen at a time
 * without anyone asking. It publishes what was set for later, forgets
 * messages kept long enough, draws the site again when its day changes and a
 * list keeps entries by "today" (ADR 0109 d3, amended), and runs the
 * extensions' jobs that are due (ADR 0041). The editor and the runtime each run one; a publication or a job is
 * claimed before it is done, so it happens once.
 */
import { listsNameToday, siteToday } from './export.ts';
import type { Store } from './store.ts';

/** How often the clock looks: a publication set for 10:00 is on the site within this. */
export const TICK_MS = 30_000;

export interface Clock {
  /** One look, now: what it published. */
  tick: () => Promise<string[]>;
  stop: () => void;
  /** How the clock is (ADR 0110 d5): whether it runs, when it last looked, and whether that look went well. */
  state: () => ClockState;
}

export interface ClockState {
  running: boolean;
  every: number;
  /** When this process last looked, in milliseconds since 1970; null before the first look. */
  lastAt: number | null;
  ok: boolean;
  startedAt: number;
}

export function startClock(
  store: Store,
  options: {
    every?: number;
    log?: (line: string) => void;
    now?: () => Date;
    run?: boolean;
    jobs?: (now: Date) => Promise<unknown>;
    /** Takes the tick for this process, where several share one site (ADR 0044 d4): one looks, the others wait for the next. */
    claim?: (key: string, ms: number) => Promise<boolean>;
  } = {},
): Clock {
  const log = options.log ?? ((line: string) => console.log(line));
  let busy = false;
  const startedAt = Date.now();
  let lastAt: number | null = null;
  let ok = true;
  const tick = async (): Promise<string[]> => {
    if (busy) return [];
    busy = true;
    try {
      const now = options.now?.() ?? new Date();
      const every = options.every ?? TICK_MS;
      // Looked, even when another process takes this tick: the clock is alive.
      lastAt = Date.now();
      if (options.claim && !(await options.claim(`clock:${Math.floor(now.getTime() / every)}`, every))) return [];
      const done = await store.publishDue(now);
      const said = done.map((d) => (d.kind === 'page' ? `/${d.slug}${d.slug ? '/' : ''}` : `${d.kind}/${d.slug}`));
      if (said.length) log(`Published as set: ${said.join(', ')}`);
      await store.forgetOldMessages();
      await store.forgetOldTrash(now);
      await store.forgetOldProposals(now);
      await newDay(store, now, log);
      await options.jobs?.(now);
      ok = true;
      return said;
    } catch (error) {
      ok = false;
      log(`The clock could not publish: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    } finally {
      busy = false;
    }
  };
  const timer = options.run === false ? null : setInterval(() => void tick(), options.every ?? TICK_MS);
  return {
    tick,
    stop: () => timer && clearInterval(timer),
    state: () => ({ running: timer !== null, every: options.every ?? TICK_MS, lastAt, ok, startedAt }),
  };
}

/**
 * When the site's day has changed since the clock last looked, and anything
 * published keeps a list by "today" (ADR 0109 d3, amended), says the site has
 * changed, so the pages with such a list are drawn again; the others keep
 * their inputs and are not. Whether it changed is looked at once a day.
 */
export async function newDay(store: Store, now: Date, log: (line: string) => void = () => {}): Promise<boolean> {
  const day = await siteToday(store, now.getTime());
  const last = await store.listsDay();
  if (last === day) return false;
  await store.setListsDay(day);
  if (!last || !(await listsNameToday(store))) return false;
  await store.touch();
  log(`A new day, ${day}: the lists kept by "today" are drawn again`);
  return true;
}
