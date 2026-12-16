# The phone shows the code, the headset reads it

**Date:** 2026-12-11. **Status:** decided, and the owner said build it (2026-12-14); widened on 2026-12-15 to the whole account and the scan outside VR (last section). Q1–Q5 built on 2026-12-15 (see
"As built, the QR" at the end); `reseal` (Q6) not yet. Asked for by the owner through the orchestrator ("the phone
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

## Since 12-15: the whole account, and the scan outside VR

**Asked:** the owner, word for word, choosing what a phone gives BitLogin's own page: "The whole account". Of the
whole loop (sign in on the phone, the headset scans its QR in BitBrowser or any world, and everything in BitPortal
knows you): "This interaction is probably the most important thing in the entire ecosystem stack". The orchestrator:
write this now, not after BitBrowser's camera spike. If the camera can't run during VR, the same QR is scanned just
outside it.

**Two things one phone can give, by one QR or one typed code.** Which one is decided by the page that answers. It is
never decided by the QR, which carries no account and no kind (Q1 unchanged).
- **A site's grant** (Way 1's P1, Q5 here): a world's press opens BitLogin's `/headset/`. The answer names the world
  signer's one-time key `R` and the site its opener has. The phone asks "Sign in this headset?". It seals what Allow
  seals.
- **The whole account** (new, W1–W6 below): BitLogin's own account page, `/connect/`, at one of its sign-in addresses,
  from "Sign in using phone" (`docs/pair-a-headset.md`, "Sign in using phone, on BitLogin's own account page"). The
  answer names that page's own worker's one-time key and the page's own address. The phone asks "Sign this device in
  to your whole BitLogin account?". It seals what a password sign-in opens.

### W1. What is sealed

The account hand-off, NIP-44 from a throwaway sender to the asking page's one-time key (`handoffBegin`'s key, held
only in that page's worker). Its plain text:

```json
{ "purpose": "bitlogin:account-handoff:v1", "site": "<the asking page's origin>", "at": <seconds>,
  "key": "<everyday key, hex>", "accountId": "…", "recoveryPublicKey": "…",
  "activeCredentialEvent": { … }, "activeRecoveryEvent": { … },
  "vaultRoot": "<hex, where the account has one>", "vaultEnabled": true, "everydayKeyDerived": true }
```

- The fields are what BitLogin already moves between its own workers when a panel's sign-in is brought onto its own
  storage (`liftSessionSeal`/`liftSessionOpen`). Nothing is added: no password, no recovery phrase, no passkey.
- With these, the device is signed in exactly as after typing the password: the wallet, files, the phrase where a
  password session shows it, export with its proof, and Allow for other sites. Changing the password still asks for
  the current one, as now.
- `purpose` keeps it from being read as a site's hand-off, and a site's hand-off from being read as this. Each opener
  refuses the other's.

### W2. Who may ask for it

- **Only BitLogin's own account page asks**, from the person's press of "Sign in using phone". The signer page in a
  world's frame never asks. Its code has no such call, and the worker refuses an account offer in a session that
  arrived by a hand-off.
- **The site is the asking page's own address**, and one of BitLogin's sign-in addresses (`isSignInAddress`:
  bitlogin.network, login.bitportal.network, the beta address; a local address for tests). The offer (typed code) or
  the answer (QR, Q3) carries `"account": true` and that `site`.
- **The phone refuses** an account offer whose site isn't a sign-in address. Before anything else it asks the address
  question, naming that site.
- **The opening worker refuses** a hand-off whose `site` isn't its own origin, or whose `purpose` isn't this one.

### W3. The checks, the same as a site's

- **Address:** the phone asks, first, "Is the code on a page whose address bar says <site's host>, on a device you
  are holding?" (typed code). For the QR, the device's page names its own address, and the phone shows it with the
  number.
- **Number:** for a typed code, three numbers on the phone, the one the device shows tapped (P4a). For the QR, Q4's
  four digits, tapped among three. A wrong tap ends it on both sides, and nothing is sent.
- **One answer:** two devices answering one code or QR are both refused (P7, Q3).
- **Then the question:** "Sign this device in to your whole BitLogin account?", with the device's label, the
  address, and two lines:
  - "It can do everything you can do here: your wallet, files, and signing in to sites."
  - "It stays signed in until you sign out on it."
  The press is the yes. There is no second press on the device.

### W4. What the phone needs

- A full session: signed in with a password, a passkey or the phrase. It must not be a session that arrived by a
  hand-off, an extension or a remote signer, and it must not be a device key. Otherwise it says "Sign in to BitLogin on
  this phone with your password first", and nothing is sent.
