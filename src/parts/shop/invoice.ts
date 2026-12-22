/**
 * An invoice made by the site itself (ADR 0122): its data, taken from the
 * order as it was paid and the seller as they are now, and its file in the
 * European standard, EN 16931 written as UBL 2.1 with the Peppol BIS Billing
 * 3.0 rules. A credit note (d4) is the same data for an order refunded, naming
 * the invoice it cancels.
 *
 * Prices in the shop include VAT (ADR 0065 d5). The VAT of each rate is the
 * one the buyer was shown (the order's totals); the amounts without VAT are
 * found from it, and what rounding leaves over is put where it changes no
 * price: the discount, or the delivery, or the last line of that rate.
 */
import { type Seller, vatIn } from '../../core/index.ts';
import type { Order } from './pages.ts';

export type InvoiceDocKind = 'invoice' | 'credit';

/** A line as the invoice says it: the price with VAT, the line without it. */
export interface InvoiceLine {
  name: string;
  sku: string;
  quantity: number;
  /** One, with VAT, in the smallest unit. */
  price: number;
  rate: number;
  /** The line without VAT, in the smallest unit. */
  net: number;
  /** UN/ECE Recommendation 20: `H87` a piece, `C62` one (delivery). */
  unit: 'H87' | 'C62';
}

/** The VAT of one rate: its category (EN 16931 UNCL5305), what it is charged on, and how much. */
export interface InvoiceVat {
  rate: number;
  /**
   * `S` standard, `Z` zero rate, `O` not subject to VAT; for a business of
   * another member state (ADR 0134 d6), `K` an intra-Community supply of
   * goods, `AE` reverse charge for what is not sent.
   */
  category: 'S' | 'Z' | 'O' | 'K' | 'AE';
  taxable: number;
  amount: number;
}

/** An invoice, as it was made: never changed after (ADR 0122 d4). */
export interface InvoiceDoc {
  kind: InvoiceDocKind;
  /** As printed: `UH-0001`. */
  number: string;
  series: string;
  seq: number;
  /** `YYYY-MM-DD`. */
  issued: string;
  due: string;
  /** The invoice a credit note cancels. */
  of?: { number: string; issued: string };
  order: { id: string; number: number; secret: string };
  language: string;
  currency: string;
  seller: Omit<Seller, 'series' | 'creditSeries' | 'next' | 'digits' | 'dueDays'>;
  buyer: { name: string; email: string; phone: string; street: string; town: string; county: string; postcode: string; country: string; company: { name: string; taxCode: string; registration: string } | null };
  lines: InvoiceLine[];
  /** What a coupon took off, by rate: with VAT and without. */
  discount: { code: string; byRate: { rate: number; gross: number; net: number }[] } | null;
  vat: InvoiceVat[];
  totals: { net: number; discount: number; taxable: number; vat: number; total: number; paid: number; due: number };
  /** VAT was charged on the order. */
  charged: boolean;
  /** `transfer`, `cod`, or a way an extension offers; its words. */
  payment: { id: string; name: string };
  footer: string;
  /**
   * VAT charged other than at home (ADR 0134 d6): at the buyer's country's
   * rates under OSS, or none for a business of another member state, whose
   * VAT number is said. Absent: at home.
   */
  tax?: { rule: 'oss' | 'reverse'; country: string; number: string };
  /**
   * An invoice in a currency other than the seller's (ADR 0134 d6): the
   * seller's currency, the rate (how much of it one unit of the invoice's
   * currency is), whose rate and of which day, and the VAT total in it, as
   * Romanian law and EN 16931 (BT-6, BT-111) ask.
   */
  taxCurrency?: { code: string; rate: number; source: 'ecb' | 'bnr' | 'shop'; day: string; vat: number };
}

/** The category of a rate on an invoice (ADR 0134 d6): what a zero rate is depends on why nothing is charged. */
export function categoryOf(doc: Pick<InvoiceDoc, 'charged' | 'tax'> & { goods: boolean }, rate: number): InvoiceVat['category'] {
  if (!doc.charged) return 'O';
  if (rate > 0) return 'S';
  if (doc.tax?.rule === 'reverse') return doc.goods ? 'K' : 'AE';
  return 'Z';
}

/** A day as an invoice says it, in the site's clock: UTC. */
const day = (at: Date): string => at.toISOString().slice(0, 10);

/** Without VAT, from with it, at a rate. */
const netOf = (gross: number, rate: number): number => gross - vatIn(gross, rate);

