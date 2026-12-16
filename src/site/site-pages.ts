/**
 * The pages of the site the program draws itself (ADR 0089 d5): the cart,
 * checkout, an order and My account. The owner designs each in Design →
 * Templates → Pages of the site, as a page of blocks around its own part; the
 * builder shows that part as an example, drawn by the same functions the shop
 * and the accounts draw it with, so the owner sees what a buyer will.
 */
import { type Closed, moneyText, normalizeShopSettings, type SitePage } from '../core/index.ts';
import { momentText, wordsFor } from '../blocks/words.ts';
import { escape } from './framed.ts';

/** What each page is called in a language: the heading its own part starts with. */
export function sitePageTitle(id: SitePage, language: string): string {
  const said = wordsFor(language);
  return { cart: said.cart, checkout: said.checkout, order: said.order.replace('{number}', '1001'), account: said.account, closed: said.closedSoon }[id];
}

/**
 * The own part of the closed page (ADR 0139 d2): the site's name, the
 * heading, one line, and when it opens, said in the zone it was chosen in.
 * The same for the builder's example and for visitors.
 */
export function closedOwn(closed: Closed, language: string, name: string): string {
  const said = wordsFor(language);
  const soon = closed.how === 'soon';
  const when = closed.until ? momentText(closed.until.at, closed.until.zone, language) : '';
  return (
    (name ? `<p class="eyebrow">${escape(name)}</p>` : '') +
    `<h1>${escape(soon ? said.closedSoon : said.closedMaintenance)}</h1>` +
    `<p class="lead">${escape(soon ? said.closedSoonLine : said.closedMaintenanceLine)}</p>` +
    (when ? `<p><time datetime="${escape(closed.until?.at ?? '')}">${escape((soon ? said.closedOpens : said.closedBack).replace('{when}', when))}</time></p>` : '')
  );
}

/** The example of a page's own part the builder shows: its heading and what it holds, for an example order. */
export async function ownExample(id: SitePage, language: string, currency: string, shopSettings: unknown, closed?: { closed: Closed | null; name: string }): Promise<string> {
  if (id === 'closed') return closedOwn(closed?.closed ?? { how: 'soon' }, language, closed?.name ?? '');
  // Only the functions that draw; nothing of the shop is opened for it (ADR 0060 d3).
  const { checkoutForm, linesPart, orderPart, totalsPart } = await import('../parts/shop/pages.ts');
  const said = wordsFor(language);
  const money = (n: number): string => moneyText(n, currency, language);
  const lines = [
    { product: 'example/one', variant: '', name: said.exampleProduct, sku: '', price: 4900, quantity: 2, rate: 0, href: '#' },
    { product: 'example/two', variant: '', name: said.exampleProductOther, sku: '', price: 2500, quantity: 1, rate: 0, href: '#' },
  ];
  const totals = { subtotal: 12300, shipping: 1500, total: 13800, vat: [] as [number, number][] };
  const heading = `<h1>${escape(sitePageTitle(id, language))}</h1>`;
  if (id === 'cart') return heading + linesPart(said, lines, money) + totalsPart(said, { ...totals, shipping: 0, total: totals.subtotal }, money, null, true) + `<p><span class="button">${escape(said.cartToCheckout)}</span></p>`;
  if (id === 'checkout') {
    const settings = normalizeShopSettings(shopSettings);
    // Shown, never sent: the form is drawn as what it holds.
    const form = checkoutForm(said, settings, { action: '#', typed: {}, bad: new Set(), methods: settings.shipping, money, subtotal: totals.subtotal, total: totals.total, payments: [] });
    return heading + form.replace(/<form\b[^>]*>/, '<div class="form checkout">').replace(/<\/form>$/, '</div>');
  }
  if (id === 'order') {
    const at = new Date().toISOString();
    const buyer = { name: said.exampleBuyer, email: 'ana@example.com', phone: '0700 000 000', street: said.exampleStreet, town: said.exampleTown, county: '', postcode: '', company: null };
    return (
      heading +
      orderPart(
        said,
        {
          id: 'example',
          number: 1001,
          secret: 'example',
          state: 'sent',
          email: buyer.email,
          visitorId: '',
          language,
          total: totals.total,
          createdAt: at,
          updatedAt: at,
          data: { buyer, lines, shipping: { id: 'example', name: said.exampleShipping, price: totals.shipping, pickup: '' }, payment: 'cod', transfer: null, totals, vat: true, currency, note: '', tracking: '', history: [] },
        },
        money,
      )
    );
  }
  return (
    heading +
    `<p class="lead">${escape(said.accountHello.replace('{name}', said.exampleBuyer))}</p>` +
    `<h2>${escape(said.myOrders)}</h2><ul><li><a href="#">${escape(said.order.replace('{number}', '1001'))}</a> · ${escape(money(totals.total))}</li></ul>` +
    `<h2>${escape(said.accountChangePassword)}</h2><p>…</p>` +
    `<p><span class="button">${escape(said.accountSignOut)}</span></p>`
  );
}
