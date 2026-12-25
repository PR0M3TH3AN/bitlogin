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
| Posting, follows | The first time in a world; that yes stands for both there (NA10) |
| Profile, files | Yes, per action |
| Paying | Always, naming what, how much, to whom and the world; never "Don't ask again" |

- The first yes to a post or a follow in a world moves that world to no-ask for posting and follows (NA10; it was a
  "Don't ask again in this world" box until 2026-12-16). The sites list undoes it, world by world.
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
  them, again and again; it can't press it. A world given one yes to a post or a follow can post and follow as them
  from then, with no further question, until the person takes it back (NA10).
- **Money never moves without the person's press,** on a confirm that names the amount and who gets it.
- **The visitor's other worlds stay private:** what other sites were allowed, what is kept for another site, other
  accounts, and whether the lock is set are still never told.

## NA5. Putting it back

One switch in the embedded signer's policy (NA6) puts the per-world Allow back in front of every action. Grants made
the old way, and "Don't ask again" choices, are kept either way.

## NA6. As built

- **The switch:** `SIGNED_IN_MEANS_SIGNED_IN` in embedded/policy.ts. The signer frame passes it to `signerRestore` as
  `visitor`.
- **The worker** (`signerRestore`): where no grant is kept for the site or its family, the frame runs on BitLogin's own
  storage, and the frame's page declared no application's set, it takes up the account signed in to BitLogin itself
  (`visitorSession`).
  - The key comes from the cached session, opened with the lock key: the keeper's, where another world opened the
    lock. Nothing is taken up where nobody is signed in or the lock is shut.
  - The session holds a world's whole scope (`WORLD_MORE`: follows, messages, items) for 12 hours, then is taken up
    afresh. Nothing is written as a grant. An account wins over a family's guest.
- **The frame** (embedded/signer.ts): `visitor` and `noAsk`.
  - A note (kind 1) and a follow change go to BitLogin's page as `post` and `follow` asks, unless `noAsk`.
  - A reaction, the world's saves, messages and the bag go as for any grant.
  - Everything that asked before still asks: profile, deletion and relay list (`propose`), files, paying, guests.
- **BitLogin's page** (assets/connect.js, `askPostOrFollow`): the confirm screen, with the 900 ms press guard, and
  under its buttons what a yes means (NA10).
  - A post is signed there, exactly as shown, and checked again by the frame.
  - A follow is done by the frame once the yes comes back, from the list the world handed over, which never leaves the
    frame.
- **The standing yes** (NA10; the "Don't ask again" record): kept in BitLogin's own storage by the worker (worker/noAsk.ts, `noAskSet`, for the frame's own
  site and account only). Listed on /sites/ under "Worlds that don't ask", with "Ask again".
- **Not yet:** an application's own client still has its set approved, as before (sign-in-window.md §SW9). Profile
  and files still ask every time. Both can follow if the owner wants them.

## NA7. Tests

- worker/noAsk.test.ts: kept per world and account; only an exact world; taken back.
- embedded/careful.test.ts: only a note this frame prepared, or a change of one followed account, is asked; the yes
  and "Don't ask again" are read, and never beside anything else; both are said in words.
- storageAccess.e2e, run in a browser that keeps framed storage apart:
  - Signed in means signed in: with no press, the world holds the visitor's account. A reaction goes; a note asks on
    BitLogin's page; a no is for that ask only; the first yes holds, across a reload; /sites/ "Ask again" puts the
    question back (NA10).
  - Where the browser blocks storage: nothing is told or done before the panel's press; after it, the same as above.
  - The lock: while it is open, a world acts with no PIN; while it is shut, a world holds nothing.

## NA8. Signed in anywhere, signed in everywhere (2026-12-16)

The owner, the same day (NSWP backlog #1769): "and once logged in, any site that is open, refreshed or whatever shuld
be logged in now".

- **A reload, or a site opened afterwards,** starts signed in already: its frame takes up the account signed in to
  BitLogin (NA6).
- **A world already open** is told at once. Whenever who is signed in to BitLogin changes, the crypto worker says
  `{ account: true }` on the signer frames' channel (`SIGNER_CHANNEL`, publicSession.ts). A change is a new account in
  the public record, or the record cleared: log out, a switch that failed, room made for another account, a removal
  for wrong tries.
  - On BitLogin's own storage the channel is BitLogin's own: BitLogin's page's worker, and a frame's worker started
    from its storage handle, share it, so every world's frame hears it. On a world's own store, only that world's
    frames hear it, and they share the store.
  - Only the word goes: no key, no name.
- **Each signer frame** that has taken something up takes it up again, and tells its world `state` with no question
  asked: `unlocked` with the account, or not. A grant kept for the site stays what it was.
- **Tested** (storageAccess.e2e): one world open with nobody signed in; a sign-in through a second world's panel, on
  another site, flips the first with no reload, and it signs a reaction as them; a sign-out in the panel flips it
  back. Without the worker's word and the frame's answer, the first world is never told (run 2026-12-16).

## NA9. BitBlocks' own apps, with their set (2026-12-16)

The orchestrator, for the owner ("go with my recommendations"): extend No-Allow to an application's set when the page
is BitBlocks' own, BitRelay first. Sensitive acts confirm once, on the press itself. A third-party application keeps its
one Allow.

- **Which apps:** a page at https and a public name under `*.bitblocks.network` (`NO_ALLOW_APP_FAMILIES`,
  embedded/family.ts `noAllowApp`). Not bitportal.network, not a local address, not any other family. The list changes
  only by a reviewed release.
- **What it holds:** once the page declares its set (`want`), the frame asks the worker to take up the account
  signed in to BitLogin, on BitLogin's own storage, with that set (`signerRestore` with `asApplication` and
  `permissions`). The worker gives it only where nothing is kept for the site, the frame is on BitLogin's own storage,
  the set reads as one, and the site may hold it (`mayHold`). Nothing is written: no grant, nothing "remembered", and
  no world scope beside the set.
