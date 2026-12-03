# Sending and collecting locked tokens: the wallet's road

**Status:** a design, 2026-12-03. Nothing here is built. For stage 1 of the selling design the owner accepted
(NSWP `docs/plans/selling-in-its-final-form.md`, section 13: "I accept your recommendations"), stages d and e of
its road: the wallet collecting tokens locked to its own key, then sending them. Read against `main` at d086234,
`@cashu/cashu-ts` 4.13.1 and NIP-60 and NIP-61 as of mid-2026. Measured first: `docs/reviews/buy-timing-2026-12-03/`.

On mints, the owner (2026-12-03): "Let's users name their own mints with options given like I think bitlogin
already does. We will use minibits." A person's mint stays their own choice, from the options the wallet shows
today (`docs/ecash.md` EC5, recommendations on Nostr, people you follow first). Minibits is BitPortal's own.

## LT0. First, a piece of its own: the wallet's opening

Found by the timing review (`docs/reviews/buy-timing-2026-12-03/`): opening the wallet took 364 ms at the first of
ten purchases and 1,061 ms at the tenth. It is a fault whatever the money rail is, and the first thing to fix. It
goes to main only on the owner's word.

**Why it grows** (read, `ecash/wallet.ts` `open` → `reconcile`): every opening asks the mint whether the wallet's
proofs are spent, and it asks **once for each token record, one after another**, each a round trip (about 140 ms to
the test mint). Every payment rolls records, so the number asked about grows with use, and so does the wait. Which
records stay behind after a roll (a deletion a relay didn't take, change kept apart) was not split out by the run.

**What would change:**

1. **One question per mint, not per record.** All the proofs held at a mint go in one state check, in chunks of
   what the mint takes, and different mints are asked side by side.
2. **Not every proof, every time.** The browser keeps, beside each record, when its proofs were last found unspent.
   An opening asks only about records never checked, or not checked for a day, and always about any record touched
   by a payment that didn't finish. The full check stays, behind "Check with the mints" and once a day.
3. **The balance first.** The opening shows what the browser and relays hold at once (`peek`), and the check runs
   after, as `docs/panel-speed-2026-11-23.md` already does for other panels.
4. **Fewer records.** Where a mint's proofs are spread over more than a few records, the next roll at that mint
   keeps them as one, so the reading from relays doesn't grow with history either.

What can't change: a proof a mint says is spent is still dropped only on the mint's word, never on a guess. Tests:
a wallet with fifty records opens with one question per mint; a record from an unfinished payment is always asked
about; a mint that doesn't answer drops nothing. Then the timing run again, to say what it saved.

## LT1. What exists, and what doesn't

The wallet (`ecash/wallet.ts`) funds over Lightning, takes a plain token at a mint the person added, and pays one
Lightning invoice at one mint per call. Its NIP-60 record holds a key "used only to unlock ecash locked to this
wallet (NIP-61)" (`ecash/nip60.ts`), which nothing uses yet.

Not built: sending a token; outputs locked to a key (NUT-11); collecting a token locked to its own key; a kind 10019;
reading any note that carries a token. The library has the pieces: P2PK outputs (`{ type: "p2pk", options }`),
custom outputs, signing locked proofs, a private key on receive, and DLEQ checks (NUT-12).

## LT2. The key

- **The wallet's own key, never the account's.** It is the NIP-60 wallet record's `privkey`. Its public key is the
  one in the 10019, and every token sent to this account is locked to it.
- **As recoverable as the account.** It lives in the wallet record, sealed to the account (NIP-44), on its relays
  and in the browser. Whoever recovers the account recovers it. It is never kept on one device only.
- **Never changed by itself.** A token locked to an old key is still collected with it: a wallet that changed its
  key would keep the old one beside the new, and say so.
- **No way back** (decided, 2026-12-03): a token sent to this account has no time after which it returns to the
  sender. BitUnlock refuses one that has. What a way back guarded against is met by LT4.

## LT3. Publishing 10019

- **When the person makes the wallet, and not before.** Never for a guest (who has none), never for an account
  without a wallet. The first time, the wallet says in words: "People can now send you ecash at these mints. This is
  public: anyone can see which mints you use."
- **What it says:** the mints the person holds (their choice, as above); the relays where notes for them should go
  (their own write relays); the wallet's public key (LT2).
- **Kept in step:** a mint added or taken away publishes it again.
- **BitPortal's** names Minibits, by the owner's word.

## LT4. Collecting

- **Whenever any BitLogin page is open,** not only the wallet: the sign-in page, the panel, the account pages. It
  runs in the worker, quietly, at most once a minute.
- **What it looks for:** sealed notes for this account (LT6). Each token in one is checked: from a mint in the 10019
  (a token at any other mint is shown, not taken), locked to this wallet's key, with a valid DLEQ, then swapped at
  its mint for proofs only this wallet knows, and kept as any other ecash (NIP-60).
- **Said plainly:** "1,240 sats waiting to be collected, since 3 December", on the account page and in the wallet,
  until they are in. A token that can't be collected (its mint has gone, or its keys changed) is shown as that, with
  what it was worth and since when, never retried quietly forever.
- **Never sends anything.** Collecting moves sats only into the wallet, so it needs no press.

## LT5. Sending, and crossing mints

A purchase's parts become tokens, each locked to its recipient's key, at a mint each recipient lists in their 10019.

- **Same mint:** one swap at the buyer's mint makes every part's locked outputs at once, and the change. About
  0.3 s at the test mint; no Lightning.
- **A recipient with none of the buyer's mints:** the buyer's wallet asks the recipient's mint for a mint quote,
  pays its invoice by melting at its own mint, and mints the part there, locked to the recipient's key, with DLEQ
  proofs. Parts going to the same recipient mint go in one payment. Different mints may run side by side.
- **What crossing costs** (to be measured on a real mint): a Lightning payment between the two mints, with its
  routing reserve (at many mints a few sats at least) and each mint's input fee. A small part crossing mints costs a
  large share of itself; the buy screen says so (LT7).

**The three rules for crossing**, because a melt that pays and a mint step that fails is money that can be lost:

1. **Save the quote first.** The recipient mint's quote id is kept with the purchase before the melt pays it. Once
   paid, whoever holds the quote id can mint it, so it is kept sealed, and the mint step is retried until it is done.
2. **Save the outputs first.** The blinded outputs and their blinding factors are kept before the mint request. A
   retry sends the very same outputs; where the mint signed them and the answer was lost, its restore (NUT-09) is
   asked for exactly those outputs. Without this, a lost answer is lost money.
3. **Lock the quote to a key** (NUT-20) where the mint supports it, so a quote id that leaked can't be minted by
   anyone else.

**Bound to one order.** Each part's lock carries the order it pays for, as an extra tag in its secret (NUT-10 allows
tags), so a token is good for one order only. BitUnlock also records each proof it has accepted and refuses it again.

