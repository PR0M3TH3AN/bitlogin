# VR way: BitLogin inside VR

**Date:** 2026-11-25, with buying and the wallet's and files' careful asks added 2026-11-30. **Status:** on (`VR_WAY`,
turned on 2026-11-30, after the kit that draws it went live; `DEVICE_KEYS` stays off). Designed with the orchestrator, from
the owner's words: "the only thing that should force us out of VR is the initial phone pairing and the browsers
immersive VR site to site limitation". Names given by the orchestrator. NSWP `docs/backlog/everything-in-vr.md`.

## What the person chooses

At the pairing, which is the one moment they are out of VR anyway, the phone asks, for the world's family, with two
presses of equal weight and no default:

- **Use BitLogin inside VR.** Convenient. A world you're in could show you anything, and act on your wallet, read your
  files and save to them, change your profile and relay list, and delete what you've published. No single
  payment or purchase can be over your limit.
  (The files are said outright: `filesList` and `fileOpen` answer with no confirm, private files included.)
- **Step out to BitLogin each time.** Safer. Your wallet and files open on BitLogin's own page.

`/headset/` shows the same two lines while its code is up. The choice is sealed in the hand-off (`vr: true`) and kept
in the grant.

- **Inside VR means the account's own key in that world's signer frame**, as an Allow gives it.
- **"Step out" is what a paired headset has always been** (the owner's "In 2D, safer: BitLogin's real page, one press
  out of VR and one back"): the account's own key in the headset's BitLogin, with the wallet, Files, buying and the
  careful asks on BitLogin's own page, one press out. It is not a device key.
- A device key (Way 2, built, `DEVICE_KEYS` off) can't open the wallet or the files, so it never goes with VR way.
  It is kept for a third choice at the pairing, for a lent or shared headset, which the owner has yet to be asked.
- It is offered for a family, or a site BitLogin knows: one storage partition, one wallet copy, one seed lane.
- The first sign-in is always that pairing.

## What the frame answers, where it was chosen

The world's kit draws the screens to match BitLogin's flat ones, from these answers:

| Ask | Answer |
| --- | --- |
| `walletState` | `wallet-state` {balance, mints:[{mint, sats}]} |
| `walletReceive` {sats, mint?} | `invoice` {invoice, quote, sats}, for one of the person's own mints |
| `walletClaim` {quote} | `wallet-state`, with `claimed` |
| `walletSend` {invoice} | `confirm` {what:"pay", sats, fee} → `confirmed` → `paid` |
| `walletTake` {token} | `confirm` {what:"take", sats, mint}, for a mint already added → `confirmed` → `wallet-state` |
| `filesList` | `files` [{id, name, size, type, private, folder}] |
| `fileOpen` {file} | `file` {name, type, bytes} |
| `fileSave` {name, type, bytes, private} | `confirm` {what:"save"} → `confirmed` → `file-saved`, into the world's own folder |
| `vrOff` | `state`, without `vr` |

`state` says `vr: ["wallet", "files", "buy", "post", "lists"]` where VR way is on (`"buy"` only where buying is open at this
address). `"post"` is a note the world proposes: a profile, a relay list or a deletion. `"lists"` is a world owner's
guest and block lists (`VR_LISTS`, on with VR way).

## The careful asks, drawn in VR

A world asks these of any signer, and with VR way off each is put to the person on BitLogin's own page. Where VR way
is on, these are drawn by the kit instead, through a `confirm`, at the pace any ask is held to (`ASK_LIMITS`). A
proposed note is the owner's "Allow them in VR" (2026-11-30), and the pairing's words say so plainly:

| Ask | Answer |
| --- | --- |
| `buy` {listing} | `confirm` {what:"buy", title, seller, sellerKey, sats, total, fee, service, mint, lasts, lines:[{role, sats, paid, label?}]} → `confirmed` → `bought` {receipt, delivery?} |
| `buy`, for something held already | `bought` at once where it was bought through this world. Bought elsewhere: below |
| `pay` {invoice} | `confirm` {what:"pay", sats, fee} → `confirmed` → `paid` |
| `file-save` {name, type, bytes, private} | `confirm` {what:"save"} → `confirmed` → `file-saved` |
| `file-pick` | `confirm` {what:"pick", files:[…]} → `confirmed` {file} → `file`, the one pressed and no other |
| `propose` {event} | `confirm` {what:"sign", title, warning, words:[…]} → `confirmed` → `signed` {event} |
| `guests` {world, list, change, key} | `confirm` {what:"list", title, words:[…], starting?} → `confirmed` → `signed` {event} |

**A proposed note** is one of the careful kinds that may be asked (a profile, a deletion, a relay list), prepared by
the signer with this site's mark. `title`, `warning` and `words` are BitLogin's own (`describeAsked`). `NEVER_KINDS`
and `SIGN_LIMITS` hold as on the page.

In VR the world draws the question and presses the answer itself. So what it may do is held by floors a world
can't talk past (`embedded/vrPost.ts`), held by the worker before a word is shown and again where it signs:

- **A profile** keeps `lud16`, `lud06` and `nip05` exactly as they are now: where money is sent, and the verified
  name. The frame sets them back before anything is shown; the worker refuses a profile that changes one. It is shown
  as what would change against the one relays hold now. Where that can't be read, it is refused.
- **A relay list** keeps the relays it has: first, in their order, each for what it was for. New ones come after
  them, at most 4 in one change, and none once the list has 24 (the kit asks only the first 24 listed). So a world
  can't put its own relays in front of the person's or bury them. Where the present list can't be read, it is
  refused. Anything else is done on BitLogin's own page.
- **A deletion** is signed by `vrDelete` alone; the general `signEvent` never signs one for a signer-only session.
  - Only `e` targets, at most 20. Any `a` target refuses the whole ask: it covers every version of a record.
  - The worker fetches each note from the person's relays. Each must be found, verify, and be theirs.
  - Its kind must be one a world may itself post (`signClass` "ordinary"). So never the wallet's records, the
    account's or Vault's, receipts, take-backs, the sign-out list, a profile or a list.
  - It must carry the mark of this site or its family: only what was posted through these worlds.
  - One note that fails refuses the whole ask: "Only notes you posted through this world can be deleted from here.
    Do this on BitLogin's own page."
  - What is signed is built in the worker: the ids, their kinds, this site's mark, and the reason in one line.
  - `words` is a first line of each note, as BitLogin read it.

Each is told on the phone, by the same note to self as a payment: "Your profile was changed in {site}.", "Your relay
list was changed in {site}.", "{n} things you published were deleted in {site}.", then the off line.

**`guests` needs one address,** the description file of the world the frame is in, and the owner said "Yes, allow it"
(2026-11-30). It has its own switch, `VR_LISTS`, on with VR way: off, `guests` is put on BitLogin's own page, and the
frame reaches nothing of the world.

**A world owner's list** is checked as the page checks it: this account must keep the world by the world's own
`/.well-known/nswp.json`, read from the world's own address; the list handed over must be the newest relays hold; and
the new list is built and signed by BitLogin. `starting` says no list was found and a new one would be started.

**A purchase** is run by the frame as BitLogin's page runs it (docs/paying.md), with the same checks:

- its whole price is held to the person's limit, as a `pay` is (docs/paying.md PY5), whatever was paid of it already:
  over it, the words name the price, the limit, and BitLogin's own page as the way out. What is held already opens at
  any price;
- the listing is fetched and read by BitLogin, and must be signed by its seller and name a service BitLogin knows;
- something held already is never charged for again;
- a purchase that can't be opened any more is answered as anything not sold there now: a world never hears that it was
  once bought;
- the plan is held to what the seller wrote, and each part is quoted by the mint before a word is shown;
- `sats` is what is still to pay, `total` the whole price, `fee` the most the mint may keep for routing;
- at the press, the order is written down with the account before a sat moves;
- the receipt is kept with the account before the world hears of it, and the phone is told what left the wallet.

Refused in words, with nothing spent: a listing BitLogin can't check, one under the floor, one whose price is shared
between several people (who the world's share goes to is read from the world's own address, which the frame doesn't
reach: "Do this on BitLogin's own page."), a test service, no wallet, and not enough sats ("Add sats, then ask again.").
A purchase that stops part way says what was paid, as the page does, and is finished from Purchases on BitLogin's page
or by asking again.

**Something held already but bought elsewhere** (through another site, or on another device) is shown to a world in
VR since 2026-12-04 (`VR_SHOWS_BOUGHT_ELSEWHERE`, on: the owner, from NSWP's list of what BitLogin narrowed for
privacy, "what you bought goes with you", shown in VR as on a screen). How that works is at the end of this
paragraph. Until then it was not shown (off), and the rest of this paragraph is what off does; off stays a setting. Outside VR that question ("show this world?") is on BitLogin's own page. In
VR the world presses its own confirm, so it could name any listing, learn that the person holds it, and take the
receipt. Off, such a `buy` is answered exactly as one for something not held: the same checks, the same `confirm`
{what:"buy"}, field for field. The press then buys nothing and shows nothing: "Do this on BitLogin's own page." So
before a press a world can't tell held elsewhere from not held; and pressing to find out buys, for real, whatever is
not held. Its limits, said plainly:

- After a press that refuses, a world can guess.
- The real selling service won't quote something kept for good (a file, with no term) to a buyer who already holds
  it: it answers `already_owned` (bitunlock `src/api/quote.ts`; the stand-in quotes regardless). For those the
  world gets no confirm, and is told what it is told of anything not on sale: "This can't be bought here right now.
  Nothing was spent. Look under Purchases on BitLogin's own page." (`NOT_HERE`, the same words for both.) A world that checks with a key of its own that the listing is on sale can tell the difference. Only
  the service could close that (a quote for a holder that can't be paid). Things sold for a term, or run each time,
  are quoted again and are closed as above.
 On (since 2026-12-04), a receipt
the frame holds from BitLogin's page is handed over as on a screen: `bought` at once, with no question, no phone notice
and no count (docs/bought-goes-with-you.md). The page hands none where the person turned "Tell worlds what I own"
off, and the frame can't read that switch itself, so then it is answered as above. For a few hours on 2026-12-04 it
was put as `confirm` {what:"have"}, told on the phone, and held to 5 a day for one world. The pairing's words say "It
can also find out what you bought elsewhere." Buying in VR keeps all its limits.

**An application's own room (BitPortal's is one): the rule per frame.** The owner's "Yes, build it" (2026-11-30),
with the widening said to him. `vr` is never together with an application's permission set **in one session**; an
application's page may hold two of BitLogin's signers, and so both.

- **The application's own client** (`createBitLoginClient`, which declares its set with `want`) is the application:
  it takes up the address's own grant, with the set, and never has VR way. Every VR ask there is refused in words.
- **A family site's signer beside it** (the kit's `createWorldSigner`, or any frame whose page declares no set) passes
  the application's grant over and takes up the family's: exactly a site of the family, with VR way where the person
  chose it, and never the set (`ownGrantFor`, worker/signerGrant.ts).
  A hand-off that carries the set may come to this frame: the set is then kept for the application's client, and this
  frame goes on as a site of the family (`asWorld`, on `signerKeep`).
