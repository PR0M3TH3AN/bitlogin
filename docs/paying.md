# Paying for Things: Tips, Purchases and Receipts

**Date:** 2026-11-21
**Status:** On `main` and bitlogin.network since 2026-11-21. Buying opened
there on 2026-12-16 (PY11). Tried against a
pretend selling service with real signatures, and a mock mint. **Not tried
against BitUnlock itself, and not with real money.** Experimental, and
marked so in the interface.

Asked for by the owner on 2026-11-21: BitLogin's part of the plan that
joins BitPortal, BitLogin and BitUnlock for paid things
(`Nostr-Spatial-Web-Protocol--NSWP-/docs/plans/paying-for-things.md`,
section 11.3). That plan says why. This says what BitLogin does, and the
exact words a site and the signer exchange.

## PY1. The rule everything follows from

A site names **what it wants** and never **where the money goes** or **who
is buying**:

- For a tip it names a person (or itself) and an amount. BitLogin finds the
  lightning address.
- For a purchase it names a listing. BitLogin fetches the listing, signs as
  the buyer, pays, and keeps the receipt.

So a site can't call a payment to itself a tip to somebody else, can't sign
as the buyer, and never sees the wallet. Everything is shown and pressed on
BitLogin's own page: the sign-in window, or the panel.

## PY2. What a site and the signer say

These join the "asking" family of `sign-in-window.md` §SW20: answered
`asking` at once, and later under the same `id`. One question waits at a
time, for five minutes. Each kind of question is counted apart: two a
minute, ten an hour. An application the person approved may ask them too.

| The site sends its signer | Answered at once | And later, under the same id |
|---|---|---|
| `{ t: "tip", id, to: "<64-hex pubkey>", sats }` | `asking` | `{ t: "paid", id, preimage? }` or `refused` |
| `{ t: "tip", id, sats }` (to the site itself) | `asking` | the same |
| `{ t: "buy", id, listing: "30078:<seller>:<d>" }` | `asking` | `{ t: "bought", id, receipt, delivery? }` or `refused` |
| `{ t: "have", id, listing }` | `{ t: "receipt", id, receipt }` or `{ t: "none", id }` | nothing: no question is put |

- `sats` is a whole number from 1 to 1,000,000. Anything else is not a
  request, and gets no answer.
- `receipt` is the selling service's signed note, whole and unchanged.
- `delivery` is what the purchase released, as text of at most 20,000
  characters, where the listing delivers something (a key for a sealed
  world). Left out otherwise.
- `refused` gives a `why` only for what a site may know: that the person said
  no, that an earlier question still stands, that the site asked too often and
  nobody was asked, or that how it ended isn't known (sign-in-window.md §SW20).
  Over the limit, no lightning address, a listing that couldn't be checked and
  a timeout all look the same.
- `pay` (an invoice the site made) is unchanged in the messages. Its page
  now says "A payment to this site" and "No receipt: nothing will be
  recorded as yours", and it is held to the limit below.

The application client has the same three: `client.tip({ to?, sats },
{ show })`, `client.buy(listing, { show })` and `client.have(listing)`.
`buy` and `have` check the receipt before they return it.

## PY3. A tip

1. The amount is held against the person's limit (PY5) before anything is
   looked up.
2. **To a person:** BitLogin's worker reads that key's newest signed
   profile (kind 0) and takes `lud16`. **To the site:** the page fetches
   `https://<the asking origin>/.well-known/nswp.json` and takes `tip`.
   The file must allow cross-origin reads, as it already does.
3. The page asks the address for an invoice (LUD-06, LUD-16) for exactly
   that amount. The invoice's amount is read from the invoice itself, and
   again by the mint: both must equal `sats`, or nothing is shown.
4. It shows whom the tip is for, by the name in their profile, **and the
   lightning address beside it**, since a name is anyone's to claim. Then
   the amount, the routing fee at most, and "No receipt".
5. On a press, the ecash wallet pays. The site hears `paid`, and nothing
   of where it went.

