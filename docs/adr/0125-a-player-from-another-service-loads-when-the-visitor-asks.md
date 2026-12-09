# ADR 0125 — A player from another service loads when the visitor asks

- **Status:** Accepted (David, 2026-12-09: "da", to accepting it and merging)
- **Date:** 2026-12-08
- **Asked by:** David, 2026-12-08, thread "Check readiness for beta"
  ("acoperim acum tot … ce consideri tu ca ar mai trebui adaugat"): one of
  the features the check before beta found missing (ADR 0124), "consent for
  external content (YouTube/Maps embeds)"
- **Builds on:** ADR 0001 d3 (a page asks nothing of anyone else), ADR 0047
  (players from other services), ADR 0107 d2 (the site's own small script)

A video, a sound or a map from YouTube, Vimeo, Spotify, SoundCloud, Google
Maps or OpenStreetMap (ADR 0047) is that service's player, in a frame. The
moment the frame loads, the service may set cookies and learns who visited
which page, even with `youtube-nocookie.com` and Vimeo's `dnt=1`. In the
European Union that needs the visitor's consent first (the ePrivacy rules and
the GDPR), and the courts have held site owners responsible for what such a
player sends. WordPress leaves it to a plugin (Borlabs, Complianz, "Embed
Privacy"); Uhlaka does it itself.

Everything else on a Uhlaka page already comes from the site: its fonts
(Google's too, ADR 0085 d6), its pictures, its statistics without cookies. So
the players are the only thing that asks another service, and the only thing
that needs asking the visitor.

## Decisions

### d1. A card first, the player when the visitor presses Load

On the site, each player is drawn as a card of the player's size: it names the
service, says that loading it lets the service set cookies and see the visit,
and has a **Load it** button and an **Open on <service>** link. Pressing Load
puts the player in the card's place, in the same sandboxed frame as before
(ADR 0047). Until then the page asks the service for nothing: no frame, no
picture from it (not even YouTube's still, which would be a request too).

It is the site's own small script that does it (ADR 0107 d2), linked only by a
page that has a card. Without the script the button stays hidden and the link
still opens the player on the service's own address. The player's address is
the one the site made (ADR 0047), carried on the card; nothing the author
typed is put in the frame.

Each player asks for itself, and the choice is not kept: the next page asks
again. Nothing is stored in a cookie or in the browser, so there is nothing to
withdraw, and no banner is needed for it.

### d2. The card speaks the site's language

The card's words are the site's (`site.embedAsk`, `site.embedLoad`,
`site.embedOpen`), translated by language packs like every other word a site
says (ADR 0021).

### d3. The owner may turn it off

Settings → Site has **Ask visitors before loading a video, a sound or a map
from another service**, on for every site, new and old. Turned off
(`embedsAtOnce` in the site's settings), players are drawn at once, as before
this ADR: for an owner whose visitors need not be asked, or who asks through
a tool of their own. The hint says what turning it off means.

### d4. In the editor, the player itself

The owner sees the real player in the editor, so they can check it is the right
video or place. Only visitors get the card.

### d5. No site-wide consent banner

Uhlaka sets no cookie that needs consent: a visitor's session and the cart are
strictly necessary, and statistics use none (ADR 0053). So it draws no banner.
An extension that brings something that does need consent asks for it itself;
a shared consent banner extensions could use is left for when one needs it.

## Not done

- Remembering "always load from YouTube" for a visitor: it would need a place
  to keep the choice and a way to take it back, for a click saved.
- A still picture from the service on the card: fetching it is a request to
  the service; the site could keep a copy, later.