- So a page at a known application's address that declares no set, kit or not, gets what a family site gets and
  nothing of the application's. A frame is the application only from the moment its page declares a set that
  address may hold; until then it too is a site of the family.
- **Both from one press on the phone (2026-12-22; way 3 of three, chosen on the owner's behalf on 2026-12-23: the owner
  was told, and tries it on a headset once it is live).** Where the offer carries the application's set and the person
  chooses BitLogin inside VR, the phone's one Allow gives both, as it shows them. The hand-off is the family's, with VR
  way and no set; the set is sealed in it apart (`beside`). The headset's worker keeps two grants: the family's with VR
  way, and the application's own at its address, as `vrAllowApp` writes it. No session holds both. The phone shows
  two parts before the press: what the application can do, then what BitLogin inside VR adds and for which
  worlds. Neither VR choice is made beforehand, and nobody can sign in before making one. One address keeps one grant, so
  with a set "inside VR" goes with the family only: "Just this site" can't be pressed, and where no family can be kept (the lock is on) the choice isn't
  offered.
- Each keeps the other's grant whole: a family sign-in never deletes the application's set, and an application
  allowed with its family leaves the family's grant of the same account as it stands.
- **Where two signers are on a page:** the sign-in window answers the one with something to put (a question, or a
  set to allow); `/headset/` answers the family site's. Signer frames at one address tell each other when what is
  kept changes (a `BroadcastChannel`, carrying the site's address and nothing else), and each takes up again what is
  kept. It passes between BitLogin's own frames only. Where a browser doesn't keep that channel apart by the site
  the frames are under, a BitLogin frame under another site hears the address and ignores it: it acts only on its
  own. So a sign-in from the phone reaches both, VR way turned off reaches both, and signing out in either ends
  both: the address's own grant and the family's of the same account.
- **The words, which are the condition of that yes.** On the Allow screen for an application's set, where its family
  has BitLogin inside VR in this browser: "You chose BitLogin inside VR for these worlds. If you allow this, {app} has
  both at once: everything listed here, done without asking you, and your wallet, your files and the rest of BitLogin
  inside VR, at its own press." On the phone, on choosing BitLogin inside VR for a family with applications BitLogin
  knows: "{apps} is an application in these worlds. Where you have allowed it its own permissions on this headset, or
  allow them later, it has both at once: those, done without asking you, and BitLogin inside VR, at its own press."
  Where the phone's one press gives both (2026-12-23), under the two parts: "With one press
  {app} gets both lists above, and can do everything on them without asking you." What holds it is said as it is: "No
  single payment or purchase can be over your limit."
- **What it lets a page at a known application's address do that it couldn't:** hold both at once, where before it
  had one or the other. Nothing beyond that union. It applies to every known application in a known family, since
  the rule is by what a page declares, not by name.
- Tested: the rule's cases (signerGrant.test.ts); one opt-in Chromium case with BitLogin's application client and
  the kit's signer on one page at the portal's address; and one, opt-in again, with BitPortal's real built room in
  that page's place (it needs the installed Chrome: the room is drawn in 3D, and the bundled browser falls over).

**A `pay`, and the kit's own `walletSend`,** are held to the person's limit for a payment with no receipt (1,000 sats
unless they changed it): over it, "That is over the 1,000 sats a site may ask for at once. Do this on BitLogin's own
page." A purchase is held to the same one, above.

**Still put on BitLogin's own page, VR way or not:** a tip (`tip`: its invoice comes from a stranger's lightning
host), and a wallet connection (`wallet`).

