# Your sessions relay: signing in to one relay of your own, and its messages

**Date:** 2026-12-11. **Status:** decided (below); being built on beta. **Asked:** the owner, through the orchestrator, to "May BitLogin
sign relay sign-ins with your key, only for the one relay you set in BitLogin?": "Yes, that one relay". **For:**
the kit's Sessions tab on the wrist (NSWP `docs/backlog/build-from-inside-a-world.md`, part 3), which talks to his
Claude Code sessions through his own relay (nswp-agents `sessions-channel/`, D316, and its
`docs/sessions-thread-format.md`).

One relay address, set by the person in BitLogin itself. For that relay alone, BitLogin signs its sign-in (NIP-42,
kind 22242) and seals and opens the messages of its threads (NIP-17). A world never names the address, and nothing
here changes what a world may ask for: 22242, 13, 14 and 1059 stay in the kit's `NEVER_KINDS`, and an application's
set can't reach this either.

## R1. Where the address is set

- **On BitLogin's own account page,** on a press, signed in. Never in a world, and never from a message.
- **The first one** at `https://bitlogin.network/connect/#sessions-relay`. No page links there: few people have such a
  relay. Once one is set, "Your sessions relay" stands on My account, also while it is turned off.
- **What it takes:** `wss://` (a world's https page can't open `ws://`), to a host on the person's own network: `localhost`,
  `127.x`, `10.x`, `192.168.x`, `172.16–31.x`, or a name ending `.local`, `.lan` or `.home.arpa`. No user or password
  in the address, no query, no fragment. Anything else is refused, said plainly ("BitLogin keeps this to a relay on
  your own network"). The relay is the laptop's dev server's `/sessions-relay`, such as
  `wss://192.168.1.20:5173/sessions-relay`.
- **Kept with the account,** so it reaches the headset without being typed there: an application-data note of
  BitLogin's own (kind 30078, `d` = `bitlogin-sessions-relay`, sealed to the account's own key), on the vault relays,
  `{ "relay": "<address>", "on": true }`. Only BitLogin's own pages write it: every `d` starting `bitlogin` is refused
  to every application and world (`RESERVED_APP_DATA`), and 30078 is in `NEVER_KINDS`.
- **One at a time.** Setting a new one replaces the old.

## R2. Which pages may use it

**Only a page served from the relay's own address:** `https` with the same host and port as the relay (for
`wss://192.168.1.20:5173/sessions-relay`, the worlds at `https://192.168.1.20:5173`). That is where the thread format
puts the tab: each world reaches the relay through its own dev server. The signer frame checks the asking site, as
the browser gave it, against the address it holds; any other page is refused, with no question shown.

Why so narrow: these messages reach Claude Code sessions that change code on the owner's machines. A world on any
other site, even one he trusts, could otherwise write to them as him. The cost: the Sessions tab works only in worlds
served from that dev server, not on bitportal.network.

The person must be signed in to that site already, as any world is (sign-in window, or the phone). Setting the relay
grants nothing to a site that isn't signed in.

## R3. The sign-in (kind 22242): what must match

The frame takes `{ relay, challenge }`, never an event, and makes the event itself:
- `relay` must equal the address held, after both are put in one form (scheme and host in lower case, a default
  port dropped, no trailing `/`). Anything else is refused.
- `challenge`: a string of 1 to 256 printable characters.
- The event: kind 22242, tags exactly `["relay", <the address held>]` and `["challenge", <challenge>]`, content
  empty, `created_at` the signer's own now. Nothing the page sends is copied into it but the challenge.
- Signed by the account's key. At most 60 an hour.

A 22242 is good only on that relay and that connection's challenge, so one signed here can't sign the owner in
anywhere else.

## R4. Messages (NIP-17)

The frame makes and opens the threads' messages; the page never holds a key or a seal's plaintext it didn't write.

- **Sessions known:** a key is a session's once the frame has opened its announcement from this relay: a kind 14
  rumor, sealed by the same key, with an `nswp-session` tag. Kept in the frame for the visit.