/**
 * The invoice of an order. `paid` says whether the money is in (an order paid
 * on delivery is invoiced when it is sent, and paid when it is completed).
 */
export function invoiceDoc(
  order: Order,
  seller: Seller,
  made: {
    kind: InvoiceDocKind;
    series: string;
    seq: number;
    number: string;
    at: Date;
    paid: boolean;
    paymentName: string;
    of?: { number: string; issued: string };
    fallbackCountry: string;
    /** The seller's currency and its rate, when the order is in another (ADR 0134 d6). */
    exchange?: { code: string; rate: number; source: 'ecb' | 'bnr' | 'shop'; day: string };
  },
): InvoiceDoc {
  const data = order.data;
  const charged = data.vat;
  // Sold to a business of another member state (ADR 0134 d6): goods sent are an intra-Community supply, the rest reverse charge.
  const goods = data.lines.some((l) => l.delivered !== false);
  const shippingRate = !charged ? 0 : (data.shipping.rate ?? data.totals.vat[0]?.[0] ?? 0);
  const lines: InvoiceLine[] = data.lines.map((l) => {
    const rate = charged ? l.rate : 0;
    return { name: l.detail ? `${l.name} (${l.detail})` : l.name, sku: l.sku, quantity: l.quantity, price: l.price, rate, net: netOf(l.price * l.quantity, rate), unit: 'H87' };
  });
  if (data.shipping.price > 0) lines.push({ name: data.shipping.name, sku: '', quantity: 1, price: data.shipping.price, rate: shippingRate, net: netOf(data.shipping.price, shippingRate), unit: 'C62' });
  // The discount, shared between the rates as the shop shares it (totalsOf): in the order the rates first appear, the last taking what is left.
  const discountGross = data.totals.discount ?? 0;
  const byRate: { rate: number; gross: number; net: number }[] = [];
  if (discountGross > 0) {
    const gross = new Map<number, number>();
    // A deposit deducted (ADR 0154 d10), a line of quantity -1, takes no share of the coupon.
    const bought = data.lines.filter((l) => l.quantity > 0);
    for (const l of bought) gross.set(charged ? l.rate : 0, (gross.get(charged ? l.rate : 0) ?? 0) + l.price * l.quantity);
    const whole = bought.reduce((n, l) => n + l.price * l.quantity, 0);
    const rates = [...gross.keys()];
    let left = discountGross;
    rates.forEach((rate, i) => {
      const share = i === rates.length - 1 ? left : Math.round((discountGross * (gross.get(rate) ?? 0)) / whole);
      left -= share;
      if (share) byRate.push({ rate, gross: share, net: netOf(share, rate) });
    });
  }
  // Each rate's VAT is the one the buyer saw; the lines and the discount without VAT are made to add up to it.
  const rates = [...new Set([...lines.map((l) => l.rate), ...byRate.map((d) => d.rate)])];
  const vat: InvoiceVat[] = [];
  for (const rate of rates) {
    const own = lines.filter((l) => l.rate === rate);
    const off = byRate.find((d) => d.rate === rate);
    const gross = own.reduce((n, l) => n + l.price * l.quantity, 0) - (off?.gross ?? 0);
    const shown = charged ? data.totals.vat.find(([r]) => r === rate)?.[1] : 0;
    const amount = shown ?? vatIn(gross, rate);
    const taxable = gross - amount;
    const left = taxable - (own.reduce((n, l) => n + l.net, 0) - (off?.net ?? 0));
    if (left) {
      if (off) off.net -= left;
      else {
        const target = own.find((l) => l.unit === 'C62') ?? own.at(-1);
        if (target) target.net += left;
      }
    }
    vat.push({ rate, category: categoryOf({ charged, tax: data.tax ? { rule: data.tax.rule, country: data.tax.country, number: data.tax.number ?? '' } : undefined, goods }, rate), taxable, amount });
  }
  const net = lines.reduce((n, l) => n + l.net, 0);
  const discount = byRate.reduce((n, d) => n + d.net, 0);
  const vatTotal = vat.reduce((n, v) => n + v.amount, 0);
  const total = net - discount + vatTotal;
  // A credit note pays nothing back by itself: what it says is owed to the buyer.
  // A gift card that paid part of it (ADR 0135 d2) is a payment already made (BT-113), never a discount.
  const paid = made.kind !== 'invoice' ? 0 : made.paid ? total : Math.min(total, data.totals.card?.amount ?? 0);
  const issued = day(made.at);
  const due = day(new Date(made.at.getTime() + (made.paid || made.kind === 'credit' || paid >= total ? 0 : seller.dueDays) * 86_400_000));
  const b = data.buyer;
  const { series: _s, creditSeries: _c, next: _n, digits: _d, dueDays: _u, ...who } = seller;
  return {
    kind: made.kind,
    number: made.number,
    series: made.series,
    seq: made.seq,
    issued,
    due,
    ...(made.of ? { of: made.of } : {}),
    order: { id: order.id, number: order.number, secret: order.secret },
    language: order.language,
    currency: data.currency,
    seller: who,
    buyer: { name: b.name, email: b.email || order.email, phone: b.phone, street: b.street, town: b.town, county: b.county, postcode: b.postcode, country: b.country || made.fallbackCountry, company: b.company },
    lines,
    discount: byRate.length ? { code: data.totals.coupon ?? '', byRate } : null,
    vat,
    totals: { net, discount, taxable: net - discount, vat: vatTotal, total, paid, due: total - paid },
    charged,
    payment: { id: data.payment, name: made.paymentName },
    footer: seller.footer,
    ...(charged && data.tax ? { tax: { rule: data.tax.rule, country: data.tax.country, number: data.tax.number ?? '' } } : {}),
    ...(made.exchange && made.exchange.code !== data.currency ? { taxCurrency: { ...made.exchange, vat: Math.round(vatTotal * made.exchange.rate) } } : {}),
  };
}