**A `confirm`** carries an id the frame made, and amounts in BitLogin's own reading (the invoice, the token), never
the world's words. It is taken only once, after the 0.9 s press guard, and within a minute. Anything else is "Nothing
was done."

**Refused in words** ("Do this on BitLogin's own page."), or a specific line:

- adding a mint;
- a token from a mint not added;
- paying for storage;
- anything with VR way off, or for an application.

Never, VR way or not:

- the phrase, the password, the Vault's roots and NWC;
- key exports;
- account settings;
- the wallet's and files' own settings;
- sign-outs and take-backs;
- other sites.

The worker opens to the frame only `VR_ACTIONS`: the wallet's and files' own records, the read of the pay limit, and
what buying takes (the listing and its seller's name read, the buyer's permission note for a service BitLogin knows,
the receipts read and kept), and what a proposed note and a world's lists take (the profile as it is now read;
`vrProposeCheck` and `vrDelete`; the list found, and signed as the worker builds it). `signEvent` signs a profile or a
relay list for a signer-only session only where VR way is on, held to its floor, and never a deletion. Two of those only narrowly (`vrNarrow`): the pay settings are written only to remember a
purchase begun or let one go, never the limit; and a sealed message is opened only from a selling service BitLogin
knows, which is what a purchase delivers.

