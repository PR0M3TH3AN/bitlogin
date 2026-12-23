# Signing in a headset from your phone

**Date:** 2026-11-25. **Status:** built, released in feef753, then **paused** the same day (the owner's "Yes, pause
it now"). A world draws everything a headset shows, the code and the number too, so a hostile world could show the code
of a pairing started on its own headset, draw that headset's number as well, and be handed the key. The phone's
`/pair/` and the worker's `pairAnswer` refuse ("Signing in a headset from your phone is paused while we make it safe.
Sign in on the headset with the sign-in window instead."), and a headset's `pair` is answered `pairing-expired` with
`why: "paused"` at once. The code stays (`PAIRING_PAUSED` in `embedded/pair.ts`) until it is made safe.

**Way 1 (the owner's "Can we do Way 1 for now and explore Way 2 as a possibility?"):** the code, its QR and the number
are shown only on BitLogin's own top-level page, `/headset/`, in the headset's 2D browser, whose address bar a world
can't draw over. It opens with what is happening, in large type and its own colours before anything else loads:
"Finish on your phone", and that the person goes back into VR signed in (the owner's Quest, 2026-12-09: a white wall
was taken for a crash). Then: "Check that the address bar says bitlogin.network." (At login.bitportal.network, for
BitPortal's worlds, 2026-12-10: that address, and the phone is sent to bitlogin.network's /pair/, where the accounts
are; the phone's question names the address too. one-site-login.md, As built.) A world opens it from a press,
as a window with its link back (`window.open("<signIn>/headset/", "bitlogin-headset", "popup")`, or
`client.signInFromPhone()`, which returns `{ opened, done }`: `opened` false where the browser refused the window, and `done` settling once it closes, true if signed in); the page finds the world's signer through its opener, as the sign-in window does, so the
site is the browser's word and the phone seals the hand-off to that signer's one-time key (the offer's `to`). The page
passes it on sealed (`grant`); the world hears `state`. The page says "You're signed in" and shows one large "Back
into VR" button, which closes it and brings the world forward (2026-12-09: it used to close itself after 2 s, which
read as a crash; `done` now settles at that press). Where the world's signer took the grant but couldn't keep it (a
browser that gives the world's frame no storage it keeps), its `done` says `forVisit`, and the page adds, plainly:
"Signed in for this visit. This browser won't keep it: you'll sign in again next time." (the orchestrator,
2026-12-11). The phone
asks of every code, typed or scanned: "Is the code on a page whose address bar says bitlogin.network, on a headset
you are holding?", and answers only an offer that names `to`. In-world `pair` stays paused. A hostile world gets what
its own Allow would, for its own origin, in that browser; it can move the window it opened to a look-alike page,
which only the address bar shows, so the words say to check it.

**Way 2, built behind `DEVICE_KEYS` (off)** (the owner's "Yes, build the core"; NSWP `docs/plans/headset-device-keys.md`;
names given by the orchestrator): with the switch on, the phone makes the headset a key of its own, D, and signs a
device grant (kind 27305: `nswp:device`, `nswp:origin` for the site or family, `expiration` thirty days at most, seven
for a site BitLogin doesn't know, one day with the lock on, and `nswp:label`), carried and never sent to a relay. The
hand-off carries D and the grant (`deviceGrant`) in place of the account's key; the headset's signer checks the grant
for its key and its site, keeps both, says `state.device: true`, answers `pass` with a pass signed by D and the grant
beside it (`device`), and refuses everything else with `words: "Do this from your phone."` (its worker refuses all but
`DEVICE_ACTIONS`). "Sign out this headset" also publishes the account's list of devices signed out (kind 37312, `d`
`nswp-devices-out`), which the headset's own check reads, since D can't open the account's sealed take-back. The
phone's sites list keeps the headset's `deviceKey`. A test turns the switch on only where BitLogin runs at a local
address. It is turned on in a release of its own, on the owner's word, once the kit checks a grant.

Built Names given by the orchestrator (kind 27304, tag `nswp:pair`, messages
`pair`, `pairing`, `paired`, `pairCancel`, `pairing-expired`, the hand-off's `device`, take-back's `{ device, before }`,
page `/pair`), with number matching, the warning on a code from a link, and what a lost device needs (P4a, P4b, P5a).

For NSWP `docs/backlog/sign-in-inside-a-headset.md`, way 2 (the owner's "yeah lets build that").

**Proposed (2026-12-11):** the phone shows the code and the headset reads it with its cameras, with the typed code
kept as the fallback, and a hand-off sealed again to a signer frame made anew mid-sign-in: `docs/phone-shows-the-code.md`.

Where it is: `embedded/pair.ts` (the code, the offer, the label, the numbers), `worker/pairing.ts` (both sides over
relays), the worker's `pairBegin`, `pairPoll`, `pairCancel` (a headset's signer) and `pairFind`, `pairFound`, `pairEnd`,
`pairAnswer` (BitLogin's own `/pair/`, never a signer), the signer page's `pair` and `pairCancel`, `client.pair()`, and
the phone's page, `/pair/`. Tests: `pair.test.ts`, `e2e/pairing.e2e.test.ts` (both sides over relays that keep no
ephemeral note, as real ones), and in Chromium, `e2e/passkey.e2e.test.ts` ("a headset is signed in from a phone").

## P1. What the phone sends: the same hand-off an Allow sends

- **Exactly what pressing Allow in BitLogin's window gives a site today**: a sealed hand-off (`sealHandoff`), carrying
  the everyday key, the site, and the family where one is chosen, sealed to the headset signer's one-time key. The
  headset's signer opens it, keeps it as any grant (sealed under its non-extractable device key, filed under the
  site or family), and drops the one-time key.
- **Why not something narrower:** BitLogin has no narrower key to give. Every site's signer already holds the
  everyday key, sealed in that site's own storage, and is held to a note, a reaction and a pass (or an application's
  approved set) by the signer page and again by the worker. A delegated or derived key would sign as someone else, and
  worlds would not know it was them. What keeps the headset narrow is the same as any site: the grant's rules, its
  expiry, and taking it back. Nothing here is wider than an Allow.
- **An application's set, on the phone (Way 1, the owner's "Yes" of 2026-12-07 to "One approval on the phone?"):**
  where the world asks for one, BitLogin's headset page carries it from the world's signer into the offer (`wants`).
  The phone reads it again, keeps only a set the site may hold (`mayHold`), and shows every item in plain words on its
  "Sign in this headset?" screen before the press. That press is the Allow: the hand-off carries the set, exactly as
  Allow in the window does, and the world ends signed in, with nothing left to allow in the headset. Until then a
  pairing gave the site only, and the person allowed the set a second time inside the headset. An offer with no
  world's signer (`to`) carries no set. **With BitLogin inside VR chosen, the hand-off carries none either
  (2026-12-22):** no session holds both (docs/vr-way.md). The world is signed in as a site of the family, the phone says
  before the press that the application asks for its own permissions there, and its Allow there gives the set. It goes
  with the family only: "Just this site" can't be pressed then, and where no family can be kept (the lock is on) "inside
  VR" isn't offered beside a set. Way 2 gives none: an application asks for its set in its own Allow later.
- **Creating an account carries the set too (the orchestrator, for the owner, 2026-12-11: "one sign-in that works,
  with no extra prompts in a headset").** Until then an offer creating an account (`create`) carried no set. The owner
  made an account from the phone in BitBrowser at Cyberspace, and the world was left signed in as a site with
  `needsMore`, so BitPortal showed nobody until an Allow in the headset he never reached. Now the headset page carries
  the world's `wants` into a creating offer as into any Way 1 offer. The phone reads it again (`mayHold`), and shows
  it on the question it asks once the account is made (step 9 of "Make an account from the phone"). That press is the
  Allow, and the hand-off carries the set. Nothing else changes: the site is the address the world's signer reads from
  the browser, the set is the world's own and held to the same rules, the press guard is the same, and a take-back
  ends it as any grant. Why this is no wider than an Allow in the headset: the same site, the same set, shown in the
  same words, pressed by the same person, on the phone they made the account on.
- **Whose set, and a signer made a moment ago (2026-12-11):** the set is the application's, for its site, whichever of
  the world's signers the headset takes. A page may hold two, as BitPortal's room does: the application's client, and
  the world signer beside it with no set, which is the one the headset page takes. The offer carries the set said by
  either, and the grant goes to the one taken: the client beside it takes up what is kept, and is signed in with its
  set. A frame made anew may hear the headset page's hello before its world's `want`. So where no signer has said a
  set yet, the headset page asks again, for up to 1.5 s, before the offer goes out. Past that, the offer carries no
  set: the world is signed in as a site, and asks for its set in the headset, as before. It also waits, within the
  same 1.5 s, while a frame of the page hasn't answered at all (a signer just made may not have); another site's
  frame never answers, so a page with one waits the 1.5 s, and no longer.
- **The key sealed to (2026-12-14, the desktop's gate at 521d2fd):** a signer frame gives one key per hello word, kept
  in its worker. A frame whose world says its set after the hello reloads what it holds, and its worker goes, with the
  key. The frame forgets that key with its worker, and gives a fresh one at the next hello; and the headset page asks
  the chosen frame once more just before the offer goes out, and seals to the key it gives then. Before this, where an
  application's client answered before the world signer and was chosen, the phone sealed to a key gone, and the world
  "didn't take it".

- **A phone that can't finish (2026-12-22):** where the phone can't make the sign-in after the person's yes, it says so,
  and its `end` carries `failed: true`. The headset stops waiting and says the phone couldn't finish it. An older
  headset page reads it as any end.

## P2. The two notes, over relays

Both ephemeral (relays forward, don't keep): **kind 27304**, the next in NSWP's 273xx, beside the room
pass (27300). Sent to BitLogin's own vault relays (the built-in list both ends already use).

- **The offer**, published by the headset's signer, signed by its one-time key:
  - tags: `["nswp:pair", "<code hash>"]`, `["nswp:origin", "<site, as the browser gave it>"]`,
    `["expiration", "<now + 300>"]`;
  - content: `{ "device": "<a label from the browser>", "salt": "<16 random bytes, hex>", "hint": "<2 hex>" }`
    (and `to`, Way 1).
  - **The code hash (2026-11-30, a live fix; names given by the orchestrator)** is Argon2id over the code, salted with
    the offer's own `salt`, at a cost of about 100 ms on a phone (`PAIR_COST`). It was one SHA-256, and the code is 40
    bits: one graphics card could search that inside the code's five minutes. A salt per offer means no table made
    once serves another offer.
  - **Both are bound to the offer's own key.** The salt Argon2id runs under is SHA-256(the 16 bytes || the key that
    signed the note), and the hint is taken over the code, the salt and that key. The phone checks them against the
    key of the note they came in, never one the note names. An offer copied word for word under another key (its
    salt, hint and tag are public) then fits nothing, so it can neither spoil a pairing by standing beside the real
    one nor, standing alone, be sent the code; and one that fits can't be made without the code.
  - `hint` is the first 8 bits of a fast hash of the code with the salt. The phone reads every offer, keeps those
    whose hint fits the code it was given, and runs the slow hash on the newest 20 of those. One guess took 121 ms
    on a laptop (2026-11-30), so perhaps 350 to 500 ms on a phone: once a pairing on each side, and at the worst 20
    guesses, about 10 s on a phone, where someone has posted offers whose hints happen to fit. The cost is one
    constant, left as it is until it has been timed on a Quest and a phone. So a flood of made-up
    offers can't keep a phone busy or crowd the real one out (it would take 256 times as many). The hint leaves 32
    bits to search, each at the slow hash's cost.
  - Nothing else in the offer is secret: a one-time public key, a site, a device label.
- **`found`**, the phone's first note, sealed to the headset's one-time key: `{ "found": <number>, "code": "<the
  code>" }`. **The headset hears only a phone that knows the code.** The offer is public, so before this anyone
  listening could be "the first phone", and then answer with a hand-off of an account of their own: the headset would
  be signed in as someone else's account. A `found` without the right code is not heard: nothing ends and nothing is
  shown, so it costs the real phone nothing. The phone sends the code only to an offer it found to fit it, never to
  one that merely asked.
- **The answer**, published by the phone, signed by a throwaway key (so relays never link the person's key to the
  headset):
  - tags: `["p", "<the offer's one-time key>"]`, `["e", "<the offer's id>"]`, `["expiration", "<now + 120>"]`;
  - content: the sealed hand-off, openable only by the one-time key.

## P3. The code

- **8 characters**, Crockford base32 without I, L, O, U (no 0/O or 1/I confusions), shown as two groups of four:
  `K7QF-3MPX`. About 2^40: guessing one in five minutes is not a real attack, and it is only a pointer anyway.
- **Expires after 5 minutes**; the headset offers a new one after that.
- **Used once:** the headset takes the first answer that opens with its one-time key, then forgets the key, so a
  second answer opens nothing. The phone remembers offers it answered and won't answer one twice.
- **Shown on both screens**, with the site and the device, so a person sees they match before the yes.
- The QR code is `https://bitlogin.network/pair/#K7QF-3MPX`: the code in the fragment, so it reaches no server log.
  (`/pair/`, with the slash: the page is a folder's index, which every static host serves at that address.) The page
  takes the code out of its address at once, so it is not left in the history.

## P4. On the phone

- `bitlogin.network/pair` (first-party, where they are signed in): the code typed or arriving from the scan. It asks
  the relays for an offer with that code's hash, at most 5 minutes old, not expired.
- **"Sign in this headset?"**, then `<device>`, `at <site>`, `Code K7QF-3MPX`, and the presses:
  - for a site of a family BitLogin knows: **[ Stay signed in at every bitblocks.network site ]** **[ Just this site ]**
    (as SF4a), or for any other site: **[ Sign in ]**;
  - and **[ Not this one ]**.
- **Refused, said plainly:** no offer for that code ("No headset is showing that code. Check it, or ask for a new
  one."); more than one offer for the same code ("Two devices are showing that code. Start again on the headset.");
  an expired one.
- **With the lock on**, the headset is signed in for its visit only, as any site. In this first version the page does
  not unlock: where BitLogin is locked on the phone it says so, and asks to unlock it on the account page and come back.
- The press guard (0.9 s) as on Allow.
- **Not signed in on the phone:** BitLogin's sign-in shows in the page, and on signing in the same offer goes on to the
  number. The code is not asked again.
- **After the press (Way 1):** "Sent. Waiting for the headset to say it's signed in." The headset tells the phone,
  sealed to its throwaway key, whether the world took it, and the phone says "Signed in on the headset at <site>", or
  that the world didn't take it, or, with no word within 45 s, that it was sent but the headset hasn't said.

## P4a. Number matching (against the device-flow phish)

The threat P7's words alone don't stop: someone starts a pairing on their own headset, then sends the owner the link
`bitlogin.network/pair/#CODE` ("verify your account"). A yes would hand the everyday key to a device they control.

- Once the phone finds the offer, it sends the headset's one-time key a **`found`** note (27304), sealed (NIP-44)
  from the phone's throwaway key: a random number from 10 to 99.
- The headset shows **"Your phone asks: 47"** beside the code (the signer tells the kit in `pairing`, with `number`).
- The phone shows three numbers, the right one among them, and the person taps the one in front of them. Only then
  is "Sign in this headset?" shown. A wrong tap ends the pairing on both sides: the phone sends an **end** note, the
  headset drops its one-time key and says `pairing-expired` (`why: "refused"`), and nothing is signed in.
- The headset takes notes only from the throwaway key that sent `found` first.
- The phone's worker holds to it too: it sends one number to an offer, and seals the answer only when the page hands
  back that same number. Any other ends the pairing, as a wrong tap does.
- A link alone then gets nowhere: the attacker would have to relay the number from their headset to the owner, live.

## P4b. A code that came in a link

`/pair` opened with a code in its fragment (the QR's address, or a link someone sent) says first, before any search:
**"Did you just press Sign in on a headset you are holding?"** **[ Yes, I'm holding it ]** **[ No ]**. "No" ends it
with "Then don't sign it in. Someone may be trying to get into your account." A code typed in by hand asks nothing
more: typing it is the check.

## P5. How long, and signing it out

- **As any grant:** until taken back, with no end of its own (since 2026-12-04; was 30 days known, 7 for others); one visit with the lock on. A headset signed in with its own key (Way 2) is held to that key's grant.
- **Listed on the phone** in the sites list as that site (or family) with "a headset (Meta Quest Browser), signed in
  from this phone on 25 November".
- **Signed out from the phone:** today a take-back is per site (or family), for every device of it. Proposed: the
  hand-off carries a random **device id (`device`)**, kept in the headset's grant, and a take-back record
  may name one (`{ device, before }`), so "Sign out this headset" ends that headset alone. The headset's signer
  checks take-backs as signers do now (daily, and before answering when overdue): it ends within a day at most, at
  once on its next page load past a check. Signing out in the headset itself (the world's Sign out) works at once,
  as now.

## P5a. A paired device that is lost or stolen

- **Sign out this headset** (by `device`) ends its grant: its signer stops within a day at most, at once on its next
  load past a check, and in the world itself at once.
- **What that can't undo:** a headset's browser holds the everyday key, sealed in that site's storage, as any site's
  signer does. Someone who has the device and can read its browser's storage, or who paired a device they control,
  keeps the key whatever is signed out. That is so for every Allow today, not only for pairing.
- **What BitLogin offers then: not yet a new key.** It can't rotate an account's everyday key today
  (`docs/ecash-seed-counter.md` rule 7 says the same). The only full remedy is a new account. Said plainly on the
  phone's "Sign out this headset": "If you think someone has read this headset's storage, sign it out, then make a new
  account: BitLogin can't change an account's key yet."
- **With the lock on**, a pairing is for the visit only: nothing is kept on the headset at rest.

## P6. What the kit asks the headset's signer frame

- `{ t: "pair", id }` → `{ t: "pairing", id, code: "K7QF-3MPX", url: "https://bitlogin.network/pair/#K7QF-3MPX", expires }`,
  and again with `number` once the phone found it.
  The signer makes the one-time key, publishes the offer, and listens for the answer. The kit draws the code and a QR
  of `url`; it never sees a key.
- When the answer arrives and opens: the signer is unlocked and says `{ t: "state", unlocked: true, ... }` as after
  an Allow, plus `{ t: "paired", id }` so the kit can close its screen.
- `{ t: "pairCancel", id }`: the one-time key is dropped and the offer is let expire.
- On expiry: `{ t: "pairing-expired", id }`, and with `why: "refused"` where the phone said no; the kit offers "Show
  a new code".
- An application asks through the client: `client.pair(onCode)` gives `{ done, cancel }`; `onCode` is told the code,
  the address and, later, the number.
- Only where nobody is signed in on the headset, or it is a guest (an account then wins over the guest, as G7a).

## P7. Threats

- **Someone else's code:** an attacker shows the person a code of the attacker's headset ("enter this to get a
  prize"). The phone says which device and which site, from the offer; the person says yes only to a headset in
  front of them. That's the whole defence, as for TV sign-in: the words say it ("Only sign in a headset you are
  holding.").
- **A shoulder-surfed or photographed QR:** the attacker publishes a second offer with the same code. The phone sees
  two offers for one code and refuses both, said plainly. The headset publishes its offer before it shows the code,
  so the real offer always exists before anyone can copy the code; the phone also waits 2 seconds after the first
  find for any second before showing anything.
- **A relay replaying:** both notes are ephemeral and carry `expiration`; the phone ignores offers older than 5
  minutes; an answer opens only with its offer's one-time key, which the headset drops after the first, so a replay
  to the same headset opens nothing, and to any other headset can't open at all.
- **A relay or world reading:** the offer holds nothing secret; the answer is sealed to the one-time key; the world
  sees a code and a URL and never a key. Nothing is typed in the headset; no password or phrase passes through a
  world's page.
- **The headset's world itself** (a hostile world asking for a pairing): it gets what any site's Allow gives that
  site, for its own origin, which the phone names before the yes.

## P8. Tests

Stand-in relays only: the offer and answer through mock relays; one-time key dropped after one answer; a second
answer opens nothing; two offers with one code refused; an expired offer refused; the lock on makes it one visit;
a device take-back ends that headset alone; in Chromium, a routed world page as the "headset" and a second context as
the phone.

## Create an account using Phone: securing a headset's guest

**Date:** 2026-11-30. **Status:** on, with VR way (it shares VR way's switch). The owner: "It should be given the
option: Sign In using Phone / Create an account using Phone, so we have both paths", and "can we do like a 'continue
on phone' to secure the account that the headset is using?".

A visitor in a headset is a guest of the world's family (docs/guest-accounts.md). The world's press opens BitLogin's
own page, `/headset/#create` (`client.createFromPhone()`, which answers as `signInFromPhone()` does). The guest is then
secured as an ordinary account made on the phone, with the same key and everything the guest has, and the headset is
signed in as it. Nothing is typed in the headset.

The secret goes the other way from a sign-in: the guest's recovery phrase goes from the headset to the phone. So the
number is the headset's own.

1. `/headset/#create` finds the world's signer, as for a sign-in. The signer says it is a guest (`frame` carries
   `guest: true`). With no guest there, the page says so and offers nothing.
2. The page shows the code and QR. Its offer says `create: true`, and names the world's signer (`to`), as Way 1's does.
3. The phone opens `/pair/`. It need not be signed in. The address-bar question is asked first, as for every code.
4. The phone finds the offer and says so (`found`). The headset's page then makes a number and shows it, on that page
   only: "Type this number on your phone". It is sent to nobody.
5. The person types it on the phone (`pick`). One try. A wrong number ends it on the headset, and nothing was sent.
   A phone that can't see the headset's screen has one chance in ninety.
6. On the right number, the page asks the world's signer to seal its guest's phrase to that phone's throwaway key
   (`guestSeal` → `guestSealed`, between BitLogin's own page and its own frame). The page passes it on, sealed, and
   never reads it. Only the first phone that found the code is listened to.
7. The phone's worker opens it and keeps it sealed in the phone's browser, for twenty minutes at most. No page reads it.
8. The phone asks "Create an account for this headset?", then runs the ordinary sign-up: a login name, a generated
   password, and the phrase shown and checked. The account is made from the guest's phrase (`register` with
   `fromPaired`), so its key is the guest's. The kept phrase is then forgotten.
9. The phone then asks what it asks for any headset (this site or its family, how the headset uses BitLogin in VR,
   and, where the world asked for one, every item of its application's set, P1) and sends the hand-off, carrying the
   set. It is answered only by the account made from that guest.
10. The headset's signer takes the hand-off: the same key, an account now. Its copy of the guest's phrase is forgotten.
    The headset's page waits twenty minutes for this, once the number was typed.

**Where the phone is already signed in to BitLogin,** it is not done there: the sign-up would sign the phone in to the
new account. The phone says so and changes nothing ("Sign out on this phone first, or use a private window"). No
account is ever joined to another. It also points the other way: "If the account signed in here is the one you want on the headset,
press Sign In using Phone on the headset instead."

**Later work:** making the new account beside the phone's own, in a worker of its own and never saved as the phone's
session, so a phone that is signed in can secure a headset's guest without signing out.

**Where the headset has no guest** (nobody there, or a family BitLogin doesn't know), the page says to sign in from the
phone, or to make an account on the phone first. Making a brand-new account for such a headset from this page is not
built.

Tests, stand-in relays only: the pairing (`e2e/pairingCreate.e2e.test.ts`: the offer's `create` only with `to`; the phrase
only after the right number; an answer not heard before it; one wrong number ends it; a second phone gets nothing; the
phone's kept phrase sealed, read for twenty minutes, forgotten), and one Chromium case from the world's press to the
world signed in as the account with the guest's key, and still so after a reload.

## Sign in using phone, on BitLogin's own account page (2026-12-15)

**Asked:** the owner, word for word: "I don't see an option for "sign in with phone" anywhere on the bitlogin website
admin area". Until then the phone's way started only from a world's menu. Nothing on bitlogin.network led to it.

**What the page shows (built, this change):**
- **The press:** "Sign in using phone", the kit's menu row in BitLogin's sentence case, so it reads as one feature (the
  orchestrator, 2026-12-15). It sits beside the password on the welcome screen and the password form, after Sign in.
  In a headset it comes first, as the primary press, above the password form. A headset here means a headset's
  browser (`inHeadsetBrowser`), or one whose `navigator.xr` says it can run `immersive-vr`.
- **Only on BitLogin's own account page:** the press appears where /connect/ asks for it (the element's
  `phone-sign-in` attribute), at one of BitLogin's own addresses (`isSignInAddress`). The phone's /pair/ takes codes
  only from those. An embedding site's `<bitlogin-auth>` is unchanged.
- **The code:** the same code, QR and number as `/headset/`. The offer names this page's own worker's one-time key
  (`handoffBegin`) as `to`, so only this page can open the answer. The number the phone asks is shown here only. A
  wrong number on the phone ends it on both sides. A code that runs out, or a phone that says no, offers a new code.
  Leaving the screen drops the code, here and in the worker.
- **"Sign in another device":** once signed in, the account page offers it. It opens BitLogin's /pair/ (at
  bitlogin.network, also from login.bitportal.network, `phoneAddress`), where this phone answers another device's code.

**What the phone gives this page (the owner, 2026-12-15: "The whole account"):** a phone pairing gives a site the
everyday key, as Allow does. On BitLogin's own page that would be a signing-only session. It would not open the wallet,
the password, the phrase or export, and it could not Allow other sites. The owner chose the whole account: the phone
seals to this page what a password sign-in opens, under its own payload kind, with the same address check and number
match. The phone asks "Sign this device in to your whole BitLogin account?". Its cost: a pairing someone is fooled into
gives the whole account, not one site's grant. That is the device-flow phish that P4a's number match stands against.
Specified and built in `docs/phone-shows-the-code.md` ("Since 12-15", W1–W6). With it the press is on at BitLogin's
live addresses, and the account opened is kept as a password sign-in is. Before it (PR 194) the press was on only at a
local address, and nothing was opened.

**Tests (stand-in relays only):** `e2e/passkey.e2e.test.ts`, "Sign in using phone on BitLogin's own account page":
- the order of the presses on a computer and in a headset;
- the code, the QR's address and the number;
- a wrong number ending it on both sides, and a new code after;
- the page signed in as the phone's whole account, kept after a reload;
- a code asking for the account for a page that isn't BitLogin's, refused by the phone before the number;
- "Sign in another device" leading to /pair/.
