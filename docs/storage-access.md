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
- That alone is most of "one place". A person without the lock is restored from storage in every world: signed in to
  BitLogin, the accounts kept here known, the family's guest the same guest. Each world still needs its own grant (its
  Allow). VS2's Allow can then be asked from inside the world, in VR, without the window.
- What doesn't carry: what is held only in memory. With the lock on, each world's frame is locked until unlocked
  again. A site allowed for one visit ends with its page, as it does now.

### Step 2 (for the owner to weigh): one worker across worlds, carried through doors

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
  picture, with no Allow: `state` says `unlocked: false` for acting, with `pubkey`, `name` and `picture` (and `known:
  true`). Allow is for acting at first use: signing, paying, follows, messages, and VS2 asks for it in VR.
  - What it costs, said plainly: any page that embeds BitLogin's frame, in a browser holding the storage grant, learns
    the visitor's key and name, so pages can tell the same visitor apart across sites. In BitBrowser, which carries
    the grant to every world, that is every site with BitLogin's frame, not only BitPortal's worlds.
  - What holds it: it starts only from the person's own press on the panel's "Stay signed in across worlds", whose
    words say it: "Worlds you visit will know you by your name and key. They still ask before doing anything as
    you." Without that press, nothing changes from today. Taking the storage grant away ends it (SA7).
  - Never told without an Allow: what other sites were allowed, anything kept for another site, the account's other
    accounts, or whether the lock is set.
- **The press itself:** a world can't press inside BitLogin's frame (another origin), so it can't ask for storage
  access on the person's behalf. The panel's 0.9 s guard and visibility rules hold as for every press there.

## SA9. Tests, when built

- Step 1, with a stand-in that grants access: world A allowed; world B on another domain is told the visitor's key,
  name and picture with no Allow, and may sign nothing until allowed; allowed in VR (VS2) without the window. Without
  the panel's press, world B is told nothing, as today.
- Revoked: the frame falls back to the world's store; nothing in BitLogin's own store is lost.
- A grant and a guest from the world's store carried over once, then gone from it; two guests kept apart, not merged.
- The no-storage screen: access granted, the panel goes on; refused, "Open BitLogin" opens the window.
- Step 2: two worlds' frames at once on one worker, neither answered with the other's grant, set, VR way or
  counts; through a door within five minutes, still unlocked; past them, locked as today.
- Safari: no storage-access call at all.

## SA10. Decisions

Decided 2026-12-09 by the orchestrator, under the owner's standing word to go with the recommendations where they are
best for the visitor.

- **SA-D1. Yes:** build step 1 as written. The panel's button is the only prompt, never one on arrival.
- **SA-D2. Yes, without waiting for the headset:** step 1 rests on the same Chromium details, so one Quest check
  covers both. Built right after step 1 merges, then VS2's frame side. Its tests prove the per-connection keying:
  world A's grant, counts and one-visit grants never answer world B. No idle lock shorter than today's.
- **SA-D3. Yes:** ask first; a refused visitor presses twice.
- **SA-D4. Changed:** being known needs no ask, acting does (SA8). A visitor is known by key, name and picture in every
  world once they pressed the panel's "Stay signed in across worlds"; Allow is for acting.
