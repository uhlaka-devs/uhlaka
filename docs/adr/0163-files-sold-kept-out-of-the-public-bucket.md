# ADR 0163 — Files sold and pictures in reviews kept out of the public bucket

- **Status:** Accepted (David, 2026-12-22: "da", to moving the files sold to a private place before beta 1)
- **Date:** 2026-12-22
- **Asked by:** David, 2026-12-22, thread "Move digital products to private
  storage", after the program's security check before beta 1
- **Changes:** ADR 0100 d2 (what an S3 storage holds), ADR 0126 d2 (where a
  product's files are kept), ADR 0135 d7 (where the pictures in reviews are kept)
- **Builds on:** ADR 0100 d1, d2 and d6, ADR 0126 d2, ADR 0135 d7

Until now the files a product gives (ADR 0126 d2) and the pictures in
reviews (ADR 0135 d7) were kept wherever the library's files were. In the
folder on the server that is safe: the site serves a file there only when
the library lists it. In an S3 storage it is not: visitors read that bucket
directly at its public address, so anyone who had a file's name could
download a file that is sold, without paying, and a pending review's
picture could be read before it was shown.

## Decisions

### d1. Never in the public bucket

The files sold and the pictures in reviews are kept apart from the
library's files whenever those are in an S3 storage:

- **by default, in the folder on the server** (the folder the library
  would use, `mediaFolder`), with nothing to set;
- **or in a private bucket the owner names** (`privateBucket` in the
  storage's settings): the same service, keys, region and folder, another
  bucket, which nobody reads without the key. For a site run on more than
  one server, or on a server that keeps no disk (a database on another
  host and no volume).

The bucket for files sold may not be the public one. **Test** also writes a
small file in it, reads it back with the key, and refuses the bucket when
the file can be read without the key at the public address or at the
storage's own.

On disk, in memory and in R2 on Cloudflare (read only through the Worker,
ADR 0116 d4) nothing changes: the files sold stay beside the library's.

### d2. Shops that already have files in the public bucket

Each time the site opens with its library in an S3 storage, the program
moves the files sold and the review pictures it finds in the public bucket
to where they are kept now, in the background: each is written there and
read back whole before it is deleted from the public bucket. A file the
library also keeps (the same bytes uploaded to the library) stays there,
since it is the library's. Until a file is moved, it is still sent to
buyers from where it was, so nothing stops working. With nothing left to
move, this costs one listing of the bucket.

Moving the library to the storage or back, and naming another private
bucket or none, moves the files sold to their new place the same way, each
checked, before the site uses it.

### d3. Backups

Backups carry the files sold as before (ADR 0100 d6); putting one back puts
them where they are kept now, never in the public bucket.

## What this does not do

- It does not move the pictures in reviews into backups: they were not in
  them before either (ADR 0135 d7).
- A file sold is still served only through the order's download link
  (ADR 0126 d2), whatever its place; a private bucket is never given out by
  address, not even signed.
