# One BitLogin across worlds: the browser's storage access (design notes, 2026-12-09)

Asked by the orchestrator, from the BitBrowser session, toward the owner's "worlds feel like one place". Nothing is built
until these are agreed.

## SA1. What happens today

A browser that splits storage by top-level site (Chromium does, and BitBrowser with it) gives BitLogin's frame its own
store in each world on its own domain. So inside world B, BitLogin's frame finds nothing of what it kept in world A, or
at bitlogin.network:
- no grant for world B, unless world B was allowed there: that's right, and stays so;
- no knowledge that the person is signed in to BitLogin at all, so nothing to ask "Allow world B?" from (VS2's Allow
  in VR needs the accounts kept at BitLogin's address);
- a guest made for a family in world A is a different guest in world B's store, unless the two share a top-level site.

The browser's Storage Access API lets a framed origin ask for its own unpartitioned storage. Chromium gives it as a
handle (`document.requestStorageAccess({ all: true })`): the frame's document gets BitLogin's own first-party
`indexedDB`, `localStorage`, `locks`, `BroadcastChannel`, and a `SharedWorker` constructor whose worker uses that
storage too. BitBrowser's next build remembers a grant for the (BitLogin, world) pair and carries it through every VR
door, so the next world reads it as granted with no prompt.

## SA2. Where BitLogin keeps things, and why the handle's `indexedDB` alone won't do

BitLogin's state is not the frame page's. The crypto worker (a dedicated `Worker`) opens IndexedDB, holds the keys, and
never hands a key to a page. The handle gives unpartitioned storage to the document. A dedicated worker started from
the frame keeps the partitioned store, and an `IDBFactory` can't be passed to a worker. Relaying the store through the
page would pass the key's bytes through the page. So the worker itself must run on the handle: as the handle's
`SharedWorker`, same script.

The unpartitioned store is the same one bitlogin.network's own pages use. Several of its tabs already share it today,
each with its own worker, and the code already serves that: the wallet writes under `navigator.locks`, and sessions are
read again from the store. A worker on the handle is one more such tab.

## SA3. Two steps

### Step 1 (recommended): unpartitioned storage, one worker per frame as today

- Where `document.hasStorageAccess()` is true, or `requestStorageAccess` is granted, the frame starts its worker as the
  handle's `SharedWorker`, with a `name` unique to that document. It behaves exactly as today's dedicated worker (one
  frame, one session, the same code), but on BitLogin's own storage.
- A frame with an existing grant first sends a startup probe. Actual calls wait in order until the worker
  answers the probe. If startup fails or the port stays silent for eight seconds, the frame closes it and
  sends the queued calls once to a dedicated worker on its own partitioned store. A late reply is ignored.
  Once a worker answers the probe, failures reject calls without replay. Closing the frame cancels startup.
  The explicit handle used for a storage transfer still requires that exact handle.
- That alone is most of "one place". A person without the lock is restored from storage in every world: signed in to
  BitLogin, the accounts kept here known, the family's guest the same guest. Each world still needs its own grant (its
  Allow). VS2's Allow can then be asked from inside the world, in VR, without the window.
- What doesn't carry: what is held only in memory. With the lock on, each world's frame is locked until unlocked
  again. A site allowed for one visit ends with its page, as it does now.

### Step 2 as first designed (replaced by SA-D5, the lock-keeper): one worker across worlds

- One `SharedWorker` with a fixed name and `extendedLifetime: true` (the same on every constructor call, or Chromium
  refuses the connection). It lives five minutes past the last BitLogin frame, so the next world's frame connects to it
  still unlocked.
- What it adds over step 1: the lock's unlock carries through doors, and anything held in memory carries.
- What it costs: today's worker has one session, for one site (its site, family, grant, set, VR way, rate counts, the
  take-back watch). A worker serving world A's and world B's frames at once needs one session per connection, keyed by
  the site the browser reported to that frame, so nothing one world's frame asks is answered with another world's
  grant or counts. That is a rewrite of the worker's state and the main thing its tests must prove. One world's slow
  task (a wallet roll, a restore) also queues behind another's in one worker.
- Two decisions inside it:
  - One-visit grants: recommended to stay per page (not carried), as the person chose "this visit".
  - The five minutes are the point, and no idle lock shorter than today's lock rules is added (the orchestrator, for
    the owner).

## SA4. Who presses, and where

