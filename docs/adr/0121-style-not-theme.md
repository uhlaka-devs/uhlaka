# ADR 0121 — A style, not a theme: the name everywhere, and why Uhlaka has no themes

- **Status:** Accepted (David, 2026-12-07: "da. si cred ca ar trebui sa si
  redenumim. nu ii mai zicem tema ci stil si explicam in documentatie ce
  reprezinta si care e diferenta fata de conceptul clasic de tema, de ce
  uhlaka nu are nevoie de teme")
- **Date:** 2026-12-07
- **Builds on:** ADR 0001 d7–d8 (content and look apart; a theme is a data
  document), ADR 0006 d3 (the same markup under every look), ADR 0035
  (layouts), ADR 0076 (what stays in the program, what becomes an
  extension), ADR 0082 d1 (one style per site, ready-made styles to start
  from), ADR 0090 (ready-made templates), ADR 0107 d1 (ready-made parts)
- **Amends:** ADR 0082 d1, where the document, its file, the content file and
  the API kept the name theme. Only the admin's words had changed.

Since ADR 0082 the admin says **style**. Everything around it still said
theme: the `themes/` folder, the `uhlaka theme` command, the `theme` of a
content file, `/api/theme`, the guides for agents and extension authors, and
part of the user guides. A person who comes from WordPress reads "theme" as
what it is there: a program that decides the markup, adds features, and
takes things with it when it is changed. Uhlaka has nothing of that kind. The
word promised the wrong thing, and David asked for it to go.

## Decisions

### d1. Uhlaka has styles; it has no themes, and does not need them

A **style** is one data document: colours for the light and the dark,
typefaces, spacing, corners, text sizes and widths (the tokens), the look of
each kind of block and its variants, and how the header, the menu and the
footer are arranged. It holds no code, no template and no CSS text: the site
makes the stylesheet from it. A site has one style; the ready-made ones
(Plain, Studio, Blueprint) and the colour palettes are starting points, and
any style can be turned into any other.

A classic theme, as WordPress has it, is code: templates in PHP, a
`functions.php`, its own CSS and scripts. It decides the markup of every page,
often adds features (sliders, shortcodes, custom post types, a page builder of
its own), and has its own options page. So it can break the site, needs
updates and security fixes, and changing it can lose content and settings
that only it understood.

What a theme does in WordPress is split in Uhlaka, each part with its own
builder:

| A WordPress theme brings | In Uhlaka |
| --- | --- |
| Colours, typefaces, spacing, how blocks look | the **style** |
| How a page is arranged (sidebar, widths) | **layouts** (ADR 0035) |
| How a type's list and each entry look | **templates** (ADR 0090) |
| Ready-made sections and pages | **Ready-made** under "Add a block" (ADR 0107 d1); starter sites (ADR 0123, proposed) |
| Features (forms, shop, sliders, members) | the program and extensions, never the look (ADR 0076) |

*Why no themes:* the markup is the same under every style (ADR 0006 d3), so a
change of style can never lose a page, a field or a feature; there is nothing
to install or update, nothing that runs, nothing a beginner can break. A
person picks a style and changes what they like, which is what most people
choosing a WordPress theme wanted.

### d2. The name everywhere

| Before | Now |
| --- | --- |
| folder `themes/` | `styles/` |
| `"spec": "uhlaka.theme/1"` | `"uhlaka.style/1"` |
| the `theme` of a content file | `style` (`{ draft, published }`) |
| `PUT /api/theme`, `POST /api/theme/publish`, body `{ theme }` | `/api/style`, `/api/style/publish`, body `{ style }` |
| `uhlaka theme <site.db> <theme.json>` | `uhlaka style <site.db> <style.json>` |
| `#at=theme` in the admin's address | `#at=style` |
| the activity log's area `theme` | `style` |
| in the code: `Theme`, `parseTheme`, `themeCss`, `src/core/theme.ts`, `ThemeBuilder.svelte`, `data-theme-*` | `SiteStyle`, `parseSiteStyle`, `siteStyleCss`, `src/core/sitestyle.ts`, `SiteStyleBuilder.svelte`, `data-site-style-*` |

In the code a style is a `SiteStyle`, not a `Style`: `style` already names a
block's own look (ADR 0001 d7, `BlockStyle`, `src/core/style.ts`), and the
two must not be confused. In files, addresses and commands the short word
reads well and is used.

The words in the admin's languages follow: "Temă" in the activity log is
"Stil", and a block reset "follows the style".

### d3. The old names are still read

Sites, content files, scripts and agents made before keep working:

- a style whose `spec` is `uhlaka.theme/1` (or `thecms.theme/1`, ADR 0066) is
  read, and written again as `uhlaka.style/1`;
- a content file with `theme` in place of `style` is read as if it said
  `style`; the schema lists `theme` as deprecated;
- `/api/theme` and `/api/theme/publish` answer as the new addresses, with the
  same rights (owners only), and a body's `theme` is taken;
- `uhlaka theme` does what `uhlaka style` does;
- `#at=theme` opens the style;
- lines already in the activity log under `theme` are shown as Style.

What is not renamed, because no person or agent reads it: the two keys under
which the database keeps the style (`theme` and `theme:published` in `meta`).
Renaming them would take a migration, and a site rolled back to an older
program (ADR 0098 d7) would no longer find its style.

### d4. Where "theme" stays right

- Speaking of other systems: WordPress themes (the import says "a plugin or
  theme of the old site"), block themes, Astro themes in a comparison.
- The ADRs before this one, which are records: they keep their words.
  ADR 0004 is still "The theme builder", ADR 0085 "Everything a theme
  offers"; this ADR is where the name changed.
- `theme-color`, if a page ever carries one: a web standard, not ours.

### d5. Said in the guides

A user guide, **Styles, not themes** (Design), says what a style is, how it
differs from a classic theme, and why Uhlaka does not need themes, with the
table of d1. The guides for agents (`AGENTS.md`), for extension authors and
the command list use the new names; the start pages say style.

## What this does not change

- The style itself: the same document, the same fields, the same builder.
- What a site looks like: nothing moves on any page.
- Extensions: none brings a style, and their manifests have no theme field.
