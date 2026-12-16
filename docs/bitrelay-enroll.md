# The BitLogin allowance on BitRelay

BitRelay, BitBlocks' relay, gives a key enrolled through BitLogin 10 MB of saved records and 100 new records a day,
instead of the Public 2 MB and 20. One claim per key, kept for good; claiming again from any device is answered as
already done. BitRelay's side: its `docs/bitlogin-integration.md` and `docs/api.md`.

## Where it is offered

- **On BitLogin's own account page only:** top-level, at one of BitLogin's addresses (`SIGN_IN_ADDRESSES`), for a
  BitLogin account. Never in a frame, a world, a site's copy of the widget, a signer-only session, or an extension
  or remote-signer sign-in. The worker's `bitrelayCall` and `bitrelayMemory` refuse anything else, whatever the page asks.
- **A local copy** (development, the e2e) never asks the real BitRelay. It asks only where a test has put a
  stand-in for it, with `window.bitloginBitrelayStandIn = true`.
- **Who:**
  - A new account, whose key the phrase rebuilds, claims as `setup: "new"`.
  - Any other account claims as `setup: "imported"`: an imported key, or one from before phrase-derived keys. It is
    asked, in the claim itself, to confirm that its private key is saved somewhere separate.

## From BitRelay's page (the owner, 2026-12-16)

The same claim, pressed from BitRelay's own account page: "Its kinda confusing to only have it in bitlogin". Agreed with
BitRelay's session on 2026-12-16.

- **The ask:** BitRelay's page, signed in through BitLogin, calls `client.claimBitRelay()` from a press. On the wire
  it is `{ t: "bitrelay", id }`, and nothing else is read from it.
- **Only from BitRelay's address:** BitLogin's frame takes it only where the browser says the page embedding it is
  exactly `https://relay.bitblocks.network` (`BITRELAY`). Anywhere else it is refused, with no reason. A guest is
  refused (`guest`); two asks a minute and ten an hour at most (`slow`); never in VR way.
- **The press is on BitLogin's page:** its window, or BitPortal's panel, as for any ask. It shows who is signed in,
  BitRelay's disclosure exactly as `POST /v1/enrollment/challenge` gives it, the allowance in words, and for an
  imported key the "private key saved somewhere separate" box. Then "Claim it" and "Not now". The challenge and the
  claim are made there by BitLogin's worker, with its own proofs, exactly as on the account page (below), and the
  device's memory of the claim is the same.
- **BitRelay's page hears only how it went:**
  - `{ result: "claimed" | "enrolled", plan? }`;
  - `{ result: "later", retryAfter }`: the yes is kept, as below;
  - `{ refused: "guest" | "no" | "slow" | "unavailable" | "clock" }`.

  It never receives a proof, the challenge or the disclosure.
- **Nothing new in BitLogin's content rules:** the frame and the page call nothing new, and the worker reaches BitRelay
  already.
- **Kept apart:** BitRelay's page may itself have a kind 27235 signed through `sign`, for its own origin only
  (`allowedWebProof`), to open its own session. That proof names BitRelay's own address, so it can't be used elsewhere.
  The claim doesn't go that way, so that the disclosure, the confirmation, and new versus imported stay with BitLogin.

## What happens

1. **The account page is shown.** BitLogin asks `GET /v1/me/usage`, which creates nothing.
   - **Enrolled:** nothing is shown, and this device asks nothing again for that account.
   - **Not enrolled:** a one-time notice offers it, with "Not now". A lasting "Claim 10 MB on BitRelay" row stays
     among the account's actions until it is claimed.
   - **BitRelay offline or refusing:** nothing is shown, and the account is unaffected.
2. **"See what it means".** BitLogin asks `POST /v1/enrollment/challenge` and shows BitRelay's disclosure exactly as
   given, with the allowance in words. Closing it registers nothing.
3. **"Claim it".** BitLogin sends `POST /v1/enrollment/claim` with `{challenge, setup}`.
   - **Done, or already done:** it says so, and this device asks nothing again.
   - **"Try later" (429, its daily caps):** the yes is kept. On a visit after `Retry-After`, a new challenge is
     claimed under the same policy, with no second disclosure. If BitRelay's policy has changed, its disclosure is
     shown again.
   - **No answer:** the same claim is sent once more, which is safe.
   - **A stale challenge:** a new one is asked for.
   - **A wrong device clock:** it says so.

Every call is made by the worker, to BitRelay's pinned address only, never by the page. Each carries a NIP-98 proof
(kind 27235), signed by the everyday key. The proof gives:
- `u`: exactly `https://relay.bitblocks.network` plus the path;
- `method`;
- `payload`: the hex SHA-256 of the exact body, on a POST;
- `nonce`: a fresh value.

The worker signs a proof, and makes a call, for those three calls only, with only the bodies above. BitRelay's address is pinned, and
its staging address is in no build.

## What this device keeps

`bitrelay-enroll:<pubkey>` in the worker's store, beside its session, records three things:
- that the account is enrolled;
- that the one-time offer was shown;
- a kept yes, with its policy and the time after which it is claimed.

BitRelay is the record across devices: another device learns from `/v1/me/usage`. Nothing is written to the
account's capsule.

## The security policy (the owner, 2026-12-16: "yes A")

The worker that makes the calls is served under vercel.json's general rule, as every worker is, and takes that rule's
policy. So the general rule's `connect-src` names BitRelay's one origin, `https://relay.bitblocks.network`, and nothing
else: no wildcard, no other host, and no `wss:` beyond what it had (the claim's calls are https only).
securityPolicy.test.ts holds it to exactly that origin, the same as `BITRELAY` in bitrelayEnroll.ts, and keeps
/headset/ and /device/ at `'self' wss:`.

The worker says the same in its code: its `fetch` guard (embedded/vrWay.ts `guardWorkerFetch`) reaches BitLogin's own
address and, over https, only the origins the worker names, which is `BITRELAY` alone. The claim's fetch refuses
redirects. vrWay.test.ts checks the guard lets BitRelay's exact origin through and refuses lookalikes (another port,
a subdomain, a longer host).
