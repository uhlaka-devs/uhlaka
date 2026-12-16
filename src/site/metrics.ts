/**
 * What an operator sees (ADR 0110 d4): the numbers this process counted since
 * it started, for `/_/metrics` in Prometheus's text format and for Settings →
 * Performance. Each process counts its own; a monitor adds them up, as
 * Prometheus does with every target it scrapes.
 *
 * Nothing here names a visitor, a page's address or a person: only kinds of
 * request, the extensions' own names, and sizes.
 */

/** The kinds of request counted apart. */
export const REQUEST_KINDS = ['page', 'visitor', 'extension', 'api', 'mcp', 'admin', 'operator'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** The bounds, in seconds, of the buckets a request's time falls in. */
export const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const;

/** What an address is, for the counts: never the address itself. */
export function requestKind(pathname: string): RequestKind {
  if (pathname === '/_/health' || pathname === '/_/metrics') return 'operator';
  if (pathname.startsWith('/_/x/')) return 'extension';
  if (pathname === '/api/mcp') return 'mcp';
  if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) return 'api';
  if (pathname.startsWith('/api/') || pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  if (pathname === '/_' || pathname.startsWith('/_/')) return 'visitor';
  return 'page';
}

const statusClass = (status: number): string => `${Math.floor(status / 100)}xx`;

interface Timed {
  /** How many fell in each bucket, then over the last one. */
  buckets: number[];
  sum: number;
  count: number;
}

const timed = (): Timed => ({ buckets: BUCKETS.map(() => 0).concat(0), sum: 0, count: 0 });

/** What the extensions did, by name (ADR 0110 d1–d3). */
export interface ExtensionCounts {
  /** Actions run and finished, kept or failed. */
  runs: number;
  /** Actions whose writes were kept together (d3). */
  kept: number;
  /** Actions whose writes were dropped together: it failed, stopped or did not answer. */
  dropped: number;
  /** Its process ended without being asked to, used too much memory, or did not answer in time (d2). */
  crashes: number;
  /** Calls refused because too many waited already (d1). */
  refused: number;
  /** Calls running now, at most EXTENSION_CALLS_AT_ONCE. */
  running: number;
  /** Calls waiting for one of those places now. */
  waiting: number;
}

/** The numbers, as Settings → Performance shows them. */
export interface MetricsSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  memory: { rss: number; heapUsed: number };
  requests: { kind: RequestKind; status: string; count: number }[];
  /** For each kind, how long its requests took: the average and the slowest bucket that holds 95 of 100. */
  times: { kind: RequestKind; count: number; averageMs: number; p95Ms: number | null }[];
  builds: { count: number; failed: number; lastMs: number | null; totalMs: number; drawn: number };
  cache: { hits: number; misses: number };
  extensions: Record<string, ExtensionCounts>;
}

/** What the database says of the work that waits: asked when the numbers are. */
export interface Waiting {
  /** Extensions' work queued once (ADR 0076 d4.3). */
  later: number;
  /** Mail not yet sent, and not given up on (ADR 0064 d5). */
  mail: number;
  /** Webhook deliveries waiting to be sent again (ADR 0102). */
  webhooks: number;
}

export class Metrics {
  readonly started = Date.now();
  private requests = new Map<string, number>();
  private times = new Map<RequestKind, Timed>();
  private builds = { count: 0, failed: 0, lastMs: null as number | null, totalMs: 0, drawn: 0 };
  private cache = { hits: 0, misses: 0 };
  private extensions = new Map<string, ExtensionCounts>();
  private limited = { address: 0, key: 0, writes: 0 };

  /** One request answered, of a kind, with a status, in so many milliseconds. */
  request(kind: RequestKind, status: number, ms: number): void {
    const key = `${kind}\n${statusClass(status)}`;
    this.requests.set(key, (this.requests.get(key) ?? 0) + 1);
    const t = this.times.get(kind) ?? timed();
    const seconds = ms / 1000;
    const at = BUCKETS.findIndex((bound) => seconds <= bound);
    (t.buckets[at === -1 ? BUCKETS.length : at] as number)++;
    t.sum += seconds;
    t.count++;
    this.times.set(kind, t);
  }