- **No question** for what the set holds: notes, its app data, its NIP-98 proofs for its own site, its relay sign-in,
  sealing to the account, and reading what the set names, direct messages and other sealed messages included. The
  application's own limits (`appGates`) count as for any application.
- **Asked each time, on BitLogin's page,** with no "Don't ask again":
  - **Opening a NIP-60 wallet record** (7374 sats being added, 7375 tokens, 7376 history, 17375 the wallet; `MONEY_RECORD_KINDS`). The
    frame keeps the record; the page is told only its kind and when it was made (`what: "unseal"`), and the frame opens
    it at the yes. Where the app was allowed the old way, it is opened at once, as before.
  - **A deletion** (5), signed by the page at the yes, as `propose` puts one. `propose` itself is unchanged.
- **How long it lasts, said to the site:** the frame's `state` says `remembered: false`, as nothing is written, and beside
  it `stays: true`, or `stays: false` where the lock is on and the next page may find it shut. The client makes one
  answer of the two: `remembered` true, or absent.
- **Older clients** (the orchestrator for the owner, 2026-12-16: live sites must never depend on a re-vendor racing a
  deploy, and an account must win over the family's guest). A client from before NA9 (79261c5's `bitlogin-client.js`
  and older) takes "asking" for a refusal, and never says `asks: true` in its `want`. It gets the account with its set
  all the same, over the family's guest. A wallet record or a deletion is refused to it at once, never asked. An
  existing grant still comes first, so an app Allowed before keeps every answer it had. A client that says
  `asks: true` is asked, per press.
- **The client:** `decryptEvent(event, { show })` and `signEvent(event, { show })` wait for the person's answer on those
  two, opening BitLogin's window (or the host's panel, through `show`). Call them from a press.
- **Taken back** as any No-Allow visitor: signing out of BitLogin signs every such app out at once (NA8).
- **The app's own sign-out** (`client.signOut()`, the frame's `lock`) is not a sign-out here: no grant was kept, so
  the frame only lets go, and the next load or retake takes the visitor up again. BitLogin and every other site are
  untouched. An app that wants "signed out on this site" keeps its own flag and stops acting on its own.
- **Tested:** familyApps.test.ts (which sites; the question carries kind and time only) and storageAccess.e2e (an app
  at relay.bitblocks.network gets the account with its set and no Allow; a wallet record asks twice, opened only at each
  yes; a deletion asks; a client with no `asks` at the same address gets the account over the family's guest and signs a
  note, with a wallet record and a deletion refused; the same set from an app elsewhere is refused until its Allow).

## NA10. The first yes stands (2026-12-16)

The owner's rule, relayed by the orchestrator: sensitive permissions are asked once, on first use, per world, never on
every post. So the first yes to a post or a follow in a world is that world's standing yes for posting and following
there. There is no checkbox.
- **What the page says,** under the buttons on that first ask: "This world can then post and follow as you without
  asking again. You can take it back in your sites list." The buttons stay "Post it" or "Follow" ("Stop following"),
  and "No".
- **A no is for that ask only,** never kept as a block: the world's next post or follow asks again.
- **Kept by the world's frame,** not on the page's word: the frame (embedded/signer.ts) keeps the standing yes when a
  yes comes back for a post or follow it put to the person, the same record "Don't ask again" used (worker/noAsk.ts),
  for that world's site and account only. A world's own page can't say yes for the person.
- **Unchanged:** the rate limit on asks (`askGates`), /sites/ "Ask again", reactions never asking, paying always asking,
  and a BitBlocks app's wallet records and deletions asked each time (NA9). The reply a world's page gets is the same:
  `asking`, then `signed` or a refusal.
- **The cost:** after that one yes, a world (or anyone who controls its page) can post notes and change follows as the
  person with no further question, until they take it back on /sites/.
- **Tests:** storageAccess.e2e "signed in means signed in": a no, then the next note asks again; the yes, with the line
  under the buttons and no checkbox; then notes go with no question, across a reload; /sites/ puts the question back.