**The person tipped is told, privately** (owner, 2026-11-21): a note goes
with the payment where their lightning address says it takes one (LUD-12,
`commentAllowed`), cut to the length it takes: "A tip from <name>, in
<the world's host>". The name is the one in the tipper's own public
profile, never the name they sign in by. The page shows the note before the
press, with a tick, "Say it is from me", that takes the name off. An
address that takes no note gets none, and the tip still goes. No Nostr
message is sent.

## PY4. A purchase

All of it runs on BitLogin's page, as the buyer:

1. **Already held?** The account's receipts are read first. A good receipt
   for this listing is handed back and nothing is charged. If the listing
   is the site's own (PY6) that needs no press: the page says "You already
   have this" for a moment. Otherwise the person is asked "Show this site
   your receipt for it?". Several receipts for one timed listing may be
   held, one for each purchase: any that has not run out will do.
2. **The service's policy** is fetched from each service BitLogin knows
   and checked to be that service's own signed word. It names the relays
   listings are on.
3. **The listing** is fetched by the worker and checked: signed by the
   seller its coordinate names, `status` `active`, and naming a service on
   BitLogin's list by address and key. Its title is shown as text.
4. **The service's own record** of this account's receipts is asked, so
   something bought on another device is found, kept, and not sold twice.
5. **An unfinished order** for this listing, paid in part or whole, is
   taken up again. Otherwise a quote is asked for.
   A listing for something in a world (one carrying a tag that begins
   `nswp:`) priced **under 500 sats is not shown for sale** (owner,
   2026-11-21). BitUnlock holds the same floor at registration.
6. **The plan is believed only as far as it matches:** this listing, this
   buyer, parts that add up, a total no more than the listed price, and
   for each part a Lightning invoice for exactly that part. Then the mint
   quotes each part.
7. **The page shows:** what it is, the seller's name and whole key, the
   price, each part and who it goes to, the routing fees at most, which
   mint pays, and what the person holds.
8. **On a press** each unpaid part is paid once, the service is asked
   after each payment before the next, and the order is unlocked. What it
   delivers is opened with the buyer's key and checked to be this order's.
9. **The receipt** is checked (PY6), kept with the account, and handed to
   the site.

On BitLogin's own page a purchase has no limit of its own. The price is
shown before the press, and it leaves a receipt. In VR it is held to the
limit below (docs/vr-way.md).

Not shown before paying: how long it lasts, unless the listing says so in
a `nswp:term` tag (seconds). BitUnlock's listings don't carry the term
publicly yet. The receipt says, and the page reads it out afterwards.

## PY5. The limit on a payment with no receipt

- One limit for `pay` and `tip` together: **1,000 sats** in one payment,
  unless the person changes it. In VR a purchase is held to it as well.
- Changed in the wallet, under "Payments that leave no receipt", in steps
  and not to any number: 1,000, 10,000, 100,000, or no limit. Not on the
  screen where a site is asking: a site can't walk someone through raising
  it.
- **Raising it asks for the password or passkey** of the account signed in
  (2026-12-25). It is checked in the
  worker (`proveSelf`) against the account's own record on relays, and
  stands for five minutes in that page. Lowering it asks nothing. In a
  headset no password is typed: it is raised on a phone or computer.
- **Kept with the account:** in the browser first, then one sealed record
  on its relays (kind 30078, `d` = `bitlogin-pay-settings`), so it follows
  them to another device. The newer wins. Where it can't be read, 1,000
  stands: never "no limit" by accident.
- Over it, nothing is looked up or spent, the page says what the limit is,
  and the site hears `refused`.

## PY6. Receipts

**What one is.** BitUnlock's entitlement note: kind 30078, signed by the
service, `d` = `bitunlock:entitlement:v1:<fulfillment>`, its words naming
the listing, the buyer, the seller, the order and how long it lasts.

**The services BitLogin knows** are pinned by key in
`packages/widget/src/pay/listing.ts`: `https://api.bitunlock.network`,
`66be61cf…787d` (checked against its live `/.well-known/bitunlock.json` on
2026-11-21). A listing naming any other service is not bought. A receipt
any other key signed is not one. A visitor's own list of issuers is later.

