# Agents backlog review

Feature-detect `client.reviewBacklog` after re-vendoring the built widget. Use a signed-in BitPortal application client on a button press with the existing `{show: showAsking}` option. No additional permission kinds. For a whole backlog in one review see "The whole backlog at once" below. All operations use `await client.reviewBacklog(request, options)` and can return null.

- `{op:"roster",owner,event}` accepts the unsigned Portal rosterTemplate (30441). Returns `{events:[signedRoster]}`. Approval sets created_at. Use the runner's roster command and verify relay readback.
- `{op:"propose",owner,roster,items}` accepts the owner's verified signed roster and 1–100 plain items with title and optional area, priority, body and checks. Returns `{events}` in item order. Only this owner, roster runners and roster agents receive keys. Require a current roster and check it again before publishing. Review duplicates and source labels in Portal. No status, existing IDs, removals, edits or commands. The runner's ordinary import creates new runner signatures, so preserve and publish the exact returned events separately. BitLogin performs no NIP-98 import or relay writes for these two calls.
- `{op:"import",owner,roster,events}` publishes previously signed proposals after separate approval. Check the capability and ordered results described below.
- `{op:"export",owner,name,bytes}` takes backlog.json or BACKLOG.md and a Uint8Array (1 byte to 25 MiB). Returns `{saved:{name,size,private:true}}` after private Drive storage. Check completeness of the snapshot in Portal. No server override or paid fallback.

Owner is lowercase hex. Serve matching BitLogin signer, worker and review page before enabling this in Portal. Do not fall back to a raw kind grant.

Supported application origins are https://portal.bitblocks.network, https://bitportal.network and https://www.bitportal.network. The Agents shortcut redirects to Portal in the Portal build configuration. For each operation a frame accepts two review requests per minute and ten per hour with a five-minute response window. A refused prompt counts. No claim, ready, assignment, removal, list permission, background import or scheduled export is included.

Use the standard D348 roster tag order. Put runners first, then agents with names. Include at least one runner, up to nine unique canonical wss relay URLs without credentials, query or fragment and no trailing slash. Use BitRelay as decider where present, otherwise the first relay. Set lease to 5–240 minutes, settle to 1–120 seconds and claims to 1–5. At most 64 distinct readers including the owner. The roster is a full replacement. Portal should show the changes against the current roster first.

The batch accepts titles up to 160 characters, areas up to 40, priority 0–3, body up to 4000 and up to 12 checks of 300 characters each. Use trimmed single lines with single spaces except for the body. Areas must start with an ASCII letter or digit and may also contain spaces and the characters `_ . + -`. Duplicate titles within an area (ignoring title case) reject the batch. Keep the signed roster from the current account. Other owner keys are not included. A signature proves authorship, not freshness.

Exports use the configured servers, with no public fallback or payment. Allow 28 bytes of encryption overhead. For a 2,000,000-byte server limit, split the source at 1,999,972 bytes or below before requesting approval for each part. The receiver sees only a filename, plaintext size and private flag. A missing acknowledgement does not prove the file was never saved. Check the Agents folder before retrying.

## Separate owner publication to BitRelay

Check `client.supportsBacklogImport === true` after sign-in. An older client or hosted signer, or a sign-in address outside the supported origins, cannot offer this transport. After signing, preserve the exact events. Recheck the current signed roster and account, then use a **separate button** for publication. Call `await client.reviewBacklog({op:"import", owner, roster, events}, {show: showAsking})`. Supply 1–100 original signed kind 30442 events and the signed roster naming BitRelay as decider. Events must be at least as recent as the roster. Portal uses a BitRelay-only roster. This is a new review, independent of the signing press. The existing signing operation makes no requests to BitRelay.

The destination is fixed at https://relay.bitblocks.network/v1/me/import. The BitLogin account worker sends up to 20 records per request, with at most 1 MiB of UTF-8 JSON and its own payload-bound NIP-98 proof. A review covers only the supplied events. No generic grants, payment, automatic enrollment, runner forwarding or alternate transport. Use https://bitlogin.network or https://login.bitportal.network with matching hosted signer, window, worker and vendored client. The beta hostname does not advertise this route. The localhost exception is for intercepted tests.

Expect `{results:[{id,status}]}` in exact event order. Check every event ID. Count only `stored` and `duplicate` as acknowledged. Stop on `superseded`, `rejected`, `not-tried`, `unknown` or null. A later batch may be unattempted, and a missing response does not rule out writes. Refresh the deciding relay's history even on success because imports have no live fan-out. Reconcile the winning IDs, account, roster and remaining quota before another user press. Retain original events for any retries. Never re-sign automatically. For 678 proposals use seven independently reviewed groups, subject to the existing per-operation review limits.

## The whole backlog at once

`{op:"bring", owner, roster, run, at, items}` signs and publishes up to 2,000 new proposals in **one** review. Check `client.supportsBacklogBring === true` first: it is there where `supportsBacklogImport` is, on a BitLogin new enough. An older client answers null. `propose` and `import` keep their hundred and their five minutes.

- `run`: 32 lowercase hex, random, made once for the whole job. `at`: whole seconds, taken once with it, at least 60 seconds after the roster's `created_at`, not in the future, and at most seven days old. Each card is dated `at` less 0 to 59 seconds, by its address, the same on every try: a relay gives at most some hundred records at once and a reader asks on by time, so cards all of one second could be stored and never read. Where the roster isn't 60 seconds older than `at`, the answer is `{results:[], stopped:"roster"}` at once, with no window: wait until it is, and ask with a new `run` and `at`. **Not for a run that was begun:** a new one gives every card a new address. If the roster changed since, read the board first, and bring only the cards that aren't on it, as a new run.
- `items`: the fields of `propose`, together at most 6,000,000 bytes of UTF-8 JSON, no title twice within an area. No item address: a page can't name one. The roster names BitRelay as decider.
- Keep `run`, `at` and the items until every card is in. To go on, send the missing items **unchanged**, with the same `run` and `at`.

BitLogin works out each card's address from a secret of the account, `run`, `at` and the item. The same item of the same run has the same address and the same date on every try, so a second try makes no second card, and whatever was written there since is newer and stays. A changed item, `run` or `at` is a new card.

The answer is `{results:[{id,status}], stopped?}` in the order of `items`, or null. The signed records are not returned: read the board from BitRelay, which sends imported records to no open subscription.

- `stored`; `there`: it was in already, or was changed since; `removed`: its owner deleted it, and it stays deleted. These three are done.
- `rejected`; `not-tried`; `unknown`: the answer to its batch was lost.
- `stopped` is missing where it reached the end. `room`: BitRelay's storage is full, or wouldn't hold the cards. `today`: the day's import limit. `unsure`: the connection was lost. `closed`: the person pressed Stop, the time ran out, or the site or account changed. `refused`: anything else BitRelay said (it is full itself, say), or it didn't answer before the press.
- null: declined, or the window was lost, perhaps halfway. The same call again is safe.

Before the press the window asks BitRelay how much room is left, keeps 1 MB of it free for the account's own records, and publishes nothing where the cards don't fit. It says that the one press signs **and** publishes, how many cards, who can read them, and lists every card by area. After the press it seals, signs and sends up to 20 at a time in the account worker, shows how far it is, and has Stop. A batch whose answer is lost is sent again twice, after 2 and 5 seconds. There are 15 minutes to read and 15 more from the press.
