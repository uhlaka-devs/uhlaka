# ADR 0169 — A library of documents

- **Status:** Accepted (David, 2026-12-29: "facem cum propui tu", to the question whether to accept it)
- **Date:** 2026-12-28
- **Asked by:** David, 2026-12-28, agreeing with a plan for a document
  library in Uhlaka and Zveltio ("si da, eu sunt de acord"): in Uhlaka it is
  built into the program, not as an extension, in four steps, ending with the
  import of WP-Filebase
- **Amended:** 2026-12-29, d12 (a trash for documents; David, to the
  question whether deleted documents should go to a trash: "da"), d5 (a
  folder's folders, the formats before and after 2007) and d10 (the old
  addresses of documents copied from WordPress), from the beta 4 repairs
  David asked for ("da, fa-le")
- **Changes:** ADR 0046 d1 (old Office formats taken), d6 (documents in
  Media); ADR 0047 d1 (the Documents block may show a category)
- **Builds on:** ADR 0046 (documents in the library), ADR 0047 (the
  Documents block), ADR 0100 (where files are kept), ADR 0107 d6 (who sees a
  block), ADR 0142 (redirects), ADR 0155 (the trash), ADR 0163 (files kept out
  of the public bucket)

## Context

Public bodies, schools, associations and companies publish many documents and
replace them often: decisions, forms, price lists, reports. On WordPress they
do it with a plugin, often WP-Filebase: files in categories, a new version
dropped over the old one, an address that keeps working, and lists of a
category placed in pages with a shortcode.

Uhlaka's library takes PDFs and office files since ADR 0046, but read in the
code on 2026-12-28 it lacks what such a site needs:

- a file has no category or folder (`media` holds a name, a label, a size and
  a date);
- a file has no versions: its address is made from its bytes
  (`/media/<hash>.pdf`), so a new version is a new file at a new address, and
  every page linking to the old one has to be changed (or the old one is
  replaced everywhere, ADR 0149 d6);
- `.doc`, `.xls` and `.ppt`, which old sites hold by the hundred, are refused;
- the Documents block lists at most 30 files, each chosen by hand;
- the WordPress import brings images only: links to documents stay pointed at
  the old site;
- WP-Filebase keeps its categories and files in its own tables and folder, so
  the WordPress export file does not carry them at all.

An extension cannot reach the media library today, so the base belongs in the
program.

## Decisions

### d1. A document in Media has a category, versions and a fixed address

Every file of kind *document* in Media (PDF, office files, archives) is a
**library document**: besides the file, it has a title, a category, an
address that does not change, and its earlier versions. Pictures, sound and
video stay as they are.

Media shows documents in their categories. There is no new item in the
admin's menu.

### d2. Categories

Categories are a tree (a category may sit in another), named by the author,
each with an address part made from its name. A document is in one category,
or in none. A category that still holds documents or categories is not
deleted.

### d3. The fixed address

A document is served at `/media/documents/<name>`, where the name is its file
name made safe for an address (`price-list-2026.pdf`). Names are unique on the
site, whatever the category, so the same name always means the same document.

- The address leads to the document's **current** version, whatever version
  that is.
- Renaming a document, or a new version that changes its extension (`.xls` to
  `.xlsx`), gives it a new address; the old ones keep leading to it.
- `/media/` is already the site's own (`RESERVED_SLUGS`), so no page loses its
  address.
- The answer is **never kept for a year**, unlike files named by their bytes:
  `cache-control: public, max-age=0, must-revalidate`, with the version's hash
  as `ETag`, so a browser or Cloudflare asks again and gets a `304` while
  nothing changed, and the new version as soon as there is one.
- A document's own `/media/<hash>` address is not served by the site: pages
  link to its fixed address. A link to `/media/<hash>.pdf` written before this
  record keeps working (d8).

### d4. Versions

Dropping a new file on a document makes it the current version. The earlier
ones are kept, the last **10**, each with its date and who brought it; any can
be brought back, which makes it current again. Older ones are deleted.

Pages need no change: they link to the fixed address.

### d5. Replacing by name

Media takes many files at once, or a folder. Before anything is saved it
lists them: each file whose name a document already has, in any category,
will be a new version of it; the others will be new documents in the category
chosen. The author confirms the list, or takes files out of it.

- A file in the same office format from before or after 2007 counts as the
  same name (`report.xlsx` dropped on `report.xls`, and `doc`/`docx`,
  `ppt`/`pptx`): it becomes a new version, and the document takes the new
  extension (d3).