**Where they are kept.** In the browser first, then on the account's
relays: one record per receipt (kind 30078, `d` =
`bitlogin-receipt:<receipt id>`), sealed to the account's own key. Beside
the receipt: what the listing was called, and which site it was bought
through. A record no relay took is sent again when the list is next
opened. This is the first, small part of `portable-entitlements.md`.

**What a site's signer holds, and `have`.** The signer inside a site can
reach no selling service and never signs a buyer's note. So BitLogin's
page hands it receipts, by message, the way it hands over the session:

- at sign-in, once the person presses Allow; after each purchase; and
  whenever BitLogin's page is shown for a site that is signed in already
  (it put a question), so something bought on another device reaches it;
- every good receipt of this account's, wherever it was bought, the newest
  first and at most 200 (since 2026-12-04, the owner: what you bought goes
  with you; `docs/bought-goes-with-you.md`). Until then, only receipts for
  that site's own listings. A site is still told only about the listings it
  names: never the whole list;
- each is checked by the signer again: a known service's signature, and
  this account as the buyer;
- kept by the worker beside the site's grant, where the site is
  remembered, so a page loaded again still knows what its visitor holds.
  Dropped when the site is signed out of, and written over when another
  account signs in. A site allowed for one visit holds them in memory
  only. This is two more things a handed-over session may ask of the
  worker (`signerHold`, `signerHeld`), each only for the site its
  hand-off was sealed for. Added with the owner's say on 2026-11-21.

`have` is answered from those, with no question and no network, for one
listing (`listing`) or several in one ask (`listings`, at most 100, answered
`{t:"receipts"}` with only those held among the ones named). One that has
run out is not one. **Whether a receipt was taken back is the selling
service's to say**: a site that cares asks it (the plan has the kit do
this, and remember the answer for a day).

A person can turn the hand-over off, under Purchases: "Tell worlds what I
own, without asking me each time" (on by default; until 2026-12-04 "Tell a
world what I bought from it"). Then `have` says `none`, and `buy` asks before
it shows a receipt. On, `buy` of something held, wherever it was bought, hands
the receipt over with no window.

An account that has never bought anything in this browser has nothing
looked up at sign-in, so sign-in is no slower for it. The cost: a receipt
bought on another device is not handed over until this browser has seen
it, which a `buy` or opening Purchases does.

## PY7. What signs, and where

