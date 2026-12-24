# ADR 0156 — Measuring adverts and live chat, once the visitor agrees

- **Status:** Accepted (David, 2026-12-23, through Elena: "ai acordul lui
  David pentru toate"); Elena chose adverts and chat together on 2026-12-22
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22, who asked for everything that leaves Uhlaka
  behind its competition to be built. The comparison (`uhlaka-private`,
  `decisions/competition-2026-12-22.md`, point 4) lists this one as a question
  of direction for David
- **Changes:** ADR 0125 d5 (no site-wide consent banner), for a site that
  turns measuring on; ADR 0076 d6 (every new feature is an installable
  extension), for the reason in d1
- **Keeps:** ADR 0001 d3 (nothing asked of anyone else out of the box),
  ADR 0053 (the site's own statistics, without a cookie)
- **Builds on:** ADR 0026 ("Not decided here": scripts on the public site
  declared and accepted), ADR 0125 (a player loads when the visitor asks)

A shop that pays for adverts on Google or Facebook needs to know which advert
brought a sale. Today it cannot: the site's content policy lets a page run
only the site's own scripts, and no extension can add another. The same rule
keeps out live chat. A site that turns none of this on stays exactly as it is.

## Decisions

### d1. A short list of named services, never free code

| For | Services | What the owner gives |
|---|---|---|
| Statistics | Google Analytics | the `G-…` id |
| Adverts | Google Ads, Meta pixel | the `AW-…` id and conversion label; the pixel's number |
| Chat | Crisp, tawk.to | the id of their chat |

All are off by default. The owner gives an id, checked by its shape; the site
writes the code itself. There is no box for a script, and no Google Tag
Manager, which is such a box kept somewhere else. A service joins the list by
a new decision.

The list is in the program, not in an extension: an extension reaches only
what it declares and puts no script on a page (ADR 0026), and opening that to
every extension is a larger risk than these named services.

### d2. Nothing is asked of a service before the visitor agrees

A site with a statistics or adverts service on shows a bar at a visitor's
first page:

- **Accept** and **Refuse**, side by side and alike, and **Choose** (statistics
  and adverts apart, neither ticked);
- until Accept, no request to the service, not even one without cookies
  (Google calls this basic consent mode); after it, Google is told which of
  the two were agreed to;
- the choice is kept in the visitor's browser, and asked again after six
  months;
- a browser that sends Global Privacy Control has refused, and is not asked;
- **Cookie settings**, in the footer of every page, changes the choice; taking
  it back stops the services and deletes the cookies they set on the site;
- the page reads and works the same behind the bar, and after Refuse.

A site with none of these services, or with chat only, has no bar.

### d3. What is told, and what never is

Told: a page seen, a product seen, a product put in the cart, checkout begun,
an order placed (its number, total, currency and products), a form sent (its
name only). Never: a name, an e-mail, a phone number, an address, or what
was written in a form. The services' own features that read such things from
the page (Meta's automatic matching, Google's enhanced conversions) must be
off; the owner is told where to turn them off when it is their account that
decides.

### d4. Where the services' code runs

A service's script on a page can do whatever the page can. The admin is at the
site's own address, so this matters more than it looks:

- the content policy is widened only on a site that turned a service on, only
  for that service's documented hosts, and never on the admin;
- a page answered to someone signed in to the admin allows no service, and nor
  do the cart, checkout, an order, a visitor's account, or a page behind a
  password or for members. The server decides it, by the page's content
  policy; the script only follows;
- an order's page has a secret in its address. The order is therefore told
  from an empty page of its own, `/_/measure`, in a hidden frame, and so is
  checkout begun. It is told once, with the way back from paying counted as
  paid;
- a page reached from one of those is not told as where the visitor was;
- a content file or a ready-made site cannot bring ids of its own.

Someone signed in who arrives by a link from another site does not bring the
session cookie (`SameSite=Strict`). A second cookie, `uhlaka_insider`, set and
cleared with the session, `SameSite=Lax` and letting nobody in, says they use
this browser, and their pages are answered without the services as well
(amended 2026-12-24, after the audit of that day).

What is left: if a service's script were taken over while an owner has a
public page open and then signs in to the admin in the same browser, it could
act as them. A script taken over could also look out of the hidden frame at the
order around it. WordPress has the same risk. The setting says so in one line.

### d5. Chat without a script on the page

The site draws its own **Chat** button. Pressing it shows the card of ADR 0125
(it names the service and says what loading it means), and Load opens the
service's own chat page in a sandboxed frame. The page gains one address in
`frame-src` and no foreign script, and no bar is needed: the visitor asks for
the chat. The cost: the service cannot open a conversation by itself or see
which page the visitor is on. Crisp documents such a frame; tawk.to
documents a direct link that opens in a tab of its own, so its button does
that.

## Other ways considered

- **The site's server tells the services, with no script of theirs.** Best for
  privacy and for d4. But Google says its protocol adds to its tag and does
  not replace it, and Meta recommends its own beside the pixel. It also asks
  the owner for secret keys. It can come later, for orders. Consent would
  still be needed.
- **A box for any code, as WordPress plugins have.** Everything works, and
  nothing can be promised about consent or safety.
- **Leave it out.** The privacy promise stays whole, and shops that pay for
  adverts go elsewhere.

## To know

- It is tested with stand-ins for the services (`e2e/measure.cjs`): what the
  page asks for, when, and what it would tell them. The machine it was written
  on may not reach Google, Meta or Crisp, so **each must be tried once with a
  real account before beta**: Google's Tag Assistant, Meta's Pixel Helper, and
  a message in Crisp.
- A form that sends the visitor to another page is told as sent from that
  page. An extension's own form is not told.
- In a static export the services work the same, without the content policy,
  which is the host's to send.

- The EU's Digital Omnibus may change the consent rules. In October 2026 it
  was still a proposal, expected in force no earlier than 2027. It keeps
  refusal in one click, and its latest text has four months before asking
  again, so d2 would already fit.
- The words of the bar and the privacy page's text need a lawyer's eye before
  a stable release.

## Sources

Read on 2026-12-22:

- [Google: content policy for its tags](https://developers.google.com/tag-platform/security/guides/csp?hl=en)
- [Google: consent mode](https://developers.google.com/tag-platform/security/concepts/consent-mode)
- [Google: Measurement Protocol](https://developers.google.com/analytics/devguides/collection/protocol/ga4)
- [Meta: Conversions API, best practices](https://developers.facebook.com/docs/marketing-api/conversions-api/best-practices)
- [Crisp: the chat in a frame](https://help.crisp.chat/en/article/how-to-embed-the-crisp-live-chat-chatbox-in-an-iframe-bkfh98/)
- [Heuking: cookie consent under the Digital Omnibus](https://www.heuking.de/en/news-events/newsletter-articles/detail/cookie-consent-under-the-digital-omnibus-planned-changes-and-technical-implementation.html)
