# ADR 0086 — Deploy as static site: the site uploaded to its host from the admin, only what changed

- **Status:** Accepted (David, 2026-11-28: "publica pe gazda era ceea ce voiam sa iti propun si eu … plus ca ar trebui si toate celelalte 3"; the names of d1: "deploy as static site to host? ce zici?", then, on the button carrying the host's name: "da, dar banuiesc ca nu ramane numele netlify. ca poate vrea pe cloudflare. sau github pages, sau altceva gazuit propriu"; on the record as written, with d6 as a choice that is never the default and the upload after each publish on by default: "perfect", then "merg pe recomandarile tale"; d9, the files in a storage of their own, proposed after his question on Cloudflare: "da, te rog"; d2 changed and d10 added on 2026-11-29, before step 1 was merged: the choice made once, when the site is made, and an import from an existing installation, "da")
- **Date:** 2026-11-28
- **Builds on:** ADR 0044 d3 (the static export, an option that says what it loses), ADR 0057 d4 (the site as files in a ZIP), ADR 0029 (the check before publishing), ADR 0019 (the form service), ADR 0051 (backups), ADR 0039 (publish later), ADR 0082 (Settings, the navigation)
- **Changed by:** ADR 0087 (d2: the kind of site set by the way it is made)
- **Changes:** ADR 0019's "no outside form service" becomes the default rather than the only choice (d6)

A person who wants a simple site on a static host does all of it by hand
today: build it in an admin on their own computer, download a ZIP from
Export, unpack it, upload it to Netlify, Cloudflare Pages, GitHub Pages or an
FTP account, and, after every change, all of it again. These are the hardest
steps for a beginner, and they are steps Uhlaka can take for them. The person
also learns what does not work on such a host only at the end, in the export
screen, after the form or the search box is already on the page. And a site
built on a laptop lives only on that laptop.

This record proposes five things: upload the site to its host with one button,
sending only what changed (d1 to d5), with the files in a storage of their
own when the host is too small for them (d9); let forms send to an outside service
when there is no server (d6); say in the editor what a static host will not
do, where it is used (d7); and keep a copy of a site that lives on one
computer (d8).

The site served by Uhlaka stays the way (ADR 0044). Nothing here changes a
served site, which never sees any of it unless its owner chooses files.

## Decisions

### d1. The names: **Deploy as static site**, and **Upload to** the host

The admin already says **Publish** for a page: published means "ready, in my
Uhlaka". The step after it, which sends the site's files to another host, is
named for what it does, in English first, since every other language of the
admin is translated from it:

- **Deploy as static site** (*Publicare ca site static*) is the screen where
  a site of files sets its host and sees its uploads (d2, d3).
- **Upload to <host>** (*Încarcă pe <gazdă>*) is the button, with the name of
  the host chosen: *Upload to Netlify*, *Upload to Cloudflare Pages*, *Upload
  to GitHub Pages*. For FTP, SFTP or a folder, it carries the name the owner
  gave that host in d3, or its domain when they gave none
  (*Upload to atelier-ana.ro*). "Upload" says that files leave the computer,
  and is understood in nearly every language; the host's name says where.
- What is published and not yet uploaded is said the same way: "3 changes not
  uploaded" (*3 schimbări neîncărcate*), "Everything is uploaded"
  (*Totul e încărcat*).

Other names weighed: *Put online* (says the result, not that files are sent),
*Publish to host* (two publishings a beginner cannot tell apart), *Send to
host*, and *Deploy* alone on the button (the hosts' own word, but a
developer's, and translated badly). The command line: `uhlaka upload <site>`.

### d2. A site is dynamic or static from the way it was made

*Changed twice with David before step 1 was merged. On 2026-11-29 the choice
moved from Settings to a first screen in the browser ("cred ca separarea ar
trebui de la instalare … un site deja creat are logica sa fie mutat?"), and
was named **Dynamic site** / **Static site** ("Served by Uhlaka" and "Files on
a host" misled, since Uhlaka is behind both). The same day that screen went
too: the kind is chosen where Uhlaka is downloaded, ADR 0087.*

The two kinds, in the words ADR 0087's download page uses:

- **Dynamic site** (*Site dinamic*), the default: "A complete site, on a
  server. Forms, shop, accounts, bookings." Uhlaka keeps running at the site's
  address, as today (ADR 0044).
- **Static site** (*Site static*): "You build it on your computer and upload
  it to any host. Just pages, fast and cheap." Uhlaka makes the pages and
  uploads them; what needs a server does not work there.

Nothing in the admin asks it. The way a site is made sets it (ADR 0087 d5): the
desktop app and `uhlaka` on one's computer make a static site; the installer on
a server or in Docker, and a platform, make a dynamic one;
`uhlaka init <site> --mode=served|files` says it for a script. A site made
before this record is dynamic. A static site's admin opens at the host's steps
(d3) while no host is set, and its top bar says so.

Afterwards the admin shows only what belongs to the choice: on a dynamic site
nothing of hosts or uploads appears anywhere; on a static site, the
navigation gains **Deploy as static site**, its own screen with the host's
steps, the upload by itself and the history (d3, d4). **Settings does not
carry the kind**, and there is no switch: a site moves to the other kind by
the import of d10, into a new installation of the other kind.

Weighed: the choice in Settings, changed at any time (the first version of
step 1), which mixed the two kinds on one screen; and a first screen in the
browser, which asked after the way of installing had already decided it
(ADR 0087).

### d3. The host, set once, in three steps

**Deploy as static site** (its own screen in the navigation of a static site) asks, one step at a time:

1. **Where**: Netlify, Cloudflare Pages, GitHub Pages, an FTP or SFTP
   account, or a folder on this computer (for a host Uhlaka does not know: a
   synced folder, a USB stick, a web server's folder).
2. **The key**: for each host, the one value it needs and, beside the field,
   how to get it, in three numbered lines with a link to that host's page
   (Netlify: a personal access token; Cloudflare: an API token with Pages
   permission and the account; GitHub: a token for one repository, with the
   branch; FTP/SFTP: the address, the user, the password or key, the folder,
   and a name for the button, the domain by default).
   **Test** says at once whether it works, and what is wrong when it does not.
3. **Which site**: a site, project or repository the key can reach, chosen
   from a list, or a new one made with the site's name. The host's own address
   (`*.netlify.app`, `*.pages.dev`, `*.github.io`) is shown, and the site's
   public address in Settings is offered as that address when it is empty, so
   the sitemap and feeds are right.

The key is kept as the S3 secret is (ADR 0051 d4): shown back as `***`, never
in a backup file, a content file or an export, and only the owner sees or
changes the host.

### d4. Upload: a button in the admin's top bar, and by itself after publishing

On a site with files on a host, the admin's top bar shows where the site
stands, always in the same place:

- **Everything is uploaded** (with the time of the last upload), or
- **3 changes not uploaded** and the **Upload to Netlify** button beside it.

Pressing it builds the site, runs the check before publishing (a link that
leads nowhere stops it, as it stops the export, ADR 0029 d2), and sends it.
A short panel shows what happens in words: "Preparing 214 files… 6 changed, 1
removed… Sending… Done: the site is uploaded, at https://…", with the address as
a link. A failure says which step failed and what to do ("Netlify refused the
key: make a new one in Deploy as static site"), and nothing on the host is left
half done (d5).

**By itself.** Deploy as static site has **Upload after each publish**, on by
default. After a page, an entry, the style or a setting is published, Uhlaka
waits half a minute (so that five quick publishings go as one) and uploads
the site. The snackbar after **Publish** then says "Published. It will be
uploaded in a moment." With it off, it says "Published. **Upload to Netlify**".

**Publish later** (ADR 0039) on a static host works only while Uhlaka is
running. A page set for an hour when the laptop is closed is published and uploaded
at the next start, and the page's schedule says so when the site is
files on a host.

**History.** The host's screen lists the last twenty uploads: when, by whom, how many files changed, and whether it worked.

### d5. Only what changed is sent

Uhlaka already builds the whole site as files in memory (the export). For
each file it keeps a hash, and after every upload it
remembers, for that host, the list it sent: address → hash. The next time it
compares, and sends only the files that are new or changed, and removes the
ones that are gone. The "3 changes not uploaded" of d4 is the same comparison,
made after each publish.

How each host takes it:

- **Netlify** and **Cloudflare Pages** take a list of every file with its hash
  and answer with the ones they lack, so only those are uploaded, even from a
  computer that never sent this site before. Each is a new deploy that
  replaces the old one at once: visitors never see half a site.
- **GitHub Pages**: one commit on the chosen branch with the changed files and
  the removed ones, made through GitHub's API (no git needed on the computer).
- **FTP and SFTP**: the list is kept on the host too, as
  `.uhlaka-upload.json`, so a second computer knows what is there. New files
  are sent first, the pages last, and the removed ones after, so that a
  visitor in the middle of it does not meet a link to a file not yet there.
  Plain FTP sends the password unencrypted; it is offered after FTPS and SFTP,
  with that said.
- **A folder**: the same, in the folder.

**Pictures, documents, sound and video** go as any other file: each picture
with the smaller copies the pages offer (ADR 0005), each under the name made
from its bytes (ADR 0057 d2). A picture that did not change is never sent
again; a changed one has a new name, so no visitor's browser keeps the old
one. Each host has its own limits, and the check before uploading (d4) says,
before anything is sent, which file passes one and what to do (a smaller
video, or a player from YouTube or Vimeo):

- Cloudflare Pages: 25 MiB a file, 20,000 files a site on the free plan.
- GitHub Pages: 100 MB a file, and a site of about 1 GB.
- Netlify, FTP, SFTP and a folder: what the account allows.

Only what visitors see goes: never the content file, a backup, a page behind a
password, or the database.

### d6. Forms may send to an outside service (changes ADR 0019)

ADR 0019 chose a form service of our own, so no visitor's message goes to a
third party, and `uhlaka forms` is that service. On a static host it still
needs a server that runs. For a site that has none, Settings → Forms gains a
third answer to **Where messages go**:

- **To Uhlaka** (a served site; the default, as today);
- **To my own Uhlaka form service** (`uhlaka forms`, as today);
- **To an outside form service**: the address the service gives (Formspree,
  Basin, Getform, Web3Forms and others take an ordinary HTML form). The form
  is drawn with that address; each field is sent under its label, the consent
  with its words, and the address to come back to after sending, for the
  services that take one.

Chosen, the screen says plainly what changes: the messages are kept by that
service, in an account of the owner's, and are not in Uhlaka's Messages; the
service is a third party that holds visitors' data, so the site's privacy
page should name it. It is never the default. Comments have no such service
and still need a Uhlaka server. A file sent with a form goes only to a service
that takes files, and the check says so otherwise.

### d7. The editor says what a static host will not do, where it is used

On a site with files on a host, the same list the export screen shows
(search, comments, forms with no service, pages behind a password, pages for
members, statistics, the addresses extensions answer at, the visitor's
language) is said where each one is chosen, not only at the end:

- In **Add a block**, the blocks that will not work carry a small mark and one
  line why ("Search needs a server; a static host cannot answer it"). They can
  still be added.
- On the page, such a block shows a band, in the editor only, with the same
  line and, for a form, **Choose where messages go**.
- The password of a page, members only, and statistics are greyed in their
  place, with the same line.
- The check before uploading (d4) lists them once more, and a site that
  uses none of them is told nothing.

One list, in `check.ts`, feeds all of these, so they can never disagree.

### d8. A site on one computer is told to keep a copy

A site whose database is on the person's own computer (the installer's "only
this computer", or SQLite in a folder) and is uploaded to a static host lives
only on that computer: the host holds pages, not something Uhlaka can take
back. So:

- The last step of the host's setup (d3) says so and offers a copy elsewhere:
  any **S3 storage** (as today), or a **folder** the person chooses, such as
  one their Dropbox, OneDrive, iCloud or Google Drive keeps in sync (new: the
  same backup file, written there).
- Until a copy elsewhere is set, the Backups screen and the top bar's status
  say "Your site exists only on this computer", with **Keep a copy**.
- The nightly backup (ADR 0051 d2) runs at night only on a computer that is on
  at night; on such a site it also runs when Uhlaka starts and the last copy
  is older than a day.

### d9. The files in a storage of their own, when the host is too small

A host that serves pages well may be small for files: Cloudflare Pages takes
25 MiB a file and 20,000 files, GitHub Pages about 1 GB in all. Deploy as
static site has, off by default, **Keep the files in a separate storage**:
any S3 storage (Cloudflare R2, Amazon S3, Backblaze B2 and others), set as the
backup's copy is (ADR 0051 d4: address, bucket, region, key, secret shown as
`***`), with the public address the files are served from
(`https://media.example.com`).

- With it on, the pictures, documents, sound and video go to that storage, and
  the host gets only the pages, the stylesheet and the site's data. Every
  address of a file in the pages, the feeds, the sitemap and the JSON points to
  the storage's public address.
- Only what changed is sent there too: a file's name is made from its bytes,
  so one that is already in the storage is not sent again. A file no page uses
  any more is removed after the upload that stops using it.
- It is offered by itself, with a link to turn it on, when the check before
  uploading finds a file over the host's limit or a site larger than it
  allows. A beginner who never meets a limit never sees it.
- The screen says what the storage needs: a public address on a domain of the
  owner's. Cloudflare's own `r2.dev` address is for trying, not for a site, and
  the screen says so when it is given.
- **Test** writes a small file, reads it back from the public address and
  removes it, so a bucket that is not public is found before a page points to
  it.

### d10. Import from an existing Uhlaka installation

*David, 2026-11-29: "nu am putea avea in instalator un ecran de import from
previous uhlaka install?", then "da".*

A new installation offers, beside starting a new site, **Import from an
existing Uhlaka installation**: a backup file (ADR 0051), or the address of the
old installation and its owner's sign-in. The pages, sections, entries,
pictures and files, the style and the settings come over; the way visitors
reach the site is the new installation's (d2). The same screen moves a site to
another server, from a laptop to a server when it needs forms or a shop, from a
server to a static host, and brings back a site from its backup.

What does not come over is said before it starts: the key of a static host
(it is never in a backup, d3), and, from a served site to a static one, what a
static host does not do (d2's list).

*Built in step 7:*

- **The first page of a served installation** (ADR 0048 d4), opened by the
  first owner's link, offers **Import from an existing Uhlaka installation**
  beside the new site's form: **from a backup file** (a `.uhlaka-backup` from
  the old admin's Backups, up to 64 MB, as an upload in Backups) or **from its
  address** and its owner's email address and password. A site that came with
  its owner spends the link and opens the admin signed in as that owner (by the
  address), or asks them to sign in with their old password (by a file). A
  site that came without accounts, as one made on a computer has none, keeps
  the link, and the page goes on to make the owner's account, with the site's
  name and language already its own.
- **By the address**, the new installation signs in to the old one as its
  owner, asks for a backup there ("Back up now", so a copy of what was moved
  stays among the old installation's backups, made by hand), downloads it
  among its own backups as brought from elsewhere, signs out, and puts it back
  (ADR 0051 d5). Only calls every installation with backups already answers
  are used, so a site moves from an older version too. The password goes to
  the old installation only and is kept nowhere. The address is a served
  Uhlaka's (https, or http on the same machine); the old installation must be
  online, so a site on a computer moves by its backup file.
- **Backups**, on a site that already runs (a static site on a computer, or a
  server that replaces another), has **Bring the site from another Uhlaka
  installation** by the address, after a confirmation and a backup of what is
  there. A static site lists what needs a server before it starts (the list of
  the check before publishing). A new static site's **Deploy as static site**
  screen points there while no host is set.
- **The command line:** `uhlaka init <site> --mode=served|files
  --from=<file.uhlaka-backup>` makes a new site from a backup, of the kind
  asked.
- The kind of site, the static host and its key, and the backup settings are
  never in a backup (d3, ADR 0051 d1), so the new installation keeps its own.
- The terminal installer asks nothing new: the site is chosen in the browser,
  as ADR 0048 d4 sets it.

## Order of work

1. d1 to d5 for **a folder** and **Netlify** first, with the button and the
   status in the top bar: the whole way, end to end, on the simplest host and
   the most common one; d2's kind of site with it. *Built.*
2. Cloudflare Pages and GitHub Pages. *Built.*
3. FTP, FTPS and SFTP. *Built.*
4. d7 (the marks in the editor) and d8 (the copy elsewhere). *Built.*
5. d6. *Built.*
6. d9. *Built.*
7. d10, the import, as work of its own with the installer (ADR 0048). *Built.*

## Settled with the owner

- **d6 changes ADR 0019**, which chose "no third party" on purpose: an outside
  form service is a choice the owner makes, never the default.
- **Upload by itself** (d4) is on by default: a beginner expects that
  publishing a page shows it. Off, a person decides when visitors see a batch
  of changes.

## Known gaps

- d7's marks are on the blocks of the program that need a server (a form,
  search) and on the places of the record, plus a type's comments, the
  header's search box and the home page opened in the visitor's language. A block an extension adds is not marked: what it
  needs is the extension's, and the check before uploading still names the
  addresses extensions answer at. The marks follow what is set now: a form
  service given in Settings takes the forms' marks away.
- d8's "a site on one computer" is a static site: the way a static site is
  made (ADR 0087) puts its database on the person's computer. A dynamic site
  on a laptop is not told. A backup missed while the computer was off was
  already made as soon as Uhlaka runs again (ADR 0051 d2), so nothing new
  was needed for the nightly copy; the copy in a folder is written beside the
  one kept by the site, whole under another name first, so a sync app never
  takes half a file, and the same number is kept there.

- Cloudflare Pages' upload of files is the API Wrangler uses; Cloudflare
  documents uploading through Wrangler rather than the API itself, so it may
  change under us. Wrangler is not required on the computer. Wrangler names
  each file by a BLAKE3 hash of its bytes; Bun has no BLAKE3, so Uhlaka names
  them by SHA-256 cut to the same 32 letters. Cloudflare takes either: the
  name is only a key. A site uploaded by Wrangler and then by Uhlaka sends
  every file once more, the first time.
- GitHub Pages serves a repository's site under its name
  (`owner.github.io/repo/`), where the site's links from the root lead
  nowhere. Uhlaka does not rewrite them: step 3 of the screen says so, and
  offers the two ways that work, an address of the site's own (sent to
  GitHub as `CNAME`) or a repository named `owner.github.io`. If an own
  address is not set, the host's address is not offered as the site's.
- The host's limits (Cloudflare Pages: 25 MiB a file, 20,000 files; GitHub
  Pages: 100 MB a file, about 1 GB in all) are the ones the hosts publish,
  written into Uhlaka; Netlify and an account on a server have none it
  checks. They are measured by the check before uploading (d4, d9), on the
  files the host would get, so a site whose files went to a storage of their
  own is measured without them.
- The files' storage (d9) is told what it holds by listing it: a key already
  there is not sent again, even from another computer. Uhlaka lists and
  removes only the keys it names itself (the library's names, made from the
  bytes) under the storage's folder, so other files in the bucket stay.
- GitHub Pages is turned on for the branch by Uhlaka when the key may do it;
  when it may not, the upload stops and says to turn it on in the
  repository's Settings → Pages.
- FTP and FTPS are spoken by Uhlaka itself, over Node's sockets. SFTP goes
  through ssh2 (MIT), the second dependency at run time (owner, 2026-11-29:
  "Da: FTP/FTPS ale noastre, SFTP cu ssh2"); SSH is not written by hand.
- An SSH server has no authority that vouches for it: Uhlaka keeps the
  fingerprint of the server's key the first time Test reaches it, and stops an
  upload when the key differs. An FTPS certificate is checked as a browser
  checks it; one this computer does not trust (a shared host's own, or one
  made for another name) is named with its fingerprint, and the owner may
  trust that fingerprint, and only it.
- SFTP takes a password or a private key without a passphrase; a key with a
  passphrase, and the SSH agent, are not used yet.
- An upload to a server sends the files one by one: a visitor in the middle
  of it may see a page new and the next one old. The order (files first,
  pages last, removals after) keeps links from leading nowhere meanwhile.
- Signing in to a host with its own "Connect" button (OAuth) instead of a key
  needs Uhlaka registered as an app with each host, and a key works without
  it. Left for later.
- Going back to an earlier version of the site on the host is done as today: bring
  the version back in Versions (ADR 0028), then upload.
- Search on a static host (an index and a small script in the page) is not
  proposed: it would be a second script on the site (ADR 0074 d4).
- d6, as built: the address is kept as the service gives it, https only,
  with no query or `#` (`https://formspree.io/f/abc123`); choosing it clears
  a Uhlaka form service's address, so comments then have nowhere to go on a
  static host, and the check says so. Each field is sent under its label in
  the main language, except the first email field, sent as `email`, the name
  these services read as the address to answer; the consent is sent as
  `Consent` with the words the page showed. The services' own names go with
  it: `_gotcha` for the trap field robots fill, `_subject` with the form's
  title, and `_next`, the page to come back to at `#…-sent`, only when the
  site's public address is set (Formspree follows it on paid plans only; the
  others show their own page or follow their own setting). A service that
  needs a key in a hidden field (Web3Forms' `access_key`) is not supported
  yet. Forms have no file fields yet, so nothing is said about files.
