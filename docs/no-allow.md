# Signed in means signed in: no per-world Allow (2026-12-16)

## NA1. The decision

The owner, 2026-12-16, word for word: "if logged in it should do what you asked without any login prompt. It can
still ask, "are you sure?" but if the user is logged in with bitbrowser and its clear that they are acting as
themselved in the world then no extra login should be needed. We can always add this back in later if we need to".

The orchestrator's reading, on his behalf, the same day:
- A signed-in visitor gets no per-world Allow, sign-in or connect step before a world acts as them.
- Where the action itself matters, BitLogin may ask one clear "are you sure?" naming the action and the world. For
  money it always does: what, how much, to whom.
- Stated for BitBrowser, applied wherever the visitor is signed in and BitLogin's frame has its storage. In other
  browsers the browser's own storage prompt stays only where the browser requires it.

**It can be added back later.** Nothing here removes the grant machinery: a world allowed the old way stays allowed,
and the per-world Allow can be put back in front by one switch (NA5).

## NA2. What asks, and what doesn't

Decided by the orchestrator, 2026-12-16 ("my call for the owner"):

| What the world asks for | Asks? |
| --- | --- |
| Being known: key, name, picture | No (already so, storage-access.md SA8) |
| Reactions | No |
| The world's own saves for the person | No |
| Chat and messages in a room the person joined; DMs the person writes in the world | No: pressing Send in the world is the intent |
| Posting, profile, follows, files | Yes, per action, with "Don't ask again in this world" |
| Paying | Always, naming what, how much, to whom and the world; never "Don't ask again" |

- "Don't ask again in this world" moves that world to no-ask for posting, profile, follows and files. The account page
  undoes it, world by world.
- An app the person already approved to sign in the background (sign-in-window.md §SW9) keeps that.
- A daily cap, where one is set, still holds.

## NA3. Who draws "are you sure?"

Only BitLogin: never the world's own page, since a world that draws its own confirm can answer it with no one there.
- The panel, over the world, where a listed client frames it (sign-in-window.md §SW19), with its guards: a press in
  the first 900 ms is ignored, and the panel must be in view.
- BitLogin's window, where there is no panel.
- In VR, for the owner's own families only (bitblocks.network and bitportal.network), the world's VS2 card, as today
  (vr-way.md, "Allow in VR"): their code is ours.

## NA4. What it costs (the threat model)

- **Any site with BitLogin's frame can act as a signed-in visitor, within NA2's no-ask list, with no press.** In
  BitBrowser, which gives the frame its storage in every world, that is every site. It can react, keep its own saves
  for them, and send chat, room and DM lines as them. It learns who they are (as already, SA8).
- **The rest needs the person's press on BitLogin's own confirm.** A hostile world can put that confirm in front of
  them, again and again; it can't press it. A world given "Don't ask again" can post, follow, change the profile and
  write files as them until the person takes it back.
- **Money never moves without the person's press,** on a confirm that names the amount and who gets it.
- **The visitor's other worlds stay private:** what other sites were allowed, what is kept for another site, other
  accounts, and whether the lock is set are still never told.

## NA5. Putting it back

One switch in the embedded signer's policy (NA6) puts the per-world Allow back in front of every action. Grants made
the old way, and "Don't ask again" choices, are kept either way.

## NA6. As built

To be written with the code.

## NA7. Tests

To be written with the code.
