# What you bought goes with you

**Status:** design only, 2026-12-04. Nothing here is built. It was asked for by the orchestrator, from the owner's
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

1. **`have {listing}` is answered for any listing the visitor holds a good receipt for, whoever sold it and wherever
   it was bought.** It is the same answer as today: `{t:"receipt", receipt}` or `{t:"none"}`, with no question and
   no network. A world names the listing it asks about, exactly as now.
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

BitUnlock also says it "must not expose a general public query of the form 'does pubkey P own product X?'". This
design keeps to that. The service is never asked by a world. The visitor's own BitLogin answers the world it is in,
for a listing that world names.

## Questions for the orchestrator (new decisions)

1. **Per listing, or the whole list?** A world asks about one listing it names (proposed above). The alternative is
   `owned`, which tells a world everything the visitor holds in one answer. That would let a world show "your things"
   without knowing them beforehand. **My pick: per listing.** A world can only draw, wear or open items it already
   knows how to. The whole list would mostly tell it about other worlds' items it can't use, at a large cost: every
   world learns the visitor's full purchase history. Say if the owner wants `owned`.
2. **A cap outside VR?** VR keeps 5 receipts from elsewhere per world per day, and tells the phone, because there the
   world presses its own confirm. Outside VR, with the switch on, `have` answers silently. **My pick: no cap and no
   notice outside VR**, matching how a world's own receipts are told today. The switch is the visitor's control.
   Should the VR cap of 5 a day stay? It also limits how many receipts one world can collect. I'd keep it, as it
   guards against a world harvesting receipts through presses the visitor can't see.
3. **The switch's default:** stays on (proposed), as today's switch is.

## Questions for BitUnlock

1. Is a receipt (kind 30078, `d` `bitunlock:entitlement:v1:…`, signed by the service) ever accepted as bearer proof anywhere, without the
   buyer's authenticated pubkey? If yes, handing receipts to worlds needs that closed first.
2. Is any receipt content (an order id, a fulfillment id) a secret that lets its holder do anything at the service,
   such as fetch a fulfillment, claim, or take a refund? If so, worlds should be handed a copy with those left out,
   or a separate presentation form.
3. `already_owned` on a quote: unchanged by this, since worlds never ask the service.

## Built when

After the orchestrator's answers and BitUnlock's. The tests would be:
- a world's `have` for a listing bought at another site, switch on: the receipt;
- the same with the switch off: `none`, and `buy` asks;
- a receipt for another account, an expired one, or one from an unknown service: `none`;
- a world can't get one for a listing it didn't name.
