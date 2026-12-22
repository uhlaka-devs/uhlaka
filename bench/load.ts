/**
 * Visitors asking a served site for its pages at once, from a process of its
 * own so that asking does not take the server's time (ADR 0111 d2).
 *
 *   bun bench/load.ts <address> <entries> [requests] [at-once]
 *
 * Asks for the home page, the blog and articles picked across the whole site,
 * `at-once` requests at a time, and prints how long each took, as JSON.
 */
export {};

const [base, entriesArg, requestsArg, atOnceArg] = process.argv.slice(2);
if (!base || !entriesArg) {
  console.error('usage: bun bench/load.ts <address> <entries> [requests] [at-once]');
  process.exit(2);
}
const entries = Number(entriesArg);
const requests = Number(requestsArg ?? 5000);
const atOnce = Number(atOnceArg ?? 32);

/** The address of request `i`: one in ten the home page, one in ten the blog, the rest articles. */
const pathOf = (i: number): string => (i % 10 === 0 ? '/' : i % 10 === 1 ? '/blog/' : `/blog/entry-${(i * 7919) % entries}/`);

const times: number[] = [];
let next = 0;
let failed = 0;
const worker = async (): Promise<void> => {
  while (next < requests) {
    const i = next++;
    const start = performance.now();
    // Asked as a browser asks, gzip taken, but not unpacked here: a visitor's own machine does that, not the server's.
    const response = await fetch(`${base}${pathOf(i)}`, { headers: { 'accept-encoding': 'gzip' }, decompress: false });
    await response.arrayBuffer();
    times.push(performance.now() - start);
    if (!response.ok) failed++;
  }
};
// A first round so that the connections are open before anything is timed.
await Promise.all(Array.from({ length: atOnce }, (_, i) => fetch(`${base}${pathOf(i)}`).then((r) => r.arrayBuffer())));
const start = performance.now();
await Promise.all(Array.from({ length: atOnce }, worker));
const seconds = (performance.now() - start) / 1000;
console.log(JSON.stringify({ requests, atOnce, failed, seconds, times }));
