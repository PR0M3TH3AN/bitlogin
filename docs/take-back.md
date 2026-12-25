# Taking a Site Back

**Document version:** 0.1
**Date:** 2026-11-19
**Status:** Built on `beta` (2026-11-19), with the answers in TB9. Not on
`main`.
**Depends on:** `docs/sign-in-window.md` §SW5, §SW6, §SW11, §SW12, §SW18;
`docs/spec.md` §16.2, §19, §22.

Asked for by the owner on 2026-11-19: "remove" on the list of allowed sites
should really stop the site. Today it cannot (§SW18).

---

# TB1. The problem

- What lets a site sign is a **grant**: the everyday key, kept by the
  embedded signer in storage a browser walls off by the site it is embedded
  in (§SW11).
- No page of the sign-in address can read or remove that storage. So the
  list at `/sites/` can show what was allowed and cannot take any of it
  back.
- A grant ends only when the user signs out at that site, when it is
  taken back, or when the browser's data is cleared. Until 2026-12-04 it
  also ended at its date (thirty days, or seven for a site BitLogin did
  not know); since then a remembered site has no date of its own, except
  one let read private messages (seven days).
- Nothing local crosses that wall. Shared storage, workers, the cache and
  cookies are all kept apart the same way. The only place both sides can
  reach is outside the browser.

# TB2. The idea

The user publishes a small signed record, on their own account's relays,
that says which sites are taken back and when. Every embedded signer reads
it now and then, and forgets its site if the record says so.

A relay is untrusted transport here, as everywhere in BitLogin. It can
withhold the record. It cannot make one up, and it cannot read it.

# TB3. The record

One replaceable event, signed by the user's everyday key:

- **Kind 30078** (application data), `d` tag `bitlogin:taken-back:v1`. The
  same kind as the account's own capsules, with a name of its own. It is on
  the never-sign list for sites (§SW5), so no site can have one signed.
- **Content:** encrypted to the user's own key (NIP-44). A relay sees that
  the record exists and when it changed, and nothing of what it says.
- **Inside:**

  ```json
  {
    "v": 1,
    "all_before": 1795100000,
    "sites": [{ "site": "https://world.example", "before": 1795113000 }]
  }
  ```

  - `sites`: each site taken back, and the moment it was, one entry per
    site (the latest). Never dropped by age: a grant has no end of its own
    since 2026-12-04, so one an old entry ends may still be kept in a
    browser not opened since. (Until then they went after thirty days, the
    longest a grant could live.) A headset's entry (`devices`) still goes
    after thirty days, its own grant's longest.
  - **At most 200 of each, and full fails closed** (the orchestrator,
    2026-12-04). The oldest go, and `all_before` rises to the newest entry
    pushed out. Every grant made before then counts as taken back and needs
    its one press again. That costs a visitor at most one press at a
    long-unused site, and never brings back anything a dropped entry
    ended. An older BitLogin knows `all_before`, so it is held to it too.
  - `all_before`: "sign out of every site". Every grant made before this
    moment is ended, on every device, including ones no list knows about.

**The rule.** A grant made at time *t* for site *s* is ended if
`all_before ≥ t`, or if `sites` has *s* with `before ≥ t`.

- Allowing the site again makes a grant with a later time, which the old
  entry does not touch. Nothing has to be removed from the record to allow
  a site again.
- So a grant has to know when it was made. It does not today: `at` is added
  to what is sealed into the hand-off and kept with the grant. A grant with
  no `at` (made before this was built) is treated as made at the start of
  its life: `until` minus its length.

# TB4. Who writes it

The sign-in address, with a full session.

- **"Remove" at `/sites/`** adds the site with `before` = now, and
  publishes. The page then says what is true: the site stops the next time
  its signer checks (TB5), and at once if the user also signs out there.
- **"Sign out of every site"**, one button on the same page, sets
  `all_before` = now. It is the answer for a lost or shared device, and for
  sites allowed from a browser whose list the user cannot see.
- It is published to the account's vault relays (`spec.md` §19): the
  relays every BitLogin worker already knows without being told, which is
  what lets a signer inside a site find it.