- **With the phone's lock on:** the phone asks for its PIN before the question, as it does to open what it keeps.
- The phone keeps a line in its device list: "<label>, signed in to your whole account, <date>". This is for the
  person to read. It cannot sign that device out (W6).

### W5. On the device

- The page's worker opens it into a full session, as a password sign-in does, and keeps it as one is kept, under the
  same lock rules. Where someone is already signed in here, the account is kept beside them, as another account on
  this device (`docs/account-switching.md`), never in their place.
- **The page then says who it is** ("Signed in as <login name>") and carries on where the person was:
  - on the account page, the dashboard;
  - in BitLogin's window for a site, that site's Allow;
  - on a headset's `/headset/` page, opened by a world, see "The loop" below.
- **The phone is told how it ended** (`tell`), so it says "Signed in on <label>" rather than "Sent.".

### W6. Its cost, stated (the owner chose it knowing this)

- **A fooled pairing gives the whole account.** Before, it gave one site's grant. The defences are the address
  question, the number on both screens, and one answer only. The device-flow phish (someone talked into tapping a
  number they read to them) is what they stand against.
- **It can't be taken back from the phone.** A site's grant is ended by a take-back. A whole-account session is a
  password sign-in: it ends when signed out on that device. Changing the password stops new sign-ins with the old
  password, but the everyday key doesn't change, so it doesn't end a device already signed in. That is how a password
  sign-in on a lost laptop is today, too (`docs/pair-a-headset.md` P5a for what a lost device needs).
- **Relays see nothing new:** sealed notes between throwaway keys, as Q8.

### The loop: phone signed in, the headset scans, BitPortal knows you

1. In a world (BitBrowser or any browser), the person presses Sign In. The kit opens BitLogin's `/headset/` (as now).
   Where `scanCode` exists, the page says "Show this headset the code on your phone", with one press.
