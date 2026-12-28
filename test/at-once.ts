/**
 * Runs an action several times together, as two buyers or two staff pressing
 * at the same moment (the audit of 2026-12-24, code quality item 4): every
 * call is started before any is awaited. For everything that costs money,
 * one test with this is worth more than further coverage, since a test that
 * sends one request at a time never meets the second.
 */
export const atOnce = <T>(times: number, action: (i: number) => Promise<T>): Promise<T[]> => Promise.all(Array.from({ length: times }, (_, i) => action(i)));
