# ADR 0150 — The import: a category into a type the site has, the fields of Advanced Custom Fields, galleries, and products in other languages

- **Status:** Accepted (David, 2026-12-19: "fa-l atunci", after asking whether it was recommended)
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18: ADR 0146 d2 items 17, 18 and 19, built in
  their own thread ("da")
- **Builds on:** ADR 0009 (the WordPress import), ADR 0016 (a category that
  is a section of its own), ADR 0017 (the gallery block), ADR 0109 (rules and
  repeating groups), ADR 0117 d7 (translations from Polylang and WPML),
  ADR 0136 (a WooCommerce shop imported)

ADR 0146 d2 lists what a WordPress site expects before beta 1. For the
import that is three things the earlier records left out: a category (or a
kind of entry) brought into a type the site already has, with the custom
fields Advanced Custom Fields (ACF) gave its posts (ADR 0016's "Not done
here"); a WordPress gallery brought as a gallery block, not as loose pictures
(ADR 0017); and a WooCommerce shop's products in their other languages, as
pages and posts already come (ADR 0136).

## Decisions

### d1. A category or a kind goes into a new type, or into one the site has

On the import screen, a ticked category (ADR 0016) or kind of entry
(ADR 0009 d10) shows "… goes into", with "A new content type" first and then
each of the site's types that does not sell (and not the posts). On the
command line, `--categories=projects:work` and `--types=portfolio:work` say
the same; a name alone is a new type, as before.

Into a type the site has, the entries take its address (`/work/<slug>/`),
and the old addresses lead there. A type that keeps categories keeps the
post's other categories and its tags; one that does not loses them, and the
owner is told, as before. An import run again, whose type the first run
made, brings what is new into that same type rather than refusing it. A new
type whose address another type of the site holds is not made, and the
owner is told to choose that type instead.

### d2. The fields of Advanced Custom Fields become the type's own fields

ACF keeps each value in the post's meta under the field's name, and its
field key (`field_…`) under the same name with `_` in front; that pair is
how its fields are told from any other meta. The field itself (label, kind,
options) is read from the export's `acf-field` items. When the export does
not carry them, the field is read from its values (a day written `Ymd` is a
date, `0`/`1` a yes or no, an attachment's number a picture or a file, a
list of posts brought links to them), and its label from its name.

| ACF | Here |
| --- | --- |
| text, e-mail, colour, time | short text |
| text area, editor (WYSIWYG) | long text (the editor's paragraphs as lines) |
| number, range | number |
| date, date and time | date (the hour is left out, and said) |
| true / false | yes or no |
| select, radio, button group | choice, its labels (more than 30, or several chosen: short text) |
| checkbox | short text, the labels joined by commas |
| image | picture (copied as every other picture) |
| file | file (still on the old site, as linked files are, ADR 0009) |
| URL, link, oEmbed, page link | link (a page link to the page's address here) |
| gallery | a repeating group of one picture each |
| relationship, post object | links to entries, when every entry linked is of one type brought in this import or into a type the site has |
| repeater | a repeating group (ADR 0109 d2), with the fields a group takes |
| group | its fields beside the others, named "Group: Field" |
| flexible content, clone, map, user, taxonomy, password | left out, and named |

A field the type has already, by key or by label and of the same kind,
takes the value; the others are added after the type's own, up to its 12
fields (and a group's 8 fields and 50 items), and what does not fit is
named. No rule (`required`, `unique`) is set on an imported field, so no
entry is held back by one. A translation (ADR 0117 d7) carries its own words
for the type's text fields.

Pages and posts have no fields of their own here (ADR 0010): their ACF
fields are named, with the advice to bring their category as a section.

### d3. A WordPress gallery is a gallery block

A gallery of the block editor (`wp-block-gallery`, older ones with
`blocks-gallery-grid` too), the classic editor's `[gallery ids="…"]`
(inside a paragraph as well), a classic gallery's markup and Jetpack's tiled
gallery and slideshow become one gallery block: the pictures in their order,
each with its caption, the gallery's own caption as its words above. A
slideshow sets the block's `slide`. A gallery block holds 48 pictures; a
larger gallery goes on in the next block.

### d4. A WooCommerce shop's products in other languages

As pages and posts (ADR 0117 d7), a product's translation from WPML or
Polylang comes beside the product, as its translation in that language: its
own title, address, description, words, gallery and table of attributes.
Price, stock, variants, categories and tags are the main product's, since
WPML keeps them the same in each language. A product written only in
another language comes in that language alone (ADR 0117 d6). Reviews written
on a translation are the product's. The old addresses of each language lead
to the same product here (`/ro/product/cana/` → `/ro/products/cana/`). A
site that does not have the language leaves it out, and says so, as for
pages.

## Consequences

- ADR 0016's "Not done here" and ADR 0017's and ADR 0136's items are built
  (struck through there, with this record).
- `ImportPlan` gains `into` (the site's types that gain fields) and each
  entry may carry `fields`; `planImport` takes `siteTypes`. The ACF reader is
  `src/import/acf.ts`, which, like the rest of the plan, touches no database
  and no network.
- Not here: ACF's options pages and its fields on terms or users (nothing of
  a page or an entry holds them), and ACF's own JSON export of field groups
  as a second file: the values in the WordPress export are enough to read
  the fields from.