## What the frame reaches

/signer/'s `connect-src` gains `https:`, on the owner's "Yes, allow it". The frame's `fetch` is wrapped as the signer
starts, VR way or not. It lets through only BitLogin's own address and, in a signed-in session with VR way on, the
person's own mints (from the wallet's record) and file servers (from their server list), by exact https origin. For
buying it also lets through the selling service BitLogin itself knows (`UNLOCK_SERVICES`: api.bitunlock.network), and
never one a world or a listing named (the owner's "Yes to both"). And one file of the world the frame is in (the
owner's "Yes, allow it"): its own `/.well-known/nswp.json`, by exact https address, which says who keeps its lists.
It is only read: a GET, with no credentials and nothing of the person in it. Any other path there, another origin's
file, or VR way off: refused. Everything else is refused before it is asked.

Since 2026-12-02 the signer's page reads that same file outside VR way too, for a world putting one thing in a
bag (`docs/bag-add.md`): one read of that exact address, made apart from the guard, which is otherwise as it was.

**An allowed address that answers with a redirect is not followed** (the orchestrator's review of e4661ae): "only
these addresses" holds for where an answer sends the request on, and a 307 or 308 would carry what was sent. The guard
sets `redirect: "error"` on the world's file, on every request to a mint or a selling service, and on every request
to a file server but one: a plain GET of a blob may be served from elsewhere (BUD-01). What comes back from that is
checked against the hash it was asked for by (`downloadBlob`, drive/blossom.ts), it has no body, and the browser drops
its permission note when it is sent on to another address.

`connect-src` covers more than `fetch` (the orchestrator's review of 63684d9). The frame's own code uses none of the
other ways, so each is refused outright as the signer starts: XMLHttpRequest, EventSource, WebSocket (relays are the
worker's), WebTransport, and `navigator.sendBeacon` (answers false). Each is made read-only, so it can't be set back.

The worker is served from `/vendor/` under the general rule (`connect-src 'self' wss:`), which a dedicated worker
takes from its own script's response, so the widening never reached it. Its own `fetch` is also guarded in its code:
BitLogin's own address, and over https nothing else. Its relays are WebSockets, as they were.

## Turning it off

- **In VR**, `vrOff`: at once, and kept. Off is the safe direction.
- **On "Sites you allowed"** (or from a notice's link), "Turn off BitLogin inside VR": a take-back with `vr: true` for the site or family. The
  headset's daily check drops VR way and stays signed in.
- **On again** only at a pairing. Never from a world.

## The notice on the phone, and "Payments made in VR"

The owner: "yes notification on phone is good". It is no limit and blocks nothing.

- **The notice.** For every payment made in VR, the world's frame has the account tell itself, as NIP-17: a kind 14
  rumor, sealed (13), wrapped (1059) by a key made for that wrap, sent to the person's own DM relays (their 10050).
  Any Nostr app on the phone that notifies for messages shows it. The words are "You paid {sats} sats in {site}." and
  then "To turn off BitLogin inside VR: https://bitlogin.network/sites/#vr-off". The amount is what left the wallet,
  fee and all; the site is the session's own. Nothing of the mint, the invoice or a token goes in it. With no DM
  relays named, nothing is sent. It is sent after the answer to the world.
- **The history's mark.** A payment's history line, NIP-60 kind 7376, encrypted to the account, carries
  `["nswp:vr", "<site>"]`. The worker writes it only in a session with VR way on, from the session's own site, never
  from what a page passed.
- **The list.** "Payments made in VR", on Sites you allowed, is read from that history (`vrPayments`), not from the
  notice.
- **The link.** /sites/#vr-off brings the page to its "Turn off BitLogin inside VR" presses and focuses one. It
  presses nothing.

## Allow in VR: a family world let do more, in VR (2026-12-09)

VS2 of docs/vr-sign-in.md, as built. In a headset, a world's question "may it do more?" (follow people, messages,
the bag) is drawn in the world on BitLogin's card, so the person stays in VR. NSWP's kit draws it (NSWP PR 1404).

**Family only** (the orchestrator, 2026-12-09, after the NSWP builder found it). In VR the world's own page draws the
card and delivers the press, so a page that skipped the kit could press Allow itself. So `allowInVr: true` goes only to
worlds whose code is ours: the bitblocks.network and bitportal.network families (`ALLOW_IN_VR_FAMILIES`, kept apart
from the families BitLogin knows for one Allow). Every other site's Allow goes to BitLogin's window, as before. No press
BitLogin itself can verify inside a stranger's world has been found yet; one would be proposed before this widens.

**Where it is offered.** `state` says `allowInVr: true` only where all of these hold:
- the world is in one of those families, as the browser reported its address;
- it is signed in here by that family's grant, made at a phone pairing with "Use BitLogin inside VR" chosen (or by a
  site's own grant made within it, below). "Step out to BitLogin each time" never gets it;
- never a headset's own key (Way 2).

**An application's own client** (BitPortal's room, "Sign in here"): a family site whose page declared its set (`want`
with permissions), on the same paired grant. Its card is the set in the window's own two lists ("It may", and "Worth a
second look", marked sensitive). At the press the worker (`vrAllowApp`) writes the application's own grant at its
address, with its set and the family named, as the window does for an application allowed with its family (SF5a); the
frame takes it up at once. Never a guest's. A set that names any kind touching money (`MONEY_KINDS`: wallet records,
zaps, nutzaps, orders, wallet connections) is never put on the card: `allow` is refused and the whole ask goes to the
window, as VS3a allows.

**The family's own guest: the one exception** (the orchestrator, 2026-12-09). A guest is made on the headset for a
family's worlds, so a visitor never meets a prompt; it has no pairing and no VR-way choice. Sending it out of VR to a
window would be the worst experience for the person with the least at stake, so a family guest gets the card too: in a
family whose code is ours, naming the guest as its one account. Its press widens only the guest's own parts for that
site (kept with the guest's key, `bitlogin:guest-more:v1:<site>`). A guest has no wallet at all (guest-accounts.md
G5), so no money is in it either way. Secured as an account, the guest's key changes and that record no longer
applies; signing the site out removes it.

**How it goes.**
1. The world says what it wants (`want` with `more`), then, at the visitor's press, `allow`.
2. The frame answers at once with its card, worked out whole: `confirm` {what: "allow", site, lines: [{group, words,
   sensitive?}], accounts: [{n: 1, name, short, picture?}], chosen: 1}. The lines are the window's own words, for
   only what this site doesn't have yet. Nothing asked, or not offered here: `refused`, and the kit opens the window.
3. The press comes back as `confirmed` {confirm, yes, answer: "allow" | "no", account}. Only the account offered, by
   its number: nothing else it carries is read.
4. On Allow, the worker writes the site's own grant beside the family's, with the same key and exactly the parts the
   card showed added (`vrAllowMore`), as the window's "Allow, and let it…" writes it. No key is handed over. The frame
   answers `state` under the press's id, with the new `more`. On Not now, late, or anything not offered: `state`,
   nothing granted.

**What holds it.**
- The worker holds the same line again: the family's own grant from the pairing with the VR way and this same
  account, or the family's own guest with its own key; the site in the family; no application's set at the address.
- Never money (VS3a): `more` names follows, messages and the bag, none of which spends. An application's set isn't
  allowed here at all yet.
- A press sooner than 0.9 s after the card is not taken, and the card stays up; at most one card at a time; cards
  are held to `ASK_LIMITS`.
- A site let read private messages is kept seven days at most, as the window keeps it.
- The phone is told (an account's; a guest has no phone to tell), as for a payment: "You allowed {site} in VR, as {name}, to {words}." with "To take it back:
  https://bitlogin.network/sites/" and the off line. One take-back on Sites you allowed ends it.

## Not built yet

- Listings sold with shares, and tips: they need an address the frame doesn't reach.
- `walletToken`: this wallet has no "send as a token" yet, on any page, so it is refused.
- Securing a guest ("Create an account using Phone") is built behind the same switch: docs/pair-a-headset.md.
- The daily VR-way cap stays out until the owner says.
- A guest's VR-allowed parts aren't carried by BitPortal's move between its two addresses (embedded/carry.ts): asked
  again there.

## Tests

Stand-in relays only:

- The switch, the words, and who it's offered for.
- The fetch guard: other hosts, look-alikes, ports, `vr` off, no session, its own address; and redirects: a mint's,
  the world's file's and a file server's upload and delete refused, a blob's GET followed and held to its hash.
- The confirm gate: too soon, late, another id, once, and a no.
- The take-back's `vr` scope.
- The hand-off's `vr`: refused for an unknown site or a wrong value.
- `VR_ACTIONS`, the switch local-only, and no device key with VR way.
- The security header test, with the guard installed.
- Buying, against the stand-in selling service and mint, with the frame's guard installed (`vrBuy.test.ts`):
  - nothing moves for being asked, nor at a press too soon, nor for a confirm the frame never made;
  - at the press: the parts paid, the receipt kept as bought through this world, the order let go, the phone told;
  - the press works once; asked again, the receipt is handed over and nothing is charged;
  - a no buys nothing; something bought elsewhere is shown to a world only at a press;
  - the refusals, with nothing spent, and nothing asked of a service BitLogin doesn't know;
  - `pay` and `walletSend` held to the limit;
  - a proposed profile with a slipped-in lightning address: not shown, not signed;
  - a deletion put as the notes found, and an `a` target refused whole;
  - a world's list: only for the account its own file names; only that file read, and only read; with the lists'
    switch off, nothing asked of the world's address;
- The floors themselves (`vrPost.test.ts`): the kept profile fields; a relay list that adds and keeps; a deletion's
  targets, kinds, mark and owner; what is built; the notices' words.
  - the guard's reach to a selling service, and `vrNarrow`.
- In Chromium:
  - the phone's choice, with no default, then the family's grant;
  - `state.vr`;
  - `walletState`, `walletReceive` refused for no mint, `filesList`;
  - a confirm the frame never made, refused;
  - `buy` run by the frame, `file-pick` as a confirm, and a proposed profile as a confirm;
  - the frame's fetch to another https host refused;
  - "Turn off BitLogin inside VR" listed;
  - `vrOff`, then `walletState` refused, and still off after a reload.
- Allow in VR (`allowInVr.test.ts`): the two families and no other; `allow` read, and a press's answer and account
  read only as offered; the card's gate (open, taken down, too soon, once); the phone's note.
- Allow in VR in Chromium (passkey.e2e, "Allow in VR"):
  - a family world paired with the VR way is told `allowInVr`; `allow` with nothing asked is refused;
  - the card: the window's words, one account, nothing secret in it;
  - a press too soon refused; a confirm the frame never made refused; an account not offered allows nothing;
  - the press allows exactly what was shown, with no window, and it is kept after a reload;
  - an application's own client in the family: a set touching money refused; an ordinary set's card in the window's
    words, and the press makes the application's grant, kept after a reload;
  - the family's own guest on a headset nobody paired: told `allowInVr`, its card names the guest, its press widens
    its own parts, kept after a reload;
  - a known application outside the families, its VR way chosen: never told `allowInVr`, its `allow` refused, and a
    forged press (another frame's real confirm) does nothing.
