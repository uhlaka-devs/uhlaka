# ADR 0100 — The media library on disk, its sizes made by the server, and the point that stays in sight

- **Status:** Accepted (David, 2026-12-04: "accept"). Asked by Liviu, 2026-12-02: "decizia o iau eu acum. implementam tot ceea ce este necesar"; point 7 of the plan in `uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`
- **Date:** 2026-12-02
- **Builds on:** ADR 0005 d8 (each picture at the size that fits), ADR 0046 (documents, sound and video), ADR 0051 (backups), ADR 0072 (the details of a file), ADR 0086 d9 (the files in a storage of their own), ADR 0098 d5 (schema version and numbered migrations)
- **Changes:** ADR 0005 d8: the smaller copies are made by the server, not by the browser (d3)

The comparison of 2026-12-01 put three things about the media library below
WordPress and the other CMSs it was measured against:

- **Every file lived in the database**, as a BLOB in `media` and
  `media_variants`. A site with a few gigabytes of pictures had a database of
  a few gigabytes: slow to back up, slow to copy, and every picture a visitor
  asked for was read from it. A 100 MB video was read into memory whole.
- **The smaller copies were made by the browser** (ADR 0005 d8), so a
  picture that came any other way (an import, the API, an extension, an AI)
  had none, and pictures stored before were redone only when someone opened
  the media screen.
- **A picture cut to another shape** (a card, a hero, a gallery) was cut
  around its middle. Craft and others let the editor choose the point that
  stays in sight.

Bun 1.4, which Uhlaka already runs on, has an image library of its own
(`Bun.Image`): it reads PNG, JPEG, WebP and GIF, turns a phone's photo the
way it was taken, resizes, and writes WebP and JPEG on every system. It
writes AVIF only where the system has an AV1 encoder, which Linux servers
usually do not. So the server can make the copies with no new dependency,
and the program stays one file.

## Decisions

### d1. The files on disk; the database keeps what they are

The database keeps each file's row (its name, made from its bytes, its name
in the library, its size, when it came, its words, its point), and the
bytes go to a folder:

- **Where:** `UHLAKA_MEDIA` when it is set; beside a site that is a file, a
  folder named after it (`site.db` → `site-media/`); for PostgreSQL or MySQL,
  `media/<kind>-<database>/` in the folder the program runs in (on a server
  installed by `install.sh`, `/var/lib/uhlaka/media/postgres-uhlaka/`). Two
  sites never share a folder.
- **How:** each file under the first two letters of its name
  (`ab/abcdef….png`), so no folder holds a hundred thousand files; written
  whole under another name first and then renamed, so a visitor never gets
  half a file. Only names the library gives are read or written: nothing a
  visitor asks for leaves the folder.
- **Order:** the file is written before its row, and a row is deleted before
  its file. A failure in between leaves space taken, never a picture that
  does not show.
- **Sent as it is read.** A file goes to the visitor from the disk, the part a
  player asks for (ADR 0046), and is never all in memory. A served site's
  build only learns that a file is there; it no longer holds the pictures'
  bytes.
- **An existing site moves its files at the update**, as step 3 of the schema
  (ADR 0098 d5), after the backup that every step is preceded by. The step
  writes each file, reads it back, and only then drops the `bytes` columns;
  a SQLite file then gives the space back (`VACUUM`). Cut short, it runs
  again from the start and writes the same files again, which is harmless:
  a name is made from the bytes.

### d2. An S3 storage, as an option the owner chooses

Under the media library, the owner sees **Where the files are kept**: on this
server (the folder of d1), or **in an S3 storage** (Cloudflare R2, Amazon S3,
Backblaze B2 and others). The settings are those of the static site's
storage (ADR 0086 d9): address, bucket, region, folder, key and secret (shown
as `***`), and the public address on a domain of the owner's. The same code
reads and writes them, and the keys are the same (`<folder><name>`), so a
static upload to the same bucket finds the files there already.