  /** A build of the published site (ADR 0099): how long, how many files it drew; or that it failed. */
  build(report: { ms: number; drawn: number } | null): void {
    if (!report) {
      this.builds.failed++;
      return;
    }
    this.builds.count++;
    this.builds.lastMs = report.ms;
    this.builds.totalMs += report.ms;
    this.builds.drawn += report.drawn;
  }

  /** A file of the published site, found in this process's memory or read from the database. */
  cached(hit: boolean): void {
    if (hit) this.cache.hits++;
    else this.cache.misses++;
  }

  /** A call of the public API refused for being over its count (ADR 0140 d5). */
  apiLimited(by: 'address' | 'key' | 'writes'): void {
    this.limited[by]++;
  }

  /** The counts of one extension, made when first asked for. */
  extension(name: string): ExtensionCounts {
    let found = this.extensions.get(name);
    if (!found) {
      found = { runs: 0, kept: 0, dropped: 0, crashes: 0, refused: 0, running: 0, waiting: 0 };
      this.extensions.set(name, found);
    }
    return found;
  }

  snapshot(now = Date.now()): MetricsSnapshot {
    const memory = process.memoryUsage();
    return {
      startedAt: new Date(this.started).toISOString(),
      uptimeSeconds: Math.round((now - this.started) / 1000),
      memory: { rss: memory.rss, heapUsed: memory.heapUsed },
      requests: [...this.requests].map(([key, count]) => {
        const [kind, status] = key.split('\n') as [RequestKind, string];
        return { kind, status, count };
      }),
      times: [...this.times].map(([kind, t]) => {
        // The first bucket that holds 95 of every 100: a bound, not an exact time, as Prometheus would say it.
        let seen = 0;
        const at = t.buckets.findIndex((n) => (seen += n) >= t.count * 0.95);
        const p95 = at >= 0 && at < BUCKETS.length ? (BUCKETS[at] as number) * 1000 : null;
        return { kind, count: t.count, averageMs: t.count ? Math.round((t.sum / t.count) * 10_000) / 10 : 0, p95Ms: p95 };
      }),
      builds: { ...this.builds },
      cache: { ...this.cache },
      extensions: Object.fromEntries([...this.extensions].map(([name, counts]) => [name, { ...counts }])),
    };
  }

