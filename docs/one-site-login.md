# One sign-in across BitPortal: BitLogin at login.bitportal.network

Asked by the orchestrator for the owner (2026-12-09: "one login across all bitportal. Why cant it be done?").
Built on beta (see "As built" at the end); nothing is deployed. The DNS record and adding the domain to the Vercel
project are the owner's word.

## Why there is still a press

BitLogin's frame in a world is a third-party frame: bitlogin.network inside a world's site. Browsers keep a
third-party frame's storage apart per top-level site (Chrome, Edge, Brave, Safari, Firefox, the Quest browser and
BitBrowser all do, in their own ways). Today BitLogin asks for its own storage back with the Storage Access API
(docs/storage-access.md). Chrome as it ships gives it with no press. Brave, Chrome with third-party storage blocked,
and Safari don't.

A frame on the same site as the page it sits in is first-party: it isn't kept apart, and there is nothing to ask. If
BitLogin's frames served BitPortal's worlds from an address under bitportal.network, say `login.bitportal.network`,
then for every world at `<world>.bitportal.network` (and bitportal.network itself) BitLogin would be first-party in
every browser. That would mean no partitioning, no Storage Access API and no press.

It is one site, not one address. Storage is kept apart by site (scheme and registrable domain), so
`login.bitportal.network` and `w3.bitportal.network` share it. Origins still differ, so each world's page can't read
BitLogin's storage, and BitLogin's rules (a key never handed to a page, a grant per address) hold as today.

## Today, one press per top-level site

A storage-access grant is held per pair: BitLogin's site and the top-level site. One press in a world on
bitblocks.network (in the panel, or wherever the browser takes it) covers every world on bitblocks.network, since they
are one top-level site. bitportal.network is another, with a press of its own. Chrome documents that a grant lapses after
30 days without use, and the press is asked again. Brave hasn't been checked in a real Brave: the tests stand in for
it. Safari isn't asked at all (the owner, 2026-12-09), so it keeps the
window, per world.

So today it is per family, not per world: at most one press for bitblocks.network and one for bitportal.network. With
`login.bitportal.network`, bitportal.network's worlds would need none. bitblocks.network's would keep their one press
until they move.

## What moves

`login.bitportal.network` serves the same build as bitlogin.network: the same files, byte for byte, with the
integrity record naming the same commit.
- **The frames:** the signer frame (`/signer/`) and the panel (`/connect/panel/`) for BitPortal's worlds and shell.
  NSWP's kit and BitPortal's shell take BitLogin's address from one setting: for bitportal.network worlds it becomes
  `https://login.bitportal.network`.
- **The worker and its storage:** they come with the frames, on `login.bitportal.network`'s own origin. Its IndexedDB
  is a store of its own, empty at first (see "Carrying accounts over").
- **The sign-in window** (`/connect/`), opened from a bitportal.network world: opened at `login.bitportal.network`,
  so what it keeps is where that world's frames read it.
- **What doesn't move:** see "What stays at bitlogin.network".

The frames' code needs to know only one thing: which addresses are BitLogin's own. `SIGN_IN_ADDRESSES` gains
`https://login.bitportal.network`. Family rules, the VR way, Allow in VR and grants are all by the world's address,
and don't change.

## Carrying accounts over, without anyone losing theirs

An account is never only in a browser. It is on relays and can always be signed in to again with its login name and
password. So the worst case is one sign-in. The carry-over makes even that unneeded:

1. The first time `login.bitportal.network` finds its own store empty, the panel shows one line, "Bring your BitLogin
   sign-in", with a button. Nothing is asked on arrival.
2. The press opens `bitlogin.network` in a small window (top-level, so it reads its own first-party store). The window
   and the opening frame then exchange what a hand-off exchanges today (docs/sign-in-window.md): the receiving worker
   makes a one-time key, and the window's worker seals the signed-in account and the accounts kept there to it.
   bitportal.network's guest comes too, and the grants kept for bitportal.network and its worlds, so no world asks
   again. The sealed bytes pass through the pages only sealed.
3. `login.bitportal.network` keeps them as a sign-in is kept, beside anything it has already.
4. bitlogin.network keeps everything it had. Nothing is deleted there.

With the lock on at bitlogin.network, the window asks for the PIN once (or not at all, where the lock-keeper holds it
already), and the lock comes too: its record as it was (the same PIN, the same device unlock, its count of wrong tries)
and its key, under which the accounts are sealed again at the new address. The key goes to the new address's
lock-keeper, so the panel, loaded again, is open with no PIN typed twice.

