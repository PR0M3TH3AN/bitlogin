# BitLogin — open items

Updated: 2026-12-21

**Read this first (2026-12-08).** Much of what this file says is "on `beta`" reached `main` in #36 to #64, and is
live. A remembered site's "thirty days" (and "seven for any other") became no end until it is taken back, in #88. A
take-back is checked on every load (#85) and an open page hears it within seconds (#103). The item-by-item check of
2026-12-08 ticked what is done; the sections at the end gather what was only in session notes, branches and the
design docs' own "later" paragraphs, so that nothing lives anywhere else.

## BitPortal Agents and BitBrowser

The Agents importer reads this checklist. Its default preview includes open items.
Use `--include-done` for completion history. Editing this file does not change the signed board.

### Remaining work

- [ ] Verify native BitLogin menus on a physical Quest in BitBrowser. Open Wallet, return to the account,
  then open Files. Check that the old menu closes, stale selections do nothing and changing accounts
  withdraws the previous labels. Check the profile draft reaches review without publishing.
- [ ] Check the wide approval window on a physical Quest. Verify the origin, sensitive permissions,
  More info, pointer alignment and return to BitPortal after the window closes.
- [ ] Verify the BitPortal Agents client with the production BitLogin signer after rollout. Check the
  import control appears only on supported origins and that canceling sends nothing. Keep roster
  publication, proposal signing, import and private export subject to separate owner reviews.

### Completed work

- [x] Finish BitLogin review for the Agents roster, owner proposals, private export and separate BitRelay import.
  [#256](https://github.com/PR0M3TH3AN/bitlogin/pull/256) covers the [client and signer](agents-backlog.md).
  The browser tests use disposable accounts and intercepted requests. The beta address cannot import.
- [x] Summarize approval requests on desktop, mobile and wide headset windows. Keep the origin and sensitive
  permissions visible and provide the full list under More info. [Production #258](https://github.com/PR0M3TH3AN/bitlogin/pull/258).
- [x] Offer standalone account, Wallet and Files navigation to BitBrowser. Keep the address in sync and
  withdraw stale choices on navigation, redraw or account changes. [Production #260](https://github.com/PR0M3TH3AN/bitlogin/pull/260).
- [x] Review public profile drafts inside BitLogin. Only the user can publish from the account page.
  [Production #260](https://github.com/PR0M3TH3AN/bitlogin/pull/260) and [menu contract](page-actions.md).
- [x] Test the BitLogin menus with the BitBrowser Java and JavaScript fixtures. All 18 cases and three
  menu exchanges passed on build `93d07d4204d440f2` with synthetic data and mock ports.
  [BitLogin checks](https://github.com/PR0M3TH3AN/bitlogin/actions/runs/50706509784) passed on the production merge.

## storageAccess e2e red in the full gate on the ThinkPad (found 2026-12-17, in #243's release)

- [ ] Find why two storageAccess tests time out under the full gate, and fix the cause (never by raising a limit).
  They are "an account switched in another tab" (:390, the world never hears the switch back within its 60 s poll)
  and "granted with no press, but its worker never starts there" (worldState's 30 s wait for "ready"). Both pass
  alone (2/2) and with their file (21/21).
  - 2026-12-17 runs, full-check.sh on the ThinkPad: 7 red of 9, at 45292e1, at a38f5b8, at a38f5b8 with 243's
    product code taken out, and at 79c115c, from before 243. That last one started at load 3.0 and 55 °C.
    79c115c was green earlier the same day, and in the four release gates before it.
  - So it isn't #243. The orchestrator ruled: ship, and log it here. BitUnlock's and BitRelay's trial browsers ran
    beside some of these runs, but not beside the 79c115c control.
  - Next: run the file under the full gate with Playwright traces on, to see whether the signer frame's
    BroadcastChannel message or the worker start is what's missing.

## A second clear while BitLogin reopens: "signed out" about 30 s late (found 2026-12-16, in #236)

**What happens.** Clearing BitLogin's site data closes each worker's storage connection. The worker then reopens its
storage to read whether its session is still kept (worker/stillHere.ts), and only then tells the pages "signed out".
Suppose the same storage is cleared a second time while one of those reopens is under way. Chrome holds that reopen
until it gives up, about 29 s later, with an AbortError. Until then, a world's frame isn't told it is signed out. It
stays "unlocked" to its world, and its worker still holds the key in memory.

**Who can reach it.** A person who clears the site's data twice in quick succession: two presses of "Clear site data",
or devtools' clear right after the browser's own, within about a second. One clear doesn't: the reopen after it
answered within milliseconds in every logged run. The SW19 e2e cleared the panel's storage and the world frame's
storage one after the other. Those are the same storage, so it reached this 1 run in 2 or 3. #236 now clears each
storage once.

**Steps.**
1. Signed in, with a world open that holds BitLogin's frame, and BitLogin's panel open over it.
2. Clear BitLogin's site data twice, about 0 to 1 s apart.
3. The panel may take about 30 s to say it's signed out, and the world can take as long to hear `unlocked: false`.

**Fix, after #236.**
- [ ] On a close under the store, stop using the session at once (as `leavingFrom` does): nothing is signed while
      whether it's still kept is unknown. Tell the pages "locked", not "signed out", until the read answers.
- [ ] An open that hasn't answered in a few seconds counts as "unreadable", and is tried again. Nothing waits on one
      open for good.
- [ ] An e2e with two clears 300 ms apart: the world hears it can't sign within 2 s, and hears "signed out" once the
      read answers.

## QR first, and pages that are one release (2026-12-16)

The owner: "This QR login method should be the only method users see by default. Not the pair code. That should be
hidden under other or something." Spec: `docs/phone-shows-the-code.md`, "QR first (2026-12-16)". Releases now go as
soon as their gate is green (the owner: "Move fast and break things").

- [ ] A page folder served by the service worker from its own release, whole (branch `fix/pair-show-qr`).
- [ ] `/pair/` opens on the QR; the typed code under "Other ways to sign in".
- [ ] `/headset/` and `/connect/` with a scan: only the scan press; typing under "Other ways". Without a scan: the
      typed code, as now.
- [ ] Every return on `/pair/` ends in words; no relay reached says so at once.
- [ ] A new release's worker takes over at once, and open pages reload at a quiet moment.

## Sign-in window: what shipped, and what is next (2026-11-19)

A site that embeds the widget can read the password as it is typed, and one
BitLogin account is one identity on every site. So the password is now typed
at one address, BitLogin's own, and other sites ask a hidden signer of that
address. Design: `docs/sign-in-window.md`. Asked for by the owner while
building signing inside NSWP worlds; the first asking site is that
repository's flat demo (`docs/plans/signin-demo`).

**Shipped, and live at `https://bitlogin.network`:**

- `/signer/` (embedded unseen by a site) and `/connect/` (the window a site
  opens), with headers of their own (§SW6). Pull requests #31 and #33.
- The key moves from the window to the signer inside the crypto workers
  (§SW4). What arrives can only sign.
- The signer signs a note and a reaction for a site the user allowed, marks
  each with the site's address, and refuses everything else (§SW5).
- It remembers a site for thirty days, encrypted at rest, until the user
  signs out of it there (§SW11).

**Owner decisions taken 2026-11-19:**

- BitLogin's own site is the sign-in address for every BitLogin system,
  BitPortal included. It is the default and must not be the only one
  possible: the site is static and anyone can serve it.
- A password is never typed into an asking site.
- A site the user allowed stays allowed across page loads.
- An optional lock, with a PIN as one way to open it, even though a PIN is
  not a strong gate: some people want one for privacy at home.
- One press for a new site stays for now. Ways to lighten it are to be
  explored (§SW15).
- Several profiles on a device, natively.

**Where the work happens (owner's decision, 2026-11-19).** On the `beta`
branch and the beta site, `https://bitlogin-beta.vercel.app/`, a second
sign-in address with the same pages and headers. `main` is promoted from
`beta` once a piece is solid, and only then does `bitlogin.network` change.
How: `CONTRIBUTING.md`, "Release channels".

**What an approved app must be able to do (owner, 2026-11-19).** Once a user
has approved an app, it signs and sends in the background, with no prompt,
as apps do with the embedded widget today. The design allows this; as built
it covers only a note and a reaction. Item 1 is what extends it.

**Next, in this order.** None is started. The order was changed on
2026-11-19 from the one in pull request #34; the reasons are under each item
that moved.

- [ ] **1. What an application declares (§SW9).** **Built on `beta`
  2026-11-19, not promoted.** The owner's five decisions are taken and
  built (§SW9.10). Still to do before it is promoted: move one real
  application onto it (Tessera is the
  smallest: six kinds, one service key, no background signing outside a
  purchase); try it by hand on the beta site; and a wallet connection
  through the window (§SW9.9), which bitunlock and Satisfied need. Moved
  from fourth to first. Until it exists no real app can use the window, so every app stays
  on the embedded widget, which is the path this work exists to retire; the
  lock would be polishing a flow nobody is on. From a read of their code on
  2026-11-19: bitunlock asks its signer for web-request proofs, private
  messages and a wallet connection; bitvid for video events, lists, reposts,
  deletions, zap requests, application data, and encrypting and decrypting.
  BitPortal's own `/account/` sign-in waits on this too (its `AGENTS.md`).
  The design has to settle:
  - A permission set the app declares and the user sees once, in the window.
    The signer then signs those kinds in the background and nothing else.
  - Application data (kind 30078) for an app's own settings, with the
    addresses BitLogin keeps capsules at never writable by any app.
  - Encrypting and decrypting for an approved app. A handed-over session
    refuses both today, on purpose (§SW4).
  - Limits that fit an app. Six signatures a minute throttles one that signs
    in bursts; a limit per permission, not one number for every site.
  - Which kinds still ask every time. A deletion or a profile change that
    prompts each time is a visible change from how the apps work now.
  - How broad a silent permission may be before "approved" means "has the
    identity". This is where the model holds or fails.
- [ ] **2. Find out what browsers keep for an embedded signer.** Moved up
  from the owner's list, because it decides how everything above feels:
  Safari, Brave, a phone, and the Quest browser. Where an embedded page gets
  no lasting storage, "approved for thirty days" becomes "asked on every
  visit". In a headset that is worse than an annoyance (see "In a headset").
- [ ] **3. The optional lock (§SW12).** Off by default. Opened by a
  BitLogin PIN or by the device's own unlock through a passkey used only as
  a wrapping key. Covers what the signer remembers for each site.
  - Starts in `spec.md` §21: it is key handling at rest.
  - The PIN wrap needs both the device key and an Argon2id-stretched key. A
    count of wrong tries removes the record. The PIN is never a credential.
  - The device's unlock makes no account and no capsule, and leaves the
    derivation chain alone (see "Standing rule" below).
  - The device's unlock is the more important of the two, not only the
    stronger. A site can open a look-alike window and a typed password or
    PIN does not resist that; a passkey prompt is bound to the real address.
  - The embedded signer's page gains a small panel for this one thing: its
    policy (§SW6), the policy tests, and the site-to-signer messages change
    with it. The NSWP kit must show the frame and allow it the passkey
    prompt.
  - Say in the interface what a PIN does not protect against, where it is
    turned on.
  - Decide: how long unused before it locks (fifteen minutes suggested), and
    how many wrong tries (eight suggested).
  - Browser test: lock, unlock by each way, wrong tries, a reload, and that
    a site can read none of it.
- [x] **4. The same lock on the sign-in address's own session (§SW13).**
  Done (2026-12-08 check): the lock covers the sign-in address's own session, and the window asks before Allow (`docs/sign-in-window.md` §SW13).
  Then a new site is: the window, unlock, Allow, with no password.
- [x] **5. Several profiles.** `docs/account-switching.md` first (a design,
  Done (2026-12-08 check): kept accounts and a chooser, each a whole account (#38, `docs/account-switching.md`).
  not built), then the picker in the window and a profile per remembered
  site (§SW14). **Decide before building:** whether each profile is a whole
  account with its own password and phrase, as that design says, or whether
  several profiles come from one recovery phrase. Since v0.7 a new account's
  key is derived from its phrase (`spec.md` §11.6), so a second profile
  could be a second derivation label. One phrase to back up for all of them
  answers the failure that started the relay-loss work; the cost is that one
  leaked phrase exposes every profile, and that profiles made that way are
  provably the same person to anyone holding the phrase.
- [ ] **6. Explore fewer presses for a new site (§SW15).** The browser's
  storage-access permission, and its federated sign-in. Neither is tried.
  The one deliberate act stays; the window is what might go.
- [x] **7. One place to see and take back the sites allowed.** The account page at `/sites/` can
  take back one site or sign out of every site. See [take-back](take-back.md) and §SW18.
- [x] **8. Names of BitLogin's own.** The messages and the tag are NSWP's
  Done (2026-12-08 check): the names were decided: `bitlogin:site`, with NSWP's envelope kept (`docs/sign-in-window.md` §SW9.10 item 3).
  (`nswp-signer`, `nswp-handoff`, `nswp:world`), kept so that kit worked
  unchanged. Decide BitLogin's with the version item 1 needs.
- [ ] **9. A check that the live sign-in address is a reviewed build.** One
  address now holds every user's sign-in, where the vendored widget was
  designed so that one bad deploy could not reach every site at once
  (`.agents/memory/architecture.md`). Beta-then-promote narrows that; it
  does not close it. Wanted: after each production deploy, compare the live
  files with `npm run release:artifacts` for the same commit, and say so
  somewhere a user could look.

- [ ] **10. BitLogin as the relay broadcaster** (asked for by the owner,
  2026-11-19). Design: `docs/relay-broadcast.md`. An application hands over a
  signed note and BitLogin sends it to the author's write relays, the read
  relays of whoever it tags, and the best relays this device has seen when
  the author's own list is thin. Not started. Five decisions are the owner's
  (§RB10). Found while writing it: every account BitLogin creates is given a
  public relay list of all thirteen vault relays, several of which do not
  work (§RB1, §RB8).
- [ ] **11. The browser's own password prompt** (asked for by the owner,
  2026-11-19). The browser should offer to save the login name and password,
  and fill them in later, both at BitLogin's own address and in an
  application that embeds the widget.
  - [x] Sign-up, recovery and rotation put the login name and the generated
    password in real, `autocomplete`-marked fields of the form that is
    submitted. Sign-in already did. Checked in Chromium, Firefox and WebKit
    (`passkey.e2e.test.ts`). On beta 2026-11-19.
  - [ ] **Owner: look at the prompt itself** in Chrome, Firefox and Safari,
    on a computer and a phone. No test harness sees a browser's own save
    prompt or fill menu. Two things to watch for: whether Safari offers to
    save when the form is submitted and no page loads after it, and whether
    Safari and phone browsers fill fields inside the widget's shadow root.
    If either fails, the fix is a save step that loads a page, or the
    fields moved out of the shadow root.

- [x] **12. Who a visitor is, in a world (§SW16).** **Built on `beta`
  2026-11-19.** Passed on from the BitPortal / NSWP session; the owner said
  yes to both parts the same day.
  - [x] The signer's `state` reply carries `name`, `picture` and `about`
    from the person's own signed profile, fetched and checked by BitLogin's
    worker in the sign-in window and sealed into the hand-off.
  - [x] A room pass through a request of its own, `{ t: "pass", id,
    session }`. The site supplies a session key; the worker builds the rest.
    `sign` still refuses kind 27300. Accepted by NSWP's `verifyRoomPass`.
  - [ ] The kit side is the NSWP session's: ask for a pass after unlock,
    check it, join by name, and read `picture` and `about`.
  - [x] Not available to an application that declared permissions. Add a
    Done (2026-12-08 check): `client.roomPass` for an app whose set signs 27300 (#64, `embedded/client.ts`).
    declared permission for it if one ever needs it.
  - [ ] A profile is as it was when the site was allowed: it is not fetched
    again until the user is next asked. Decide whether that is fresh enough.

- [ ] **13. Four tightenings relayed by the NSWP session** (2026-11-19).
  The owner said yes to all four the same day.
  - [x] **Slower limits for a world:** 3 a minute and 20 an hour, the same
    as NSWP's kit 0.28.0. A room pass counts. On `beta`.
  - [x] **Remembering (§SW11),** as the owner settled it later the same
    day through the NSWP session: on unless unticked, for every site;
    thirty days for a site on `KNOWN_APPS`, seven for any other. The first
    rule (unknown sites for one visit unless ticked) was built and
    withdrawn. On `beta`.
  - [x] **A room pass is counted apart from notes:** two a minute and ten
    an hour, NSWP's numbers. On `beta`.
  - [x] **The list of sites allowed (§SW18):** `/sites/` at the sign-in address. See item 7.
  - [x] **A real "remove"** (`docs/take-back.md`). "Take it back" and
    "Sign out of every site" at `/sites/` publish a sealed record on the
    user's relays; every embedded signer reads it on its first page load
    and then daily, and forgets its site. The signer's page may now contact
    relays (`connect-src 'self' wss:`), by the owner's decision. On `beta`.
  - [ ] **Two follow-ups to the take-back check** (`take-back.md` §TB10):
    a relay client in a worker that holds no key, and asking a handful of
    relays where it asks up to twelve.
  - [x] **A take-back tried on public relays** (2026-11-19, one run): it
    worked, and ten of thirteen built-in relays held the record. The three
    that did not are the three that never connect.
  - [ ] **Check after some days whether relays still hold a take-back
    record.** One run says nothing about how long they keep it.
  - [ ] **Keep a user's relay list alive** (item 10): the take-back check
    follows their NIP-65 list, and nothing yet repairs a list that has
    gone stale or looks for live relays (NIP-66).
  - [x] **The lock (§SW12, `spec.md` §21.5):** a PIN, the device's own
    unlock offered first where it was added, five tries, "Lock now", off by
    default. On `beta`. While it is on, no site is remembered.
  - [ ] **OWNER'S DECISION: the lock inside a site.** The panel in the
    embedded signer (§SW12) is not built; with the lock on, sites are
    allowed per visit instead. Building the panel changes §SW6 and needs
    the NSWP kit to show the frame.
  - [ ] **Try the lock on real devices:** a fingerprint or face reader,
    Safari, a phone.
- [x] **14. One Allow for a family of sites** (asked for by the owner
  through the BitPortal session, 2026-11-19). Design: `docs/site-family.md`.
  **Built on `beta` 2026-11-19.** At the second site of a family the window
  asks once, "Allow every bitblocks.network site" or "Just this one"; after
  the first, every site under that domain is signed in with nothing
  pressed, for notes, reactions and room passes only, with counts shared
  across the family. The owner's four decisions are in §SF9.
  - [ ] **Try it at the real worlds,** once it is on `main` and BitPortal
    has it vendored. Nothing has been tried at `bitblocks.network`.
  - [ ] **Run the family test in Firefox and WebKit** (§SF10): it runs in
    Chromium only.
  - [ ] **Keep the Public Suffix List current:** a step in the release
    checklist to run `scripts/update-public-suffix.mjs`.
- [ ] **15. Always show who is signed in** (asked for by the owner,
  2026-11-19, after the window signed them in to a world as the wrong
  account). The Allow screen now shows the profile's name and picture, the
  whole npub, and "Use a different account", with the buttons at the top.
  On `beta`.
  - [x] **The widget itself** (`<bitlogin-auth>`, so the account page) and
    the sites page show the picture, name and whole npub. On `beta`.
  - [ ] **An extension or remote-signer session** still shows the key
    alone: the profile is read by the worker, which holds no session for
    those.
  - [x] **Several accounts kept on one device, and a chooser**
    (`docs/account-switching.md`, "What is built"). In the widget, the
    sign-in window, and for a site through `switchAccount()`. On `beta`.
  - [ ] **Try account switching in Firefox and WebKit, and with password
    accounts.** It was tried in Chromium with passkey accounts.
  - [ ] **A way for a site to draw its own sign-in and account switcher**
    over BitLogin's client. `state()`, `onChange()`, `signIn()`,
    `switchAccount()` and `signOut()` exist; an application's `state()`
    carries no name or picture (it is not handed the profile), and nothing
    documents the whole as one interface.
  - [ ] **The "signer didn't answer" the owner saw at two worlds** (Brave,
    2026-11-19, about 22:06) is not explained. Tried 2026-11-19: Brave
    157 with Shields at their defaults gets `ready` in 0.4 to 0.7 s and
    `state` from the live signer at two world addresses, as Chromium does.
    Not tried: Shields set to aggressive, or cookies blocked. The signer
    now loads itself again once if a file fails to arrive.
  - [x] **Every way in and every way back, walked in a browser**
    (2026-11-20): an account BitLogin made and an imported key, each
    restored on a fresh device by login name and password, by pasted key,
    by phrase, by phrase with the recovery export, by key file, and (the
    made one) by phrase alone with every relay emptied. Kept as a test.
    Found and fixed on the way: a phrase with a capital in it was refused.
    Chromium only, against the mock relays.
  - [ ] **The password-form test in WebKit fails about one run in several**
    and passes alone. Cause not found.
  - [x] **From the BitPortal session, decided by the owner 2026-11-20:**
    reserved kinds at a local address where BitLogin is itself local; a
    "taken or not" answer to `want`; and a line in the window when a site
    asked for more than it may have (§SW9.3a). On `beta`.

- [ ] **16. The sign-in panel: BitLogin inside BitPortal's shell (§SW19).**
  Asked for by the owner 2026-11-21 ("Keep all of it in app and not in a
  separate window"); confirmed in this session the same day.
  - [x] `/connect/panel/`, made from the window's page at build time;
    framed only by `PANEL_CLIENTS` (`https://portal.bitblocks.network`),
    with passkeys allowed. Finds the world's signer in the client's frames.
    Sign-in, the question, the account chooser, the lock and "Account and
    more" (the whole widget) all in the panel. On `beta`.
  - [ ] The client half is BitPortal's: the shell's frame, the world's "ask
    my client" path in the kit, the Airlock. Sent the address and the
    message shapes (§SW19.2).
  - [x] Tried in Chromium, Firefox and WebKit (Playwright's builds) with a
    password account; Chromium with a virtual passkey.
  - [ ] **Owner: try it in Brave and Safari,** with your real passkey and
    password manager, and see whether Brave keeps the panel signed in
    after the client's last tab closes. No harness reaches those.
  - [x] Careful kinds asked each time (§SW20): `propose`, for a profile, a
    deletion and a relay list. On `beta`. The kit side and the name in
    NSWP-10 are the NSWP session's.
  - [x] A wallet for a world (§SW20): `wallet`. Bitcoin Connect first, a
    pasted NWC connection second, bound to the world's address. On `beta`.
  - [x] The private key shown in the panel only after a fresh proof
    (§SW19.7). On `beta`.
  - [x] **Ecash (NIP-60), option (b)** as the owner chose 2026-11-21:
    BitLogin holds the wallet and pays a world per press (`docs/ecash.md`).
    The wallet, the browser copy written first, recommended mints
    (NIP-87), `pay` for a world, and the wallet's screens. On `beta`.
  - [x] **Files on Blossom servers** (`docs/files.md`), asked for by the
    owner 2026-11-21: the file browser in the panel (folders, move, copy,
    rename, delete, public and private), a folder for each world, servers
    ranked and marked free or paid, usage shown, a paid server paid up to
    a limit, and `file-save` / `file-pick` for a world. On `beta`.
  - [ ] **Owner: try the file browser against a real Blossom server.** It
    has only seen a mock one.
  - [ ] Files still to do: a world saving to its own folder without a
    press; mirroring; the client library's methods; Cashu payment.
  - [ ] **Owner: try the wallet with a few real sats,** at a mint you
    choose. It has only seen a mock mint and a test mint of pretend sats.
  - [x] Open the standalone wallet at `/connect/#wallet` (see [account navigation](account-at-its-own-address.md)).
  - [ ] Ecash still to do: sending a token and nutzaps (NIP-61). (Secrets derived from a seed, so nothing is lost in a
    crash, are built: #68, `docs/ecash-seed-counter.md`.)

**In a headset** (read from BitPortal's `AGENTS.md` and the NSWP plans
`signing-in-worlds.md` and `in-game-identity.md`, 2026-11-19). These bound
the items above; none is BitLogin's to decide alone.

- During a headset session no window can open and nothing but the world can
  draw. So the sign-in window, the Allow press and the lock's PIN panel
  cannot appear there. A visitor approves a world on the flat browser first.
- That makes the remembered approval (§SW11) the whole of signing in VR: it
  is what lets a world sign in the background once the visitor is inside.
  Item 2 has to include the Quest browser for this reason.
- Of the lock's two ways in, only the device's unlock could work during a
  session, and whether its prompt can appear there is untested (the NSWP
  plan's test C). If it cannot, the NSWP plan links a headset once, from the
  visitor's own BitPortal room, by a code approved on a phone; that needs a
  protocol change there, and from BitLogin a way to approve from another
  device. The older request in this file, "Pair a device without a QR or a
  long paste", is the same need.
- BitPortal names `https://bitlogin.network/` as the signer in every
  arrival (`INSTANCE.signer`). To try the beta address from BitPortal that
  value has to point at it, in a BitPortal build made for the purpose; it
  is the owner's to change.
- BitPortal never draws BitLogin in a canvas or a headset session. Since
  2026-11-21 its shell frames the sign-in panel (§SW19), by the owner's
  decision; nothing else of BitLogin's is framed by it.

**Owner action items:**

- [ ] Try the live flow with your own account, including a reload:
  `?at=live` on the NSWP flat demo. Tried so far only with throwaway
  accounts in the browser test.
- [ ] Point `beta.bitlogin.network` at the beta site, if a `vercel.app`
  address is not what you want testers to see. The domain's DNS is not on
  Vercel, so it needs a record added where the domain is managed, and then
  `vercel domains add beta.bitlogin.network bitlogin-beta`. Sessions and
  passkeys belong to an address, so changing it later signs beta testers out
  once.
- [ ] Confirm `bitlogin.network` as the sign-in address for good before
  item 1 ships. A device-unlock passkey is bound to the address it was made
  at. Changing the address later costs each user one ordinary sign-in, not
  an identity, but it should be chosen on purpose.

**Notes for whoever builds this:**

- CI's `static-analysis` job runs `semgrep scan --config auto`, which is
  broader than `npm run security:semgrep`. Run both before pushing. Two
  things it caught on 2026-11-19: a message posted to any origin, and
  randomness asked for inside a `try`.
- Pushing a branch other than `beta` makes a preview deployment and merging
  to `main` makes a production one. `beta` deploys only when someone runs
  `npm run deploy:beta`. Vercel's free plan allows 100 deployments a day
  across every project, and that limit was reached on 2026-11-18. `vercel curl <path> --deployment <url> -- -sI` reads a
  protected preview's headers.
- The browser tests need the demo built first (`npm run build:demo`).
- Nothing here signs anyone in from automation: the browser tests make
  throwaway accounts against the mock relays.


## Relay-loss response (2026-11-18)

The owner's own account was dropped by every vault relay. The password and
the recovery phrase both failed; only a separately stored `nsec` saved the
identity. Shipped in response as spec v0.7 (see CHANGELOG): new accounts
derive the everyday key from the recovery phrase (§11.6), a lost account can
be rebuilt from the phrase alone (§17.6), imported keys get a blocking
private-key backup step (§15.7), and the dashboard has a replica health check
with one-tap repair (§24.4).

Owner decisions taken 2026-11-18: derive from the seed for generated accounts;
imported keys stay as they are and are told they differ. The owner had no
preference on the derivation, so it is BitLogin-specific
(`ScalarExpand(recovery_prk, "bitlogin/everyday-identity/v1")`) rather than
NIP-06: no new dependency in the key path, and the phrase stays BitLogin-only.
The cost is that a BitLogin phrase does not restore the identity in other
Nostr apps; the `nsec` export does.

**The new derivation is now part of the standing rule below.** Its vector in
`knownAnswer.test.ts` is never updated.

Open:

- [x] **Live run against the built-in public relays, 2026-11-18.** Throwaway
  accounts, from core (Node) and from the built widget in headless Chromium:
  sign-up, health check, repair, sign-in, phrase recovery on a clean browser
  profile, and a rebuild from a phrase with no capsule on any relay all
  worked and returned the expected identity. Not covered: a real device or
  platform passkey, and the deployed site's CSP.
- [x] **Relay findings from that run, explained 2026-11-18.** Measured with
  `scripts/relay-probe.mjs` from the same machine (a VPN may have been
  active): `nostr.bitcoiner.social` and `offchain.pub` intermittently refuse
  capsule keys ("pubkey is not in our web of trust"), `offchain.pub` also held
  only half of the capsules it had acknowledged a few minutes later,
  `relay.mostr.pub` and `nostr-pub.wellorder.net` never connect, and
  `relay.damus.io` connects about one time in eight. Five relays that stored
  everything were added; nothing was removed. Raw results for the final list
  are in `release/relay-probe-2026-11-18.json` (untracked); re-read them with
  `node scripts/relay-probe.mjs --recheck release/relay-probe-2026-11-18.json`.
- [ ] **Owner: pin a maintainer key to switch the signed relay list on.** The
  channel is built and off (`MAINTAINER_PUBLIC_KEY_HEX` is `null`). Choose a
  key kept offline, get its public key with
  `BITLOGIN_MAINTAINER_NSEC=... node scripts/sign-relay-list.mjs --pubkey`,
  pin it in `packages/core/src/nostr/bootstrap.ts`, and release. After that,
  relay changes are `sign-relay-list.mjs list.json --publish` and need no
  re-vendoring. Until then every relay change is a client release.
- [ ] **Retention is only measured over minutes.** The five added relays kept
  every test event across two re-reads minutes apart. Re-run the recheck
  after a day and after a week, and replace any that dropped events.
- [ ] **Dead built-in relays still count against the read quorum.** Three of
  the thirteen never or rarely answer, so 10 of 13 respond against the 7 a
  read needs. They cannot be dropped from reads without risking accounts that
  live only on them. A way to stop COUNTING a relay without ceasing to ask it
  needs a spec decision.
- [ ] **The credential capsule is close to its size ceiling.** With four
  relay hints it has a little over a hundred bytes to spare in the 4096-byte
  bucket. Any new field in that payload needs the size test in
  `seedDerived.e2e.test.ts` extended first.
- [ ] **Accounts created before v0.7 are no safer than before.** Their key is
  random, so only a saved `nsec` or a recovery export survives total relay
  loss. They now get a standing dashboard notice saying so, the health check,
  and background repair at each sign-in. The dismissible §27.6 reminder is
  still unimplemented; it needs a place to remember "saved" that is not the
  element (which must stay storage-free). Rotating such an account onto a derived key would change its
  npub, so there is no silent migration.
- [ ] **A rebuild cannot tell whose phrase it has.** With no capsule left,
  nothing distinguishes a derived account from an imported or pre-v0.7 one,
  so the rebuild screen shows the derived npub and relies on the user
  recognising it. If the wrong user confirms, a capsule for an empty identity
  is published at their recovery address and outranks an older genuine
  capsule from a recovery export. Worth an external look.
- [ ] **Connection Vault roots are still random.** A rebuild mints new ones,
  so stored wallet connections are lost unless a recovery export kept the old
  capsule. Deriving them from the phrase is possible but touches the vault's
  security model, which is gated on the external review.
- [ ] **Health check for the Connection Vault records**, which live at other
  addresses and are not covered.

## Login-surface expansion (2026-08-04) — shipped, with owner follow-ups

One login surface, four methods (`login-methods.md`, `passkey-login.md`):
password (primary), NIP-07 extension, NIP-46 remote signer (memory-only),
and passkey via WebAuthn PRF. OAuth on-ramps were built, then removed the
same day for requiring per-site provider registration
(`centralized-onramps.md`, superseded, kept on the record). Also shipped:
the deployment-CSP `'wasm-unsafe-eval'` fix (live password flows were
broken since 2026-07-31), the service-worker `cache: "reload"` precache
fix, `window.bitlogin.activeMethod()/activeSession()`, and welcome/sign-in
UI polish.

## Security audit response (2026-08-04, same day)

All confirmed findings fixed and regression-tested: BL-16 (auth_url now
https-only via `sanitizeAuthUrl`, hostname shown on the link, hostile-scheme
tests), BL-17 (post-creation PRF fallback pinned via `allowCredentials` to
the created credential), BL-18 (dead-socket CLOSE can no longer strand a
query promise), BL-19 (local `filter.limit` enforcement + duplicate-id drop
+ 1000-event ceiling per buffered query), BL-20 (.semgrep.yml try/catch
pattern was unparseable — fixed and verified firing on hostile code under
the pinned Semgrep 1.171.0). Lows: NIP-07 and NIP-46 now verify returned
signed events against the request (signature, identity, field equality);
`Nip46Client.close()` wipes the client and conversation keys; passkey
labels are distinguishable; postcss ≥8.5.25; Actions pinned to commit SHAs.

Second-pass response (same day): BL-21 — bunker relays capped at 8 and
deduplicated; relay frames over 256K chars dropped before JSON.parse; all
cheap checks (id dedup, capacity) run before Schnorr verification, plus a
per-query verification budget. BL-22 — superseded/abandoned nostrconnect
attempts are cancelled via AbortSignal and their ephemeral keys wiped
(ownership transfers, not dangles, on success); per-candidate conversation
keys wiped in a finally. BL-23 — `security:ci` now runs the custom Semgrep
rules (`security:semgrep`; requires a local semgrep install, same pin as
CI). BL-24 — the courtesy protocol `logout` (current NIP-46 defines it,
explicitly not a security boundary) is now sent on teardown; this corrects
the earlier "no stable method name" note. Still deferred, interop only:
`switch_relays`.

Third-pass response (same day): BL-25 — live subscriptions now carry a
bounded already-seen id cache (2048, FIFO eviction; a replayed retained
event costs one verification and one delivery, ever) and a fixed-window
verification budget (100 per 10s; distinct-event spray is quarantined for
the window). BL-26 — teardown order inverted: the courtesy logout event is
pre-signed, then close() IMMEDIATELY rejects every in-flight request and
wipes keys, then the pre-signed event is delivered asynchronously and
bounded — nothing can resolve after logout begins (regression-tested).
BL-27 — a nostrconnect listen failing naturally (timeout, unreachable
relays) now discards the pending ephemeral key in a guarded catch instead
of orphaning it. BL-28 — the hosted verify job installs the pinned Semgrep
before running security:ci (it was red at the previous HEAD, skipping SBOM
and checksums). Informational — bunker URIs are bounded: 4096 chars total,
256-char secret, 512-char relay URLs (oversized relays filtered, oversized
URI/secret rejected).

Owner action items:

1. **Live-fire the NIP-46 QR with Amber** on bitlogin.network (flow was
   verified against a fake bunker in tests, not yet against a real phone
   signer end-to-end).
2. **Live-fire passkey sign-in on a real device.** *Partly discharged
   2026-08-04:* `packages/widget/src/e2e/passkey.e2e.test.ts` drives real
   headless Chromium through the real WebAuthn ceremonies with a CDP
   virtual authenticator (`hasPrf: true`), against the built demo and
   in-process mock relays — create passkey → register → dashboard npub →
   capsules verified on the relays → logout → sign in with the same passkey
   → same npub; plus a second passkey deriving a different account. Runs in
   `npm test`, skips automatically without `npx playwright install
   chromium`. What that still does NOT cover: a real platform authenticator
   (Google Password Manager, iCloud Keychain, Bitwarden, a hardware key)
   and the create-time-PRF-absent fallback path, which Chromium's virtual
   authenticator does not exercise (it returns PRF results at creation).
3. **Passkey derivation is a new compatibility contract** —
   `packages/widget/src/passkey.test.ts` known-answer vectors carry the
   same never-update-the-expected-value rule as `knownAnswer.test.ts`.
4. NIP-46 credential *persistence* (vault record) stays gated on the
   external security review, as before.

## Entropy audit (2026-07-31)

[`entropy-audit-2026-07-31.md`](./entropy-audit-2026-07-31.md) — RNG and
randomness-integration audit. **No predictable-fallback defect:** `random.ts`
is the single chokepoint, throws rather than degrading, and rejection-samples to
avoid modulo bias. Three hardening items, in order:

- **M2 — done.** Nine tests in `packages/core/src/crypto/crypto.test.ts` pin
  fail-closed behaviour and `randomUniformInt`'s uniformity. Mutation-verified:
  a zero-filling stub in place of the throw turns five of them red, and
  swapping rejection sampling for bare modulo gives chi-square 5614 against a
  threshold of 147.
- **M1 — done.** `nip44Encrypt` / `nip04Encrypt` no longer take a nonce or IV;
  the capability lives in the non-exported `crypto/testing.ts`, and
  `crypto/index.ts` re-exports explicitly instead of `export *`. Only one test
  ever used an override and `ivOverride` had no callers, so nothing was lost.
  Verified from a real consumer against the built package: all three deep-import
  routes fail with `ERR_PACKAGE_PATH_NOT_EXPORTED`. `knownAnswer.test.ts` green
  throughout — the derivation chain is untouched.
- **L1 — done.** Both `Math.random` calls (backup-quiz picker, relay subscription
  id) now use the CSPRNG, so the ban has no standing exception. `.semgrep.yml`
  enforces it in CI alongside two more rules: no fallback around
  `getRandomValues`, and no timestamp-seeded secrets. Verified the rules fire —
  reintroducing the old call gives 1 blocking finding and exit 1.

**The entropy audit is closed for this repo.** The only gate left is an
independent review of the RNG path by someone other than the author, which is
not something a coding agent can sign off.

## Owner action items

1. **Close the Dependabot PR on
   `dependabot/npm_and_yarn/npm-security-and-maintenance-83024bc549`.** It
   bundles seven major bumps into one change (`@noble/hashes` 1.8→2.2,
   `@noble/curves` 1.9→2.2, `@scure/base` 1.2→2.2, `@scure/bip39` 1.6→2.2,
   TypeScript 5→7, Vite 6→8, Vitest 3→4) and fails the build: noble v2 dropped
   the extensionless subpath exports this code imports. It should be closed,
   not merged or fixed — `.github/dependabot.yml` now groups only minor/patch
   and ignores majors of the derivation chain, so this PR will not recur.

   The four `dependabot/github_actions/*` PRs are unaffected and fine to merge.

2. **Decide whether the manual-password removal is final.** User-chosen
   passwords were removed entirely (not merely discouraged) in the 2026-07-31
   hardening, and `packages/widget/src/securityPolicy.test.ts` pins that. The
   security argument is sound — a user-chosen password against a downloadable
   capsule is offline-guessable forever — but it is a product decision that
   changes what users can do, and it is now enforced by a test rather than by
   preference.

## Standing rule: the derivation chain is a compatibility contract

Account capsules live on public relays. The login name plus password derive the
locator, signing scalar and capsule key deterministically, so those outputs are
a contract with every account that already exists — change them and users are
locked out permanently, with no server-side record to migrate from.

`packages/core/src/crypto/knownAnswer.test.ts` pins HKDF-Extract, HKDF-Expand,
ScalarExpand (scalar, counter, and resulting public key), BIP-39 phrase and
seed, the recovery signing and capsule keys for a phrase, the everyday key a
phrase derives (v0.7), base64url framing, and JCS ordering.

**A failure there is never "update the expected value".** It means the change
being attempted is account-breaking and needs a migration plan or rejection.
The rest of the crypto suite only checks self-consistency — same input, same
output within one run — which stays green through exactly the kind of upgrade
that would lock everyone out.

## Deferred hardening

Carried from the 2026-07-30 audit; none are live defects.

- **Tier 2** — `packages/widget/src/element.ts` is ~1,600 lines with no direct
  test coverage. `securityPolicy.test.ts` now asserts a few properties of its
  source text, which is a start, not coverage.
- **Tier 3** — compare-and-swap on capsule writes (relays offer no atomic
  primitive, so this needs a protocol-level answer), and an encrypted
  high-water-mark store.
- **Tier 4** — moving high-value authorization into a cross-origin or extension
  boundary. An embedded widget is same-origin with its host page, so a
  compromised host can reach the worker directly. Documented honestly in
  `llms.txt` and the README rather than papered over.

## Gates still in force

- **External security review before the vault holds anything beyond a
  budget-capped NWC connection.** The S3 and password profiles stay designs
  until then.
- Personal-tier UI was gated on the sudo key leaving the credential capsule.
  That gate is now **met** — the sudo key lives only in the phrase-gated
  recovery capsule — but the UI still needs a separately reviewed key
  ceremony before it ships.

## Additive browser distribution and integrator API roadmap

These are additive compatibility goals. The existing multi-file build,
`<bitlogin-auth>` behavior, `window.nostr` provider, derivation chain, session
formats, and current consuming applications are compatibility contracts. Do
not replace or silently alter them while adding standalone distribution or a
new public API. Every release must continue to produce and test the standard
build before the standalone build is considered successful.

### Priority 1 — Distribution

- [ ] Add a standalone browser build target: `npm run build:standalone`.
- [ ] Produce one self-contained `bitlogin.js` for standalone consumers.
- [ ] Keep the standard multi-file build unchanged and available alongside it:
      `dist/standard/` and `dist/standalone/`.
- [ ] Remove standalone runtime dependence on external `cryptoWorker.js`,
      hashed shared chunks, or other sibling files; preserve Web Worker
      isolation internally where possible using a Blob/module worker.
- [ ] Support this minimal static-site integration:
      `<script type="module" src="./bitlogin.js"></script>` and
      `<bitlogin-auth></bitlogin-auth>`.
- [ ] Verify standalone hosting from arbitrary static HTTPS origins, including
      GitHub Pages, Cloudflare Pages, Netlify, Vercel, and ordinary nginx.
- [ ] Verify localhost development usage.
- [ ] Document `file://` limitations clearly, including the recommended local
      HTTPS or local development-server path.
- [ ] Define CSP requirements for standalone Blob/module workers and report
      incompatible policies instead of silently degrading crypto isolation.

### Priority 2 — Developer API

- [ ] Define and document one canonical signer interface with capability-based
      methods: `getPublicKey()`, `signEvent()`, `getRelays()`, and supported
      `nip04.encrypt/decrypt`, `nip44.encrypt/decrypt`, and NWC operations.
- [ ] Keep `window.nostr` compatibility, including its existing NIP-07-shaped
      behavior, as an adapter over the canonical signer rather than a breaking
      replacement.
- [ ] Expose a clean additive `window.bitlogin` API, including
      `activeSession()`, `login()`, `logout()`, and `getSigner()`.
- [ ] Add and document stable lifecycle event aliases: `bitlogin:ready`,
      `bitlogin:login`, `bitlogin:logout`, and `bitlogin:error`. Preserve the
      existing hyphenated events (`bitlogin-login`, `bitlogin-logout`, and
      related current event names) for compatibility; the colon-named events
      must be additive and must not replace them silently.
- [ ] Version and test event payloads; preserve existing event names and
      payload fields used by current apps while adding new fields additively.
- [ ] Expose capability detection, for example `signer.capabilities()`, for
      `signEvent`, `nip04`, `nip44`, `nip46`, `nwc`, and `passkey`.
- [ ] Ensure capability reporting describes the active session and never
      implies support for a method that the active signer cannot perform.

### Priority 3 — Embedding and UI

- [ ] Support a headless mode so applications can use BitLogin without
      rendering `<bitlogin-auth>`.
- [x] Keep `<bitlogin-auth>` as the default easy-to-integrate UI.
  Done (2026-12-08 check): it is still the default (`packages/widget/src/index.ts`).
- [ ] Allow applications to open the login dialog programmatically, including
      `await bitlogin.login()`.
- [ ] Allow configurable login methods, for example
      `<bitlogin-auth methods="passkey,password,nip07,nip46"></bitlogin-auth>`.
- [ ] Add basic theming hooks: CSS custom properties, light/dark support,
      accent color, and compact mode.
- [ ] Expose supported configuration through documented attributes/options;
      do not require integrators to reach into widget internals or private DOM.
- [ ] Preserve current login-method defaults and existing method ordering unless
      an explicit versioned compatibility decision says otherwise.

### Priority 4 — Build, versioning, and releases

- [ ] Give browser artifacts predictable filenames: `bitlogin.js` and,
      if useful, `bitlogin.min.js`.
- [ ] Expose version information through `window.bitlogin.version` and the
      module/API surface where applicable.
- [x] Emit integrity/hash manifests for releases and document exactly which
      artifact each hash covers. **Done 2026-11-17:** `npm run
      release:artifacts` writes `release/bitlogin-widget-v<version>/` with
      `integrity.json` and `SHA256SUMS.txt` (see CHANGELOG). Still open: tag
      a version and attach the folder to a GitHub Release, which is the
      owner's call.
- [ ] Create downloadable release artifacts: `bitlogin-standard.zip` and
      `bitlogin-standalone.js`.
- [ ] Publish release notes specifically for integrators, including changed
      browser requirements, CSP requirements, API additions, and compatibility
      notes.
- [ ] Evaluate public package exports for the widget, standalone entry point,
      and core package (for example `@bitlogin/widget`,
      `@bitlogin/widget/standalone`, and `@bitlogin/core`) without exposing
      unsupported private paths or weakening package encapsulation.

### Priority 5 — Integration and compatibility testing

- [ ] Add a minimal vanilla HTML integration test for both standard and
      standalone builds.
- [ ] Test standalone flows for password account, passkey account, recovery
      phrase, NIP-07 extension, and NIP-46 bunker.
- [ ] Test `getPublicKey()`, `signEvent()`, `logout()`, and session restore
      through both the canonical signer and the compatibility adapter.
- [ ] Test signed kind-1 publication against real or mock relays.
- [ ] Test multiple BitLogin-enabled applications on separate origins and
      confirm origin-scoped storage/session behavior remains isolated.
- [ ] Test CSP compatibility, including the documented Blob/module-worker
      requirements and a fail-closed result when a required policy is absent.
- [ ] Test Blob Worker behavior across Chromium, Firefox, and Safari.
- [ ] Test passkeys on real platform authenticators in addition to the existing
      virtual-authenticator coverage.
- [ ] Run the existing derivation-chain known-answer tests and regression suite
      unchanged; never update expected values to make a compatibility failure
      pass.
- [ ] Verify current consuming applications (including AdZap, Satisfied,
      BitUnlock, BitRoad, and Bitvid where their checkouts are available) still
      load the standard artifact and retain login, signing, logout, and session
      restore behavior.
- [ ] Add a release gate that builds/tests the standard artifact before and
      after standalone bundling, proving standalone work cannot replace or
      mutate the standard output accidentally.

### Priority 6 — Documentation

- [ ] Put a "30-second integration" section at the top of the README.
- [ ] Provide a complete single-page standard and standalone example.
- [ ] Provide a headless example.
- [ ] Provide a Nostr publishing example:
      `const signer = await bitlogin.getSigner();` followed by
      `const event = await signer.signEvent(...);`.
- [ ] Provide a migration guide from the standard build to the standalone
      build, with a rollback path that requires no application-code rewrite.
- [ ] Clearly explain the security tradeoff between the standard worker/chunk
      build and the standalone bundled build.
- [ ] Clearly state that standalone is a distribution convenience, not a
      stronger security boundary; an embedding host remains trusted and
      same-origin with the widget unless a separate isolation architecture is
      used.

### Definition of done

A developer can download one JavaScript file, add approximately 3–5 lines of
HTML/JavaScript, and obtain a real BitLogin-backed Nostr signer without npm,
Vite, React, or a backend. Existing standard-build consumers continue to work
without source changes, and the compatibility and security claims above are
backed by automated tests and release artifacts.

### Context warnings to resolve

- [x] Replace unresolved package references such as `@file:bitlogin/widget`,
  Superseded (2026-12-08 check): no `@file:` reference is left anywhere outside this file.
      `@file:bitlogin/widget/standalone`, and `@file:bitlogin/core` with actual
      documented package paths or mark them as examples only; do not publish
      links to files or exports that do not exist.

## BitBlocks App Kit compatibility layer

Do this only after BitLogin, BitGate, and BitFeed each have clean standalone
APIs. BitBlocks is an optional integration layer, not a replacement for any of
the three libraries. It must not merge their implementations or make an app
depend on the kit when it only needs BitLogin.

- [ ] Create a tiny optional BitBlocks integration layer.
- [ ] Keep BitLogin, BitGate, and BitFeed as separate replaceable libraries;
      the App Kit must compose them rather than absorb them.
- [ ] Provide shared initialization, for example:

      const app = await BitBlocks.create({
        login: {},
        gate: {},
        feed: {},
        relays: [...]
      });

- [ ] Standardize the viewer context exchanged between the components without
      changing BitLogin's signer/session contract.
- [ ] Centralize optional common Nostr plumbing in the kit: relay connections,
      subscriptions, EOSE handling, reconnects, deduplication, timeouts,
      publishing, OK responses, profile lookup, follow-list lookup, and
      mute-list lookup.
- [ ] Expose `app.viewer`, `app.signer`, `app.relays`, `app.gate`, and
      `app.feed` through documented interfaces.
- [ ] Keep each underlying library independently usable and independently
      versioned.
- [ ] Do not make applications depend on BitBlocks when they use only
      BitLogin's identity/signing capabilities.
- [ ] Add integration tests proving the kit is an adapter over the standalone
      APIs, not a second implementation of identity, policy, or feed logic.

### BitBlocks definition of done

A developer or AI agent can take `bitlogin.js`, `bitgate.js`, `bitfeed.js`, and
`bitblocks.js` and build a functional static Nostr application with almost no
infrastructure or integration boilerplate, while each individual library
remains usable without BitBlocks.

## Feedback from integrating into Tessera (2026-08-11)

Notes from embedding `@bitlogin/widget` in the Tessera static site. Grouped by
how much they cost.

### High-value

- **[DONE 2026-08-11] Lightweight session-state read without the full widget.**
  The single biggest cost: to know *whether a user is signed in* on a page, you
  used to have to mount the whole widget (bitlogin.js + crypto worker + wasm,
  ~1.6MB) because it was the only thing that restored the per-origin session.
  **Shipped:** the widget now writes a cleartext, public-only record
  (`{ pubkey, npub, name? }` — never key material) beside its encrypted session
  in IndexedDB and clears it on logout, and a new `@bitlogin/widget/session`
  entry point (`bitlogin-session.js`, ~1 KB gzip, zero deps, no worker/wasm)
  exposes `readCachedSession(): Promise<{ pubkey, npub, name? } | null>`. The
  same call is mirrored on `window.bitlogin.readCachedSession()` for pages that
  already load the full widget. See `src/publicSession.ts`, `src/session.ts`,
  and the README "Reading who's signed in without loading the widget" section.
  Remaining polish: have the widget also record the profile display `name` once
  fetched (currently `name` is only set when the caller supplies it), and add an
  `@bitlogin/widget/session` `.d.ts` (tracked under the Small item below).
- **[DONE 2026-08-11] A headless session-restore API.** Shipped
  `@bitlogin/widget/headless` (`bitlogin-headless.js`): `createHeadlessSigner()`
  → `restore()` / `getPublicKey()` / `signEvent()` / `nip44Encrypt|Decrypt` /
  `isUnlocked()` / `logout()` / `destroy()`, a DOM-free wrapper over the crypto
  worker. It restores the cached session and signs with no custom element and no
  `window.nostr`; it deliberately can't interactively log in (`restore()`
  returns null when nothing is cached → mount `<bitlogin-auth>` once). Covered by
  `headless.test.ts` (scripted-worker); also re-exported from `@bitlogin/widget`;
  README "Signing without the widget (headless)". Deploy alongside
  `cryptoWorker.js` + shared chunks.

### Medium

- **[DONE 2026-08-11] The unmount-kills-the-worker footgun now has a guardrail.**
  The docs warned that removing `<bitlogin-auth>` tears down the crypto worker
  and hangs every later signing call with no error. **Shipped both asks:**
  (a) `disconnectedCallback` now logs a `console.error` when the element is
  removed while a session is active, naming the unmount and pointing at the
  README "Integration gotcha"; and (b) `WorkerClient.terminate(reason)` records
  the reason and `signEvent`/`getPublicKey`/etc. — whether in-flight at teardown
  or issued afterward — reject with that message instead of hanging (the
  `dead`-flag path already prevented the infinite hang; this makes the *cause*
  legible and unifies the message). Covered by `worker/workerClient.test.ts`;
  README gotcha paragraphs updated to say "rejects loudly," not "hangs forever."
- **[DONE 2026-08-11] Styling hooks / CSS parts.** The widget renders in a
  shadow root, so a host could recolor it via the `:host` custom properties but
  couldn't restyle structure. **Shipped:** a stable set of `::part()` hooks —
  `card`, `button` (+`button-primary`/`button-secondary`), `link`, `input`,
  `checkbox`, `heading`, `text`, `notice` (+`notice-warn`/`-info`/`-error`) —
  stamped centrally per render in `element.ts` `exposeParts()` (mapped by class
  so new elements stay exposed without drift). Documented as a contract in the
  README "Theming" section. Verified in-browser that
  `bitlogin-auth::part(...)` matches through the shadow boundary. Custom
  properties remain the first tool for color/radius/font; parts are the escape
  hatch for structure (padding/border/shadow/shape).
- **[RESOLVED — already the behavior] Session-change event on restore.**
  Confirmed: `bitlogin-login` already fires on silent session restore across a
  page load, not just interactive login, so a host listener needn't distinguish
  the two (README "Sessions persist across a page reload"). No new event needed.
  For pages that don't mount the widget at all, use `readCachedSession()` above.

### Small

- **[DONE 2026-08-11]** Ship a `.d.ts` (or documented event/method surface) for
  the element. **Shipped:** the widget now emits type declarations from source
  (`tsconfig.types.json` → `dist-types/`, wired via `build:types` and the
  package `types`/`exports` conditions for both `@bitlogin/widget` and
  `@bitlogin/widget/session`) — zero-drift because they're generated, not
  hand-written. Added the type surface integrators actually want: a
  `HTMLElementTagNameMap["bitlogin-auth"]` augmentation (typed
  `querySelector`/`createElement`), typed `addEventListener` overloads via a
  declaration-merged interface, and exported event-detail types
  (`BitLoginLoginEventDetail` etc. + `BitLoginEventMap`) in `src/events.ts`.
  Verified with a consumer conformance typecheck; README "TypeScript" section
  added.

## Requests from BitPortal / NSWP (2026-11-17)

BitPortal is a proposed spatial-web directory built on the four blocks
(`PR0M3TH3AN/Nostr-Spatial-Web-Protocol--NSWP-`, `spec.md` v0.3 §13, §13.1,
§21.1). It is a spec only; nothing consumes BitLogin yet. These are the gaps
found while writing it. None is approved work, and each needs the owner's
go-ahead.

### New asks (not tracked elsewhere in this file)

- [x] **Pair a device without a QR or a long paste.** A standalone VR headset
  Done (2026-12-08 check): phone sign-in for a headset, a short code with number matching at `/headset/` (`docs/pair-a-headset.md`; #65, #67, #72, #112). Pairing started inside a world stays paused: see the design-doc list below.
  can't use either NIP-46 path: a phone can't scan a `nostrconnect` QR shown
  inside the headset, and pasting a `bunker://` URI with controllers isn't
  practical. Wanted: the new device shows a short code and the user approves it
  on a device where they are already signed in. A short code alone is guessable,
  so this needs a password-authenticated key exchange or an equivalent; it is a
  design task before it is a build task (NSWP spec Q12). The same flow would
  help TVs and consoles.
- [ ] **An opt-in headset profile for method order.** The widget is
  password-first (`docs/login-methods.md` §LM9.1), which means a virtual
  keyboard in VR. Wanted: a way for the host to lead with whichever methods need
  no typing. It must stay opt-in, because "Preserve current login-method
  defaults and existing method ordering" is already a rule in Priority 3 above.
  Related: the unchecked `methods` attribute item in Priority 3.
- [ ] **Test passkey (PRF) login on headset browsers.** `docs/passkey-login.md`
  calls PRF support uneven and lists no headset browser. BitPortal's Phase 2
  will run this matrix; results belong in that document.

### Built on `beta`, 2026-11-20 (on `main` since #40, #41 and #43)

- [x] **Saves** (NSWP-12): `save`, `find`, `open` in the world signer
  (`docs/sign-in-window.md` §SW16a).
- [x] **Follows for a world the user let** (NSWP-10 "Asking for more",
  NSWP-14; §SW16b). Stricter than NSWP where a world says the user has no
  follow list: BitLogin asks their relays itself.
- [x] **Private messages for a world the user let** (NSWP-14; §SW16c):
  `seal`, `unwrap`, `reach`. Asked again after seven days.
- [x] **Scores** (NSWP-15; §SW16d): `score` in the world signer, with the
  optional `title` and `format`.
- [x] **Achievements** (NSWP-16; §SW16e): `achieve` in the world signer.
- [x] **Words for kind 37305,** and a follow list of up to 20,000 people
  for an application.
- [ ] **Show in the list of sites allowed** which sites may change who the
  person follows or read their private messages, and let each alone be
  taken back.
- [ ] **Try saves and follows in Firefox and WebKit,** and at the real
  addresses with the Arcade's two-device test.
- [ ] **Removing a save from relays** is not offered: a world clears a slot
  by saving an empty one. NSWP lists this as proposed.

### Already tracked here, now with a second consumer waiting

- One official tagged release with an integrity manifest (Priority 1 and
  Priority 4). Blocks BitPortal Phase 2.
- `pubkey` in event details, colon event aliases, `getSigner()` /
  `capabilities()` (Priority 2). BitPortal can use an adapter until these ship.
- NIP-46 credential persistence (gated on the external vault review, see
  "Security audit response"). Without it a paired headset loses its session on
  every reload.
- Multi-account switching (`docs/account-switching.md`, not implemented).
  BitPortal's "enter this world as an alternate identity" is sign-out and
  sign-in until it exists.

### Not requested

- Per-world derived keys. They would touch the derivation chain, which is a
  compatibility contract (see "Standing rule"). The NSWP spec lists this as an
  open question (Q1) and does not ask for it.

## Design review — external critique (2026-08-11)

From an outside review of the BitBlocks stack. BitLogin was called the highest
upside AND highest risk in the stack.

- **[agree] Highest assurance bar.** A BitLogin failure is identity compromise,
  not "the feed looked weird." Keep promotion conservative and the
  alpha/unaudited labeling prominent until an outside cryptographic/security
  review. Treat an external audit as a **gate** before any "use this for real"
  positioning — this is the one block where marketing must trail assurance.
- **[agree] No impossibility claims in copy.** Relay retention is best-effort;
  our own docs already say to keep the recovery export. Keep the site's language
  on "portable / no single operator controls," never "cannot be deleted." (See
  the umbrella claim-precision note.)
- The choices the review praised — high-entropy passphrase (not raw human
  passwords), Argon2id + AES-256-GCM, `window.nostr` compatibility so Nostr
  "disappears into the background" — are the right ones. Hold that line; don't
  soften the passphrase-entropy stance for UX.

## Gathered 2026-12-08: open work that lived only in sessions, branches and plans

The owner, 2026-12-08: "I just want a better way to keep track of everything so our ideas don't get lost or
forgotten." What follows was held in a session's notes, on a branch, or in a design doc's own "later" paragraph, and
is now here. Each item names where it came from. Held items say what they wait for.

### On hold: built on a branch, not on `beta`

- [ ] **The maker's listing and the place of a sale (`feat/maker-listing`, 12 commits; it includes `feat/place-share`'s 4).**
  Built and tried against BitUnlock's sandbox, never merged: the place of a sale named by its world alone
  (`placeWorld`) and paid at the key that signs that world's announcement, behind a switch that is off; a maker's own
  note read as a listing under a platform, with the buy screen "Made by … Sold through …"; `have` by the four rules;
  BitUnlock's short proof (`bitunlock:proof:v1`) kept from the unlock, fetched as the holder where missing, checked,
  and handed beside each receipt in `have`, `show` and `bought`; `show`, a world asking to be shown one thing once,
  with "Stop showing" on Sites you allowed. On hold: the orchestrator said both branches stay off `main`; it waits for
  the orchestrator to resume it.
- [ ] **"Stop showing", paused mid-work.** Uncommitted in the `bitlogin-release-panel` checkout. Before any commit:
  settle its flaky e2e step, and remove the DIAGNOSTIC block and the `appendFileSyncDiag` import from
  `passkey.e2e.test.ts`. On hold with the item above.
- [ ] **The signer's own check reads the account's `shown` record,** so a "Stop showing" reaches the signer without
  BitLogin being opened there (the orchestrator said yes, 2026-12-03). Not built. On hold with the items above.

### Next to build

- [x] **The account page at bitlogin.network's own `/connect/`.** Sign in there to open your profile,
  wallet, files and receipts. See [account navigation](account-at-its-own-address.md) and production #260.
- [ ] **`client.show`,** the application side of `show` (needs the branch above).
- [ ] **The rule for several platforms** selling one maker's thing: written down on `feat/maker-listing`, not built.
- [ ] **Locked tokens, sending at one mint and then across mints** (`docs/locked-tokens.md` LT9 steps 3 and 4,
  LT5 to LT7): BitUnlock checking locked tokens; the wallet has no token sending yet (`walletToken` is typed in
  `policy.ts` and never sent). Step 2, collecting, is in the design-doc list below.
- [ ] **The NIP-61 addition, upstream** (`docs/locked-tokens.md` LT9 step 5).
- [ ] **Drop the record-not-found trace from the main checkout.** "Trace v3" is still uncommitted in
  `~/Documents/GitHub/bitlogin` (`pool.ts`, `mockRelay.ts` and four account e2e tests). It is backed up on
  `wip/relay-trace-2026-11-26`; the fault it traced was found and mended (`docs/relays-slow.md`).
- [x] **The panel on phones and headsets, BitLogin's part (D1, decided 2026-12-09; `docs/panel-on-phones-and-headsets.md`).**
  BitPortal's shell already frames it on phones and in the Quest browser flat, so this is live for those visitors:
  a narrow touch layout, the press guard with touch, passkeys and password managers in the frame, and storage per
  browser, measured on Android Chrome, Safari and the Quest browser through a stand-in, with real-device checks on
  the owner's list. Where a browser keeps nothing for the frame, the window (D3).
- [ ] **Then (D2, not now): a question-only panel that any world may frame,** behind the visibility guard
  (`IntersectionObserver` `trackVisibility`). Its first gain is the Quest browser, Chromium, where the guard holds.
- [ ] **Sign-in drawn in VR** (design: `docs/vr-sign-in.md`), so a new world's Allow doesn't take the person out of VR.
  Decided 2026-12-09 (D-V1 to D-V3, with no money allowed from the card). Waits for NSWP's crossing card.
- [x] **Freeze the checked first copy** (done, 1fb1a79, with a test; ticked 2026-12-09) (`core/nostr/checkedOnce.ts`, orchestrator 2026-12-09): `Object.freeze` it,
  tags included, when it is kept, so a caller that changes an event can't change what the next caller is handed. Run
  the suite to find any caller that changes one.
- [x] **The sign-in panel framed in a world on phones and headsets too,** designed 2026-12-09 (above); so that all of BitLogin is an in-game
  panel with no separate window mid-game (the owner's standing rule: stay in the 3D world). First a design for
  framing it there safely: which origins may frame it, and how the clickjacking risk is met
  (`docs/sign-in-window.md:1297`). Until it is built, the window stays as the fallback. If the design finds the
  risk can't be met, that goes back to the orchestrator with what it costs the visitor. Decided by the orchestrator on the owner's word, 2026-12-08.
- [ ] **A take-back reaches the widget embedded in an app,** as it already reaches the sign-in window (it may
  publish an emptier record; `docs/take-back.md` §TB9 Q5; `element.ts` never calls `signerCheck`). Decided by the orchestrator on the owner's word, 2026-12-08.

### Decided 2026-12-08

Decided by the orchestrator on the owner's word, 2026-12-08, each. Two more became build items above (the panel framed on phones and headsets; a take-back reaching the
embedded widget), and the user-chosen archival relay joined the relays page item below.

- [x] **All or nothing for an app's declared permissions:** kept as built (`docs/sign-in-window.md:328`).
- [x] **One unlock for all profiles:** kept as built (`docs/sign-in-window.md:764`).
- [x] **An optional OPAQUE layer:** closed, not planned (`docs/spec.md` decision #11).
- [x] **Portable entitlements:** left as a design, unscheduled (`docs/portable-entitlements.md:487`).
- [x] **The instant press that meets the idle prefetch:** left as it is (since #118 a press in the panel's first
  instant opens the login form 11 to 28 ms later, still sooner from page start than before).
- [x] **The owner's browser checks** of Brave and his phone are on his desk visit in NSWP's
  `docs/owner-quest-checks.md` (NSWP #1341). Safari only if he has an iPhone or a Mac; Chrome and Firefox are left
  off.

### On hold: the owner's decisions

The owner's one-page summary of these, each with a recommendation and its cost to a visitor, is `docs/owner-decisions.md`.

**Decided 2026-12-09:** the owner said yes to all eighteen recommendations there ("and also yes to all your
recommendations"). The items below stay as written until each is taken up. What that unblocks, in order, after the
opt-in passkey reruns:
- [x] Build the wallet's quicker opening (decision 1; `docs/locked-tokens.md` LT9 step 1), on beta. Its first part
  shipped 2026-12-03, and the run again of 2026-12-09 shows the opening no longer grows (271 ms at the tenth
  purchase, was 1,061). Parts 2 and 4 of LT0 are put to the owner again, now that the slowing they answered is gone.
- [ ] Offer the restorable-sats test at a mint that charges a fee, at a button naming the cost (decision 2).
- [ ] Open shared prices on beta (decision 3). Main only once a real split has paid out, and on the owner's word.
- [ ] A daily spending cap in VR that the visitor can change (decision 4). The default figure is asked of the owner
  before it ships.
- [ ] Design identity rotation, before the public beta (decision 8). Phone approval waits on it (decision 10).
- [ ] A passkey as a second factor, design first (decision 11).
- [ ] BitLogin's own vault relay, one among several, design and hosting first (decision 15).
- [ ] Portable app state's first step: hidden record names keyed by the account, a root apart from the connection
  vault's (decision 17), design first.
- Settled with nothing to build: 5, 6 and 14 (accepted or kept); 9 (no new phrase); backup codes (10); 18 (the AI
  key vault waits). 7 and 13 are kept until timed at `/speed/`. 12 waits on BitPortal's kit checking grants. 16, the
  outside audit and then the NIP, is the owner's to arrange.

- [x] **On hold: open the wallet's quicker opening** (decided yes 2026-12-09; see decision 1 above) (`docs/locked-tokens.md` LT0, LT9 step 1): waits for the owner's word, as the plan says.
- [ ] **On hold: make a new recovery phrase,** behind the password: a new capsule wrapping the same key, the old one retired, at the cost of the derivation road. The orchestrator is to put it to the owner.
- [ ] **On hold: the key vault design** waits for the owner's word.
- [ ] **On hold: try mints that charge a fee,** at a press naming the cost. Today such a mint isn't tried (`ecash/mintTrial.ts`). Waits for the owner's decision.
- [ ] **On hold: turn `DEVICE_KEYS` on** (off in `embedded/deviceGrant.ts`), and later offer it as a third pairing choice. Waits for the owner's word, once BitPortal's kit is ready.
- [ ] **On hold: time the pairing hash on the owner's Quest and phone.** The constant stays as it is until then (`docs/pair-a-headset.md`).
- [ ] **On hold: the owner's own account key for the reserved-records check.** On 2026-12-08 a read-only check of BitLogin's built-in relays found no record under a reserved name (and no deletion naming one) for the owner's official key. His bitlogin.network account may sign as another key; it waits for him to give it.
- [ ] **On hold: the password hash's memory (argon2id, 64 MiB).** Raised by the whole-stack performance review; any change to its parameters is a security decision for the orchestrator and the owner. Left as it is.
- [ ] **On hold: rotate the identity after a suspected compromise:** a new key, a signed move notice, contacts told; also covers a lost headset. Must be designed before a public launch; does it ship before the public beta? (`docs/spec.md:1286`, open decision #12).
- [ ] **On hold: whether BitLogin runs its own vault relay** (`docs/spec.md` decision #10). The owner's; the user-chosen archival relay half is decided (see the relays page item).
- [ ] **On hold: propose the protocol as a public NIP, and which parts get independent audits** (`docs/spec.md` decisions #13 and #14).
- [ ] **On hold: turn shared prices on,** at beta or at main; built and off (`SHARES_OPEN_AT` is empty; `docs/paying.md:380`).
- [ ] **On hold: a restore asks each mint about some 3,300 outputs per keyset** (about 20 s each): accept it or narrow it (`docs/ecash-seed-counter.md:337`).
- [ ] **On hold: other NIP-60 wallets see the same sats but can't restore them from BitLogin's seed:** accept or align (`docs/ecash-seed-counter.md:341`).
- [ ] **On hold: phone-approval sign-in (§SF5 to §SF7) and backup codes (§SF8):** pursue them or not; and whether approval returns the capsule key or a blinded share (§SF12.1) (`docs/second-factor.md`).
- [ ] **On hold: a passkey as a second factor, a full recovery path, or a limited one:** nothing chosen (`docs/future-recovery-options.md`).
- [ ] **On hold: portable app state's first step,** the key root and the opaque record ids (`docs/portable-app-state.md:459`).
- [ ] **On hold: cut the careful read's wait from 2.5 s to 1.5 s** (`READ_ANSWER_MS`, about 1 s saved per silent relay) (`docs/panel-speed-2026-11-23.md:385`).
- [ ] **On hold: a daily spending cap in VR,** held for the owner (`docs/vr-way.md:269`).

### On hold: waits on others

- [ ] **On hold: try guest and block lists with a real NSWP-kit world asking;** only a pretend world has been tried. Waits for such a world (`docs/guest-lists.md:5`).
- [ ] **On hold: the look question in a headset,** from BitLogin's own page (refused in VR today). Waits for the headset work (`docs/look-signed-once.md:224`).
- [ ] **On hold: NSWP-05 and NSWP-10's text, and the kit's `addLookEditor` sending `look`.** Waits for NSWP's kit and spec (`docs/look-signed-once.md:240`).
- [ ] **On hold: the first real tip:** timing on real relays, how real lightning addresses round or refuse, whether the note shows, the fee reserve returned. Waits for the owner's first real tip (`docs/first-real-payment.md:28`).
- [ ] **On hold: recovering a failed payment by asking the mint what was spent,** tried only on a mock mint. Waits for a real mint (`docs/first-real-payment.md:52`).
- [x] **Open buying at bitlogin.network** (2026-12-16): on the owner's word, after an end-to-end purchase against BitUnlock's sandbox and with BitUnlock's fix for names with a space live. It's open at login.bitportal.network too (`docs/paying.md` PY11).
- [ ] **On hold: BitUnlock's `already_owned` answer lets a world learn a visitor owns an item;** only BitUnlock can close it (`docs/vr-way.md:129`).
- [ ] **On hold: an S3 import screen** warning about unscoped keys and suggesting an object prefix. Waits for the external vault review (`docs/vault-ux.md:63`).
- [ ] **On hold: phone approval for revealing high-tier records** (a key split two ways). Waits for `docs/second-factor.md` §SF5 to §SF7 (`docs/vault-ux.md:80`).
- [ ] **On hold: move the S3C format to its own repository** once a second implementation exists (`docs/connection-vault.md:618`).
- [ ] **On hold: SeedPass managed accounts:** reconcile the capsule formats; can a BitLogin key be a SeedPass child? Waits for SeedPass PR #989 and `@seedpass/core` being published (`docs/seedpass-interop.md`).
- [ ] **On hold: buyPanel.e2e flaky under load.** At :299, closing the shop panel didn't reach `result === null` within 30 s, in a full `npm test` run at load 7.5 (2026-12-21, at 11393c0). It passed 3 of 3 times alone, and the next full run passed. If it fails again, fix how it waits (wait on the panel's close message, not on time); don't raise the limit (the orchestrator's call).
- [ ] **On hold: a flaky passkey test under heavy load.** "Every way in and every way back" timed out at its 90 s wait inside a whole `npm test` run at load 15 to 19 on 8 cores (2026-12-08), and passed straight after. Waits for a failure on a quiet machine before it is looked into (the orchestrator's call).

### From the design docs: open, not yet planned

**Sign-in window** (`docs/sign-in-window.md`)
- [x] **With the lock on, it locks again on every page load,** (no longer: the lock-keeper, #154, 2026-12-09; §SW12) so an app of many pages asks once per page (`:663`).
- [ ] **A site that opens the window with `noopener` gets no frame and no Allow,** and there is no fallback (`:1127`).
- [ ] **Broker mode for a wallet connection:** BitLogin spends and the site never sees the connection's address; today a world is handed it (`:1128`; `docs/nwc-connections.md:351`).
- [ ] **Signing in with an existing passkey inside the panel's frame** has not been tested; only making one has (`:1248`).
- [ ] **Messages and decrypting are asked every time,** not approved once; needs the lock's panel inside a site (item 13) (`:503`).

**Sites, families and bags**
- [ ] **A site allowed on its own before its family existed keeps its own grant,** so signing out elsewhere leaves it signed in (`docs/site-family.md:348`).
- [ ] **A record of what each world added to a bag,** with "take these out" on the sites page (`docs/bag-add.md:129`).
- [ ] **A hostile world can fill a bag with junk** up to 200 items, blocking honest adds (low) (`docs/bag-add.md:121`).
- [ ] **Guest lists for an application client, and a headset view of them** (low; left out on purpose) (`docs/guest-lists.md:72`).

**Your look** (`docs/look-signed-once.md`)
- [ ] **Draw the person's mark** (the eye or chest picture) on the look figure on BitLogin's page (`:15`).
- [ ] **A "Remove my look" button** on the account page (`:238`).

**The account and identity** (`docs/spec.md`, `docs/login-methods.md`, `docs/account-switching.md`)
- [ ] **`ncryptsec` (NIP-49) export and import,** beside the `nsec` export (`docs/spec.md:1739`).
- [ ] **NIP-05 names:** none hosted or issued (low) (`docs/spec.md:2056`).
- [ ] **Offer extension or remote-signer users a full BitLogin account** (a new derived account, or the §SF10 import) (optional) (`docs/login-methods.md:208`).
- [ ] **"Log out all accounts" on a device** (`docs/account-switching.md:372`).
- [ ] **A switch of account doesn't reach other open tabs** until they reload (`docs/account-switching.md:384`).
- [ ] **Confirm before switching** while an app has a signature or payment waiting (`docs/account-switching.md:231`).
- [ ] **Extension and remote-signer sessions are never kept as switchable accounts** (by design for now) (`docs/account-switching.md:378`).

**Relays and messages**
- [ ] **A relays page in the account:** each relay's role, status, last read and write, Add and Test; including which relays refuse wallet records (`docs/relay-and-messaging-portability.md:89`; `docs/wallet-robustness.md:41`).
  With it, a user-chosen archival relay (`docs/spec.md` decision #10). Decided by the orchestrator on the owner's word, 2026-12-08.
- [ ] **An account-wide message inbox:** sync, sent messages recovered, conversations rebuilt, an encrypted local index; only world-scoped messages exist (`docs/relay-and-messaging-portability.md:414`).
- [ ] **A second relay probe** of the five candidates (nostr.hanshan.io, relay.nearhood.co.uk, relay.jmoose.rocks, relay-fra.zombi.cloudrodion.com, relay.solomonstr.com), and the probe's `--discover` half, never run (session notes, 2026-11-20 and 2026-11-21).

**Wallet and ecash** (`docs/wallet-robustness.md`, `docs/ecash.md`, `docs/locked-tokens.md`)
- [ ] **A single relay that takes wallet records counts as none,** so records wait in the browser and copies pile up there (`docs/wallet-robustness.md:48`).
- [ ] **An export or backup of the ecash wallet** kept apart from relays (`docs/wallet-robustness.md:51`).
- [ ] **Opening another app's NIP-60 wallet,** and a test proving BitLogin never replaces that app's wallet record (`docs/wallet-robustness.md:53`).
- [ ] **Units other than sats** (a "usd" wallet is refused today) (`docs/ecash.md:144`).
- [ ] **A spending allowance a site may use without a press** (`docs/ecash.md:144`).
- [ ] **Try the wallet in Brave and Safari,** and against a mint that is slow to pay (`docs/ecash.md:146`).
- [ ] **The wallet's opening asks only about records not checked in a day,** with the full check behind "Check with the mints"; today every proof is checked each time (`docs/locked-tokens.md:26`).
- [ ] **Merge a mint's proofs into fewer records,** so reading from relays doesn't grow with history (`docs/locked-tokens.md:31`).
- [x] **Run the buy-timing review again** (2026-12-09: the opening no longer grows; `docs/reviews/buy-timing-2026-12-03/README.md`) after the opening fix, to measure what it saved (`docs/locked-tokens.md:36`).
- [ ] **Collecting locked tokens** (LT9 step 2): publish kind 10019 when the wallet is made, collect while a page is open, show "how much is waiting" (`docs/locked-tokens.md:233`).
- [ ] **Two devices sharing one account and one wallet:** the same balance, and a spend on one shows on the other (`docs/first-real-payment.md:80`).

**Paying** (`docs/paying.md`, `docs/vr-way.md`)
- [x] **LUD-06: check the invoice's description** (left unbuilt on purpose, 2026-12-09: `docs/paying.md` PY9) against the lightning address's metadata; only the amount is checked (`docs/paying.md:237`).
- [ ] **Pay a purchase from a wallet connection (NWC)** as well as ecash, and accept the visitor's own trusted issuers (`docs/paying.md:231`).
- [ ] **Refunds in the interface** (`docs/paying.md:231`).
- [ ] **A browser test of the price-floor screen's words;** only the rule is tested (`docs/paying.md:233`).
- [x] **Resume a purchase after opening the ecash wallet.** The shop keeps the request and restores it on return (`edc1a5a`).
- [ ] **Tips and shared-price listings can't be paid in VR:** the frame can't reach the address naming who gets the shares (`docs/vr-way.md:266`).

**Files** (`docs/files.md`)
- [ ] **A world listing its own folder** (`:142`).
- [ ] **`blossom:` links (BUD-10), resuming an interrupted upload, files over 50 MB** (`:146`).
- [ ] **Sharing a private file with another person** (`:147`).
- [ ] **Two devices editing one folder:** the later edit wins and the earlier is lost; merge them? (`:70`).

**Connection Vault and wallet connections** (`docs/connection-vault.md`, `docs/nwc-connections.md`, `docs/vault-ux.md`)
- [ ] **A saved, revocable record of which app may use which stored connection** (Phase D) (`docs/connection-vault.md:497`).
- [ ] **Bind a stored connection to an app's public key,** not only its origin (`app_pubkey` is always null) (`docs/connection-vault.md:614`).
- [ ] **Rollback protection lives only on the device;** a remote marker that only goes up would stop a fresh install taking stale records (design) (`docs/connection-vault.md:645`).
- [ ] **Phase E: a vault root in hardware,** an extension or native client, a cross-origin authorization protocol (long-term) (`docs/connection-vault.md:503`).
- [ ] **Declared capabilities, budget and expiry for a wallet connection,** refreshing from `get_info`, the suspended state in use, the `wallet.*` app API (`docs/nwc-connections.md:7`).
- [ ] **An adapter per wallet provider,** so revoking a connection is done at the wallet (future) (`docs/nwc-connections.md:424`).
- [ ] **A "Connected apps" page:** site, connection, date and devices, with "Revoke access" per row and "Revoke all" (`docs/vault-ux.md:52`).

**Second factor** (`docs/second-factor.md`)
- [ ] **A passkey as the device factor,** removing the PIN guessing risk (§SF12.2).
- [ ] **Several enrolled phones,** each with its own gate in the envelope (§SF12.3).
- [ ] **Register kind numbers for pairing and approval notes;** must approval relays support NIP-42? (§SF12.5).

**App state** (`docs/portable-app-state.md`)
- [ ] **Encrypted per-app settings kept on relays:** namespaces, conflicts, export, deletion. None of it is built (`:6`).

**Speed** (`docs/panel-speed-2026-11-23.md`)
- [ ] **Let `/connect/panel/` use the site's service worker;** only the home page registers it (`:163`).
- [ ] **Measure against real relays,** a full-size account, phones and slow networks (`:472`).

**A headset** (`docs/pair-a-headset.md`)
- [ ] **Pairing started inside a world stays paused** (`PAIRING_PAUSED = true`) until a world can't draw a fake code (`:8`).
- [ ] **A signed-in phone securing a headset's guest without signing out,** by making the account in its own worker (`:264`).
- [ ] **`/headset/` can't make a brand-new account for a headset with no guest** (`:268`).

### To look at when there is time

- [ ] **The VR sign path can hold the sign lane for up to 4 s** (its own floor, `vrFloor`), so a world's sign request can still wait behind it (found with #116).
- [ ] **A wordlist chunk that fails after the passphrase file loaded** still needs a reload: the browser keeps that chunk's failed answer (#118 retries only the file itself). And a QR code that can't load shows a spinner, with no words.
- [ ] **`gh pr edit` fails on this repository** (GitHub's retired classic Projects); edit a pull request's body through `gh api -X PATCH repos/PR0M3TH3AN/bitlogin/pulls/<n>`.