- **Kind 27235** (the buyer's permission note, NIP-98) stays on the never
  list for every site and application. One worker action signs it:
  `unlockAuth`, for one address, method and body, with a fresh nonce, and
  only for a service on BitLogin's list.
- `unlockAuth`, the receipts, a listing lookup and a tip's profile lookup
  are refused unless the page is at one of BitLogin's own sign-in
  addresses. A copy of the widget hosted by an application can't use them.
- None is on the list a handed-over session may ask, so no embedded
  signer can.
- The worker reaches only relays. The page makes every call to the selling
  service and to a lightning address. Only `/connect/` and
  `/connect/panel/` may reach an `https:` address.

## PY8. In the panel

- `mode: "library"` opens Purchases: what was bought, where, until when,
  and whether the service says it was taken back.
- The account page has a "Purchases" door beside Files and the wallet.
- The wallet has the limit.

## PY9. Not built, and not tried

- **Not tried against BitUnlock.** Its sandbox pays with a control call
  and not with Lightning, so a wallet can't pay it. See PY10.
- **No real money**, and no real lightning address.
- **Shares** are built and switched off (PY14).
- **A token locked to a recipient's key**, paying from a wallet
  connection, a visitor's own issuers, refunds in the interface.
- **The floor's screen** is not in a browser test: the rule is tested, the
  words that say it are not.
- **LUD-06's check of the invoice's description** against the address's
  metadata is not made. The amount is checked, which is what stops an
  overcharge. Left so on purpose (2026-12-09): the invoice comes from the same
  host as the metadata, so a host that would swap the invoice can make its
  hash match too; the check would catch only a careless server, and would
  refuse real addresses that hash the description another way (with the
  comment in it, for one).

## PY10. Trying it

- `packages/widget/src/pay/vectors/` holds BitUnlock's published test
  vectors for a product listing and a receipt's words, fetched unchanged
  from `https://api.bitunlock.network/test-vectors/` on 2026-11-21, and
  `vectors.test.ts` reads both with the code that ships. Its payment-plan
  and delivery vectors were not served there that day, so they are not
  tested against.
- `packages/widget/src/pay/mockUnlock.ts` is a selling service for tests:
  BitUnlock's buyer-side API with real signatures, its permission notes
  checked as the real service checks them, and a lightning address. Tests
  only.
- A local copy of BitLogin is told of a local service on its own pages:
  `<html data-unlock-service="http://127.0.0.1:<port>|<its key>">` on
  `/connect/`, `/connect/panel/` and `/signer/`. The real address ignores
  it. The application client takes the same as `localUnlockService`.

## PY11. Where buying is open, and a purchase that stops half way

**An order whose every part is paid is always finished, whatever its listing
says by now** (2026-12-22, `pay/collect.ts`). Only paying needs a listing: the
order is read from its service alone, and nothing on that path has a wallet, a
price or an invoice. Purchases collects it by itself, once each time the page
is loaded, where the order's own `deliveryMode` and the seller's signed
listing (`br:delivery-mode`) both say `static`. Where a provider would start
work, or either is missing, or the two differ, it takes a press, and the page
says first that work starts. Relays that are silent count as no listing: it is
looked for again on the next page load, and the question to the person waits
for it 2.5 seconds at most. Whatever the service answers short of a receipt,
the order is kept.

**A purchase that can't be opened any more** (2026-12-28, `pay/closed.ts`, `worker/closedStore.ts`). The selling service
may say of an order that it is closed: by whom, when and, where it closed it itself, why. That is said in the window and
under Purchases, with its order number and what was paid of it, and kept sealed with the account, so that it stands on
every device and with no answer from the service. The name its record has on relays is made with a secret of the account
and says nothing of what is inside. An order that is closed is let go only once it is kept as closed.
The service's newest answer always takes its place, both ways: given back, the purchase is held as before. A closed one is
not handed to a site, and no payment is begun for it. A world is told what it is told of anything not sold there now, and
never that it was once bought. Every field may be missing: a service that says nothing of it is read as before.

**A sale its seller has stopped** (2026-12-28). A signed listing marked `archived` or `deleted` is read only to finish an
order with money in it, at the price that order was begun at. `quote` refuses it, so nothing new is begun. In VR it is
finished on BitLogin's own page. An order that can't be finished is let go only where the wallet knows that nothing was
sent for it.

**`buy` is open at every address BitLogin signs in at** (bitlogin.network,
login.bitportal.network, the test address) **and on a local copy**
(`BUYING_OPEN_AT` in `embedded/permissions.ts`), on the owner's word of
2026-12-16: "yes please. We need to start testing all this for real". At
any other address a site that sends `buy` gets no answer, as for a request
the signer doesn't know, and `client.buy` returns null.

It was held at bitlogin.network from 2026-11-21 until a purchase had been
tried end to end against BitUnlock's sandbox. That was done on 2026-12-16:
- BitUnlock's own sandbox, run locally with pretend sats.
- A throwaway seller made a tenant and a product named "bitlogin test pass"
  (with a space), 1,000 sats for 30 days.
- A throwaway buyer bought it with BitLogin's purchase code (`pay/unlock.ts`):
  session, quote (990 to the seller, 10 to BitUnlock), each part settled
  (the fee first), unlock.
- The receipt was signed by the service's key, read as belonging to the
  spaced listing, and ran 30 days. The delivery opened, the status answered
  200, and the buyer's receipts listed it as active.
- The real service's key doesn't believe that receipt.

**Two invoices, and the second fails.** BitUnlock's fee comes out of the
price as a second invoice (490 and 10 at 500 sats). The person is shown
one total and presses once. The parts are paid one after the other, and
the service is asked after each before the next. If a part is paid and a
later one is not:

- the page says how much went, that the rest didn't, that there is no
  receipt yet, and that what was paid can't be taken back from here;
- the site hears `refused`;
- the order stays with BitUnlock as part paid. The next `buy` for the same
  listing takes that order up again, after asking the service to look
  again (a part whose invoice ran out unpaid is given a new one), and pays
  only what is left. Nothing is charged twice.

**Paid in full, and no receipt.** If every part is settled and the service
doesn't unlock (a 503, say), the page says it is paid, that nothing more
is owed, and to try again later. The order is kept and shown as not
finished. It is never forgotten, and never paid for again.

**Before `buy` opens at bitlogin.network** (the coordinator, 2026-11-21):
a purchase tried end to end on the buy screen against BitUnlock's sandbox;
BitUnlock's fix for listings with a space in their name deployed live
(until then such a listing can be paid for there and never unlocked); and
the owner's word.

What BitLogin can't do: get back what went to the seller if the purchase
is never finished. That is the seller's to refund, or BitUnlock's to
settle.

**Kept before paying, and paid in an order that strands the least** (the
coordinator's answer for the owner, 2026-11-21, from how BitUnlock treats
a half-paid order):

- The order's id and the key its quote was asked with are kept with the
  account before the first payment: in the browser first, then in the
  sealed settings record (PY5). If that can't be written, nothing is paid.
- The smallest part is paid first and the seller's last, so a payment
  that stops half way strands the fee and not the price.
- An order is found again by the id that was kept, in whatever state short
  of finished, and asked about again: what was paid is counted, and a part
  whose invoice ran out unpaid is given a new one. Never a second order
  for a listing that has one open.
- One begun elsewhere (BitUnlock's own checkout, another device) is found
  by asking the service (`openOrder`, BitUnlock 2b3a862) and taken up if
  money went into it. Where the service can't be asked, that is said and
  nothing is quoted: a failed question is never "there is none"
  (2026-12-21). Going back: from this version on, BitLogin sells nothing
  through a BitUnlock older than 2b3a862, which doesn't send `openOrder`.
  Roll BitLogin back first, then BitUnlock.
- Purchases shows it under "Not finished", with one press to finish it.
  Nothing is shown as bought until every part is settled, the order is
  unlocked, and the receipt passes its check.
- If the seller withdrew the listing meanwhile, the page says it can't be
  finished and that what was paid went to the seller or the service.

## PY12. A test service with pretend sats

BitUnlock's sandbox signs real receipts over pretend money. It is tried
**only on a local copy of BitLogin** (owner's decision 30 allows beta too,
once the sandbox has an address; it is not built for beta yet):

- It is named on the local copy's own pages, as in PY10, and may be an
  `https:` address on this machine or a private network. Its key is
  believed there and nowhere else.
- Its signed policy says `paymentAdapters: ["mock"]`. Then the page opens
  a session of its own (`POST /sandbox/v1/sessions`), sends
  `X-BitUnlock-Sandbox-Session` with every buyer call, shows "pretend
  sats: a test service", and settles each part with
  `POST /sandbox/v1/payments/<hash>/settle` in place of a wallet.
- A local copy is one served from this machine or a private network
  address, over http or https. Its pages may also name a test relay where
  test listings are kept, `<html data-listing-relays="wss://…">` on
  `/connect/` and `/connect/panel/`, so that none is put on a public relay.
  The real address reads neither attribute.
- Anywhere a test service is not being tried, a `bitunlock-mock:` request
  fails the plan check and never reaches a wallet. A test service's plan
  with a Lightning part in it is refused too.
- **Tried against BitUnlock's own sandbox on 2026-11-21**, on the owner's
  machine, with the code that ships and a throwaway key: the signed
  policy, a listing with a space in its name read from a test relay, a
  quote, the same order for the same key, the fee part settled and the
  order taken up again by its id, the seller's part alone then paid, the
  unlock, a receipt that passes with the sandbox's key and is refused
  without it, a renewal that runs on, and the service's list of both
  receipts. All passed. **The buy screen was then tried against it too**, in a
  real browser, in BitLogin's own test with a throwaway passkey account
  and mock relays: a world asked `buy`, the panel showed 500 sats as 490
  to the seller and 10 to the service, "pretend sats: a test service", a
  press settled both, and the world was handed `bought` with the sandbox's
  receipt, then `have`. That run is opt-in (`BITLOGIN_SANDBOX`,
  `BITLOGIN_SANDBOX_RELAY`, `BITLOGIN_SANDBOX_LISTING` in the panel test),
  since it needs the sandbox running. Not tried: a world built on the
  NSWP kit doing the asking.

## PY13. Not waiting on the slowest relay

BitLogin's account flows wait for every relay, or the whole timeout,
because for them the newest record matters more than a second. Tried in a
real world on 2026-11-21, that made the buy screen take most of a minute
to appear: one relay that never answers cost the whole timeout on every
question, and the worker answers one question at a time.

The paying screens ask relays another way (`worker/quickRelays.ts`): a
question is finished when every relay has answered, or a moment (0.7 s)
after two have. Sending is the same. Fewer than two answering still waits
the whole time, so nothing is ever called "none" out of impatience. What a
slow relay held and was not waited for is found next time, and what it did
not take is sent again then, as the receipts and settings stores already
do. This covers a tip's profile lookup, a listing, the receipts and the
settings. Nothing about signing in, or the account's own records, changes.

## PY14. A price shared between several people (built, and switched off)

Asked for by the owner on 2026-11-21: "build and test adjustable splits
and leave it disabled for now." The rule is NSWP's (`protocol/10-identity.md`,
"Shares"); `pay/shares.ts` is NSWP's own `packages/core/src/shares.ts`,
the same code line for line, run against NSWP's own vectors
(`pay/vectors/shares.json`), both taken unchanged at NSWP 6a472b3a
(2026-12-14; last changed there 2026-12-03). That is the same file the kit
and BitUnlock are run against, BitUnlock's own maker's note among its
cases. Change the rule there, and take it again here.

**Where it is open:** on a local copy only (`SHARES_OPEN_AT`, empty). On
beta and at bitlogin.network a listing carrying any `nswp:share` tag is
not shown for sale at all.

**The rule.** A listing carries one `["nswp:share", <a key, or the word
client or place>, <parts in 10000>, <a word>]` for each person its price is
divided between: four at most, nobody twice, the seller among them, adding
up to exactly 10000. Each person but the listing's author gets their parts,
rounded down. The author gets what is left, rounding included. The author is
whoever signed the listing: the seller, on every listing sold by its own
author, and the maker, where a platform sells a maker's own note
(`nswp:platform`). The service's fee comes out of the seller's part only. No
part under 10 sats. `client` is whichever client brought the buyer; `place`
is the world the buyer stood in (a shop), where the selling service says it
may be paid: never the buyer, the seller or the author. A share that isn't
paid is the author's.

**The client** is the page showing BitLogin's panel, and nothing else: the
key in that page's own `/.well-known/nswp.json` `share`. In BitLogin's own
window there is none, and a world is never asked. With no client, or where
the client is the seller, that share is the seller's. It is decided before
the first quote, named to the service as `clientPubkey`, and kept with the
order.

**What the screen shows:** every share before anything is paid: the
seller's word for it, the name in that person's own profile with their key
shortened beside it, and its amount. One total, one press.

**What is checked.** BitLogin divides the price itself and holds the
service's plan to it. The right plans are the divisions with the client
paid or not (the service pays only a key registered with it to be paid,
which BitLogin can't know of the client), and with the place paid or not.
The place is a key only the service names, so a key the plan pays that the
listing doesn't name is tried as the place, and the rule says whether it
may be.
Any other is refused before a word of it is shown: an amount the seller
didn't write, a share left out or added, or one labelled for a key the
seller didn't name. The service's fee is the one part taken from the plan,
and it is held to the service's signed policy.

**What that does not prove:** that an invoice really pays the key it is
labelled for. An invoice doesn't say whose it is. That rests on the
service being one BitLogin pins, as the seller's own part always has.

**Paid** the service's part first, then the shares smallest first (two of
a size by key), the seller's last. Each part costs its own routing reserve
at the mint, so a ten-sat share costs about a fifth of itself to send.

**Tried:** the rule against all of NSWP's vectors; the plan check against
a pretend service that answers honestly, and dishonestly four ways; and a
shared purchase in a real browser in BitLogin's own test, with a named
maker and a client. **Tried against BitUnlock's own sandbox on
2026-11-21**, once it sold shared listings: a 2,100-sat listing shared
8500 / 1000 / 500 with a client. With the registered client named the plan
was seller 1,764, the service 21, client 105, maker 210, paid in the order
21, 105, 210, 1,764; with no client, or one never registered there, seller
1,869, the service 21, maker 210. Both were held to the listing and to the
service's signed fee, and the first, held to a division that names no
client, was refused. Then the same purchase on the buy screen in a real
browser, the client named by the page showing the panel. All passed.

## PY15. Buying inside the seller's page, with no window (2026-12-17)

The owner, asked whether relay.bitblocks.network may show BitLogin's buy panel in a frame, "the same risk you
accepted for worlds": "yes please".

```js
if (typeof client.buy === "function" && client.panelHosts?.includes(location.origin)) {
  const r = await client.buy("30078:<seller>:<name>", { panel: element });
}
```

- **The panel:** `element` is any element of the page, a shadow root's too. BitLogin adds its own frame of
  `/connect/panel/` to it, says hello in "ask" mode for the page's own origin, sizes it as the panel asks, and
  removes it when the purchase ends or the panel closes.
  - The frame carries `allow="publickey-credentials-get; storage-access"`. Signing in, or "Keep me signed in
    here", happens inside it.
- **The result:** the receipt, or null, exactly as `buy` without a panel.
- **Where:** only the pages in `PANEL_BUY_HOSTS` (`embedded/panel.ts`), named one by one on the owner's word:
  https://relay.bitblocks.network. They are let into the panel's `frame-ancestors`, and into "ask" mode only:
  never the account, the wallet, files or switching. Anywhere else, `buy` opens BitLogin's window as before.
- **The amount is never the page's.** It names a listing. BitLogin reads the listing, asks the service for the
  price, shows the seller, each part and the total, pays every part at one press, and checks the receipt.
  (BitUnlock's checkout asked for "pay this invoice" and took this instead, 2026-12-17.)
- **The cost (owner-approved):** a page hosting the panel can cover it or slide it under a press. The guards are:
  - a press in the panel's first 0.9 s is ignored;
  - the total is shown before Pay;
  - the spend limit.

## PY16. Paid, and no receipt the page can be given (2026-12-17)

BitUnlock's end-to-end run found a page told "null" after the buyer had paid. Its checkout then said "BitLogin didn't
finish the payment", and the buyer could pay again. `buy` now never answers null once money moved:

- `{ status: "bought", receipt, delivery? }`: bought, with a receipt checked to be a known service's, for this
  listing and this account.
- `{ status: "paid-unconfirmed", order? }`: money went and there is no receipt to hand over. Part was paid, or all of
  it with the service not unlocking yet (a 503), or a receipt didn't check out in the page's client. Tell the person
  it's paid and not to pay again. It is finished from Purchases on BitLogin, or by asking again, and is never charged
  twice. `order` is the service's order id, where BitLogin's page had it.
- `{ status: "unknown", order? }`, only to a page that passes `unknown: true`: whether anything was paid isn't known (the
  mint didn't answer, or BitLogin's page was put away while it paid). Say that, that they shouldn't pay again now, and
  that Purchases on BitLogin shows how it ended. A page that doesn't pass it is told "paid-unconfirmed", as before.
- `null`: not confirmed. The person said no, closed it, or was never asked, or nobody could say how it ended. Where
  `options.why` is told "declined" or "slow" (asked too often, so nobody was asked) first, nothing was paid, and only then is that certain. Otherwise look before you ask
  again. With `panel` it is told too.

The signer answers `{ t: "unconfirmed", id, order?, unsure? }`, from BitLogin's page's answer
`unconfirmed: { order, paidSats, unsure? }` (`unsure: true` is "unknown"),
or where the page said bought and the receipt didn't check out there.

**A local service, for a page's own client.** A local copy of BitLogin names a local service on its pages
(`data-unlock-service`, above). The page's client checks receipts again, so give it the same:
`createBitLoginClient({ at, permissions, localUnlockService: "http://localhost:4317|<its key>" })`. Only on a local
page with a local BitLogin; the real address ignores it.

## PY17. What for, how much, to whom and from whom, always in sight (2026-12-23)

The question about a purchase ends in a foot that stays at the bottom of the frame while the rest scrolls behind it: the
sum that leaves the wallet now, with the most that routing may add, the item's title as the seller wrote it, who gets it, who pays, and "Don't pay" beside "Pay".

- **A purchase begun before** shows what is left of it as the sum, and beside it the whole price and what was paid
  already. With every part paid it says "Paid already", no sum, and "Not now" in place of "Don't pay".
- **Who pays** is the account as BitLogin itself knows it: picture, name and shortened key. Never a site's word for it.
  With no name, the key stands alone.
- The same sum is the first row of the list of parts too, "You pay". A page that gives BitLogin's frame its full height has the
  foot far below, and the sum is seen as the question opens all the same.
- While something is still behind the foot, it fades there under an arrow.
- Pay does nothing unless the sum with its fees, the item, the seller and the payer are whole in the frame at that press. In a frame too short
  for the foot, the foot doesn't stay, and Pay says to make the window larger.
- **For a page that shows the panel (PY15):** a `max-height` on BitLogin's frame is enough. Give it at least 200 px. The
  panel goes on asking for the height of all its content.

## PY18. Too few sats: "Add sats" knows what is missing (2026-12-24)

- **Where the wallet holds too little, the question says how much is missing** and offers "Add sats" in place of Pay. The
  site isn't answered meanwhile, and waits as long as for any question: about five minutes.
- **The wallet opens on "Add sats" with that sum filled in:** the parts still to be paid, the most their routing can cost,
  and what the mint takes for itself (NUT-02), less what that mint holds free. It is worked out there from the mint's own
  answer, and again for another mint where one is chosen. The person may change it. What is left over stays theirs.
- **With no wallet yet** a mint is chosen first. Until then nobody knows what sending costs, so the question names the price
  and "a little more for fees", and no sum. The exact one is filled in once the mint is chosen. Where a mint doesn't
  answer, the wallet guesses rather too much, and says "about".
- **It stays one order.** The seller sees every order that was ever quoted, so on the way back the service is asked for the
  same one again. An invoice that ran out meanwhile is replaced on it. Only where that can't be done, or the seller asks another price by then, is a new one made.
  Where the price or the fees went up, or the seller changed the price, the question says both sums; otherwise nothing.
- **Once the sats have arrived, the purchase comes back by itself,** read afresh: the plan, the mint's quotes and what is
  held. Nothing is paid without the press on Pay. The wallet's way back says "Back to what you're buying".
- **Pay is offered only while the site waits.** A payment may begin until four and a half minutes after the site asked.
  The site's frame tells BitLogin's window that moment (`payBy`). From then on Pay goes away, with no press: "The site has
  stopped waiting, so nothing was paid just now. Go back to it and press Buy again." Back from the wallet too late, the
  words are "Your sats are here. …", and the seller is asked for nothing.
- **Only the mint that pays is counted.** Every part is paid from one mint, so sats at another can't be used for it.
- Something bought elsewhere is found through its service with no name. Purchases reads it from the seller's own signed
  listing, withdrawn or not, and keeps it with the receipt.
- The sum is `whatIsMissing` in `packages/widget/src/pay/missing.ts`.
- **On a phone, "Open a wallet app"** stands above "Copy invoice": an ordinary `lightning:` link, for a wallet on the same phone.
  Not on a computer and not in a headset.