Where the person never presses, nothing is lost: bitlogin.network still has their accounts, and the next press, or a
sign-in, brings them.

## Passkeys

A passkey is made for a relying party ID, the domain it may be used on. BitLogin's are made with no ID given, so they
are bitlogin.network's. A page at `login.bitportal.network` can't use a bitlogin.network passkey by default, since
bitportal.network is a different registrable domain.

There are two ways:
- **Related origin requests (WebAuthn Level 3):** bitlogin.network publishes
  `https://bitlogin.network/.well-known/webauthn`, listing `https://login.bitportal.network` (and
  `https://bitportal.network` if ever needed). A page there may then ask for `rpId: "bitlogin.network"`, and the
  person's existing passkeys work. As last read, Chrome and Edge have this from version 128 and Safari from 18, and
  Firefox doesn't. To be checked again before building. The Quest browser and BitBrowser follow Chromium, but that's untested. A list may name origins
  under at most five registrable domains. PRF (used for the lock's device unlock) gives the same output for the same
  credential and salt, whatever the origin, so a lock opened by device stays opened the same way.
- **Where it isn't supported:** the passkey is used in the bitlogin.network window (top-level, its own RP) and the
  result is carried, as a hand-off is today. That's one window, the same as today's fallback.

New passkeys stay bitlogin.network's: `rpId: "bitlogin.network"` explicitly, from both addresses. That keeps one set
of passkeys per person.

## Frame-ancestors and the content rules

`login.bitportal.network` sends exactly the same headers as bitlogin.network, by path:
- **The panel** (`/connect/panel/`): today's list, unchanged. It is framed only by BitPortal's shell
  (bitportal.network, www.bitportal.network, portal.bitblocks.network), never by a world, and never under a wildcard
  (securityPolicy.test.ts pins that). The first draft of this design said `https://*.bitportal.network`; that would
  have let any world frame the panel, so it was dropped.
- **The signer frame** (`/signer/`): `frame-ancestors https:`, as today, since any site may embed it. Its rules for
  who may do what are by the world's address, not by where it is framed.
- **`connect-src`, `worker-src`, `script-src`:** `'self'` means `login.bitportal.network` there, so they're unchanged.
  The worker loads from the same origin as its page, as the browser requires.
- **The worlds' side:** a world's own rules must allow framing `https://login.bitportal.network` (`frame-src`), and
  the kit's `postMessage` origin checks change from bitlogin.network to it. That is the builder's and BitPortal's to
  change.

## The DNS record

On bitportal.network's DNS, for Vercel:

    login.bitportal.network.  CNAME  cname.vercel-dns.com.

Then `login.bitportal.network` is added as a domain of the BitLogin Vercel project (the same deployment as
bitlogin.network), and Vercel issues its certificate. No other record changes. The owner adds the record. Adding the
domain to the project is a change to the live deployment, so it needs his word too.

## What stays at bitlogin.network

- BitLogin's own address and home: account settings, Sites you allowed, the take-back page, recovery, pairing a
  phone or headset (the phone opens bitlogin.network as today).
- Passkeys' relying party, and the `.well-known/webauthn` list.
- Every other site's frames (the app sites, sites outside BitPortal, bitblocks.network until its worlds move), and
  the sign-in window for them.
- The release folder and its integrity record. Both addresses serve the same files.

Take-backs reach both. A take-back is a record on relays (docs/take-back.md), read by every frame that holds the
account, at either address.

## What it costs

- Two stores, so two places a person's sign-in is kept: signing out of one doesn't sign out of the other. Sites you
  allowed would list both and offer "Sign out everywhere", which signs out at both.
- The lock, set separately at each address, unless carried (see above).
- Every release is served at both addresses. The release check reads both back.
- bitblocks.network keeps its one press per browser until its worlds move.

## Decided (the orchestrator, under the owner's standing rule: least friction, 2026-12-09)

1. The address is `login.bitportal.network`. The DNS record and the Vercel domain stay the owner's word, asked when
   the build is ready.
2. The lock's record is carried over, sealed record and tries, so nobody sets a PIN twice.
3. Firefox without related origin requests gets one window for a passkey there. Accepted.

## As built

- `SIGN_IN_ADDRESSES` (embedded/permissions.ts) names `https://login.bitportal.network`.
- Passkeys name `rpId: "bitlogin.network"` explicitly at both real addresses (passkey.ts `rpIdFor`), for sign-in and
  the lock's device unlock; elsewhere (a local copy, the beta address) the page's own host, as before.
- `/.well-known/webauthn` lists `https://login.bitportal.network`, served as `application/json` (vercel.json), pinned
  by securityPolicy.test.ts.
- The panel's line, "Already have a BitLogin account?", shows at login.bitportal.network where nobody is signed in.
  Its press opens `https://bitlogin.network/connect/#bring`. The worker steps (worker/move.ts, cryptoWorker.ts):
  - `moveReady`, at the new address only, and only while its store keeps nothing: a one-time key;
  - `moveSeal`, at bitlogin.network only, for the new address only (`mayMoveTo`): the signed-in account and every
    account kept, the lock's record and key, bitportal.network's guest, and the grants for bitportal.network and its
    worlds, sealed to that key. Locked, it asks for the lock to be opened there first;
  - `moveOpen`, at the new address: kept as they were, never over anything kept there, and offered once.
  A local copy names the address it brings from on its page (`data-bring-from`), for the tests.
- **The sign-in window offers it too (2026-12-10, the orchestrator's, for BitBrowser, which signs in through the
  window and never the panel).** At login.bitportal.network, with nobody signed in and nothing brought before, the
  window's first screen says "Already have a BitLogin account?" above the sign-in. The same press (`bringAtPress`,
  connect.js); brought, the window goes on to the site's question as that account.