`requestStorageAccess` needs a press inside the frame, and the browser's own rules:
- **The panel** (BitLogin's visible frame in BitPortal, flat) is where the press can happen. Proposed: a line and a
  button on the panel's signed-in screen, "Stay signed in across worlds", which asks for it. Not a prompt on arrival.
- **A world's signer frame** is one pixel and can't be pressed. It only reads `hasStorageAccess()`, and calls
  `requestStorageAccess` only where the browser already says granted (BitBrowser's carried grant, or Chrome's own).
  It never prompts.
- **Chrome and Edge** grant by their own rules (the origin visited top-level lately, a press in the frame). Where they
  say no, nothing changes from today.
- **Safari:** not asked (the owner, 2026-12-09: not now). It keeps the window.

### SA4a. As built (step 1, 2026-12-09)

- **No press where the browser allows it** (the owner, 2026-12-09, word for word: "No press"). Where the browser
  gives the frame BitLogin's own storage without a prompt (Chrome as it ships, which allows third-party storage), a
  signed-in visitor or their family guest is known in every world by key, name and picture with no press; acting
  for them still asks at first use. Where it doesn't (Brave, Chrome with third-party storage blocked), the panel's
  button is the one press. (A mark written by the press, as a gate, was built first and dropped at his word.)
- **Which browsers are asked:** a framed page in a browser with `navigator.userAgentData`, which only Chromium-based
  browsers have (Chrome, Edge, BitBrowser). Not Safari (the owner's word), nor Firefox, whose API gives no handle.
- **The handle's `SharedWorker` and `BroadcastChannel` are methods of it,** called on it, not constructors.
- **Every BitLogin frame decides it alike:** the worker client starts on the handle where the mark is set, else as
  before. The panel, every world's signer frame and BitLogin's own widget in a frame need nothing of their own.
- **One frame, one worker (step 1):** the SharedWorker's name is random per document, and the worker answers only
  its first connection (`workerPort.ts`). Asked to close by its frame, it lets the keys go first.
- **The panel's own sign-in is carried at the press** (the orchestrator, 2026-12-09: signing in again is the
  opposite of what the button promises). The panel's worker, on the panel's own store, seals the account it is
  signed in as (in hand, or kept there where its lock isn't on) to a one-time key on BitLogin's own storage. That
  storage keeps it as a sign-in there is kept (any other account it has stays, kept beside it). Then the panel loads
  again, signed in as before, and BitLogin's own address is signed in as that account too. Where no press is
  needed, the same is done once when the panel first finds itself on BitLogin's own storage. Where someone else is
  signed in there already, they stay signed in, and the carried account is kept beside them as another account. Not where BitLogin's own
  storage has its lock on, since a sign-in there turns the lock off: then the person unlocks there once.
- **An account known wins over a guest:** where the person signed in to BitLogin is known in a world, no family guest
  is made beside them (they are one account in every world).

## SA5. The no-storage screen (D3)

Where the browser offers the API (not Safari), the screen first offers "Keep me signed in here", which asks for
storage access. Granted, the panel goes on in the frame. Refused, the same button becomes "Open BitLogin", which opens
the window as today. A browser can't do both in one press: asking uses up the press, and a window must open inside
one. So a refused visitor presses twice. Where the API isn't offered, the screen is as built: one press opens the
window.

## SA6. What is already in a world's own store when the grant arrives

- **Grants made in that store** (by the window's hand-off) are kept for that world's site. With access, the frame reads
  the unpartitioned store instead, where that grant isn't. Proposed: carry it over once, the first time access is
  seen, sealed between BitLogin's own frames as a guest is carried today (embedded/carry.ts), and then delete it from
  the world's store. Otherwise the person is asked to allow the world again.
- **A guest made in that store** is the one that matters most. A guest's key is its identity in that family's worlds:
  what it earned and kept is tied to it. If the unpartitioned store has no guest for that family, the world's guest is
  carried over, as above. If both have one, they are two identities. The unpartitioned one is kept as the guest from
  then on, and the world's guest is kept apart, named, so nothing is deleted. Merging them is not possible without the
  person: that is a later question, only if it happens.
- **The same guest on both sides is left as it is** (2026-12-29): nothing is written, and nothing is let go. In a browser
  that doesn't split storage by site, the world's store and BitLogin's own are one, and what is let go from one is gone
  from both.
- **A frame that couldn't start on BitLogin's own store** (its worker gave no answer within eight seconds, above) goes on
  in the world's store, and may make a guest there. That one never takes the place of the guest that is kept. It is set
  apart, as above, the first time a grant arrives at that world; where one has arrived already, it stays in that world's
  store, unused.
- **Nothing is ever copied the other way** (from BitLogin's own store into a world's store).

## SA7. When the grant is taken away

The person or the browser can revoke it (site settings, clearing data, BitBrowser forgetting the pair).
- On the next load the frame sees `hasStorageAccess()` false and uses the world's own store, as today: probably empty,
  so the panel asks for the press again, or shows the no-storage screen.
- Nothing kept in BitLogin's own store is lost, and a take-back still reaches everything: the record is on relays
  (docs/take-back.md).
- A worker already running on the handle (step 2) keeps working until its frames close. After the five minutes it is
  gone, and a new frame without access gets the world's own store.

## SA8. What a world can learn

- **Nothing new from the frame.** The frame's storage is BitLogin's origin, which no world's page can read. A world
  still learns only what BitLogin answers, by the same rules, for its own site.
- **Who the visitor is (decided 2026-12-09, SA-D4 changed).** Today a world's frame gives the visitor's key only to a
  site or family with a kept grant (the pairing's family, in BitPortal's own worlds), or the family's guest; a world
  on its own domain with no grant is told "not signed in", key and name withheld until the window's Allow. The owner's
  word is "one account and known as the same user across all worlds", with no per-world identity prompts. So with
  storage access, a signed-in visitor (or their family guest) is known in every world by their public key, name and
  picture, with no Allow: `state` says `unlocked: false` for acting, with `known: { pubkey, name?, picture? }` (the name and
  picture as the device's list of accounts last read them from the person's own profile). Allow is for acting at first use: signing, paying, follows, messages, and VS2 asks for it in VR. (Changed 2026-12-16, the owner: no per-world Allow for a signed-in visitor; see no-allow.md.)
  - What it costs, said plainly: any page that embeds BitLogin's frame, in a browser holding the storage grant, learns
    the visitor's key and name, so pages can tell the same visitor apart across sites. In BitBrowser, which carries
    the grant to every world, that is every site with BitLogin's frame, not only BitPortal's worlds.
  - Where it starts (the owner, 2026-12-09: "No press"): wherever the browser gives the frame BitLogin's own storage
    without a prompt; where it doesn't, from the person's own press on the panel's "Stay signed in across worlds", whose
    words are (the orchestrator, 2026-12-09: what happens, not how): "You'll be signed in as you in every world.
    Worlds still ask before doing anything as you." Taking the storage grant away ends it (SA7).
  - Never told without an Allow: what other sites were allowed, anything kept for another site, the account's other
    accounts, or whether the lock is set.
- **The press itself:** a world can't press inside BitLogin's frame (another origin), so it can't ask for storage
  access on the person's behalf. The panel's 0.9 s guard and visibility rules hold as for every press there.
- **Known is not leave to act in VR** (the orchestrator, 2026-12-09, after the NSWP builder found it): the world's
  own page draws VS2's card and sends `confirmed`, so a page that skips the kit could answer its own Allow with no
  press. `allowInVr: true` therefore goes only to worlds whose code is ours: the bitblocks.network and
  bitportal.network families (the orchestrator, 2026-12-09: "Family means both"). Every other site's Allow goes to
  BitLogin's window, as before. See docs/vr-way.md, "Allow in VR".

## SA9. Tests (step 1 as built: storageAccess.e2e.test.ts)

- Run in full Chromium with storage partitioning on, as Chrome ships. Playwright turns it off by default (its
  `--disable-features` names ThirdPartyStoragePartitioning), which lets every frame share BitLogin's own storage and
  tests nothing; the suite passes the same switch without it, and its first test fails if a framed site's storage
  isn't kept apart.
- Google Chrome itself, where it is installed, with third-party cookies allowed and blocked (2026-12-11): allowed, the
  frame takes the handle with no press and runs on its `SharedWorker`; either way, BitLogin's window finds the world's
  frame. A handle whose `SharedWorker` never starts is stood in too: the frame goes on with a worker of its own (SA3).
- **For anyone running BitLogin in their own browser tests** (the NSWP builder's trial, 2026-12-11): don't answer
  BitLogin's address with Playwright's `route` while third-party cookies are allowed. A module `SharedWorker`'s
  imports never reach the route, so the frame's worker on the handle can't load. BitLogin then goes on with a worker
  of its own, on the world's partitioned store, which is not what a person gets. Serve BitLogin over real https, or
  block third-party cookies (`--test-third-party-cookie-phaseout`).
- A browser that blocks third-party storage (Brave, Chrome so set) is stood in for: this Chromium can't be set to
  block it, so BitLogin's frames are told they have no access until a press inside them, or until the test grants
  it for a site.
- No press where the browser allows it: a world is told the visitor's key and name with no Allow, and may sign
  nothing. A control run with the browser's grant never taken up fails this test.
- Where it's blocked: nothing is told before the panel's press; after it (and the grant for the world's site), the
  world is told who the visitor is, and still may sign nothing.
- A world allowed while blocked is still allowed, as the same account, once BitLogin's own storage is given, and
  carried once.
- The panel's own sign-in, made only in the panel, is carried at the press, and once the browser allows it with no
  press: the panel and BitLogin's own address are signed in as that account.
- The no-storage screen: access granted, the panel goes on; refused, the next press opens the window.
- Still to build: revoked (SA7), two guests kept apart in a browser test, Safari never asked in a browser test, and
  step 2's tests.

## SA10. Decisions

Decided 2026-12-09 by the orchestrator, under the owner's standing word to go with the recommendations where they are
best for the visitor.

- **SA-D1. Yes:** build step 1 as written. The panel's button is the only prompt, never one on arrival.
- **SA-D2. Yes, without waiting for the headset:** step 1 rests on the same Chromium details, so one Quest check
  covers both. Built right after step 1 merges, then VS2's frame side. Its tests prove the per-connection keying:
  world A's grant, counts and one-visit grants never answer world B. No idle lock shorter than today's.
- **SA-D3. Yes:** ask first; a refused visitor presses twice.
- **SA-D4. Changed:** being known needs no ask, acting does (SA8). A visitor is known by key, name and picture in every
  world, with no press where the browser allows it (the owner, 2026-12-09: "No press"), and after the panel's one
  press where it doesn't; Allow is for acting.
- **SA-D5. Changed, against SA-D2 (2026-12-09; the owner: "i want zero friction moving from world to world"):**
  step 2 is built as a lock-keeper, not as one worker across worlds.
  - Why: the worker keeps one world's state as module state (about 480 reads of its session, and some 25 other
    variables), and it runs requests at once in lanes, so it can't swap world A's session out for world B's around a
    request. One worker for both meant rewriting all of that, and a mistake in it is exactly the leak between worlds
    the tests are there to catch. What step 2 adds over step 1 is the lock: a signer frame is already restored from
    BitLogin's own storage in every world.
  - As built (worker/lockKeeper.ts, worker/keeperLink.ts): one SharedWorker under a fixed name, with
    `extendedLifetime: true`, started only where BitLogin's own storage is (a frame's handle, or BitLogin's own page at
    the top). Since 12-16 it is its own classic script, `bitlogin-lock-keeper.js`, under `bitlogin-lock-keeper-2`
    (docs/backlog/phone-sign-in-reliable.md K1.2): until then it was `cryptoWorker.js` itself as a module, which
    BitBrowser never loaded. A keeper that fails to load is dropped, and each frame keeps its own lock. It holds only the lock's opened
    key, in memory, while any BitLogin frame is open and five minutes after the last stops answering. Each world's
    frame keeps its own worker and session, exactly as in step 1; nothing else crosses. The frame page hands the
    keeper's port straight to its worker.
  - The PIN once: opened (or turned on) in one frame, every other frame's worker is given the key, and a frame opened
    later takes it at its first request. A key from the keeper is not proof (the PIN just typed is).
  - Lock now, a removal for wrong tries, or the lock turned off, in any frame, reaches every frame at once (locked:
    the panel shows the lock; turned off: the session stays).
  - The idle rule is today's, kept across every world: the key goes when nothing anywhere has used a session for it.
    No shorter idle lock is added.
  - Wrong tries are one count: every try, in any frame or tab, is made one at a time under `navigator.locks`, on the
    one record in BitLogin's storage, so a try in world B can't reset or write over world A's.
  - The risk, accepted: a script running on BitLogin's own origin can ask the keeper for the key inside that window.
    Such a script can already read the PIN as it is typed (it is typed into BitLogin's own page, which passes it to the
    worker), so the keeper adds timing only: a script that would get in at the next unlock gets in sooner. The line
    that holds is the origin's own integrity (its content rules and what it is built from), with or without the keeper.
  - Tests: lockKeeper.test.ts (copies only; Lock now and off told to every frame; the five minutes; the idle rule
    across worlds; only a 32-byte key), and storageAccess.e2e "the lock's PIN once" (two sites' panels: the PIN once;
    Lock now in B locks A; one count of wrong tries; a world told who the visitor is and still may sign nothing; every
    frame closed and one opened within the five minutes, no PIN; past them, the PIN).

## Safari: the page carries out its worker's reads and writes

In Safari, and in every browser on an iPhone or iPad, a dedicated worker asks its own page for its store, over a port
the page hands it before anything else (`storage/pageStore.ts`): what is read and written then ends with the page, as the page's own does. The page is of the same address and can open the same
database anyway. What is stored, and how it is sealed, stays the same, and the keys stay in the worker. A worker that is
given no port uses the browser's database itself. Other browsers are left as they were.

The reason is a fault in WebKit: https://bugs.webkit.org/show_bug.cgi?id=324094, mended there in 321564@main
(22 September 2026). It was reported from a real iPhone. We haven't tried one ourselves. A Safari without that mend still
needs this, so it stays.
