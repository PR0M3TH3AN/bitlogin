# The phone shows the code, the headset reads it

**Date:** 2026-12-11. **Status:** decided, and the owner said build it (2026-12-14, last section); not built yet. Asked for by the owner through the orchestrator ("the phone
shows a QR code, and the headset reads it with its own cameras … no code to read off the headset and nothing to
type"). The camera side is BitBrowser's: its patch hands the scanned text to the page. Everything here is BitLogin's
side. Builds on `docs/pair-a-headset.md` (Way 1), whose notes, hand-off and words it reuses where it can. When it is
built, the wire formats below move into that doc and this one becomes its history.

**The person's view.** In the world: Sign In using Phone. BitLogin's own page opens in the headset's 2D browser, as
now, and says "Show this headset the code on your phone", with one press, Scan your phone's code. On the phone, at bitlogin.network/pair/: Sign in a headset.
The phone shows a QR. The person looks at the phone through passthrough. The headset page shows a four-digit number;
the phone shows three, and the person taps the one the headset shows. The phone asks "Sign in this headset?", with the
site and the device, as now. One press, and the headset is signed in.

## Q1. What the phone's QR carries

`https://bitlogin.network/headset/#q1.<P>.<s>`

- `P`: the phone's throwaway public key for this pairing (32 bytes, hex). The phone's worker makes it and holds its
  private half; it is never the account's key, so relays never link the account to the headset (as P2's answer key).
- `s`: 16 random bytes (base64url), the pairing's secret. Whoever holds it can answer; it says nothing about the
  account. It lives in the QR and in the phone's worker, nowhere else.