- **Send** `{ to, text, replyTo? }`: `to` must be a known session. The frame makes the kind 14 rumor (tags `p` = `to`,
  and `e` = `replyTo` where given), and seals it twice (kind 13, signed by the account's key, no tags): NIP-44 to `to`, and to the account itself
  for its own copy. It gives back the message and the two seals; the page wraps each (kind 1059, a throwaway key,
  `p` = its reader), as it does for a world's messages (SW16c), and publishes them. Wrapping needs no key of the
  account's. Text up to 64,000 characters. At most 120 an hour.
- **Open** `{ wrap }`: a kind 1059 with `p` naming the account. The frame opens the wrap, checks the seal's signature,
  opens the seal, and checks the rumor: kind 14, its author the seal's signer, its `id` its own hash. It gives the
  rumor back only where its author is a known session, or it is an announcement (which makes it one), or it is the
  account's own copy of a message to a known session. Anything else, such as a message from a friend, is refused
  unread: the page learns only "not a sessions message".
- Opening is the one way the page sees a message's words. Raw decrypting stays refused (SW9.5).

## R5. Turning it off

- **Off** on the account page: the note is written again with `"on": false` (the newest wins).
- **Each frame** reads the note when a page first asks, again before each sign-in (R3), and after ten minutes. So
  every device's next sign-in to the relay is refused at once, and its messages within ten minutes. Its open connection is the page's; a relay that asks again is refused.
- **Signing the site out** (Sites you allowed, or the world's Sign out) ends it for that site too, as any grant.
- **With no note, or one that can't be read,** it is off.

## R5a. What a world sends (for the kit's Sessions tab)

To BitLogin's signer frame, as every other ask (`{ nswp: "nswp-signer", v: 1, id, t, … }`):
- `{ t: "sessionsAuth", relay, challenge }` → `{ t: "signed", event }`, the 22242 to send as `["AUTH", event]`.
- `{ t: "sessionsSeal", to, text, replyTo? }` → `{ t: "sessionsSealed", message, seals: [toSession, toSelf] }`.
- `{ t: "sessionsOpen", event }` → `{ t: "sessionsMessage", message }`, or `{ t: "refused", why: "not-sessions" }`
  for a wrap that isn't of the threads. A reply opened before its session's announcement is refused: open the
  announcements first, or ask again.
- Anything refused otherwise is `{ t: "refused" }`, with nothing said of why: the relay isn't set, is off, isn't this
  site's, or a count was reached.

## R6. Tests

Stand-in relays only, and a stand-in sessions relay at a local address:
- the address: a public host, a query, a user and password, `http://`, refused; a local one kept, and read back on
  another device's frame;
- a page at another origin, and a world with an application's set, refused; the relay's own origin allowed;
- 22242: another relay, or a different port, refused; the event carries only the two tags and the signer's time;
- send to a key that hasn't announced, refused; open a friend's NIP-17 message, refused unread; a session's
  announcement and reply opened; the copy to self opened;
- Off: refused at once on this device, and on another after its next read;
- end to end in Chromium, with nswp-agents' `relay.mjs` (on loopback, with a scratch owner key): a world at the
  relay's origin signs in, reads an announcement and sends a message.

## Decided (orchestrator, 2026-12-11, for the owner)

1. **R2: only worlds served from the relay's own address** (https, the same host and port) may use it, as the owner
   already heard: the tab appears only in worlds from his laptop. These sessions change code on his machines; any
   site he is signed in to writing to them as him isn't acceptable. **The cost, plainly:** the Sessions tab does not
   work in worlds on bitportal.network or any other site.
   - *Later, only at the owner's word:* a per-site allow on the account page, if he ever wants the tab on
     bitportal.network.
2. **R1: kept with the account,** sealed, on the vault relays. No URL is typed in a headset.
3. **R4: only sessions announced on that relay.** A friend's private message is never readable there.
