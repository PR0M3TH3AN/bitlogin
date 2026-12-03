# The sandbox's test hat, bought with BitLogin's buyer code (2026-12-03)

Stage 2's trial against BitUnlock's own local sandbox (its main 847296b, at https://192.168.68.84:4312), on branch
`feat/maker-listing`. The test hat is a maker's own note (kind 37303) sold under a test platform: the thing's own note
is the listing (BitUnlock's `docs/PLATFORM_SELLING_SHAPES.md`, sections 3 and 8a).

## What was run

- BitLogin's own `readListing`, `createUnlockClient`, `holdToListing`, `completePurchase` and `readReceipt`, in Node.
- Pretend payments only: the sandbox's mock adapter, settled by its control call. A throwaway buyer key.
- **No relay was asked.** The sandbox's signed policy names public relays; the trial reads the hat's signed note from
  the sandbox's own state file on this machine (`~/.local/state/bitunlock/sandbox-platform.json`, read only), as the
  orchestrator named it.
- **TLS stayed checked.** The sandbox answers with this machine's own development certificate
  (`~/.config/nswp/dev-https/cert.pem`, its fingerprint checked against what the sandbox presented); the trial trusted
  that one certificate (`NODE_EXTRA_CA_CERTS`) and nothing else.

The script is `platformSandbox.trial.test.ts.txt`; what it printed is `platform-steps.jsonl` (no key, no secret).

## What happened

1. The hat read as a listing: seller the platform (`d01115d5…`), author the maker (`f28773c2…`), the note's id, 1,000
   sats, shares platform 800, maker 7200, co-maker 2000.
2. The service's policy: sandbox, fee 1% with a least of 10.
3. The plan, held to the note by `listingCoordinate` and `listingEventId`: platform 70, the service 10, co-maker
   200, maker 720. That is NSWP-10's split with the maker keeping the remainder.
4. Every part settled; unlocked. **The first run stopped here**: the unlock's answer names the service's own handle as
   `productCoordinate`, and BitLogin held it to the hat's. Mended: for a thing's own note the answer is held to the
   order and the buyer, and the receipt to the thing.
5. The receipt: the second form, naming the hat, its holder (the buyer), the maker and the platform. The delivery
   says only which thing: `{"access":true,"thing":"37303:…:sandbox-test-hat"}`.
6. The service's own list of this buyer's receipts names the hat, active.
