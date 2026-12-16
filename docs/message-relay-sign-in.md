# A world's Messages signs in to the relays that ask

**Date:** 2026-12-15. **Status:** approved by the orchestrator for the owner ("Yes please cover as much as possible",
on relay sign-in). For the release after the one at the gate on 12-15.

**Asked:** some message relays answer "auth-required:" (NIP-42) before they pass on, or let a person read, private
messages. Today BitLogin signs a relay sign-in (kind 22242) for a world only for the person's Sessions relay
(`docs/sessions-relay.md`). A world's Messages tab can't reach a relay that asks. NSWP 1724 gave the kit's Messages
hand an `auth(relay, challenge)`, used only when a relay refuses with "auth-required:", only for that relay and its own
challenge, checked by `isRelayAuthFor`. This is BitLogin's side.

## MR1. The rule

A world's signer frame signs a relay sign-in when all of these hold:
1. **Through the Messages hand only:** the ask is `messagesAuth`, a hand of its own. `sign` keeps 22242 in `NEVER_KINDS`
   for every world, as now. A 22242 handed over whole is never signed. **`NEVER_KINDS` doesn't change.**
2. **Only under Messages' own permission:** the world holds `messages`, which the person gave it by name in BitLogin's
   window. The kit asks for that on first use of Messages, never at sign-in. Without it, the ask is refused.
3. **Never for an application's set**, nor for a guest. The same as `seal`, `unwrap` and `reach`.
4. **Built whole by the worker:** kind 22242, `created_at` now, content "", and exactly two tags:
   `["relay", <the relay asked>]` and `["challenge", <the challenge asked>]`. There's no site mark: where messages
   reach someone shouldn't say where they have been (as `reach`).
5. **The relay exactly as asked, if it's a clean message relay.** `cleanMessageRelay(relay) === relay` means `wss://`,
   no user or password, a public host name, at most 200 characters. Otherwise it's refused, never rewritten. The kit
   checks the tag letter for letter, so a rewritten URL would be useless and could only mislead.
6. **The challenge as a relay sends it:** 1 to 256 printable characters (`cleanChallenge`, as for the Sessions relay).
7. **Counted:** at most 10 a minute and 60 an hour for each world. That's the Sessions relay's count. A relay asks once
   for each connection.

The page checks the answer before passing it on: signed by the world's own key, kind 22242.

## MR2. What it gives, and its cost

- **Any message relay the kit meets, not a list.** These are the person's own inbox relays (kind 10050), the people
  they write to, and the usual relays. The signer doesn't know which relays those are for another person, and the owner
  asked to cover as much as possible.
- **What a sign-in proves:** to that relay, for that connection, that the world's frame holds the person's key. Relays
  use it to give a person their own sealed messages (kind 1059 addressed to them), or to accept what they publish.
- **The cost, stated:**
  - A world with Messages can show that relay it is the person, so it can read there what the relay keeps for them.
    That is no wider than Messages already is: the world reads the person's messages through `unwrap`.
  - A relay the person pays for, or one that limits who may post, takes the world's posts as theirs. That's the same
    as the person's own app on that relay.
- **What it can't do:** sign anything but a sign-in, name another relay than the one asked, or carry words.

## MR3. Wire

- Frame ask: `{ t: "messagesAuth", id, relay, challenge }`.
- Answer: `{ t: "signed", id, event }`, or `{ t: "refused", id }`. This is the same shape as `sessionsAuth`.
- Worker action: `messagesAuth { relay, challenge } → NostrEvent`.
- **On the kit's side (NSWP's):** the Messages hand's `auth` sends `messagesAuth` and keeps the answer only where
  `isRelayAuthFor(event, relay, challenge)` and the event's key is the person's. Read in `signing.ts` as `sessionsAuth`
  is.

## MR4. Tests

- `embedded/messages.test.ts`: the event built (kind, both tags exactly, no content, no site mark). Refused for a
  relay that isn't clean or isn't as asked (a trailing slash, `ws://`, a local host, a user name), and for a challenge
  that isn't one.
- `embedded/policy.test.ts`: `messagesAuth` read with its fields, refused without them. `NEVER_KINDS` still holds 22242,
  and `sign` with 22242 is still refused for a world.
- Signer page, in Chromium with stand-in relays: a world with `messages` gets the sign-in for a relay it asks; one
  without it, an application's set, and a 22242 sent through `sign` are refused.
