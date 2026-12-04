# What you bought goes with you

**Status:** built, 2026-12-04, as designed with the orchestrator's answers and BitUnlock's (PR "What you bought goes with you"). One part found in building: in VR a frame can't read the person's switch, which is kept on BitLogin's own page, so VR hands over only a receipt BitLogin's page already gave that frame. The page gives none where the switch is off. It was asked for by the orchestrator, from the owner's
answer on NSWP's list of what BitLogin narrowed for privacy (`docs/plans/narrowed-for-privacy.md`, "Take your
picks"): "the world a visitor is in told what they own from elsewhere". His words on how to choose bind it: "Try to
think about the user experience. Not just close it down to the most narrow possible option."

The first half, VR, is built (PR "In VR, what you bought elsewhere is shown to a world": `VR_SHOWS_BOUGHT_ELSEWHERE`
on). This note is the second half: outside VR. Read against `docs/paying.md` (PY6, `have`), BitUnlock's
`docs/STREAMING_SUBSCRIPTION_ACCESS_PROFILE.md` and `src/sdk/entitlement-verify.ts`.

## Today

- **`have {listing}`** is answered by the site's signer, with no question and no network, from receipts BitLogin's
  page handed it. These are receipts for **that site's own listings** only: sold by a key in the site's
  `/.well-known/nswp.json` `publishers`, or bought through that site. "A site is never told what was bought
  elsewhere" (PY6, the owner's say, 2026-11-21).
- **Bought elsewhere:** `have` says `none`. A `buy` of it then asks on BitLogin's own page whether to show the world
  the receipt ("show this world?"). That is one window, one press, per item, per world.
- **The switch** under Purchases: "Tell a world what I bought from it, without asking me each time". It is on by
  default. Off, `have` says `none` even for the site's own, and `buy` asks before showing.

## Proposed

1. **`have` is answered for any listing the visitor holds a good receipt for, whoever sold it and wherever it was
   bought.** For one listing it is the same answer as today: `{t:"receipt", receipt}` or `{t:"none"}`, with no
   question and no network. A world names what it asks about. It may name several in one ask (see the answers
   below), and gets back the receipts it holds among those, and nothing about any other.
2. **What BitLogin's page hands a site's signer** becomes every good receipt of this account, not only the site's
   own. It is handed at the same moments: sign-in, after a purchase, and when BitLogin's page is shown for a signed-in
   site. It is kept beside the grant as now, and held in memory for a one-visit site.
3. **The switch** becomes "Tell worlds what I own, without asking me each time", still on by default. Off means what
   it means today, widened: `have` says `none`, and `buy` asks on BitLogin's page before showing any receipt, the
   site's own included.
4. **`buy` of something held elsewhere** then needs no window when the switch is on. It answers
   `{t:"bought", receipt}` at once, as for the site's own. With the switch off, it is today's "show this world?".
5. **Unchanged:** nothing is bought without a press on BitLogin's page or, in VR, the world's own confirm within the
   limits. No key is handed over. A receipt is believed only as far as a known service's signature, this account as
   buyer, and its term go. Whether a receipt was taken back stays the selling service's to say.

### What a world can do with a receipt it is given

BitUnlock's model is **buyer-presented proof**. A relying party "validates the buyer's authenticated pubkey" and
then "verifies one or more buyer-presented entitlement receipts". So a receipt alone opens nothing for anyone else:
a world that keeps a copy can't use it as the visitor, nor hand it to another key. What it does learn is that this
key holds that item, from that seller, since that date. That is the privacy the owner chose to give up here.

**What the world must do before it believes one** (BitUnlock, 2026-12-04, from its routes at main `7887310` and
later). BitUnlock's SDK (`verifyEntitlement`, `verifyAnyEntitlement`, `readProof`) checks the service's signature,
the kind, the `d` tag, the product, the term and revocation. It compares the receipt's holder with an
`expectedBuyerPubkey` **that the caller passes in**. Nothing in it proves that whoever presents the receipt controls
that key. So a world must first know who its visitor is: from BitLogin's signer, which tells it the visitor's key
only after their Allow, or from a challenge signed by that key (NIP-98, NIP-42). It then passes that key as
`expectedBuyerPubkey`. A world that takes the key from the receipt itself, or from anything its visitor merely
claims, has made the receipt a bearer token on its own side. BitLogin hands a receipt only to a world's signer frame
for the account signed in there, so the key the world already holds from `state` is the one to check against.

What a world can check without asking anyone: the service's signature, the holder, the product (or, in the second
form, the thing, its maker and the platform's terms), a term's end, and `claimEpoch`. What needs a live call:
revocation, through BitUnlock's public `GET /entitlements/:fulfillmentId/status` (it answers only
`{fulfillmentId, revokedAt}`, or 404), or the signed list of cancelled receipts once that is on.

BitUnlock also says it "must not expose a general public query of the form 'does pubkey P own product X?'". This
design keeps to that. The service is never asked by a world. The visitor's own BitLogin answers the world it is in,
for a listing that world names.

## The orchestrator's answers (2026-12-04, rule 11)

1. **Any listing a world names, one or several in one ask.** `have` takes a list of listings, so a shop marking
   what is already owned, or a world checking the three things it honours, gets one answer, not a flicker of many.
   Never the whole list: a world can only show or honour what it knows, and things a visitor carries as items are
   already in their bag for any world to draw.
2. **No cap and no notice outside VR.** Once this is built, showing what you own is the same in a headset as on a
   screen: the silent `have` answers in VR too. So VR's `confirm {what:"have"}`, the phone notice and the 5 a day
   for showing a receipt from elsewhere come out with it. The owner's rule is that nothing a flat screen does is
   capped in VR. The limits on **buying** in VR are money, and stay exactly as they are. Until then,
   `VR_SHOWS_BOUGHT_ELSEWHERE` on, with its confirm, notice and 5 a day, is the interim.
3. **The switch stays on by default,** renamed "Tell worlds what I own, without asking me each time".

**Conditions before building,** both met or to be met in the build:
- BitUnlock's answers (below). A receipt is never bearer proof, and no field is a secret at the service, so worlds
  are handed the receipt as it is, with nothing left out.
- A test that a world can't learn of a listing it didn't name, in one ask or several.

## BitUnlock's answers (2026-12-04)

1. **A receipt is never bearer proof at BitUnlock.** No route grants anything for a receipt in a body or a query. The
   one that hands a receipt's proof back (`GET /v1/entitlements/:fulfillmentId/proof`) checks NIP-98 and answers
   404 unless the signer holds the receipt. The relying party's side is the line above: it must check who presents
   the receipt.
2. **Nothing in a receipt is a secret at the service.** Every `/v1` route that takes an order or fulfillment id checks
   NIP-98 first, and limits the lookup to the signer as buyer or seller, or to the super admin. An id alone gets no
   fulfillment, unlock, claim or refund (BitUnlock has no refunds). The one public route that takes an id is the
   revocation status above, and all it says is whether the receipt exists and whether it was revoked. BitUnlock never
   publishes receipts. So a visitor showing a receipt to a world loses nothing at the service, and no field needs
   leaving out.

## Built when

After the orchestrator's answers. BitUnlock's are in. The tests would be:
- a world's `have` for a listing bought at another site, switch on: the receipt;
- the same with the switch off: `none`, and `buy` asks;
- a receipt for another account, an expired one, or one from an unknown service: `none`;
- a world can't get one for a listing it didn't name.
