# A world putting one thing in its visitor's bag

Asked for by the owner on the live sites ("if items are allowed then they
should be quick to add to my bag/inventory and if its allowed by the world
then guests should be able to as well"), shaped with the BitPortal
orchestrator, and agreed by the owner on 2026-12-02. NSWP's side is
`docs/backlog/items-quick-and-for-guests.md`; the bag itself is NSWP-17.

A bag is one replaceable note (kind 37308, `d` `bag`) that names each item
by its coordinate. A world that could sign one whole could empty it or fill
it. So a world never signs a bag here, and never hands one over to be signed
as it is. It names **one item**, and BitLogin finds the newest bag itself,
puts that item last, keeps everything else as it was, and signs.

Never a removal. Never a reorder. Never more than one item an ask.

## Who is asked

- **An account: once for that world.** The world asks to be let `items`
  (`want` with `more: ["items"]`, as for `follows`), and the sign-in window
  says, in BitLogin's own words: "Let this world put things it offers in
  your bag." There is an Allow without it. It is kept with the site's grant
  and ends with it. It is for one site by its own address, never for a
  family and never for an application.
- **A guest: not asked.** A guest account's signer already signs its bag
  (docs/guest-accounts.md G4).
- An application is refused: it is held to the set the person read.

## The ask and the answer

```
site   → signer   { nswp: "nswp-signer", v: 1, id, t: "bagAdd", item: "37303:<maker>:<name>" }
signer → site     { ..., t: "bagAdded", id, event }            the bag, signed, for the world to publish
                  { ..., t: "bagAdded", id, event, had: true } it was there already: their bag as it is
                  { ..., t: "refused", id, why }               why: "full" | "unread" | "item" | "slow"
```

The world may send `bag`, the visitor's bag as it found it. It is weighed
only as a newer bag than any relay gave (below), by its signature. Anything
else sent with the ask is not read.

A refusal with no `why` is the ordinary one: locked, not let, an
application, or the page closed meanwhile. It says nothing.

| `why` | What it means | What a world can truthfully say |
| --- | --- | --- |
| `item` | The world's own file doesn't offer it, its note wasn't found or isn't its maker's, or its maker keeps it from guests | "This can't be added." |
| `unread` | Too few relays answered to be sure of the newest bag | "Your bag couldn't be read. Try again." |
| `full` | There are 200 things in the bag | "Your bag is full." |
| `slow` | The rate or the day's cap | "Try again later." |

## Which items

- **Only what the world's own file offers.** `items_offered` in the world's
  `/.well-known/nswp.json`: an array, the first 60 read. Each entry is an
  item's coordinate, or an `naddr` that names one (below).
  The signer's page reads that file itself, from the exact address the
  browser says the world is at (the page this frame is in, by the browser's
  own word; never anything a message says): a GET with no credentials and nothing of the
  person in it, never sent on by a redirect, not read past 256 KB. The file
  must be served so another address may read it (`Access-Control-Allow-Origin`),
  as it already must for a world's lists. This is weak as a stop, since the
  world writes that file. What it does is bind what was added to an address.
- **Only an item whose own note is found and verifies:** kind 37303, signed
  by the maker its coordinate names, under the name it names. It is looked
  for on the visitor's own write relays and BitLogin's usual ones.
- **An item kept elsewhere is offered as an `naddr`.** Its relay hints are
  asked too, for that item's note alone: three at most for one item, after
  the relays above, each a `wss://` address at a public name. No new word is
  needed, since an `naddr` already carries relays. A note found there is
  believed by its maker's signature, as anywhere. The bag is never looked
  for at a relay a world named. An item given as a plain coordinate whose
  note is on none of the usual relays is refused as `item`.
- **For a guest, only where its maker lets guests have it:** an item whose
  note says `["guests", "no"]` is refused.

## Finding the newest bag

A bag replaces the last one, so adding to an old one loses what was written
since. The rule:

- The bag is looked for on the person's own write relays and BitLogin's
  usual ones, twelve at most.
- **Nothing is signed unless at least two relays answered** (or the one,
  where only one could be asked), **one of them a write relay of theirs**
  where they have any that was asked. Otherwise: `unread`.
- The base is the newest validly signed bag of theirs among: what those
  relays gave; the last bag this signer signed or found for that account,
  which it keeps whole (a world may not have published it); and the bag the
  world handed over. Each is believed only as far as its signature goes. So a
  world can't take its visitor back to an older bag, and where a world hands
  over a newer bag than any relay gave, that is the base.
- "They have none" is believed only where enough relays answered and had
  none, and this signer keeps none.

**What this does not close.** If the one relay holding another device's
newer bag is down, and two others answer with an older one, the bag signed
here replaces the newer and that device's last change is lost. On Nostr that
can be made rare, not impossible. The loss is bounded because this only
adds: nothing that was known of is dropped.

## Limits

- Three a minute, twenty an hour and twenty a day, for one world. Counted
  across page loads. One that was there already is not counted.
- Looking for the bag is counted apart (six a minute), so a world can't make
  the signer question relays at a script's pace.
- 200 items in a bag, NSWP's reading limit. A full bag is refused; nothing
  is dropped to make room.
- Every other tag of the bag is carried over unchanged, in its order (a
  relay hint beside an item, the colours chosen for one). A site's mark is
  not carried, and none is put on: a bag that named the world it was last
  changed in would say where its owner had been. Content is empty, as NSWP's
  `changeBag` makes it.

Checked against NSWP's vectors (`vectors/items.json`, `bag`), copied to
`packages/widget/src/embedded/bag.vectors.json`.

## What a hostile world can still do

- **Fill a bag with junk,** up to 200, which also blocks honest adds. At
  twenty a day that is ten days of visits, and an account was asked first.
- **Put something unwelcome in a public bag.** The bag is on show. An account
  agreed once; a guest did not, which is the cost of "unasked".
- **Say where the person has been.** An item only one world offers, in a
  public bag, names that world.

There is no removal here. Taking a thing out stays at the person's own
client. A record of what each world added, with "take these out" on Sites
you allowed, is a later piece.

## A guest's whole bag

Until 2026-12-02, for a guest, `sign` signed a bag whole (kind 37308, `d`
`bag`, any tags) from any world of the family, so a world could empty or
fill a guest's bag. Since then (the owner's word of 2026-12-02), a guest's
bag is signed whole only at BitPortal's own address,
`https://portal.bitblocks.network`: the family's own client, which writes a
new guest's starter set. Anywhere else a guest's bag changes only by
`bagAdd`.

This breaks nothing in the kit: in a world opened without BitPortal's
shell, the kit's Bag writes nothing to a guest's bag. Taking a thing out is
not offered there, a colour is kept on the device and said to the room,
never signed, and things not offered come only through the shell (the
kit's builder read it, relayed by the orchestrator on 2026-12-02).

## Where it is

- `packages/widget/src/embedded/bag.ts`: the pure parts.
- `packages/widget/src/worker/cryptoWorker.ts`, `worldBagAdd`: the finding,
  the checks, the counts, the signature.
- `packages/widget/src/embedded/signer.ts`, `bagAdd`: who may ask, and the
  world's file.
- `packages/widget/src/embedded/vrWay.ts`, `readWorldFile`: the one read of
  the world's file that the frame makes outside VR way.