  /** The numbers in Prometheus's text format (version 0.0.4), with what waits in the database. */
  prometheus(waiting: Waiting, now = Date.now()): string {
    const out: string[] = [];
    const head = (name: string, type: string, help: string): void => void out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    const label = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    const memory = process.memoryUsage();

    head('uhlaka_up_seconds', 'gauge', 'Seconds since this process started.');
    out.push(`uhlaka_up_seconds ${Math.round((now - this.started) / 1000)}`);
    head('uhlaka_memory_bytes', 'gauge', 'Memory this process holds.');
    out.push(`uhlaka_memory_bytes{kind="rss"} ${memory.rss}`, `uhlaka_memory_bytes{kind="heap"} ${memory.heapUsed}`);

    head('uhlaka_requests_total', 'counter', 'Requests answered, by kind and status class.');
    for (const [key, count] of this.requests) {
      const [kind, status] = key.split('\n');
      out.push(`uhlaka_requests_total{kind="${kind}",status="${status}"} ${count}`);
    }
    head('uhlaka_request_seconds', 'histogram', 'How long requests took to answer, by kind.');
    for (const [kind, t] of this.times) {
      let running = 0;
      BUCKETS.forEach((bound, i) => {
        running += t.buckets[i] as number;
        out.push(`uhlaka_request_seconds_bucket{kind="${kind}",le="${bound}"} ${running}`);
      });
      out.push(`uhlaka_request_seconds_bucket{kind="${kind}",le="+Inf"} ${t.count}`);
      out.push(`uhlaka_request_seconds_sum{kind="${kind}"} ${t.sum.toFixed(6)}`, `uhlaka_request_seconds_count{kind="${kind}"} ${t.count}`);
    }

    head('uhlaka_builds_total', 'counter', 'Builds of the published site this process made.');
    out.push(`uhlaka_builds_total ${this.builds.count}`);
    head('uhlaka_build_failures_total', 'counter', 'Builds of the published site that failed.');
    out.push(`uhlaka_build_failures_total ${this.builds.failed}`);
    head('uhlaka_build_seconds_total', 'counter', 'Seconds spent building the published site.');
    out.push(`uhlaka_build_seconds_total ${(this.builds.totalMs / 1000).toFixed(3)}`);
    head('uhlaka_build_last_seconds', 'gauge', 'How long the last build took.');
    out.push(`uhlaka_build_last_seconds ${((this.builds.lastMs ?? 0) / 1000).toFixed(3)}`);
    head('uhlaka_build_files_drawn_total', 'counter', 'Files of the site drawn by builds.');
    out.push(`uhlaka_build_files_drawn_total ${this.builds.drawn}`);

    head('uhlaka_cache_total', 'counter', 'Files of the published site read from memory (hit) or from the database (miss).');
    out.push(`uhlaka_cache_total{result="hit"} ${this.cache.hits}`, `uhlaka_cache_total{result="miss"} ${this.cache.misses}`);

    head('uhlaka_queue_waiting', 'gauge', 'Work waiting in the database, by queue.');
    out.push(`uhlaka_queue_waiting{queue="later"} ${waiting.later}`, `uhlaka_queue_waiting{queue="mail"} ${waiting.mail}`, `uhlaka_queue_waiting{queue="webhooks"} ${waiting.webhooks}`);

    head('uhlaka_api_limited_total', 'counter', 'Calls of the public API refused for being over their count, by what was counted.');
    out.push(`uhlaka_api_limited_total{by="address"} ${this.limited.address}`, `uhlaka_api_limited_total{by="key"} ${this.limited.key}`, `uhlaka_api_limited_total{by="writes"} ${this.limited.writes}`);

    const each = (name: string, type: string, help: string, pick: (c: ExtensionCounts) => number): void => {
      head(name, type, help);
      for (const [extension, counts] of this.extensions) out.push(`${name}{extension="${label(extension)}"} ${pick(counts)}`);
    };
    each('uhlaka_extension_runs_total', 'counter', 'Actions of an extension that ran.', (c) => c.runs);
    each('uhlaka_extension_kept_total', 'counter', 'Actions whose writes were kept together.', (c) => c.kept);
    each('uhlaka_extension_dropped_total', 'counter', 'Actions whose writes were dropped together.', (c) => c.dropped);
    each('uhlaka_extension_crashes_total', 'counter', 'Times an extension stopped by itself, used too much memory or did not answer.', (c) => c.crashes);
    each('uhlaka_extension_refused_total', 'counter', 'Calls refused because too many waited.', (c) => c.refused);
    each('uhlaka_extension_running', 'gauge', 'Calls of an extension running now.', (c) => c.running);
    each('uhlaka_extension_waiting', 'gauge', 'Calls of an extension waiting for a place now.', (c) => c.waiting);
    return `${out.join('\n')}\n`;
  }
}

/** This process's numbers. */
export const METRICS = new Metrics();

/** Answers a request and counts it. */
export async function counted(request: Request, answer: () => Promise<Response>, metrics: Metrics = METRICS): Promise<Response> {
  const began = performance.now();
  let status = 500;
  try {
    const response = await answer();
    status = response.status;
    return response;
  } finally {
    metrics.request(requestKind(new URL(request.url).pathname), status, performance.now() - began);
  }
}
