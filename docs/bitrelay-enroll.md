# The BitLogin allowance on BitRelay

BitRelay, BitBlocks' relay, gives a key enrolled through BitLogin more free storage: 25 MB for files and
10 MB for what the account signs itself (private messages are counted apart), and more uploads a day. One claim per key, kept for good; claiming again from any device is answered as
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

## What happens

1. **The account page is shown.** BitLogin asks `GET /v1/me/usage`, which creates nothing.
   - **Enrolled:** one line says that the account has it, and this device asks nothing again for that account.
   - **Not enrolled:** a one-time notice offers it, with "Not now". A lasting "Get more storage on BitRelay" row stays
     among the account's actions until it is claimed.
   - **BitRelay offline or refusing:** one line says that it didn't answer, and the account is unaffected.
2. **"See what it means".** BitLogin asks `POST /v1/enrollment/challenge` and shows BitRelay's disclosure exactly as
   given, with the allowance in words. Closing it registers nothing.
3. **"Get more storage".** BitLogin sends `POST /v1/enrollment/claim` with `{challenge, setup}`.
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

## Using it

BitRelay counts the larger room only on a connection signed in as the person (NIP-42). So the worker's kept
connection to BitRelay signs in, and sends the record again, once BitRelay has answered a record of theirs with
"auth-required" (`worker/bitRelayRoom.ts`; `signInAs` in core's `relay.ts`).

- **BitRelay alone,** by its exact address. No other relay's challenge is answered on these connections.
- **Only for a record the person's own key signed,** and with that key as it is at that moment: after another account
  has signed in, a save still under way for the one before is not signed in for.
- **Never** for a guest, for a headset's own key, or where the person stopped using BitRelay. Where their choice of
  relays can't be read, there is no sign-in either.
- **What BitRelay learns by it:** that this connection is the person's own.
- No page or world sees any of it.

**A world's saves.** A world's own connection never signs in, so its saves had only the public room. A world can hand
BitLogin a record that was signed for it, and BitLogin's worker sends it to BitRelay, signed in as the person
(`worker/worldSends.ts`). Nobody is asked anything, and the world never gets the sign-in.

- **Where:** `state` says `supportsRelayPublish: true`. Never for a guest, a headset's own key or an application's set,
  nor from a local copy of BitLogin.
- **Ask:** `{ t: "relayPublish", id, event }`. Only a record BitLogin signed for that page in the last ten minutes, or
  a save from before (below), and never a sealed private message (1059) or a live kind (20000 to 29999).
- **Answer:** `{ t: "relayPublished", id, ok: true }` once BitRelay says that it has the record, or a newer one at the
  same address. Else `ok: false` with BitRelay's words in `said` (160 characters at most), a `why`, or both:

  | `why` | |
  |---|---|
  | `offline` | BitRelay didn't answer or has no space left itself, its count couldn't be read, or the person doesn't use it |
  | `full` | no room of the person's own for a record that adds to what is stored; one that replaces another and doesn't grow still goes |
  | `limited` | no more of the day's records for worlds, or for BitRelay itself today, or this record was asked for more than three times |
  | `unclaimed` | the person hasn't claimed a larger room |
  | `not-ours` | not a record BitLogin signed for this page lately, nor a save of this world's that still stands |

- **A save from before.** One left behind when the page closed is taken at any age, if it is a save (37304) signed by
  the person that opens with their key and names this world's own address inside. It isn't sent if the person's relays
  have a newer one at its address or a deletion of it; at least one relay besides BitRelay must answer that, else
  `offline`. Only what those relays answer counts: one that is down may know of a newer one, and readers take the newest
  anyway. BitRelay itself refuses a record older than its deletion. The same one goes three times an hour at most, and
  sixty of a world's in all, counted over reloads; past that `said` is `rate-limited: too many older saves this hour`.
- **What stays free** for BitLogin's own records: the last 1 MB of the storage, and a fifth of the day's records. A "no"
  for either rests on BitRelay's own count (`GET /v1/me/usage`), read afresh.
- **One after another.** A connection that drops is opened again and the record sent again, three connections at most.
  Asked to slow down, BitLogin waits a second and sends it once more.

**Records BitRelay has no copy of.** Wherever BitLogin reads its own records, from BitRelay and other relays together,
and BitRelay has none or an older one, the newest is sent on, unchanged, as it was signed. This happens a few seconds
after the reading, with nothing said and nothing waiting on it: settings soon after BitLogin opens, a folder's record
when that folder is read. What the person has deleted since is looked up first, and the deletion is sent instead; where
no other relay answers that, nothing is sent. It is done only for a claimed or paid room with at least 1 MB and 300
records of the day to spare, for at most 200 records a session, and stops for ten minutes at BitRelay's first no.
To know the room, the worker asks `GET /v1/me/usage` by itself, only when a record is missing there, and also in
BitLogin's frame inside a world: BitRelay learns nothing from it that the sign-in doesn't tell it, and no page is told
the answer. A spent record of the wallet's that reaches BitRelay this way is dropped on the mint's word, as one that
any relay kept (ecash/wallet.test.ts).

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
