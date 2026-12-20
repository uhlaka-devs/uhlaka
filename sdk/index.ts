/**
 * Uhlaka's SDK for extensions (ADR 0095), under the MIT licence (ADR 0020):
 * the type of the host an extension's actions are given, and a host kept in
 * memory for its tests. An extension imports this and nothing of the program,
 * so that it can be built and tested anywhere, under any licence.
 *
 * The SDK imports only itself; `test/gates.test.ts` holds it to that.
 */
export type { ExtensionHost, InvoiceSent, Member, OrderLineAsked, TraitEntry } from './host.ts';
export { parsePriceRules, priceOn, ruleHolds, type PriceRule, PRICE_RULES_MAX } from './prices.ts';
export { type Answer, type Reply, testHost, type TestHostOptions } from './test-host.ts';