const xml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const amount = (minor: number): string => (minor / 100).toFixed(2);
const percent = (rate: number): string => String(Math.round(rate * 100) / 100);
/** A price without VAT for one, to as many decimals as it takes for the quantity to give the line back. */
const unitNet = (line: InvoiceLine): string => {
  for (let digits = 2; digits <= 6; digits++) {
    const price = Number((line.net / 100 / line.quantity).toFixed(digits));
    if (Math.round(price * line.quantity * 100) === line.net) return price.toFixed(digits);
  }
  return (line.net / 100 / line.quantity).toFixed(6);
};

/** The UNCL4461 code of a way to pay. */
function meansCode(doc: InvoiceDoc): string {
  if (doc.payment.id === 'transfer') return '30';
  if (doc.payment.id === 'cod') return '10';
  if (doc.payment.id.includes(':')) return '48';
  return 'ZZZ';
}

/**
 * The invoice in the European standard (ADR 0122 d2): UBL 2.1, EN 16931,
 * Peppol BIS Billing 3.0. A credit note is a `CreditNote` (type 381) naming
 * the invoice it cancels, its amounts as positive as the invoice's.
 */
export function ublOf(doc: InvoiceDoc): string {
  const credit = doc.kind === 'credit';
  const root = credit ? 'CreditNote' : 'Invoice';
  const cur = xml(doc.currency);
  const money = (tag: string, minor: number): string => `<cbc:${tag} currencyID="${cur}">${amount(minor)}</cbc:${tag}>`;
  const notSubject = !doc.charged;
  // The reason for "not subject to VAT" goes in the breakdown only (BR-O-10), not on each line.
  // Why nothing is charged, said in the breakdown only (BR-O-10, BR-AE-10, BR-IC-10).
  const REASONS: Partial<Record<InvoiceVat['category'], [string, string]>> = {
    O: ['VATEX-EU-O', 'Not subject to VAT'],
    AE: ['VATEX-EU-AE', 'Reverse charge'],
    K: ['VATEX-EU-IC', 'Intra-Community supply'],
  };
  const category = (rate: number, c: InvoiceVat['category'], reason = false): string => {
    const why = reason ? REASONS[c] : undefined;
    return `<cbc:ID>${c}</cbc:ID>${c === 'O' ? '' : `<cbc:Percent>${percent(rate)}</cbc:Percent>`}${why ? `<cbc:TaxExemptionReasonCode>${why[0]}</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>${why[1]}</cbc:TaxExemptionReason>` : ''}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`;
  };
  const kinds = new Map(doc.vat.map((v) => [v.rate, v.category]));
  const categoryOf = (rate: number): InvoiceVat['category'] => kinds.get(rate) ?? (notSubject ? 'O' : rate > 0 ? 'S' : 'Z');
  const address = (street: string, town: string, postcode: string, region: string, country: string): string =>
    '<cac:PostalAddress>' +
    (street ? `<cbc:StreetName>${xml(street)}</cbc:StreetName>` : '') +
    (town ? `<cbc:CityName>${xml(town)}</cbc:CityName>` : '') +
    (postcode ? `<cbc:PostalZone>${xml(postcode)}</cbc:PostalZone>` : '') +
    (region ? `<cbc:CountrySubentity>${xml(region)}</cbc:CountrySubentity>` : '') +
    `<cac:Country><cbc:IdentificationCode>${xml(country)}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>`;
  const s = doc.seller;
  const b = doc.buyer;
  const buyerName = b.company?.name || b.name;
  const buyerVat = doc.tax?.number || (!notSubject && b.company?.taxCode && /^[A-Z]{2}/i.test(b.company.taxCode) ? b.company.taxCode.toUpperCase().replace(/\s+/g, '') : '');
  const seller =
    '<cac:AccountingSupplierParty><cac:Party>' +
    `<cbc:EndpointID schemeID="EM">${xml(s.email)}</cbc:EndpointID>` +
    `<cac:PartyName><cbc:Name>${xml(s.name)}</cbc:Name></cac:PartyName>` +
    address(s.street, s.town, s.postcode, s.region, s.country) +
    (!notSubject && s.vatId ? `<cac:PartyTaxScheme><cbc:CompanyID>${xml(s.vatId)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : '') +
    `<cac:PartyLegalEntity><cbc:RegistrationName>${xml(s.name)}</cbc:RegistrationName>${s.registration ? `<cbc:CompanyID>${xml(s.registration)}</cbc:CompanyID>` : ''}</cac:PartyLegalEntity>` +
    (s.phone || s.email ? `<cac:Contact>${s.phone ? `<cbc:Telephone>${xml(s.phone)}</cbc:Telephone>` : ''}${s.email ? `<cbc:ElectronicMail>${xml(s.email)}</cbc:ElectronicMail>` : ''}</cac:Contact>` : '') +
    '</cac:Party></cac:AccountingSupplierParty>';
  const buyer =
    '<cac:AccountingCustomerParty><cac:Party>' +
    (b.email ? `<cbc:EndpointID schemeID="EM">${xml(b.email)}</cbc:EndpointID>` : '') +
    `<cac:PartyName><cbc:Name>${xml(buyerName)}</cbc:Name></cac:PartyName>` +
    address(b.street, b.town, b.postcode, b.county, b.country) +
    (buyerVat ? `<cac:PartyTaxScheme><cbc:CompanyID>${xml(buyerVat)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : '') +
    `<cac:PartyLegalEntity><cbc:RegistrationName>${xml(buyerName)}</cbc:RegistrationName>${b.company?.taxCode && !buyerVat ? `<cbc:CompanyID>${xml(b.company.taxCode)}</cbc:CompanyID>` : ''}</cac:PartyLegalEntity>` +
    (b.phone || b.email ? `<cac:Contact><cbc:Name>${xml(b.name)}</cbc:Name>${b.phone ? `<cbc:Telephone>${xml(b.phone)}</cbc:Telephone>` : ''}${b.email ? `<cbc:ElectronicMail>${xml(b.email)}</cbc:ElectronicMail>` : ''}</cac:Contact>` : '') +
    '</cac:Party></cac:AccountingCustomerParty>';
  // An intra-Community supply says where and when the goods went (BR-IC-11, BR-IC-12).
  const delivery = doc.vat.some((v) => v.category === 'K')
    ? `<cac:Delivery><cbc:ActualDeliveryDate>${doc.issued}</cbc:ActualDeliveryDate><cac:DeliveryLocation><cac:Address><cac:Country><cbc:IdentificationCode>${xml(doc.tax?.country || b.country)}</cbc:IdentificationCode></cac:Country></cac:Address></cac:DeliveryLocation></cac:Delivery>`
    : '';
  const code = meansCode(doc);
  const means =
    `<cac:PaymentMeans><cbc:PaymentMeansCode${doc.payment.name ? ` name="${xml(doc.payment.name)}"` : ''}>${code === '30' && !s.iban ? 'ZZZ' : code}</cbc:PaymentMeansCode><cbc:PaymentID>${xml(doc.number)}</cbc:PaymentID>` +
    (code === '30' && s.iban ? `<cac:PayeeFinancialAccount><cbc:ID>${xml(s.iban)}</cbc:ID>${s.bank ? `<cbc:Name>${xml(s.bank)}</cbc:Name>` : ''}</cac:PayeeFinancialAccount>` : '') +
    '</cac:PaymentMeans>';
  const allowances = (doc.discount?.byRate ?? [])
    .map((d) => `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReasonCode>95</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>${xml(doc.discount?.code ? `Coupon ${doc.discount.code}` : 'Discount')}</cbc:AllowanceChargeReason>${money('Amount', d.net)}<cac:TaxCategory>${category(d.rate, categoryOf(d.rate))}</cac:TaxCategory></cac:AllowanceCharge>`)
    .join('');
  const taxes =
    `<cac:TaxTotal>${money('TaxAmount', doc.totals.vat)}` +
    doc.vat.map((v) => `<cac:TaxSubtotal>${money('TaxableAmount', v.taxable)}${money('TaxAmount', v.amount)}<cac:TaxCategory>${category(v.rate, v.category, true)}</cac:TaxCategory></cac:TaxSubtotal>`).join('') +
    '</cac:TaxTotal>' +
    // The VAT total in the seller's currency (BT-111): a second total, with no breakdown (BR-53).
    (doc.taxCurrency ? `<cac:TaxTotal><cbc:TaxAmount currencyID="${xml(doc.taxCurrency.code)}">${amount(doc.taxCurrency.vat)}</cbc:TaxAmount></cac:TaxTotal>` : '');
  const totals =
    '<cac:LegalMonetaryTotal>' +
    money('LineExtensionAmount', doc.totals.net) +
    money('TaxExclusiveAmount', doc.totals.taxable) +
    money('TaxInclusiveAmount', doc.totals.total) +
    (doc.totals.discount ? money('AllowanceTotalAmount', doc.totals.discount) : '') +
    (doc.totals.paid ? money('PrepaidAmount', doc.totals.paid) : '') +
    money('PayableAmount', doc.totals.due) +
    '</cac:LegalMonetaryTotal>';
  const lineTag = credit ? 'CreditNoteLine' : 'InvoiceLine';
  const quantityTag = credit ? 'CreditedQuantity' : 'InvoicedQuantity';
  const lines = doc.lines
    .map(
      (l, i) =>
        `<cac:${lineTag}><cbc:ID>${i + 1}</cbc:ID><cbc:${quantityTag} unitCode="${l.unit}">${l.quantity}</cbc:${quantityTag}>${money('LineExtensionAmount', l.net)}` +
        `<cac:Item><cbc:Name>${xml(l.name.slice(0, 200))}</cbc:Name>${l.sku ? `<cac:SellersItemIdentification><cbc:ID>${xml(l.sku)}</cbc:ID></cac:SellersItemIdentification>` : ''}<cac:ClassifiedTaxCategory>${category(l.rate, categoryOf(l.rate))}</cac:ClassifiedTaxCategory></cac:Item>` +
        `<cac:Price><cbc:PriceAmount currencyID="${cur}">${unitNet(l)}</cbc:PriceAmount></cac:Price></cac:${lineTag}>`,
    )
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">` +
    '<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>' +
    '<cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>' +
    `<cbc:ID>${xml(doc.number)}</cbc:ID><cbc:IssueDate>${doc.issued}</cbc:IssueDate>` +
    (credit ? '' : `<cbc:DueDate>${doc.due}</cbc:DueDate>`) +
    `<cbc:${credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${credit ? '381' : '380'}</cbc:${credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>` +
    (doc.footer ? `<cbc:Note>${xml(doc.footer)}</cbc:Note>` : '') +
    `<cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>` +
    (doc.taxCurrency ? `<cbc:TaxCurrencyCode>${xml(doc.taxCurrency.code)}</cbc:TaxCurrencyCode>` : '') +
    `<cbc:BuyerReference>${doc.order.number}</cbc:BuyerReference>` +
    `<cac:OrderReference><cbc:ID>${doc.order.number}</cbc:ID></cac:OrderReference>` +
    (doc.of ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${xml(doc.of.number)}</cbc:ID><cbc:IssueDate>${doc.of.issued}</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference>` : '') +
    seller +
    buyer +
    delivery +
    (credit ? '' : means) +
    (credit ? '' : `<cac:PaymentTerms><cbc:Note>${xml(doc.totals.due ? `Due by ${doc.due}` : 'Paid')}</cbc:Note></cac:PaymentTerms>`) +
    allowances +
    taxes +
    totals +
    lines +
    `</${root}>\n`
  );
}
