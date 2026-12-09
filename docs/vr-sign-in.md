# Signing in drawn in VR: a design note (2026-12-09)

**Decided 2026-12-09 by the orchestrator:** D-V1 yes, with the money carve-out in VS3a; D-V2 no (the first allow of a
site stays in VR); D-V3 yes (the orchestrator passes the `confirm`/`confirmed` shape to NSWP's builder of the crossing
card).

Asked for by the orchestrator on the owner's word: all of BitLogin as an in-world panel. Today one window is left in
VR: while presenting, a world's sign-in (its Allow) takes the person out of VR for the press, then "Back into VR".
This note began as the design. VS2 is now built for family worlds only: docs/vr-way.md, "Allow in VR". NSWP's kit
draws its card (NSWP PR 1404).

## VS1. What it covers

The headset's BitLogin is already signed in: paired from the phone, or a guest of the family. A world then asks to be
allowed:
- a world outside the site or family the pairing covered;
- a world asking for more than its family's set;
- the application's own client ("Sign in here" in BitPortal's room).

Today each opens BitLogin's panel or window, which can't show while presenting. With this, the question is drawn in
the world, the way the VR way already draws the careful asks (`docs/vr-way.md`).

It does not cover signing in from nothing. Nothing in VR can be typed safely, so that stays the phone's way (VS4).

## VS2. How it goes

1. The world asks its signer frame (BitLogin's own origin), as today.
2. The frame works out the whole question itself, as the window would: what is asked, what the site may hold at its
   address (§SW9.3a), and which accounts are kept here. It answers with data, not a page:
   `confirm` {what: "allow", id, site (as the browser reported it), family?, siteName?, lines: [the window's own
   words for each permission, in its groups, Sensitive marked], more?: the §SW9.3a line, accounts: [{n, name,
   picture?, short}], chosen: n, lasts}.
   Every word is BitLogin's own (`describeAsked`), never the world's.
3. The kit draws it on its "BitLogin asks" card, on the BitLogin tab of the world's menu (not in the chamber): who
   asks, what it may do, as which account, with **Allow** and **Not now** of equal weight and no default.
4. The press comes back as `confirmed` {id, answer: "allow" | "no", account: n}. Only a choice among what was offered,
   by its number: no text.
5. The frame grants exactly what it showed, as the window does (§SW4, §SW11), and answers `state`. The phone is told
   by the same note to self as a payment: "You allowed {site} in VR, as {name}.", with the take-back.
   As built: the signer frame may never take up the account's own session, so no key is handed over. The worker
   writes the site's own grant beside the family's from the pairing, with the same key and exactly the parts shown
   added. Only `more` (follows, messages, the bag) so far. A family's own guest gets the card too (the one exception
   to the pairing's grant), widening only its own parts. An application's own client gets its set the same way, as
   its own grant at its address; a set that touches money goes to the window whole (VS3a).

The press is held to the window's pace:
- An `allow` sent back sooner than 0.9 s after the card was sent is refused, and the card is sent again.
- At most one card at a time.
- Asks are held to `ASK_LIMITS`.

## VS3. What it must never carry

Neither the card nor the answer, in either direction, ever carries:
- the recovery phrase, or any part of it;
- a password, typed or shown;
- the private key in any form (nsec, hex), any seed, a capsule or the recovery file;
- the lock's PIN, a passkey's PRF output, or any session secret;
- another site's grant or what another site was allowed.

Nothing the world sends is taken as words to sign in with: the frame reads only `id`, the answer and the account's
number. A world can draw any keyboard it likes, and it sees every key pressed on it. So nothing is ever typed into
BitLogin in VR.

## VS3a. Money is never allowed from the card

Decided with D-V1: the world can press its own card, and money is the owner's line. So no permission that lets a
world spend or move money is granted from the VR card: the wallet's spend, zaps, payments, or anything a take-back
can't undo. Where an ask includes one, the card allows the rest and says plainly that this part waits for the phone;
or, where the rest means nothing without it, the whole ask goes the phone's way, as today. This narrows nothing: today
that path is the window, out of VR. Each payment the VR way already makes is still asked one by one (`docs/vr-way.md`).

## VS4. What stays the phone's way

- The first sign-in on a headset: pairing, Way 1.
- Making an account from a guest ("Create an account using Phone").
- Opening the lock. Its PIN would be typed into the world.
- An account not kept on the headset, account recovery, changing the password, and showing the phrase or the key.
- Turning the VR way on or off, and take-backs.
- Anything for a person who chose "Step out to BitLogin each time" at the pairing: their worlds keep the window, as
  they chose.

## VS5. What a world could do, and what holds it

In VR the world draws the card and delivers the press, so a hostile world can show anything and press Allow itself.
That is the VR way's own risk, and the person took it on by choosing "Use BitLogin inside VR" at the pairing. What
holds it:
- **The world can only allow itself.** The site is the one the browser reports for that frame, never one the world
  names. The set is the one the frame worked out, at most what that address may hold.
- **The grant is the window's own.** It sits in the sites list, the phone is told at once, and one take-back ends it.
- **It is offered only where the person chose the VR way** for that headset, and only while the headset's BitLogin is
  unlocked.
- **The first allow of a site never seen on this headset** could go to the phone instead (D-V2).

## VS6. Tests, when it is built

- In the kit's stand-in world:
  - the card's data is the window's words exactly;
  - a press sooner than 0.9 s is refused;
  - an answer naming an account not offered, or carrying text, is refused;
  - the grant equals what the window grants;
  - the phone's note is written;
  - with "Step out" chosen, the window opens as today.
- A check over every `confirm` the frame can send, against VS3's list.

## VS7. Decisions

- **D-V1.** Draw a world's Allow in VR where the person chose the VR way, as above. **Decided: yes,** with VS3a.
- **D-V2.** Whether the first allow of a site never seen on this headset goes to the phone instead. **Decided: no,
  it stays in VR.** Recommended was:
  in VR, like the rest. The phone is told at once and the grant is one take-back away; sending it to the phone
  costs a press out of the world on every new world, which is the thing being removed.
- **D-V3.** **Decided: yes.** The kit's card: NSWP's to build, to the shape above (VS2). BitLogin builds the frame's side once the
  card's shape is agreed with NSWP.
