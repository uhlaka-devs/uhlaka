# ADR 0118 — The header on a phone: a few choices on the one header, not a second header

- **Status:** Accepted (David, 2026-12-07: "da", to the recommendation "no
  second header, but a few 'On a phone' choices for the existing one: what
  stays beside the menu button, for example Call, the cart or search; a
  smaller logo; whether the header's button shows")
- **Date:** 2026-12-07
- **Builds on:** ADR 0006 (header and footer), ADR 0008 (the menu without
  script), ADR 0082 (one style, Design), ADR 0085 d1 and d3 (the header and the
  menu), ADR 0107 d3 (a block's values on a phone)
- **Answers:** ADR 0085's "Not yet": "A second header for the phone, built
  apart"

The popular themes (Astra, Kadence, Blocksy) let a site build a whole other
header for phones. What people change there is small: a Call button beside the
menu, the cart and search kept in sight or put away, a smaller logo, the
header's button shown or not. A second header would be a second thing to keep
in step with the first in every language and every style, and ADR 0085 d1
asks for choices from a closed list, not a builder.

## Decisions

### d1. "On a phone": four choices of the style

Under Design → Header and menu, a group **On a phone**, after "How it looks":

| Choice | Kept in | Values |
| --- | --- | --- |
| Search | style: `layout.header.phone.search` | beside the menu button (absent, as before) or in the open menu (`menu`) |
| The cart | style: `layout.header.phone.cart` | the same |
| A smaller logo | style: `layout.header.phone.logo` | as on a wide screen (absent) or `smaller` (1.75rem high, the name in the text's size) |
| The header's button | style: `layout.header.phone.button` | in the open menu (absent, as before), beside the menu button (`beside`), or not shown on a phone (`hidden`) |

Search and the cart are offered only while the header shows them, and the
button only while the site has one. The first value of each list is how the
header looked on a phone before, and is kept as an absence: a style written
before draws as before, and the ready-made styles keep their look.

### d2. A Call button, from the business details

| Choice | Kept in | Values |
| --- | --- | --- |
| A Call button | site: `header.call` | on or off |

What the header **says** is the site's (ADR 0085 d3), so the Call button is
kept with the site, as search and the cart are. It calls the phone number of
the business details (Settings → Site, "Your business"), as a `tel:` link with
an icon and the words "Call us" for screen readers, and is drawn only while
there is a number. It shows only on a phone, beside the menu button; a wide
screen has room for the number in the bar above the header (ADR 0085 d3).

### d3. CSS only, the same markup under every style

Everything is drawn by the style's stylesheet up to the one phone width
(48rem, ADR 0107 d3), without script, as the menu is (ADR 0008):

- Search or the cart **in the open menu**: hidden in the header's row, shown
  once the menu's checkbox is ticked: under the menu when it opens under the
  header, at the foot of the panel when it opens from the side or over the
  whole screen (ADR 0085 d3), where search opens upwards.
- The header's button **beside the menu button**: the header carries a copy of
  the button, hidden until the style shows it; the one in the menu is then
  hidden. A button that opens a pop-up (ADR 0107 d4) has no copy, so it stays
  in the menu: its pop-up is marked in the frame once (ADR 0113).
- The markup is the same under every style (ADR 0006): the Call button and the
  copy of the button are in every header that has them, hidden by default.

The editor's phone view shows all of it, as it is CSS on the same page.

*Why not a second header:* the four choices are what people change; a header
of its own for phones doubles what an owner keeps and translates, and breaks
under another style, which ADR 0085 d3 set out to avoid.

## Not yet

- A different arrangement of the header's parts on a phone: one row with the
  name first, as today.
- A Call button on a wide screen: the bar above the header holds a number
  there.