- `q1`: the format's version.
- It's an address so that a camera that opens it lands on BitLogin's own page, which says what to do ("Press Sign In
  using Phone in the world, then show the code again"). The secret is in the fragment, so it reaches no server log.
- The phone listens for 3 minutes, then shows a new QR on a press. It shows the QR only while its page is in front.

## Q2. Who may read it: BitLogin's own page, and only that

The headset reads the QR with the browser's cameras. BitBrowser's patch hands the text **only to a top-level page at
BitLogin's sign-in addresses** (`https://bitlogin.network/headset/`, `https://login.bitportal.network/headset/`), and
never to a world or a frame. This is the safety the whole way rests on:
- the site the phone signs in is the one this page found through its opener, as the browser gave it (as Way 1);
- a world that could read the QR could answer for any site it likes, and draw its own number.

**The channel (BitBrowser PR 68, its `docs/qr-scan.md`):** `window.nswp.scanCode()`, a promise of the QR's text, or
`null` where the scan was cancelled, ran past 60 s, or the camera was refused.
- BitBrowser defines it only in the top-level document of `https://bitlogin.network/headset/` and
  `https://login.bitportal.network/headset/`, never in a frame. It needs a press on the page, scans one code at a time,
  and gives the text by no other route.
- The page checks it too before it offers the scan: its own origin is one of the two, it is top-level
  (`window.top === window`), and `typeof window.nswp?.scanCode === "function"`. Otherwise it offers the typed code (Q7).
- It is called only from the page's own press, "Scan your phone's code". `null` puts the press back, with "No code
  was read. Hold your phone's code in view, and press again."
- The text is read as Q1's address and nothing else: anything that isn't `q1` with a valid `P` and `s` is said plainly
  ("That isn't a BitLogin code") and not acted on.
- The page never takes a scan from a `postMessage`, which the world that opened it can send.

## Q3. How the headset answers

1. As now, the page finds the world's signer through its opener: `hello` → `frame`, with the site and the signer's
   one-time key `R`.
2. On a scan, the page's worker makes a throwaway key `H` and publishes **the answer** (kind 27304, ephemeral),
   signed by `H`:
   - tags: `["nswp:pairq", <first 16 bytes of SHA-256("bitlogin-pairq" || s), hex>]`, `["expiration", <now + 180>]`;
   - content, NIP-44 sealed from `H` to `P`: `{ "s": "<s>", "to": "<R>", "site": "<site>", "device": "<label>",
     "wants": <the application's set, if any> }`.
   - The tag lets the phone find it, and is random to anyone without the QR. The `s` inside, sealed, proves the
     answer was made by someone who read the QR, not copied from a relay.
3. The phone takes answers under its tag that open with its key and carry its `s`. After the first, it waits 2 s. If
   two or more came, it refuses all of them ("Two headsets answered this code. Show a new one."), as P7 does for two
   offers.

## Q4. A number on both screens

So that a stranger's camera, or a photographed QR, can't take the sign-in:
1. Having one answer, the phone sends **`found`** (27304, NIP-44 from `P` to `H`): `{ "n": "<16 random bytes>" }`.
   `H` and `R` were fixed in the answer before `n` was known, so the number can't be steered by trying keys.
2. Both sides work out the number: the first 4 decimal digits of SHA-256("bitlogin-pair-check" || s || P || H || R ||
   n), read as an integer mod 10000.
3. The headset page shows it in large type: "Tap 4721 on your phone". The phone shows three numbers, the right one
   among them, and the person taps the one the headset shows (as P4a). A wrong tap ends the pairing on both sides, and
   nothing is sent.
4. Why it stops a stranger. Someone whose headset reads the owner's QR (over a shoulder, or from a photo sent live)
   either answers second, and both answers are refused, or answers first and shows a number the owner's headset
   doesn't. The owner's tap goes to the number in front of them, so it's wrong. The other way round, a stranger
   holding their own phone's QR up to the owner's headset: the stranger's phone gets the number, but the owner's
   headset page names the account being signed in before it's done ("Signing in as <login name>"; Q5), and the owner
   can cancel.

## Q5. The hand-off, sealed to the frame that answered

- After the tap, the phone asks "Sign in this headset?", with the device, the site, and the application's set where
  there is one, exactly as Way 1. The press is the Allow.
- The phone seals the hand-off (`sealHandoff`, as P1) to `R`, the key in the answer. It publishes it in a note
  (27304, `p` = `H`, NIP-44 from `P` to `H`) whose content is that sealed hand-off and the account's login name.
- The headset page passes it on sealed (`grant`) to the frame that answered with `R`, as now, and shows the login name
  while it does. Then it tells the phone how it went (`tell`, as Way 1).

## Q6. A frame made anew mid-sign-in: sealed again

A frame that reloads, or that is made again, has a new one-time key, and can't open a hand-off sealed to the old one
(by design: the key lives only in that frame's worker). Today, the page says so and offers a new code. With the phone
still listening, it can be sealed again instead:
1. The headset page sees the new key `R'` as now (`findAgain` → "new"), for the same site. It sends **`reseal`**
   (27304, NIP-44 from `H` to `P`): `{ "to": "<R'>" }`.
2. The phone's worker seals the **same** grant again, to `R'`, and publishes it as in Q5. It does this only:
   - for the pairing it is in, from `H`, within 2 minutes of the person's press;
   - once (a world that keeps remaking its frame ends with "Show a new code");
   - for the same site and the same set as the press. The note can't name anything else, so it can't widen anything.
3. No second press is asked: it is the same headset, the same site and the same Allow. A world that reloads its frame
   on purpose gets only what the person just allowed it.
4. The phone says "The world restarted, so it was sent again." The headset page tries the new frame, as in Q5.

The same `reseal` serves the typed-code way too, once the phone's worker keeps the pairing open for those 2 minutes.

## Q7. The typed code stays, as the fallback

- Where the browser offers no scan channel (another browser, the camera refused), the headset page shows Way 1's code
  and QR, as now, and the phone's /pair/ takes them as now.
- Where it does, the page leads with "Show this headset the code on your phone" and keeps a link: "Can't scan? Show
  a code to type instead".
- On the phone, /pair/ offers both: "Sign in a headset" shows the QR, and "Type the headset's code" keeps today's way.

## Q8. Threats, beyond P7

- **A world reading the QR:** it can't. The scan goes only to BitLogin's own top-level page (Q2), and the page takes
  it from nowhere else.
- **A relay:** it sees a random tag and sealed notes. Nothing links them to the account (`P` and `H` are throwaway).
- **A copied answer:** it has no `s` unless the QR was read; a second answer refuses both (Q3).
- **Trying keys to match the number:** the number depends on `n`, chosen after the keys are fixed (Q4).
- **Reseal as a widening:** it carries only a new key. Site and set are the phone's own from the press (Q6).
- **What stays as Way 1:** a hostile world gets what its own Allow would, for its own origin; it can move the window
  it opened to a look-alike page, which only the address bar shows. The page still says to check it.

## Q9. Tests (stand-in relays only)

- The scan given by the browser's channel signs the world in; a scan posted by the opener is ignored.
- Two answers to one QR refused; a wrong tap ends both sides; an answer without `s` not heard.
- `reseal`: a frame made anew mid-sign-in is signed in by one reseal; a second reseal, one after 2 minutes, or one
  from another key is refused.
- The typed code still works where the scan channel isn't there.
- In Chromium, the scan stood in by `window.nswp = { scanCode: async () => "<text>" }` in the headset page (BitBrowser's
  own stand-in); a frame, another origin, or a missing `scanCode` gets the typed code; `null` puts the press back; text
  that isn't Q1's address is refused.

## Decided (orchestrator, 2026-12-11, for the owner)

1. **Four digits, tap one of three**, the same as P4a, so it's one habit everywhere. A careless tap is right 1 time in
   3, as P4a's is; the four digits make a matching number impossible to steer to (Q4).
2. **Reseal without a second press** (Q6): a restarting world shouldn't cost a scan. It can't widen anything.
3. **BitBrowser's scan goes only to BitLogin's two addresses** (Q2), and BitLogin's page checks its own origin too.
   BitBrowser's scan channel is in Q2.

## Since 12-11: what the build follows (2026-12-14)

The owner said yes to building this ("Yes, build it", through the orchestrator, 2026-12-14). BitBrowser starts with its
camera spike (`docs/qr-scan.md`: can the camera run while VR does). Q1–Q9 stand as written. This section adds what
BitLogin learned since 12-11, and states two of Way 1's rules outright, so the build doesn't have to infer them.

**Q1–Q2, Q7 unchanged.** What the QR carries is a throwaway key `P` and a one-pairing secret `s`, no account and no
key of it. It is listened for 3 minutes and shown only while the phone's page is in front. The scan is
`window.nswp.scanCode()`, only in BitLogin's own top-level `/headset/` page, after a press. Where there is no scanner,
or the camera is refused, the typed code is unchanged.

**The world's signer, its key and the set, settled just before the answer (184, 186).** In a room with two signers at
BitLogin's address (an application's client and the world signer beside it, as BitPortal's), the page's first pick
can be the wrong frame, and a frame's key goes with its worker when it reloads. So, as Way 1 now does, the headset page
calls `found.worldSet()` after the scan and **before** it publishes Q3's answer:
- `to` is the key the world signer gives at that moment, not the one from its first hello;
- `wants` is the application's set said by **any** of this world's signers, waited for up to 1.5 s, and only where
  `mayHold` allows it for this site;
- the "Signing in as …" check and the guest check read the frame chosen last.
A frame that reloads after the answer went out is Q6's `reseal`, as written.

**One Allow.** The phone's "Sign in this headset?" press is the only Allow. It covers the site (or its family), the
device and every item of the application's set, as Way 1's P1. The headset asks nothing more after it: the world ends
signed in with the set, not "needs more". `reseal` (Q6) reuses that same Allow and can name only a new key.

**No merging.** As Way 1 (P6): a QR sign-in is offered only where nobody is signed in on the headset, or a guest is.
Where a guest is, the account signs in **instead** of the guest (an account wins over a guest, G7a). The guest is left
as it was: never joined to the account, and nothing of it moves. An account already signed in on the headset is never
replaced by a scan. The page says to sign out first.

**Kept or for this visit (181, 185).** As Way 1: with the lock on, the sign-in is for the visit only, and
`state().remembered` says which it is. The phone's words are the same as for the typed code.

**Create an account using Phone stays on the typed code in this first version.** Create sends the other way: the
guest's recovery phrase goes from the headset to the phone that answered. If a stranger holds up their own phone's QR,
they would see the number themselves. The only defence then would be a person in VR reading a login name that doesn't
exist yet. With the typed code, the headset shows its number and only a phone in front of the person can type it.
The cost: a guest securing their account still reads a code off the headset. Moving create to the QR is a separate
decision for the owner, with that threat answered first.

**Order of the build, after BitBrowser's spike says the camera runs during VR:**
1. The phone's `/pair/` "Sign in a headset" (Q1, Q3 listening, Q4 three numbers), on beta, behind the scan channel's
   absence. Nothing changes for anyone until a browser offers `scanCode`.
2. The headset page: press, scan, `worldSet`, answer, number, hand-off (Q2–Q5), with Chromium tests on the stand-in
   `window.nswp.scanCode` (Q9).
3. `reseal` (Q6), for both the QR and the typed code.
Each is a PR into beta. Main is the owner's word, as always.