- **Test** first, as for the static site: a small file written, read back
  from the public address and removed. Moving is offered only after it works.
- **Moving** copies every file there, reads each back, and only then switches
  the site to the storage and removes the copies on the server. It runs in the
  background with its progress shown; the site keeps the old place, with
  every file, until the last one has arrived. **Move the files back** does
  the same the other way.
- **Visitors read the pictures from the storage's public address**: every
  address of a picture and its copies in the pages, the feeds, the sitemap and
  the JSON points there. Documents, sound and video stay at the site's own
  address, which reads them from the storage: the pages' policy lets sound and
  video come only from the site (ADR 0001 d3).
- While the files are in a bucket, another bucket, folder or address is
  refused ("move them back to the server first"); the key and secret may
  change.
- The choice belongs to the server, like the backup settings: it is not in a
  backup.
- It is what a site with several servers needs: the folder of d1 is one
  server's.

### d3. The sizes and WebP made by the server, whatever way a picture comes

Every picture stored by any way in (the admin, a WordPress or Uhlaka import,
the API, an extension) gets its smaller copies at once, made by the server
with `Bun.Image`: 480, 960 and 1600 pixels wide (those narrower than the
picture), as WebP at quality 80, in the picture's proportions, turned the way
a phone took it. A picture's size is read the same way, so a phone's
portrait photo is known as portrait.

- **The browser no longer makes them.** The admin still makes a photo light
  before uploading it (ADR 0005 d3: no wider than 2400 pixels, without where
  it was taken); the server does the rest. The call that took a browser's
  copy is gone.
- **Pictures stored before** get theirs when the server starts, one after
  another, in the background; nobody has to open a screen. A copy a browser
  made before (a WebP, or a JPEG) is kept.
- A GIF (which may move), an AVIF (which Bun cannot read on Linux) and bytes
  Bun cannot draw keep one size, as before; the site still knows their size
  from their bytes.
- **A content file** (ADR 0057) no longer carries the copies: the site that
  imports it makes them. A file from before carries them, and they are not
  read.

### d4. The point that stays in sight

In the details of a picture (ADR 0072), an editor clicks on the picture where
it must stay in sight when a page shows it cut to another shape (a face, a
product). Three small previews (wide, square, tall) show the result before it
is kept; the arrow keys move the point for whoever does not use a pointer;
**Back to the middle** takes it away.

- Kept as two whole numbers from 0 to 100 (from the left, from the top), in a
  table of its own, `media_focus`, which a backup holds.
- Every picture a page draws gets `object-position` at that point, wherever
  a block or a template cuts it: cards, the gallery, the hero, a group's
  background, an entry's cover, the picture around the page. The middle sets
  nothing.
- It goes with the picture in a content file and back in an import.

### d5. What a backup holds stays the same

A backup carries each file as it always did, as its row's `bytes`: read from
where the files are kept, or from the database before step 3 moved them.
Putting one back writes each file to where the files are kept now, and the
files the backup does not name are removed. So a backup made before this ADR
goes back into a site after it, and the other way round, by the steps of
ADR 0098.

## Order of work

1. d1 to d5, in one piece of work, with the guide (the media library, and
   where the files are kept) in `uhlaka-website`. Merged after ADR 0098, whose
   schema version and steps it uses.

## Known gaps

- **AVIF** is not written: Bun writes it only with the system's AV1 encoder,
  which a Linux server usually lacks. WebP is what every browser reads.
- **A picture's original** is kept as it came. One that came from an import
  or the API, rather than the admin, keeps its size and anything its file says
  (a photo's location): the admin's own upload removes it before it is sent.
- **The library's other files** stay in the database: the pictures of people
  (`user_pictures`), the files an extension makes (`extension_files`) and the
  fonts' files (`font_files`). They are small, few, and part of the site's
  own data.
- **The static site's storage** (ADR 0086 d9) is set apart from this one, even
  when it is the same bucket; using one setting for both is left for later.
