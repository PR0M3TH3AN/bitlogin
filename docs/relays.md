# Your relays

Asked for by the owner on 2026-12-22: BitRelay as a default relay, a page
that says what matters first, and advice to stop using relays that don't
work. It replaces "Account backup health".

An account's two sealed copies, the sign-in copy (found with the password)
and the recovery copy (found with the phrase), are kept by public relays.
None of them promises to keep anything (spec §19.4).

## RL1. BitRelay is one more copy

`wss://relay.bitblocks.network` is first in `BUILTIN_VAULT_RELAYS`.

- A new account still needs two copies on **other** relays
  (`UNCOUNTED_VAULT_RELAYS`): BitRelay makes no promise yet of how long it
  keeps a record. When we ask whether a name is free, its "nothing here"
  isn't counted. A record it does hold is believed like any relay's, since
  every record is verified.
- Where it connects and doesn't answer, it is given two seconds more than the
  others, and no new sign-in copy is written there: a stalled BitRelay stops no
  sign-up, password change or recovery. The same holds for a relay of one's
  own. The marker that ends an old password still gets the whole wait.
- It may ask for a sign-in before it takes a login record. It is signed in to
  as **the record's own key**, never the person's, and sent the record once
  more, once only. Only code that still holds that key can do it: sign-up,
  recovery and a password change. A re-send holds no key, so there a refusal
  is the answer until another day.
- A page that names its own `vault-relays` is left alone.

## RL2. Relays that don't answer

`RESTING_VAULT_RELAYS` (relay.mostr.pub, nostr-pub.wellorder.net) have not
connected in any look since 18 November 2026. No new copies are sent there.
They are still asked, last, when an account is looked for: one may live there
and nowhere else. The marker that ends an old password goes to every relay.

## RL3. The page

**The answer.** Four or more shipped relays besides BitRelay with both copies:
"Your account is safe." Two or three: "Kept, but thinly." Fewer: red. It counts the
copy that fewest relays hold. A relay that is down never changes the colour.

**Three groups:** missing a copy (with "Send your account to these"),
trouble right now, and keeping your account (folded). What a developer would ask is under each relay's own row.

**Advice to stop** is never given for one bad look: only after three
different days without an answer, or two times a relay said yes and didn't
have the copy (at once, for two sends in one visit; else when asked ten
minutes later or more), or a refusal by its own rules. The
two resting relays are advised against at once. A look in which no relay
answered counts against none. What was seen is kept sealed in this browser.

**"Stop using"** changes only where copies are sent. It follows the account
(a sealed record, kind 30078, `d` = `bitlogin-relays`). It is refused where
fewer than four good shipped relays besides BitRelay would be left. Every shipped
relay is still asked at a sign-in on a new device, which can't know the
choice before it has found the account.

**A relay of one's own** is tried first with a sealed test record from a new
key, as an account's copies are: sent, read back, then asked to be deleted.
It is not asked at a sign-in on a new device, for the same reason. So its copy
is one more, exactly as BitRelay's is: it never counts towards "safe", towards
the four that "Stop using" leaves, or towards the two copies a password change
needs, taken and read back, before it ends the old password. Without that, an
account could be left where no new device looks. One that is stopped is
remembered, and gets nothing but the marker that ends an old password.

**The public list** (kind 10002) is separate. The page can shorten it, as its
own press, after showing it before and after. Relays that BitLogin doesn't
ship stay on it untouched, and the page says how many. Ours keep how they were
marked, "read" or "write".

## RL4. Copies topped up by themselves

A password sign-in re-sends the copies. Someone who stays signed in never
passes one, so BitLogin's own page does it at an opening, quietly, once for
each round (`COPIES_ROUND`, raised by hand). Until BitRelay has been read back
holding both, it alone is tried again once a day.

It looks first, and sends nothing where any relay holds a newer record, none
holds this one, too few relays answered, or the person's choice of relays
couldn't be read: a device that a password change left behind must never
send the old password's copy back.