- A folder's own folders become categories inside the category chosen, as
  they are on the computer; a category of that name already there is used, so
  a folder uploaded again goes where it went the first time.

### d6. Published or withdrawn, and who may open it

A document is **published** or **withdrawn**. A withdrawn document's address
answers 404, and it leaves every list on the site.

A document may also be limited to visitors signed in, or to members of chosen
levels, as a block is (ADR 0107 d6, `who.people`). A visitor who may not open
it is asked to sign in; the answer is `private, no-store`.

Because the fixed address is the only way to a document and is never kept by
a cache (d3), withdrawing it or limiting it takes effect at once. For the same
reason the files of library documents are kept where the shop's files are
(ADR 0163): in the folder on the server, or in the private bucket of an S3
storage, never at the public bucket's address.

### d7. Old Office formats

Media also takes Word, Excel and PowerPoint files from before 2007 (`doc`,
`xls`, `ppt`). Like every other file, each is known by its bytes: an OLE2
compound file, told apart by the name of its main stream (`WordDocument`,
`Workbook` or `Book`, `PowerPoint Document`). They are downloaded, never
opened in the browser. Other old formats (`rtf`, plain text, `csv`) are still
refused: a browser may read text as a page.

### d8. Documents already in Media

On the first start of this version, every document already in Media becomes a
library document in no category, named by its label, published. Its old
`/media/<hash>` address keeps working and leads to the current version from
then on, so no published link breaks.

### d9. The Documents block shows a category

The Documents block (ADR 0047) shows either the files chosen one by one, as
now, or a whole **category**, with its subcategories or without. A category
list grows as documents are added, and offers:

- a search by title, which works without script for a short list and with it
  for a long one;
- sorting by title or by date, ascending or descending;
- pages of 25 when it is long.

The 30-file limit stays for files chosen by hand. A withdrawn document, or one
the visitor may not open, is not listed.

### d10. The WordPress import brings documents

The ordinary WordPress import (ADR 0009) copies the PDFs and office files a
page links to, or that the export lists as attachments, as it copies images:
each becomes a library document, and the page's links lead to its fixed
address. A file that cannot be copied is named in the import's notes and
still points at the old site.

Its address on the old site (`/wp-content/uploads/2024/03/report.pdf`) gets a
redirect (ADR 0142) to its fixed address, so the links other sites and search
engines kept still work once the domain points here (amended 2026-12-29, from
the beta 4 repairs David asked for: "da, fa-le"). Only an address on the old
site's own host, never one under `/media/`.

### d11. Importing WP-Filebase

WP-Filebase's categories, files and rights live in its own tables
(`wp_wpfb_cats`, `wp_wpfb_files`) and its own folder, so they come in a
**package**: a ZIP with a `documents.json` (categories, files with title,
description, date, category, hidden or not, roles, download count, original
path) and the files themselves. The import:

- makes the categories and documents, keeping WP-Filebase's ids so that its
  shortcodes can be read;
- limits to signed-in visitors a file or category that WP-Filebase limited to
  roles;
- turns each `[wpfilebase tag=list id=…]` / `tag=file` shortcode in the
  imported pages into a Documents block showing that category or that file;
- adds a redirect (ADR 0142) from each `/download/<path>` address to the
  document's fixed address.

Uhlaka defines the package and reads it; the WordPress side that writes it is
decided when this step is built (FileShelf, a GPL plugin that already reads
these tables, or a small exporter of our own).

### d12. Deleted documents go to the trash

Deleting a document asks first and puts it in the trash (ADR 0155), as a page
is. Until it is put back:

- its address answers 404 and it leaves every list, as a withdrawn one does;
- its name and every address it had stay its own, so a new file of that name
  is numbered and nothing else takes its address;
- it is not changed, and its category may be deleted.

Put back, it is as it was: at its address, with its versions, published if it
was, and in no category if its own is gone. The trash deletes it for good
after 30 days, or at once with "Delete for good" (for a document holding
personal data), with its versions, addresses and files. A document a page
links to is still refused, with the page named.

Its files take space until then: that is the cost of being able to bring it
back.

## Not done here

- Approval before publishing, publishing and withdrawing at a date.
- Searching inside the text of PDFs.
- Categories for pictures, sound and video.

## Order of work

1. d7, then d1–d6 and d8 (Media).
2. d9 (the Documents block).
3. d10 (the WordPress import).
4. d11 (WP-Filebase).
5. d12, and d5's formats and folders (beta 4).

Each step is its own pull request, with its guide in `uhlaka-website`.