- **And to the user's own write relays** (NIP-65, kind 10002), where they
  differ: asked for by the owner on 2026-11-19, through the NSWP session.
  That is where the user's other clients would look for anything of
  theirs. See TB9, question 6, for why the signer still reads from the
  vault relays alone.
- Publishing needs two relays to accept it, as a capsule does. If fewer do,
  the page says the site was **not** taken back.
- A new record carries everything the old one did. The page reads the
  newest record it can find before writing, and never publishes one whose
  `all_before` is lower or whose entry for a site is earlier.

# TB5. Who reads it

The embedded signer's worker. Not its page, and never the site.

- **When:** as it takes up a kept grant for the site, on every page load
  (unless one checked in the last ten seconds, as frames that load
  together would); and hourly while a page stays open. Once a day until 2026-12-04,
  when the owner chose every load (NSWP docs/plans/narrowed-for-privacy.md).
- **One round for frames that load together, not one per frame.** The
  answer is kept for ten seconds from the round's start in the storage the
  frames share (the worlds under one shell, each with its signer frame,
  keep their grants in one place), and every frame there that loads within
  it uses it. A load past the ten seconds asks afresh (the orchestrator,
  2026-12-04: a minute was too long, since someone who takes a site back
  and reloads it to see must see it stop). One frame asks, and the rest wait a few
  seconds for its answer rather than ask beside it. So ten worlds loading
  together cost the relays one round, not ten: each round is two
  questions (the record and the relay list) to each of at most 12
  relays. A world opened as its own tab keeps its grants apart (the
  browser partitions an embedded frame's storage by the page it is in),
  and asks for itself.
- **And within seconds, while a page is visible** (2026-12-04, the owner:
  "Yes to all", for a lost or borrowed device, where seconds matter). The
  signer frame asks its worker (`signerWatch`) to listen on the account's
  own write relays (at most 4, from its grant; BitLogin's own, where every
  take-back is also published, where the grant knows none yet) for a new
  take-back record by the account. On one, the worker checks afresh, past
  any shared round, at most once in ten seconds, and tells the frame
  (`taken-back`) if that ended the grant. The frame itself opens no socket. The
  worker fetches, verifies and opens the record as below, and ends the grant
  where it names the site. So an open page elsewhere locks within seconds.
  Hidden, every socket is let go; the hourly check and the next load are as
  before. The cost, put to the owner in these words: up to 4 connections per
  visible sign-in frame, a little phone battery, and relays seeing that a
  page is open.
- **How:** one question to the vault relays, for that one record by that
  one author. It keeps the newest validly signed one, decrypts it with the
  key it already holds, and applies the rule in TB3.
- **If the record ends the grant:** the grant is removed and the signer
  locks, exactly as if the user had signed out at the site. The site is
  told `unlocked: false` and nothing else.
- **It remembers the newest record it has seen** (its time, kept with the
  grant). A relay that later serves an older one is not believed: the same
  idea as the account's generation high-water mark (§16.2).

**When the relays cannot be reached.** This is the choice that matters
most, and it is the owner's (TB9, question 2):

- The proposal: a grant that has been checked in the last **three days**
  keeps working. One that has not is locked until a check succeeds; the
  user can always get a fresh grant from the window.
- Stricter (lock at once when a check fails) would stop every world each
  time the relays have a bad hour, and on 2026-11-18 about four of thirteen
  were dependable.
- Looser (keep signing however long relays are unreachable) would let
  anyone who can block the user's network keep a taken-back site alive.

So a removal takes effect at the next load of that site ten seconds or
more after its last check, or within the hour while its page stays open,
where relays answer; and within three days at worst. Signing out at the site is still the only thing that
is immediate. The interface has to say that, and not "removed".

# TB6. What it costs

**The signer's page may contact relays.** Today its policy is
`connect-src 'self'`: it can contact nothing but the sign-in address
(§SW6). That would become a fixed list: the sign-in address and the vault
relays, each written out in the header.

- **Not `wss:`.** A list of named relays, so the page that holds a key can
  reach thirteen known hosts and no others.
- **The list lives in the deployment's headers,** so a relay added by the
  signed maintainer list (§19.1) cannot be reached by the signer until a
  release adds it to the header too. That is a cost, and the right way
  round: this list should change only by a reviewed release.
- **What the rule was protecting, plainly.** It is a second line, not the
  first. A signer page that had been tampered with could already hand a
  key to the site it is embedded in, with a message. `connect-src 'self'`
  stops it reaching anyone else. With this change it could also reach
  those relays, and anything sent to a public relay can be read by anyone.
  The first line is unchanged: the signer's code is BitLogin's own, served
  under a policy that runs nothing else, and TODO item 9 (a check that the
  live build is a reviewed one) matters more once this is built.
- Only the worker opens the connections, and only to ask. The browser
  cannot be told "read only": the policy allows a connection or does not.

**Relays learn a little more.** A vault relay already sees the account's
public key when a capsule is read. With this it also sees that key asked
about on every load of a remembered site, and hourly while one is open,
and from which network address.

- It does not learn which site: the connection comes from the sign-in
  address's frame, not from the site.
- It does learn that the person is online then, and roughly when they
  open a remembered site. Checking once a day kept that small; the owner
  chose every load instead (2026-12-04), so a take-back lands sooner.

**One more thing at rest:** when a grant was made, and the time of the
newest record seen. Neither is secret.

# TB7. What it does not do

- **It is not immediate.** See TB5.
- **Blocking the relays only delays it.** A check that does not succeed
  does not count, so someone who can block the user's network holds a
  taken-back site open for three days at most. A browser that never comes
  online again is never told, and signs nothing that reaches anyone.
- **It does not undo what was signed.** Notes a site had signed before it
  was taken back are signed.
- **It does not cover a visit.** A site allowed for one visit is held in
  memory and ends with its page; it is not checked.
- **It does not cover an application that embeds the widget itself**
  (every application before the sign-in window). Those hold a full session
  in their own storage. Whether "sign out of every site" should reach them
  is TB9, question 4.
- **It does not make the list complete.** `/sites/` still shows only what
  this browser allowed. `all_before` is how a user ends what they cannot
  see.
- **All relays withholding the record defeats it** until the three-day
  limit. Asking several and keeping the newest is the defence, and it is
  the same one the account itself rests on.

# TB8. Order of work

1. **The record, in `@bitlogin/core`:** build, encrypt, read, merge, and
   the rule in TB3. Tested with a hostile relay: an old record, a forged
   one, one that will not decrypt, none at all.
2. **`at` in the hand-off and the grant.**
3. **The check, in the signer's worker,** with the day and three-day
   clocks, and the newest-seen mark. Browser test: allow, take back at the
   sign-in address, load the site's page, find it locked.
4. **The signer page's policy:** the named relays in `vercel.json`, and
   the policy tests with them. This is the step that changes §SW6, and the
   pull request says why as well as what (`CONTRIBUTING.md`).
5. **`/sites/`:** "Remove" that publishes, "Sign out of every site", and
   words that say when each takes effect.
6. **`spec.md`:** the record beside the capsules (§12), and §22 for the
   policy.

# TB9. What the owner decided (2026-11-19)

1. **May the signer's page contact relays?** Yes.
2. **Which relays?** The user's own, not a fixed list. The first proposal
   was a written-out list of the vault relays in the page's policy. The
   owner asked what would keep working without anyone maintaining a list:
   relays come and go, and a fixed list has to be re-released every time
   one does. So the policy is `connect-src 'self' wss:`, and the signer
   asks the user's own write relays (NIP-65) and BitLogin's vault relays
   together. What the fixed list would have bought was small: its relays
   are public, so anything sent to one can be read by anyone.
   - Up to four of the user's write relays are read by the window at Allow
     and sealed into the hand-off.
   - **The signer follows the list as it changes:** every check also reads
     their current kind 10002 and keeps it for the next check.
   - Only `wss://` addresses to a public name are carried: no credentials,
     query or fragment, no address written as numbers, nothing on this
     machine, and no name that only means something inside a private
     network. Where a public-looking name really leads is not something
     the signer can tell.
   - **The signer dials only these and BitLogin's own relays.** Nothing a
     site can say to it carries an address.
   - **A check needs two relays to answer.** One relay alone saying
     "nothing" is not believed. Dead relays cost nothing but time.
   - **Once a record has been seen, "no record" is not an answer.** A round
     that returns none, or only an older one, or one that cannot be read,
     is not a check, and the three-day clock keeps running. A record that
     ends the grant ends it whatever else is true of the round.
3. **How long may a grant go unchecked?** Checked on its first page load
   after Allow, then on every load (once a day until 2026-12-04); locked after three days with no check that
   succeeded.
4. **"Sign out of every site"?** Yes.
5. **Should the widget inside an application honour it too?** Not built.
6. **Longer memory again?** Yes, since 2026-12-04 (the owner, from NSWP's
   list of what BitLogin narrowed for privacy): a remembered site has no
   end of its own, and stays until taken back here or signed out of there.
   Until then: seven days for a site BitLogin did not know, as the backstop.

# TB10. What is built, and where it stops short

- The record, the rule, the merge: `embedded/takeBack.ts`.
- Written by the worker action `takeBack`, from `/sites/`. It reads the
  newest record on the relays and this browser's own copy of the last one
  it wrote, joins them, and publishes to the user's write relays and the
  vault relays. Two relays must accept it, or the page says nothing was
  taken back.
- Read by the worker action `signerCheck`, in the embedded signer.
- **Not built: finding live relays.** The signer uses the relays the user
  lists and BitLogin's own. It does not yet measure which relays are alive
  or look for better ones (NIP-66). An account whose relay list has gone
  stale relies on BitLogin's vault relays alone, and those were chosen by a
  release. Keeping a user's relay list alive is `docs/relay-broadcast.md`
  (§RB4, §RB8), a design and not built.
- **Follow-ups, from the NSWP session's review** (2026-11-19), not built:
  - **The sockets are opened by the worker that holds the key.** A relay
    client in a second worker with no key, handing over only finished
    events to verify and decrypt, would keep relay bytes away from it.
  - **Fewer relays asked.** Up to twelve are asked each day, and each
    learns that this key is online from this address. A handful, rotated,
    would tell fewer operators. It was left because BitLogin's own relays
    are not dependable enough yet for a check that needs two answers.
- **Not built: the widget inside an application.** An application that
  embeds the widget holds a full session, can sign anything, and is not
  reached by a take-back. It could also publish a newer, emptier record.
  Applications that sign in through the window cannot: BitLogin's own
  record names are refused to them, whatever they were approved for.
- **Tested** against mock relays in Chromium: a site allowed, taken back
  before its signer had asked, and found locked on its next page load;
  allowed again afterwards and still allowed; and one taken back after its
  signer had just asked, which keeps signing until the next day's check,
  as the page says. The day and three-day clocks are tested as arithmetic,
  not by waiting.
- **Tried on public relays** (2026-11-19, one run, a throwaway account,
  the built site served from the maintainer's machine with BitLogin's
  built-in relay list):
  - A site was allowed, then taken back at `/sites/`. Publishing took
    about ten seconds. The site's page was loaded again and its signer was
    locked about two seconds later.
  - Asked a minute afterwards, **ten of the thirteen built-in relays held
    the record.** The other three (relay.mostr.pub, nostr-pub.wellorder.net,
    relay.damus.io) did not accept a connection, as on 2026-11-18. None of
    the ten refused a record from a key it had never seen.
  - Not learned from one run: how long relays keep the record. On
    2026-11-18 one of them held half of what it had accepted minutes
    later. A record that every relay drops stops being found, and a signer
    that had seen it then locks within three days (TB9, answer 3), which is
    the safe way to fail and still a nuisance.

# TB11. The widget inside an application (design, 2026-12-09)

Decided to build by the orchestrator on the owner's word (2026-12-08, `docs/TODO.md`). This is the design, before code.

**What it is for.** An application that embeds the widget (`<bitlogin-auth>`) holds a full session at its own address:
the person typed their password into it there. A take-back today never reaches it. The owner's case is a lost or
borrowed device: the person takes the app back from another device, and the app's widget on the lost one signs out.

**What it can't be.** The widget runs in the application's own page, with the key, so the application's own code can
ignore a take-back, or publish a newer record with less in it. Nothing BitLogin does in that page changes that: an
application that embeds the widget is trusted with the account. So this is for an honest application on a device in
the wrong hands, not a guard against a dishonest one. The window's way (an application that signs in through the
window never holds the key, and BitLogin's own record names are refused to it) stays the one that is safe from the
application itself, and the docs keep saying so.

## TB11.1 How it works

- **Who checks:** the widget's own worker, as the embedded signer's does (TB5): when it takes up a kept session at a page
  load (one round shared by the frames of a page that load together, as there), hourly while the page stays open, and
  within seconds while it is visible (the same watch on the account's write relays, at most 4).
- **Which site:** the address the widget is on, as the browser gives it to the page (`location.origin`). A family's
  entry (`https://*.domain`) covers its sites, as for grants.
- **Since when:** the session's own sign-in time, `at`, kept with the session from now on. A session kept before this
  has none: it is taken as made at the start of time (1, since a record's `all_before` of 0 means none), so any entry
  naming the site, or any "sign out of every site", ends it. That costs such a person one sign-in, once, and never keeps
  alive anything a take-back meant to end. Its three days are counted from the first load that finds it.
- **Not on BitLogin's own pages:** at its own addresses (and its own pages under a local address while it is built)
  the widget is not checked: "sign out of every site" is pressed there, and doesn't sign the person out of BitLogin.
- **The rule** is TB3's, unchanged: ended where `all_before ≥ at`, or `sites` names this site with `before ≥ at`.
- **When it ends:** the widget signs out at that address, exactly as its own "Sign out" does: the kept session and the
  key are dropped there, and the application hears the widget's usual signed-out event. Nothing else is said to it.
- **When the relays can't be reached:** TB5's rule, three days. A session checked within three days keeps working; one
  that isn't is signed out there, and asked to sign in again. A check that is only waiting for another frame's round
  counts against nothing.
  A check that reached its relays (two, or the one asked) and found no record at all learned that nothing was taken
  back: for nearly everyone, so their sessions live on. A last check dated after now means the clock was moved back:
  it is checked at once, and nothing is counted against it for that (`widgetCheckDue`, `widgetCheckOutcome`). (Stricter would sign people out of apps whenever relays
  have a bad hour; looser would let whoever blocks the network keep a taken-back app alive.)

## TB11.2 How the person names the application

`/sites/` lists what was allowed at BitLogin's own address, in that browser. An application's widget runs at the
application's address, so BitLogin's pages never see it, and can't list it. Three ways to reach it:

1. **"Sign out of every site"** (`all_before`) reaches every application's widget too. Built already; nothing new.
2. **Recommended, new: "Take back another address"** on `/sites/`: the person types the application's address (as
   their browser shows it), and it is written into `sites` like any other entry. Nothing is published that wasn't
   before: the record is encrypted to the person's own key.
3. **Built (2026-12-09, D-T2):** the widget writes each application it signs in at into the person's own sealed record,
   so `/sites/` lists it on every device, under "Apps you signed in to", each with "Take it back":
   - its own record, kind 30078, `d` `bitlogin:signed-in-at:v1`, NIP-44 to the person's own key:
     `{v: 1, apps: [{site, at}]}`, each app at the time it was first signed in at, at most 200 (the most recent kept).
     Apart from the take-back record, so an older BitLogin writing that one can't drop it;
   - written only when the app is new to it: this browser keeps what it last knew of the record, so returning to an app
     asks nothing and writes nothing. The first sign-in or load of an app in a browser reads the record once;
   - never written blind: it is read first, from two relays at least, and joined; one that can't be read is not
     replaced;
   - not for BitLogin's own pages, nor a signer frame's session;
   - what relays see: that the record changed, and when; not which app.
   A take-back shown there is the latest that covers the app (its entry, or "everything before"). Signed in there again
   since, the app is signed in again: the line says so.

## TB11.3 A newer record with less in it

An application holding the key can publish a take-back record that leaves an entry out. Readers today keep the newest
record's time (TB5), not its entries. Recommended with this work: **every reader keeps the entries it has seen**, and
joins each record it reads with them: per site the latest `before`, and the latest `all_before`, as the writer already
joins its own copy (TB10). So a record with less in it can't undo a take-back that a reader had already seen: a signer
frame, the window, or another application's widget. One reached only by the emptier record is not helped, which is the
limit above.

## TB11.4 Tests, when it is built

- A widget signed in at an address; that address taken back from `/sites/` on another browser: on its next load the
  widget is signed out, and the application heard signed-out; while open and visible, within seconds.
- "Sign out of every site": the same, for two applications.
- Allowed again after a take-back (signed in again): still signed in at the next load.
- A session from before `at`: ended by an entry for its site, kept where none names it and no `all_before` is set.
- Relays unreachable: kept within three days, asked to sign in again after.
- A newer record with an entry left out: a reader that saw the entry still ends the session.
- "Take back another address": a typed address is cleaned to an origin, refused where it isn't one, and published.

## TB11.5 Decisions

Answered 2026-12-09 (the orchestrator, for the owner):

- **D-T1. Yes:** TB11.1, with the three-day rule. Built (the widget's worker `widgetCheck`, and `signerWatch` with
  `widget`).
- **D-T3. Yes:** readers keep the entries they have seen and join them. Built for every reader: the signer's check and
  the widget's keep the join per account, `bitlogin:take-back-seen:v1:<pubkey>`, in their own address's storage.
- **D-T2. Yes** to "Take back another address" on `/sites/` (built). **And yes** to the widget writing each
  application it signs in at into the person's encrypted record, as a later PR after it: written on change only (an
  application not yet in the record), so returning to an application writes nothing. Built (TB11.2, 3).
- **Order:** TB11.1 and D-T3 first, then the typed address, then the list.

# TB12. Signing out of BitLogin, and the sites signed in here (2026-12-25)

"Sign out" means out. What ends with it, in the browser it is pressed in:

- **A world on BitLogin's own sign-in** (docs/no-allow.md): at once, as before.
- **A site kept by an Allow, in the same storage:** at once, with no relay. The worker deletes the grants of the account
  that signs out before it says the account changed, so a world that takes up again what it has finds none. Pressed at the
  lock, every account kept here goes, and their sites with them. "Remove from this device" ends that account's sites too.
- **Everything else** can't be reached from that page: a site whose grant is in storage the browser keeps apart, BitLogin's
  other address, an application with the widget in its own page.

**The question.** The page gives the widget the sites allowed from it as this account (`signOutSites`, from the list of
allowed sites). The worker says which of them it keeps no grant for (`signOutAsk`). With none left there is no question.
Otherwise they are named, and the person signs out of them too, on every device (the take-back record), or leaves them.

- **Nobody waits for relays.** The record is read while the question is on screen. At the yes the session ends here at
  once; a signer of its own, with a copy of the key in memory only, adds the sites to the record and sends it, then is
  wiped. `signOutTold` says how it went. A browser closed before that hasn't told them.
- **The record is never signed unread:** what other devices took back must stay in it. With no relay answering, nothing is
  sent, and the page says that the sites weren't told, with a link to each.
- **Nor signed old:** read more than 20 seconds before the yes, it is read again first, in the background as well. What
  another device took back while the question stood open stays in it.

**What it doesn't know:** a list that was cleared, or one kept by another page of BitLogin's: a panel in a world lists what
was allowed in that panel. A site signed out of in the site itself is still on the list. A site allowed for one visit isn't
asked about: it ends with its page. At the lock nothing is asked, as the account can't be read.