- **A headset at a bitportal.network world (2026-12-10).** `signInFromPhone()` opens login.bitportal.network's own
  `/headset/` (the same build, no header change). Its QR and words send the phone to `https://bitlogin.network/pair/`,
  where the accounts people have are kept (`phoneAddress`, `headsetPairUrl`, embedded/pair.ts). The headset page's
  address follows the code in the link's fragment (`#K7QF-3MPX@https://login.bitportal.network`); the phone believes
  only an address of BitLogin's own headset pages it takes codes from (`readPairLink`, `headsetPagesFor`). The
  headset page's first line names the address it is at ("Check that the address bar says login.bitportal.network."),
  and so does the phone's question; for a typed code the phone names both. The phone's answer is sealed to the
  world's signer at login.bitportal.network (the offer's `to`), as before. A local copy names its phone's address on
  its page (`data-pair-at`).
- The lock-keeper starts at BitLogin's own addresses framed as well as at the top, so the key brought with the lock
  opens the panel with no PIN.
- Tests: worker/move.test.ts; securityPolicy.test.ts; pair.test.ts; storageAccess.e2e "brings an account and its lock
  from BitLogin's other address"; passkey.e2e "BitPortal's switch", a headset at a bitportal.network world signed in
  from a phone through login.bitportal.network's /headset/, and the window's bring.

## Firefox: the passkey window (built 2026-12-09)

Decision 3 said a browser without related origin requests gets one window for a passkey at login.bitportal.network.
156 didn't build it: until this, in Firefox, a passkey sign-in, sign-up or the lock's device unlock failed there with
an error (password sign-in worked). Built now: `passkeyWindowAsk.ts` (the asking page), `passkeyWindowAnswer.ts` (the
window), the `#passkey` route in connect.js, and the routing in `runPasskeyCeremony` and `askLockDevice` /
`createLockDevice`. The design below is as approved, with the orchestrator's additions (2026-12-09):
- The window answers only `window.opener`, never a parent, and does nothing when framed. /connect/ is never framable
  (`frame-ancestors 'none'`, X-Frame-Options DENY), pinned in securityPolicy.test.ts.
- Before the prompt it says in one line who asked and for what: "BitPortal (login.bitportal.network) is asking to use
  your BitLogin passkey to sign you in", and the same for making an account, opening the lock and adding the device's
  unlock. Nothing to press, unless the browser refuses the prompt without one: then one "Continue with your passkey".
- No `getClientCapabilities`: the window.
- The opener gone before it asked, or during the prompt: nothing is posted, and the window closes.

**The opener policy (checked 2026-12-09).** The window needs its opener's link. Every page under vercel.json's general
rule sends `Cross-Origin-Opener-Policy: same-origin`, which would cut it, but the pages that ask for a passkey at
login.bitportal.network don't: the account page is /connect/ (account.html is sent there), as are the sign-in window
and the panel, and /connect/ sends no opener policy. So no header was loosened. Of the general rule's pages only
/demo.html carries the widget; there, in Firefox, the window opens without its link and a passkey ends as "closed". The
browser test asks from the account page, served with the live headers.

**Where no passkey works.** A passkey's failure (cancelled, which is also what a browser says where none was found;
or one that gives no PRF) says, on a Linux desktop, which stores work there: Bitwarden's extension or a security key
such as a YubiKey, and that KeePassXC's can't yet (`passkeyStoresLine`, the table in passkey-login.md). The widget, the
panel and the lock's device unlock all say it.