2. On the phone, `/pair/`: Sign in a headset. The phone shows the QR (Q1).
3. The headset scans. The page answers for the world's signer (Q3–Q5): the world is signed in with its set, and, where
   the person chose it on the phone, its family (BitPortal's worlds, `https://*.bitportal.network`). Every BitPortal
   world then knows them without asking.
4. **The same scan signs in BitLogin on the headset itself, with the whole account** (the orchestrator's decision on
   the owner's standing word, 2026-12-15: he chose "The whole account", and "if Bitbrowser is logged in, everything
   bitportal should be logged in automatically", which two scans would break):
   - `/headset/`'s offer (or its Q3 answer) names both the world signer's key `R` (`to`) and its own worker's key and
     address (`account`, `page`). The phone sends both seals in one answer note: the world's grant to `R`, the whole
     account to the page.
   - The whole-account seal goes only to BitLogin's own page (`/headset/` or `/connect/`), never to the world.
   - The phone's question stays "Sign in this headset?", with one more line: "BitLogin on this headset
     (<address>) is signed in to your whole account too: your wallet, files, and signing in to sites."
   - The page passes the world its grant, then opens the account in its own worker (W5) and says "BitLogin on this
     headset is signed in too." Someone else already signed in there keeps their place; the account is kept beside
     them.
   - **Where the phone's account isn't a whole one** (a session handed over to it), the world is signed in only, and
     the phone says so: "BitLogin on the headset itself wasn't signed in: sign in to BitLogin on this phone with your
     password, then do this again for that."
   - Create an account using Phone is unchanged: it carries no account seal.

**As built (typed code, 2026-12-15):**
- `startHeadsetPairing({ account: { key, page } })`, and the offer's `account` and `page` (`readOffer`: read only
  together, `page` only as an address, never with `create`).
- The answer note: the site's sealed hand-off at the top level as before, with `account` beside it, or `account` alone.
- The worker:
  - `headsetBegin` takes `account`, only at a sign-in address, only this worker's own `handoffBegin` key, never in a
    session handed over;
  - `headsetPoll` returns it sealed;
  - `pairAnswer` refuses an account offer whose `page` isn't a sign-in address before the number, and seals the
    account (`worker/accountHandoff.ts`, `sealAccount`) only from a whole session;
  - `accountAccept` opens it (`readAccount`: this purpose, this page's own address, every part present), and keeps it
    as a password sign-in, beside anyone already here, or not at all where the device's lock is shut.
- The phone's `/pair/` refuses an account page it doesn't take codes from (`accountPageOk`) before the number.
- It skips Sites you allowed for an account alone; that list holds sites' grants.

### The scan outside VR

- BitBrowser's spike asks whether the camera can run during VR. **Either way the build is the same:** the scan is
  asked for by BitLogin's top-level page (`/headset/` or `/connect/`), from a press.
  - Where the camera runs during VR, BitBrowser shows passthrough round the phone while the world stays behind it.
  - Where it can't, the page is in the 2D browser, outside VR, as Way 1's page already is. The person scans there,
    and "Back into VR" returns them, as now.
- `scanCode` is given only to those two pages' top-level documents (Q2). `/connect/` is added to BitBrowser's list.
  That is a change on BitBrowser's side, asked of it with this.
- Where there is no `scanCode`, both pages show the typed code and its QR for the phone to scan (Q7), as built today.

### Tests (stand-in relays only)

- **The account hand-off:**
  - it signs `/connect/` in as the phone's account, with the wallet and Allow working after;
  - **a mismatched number** ends both sides with nothing sent;
  - **a wrong address** (an account offer naming a site that isn't a sign-in address, or a `site` that isn't the
    opener's origin) is refused by the phone and by the opener;
  - a site's hand-off given to the account opener is refused, and the other way round;
  - a phone with a hand-off or extension session refuses;
  - an account already signed in here is kept, with the new one beside it.
- **The QR (with `window.nswp.scanCode` stood in, Q9):** the same, from a scan on `/connect/`.
- **The loop:** a scan on `/headset/` signs the world in, and BitLogin on the headset as the whole account; with a
  phone whose account isn't whole, the world only, said on the phone.

**As built, typed code:**
- `worker/accountHandoff.test.ts`: the seal's address, purpose and parts.
- `embedded/pair.test.ts`: the offer's `account` and `page`, `accountPageOk`, and the address check before the
  number and before any seal.
- `e2e/pairing.e2e.test.ts`: the account beside the grant, or alone, over stand-in relays. An offer that didn't ask
  keeps no account.
- `e2e/passkey.e2e.test.ts`:
  - `/connect/` signed in as the phone's whole account, kept after a reload, after a mismatched number ended the code
    before;
  - a wrong address refused by the phone before the number: the asker hears no number and no answer;
  - Way 1 signing in the world and the headset's own BitLogin.

### Order of the build

1. The typed-code account hand-off (W1–W6) on `/connect/` and `/headset/`, and "Sign in using phone" turned on at
   the live addresses with it. Built, 2026-12-15.
2. The phone's `/pair/` QR (Q1, Q3, Q4), serving both kinds. Built, 2026-12-15.
3. The scan on `/headset/` and `/connect/` (Q2–Q5), on the stand-in `scanCode`. Built, 2026-12-15; BitBrowser's real
   one next.
4. `reseal` (Q6).

Main is the owner's word, as always.

## As built, the QR (2026-12-15)

**Wire, as Q1–Q5, with these details:**
- The QR: `<the phone's BitLogin address>/headset/#q1.<P>.<s>` (`embedded/pairQr.ts`, `qrText`/`readQrText`).
- The answer's tag: `["nswp:pairq", hex(SHA-256("bitlogin-pairq" || s)[0..16])]`. Its sealed content: `s`, `site`,
  `device`, and `to` (with `wants`) for a world, `account` and `page` for the whole account, or both. The account
  alone is only for the scanning page's own address (`page === site`).
- `found` is `{ "n": <16 random bytes, hex> }`. The number is the first four bytes of SHA-256("bitlogin-pair-check" ||
  s || P || H || K || n), as a big-endian integer, mod 10000. K is the world signer's key `R`, or the page's own key
  where the account is asked for alone. It is shown as four digits.
- The answer to the phone's tap is Way 1's note, unchanged: the site's sealed hand-off and/or `account`. The login
  name (Q5) isn't sent: the session holds none to send, and the world's own "Signing in as" check stays as Way 1.

**Code:**
- `worker/pairing.ts`:
  - `startHeadsetPairing({ qr })` answers instead of offering, and works the number out from `n`. It hears only `P`,
    and never with `create`.
  - `phonePairing().qrShow(at)` / `qrPoll()` listen under the tag for 3 minutes. After the first answer they settle
    for 2 s: one device is `found`, two or more is `two`.
- The worker:
  - `headsetBegin({ scanned })` is taken only at a sign-in address and reads the text as Q1's or refuses it;
  - `pairQrShow`/`pairQrPoll` on the phone; `pairFound`, `pairAnswer`, `pairEnd` and `pairOutcome` as for a code.
- `/pair/`: "Show a code for the headset to scan", the QR while the page is in front, then the same number, question
  and answer as a typed code. Two answers end it.
- `/headset/` and `/connect/`:
  - "Scan your phone's code" is offered where `window.top === window`, `window.nswp.scanCode` is a function and the
    page is at a sign-in address. Otherwise the typed code, as before.
  - "Can't scan? Show a code to type instead" is one press away.
  - `null` from the scan, or text that isn't Q1's, puts the press back with words.

**Tests:**
- `embedded/pairQr.test.ts`: the QR text and what isn't one, the tag, the number, the three choices, the answer read.
- `e2e/pairing.e2e.test.ts`, over stand-in relays:
  - a world and the whole account from one QR, with the same four digits on both sides;
  - two answers both refused, and both told;
  - no answer heard without the secret, or for a QR shown before;
  - a wrong number ends both sides;
  - create refused.
- `e2e/passkey.e2e.test.ts` ("The phone shows the code, and BitLogin's own page reads it"), with
  `window.nswp.scanCode` stood in:
  - the scan on `/headset/` signs the world and the headset's BitLogin in;
  - `null` and foreign text put the press back;
  - a code posted by the opener is ignored;
  - `/connect/` signs in as the whole account;
  - "Can't scan?" shows the typed code.


## QR first (2026-12-16)

The owner, word for word: "also on bitlogin. This QR login method should be the only method users see by default.
Not the pair code. That should be hidden under other or something". And on how fast: "i dont have time for this
development tiptowing around. Move fast and break things."

This replaces Q7's "offers both" on the phone, and makes the typed code a fallback everywhere a scan works.

- **The phone, `/pair/`:** signed in, the page opens on the QR at once, with no press: "Hold this code where your
  headset can see it". The typed code ("Type the code your headset shows", "Find the headset") moves under a closed
  "Other ways to sign in". A code that came in the address (the headset's own QR of this page) still goes straight to
  "Is the code on … a headset you are holding?", as now: that person scanned the headset, and the code is the way.
  - Signed out: "Sign in to BitLogin on this phone first", as now. The QR is for a signed-in phone; an account is
    still made from a typed code, under "Other ways".
- **The headset, `/headset/` and `/connect/`, where `window.nswp.scanCode` is given:** only "Scan your phone's code".
  "Can't scan? Show a code to type instead" moves under the same closed "Other ways to sign in".
- **Where nothing can scan** (no `scanCode`: Quest Browser, a desktop browser): the typed code stays the visible way,
  as now. It's the only one that works there, so it is never hidden.
- **The same order** behind a world's "Sign In using Phone" (it opens `/headset/`) and the account page's "Sign in
  with your phone" (the widget's phone screen in `element.ts`).
- **Every path ends in words** on `/pair/`: no return leaves the card blank or unchanged. A QR that no relay could be
  reached for says so at once ("Can't reach the relays from this phone…"), not when it runs out three minutes later.
- **A new release takes over at once:** the service worker skips waiting and claims open pages. A page told of the
  change reloads at its next quiet moment (hidden, or before any input was typed into it), so no page runs against
  another release's scripts. (12-16: a phone kept an old release's script under a new page, and the QR button did
  nothing.)

Tests (stand-in relays only):
- `/pair/` signed in shows the QR and no code box; "Other ways to sign in" reveals the code box, and a typed code
  still works.
- `/headset/` with `scanCode` shows only the scan press; "Other ways" reveals "Show a code to type instead".
- `/headset/` without `scanCode` shows the typed code, with no "Other ways" in front of it.
- A QR with no relay reachable says so, at once.

## /headset/ with no world: BitBrowser's first page (2026-12-16)

BitBrowser's welcome screen and its Settings › BitLogin open https://bitlogin.network/headset/ in a tab of their own
(no `window.opener`), for a visitor who may never have been to bitlogin.network. Its "Your BitLogin account" opens
/connect/ (there is no /account/).

- With no opener and no `#create`, the page doesn't look for a world. It says "Sign in with your phone" and one line
  ("Open bitlogin.network/pair on your phone: it shows a code. Scan it here, and this browser is signed in to
  BitLogin."), with only "Scan your phone's code"; typing a code is under "Other ways to sign in". Where nothing can
  scan, the typed code is in front.
- The phone signs this browser in to the whole account, as the account page's "Sign in with your phone" does.
- Success: "You're signed in", "Signed in. Worlds that use BitLogin know you now: the first time in each, press Allow.
  Nothing to type." (the orchestrator's words), and Done (closes the tab, or goes back). Where the browser says it gives
  BitLogin's frame its storage in every world (`window.nswp.storageAccess === "granted-for-bitlogin"`, BitBrowser 19g),
  "…know you now. Before one does anything as you, it asks once: press Allow. Nothing to type." The ask before acting
  stays (storage-access.md SA8) until the owner says otherwise.
- A phone with no account: /pair/ signed out says "No BitLogin account on this phone yet? Make one, or sign in, then
  come back to this page".
- Test: passkey.e2e "The phone shows the code…", its last part, with a fresh browser profile.
