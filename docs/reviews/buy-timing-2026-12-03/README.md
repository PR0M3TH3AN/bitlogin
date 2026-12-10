# One purchase, timed step by step (2026-12-03)

Stage 1's "measure first", asked by the orchestrator on 2026-12-03 for the selling design
(NSWP `docs/plans/selling-in-its-final-form.md`, section 13). Run on `main` at d086234.

## What was run

- BitLogin's own library code, called in the order the buy screen calls it (`demo/public/assets/shop-ui.js` →
  `pay/unlock.ts`, `pay/listing.ts`, `ecash/wallet.ts`). Not in a browser: the page's own drawing is not in it.
- **testnut.cashu.space** (cdk), its fake sats only, as agreed for runs. A throwaway key.
- **BitLogin's stand-in for BitUnlock's buyer API** (`pay/mockUnlock.ts`), on this machine. Not BitUnlock's own
  sandbox: that settles by a control call and has no melt, so it can't time what matters.
- **Three stand-in relays** held in memory (`MockRelay`), so relay reads and writes cost a loopback round trip.
- A 600-sat listing, so two parts: the service's 6 and the seller's 594, each paid by a melt.
- **The seller's invoices are made locally** (valid BOLT11, signed by a throwaway node key, never routed), and the
  test mint's fake Lightning "pays" them. The test mint's own invoices can't stand in: it pays each of them itself
  within a moment, so a melt to one finds it already paid. The service counts a part as settled when the buyer's mint
  says it paid it.

The script is `buy-timing.test.ts.txt` (kept as `.txt` so no test run picks it up); the outputs are
`output-purchases.json` and `output-raw-mint.json`. Nothing printed holds a key, a secret or a proof.

## Ten purchases (ms)

| Step | Middle | Worst | Best |
|---|---:|---:|---:|
| 1. Receipts kept, from relays | 3 | 6 | 2 |
| 2. The service's policy | 6 | 8 | 5 |
| 3. The listing, from relays | 6 | 11 | 5 |
| 4. The service's receipts for this buyer | 14 | 19 | 7 |
| 5. The wallet opened | 747 | 1,061 | 364 |
| 6. An unfinished order looked for | 6 | 11 | 6 |
| 7. The quote | 7 | 14 | 6 |
| 8. The mint's quote for each part (2) | 307 | 432 | 287 |
| 9. Each part paid: both melts | 6,369 | 6,623 | 5,991 |
| 10. Waiting for each part to be seen settled | 11 | 18 | 10 |
| 11. The unlock and delivery | 15 | 18 | 14 |
| 12. The receipt kept, to relays | 7 | 9 | 6 |
| **Total** | **7,453** | **7,964** | **6,878** |

## The test mint's own steps, apart from the wallet (six calls, ms)

| Call | Range |
|---|---|
| A melt quote | 139 to 191 |
| A swap to the amount | about 300 (where one was needed) |
| A melt | 2,879 to 2,933 |
| A state check (one round trip) | 137 to 151 |

The melt takes about 2.9 s every time: the test mint's pretend Lightning payment has a fixed delay. **No real
Lightning payment's time is measured here.**

## What it says

1. **Over 85% of a purchase is the melts,** paid one after another.
2. **The wallet's opening is next, and it grew with every purchase:** 364 ms at the first, 1,061 ms at the tenth. It
   asks the mint about every token record it holds, and every purchase adds records. A finding to fix whatever the
   money rail is.
3. **Everything else came to under 70 ms,** but the relays and the service were on this machine. Real relays cost
   hundreds of ms a read (`docs/paying.md` PY13), and the real service its own round trips. Not measured.

**A same-mint ecash sale, as arithmetic from these numbers:** take away the two mint quotes (about 0.31 s) and both
melts (about 6.37 s); add one swap making both parts' locked outputs (about 0.30 s) and the service checking them at
the mint (one round trip, about 0.14 s). From about 7.45 s to about 1.2 s, of which 0.75 s is the wallet's opening,
which can be done before the press. With it done: about 0.5 s, plus real relay and service round trips.

## Run again, 2026-12-09, after the opening's fix

The same script, unchanged, on `beta` at e968026: one question per mint for all its proofs, mints side by side
(the fix of 2026-12-03, LT0's first part). testnut, a throwaway key, the stand-in service and relays, as before.
The output is `output-purchases-rerun-2026-12-09.json`.

| Step | Middle | Worst | Best |
|---|---:|---:|---:|
| 5. The wallet opened | 406 (was 747) | 558 (was 1,061) | 248 (was 364) |
| **Total** | 8,165 | 8,762 | 7,414 |

The ten openings, in order: 422, 408, 558, 404, 486, 498, 270, 248, 277, 271 ms. **They no longer grow with
purchases:** the tenth is 271 ms, where it was 1,061. The totals are higher than on 2026-12-03 because the test
mint's quotes and melts were slower today (step 8's middle 554 ms, was 307; step 9's 6,822, was 6,369), not
BitLogin's own steps.

What is left of an opening is mostly the mint's keys and the one state check (137 to 151 ms a round trip on
2026-12-03). LT0's second part, asking only about records not checked in a day, would save at most that one round
trip per mint, at the cost of sats spent from another device showing for up to a day. That trade is the owner's
(`docs/locked-tokens.md` LT0).