**The owner's check (his, in Firefox on a desktop).** A virtual authenticator can't show a passkey made in one window
used again in the next: each window is a new page with its own device, and a passkey moved between them loses its PRF
secret (tried, 2026-12-09). So, once this is on main, in Firefox on his desktop, at
https://login.bitportal.network/connect/ (a throwaway account, or his own, as he chooses):
1. "Use my passkey" opens a small bitlogin.network window that says "BitPortal (login.bitportal.network) is asking to
   use your BitLogin passkey to sign you in", then Firefox's own passkey prompt. Choose the passkey: the window closes
   and the page is signed in as the same account as at bitlogin.network.
2. With the lock on and this device's unlock added, Lock now, then "Unlock with this device": the same, ending
   unlocked.
3. Close the window before choosing a passkey: the page says the prompt was cancelled, and nothing changes.
On Linux, Firefox keeps no passkeys of its own: the passkey has to be in Bitwarden's extension or on a security key.

**What a passkey is for, in BitLogin.** Only its PRF output, under a salt of BitLogin's own. Sign-in and sign-up
derive the account's credential from it in the page (`runPasskeyCeremony`, `passkey.ts`). The lock's device unlock
wraps the lock key with it (`lockDevice.ts`, its own salt). Nothing else of the passkey is used. So the window needs
to run only the passkey prompt, at bitlogin.network, and hand back the PRF output. It signs nobody in at
bitlogin.network, carries no session, and leaves the move's rules (once, into an empty store) as they are.

**When.** Only at login.bitportal.network (where `rpIdHere()` names `bitlogin.network`, not the page's own host), and
only where the browser doesn't say it can: `PublicKeyCredential.getClientCapabilities()` without `relatedOrigins:
true`, or no such method. Chrome, Edge, Brave and the Quest browser say it and keep today's direct prompt.
bitlogin.network itself never uses the window.

**How.**
1. At the press, the page opens `https://bitlogin.network/connect/#passkey` (inside the press, so it opens). On a
   phone that is a tab, as the sign-in window is.
2. The window says "ready" to its opener, addressed to `https://login.bitportal.network` only (the orchestrator,
   2026-12-09), so an opener anywhere else is never told the window is there. The opener answers with one ask, naming only which of four it is:
   - `sign-in`: the account passkey, discovered, the account salt;
   - `sign-up`: a new account passkey, then the pinned assertion where the authenticator gives PRF only then
     (audit BL-17, as `runPasskeyCeremony` does);
   - `lock-open`, with the lock passkey's credential id: that passkey only, the lock's salt;
   - `lock-add`: a new lock passkey, the lock's salt.
3. The window builds the options itself, from BitLogin's own code. **The asker never names a salt, an rpId or a
   challenge**, so it can't ask for any secret but those four. That is the line that matters.
4. The window answers only an opener whose origin, as the browser stamps it (`e.origin`), is exactly
   `https://login.bitportal.network`, and posts the answer to that origin only. Any other page that opens it hears
   nothing at all: an ask from it gets no answer and no prompt. It runs one ceremony, then closes.
5. The answer is the PRF output (base64url), plus the credential id for `lock-add`. The page goes on exactly as after
   a direct prompt.

**What a page can and can't get.** login.bitportal.network's own page gets what it would get from a direct prompt in
Chrome, no more. Another origin gets nothing: no prompt is shown for it. The browser's prompt names bitlogin.network,
and the window says which address asked.

**Cost to the visitor in Firefox there:** a window (a tab on a phone) for each passkey use: each sign-in, sign-up,
and opening the lock by the device. The PIN and a password need no window.

**Tests.** Unit tests (passkeyWindow.test.ts): which pages use the window; that an ask names one of four and nothing
else is read; that only the opener at the right address is answered; that a framed window, a window with no opener,
and an opener gone mid-prompt get nothing; the press-only-when-needed rule. A browser test in Chromium
(passkeyWindow.e2e.test.ts), two local copies served with the live headers, the asker told to use the other
(`data-passkey-window`), and a virtual authenticator in the window only (so every answer came through it): an account
made from the account page, the lock's device unlock added, the lock's window closed early (still locked, and the PIN
opens it); and a foreign address that asks blind hears nothing and starts no prompt. Firefox in Playwright has no virtual authenticator, so a real
Firefox passkey is the owner's check (above).

**Answered (the orchestrator, 2026-12-09):** the prompt starts as the window opens, with the button only where the
browser refuses without a press; and no `getClientCapabilities` means the window.