## LT6. The sealed note

NIP-61's nutzap (kind 9321) is public: it says who paid whom and how much. A purchase must not be public (the plan's
"never who bought").

**Proposed: a kind 9321, unchanged inside, sealed and gift-wrapped to its recipient (NIP-59).** Nothing standard
does this yet as far as BitLogin knows, so it is written as an addition to NIP-61 and sent upstream:

> **Private nutzaps.** A sender MAY send a nutzap privately: the kind 9321 event, unsigned, sealed (kind 13) and
> gift-wrapped (kind 1059) to the recipient as NIP-59 describes, and published to the relays the recipient's 10019
> names. A recipient's wallet SHOULD also look for gift wraps addressed to it, unwrap them, and treat a kind 9321
> inside exactly as a public one. Nothing outside the wrap says that it carries money, how much, or from whom.

Until other NIP-60 wallets read it, only BitLogin collects one. A maker using another wallet is paid by Lightning
(the fallback), or collects in BitLogin.

**Where it goes: to the recipient directly, and the same proofs to BitUnlock.** A token locked to the recipient can
be spent by nobody else, so a copy with BitUnlock is safe, and costs the buyer nothing. BitUnlock checks: DLEQ, the
lock's key, the order in the lock, never seen before. Then it issues the receipt. It needn't ask whether the token is
unspent: once minted it is the recipient's, and "spent" only means they collected it. Sending only through
BitUnlock would make delivery depend on it: a token it never passed on could never be collected.

## LT7. "Who gets what" while someone is about to buy

The buy screen's list of parts (`docs/paying.md` PY4, PY14) says, for each part, where it is paid:

- **The same mint:** "Maker: 820 sats, at mint.minibits.cash." Nothing more.
- **Crossing mints:** "Maker: 820 sats, at mint.example, from your sats at mint.minibits.cash. Sending there costs up to
  4 sats." The amount is the mint's own reading, before the press.
- **Above the parts,** once: "Paid from your sats at mint.minibits.cash," and, where any part crosses, the total it may
  cost to cross.
- **Lightning fallback** (a recipient with no 10019): "Maker: 820 sats, over Lightning." As today.
- Never a mint's address the buyer can't check: each is shown as its host.

## LT8. What isn't settled

- **Which mints BitUnlock accepts.** DLEQ proves a mint signed a token, not that the mint is solvent. BitUnlock's
  policy, not BitLogin's.
- **Whether the starting mint is offered first.** The owner's word is that people choose. A first wallet could list
  Minibits first among the options, said as BitPortal's choice, without choosing for them. Not decided.
- **Testing.** Against the mock mint and testnut only, until the owner's word on real sats. The three crossing rules
  each get a test that cuts the connection at that exact step.

## LT9. Order of building

1. The wallet's opening (LT0), as a change of its own, on the owner's word.
2. Collecting (LT2 to LT4, LT6's reading side): publish 10019 when the wallet is made, collect whenever a page is
   open, "how much is waiting".
3. Sending at one mint (LT5 same mint, LT6's sending side), with BitUnlock checking locked tokens.
4. Crossing mints (LT5's three rules), then LT7's words.
5. The NIP-61 addition, upstream.

Each step: unit tests, one Chromium case, then the full gate and the owner's word for the commit.
