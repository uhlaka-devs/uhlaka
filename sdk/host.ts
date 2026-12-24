/**
 * What an extension's code is given to reach the site (ADR 0026, ADR 0095):
 * the host. The program makes it in the extension's own process and checks
 * every call on its side, against what the manifest declared.
 *
 * Part of Uhlaka's SDK, under the MIT licence (ADR 0020): an extension may
 * import it whatever its own licence. It imports nothing of the program.
 */

/** What an action is given to reach the program. Every call is checked there. */
export interface ExtensionHost {
  collections: {
    list(collection: string): Promise<Record<string, unknown>[]>;
    read(collection: string, id: string): Promise<Record<string, unknown> | null>;
    insert(collection: string, row: Record<string, unknown>): Promise<Record<string, unknown>>;
    update(collection: string, id: string, row: Record<string, unknown>): Promise<Record<string, unknown>>;
    delete(collection: string, id: string): Promise<void>;
    /** Adds to the number fields of a row, made from `row` when there is none (ADR 0062 d5). */
    add(collection: string, id: string, numbers: Record<string, number>, row?: Record<string, unknown>): Promise<Record<string, unknown>>;
    /**
     * Takes from the number fields of a row, in one step, and refuses when one
     * would go below zero (ADR 0076 d4.6): seats, numbers in a series.
     */
    take(collection: string, id: string, numbers: Record<string, number>): Promise<Record<string, unknown>>;
    /**
     * The rows that pass a search (ADR 0076 d4.5): `where` a field equals a
     * value, or `{ ne, gt, gte, lt, lte, in, has }`; `order` a field, `-field`
     * for the largest first; `limit` up to 500 (100 when not said) and `offset`.
     * `count` is how many there are in all.
     */
    find(collection: string, query?: { where?: Record<string, unknown>; order?: string; limit?: number; offset?: number }): Promise<{ rows: Record<string, unknown>[]; count: number }>;
  };
  /**
   * Holds a name of the extension's own (`awb:<order>`, 1 to 120 characters)
   * until this action ends and what it wrote is kept (ADR 0110 d6). Another
   * of its actions that claims the same name waits for that, then goes on and
   * reads what this one wrote; it throws when it waited too long. For work to
   * be done once however many ask at the same moment: claim first, then look
   * whether it is done, then do it. One name for each action; claiming it
   * again changes nothing.
   */
  claim(name: string): Promise<void>;
  /**
   * Runs one of its actions declared as a job with `"once": true` (ADR 0076
   * d4.3), once, at least `minutes` from now (0 for as soon as the clock
   * ticks), with `input`. What fails is tried again later, waiting longer each
   * time, up to eight times. Gives back the id of the work queued.
   */
  later(action: string, input?: unknown, minutes?: number): Promise<string>;
  /**
   * Files it keeps for an order, for an action that declared `files` and uses
   * `orders` (ADR 0076 d4.4): an invoice's PDF, a label. The owner downloads
   * them from the order; one put with `buyer: true` is on the buyer's page of
   * the order too. `data` is the bytes in base64, at most 10 MB.
   */
  files: {
    put(file: { order: string; name: string; type: string; data: string; buyer?: boolean }): Promise<string>;
    remove(id: string): Promise<void>;
  };
  /**
   * A call to one of the hosts the extension declared. With `as: "base64"`
   * the answer's body is its bytes in base64 (ADR 0079 d6): a label's PDF.
   */
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; as?: 'text' | 'base64' }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  /**
   * The site's name and languages, and its address (`https://example.com`,
   * no slash at the end; '' until the owner sets it in Settings → Site): a
   * route of the extension is at `<url>/_/x/<name>/<path>`.
   */
  site(): Promise<{ name: string; language: string; languages: string[]; url: string }>;
  /**
   * A picture of the site's library, by its address (`/media/…`), for an
   * action that declared `pictures` (ADR 0059 d3): its type and its bytes in
   * base64, at most 1600 pixels wide when a smaller copy is kept. Null when the
   * library has no such picture.
   */
  picture(src: string): Promise<{ type: string; data: string } | null>;
  /** The published pages and entries, newest first, for an action that declared it reads them (ADR 0062 d4). */
  published(): Promise<{ address: string; title: string; description: string; language: string; type: string; date: string }[]>;
  /**
   * The published entries of the site's type that carries one of its traits
   * (ADR 0089 step 6), by the trait (`lesson`), for an action that declared it
   * reads `published`: in the order the type lists them, each with its type,
   * its address in the site's main language, its title, and the values of the
   * trait's fields only (a link as the slugs it leads to, in order). Those
   * behind "Who sees it" are given too: the type is its own. None when the
   * site has no type with that trait.
   */
  entries(trait: string): Promise<TraitEntry[]>;
  /**
   * The site's members, for an action that declared `members` (ADR 0064 d7):
   * a visitor whose address is confirmed, read by id or by e-mail; the levels
   * the owner named; a level given or taken. There is no list of them all.
   */
  members: {
    get(id: string): Promise<Member | null>;
    find(email: string): Promise<Member | null>;
    levels(): Promise<{ id: string; name: string }[]>;
    give(id: string, level: string): Promise<string[]>;
    take(id: string, level: string): Promise<string[]>;
  };
  /**
   * E-mail to one visitor, for an action that declared `mail` (ADR 0064 d7):
   * one of the extension's messages, or the site's welcome, through the
   * site's queue. `link` is an address of the site (`/…`) or of a host the
   * extension declared.
   */
  mail: {
    /**
     * `to` is a member's id, or (ADR 0114 d3) an e-mail address a visitor
     * typed into one of the extension's blocks, which the program keeps for
     * it; any other address is refused. At most 10 messages an hour to one.
     * `name` is who the message greets at an address (`{name}`).
     *
     * To an address (ADR 0115): `entry` (`<type>/<slug>`), a published entry
     * of one of its own types, fills `{title}` and `{text}` with its title and
     * words, in the address's language (no words for an entry not for
     * everyone); `unsubscribe`, a page of the site (`/…`), fills
     * `{unsubscribe}` and is said in the headers `List-Unsubscribe` and
     * `List-Unsubscribe-Post` (RFC 8058), which post to it.
     *
     * To an address the owner brought from another service (ADR 0159), given
     * to an action whose `ask` is of the kind `people`: one message, ever,
     * with no `entry` and a `link` to one of the extension's own pages
     * (`/_/x/<name>/…`). When its owner presses a button of that page, the
     * address may be written to as any other.
     *
     * `html: true` with an `entry` (ADR 0148 d5) adds the entry drawn in HTML
     * beside the text, in the colours and type of the site's published style:
     * its title, its words and pictures, a button to its page (`link`), and
     * where to leave. The program draws it, never the extension; it carries
     * no script and nothing that tells who opened it.
     */
    send(to: string, message: string, values?: { link?: string; name?: string; entry?: string; unsubscribe?: string; html?: boolean }): Promise<void>;
    /** An address a visitor gave it, no longer kept: called when the extension forgets that person (ADR 0114 d3). */
    forget(address: string): Promise<void>;
  };
  /**
   * Text messages, for an action that declared `sms` (ADR 0153 d2), sent by
   * the text-message extension the owner turned on, through the provider they
   * pay. Only about something the visitor did (a booking, an order): never
   * marketing, never a list.
   */
  sms: {
    /**
     * `to` is a number a visitor typed into one of the extension's blocks with
     * its box for text messages (a field of kind `texts`) ticked, which the
     * program keeps for it; or `owner`, the owner's own number, kept by the
     * text-message extension. Any other number is refused, and so is a sixth
     * message in an hour to one number. `text` is cut at 459 characters, on
     * one line. `what` names what it is about (`booking.reminder`), as the
     * text-message extension counts it. Throws when no text-message extension
     * is on, or the message was not sent; the reason is in the site's log too.
     */
    send(to: string, text: string, what?: string): Promise<void>;
    /** A number a visitor gave it, no longer kept: called when the extension forgets that person. */
    forget(number: string): Promise<void>;
  };
  /**
   * The shop's orders, for an action that declared `orders` (ADR 0065 d9): one
   * read by its id (the id the `order.*` events carry), marked paid or
   * refunded, or given a tracking number; by a courier, marked sent with its
   * tracking number (the buyer is told) or completed (ADR 0079 d6). Marking an
   * order paid that is not waiting for payment, refunded twice, or sent or
   * completed when it is already so or past, changes nothing.
   */
  orders: {
    /** Read by its id; `refundable` says whether `refund` would give it back (ADR 0148 d3). */
    get(id: string): Promise<(Record<string, unknown> & { refundable?: boolean }) | null>;
    /**
     * A renewal (ADR 0112 d2): a new order for the line of `product`
     * (`<type>/<slug>`) of an earlier paid order, which renews, at its price
     * now, to the same buyer and paid the same way. The way's extension takes
     * it by itself when it can (`checkout.again`); otherwise the buyer is sent
     * the order to pay. Its `renews` is the earlier order's id. `order.made`
     * is told, then `order.paid` when it is paid.
     */
    again(id: string, product: string, to?: string): Promise<Record<string, unknown>>;
    /**
     * A change of plan (ADR 0151 d4): a new order for `to` (`<type>/<slug>`,
     * a product that renews) at its price now, less what is left of the
     * period the earlier paid order `id` bought for `product`: `from` and
     * `until` are when that period started and ends (ISO times), and what is
     * left is counted by the minute, never below nought. Paid the same way as
     * a renewal, or sent to the buyer, whose page `link` is; one that costs
     * nothing is paid at once. Its `changes` is the earlier order's id. With
     * `to` on {@link again}, a renewal is made into another plan instead: for
     * a cheaper plan that starts when the one paid ends. With `currency`
     * (one the shop sells in), the new order is in it, what is left being
     * converted from the earlier order's currency (ADR 0154 d4); without, it
     * is in the earlier order's, or the main one when that is no longer sold.
     */
    changePlan(id: string, product: string, to: string, period: { from: string; until: string; currency?: string }): Promise<Record<string, unknown> & { link: string }>;
    /**
     * An order for one product (`<type>/<slug>`, no options, not renewing) at
     * its price now (ADR 0114 d2): `quantity` of it (1 when not given, at most
     * 366: the nights of a stay, ADR 0148 d1), `detail` under its name ("Sat
     * 12 December, 10:00"), no delivery, waiting for the buyer to choose how
     * to pay on its page, which `link` is. `coupon` (ADR 0148 d2) is a code
     * the buyer typed, checked and taken as checkout does; one that cannot be
     * used is refused with an error that starts `coupon:`. `order.made` is
     * told, then `order.paid`; the buyer and the owner are sent its messages.
     *
     * Since ADR 0153 d1: `on`, the days the line is for (`["2027-07-03"]`,
     * one of it a day), prices it by the product's rules by day or season
     * (a trait's field marked `prices`, read by `parsePriceRules`):
     * the dearest that holds, else its price now; days of different prices
     * are refused, each price is a line of its own. `lines` (at most 24,
     * each `{ product, quantity?, detail?, on? }`) makes one order of
     * several, under the same rules; the coupon is taken off the whole.
     *
     * Since ADR 0154 d10: `deposit`, a percent from 1 to 99, makes the order
     * hold only that part of the whole: a line "Deposit (30%)" for each VAT
     * rate, nothing sent. Its `deposit` says the percent and the whole; the
     * rest is made with {@link rest} once it is paid.
     */
    make(asked: { product?: string; detail?: string; name: string; email: string; phone?: string; visitor?: string; language?: string; quantity?: number; coupon?: string; on?: string[]; lines?: OrderLineAsked[]; deposit?: number }): Promise<Record<string, unknown> & { link: string }>;
    /**
     * The rest of a paid deposit (ADR 0154 d10): an order of the whole the
     * deposit order `id` was part of, its coupon taken off as it was, less
     * each line the deposit paid (a line of quantity -1 at its VAT rate), so
     * its invoice is the final one and deducts the advance. It waits for the
     * buyer on its page (`link`), who is sent it unless `tell` is false (the
     * rest paid at the place: the owner marks it paid). Made once; asked
     * again, the same order is given back. Its `restOf` is the deposit's id,
     * and the deposit's `deposit.rest` its own.
     */
    rest(id: string, tell?: boolean): Promise<Record<string, unknown> & { link: string }>;
    paid(id: string): Promise<Record<string, unknown>>;
    refunded(id: string): Promise<Record<string, unknown>>;
    /**
     * Gives the whole of a paid order back (ADR 0148 d3), through the
     * extension whose way paid it, as the owner's Refund "by the payment"
     * does: kept on the order, a credit note made, the buyer told, and
     * `order.refunded` told. Refused (it throws) when that way gives nothing
     * back by itself, or the order was not paid or no longer stands; `get`
     * says `refundable` beforehand. `reason` is kept on the refund. With
     * `part` (ADR 0153 d1), only `quantity` of the line at index `line`: one
     * date of a series paid at once; `order.refunded` then says `partial`.
     */
    refund(id: string, reason?: string, part?: { line: number; quantity: number }): Promise<Record<string, unknown>>;
    tracking(id: string, tracking: string): Promise<Record<string, unknown>>;
    sent(id: string, tracking: string): Promise<Record<string, unknown>>;
    completed(id: string): Promise<Record<string, unknown>>;
  };
  /**
   * The invoices the site makes (ADR 0122 d5), for an action that declared
   * `orders`: where the extension sent one on, and what came back, shown on
   * the order beside the invoice and in the accountant's list. `invoice` is
   * the `id` that `invoice.made` and `invoice.cancelled` carry. Said again,
   * it replaces what the extension said before of that invoice.
   */
  invoices: {
    sent(invoice: string, said: InvoiceSent): Promise<InvoiceSent & { extension: string; updatedAt: string }>;
  };
}

