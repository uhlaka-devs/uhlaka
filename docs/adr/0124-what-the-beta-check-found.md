# ADR 0124 — What the check before beta found: a site without its home page, Cloudflare's clock and mail, forms told by the site's mail, the logo on an invoice, a question answered

- **Status:** Accepted (David, 2026-12-08: "da", to merging it)
- **Date:** 2026-12-08
- **Asked by:** David, 2026-12-08, thread "Check readiness for beta" ("spune-mi
  daca aplicatia este gata de trecere de la alpha la beta", then "gazduirea o
  lasam dupa beta. important este ca sa acoperim acum tot ceea ce a mai ramas
  de adaugat"), and on mail through Cloudflare ("la preturile astea … este
  absolut suficient")
- **Builds on:** ADR 0019 (the owner told of a message), ADR 0044 (the site
  is served), ADR 0064 d5 (Settings → E-mail), ADR 0099 (publishing that
  scales), ADR 0116 (the site on Cloudflare Workers), ADR 0120 (conversations),
  ADR 0122 (invoices made by Uhlaka)
- **Answers:** what the real Cloudflare run of 2026-12-08 left open (every
  address answering 404 while the home page was not published; the cron
  trigger starting about ten minutes late; no mail sent from Cloudflare),
  ADR 0122's "Not yet" (the site's logo on the PDF) and ADR 0120's "Not done"
  (a notice when a question is answered)
- **Changes:** ADR 0099 (a served site is drawn without its home page),
  ADR 0019 (the owner is told the way the site sends all its mail)

The check before beta read every record's "not yet" against `main` and tried
the leftovers of the Cloudflare run. Each decision here is small and can be
turned down on its own. The features the check found missing next to
WordPress and its usual plugins get records of their own.

## Decisions

### d1. A served site is drawn without its home page

A build stopped with "the home page is not published" and, on a served site,
wrote no file at all: every address answered 404 "nothing is published yet",
the pages that were published included. On Cloudflare that is what the run
saw with ten pages published and the home page not. A served site is now
drawn without it: the other pages are served, and `/` answers the site's own
"not found" page until the home page is published. A static export still
stops, since a host needs its `index.html`.

### d2. On Cloudflare, a request looks at the clock too, once a minute

Cloudflare says a new cron trigger can take up to fifteen minutes to reach
its network. Until then nothing published what was set for later or sent
the mail queue. The Worker now also looks at the site's clock after it
answers a request, at most once a minute in each isolate, with
`waitUntil`. The minute is claimed in D1, as the cron's is, so it runs once
whichever starts it. Only the cron's own look counts in `/_/health`, so a
cron that never starts is still seen there.

### d3. Mail through Cloudflare's Email Service when no mail server is set

Cloudflare's Email Service sends from a Worker through a `send_email`
binding: on Workers Paid to any address, 3,000 messages a month included,
then $0.35 per 1,000 (checked 2026-12-08; the service is in beta). The
sender's domain must be onboarded to Email Service in the same account.
`uhlaka cloudflare` adds the binding (`EMAIL`), and the site uses it when
neither `UHLAKA_SMTP` nor Settings → E-mail names a server; a server named
there still wins. The sender is Settings → E-mail's. A newsletter's way to
leave goes as `List-Unsubscribe` and `List-Unsubscribe-Post`, which the
service allows. Settings → E-mail says so on Cloudflare while no server is
set.

This answers David's question about a mail server for hosting too: the
program needs none of its own. Hosting (after beta) may use the same
service, with a monthly limit by plan.

### d4. The owner is told of a message the way the site sends its mail

The contact form and the forms told the owner only through `UHLAKA_SMTP`
and `UHLAKA_MAIL_TO`, set on the server, which the guide said were "not in
the admin yet". A site with only Settings → E-mail, and every site on
Cloudflare, was never told. Now a form's message, a comment, a report and a
visitor's new topic are told through the site's mail (the environment's
server, else Settings → E-mail, else d3), to `UHLAKA_MAIL_TO` when it is set,
else to each owner of the site, plus a form's own addresses (ADR 0107 d5).
What was sent is kept either way, as before.

### d5. The site's logo heads an invoice's PDF

The PDF writer (ADR 0122) draws pictures now: a PNG of 8 bits a channel,
grey or colour, with its transparency kept as a soft mask. The site's logo
is made a PNG no wider than 600 pixels (by Bun's image library on a server,
by the Images binding on Cloudflare), whatever its format, and drawn at
the head of the invoice, at most 150 × 48 points, with the seller's name
under it. A logo that cannot be read (an SVG) leaves the invoice as before.

### d6. A question answered tells those who follow it

When a question's answer is marked (by the asker, or by a moderator), the
site tells the event `comment.answered` (the comment's id, type, entry, the
answer's writer and who marked it: `asker` or `site`). An extension may
listen to it. Those who follow the conversation are told, in the site and
by e-mail as they chose (ADR 0120 d5), "“Which oil?” has its answer, from
Ion". The asker who marked it is not told of their own choice.

## Built

- d1: `publishedSite` (`src/site/export.ts`) asks for the home page only
  when it exports; `test/built.test.ts`.
- d2: `src/worker/index.ts`, `EditorServer.tick('request')`; health reads
  only the cron's look.
- d3: `src/worker/email.ts` (`cloudflareEmail`), `send_email` in
  `wranglerSettings`, `platformMailer` through the editor, the runtime and the
  forms, `MailEnvironment.platform`; `test/cloudflare-email.test.ts`. Not yet
  tried with a real domain onboarded to Email Service.
- d4: `tell` in `src/site/forms.ts`; `test/forms.test.ts`.
- d5: `pdfImageOf` and `PdfPage.image` (`src/parts/shop/pdf.ts`),
  `pngPicture` (`src/site/media-files.ts`); `test/invoices-own.test.ts`.
- d6: `Store.setConversation`, `conversationNotices`;
  `test/conversations-moderation.test.ts`.
- Found on the way: the 60 MB more memory of alpha.17 came from every
  process loading the static host's upload module, and with it ssh2, through
  the start of a new site. ssh2 is now loaded only when a site is sent by
  SFTP; measured again, 215 MB at 1,000 articles (alpha.16: 212). The lower
  HTTP figure of alpha.17 was the measuring machine: run again on one
  machine, alpha.16 gave 4,067 pages a second at 20,000 articles and this
  branch 4,953. The import cycle between the upload and the hosts modules
  (`CLOUDFLARE_FILE_MAX` read before it was set when `hosts.ts` loaded first)
  is broken.

Still open: a picture on a visitor's profile (ADR 0120 d5), and an
extension's answer shown on the order (ADR 0122 d5, with the e-Factura
extension, the first to need it).

## Versions

Alpha (ADR 0045), in the next alpha after it is merged.