/** One line of an order an extension makes with several (ADR 0153 d1). */
export interface OrderLineAsked {
  /** `<type>/<slug>` of a product with no options, that does not renew. */
  product: string;
  /** How many, 1 to 366; when `on` is given, as many as its days. */
  quantity?: number;
  /** Under its name: "Tuesday 6 July, 10:00". At most 120 characters. */
  detail?: string;
  /** The days it is for, each once: priced by the product's rules by day or season. */
  on?: string[];
}

/** Where an extension sent an invoice, and what came back (ADR 0122 d5). */
export interface InvoiceSent {
  /** Where it went, in a few words: "e-Factura (ANAF)". At most 80 characters. */
  place: string;
  /**
   * `sending` while it goes; `sent` once taken and waiting for an answer;
   * `accepted` or `refused` by the other side; `failed` when it could not be
   * sent and the extension has stopped trying.
   */
  state: 'sending' | 'sent' | 'accepted' | 'refused' | 'failed';
  /** What the other side numbered it by: the upload index ANAF gave. */
  reference?: string;
  /** What came back, in words: a refusal's reasons. At most 1000 characters. */
  said?: string;
  /** A page where it can be seen there: an `https://` address. */
  link?: string;
}

/** An entry of a type that carries one of the extension's traits, as `host.entries` gives it. */
export interface TraitEntry {
  /** The type's id (`lessons`), as an order's line names a product: `<type>/<slug>`. */
  type: string;
  slug: string;
  /** Where it is on the site: `/lessons/clay/`. */
  address: string;
  title: string;
  /** The trait's fields, by key. */
  fields: Record<string, unknown>;
  /** For a type that sells (ADR 0114 d7): what one costs now, with VAT, in the smallest unit; null while it has no price. */
  price?: number | null;
  /** For a type that sells: the site's currency (`RON`). */
  currency?: string;
}

/** A visitor as an extension that uses `members` reads them (ADR 0064 d7). */
export interface Member {
  id: string;
  name: string;
  email: string;
  language: string;
  levels: string[];
}
