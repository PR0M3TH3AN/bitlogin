# The Sign-In Window and the Signer Hand-Off

**Document version:** 0.4
**Date:** 2026-11-19
**Status:** Implemented, and live at `https://bitlogin.network` since
2026-11-19 (pull requests #31 and #33): the **signer hand-off** (§SW4:
`worker/handoff.ts`, three worker actions, four methods on the headless
signer); the **embedded signer** and its rules (§SW5: `embedded/signer.ts`,
`embedded/policy.ts`, built as `bitlogin-signer.js`); the **window's
finding and handing over** (§SW3: `embedded/window.ts`, built as
`bitlogin-window.js`); and both pages on BitLogin's own site
(`/signer/`, `/connect/`), with the headers of §SW6; and the signer
**remembering a site** (§SW11: `worker/signerGrant.ts`), and the optional
lock, which covers the remembered session too (§SW12, §SW13; see the
CHANGELOG). NOT implemented, design only: adding a passkey to an existing
account (§SW7), profiles in the window (§SW14), and fewer presses for a new
site (§SW15).
The order of work is in `docs/TODO.md`.
**Depends on:** `docs/spec.md` §22.1, §22.4, §26.3; `docs/passkey-login.md`.

---

# SW1. The problem

`<bitlogin-auth>` runs as part of the page that embeds it. That page can
read the password as it is typed (§22.1), and the spec says so: the host
page is inside the trust boundary.

That is acceptable for one site trusted with one account. It gets worse
with every site added, because one BitLogin account is one identity
everywhere: the least careful site decides how safe the whole identity is,
and a Nostr key cannot be changed once it is taken. Nobody has to be
hostile. One injected script on one embedding site is enough.

Passkeys have the mirror-image problem: a passkey belongs to the site it
was made on, so the same person gets a different account on every site
(`passkey-login.md`, "Per-site scoping").

# SW2. The answer

§26.3 already points at it. **The password is typed, and the passkey lives,
at one address the user trusts: their sign-in address. Every other site
asks that address, and gets back a signer it can ask, never a secret.**

Two parts, both served by the sign-in address:

- **The sign-in window**: a real, top-level window with its own address
  bar. If the user isn't signed in there, they sign in there, with the
  ordinary widget. It shows which site is asking and for what.
- **The embedded signer**: a hidden frame of the sign-in address inside the
  asking site. It has no interface. The asking site cannot read it or
  script it. It answers requests to sign.

A browser walls off a site's storage when that site is embedded in another.
So the embedded signer starts with nothing, however signed in the user is
at the sign-in address. The window gives it what it needs: §SW4.

What the embedded widget is still for: the sign-in address itself, and a
site that is its own user's home.

# SW3. The window

1. The asking site opens the window at the sign-in address.
2. The window finds the sign-in address's own frame inside the page that
   opened it. A message addressed to the sign-in address's origin is
   delivered to nothing else, so a page posing as the signer hears nothing.
3. The frame tells the window which site embeds it, as the browser reported
   it. Never as the site says.
4. The window shows that address and what is asked, and waits for Allow.
5. On Allow, the hand-off (§SW4), and the window closes.

A window that finds no frame of its own origin offers no Allow.

**What this does not do** is make a fake impossible. A hostile site can
open a look-alike on an address of its own. The address bar tells them
apart, and so does a password manager, which fills a password in only at
the address it was saved for. BitLogin's passwords are generated (§9.2), so
they live in a password manager. A passkey cannot be phished at all.

# SW4. The signer hand-off (implemented)

The everyday key moves from the window's crypto worker to the frame's,
sealed between two throwaway keys, one made in each worker. The pages in
between carry a public key one way and ciphertext the other. The key is
never in a page's own memory (§22.4).

```text
frame worker    handoffBegin   -> recipientPublicKey            (throwaway)
window worker   handoffExport(recipientPublicKey)
                               -> { senderPublicKey, payload }   (NIP-44)
frame worker    handoffAccept({ senderPublicKey, payload })
                               -> { everydayPublicKey }
```

- **What moves:** the everyday private key, and a fixed purpose string
  (`bitlogin:signer-handoff:v1`). No vault root, no capsule events, no
  recovery material, no account id.
- **What results:** a **signer-only session**. It can `getPublicKey` and
  `signEvent`. Every other action is refused before it runs: decrypting,
  encrypting, exporting the key, the vault, changing the account, handing
  the key on again. The list is `SIGNER_ONLY_ACTIONS`.
- **Accepting writes nothing.** A hand-off writes nothing to the session
  cache or the public record. Whether it outlasts the page is a separate
  step, for the embedded signer alone: §SW11.
- **One at a time, used once.** The receiving worker's throwaway key is
  wiped when the hand-off is opened, or replaced if another is begun.
- **The sealing is not what protects against the asking site.** The browser
  does that, by delivering the message only to a frame of the sign-in
  address's origin. The sealing keeps the key out of the DOM thread on both
  sides. A caller that posts the result with a wildcard target has undone
  the design; `exportHandoff`'s contract says so.

A session that did not come from a password or passkey sign-in (an
extension, a bunker) has no key to hand over, and `handoffExport` refuses.

# SW5. What the embedded signer signs for a site (implemented)

Unlocking is not agreeing to everything. `embedded/policy.ts` is the list.

| | Kinds | When |
|---|---|---|
| Ordinary | A note (1), a reaction (7) | Once the user has allowed that site, in the window |
| Careful | A profile (0), a follow list (3), a deletion (5), a relay list (10002), and anything not named | Only with their say each time, on a page of the sign-in address. A profile, a deletion and a relay list can be put to them: §SW20. The rest is refused. A follow list is changed another way, for a site the user let (§SW16b); a save (37304) is written only by the signer (§SW16a) |
| Never | Private messages and their wrappings (4, 13, 14, 15, 1059, 1060); passes and room signals (27300, 27301); proofs of identity (22242, 27235); wallet and remote-signer traffic (13194, 23194, 23195, 24133); application data (30078), which is where an account's capsules live | Refused, whatever anyone says |

- **The signer finishes the event.** It sets `created_at` itself and adds
  `["nswp:world", "<the site's origin>"]`, dropping any such tag the site
  wrote. What is signed for a site says which site asked.
- **Limits:** 8,000 characters, 60 tags; three signatures a minute and twenty
  an hour for one site.
- **A refusal never says why.** Locked, over the limit, the wrong kind and
  a malformed request all answer `refused`, with the request's id and
  nothing else.
- **It lasts** until the site is told to lock (the user's own doing, from
  the site: signing out of it), or it is taken back (`docs/take-back.md`);
  it has no date of its own since 2026-12-04 (§SW11). Loading the
  site's page again does not end it: §SW11.
- **It loads itself again, once, if one of its files fails to arrive.** A
  deploy replaces the signer's files together, and a page caught between
  the old and the new would otherwise sit silent in a site that is waiting
  for it. The mark that it has done so is in its own address (`?again=1`);
  a second failure is left as it is.
- **Nothing is addressed to "any origin".** Every message the signer sends
  goes to the site's address as the browser gave it, or to this origin. A
  site learns the signer is there by asking `state` once the frame has
  loaded.
- **The asking site's address is the browser's word:** `ancestorOrigins`
  where there is one, and otherwise the origin of the first message from
  the embedding page. Never anything a message says.
- **It never restores this origin's own session.** What it takes up on a
  page load is only what it kept for the site it is in (§SW11). A site that
  shares a registrable domain with the sign-in address is treated like any
  other. A test reads the source for this.

Under the list is a floor BitLogin's worker keeps whatever a page does: a
handed-over session can sign and nothing else (§SW4).

The messages between a site and the signer, and between the window and
the signer, are those of NSWP-10 ("Signing from a world"), version 1, kept
exactly so that a site built against that works unchanged. The tag's name
comes from there too. Both are candidates for names of BitLogin's own in
the version an application's permissions will need (§SW9).

# SW6. What a deployment must set

- The embedded signer's page, and only that page, may be framed by other
  sites. It must have no interface.
- **The embedded signer's page may contact relays and HTTPS addresses,
  over TLS, besides its own address** (`connect-src 'self' wss: https:`).
  Until 2026-11-19 it could contact only its own address. The owner opened
  relays (`wss:`) so that a signer can find out whether its site was taken
  back (`docs/take-back.md`, which says what that costs). `https:` came on
  2026-11-25 with the VR way (`docs/vr-way.md`), whose wallet and files are
  answered from this frame, and since 2026-12-02 it also reads the world's
  own `/.well-known/nswp.json`, with nothing of the person in it. Every such
  fetch omits credentials and sends no referrer.
- The window's page must keep its link to the page that opened it (no
  `Cross-Origin-Opener-Policy: same-origin` on that one page). So must the
  headset page (`docs/pair-a-headset.md`), for the same reason: it finds the
  world's signer through its opener. It was served with the header from
  2026-11-25 to 2026-12-07, and found no world on the live site in that time.
- The sign-in panel's page (§SW19) may be framed by the clients BitLogin
  lists, by exact origin, and by nothing else; it may use passkeys.
- Every other page keeps `frame-ancestors 'none'` and the rest of the
  pinned headers. BitLogin's own demo is unchanged: it serves neither page.

# SW7. A passkey for an existing account (design only)

Today a passkey derives an account of its own (`passkey-login.md`). To let
someone who signed in with a password add a passkey, the passkey's secret
would wrap the existing account's credentials in a record of its own,
found by a locator derived from the same secret. That is a new capsule
profile, so it starts in `spec.md` and goes through the same review as the
vault. Until it exists, the window's "add a passkey" message can only
point at passkey sign-in as it is.

# SW8. Using it from a site

```html
<iframe src="https://<sign-in address>/signer/" hidden></iframe>
<button>Sign in with BitLogin</button>
```

The button opens `https://<sign-in address>/connect/` with `window.open`,
from a press, without `noopener`. The site then posts requests to the frame
and listens for its answers, checking that each came from that frame and
that origin, and verifying every signature it is handed. The NSWP kit's
`createWorldSigner({ at: { signer, window } })` does all of that, and its
flat demo (`docs/plans/signin-demo` in that repository) is a small site
that uses it.

On the window's page, a press on Allow in the first second is ignored: a
key meant for the site, pressed as the window came up, must not land on it.
For that time the button stands clearly faded, and comes up to full when a
press counts (assets/press-guard.js). It is for the eye alone: nothing moves,
no word changes, and such a press is never carried out later.

**An application** (§SW9) uses BitLogin's own client, which does the frame,
the window and the checking:

```js
import { createBitLoginClient } from "./vendor/bitlogin/bitlogin-client.js";

const bitlogin = createBitLoginClient({
  at: "https://bitlogin.network",
  permissions: { name: "My app", sign: [1, 7, 27235] }
});
await bitlogin.ready();                        // already allowed? then signedIn is true
button.onclick = () => bitlogin.signIn();      // from a press: it opens the window
const signed = await bitlogin.signEvent({ kind: 1, content: "hello", tags: [] });
```

It also has `nip44` and `nip04` (`encrypt`, `decrypt`), `decryptEvent`,
`signOut`, `state` and `onChange`. The client file imports two shared
chunks, so an application vendors BitLogin's whole build folder, as it does
today. If an application later wants more than the user approved, `state()`
says `needsMore` and it is not signed in until they are asked again.
Signed in, `state().remembered` says whether this browser keeps it (true:
signed in again when the page next loads) or it lasts this visit only
(false: "remember" unticked, the lock on, or nowhere to keep it). It is
absent from a signer too old to say (2026-12-14, the orchestrator: so a site
like BitPortal can tell the two apart without reading itself again).

# SW9. Applications (built on `beta`; not on `main`)

A note and a reaction are enough for a visitor to a world. They are not
enough for an application. This section is what an application may ask for,
how the user sees it, and how the signer holds the application to it.

**What is built** (2026-11-19, on `beta`): the permission set and its rules
(`embedded/permissions.ts`); the set carried inside the sealed hand-off and
kept with the grant (`worker/handoff.ts`, `worker/signerGrant.ts`); the
worker holding a handed-over session to it, with encrypting and reading
(`worker/cryptoWorker.ts`); the signer and the window (`embedded/signer.ts`,
`embedded/window.ts`, `/connect/`); and a client for an application to use
(`embedded/client.ts`, built as `bitlogin-client.js`). A browser test runs
the whole of it from an application on another origin. **Not built:** a
wallet connection (§SW9.9), and no application has been moved onto it.

**The requirement (owner, 2026-11-19).** Once a user has approved an
application, it signs and sends in the background, with no further prompt,
as applications do with the embedded widget today.

## SW9.1 What the applications ask for

Read from their code on 2026-11-19 (`bitvid`, `bitunlock`, `bitportal`,
`satisfied`, `AdZap`, `tessera`, `bitroad`). What the design has to carry:

- **A proof for a web request** (kind 27235): six of the seven, to their own
  origin or to `api.bitunlock.network`. Signed on timers, with nobody
  pressing anything: every one to four seconds while an order or a deposit
  is watched.
- **A proof for a file host** (kind 24242): four of them.
- **Their own data** in addressable events: kind 30078 under a prefix of
  their own (`adzap:`, `bitroad:`, `bitportal/`), or kinds of their own
  (30310 to 30316, 33600 to 33604). bitvid's video posts are kind 30078
  with no prefix at all.
- **Encrypting to the user's own key**, and reading it back: nearly all.
  AdZap reads the user's Cashu tokens this way.
- **Encrypting to one fixed service key** and reading its answers: the
  BitUnlock service, from three of them.
- **Messages with anyone:** bitvid's direct messages; bitroad's orders,
  which a seller reads from buyers they have never seen.
- **Kinds §SW5 calls careful:** profile (0), deletion (5), relay lists
  (10002, 10050), a mute list (10000). Nearly all of it from a press.
- **Bursts.** Satisfied signs every entry again at sign-in, a hundred or
  more in seconds, and eighty proofs a minute while an order runs. bitvid
  signs about twenty a minute in ordinary use.
- **A wallet connection** (bitunlock, Satisfied): asked of the widget
  today. Not in this section: §SW9.9.

## SW9.2 A declared permission set

An application says what it wants. The user sees it once, in the window.
The signer signs that and nothing else, for as long as the site is
remembered (§SW11).

```json
{
  "name": "Satisfied",
  "sign": [0, 5, 7, 24242, 30310, 30311],
  "appData": ["satisfied:"],
  "proofs": ["https://api.bitunlock.network"],
  "read": [30310, 30314],
  "peers": ["66be61cf…787d"]
}
```

- `name`: what the application calls itself. Shown second, after the
  address, and never instead of it.
- `sign`: the kinds it may have signed.
- `appData`: the names it may write and read kind 30078 under: prefixes of
  the `d` tag. Each must be a name a site could call its own: at least
  eight characters, ending in `/` or `:` (`"myapp:"`, `"nswp-agents/poc/"`).
  There is no `"*"`: a set asking for any name is refused whole
  (2026-11-24). Some names are never anyone's to ask for (§SW9.3).
- `proofs`: the other origins it may prove the user's identity to with a
  web-request proof (kind 27235). Its own origin is always allowed and need
  not be named.
- `read`: the kinds whose content it may have decrypted (§SW9.5).
- `peers`: fixed public keys it may encrypt to and decrypt from, outside
  any event (§SW9.5).

A set is at most 64 kinds, 8 prefixes, 8 origins and 8 keys. A set that is
malformed in any part is refused whole: there is no partial approval of
something the user was not shown.

**How it reaches the window.** The site tells the embedded signer what it
wants. The signer passes that to the window with the site's address, which
is still the browser's word and never the site's. The window shows both.
On Allow, the approved set travels inside the sealed hand-off (§SW4), from
one of BitLogin's workers to the other, and is kept with the grant
(§SW11). Nothing between the two workers can widen it.

**All or nothing, for now.** The window offers Allow and Not now. Ticking
some permissions and not others is not offered: an application that got
half of what it asked for fails in ways its user cannot see.

## SW9.3 Four tiers of kind

| Tier | Kinds | An application |
|---|---|---|
| Never | Remote-signer and wallet traffic (24133, 13194, 23194, 23195); room signals (27301); kind 30078 under a reserved name: anything starting `bitlogin` (BitLogin's own: the lock, what was taken back, the files and their keys, receipts, payment settings) or `nswp:governance:` (a world owner's guest and block lists) | Cannot ask. A set naming one, or a prefix covering one, is refused whole. And it is checked on every note, whatever was granted: no such note is signed, opened or, by its address, deleted for any site |
| Reserved | Passes and grants (27300, 27302, 27303) | Only the address they are reserved to may ask (§SW9.10). For any other site the set is no request at all |
| Sensitive | Profile (0), follows (3), deletion (5), mute and relay lists (10000, 10002, 10050), relay sign-in (22242), and reading messages (§SW9.5) | May ask. The window lists these apart, under a plain warning |
| Ordinary | Everything else | May ask |

- **A grant kept from before a rule tightened ends at once.** A site's
  remembered grant is read again each time it is taken up. One whose set
  no longer passes (any name, a name of BitLogin's, a short name, or a name
  another address keeps) is deleted, not narrowed: the site is signed out
  there and must ask again, and the window shows what it now asks. On the
  account's "Sites you allowed" page it is listed as ended by BitLogin,
  with the data names it had been allowed (2026-11-24).
- **Data names reserved to an address.** As kinds are (§SW9.10), a known
  application's own name under its visitors' keys is its alone:
  `bitportal/` (a visitor's BitPortal settings) only for
  `https://portal.bitblocks.network`. No other site may ask for it or a
  name covering it, nor have a note under it signed.
- **Never and Reserved are floors under the user.** No press makes these
  signable from a site they are not for. Kinds 27302 and 27303 give a world
  a terminal on the user's own computer; one careless Allow must not be able
  to give that away.
- **Reserved is what lets BitPortal's own sign-in move to the window.** It
  signs passes and grants, and its address is the one they are reserved to.
- **A world is unchanged.** A site that declares nothing gets what §SW5
  gives: a note and a reaction, under the old limits.

## SW9.3a When a site asks for more than it may have

A set a site may not hold at its address (it names a kind reserved to
another address) is never shown: the window asks the plain question, for a
note and a reaction. Two things say so (owner, 2026-11-20: "prioritize the
user experience"):

- **The window says it to the user.** "This site asked for more than it
  may have at this address. If you allow it, it can only do what is listed
  below." Without that line the user was shown a smaller question than the
  one the site asked, with no word of it, and then found things missing.
- **The answer to `want` says it to the site:** `taken: true` or `false`.
  It approves nothing either way. It lets an application fall back, or say
  so, before it opens the window. `createBitLoginClient` gives it as
  `state().canAsk`. A plain `state` answer never carries it.

**A local copy of BitLogin.** Where BitLogin itself is running at a local
address (localhost, a loopback address, or a private range) a site that is
also at a local address may hold the reserved kinds. Otherwise an
application that uses them could not be tried before it is live. The
window says so, and says to use a test account. At BitLogin's real address
nothing changes: the kinds are the named site's and nobody else's, local
or not. A named site is given exactly what it is named for, wherever
BitLogin runs.

## SW9.4 What the signer does to an event

- **Kind** must be in the approved set, and not Never.
- **Kind 30078:** its `d` tag must begin with an approved prefix, and never
  with `bitlogin:`.
- **Kind 27235:** every address the event names (`u`) must be of the asking
  site's own origin or an approved one. A proof with no address is refused.
  This is what stops a site from collecting a proof that works at someone
  else's server.
- **Kind 24242 is not bound to an address.** File hosts are the user's own
  choice, often several, and the proof commonly names none. It is approved
  as what it is, and the window lists it with the Sensitive ones: it can
  upload and delete the user's files wherever they are.
- **The time** is the site's if it is within ten minutes of the signer's
  clock, and the signer's own otherwise. Applications replace their own
  events and need the later one to win. An application that sent a time
  further off than that gets back an event with another: **read
  `created_at` from the event that comes back, never from the one that
  was sent.** This stops an application dating a note in the past or the
  future as the user.
- **The mark.** Every event is tagged with the site that asked,
  `["bitlogin:site", "<origin>"]`, except a seal (kind 13), which must have
  no tags. A world's notes keep the tag NSWP gave them.
- **The mark is the signer's to write.** Any tag named `bitlogin:site` or
  `nswp:world` on what an application sends is taken off before the
  signer's own is put on, so what comes back has exactly one. A site that
  could write the mark could say it was another site. An application that
  wants to name a world in an event uses a tag of another name.
- **One exception: a world grant (kind 27303) keeps its `nswp:world`.**
  There the tag is the grant's subject, the one world a terminal may be
  brought to, and NSWP's Bridge requires exactly one. It is kept only in
  that kind, which is signed only for the address it is reserved to; it
  must be exactly one tag naming an origin, or the grant is not signed;
  and the event still carries the signer's own `bitlogin:site`.
- **Size:** 100,000 characters of content, 2,500 tags.

## SW9.5 Encrypting and reading

A handed-over session refuses both today. For an approved application:

- **Encrypting** to the user's own key is always allowed: it gives nothing
  away. To another key it is allowed for a key in `peers`, and for the
  recipient named in an event the application may sign.
- **Reading is tied to an event.** The application hands the signer a whole
  signed event. The signer checks the signature, that the kind is in
  `read`, and for kind 30078 the prefix; then decrypts the content against
  the right key (the author's, or for the user's own event the key it was
  addressed to). An application approved to read its own drafts cannot read
  the user's Cashu tokens, because those are another kind.
- **The user's own event that names somebody** (a `p` tag) is tried
  against that key and then against the user's own. A note an application
  saved for the user alone is sealed to their own key whatever tags it
  carries; a `p` tag on one used to make it unreadable (found by the
  BitPortal session, 2026-11-19). Nothing more can be read this way: it is
  still one event, of a kind and a prefix the set may read.
- **`peers`** covers what is not in an event: an answer from the BitUnlock
  service arrives as a sealed envelope, not a Nostr event. Raw decrypting is
  allowed only against a key the user was shown.
- **Messages.** Reading kinds 4, 13 or 1059 is reading the user's private
  messages, and is Sensitive. The window says so in those words.
- **Raw decrypting against any key is not offered,** to anyone. It is
  indistinguishable from reading everything.

This changes what an application calls: `decryptEvent(event)` where it
called `nip44.decrypt(pubkey, ciphertext)`. Each of the owner's applications
has the event in hand where it decrypts.

## SW9.6 Limits

Counted across page loads (§SW11), per site, by what is being signed:

| | A minute | An hour |
|---|---|---|
| Proofs (27235, 24242, 22242) and the application's own data | 300 | 6,000 |
| Anything public and Ordinary | 60 | 1,200 |
| Sensitive, and the reserved kinds (27300, 27302, 27303) | 30 | 300 |
| Reading | 600 | 12,000 |

The reserved kinds were counted as public until 2026-11-19. They are a
pass that says who the user is, a terminal on a computer of theirs, and
access granted to a world: the window lists them as deserving a second
look, and they are now counted that way.

An application cannot raise them. They are sized to the bursts in §SW9.1,
with room, and are the owner's to tune.

## SW9.7 What the window shows

The address first, exactly as the browser gave it. Then the name the
application calls itself. Then, in plain words, what it asked for, with the
Sensitive ones apart:

> **satisfied.example** calls itself "Satisfied" and asks to, without asking
> again:
> - prove who you are to satisfied.example and api.bitunlock.network
> - save and read its own data
> - post reactions
>
> **And these, which can change how others see you:**
> - change your profile
> - delete your posts

The approval summary groups related actions within each category. It shows the exact
origin and uses a known name and mark only when BitLogin recognizes that origin.
An unfamiliar app’s own name is labeled as its claim. More info expands the full
list, account key, and supporting details. Sensitive actions, unusual scopes and
the choice to remember access stay visible with the summary.

A kind BitLogin has no words for is shown as its number, and says that
BitLogin does not know what it is.

## SW9.8 A session between "can only sign" and "everything"

The hand-off (§SW4) now carries the approved set, sealed with the key. The
receiving worker holds it, and refuses in the worker, whatever the signer's
page asks, anything outside it. A session without a set is what it was: it
can sign a note and a reaction and nothing else.

## SW9.9 Not here

- **A wallet connection.** Two applications ask the widget for one today.
  Through the window it is a question of its own ("let this site spend from
  this wallet"), and is not designed.
- **Asking each time.** §SW5 wanted Sensitive kinds asked for every time.
  That needs a surface inside the site, which is the lock's panel (§SW12).
  Until it exists, Sensitive kinds are approved once like the rest, and the
  warning in the window is what stands in for it.

## SW9.10 Decided by the owner (2026-11-19)

1. **Kinds reserved to named addresses: yes.** NSWP's passes and grants
   (27300, 27302, 27303) may be asked for only by BitPortal's address. Any
   other site that names one is given nothing, and the window shows it no
   question. Room signals (27301) stay Never for everyone.
2. **Sensitive kinds are approved once,** like the rest, under the window's
   warning, until the lock's panel (§SW12) gives somewhere to ask each time.
3. **The names stand:** the mark is `bitlogin:site`. The messages keep
   NSWP's envelope for now, with the new requests added to it.
4. **The limits in §SW9.6 stand.**
5. **Known applications: yes, as display only.** The window says "BitLogin
   knows this address" for a list shipped with the sign-in address
   (`KNOWN_APPS` in `embedded/permissions.ts`), and that it does not for any
   other. Being on the list changes nothing a site may do, except item 1.
   The list is changed only by a reviewed release.

# SW10. (Not used)

The number belonged to a section that moved. It is kept empty so that
references to §SW11 and later, in the code and elsewhere, stay right.

# SW11. Remembering a site (implemented)

The first version held the handed-over key in memory, so every load of the
asking site's page began locked, and the window had to be opened again. The
owner asked for that to stop (2026-11-19): being asked once for a site is
the point, and a window on every page load is not that.

A grant is for one site. Where the user chose "Allow every … site" in the
window, it is for a **family**: every site under one registrable domain,
with less allowed than a site's own grant. That is `docs/site-family.md`;
the rest of this section is true of both.

So the signer remembers. When a hand-off is accepted, the worker keeps a
**grant** for the asking site (`worker/signerGrant.ts`):

- **What is kept:** the everyday key, the site's origin, the date it stops,
  the name shown, and when the last signatures were made. AES-GCM, under a
  non-extractable key held by IndexedDB: the same protection at rest as the
  session cache (§21), and the same limits to it.
- **Under names of its own.** A grant is never read as a full session, and
  a full session is never written as a grant: only a session that arrived
  by a hand-off can be kept, and what is taken up from a grant can only
  sign (§SW4).
- **For one site.** The record is filed under the site's origin and names
  it inside; one moved under another site's name opens nothing. Another
  address of the same site finds nothing.
- **Unless the user unticks "remember"** (owner, 2026-11-19; the first
  rule that day was "only a known site, or one ticked", and was withdrawn
  the same day: every world is an unknown address, a headset cannot open
  the window, and the aim is one yes for a world and then no
  interruptions). The window shows the box ticked, for every site. Left
  ticked, the site is kept. Unticked, it is allowed for the visit: the key
  is held in memory, nothing is written down, and it ends when the site's
  page is closed or loaded again, and after twelve hours at the latest. The
  tick travels inside the sealed hand-off; the worker that opens it keeps
  nothing unless the seal says so. The signer's `state` reply says
  `remembered: true` or `false`.
- **No end of its own** (since 2026-12-04, the owner, from NSWP's list of
  what BitLogin narrowed for privacy: "Take your picks"). A remembered site
  stays allowed until the user takes it back on Sites you allowed
  (`docs/take-back.md`) or signs out of it there. Held as a date far ahead
  (9999-12-31), so everything that reads an end still can. Two keep one: a
  grant that lets a site read private messages (seven days, owner
  2026-11-20), and a headset's own key (Way 2, its grant's own end).
  Decided where the grant is kept, never by what a site asks.
  - **Grants kept before 2026-12-04** with an end of seven or thirty days
    are judged once per browser, by the moment this version first ran
    there (a marker, `bitlogin:signer-grants-open-since:v1`, written then).
    One whose end was later than that has no end from then on, and is
    written again so. One whose end was at that moment or before stays
    ended, and is removed when read; one press brings it back for good.
    Nothing that was off is turned on (the orchestrator, 2026-12-04).
  - Until 2026-12-04: thirty days for a site BitLogin knew, seven for any
    other, from Allow.
  - **Rolled back** to a version before this, every grant kept with the far
    date is deleted at its site's next load, and the site asks again: it
    fails closed. Sites you allowed shows such a row as ending in 9999 until
    it is taken back. `docs/VENDOR-ROLLOUT.md` says what to tell people.
- **Never while the lock is on** (§SW12): then every site is for one visit.
- **The count goes with it.** Three signatures a minute and twenty an hour
  (NSWP's own numbers, from its kit 0.28.0; they were six and sixty) are
  counted across page loads, so loading the page again is not a way round
  them. The count is written before anything is signed, one frame at a time
  (`worker/keptCounts.ts`, 2026-12-22), and kept apart from the grant. A site
  that signs as the account signed in to BitLogin, or as a family's guest, has
  no grant and is counted the same way, and signing out by itself doesn't
  begin its counts again.
  - **Passes** are counted apart: ten a minute and 120 an hour, as walking
    between worlds and loading a room again ask for one each time (it was two
    and ten for a site that was allowed, until 2026-12-22). A site that was
    allowed has a count of its own, apart from the one for the signed-in
    account and a guest where nothing was allowed.
  - **A refusal says why**: `why: "slow"` for a note or a pass asked too often,
    and `why: "unsaved"`, with words to show, where the browser couldn't write
    the count of a permission that outlives the page. A site allowed for one
    visit is counted in memory, and goes on.
  - **A turn frees itself**: the browser gives it back when its frame closes or
    its worker stops, and one not given in two seconds is gone on without.
  - **Only times of the last hour count**, and none more than five seconds ahead
    of the clock. What a frame remembers and what the browser holds are joined,
    each signature once.
  - **A list with nothing in the last hour is deleted**, at BitLogin's next
    start, whenever a count is written, and as an account signs out or is
    removed.
- **Signing out of the site forgets it.** `lock` deletes the grant.

**Where it lives** is the embedded signer's own storage. A browser keeps
that apart for each site the signer is embedded in, so the asking site
cannot read it, and what is kept for one site is not there for another.

**What it costs,** plainly:

- The key is at rest in the browser for each site the user allowed, where
  before it was only in the sign-in address's own storage.
- A site the user allowed can have notes and reactions signed whenever they
  have that site open, until they take it back, within the count. It cannot use the
  signer when they are not there: the key is in their browser, never with
  the site.
- **The sign-in address cannot list or take back these grants.** A browser
  does not let a page see what was stored for it inside other sites. They
  end by signing out at the site, by their date, or by clearing the
  browser's data. A list of allowed sites that can be taken back from one
  place needs a different design (a record on relays that every signer
  checks), and is not built.
- Where a browser gives an embedded page no lasting storage (some do, or
  clear it when the last tab of the site closes), nothing is kept, and the
  user is asked again, as before.

# SW12. An optional lock: a PIN, or the device's own unlock (partly built on `beta`)

**What is built** (2026-11-19, `spec.md` §21.5), at the sign-in address
and in the widget wherever it runs:

- Off by default. Turned on from the account screen with a PIN; the
  device's own unlock can be added, and is then offered first, with the PIN
  as the other way in.
- "Lock now". It also locks after fifteen minutes unused.
- **The PIN once, then every BitLogin page** (2026-12-09, docs/storage-access.md
  SA-D5; the owner: "zero friction moving from world to world"). Opened or
  turned on in one page, the lock is open in every BitLogin page in this
  browser: another world, a reload, a new window. It locks again, everywhere
  at once, at any of these:
  - "Lock now", in any BitLogin page;
  - fifteen minutes with nothing used anywhere;
  - five minutes after the last BitLogin page closes;
  - the browser closed and started again;
  - five wrong tries, which also remove the lock.
  So someone holding the device inside that time gets in with no PIN. Before
  2026-12-09 it also locked on every page load; that was taken out, because
  every world you walk into loads a fresh BitLogin page.
- Five wrong tries remove the lock and what this browser kept.
- The sign-in window asks for it before Allow.
- **While it is on, no site is remembered:** every site is allowed for one
  visit, whether BitLogin knows it or not, and the window shows no box to
  tick. So no key is at rest outside the lock.

**What is not built, and differs from the design below:**

- **The panel inside a site.** The design opens the lock in a panel the
  embedded signer draws. That needs the signer's page to have an interface,
  and every asking site to show its frame and allow it the passkey prompt.
  Not built. What stands in for it is the rule above: with the lock on,
  nothing is kept for sites, so there is nothing in a site to open. The
  cost is a visit to the window for each site each time, and nothing at all
  in a headset.
- **Sites remembered before the lock was turned on stay remembered** until
  their date or until signed out there. The sign-in address cannot reach
  them (§SW18).
- **It locked on every page load until 2026-12-09:** the key that opens it
  lived in the page's worker and went with it. Since then the lock-keeper
  holds it for every BitLogin page, as above, where BitLogin's own storage
  is (its own address; a world's frame the browser gives it). In an
  application that embeds the widget on its own address, each page load
  still asks.
- Not tried: a real fingerprint or face reader, Safari, a phone. The
  device's unlock was tested with a simulated authenticator in Chromium.

The design, as first written:

Decided by the owner on 2026-11-19: there should be a lock a user can turn
on, and a PIN should be one of the ways to open it. Some people want a PIN
for privacy at home, on a computer others can reach, and that is worth
having even though a PIN is not a strong gate.

**What it is.** Off by default: nothing gets slower for anyone who doesn't
ask. Turned on, what this browser keeps is locked until the user opens it:

- what the embedded signer remembers for each site (§SW11), and
- the sign-in address's own cached session (§21).

It locks when the browser is started again, and after a time unused. How
long is an open decision (spec §34, question 5, asks the same of an
unlocked identity); fifteen minutes is the suggestion to start from.

**Two ways to open it,** the user's choice when they turn it on:

1. **A BitLogin PIN.** The same on every device and browser, and nothing
   to set up beyond choosing it. At least six digits; longer, or letters,
   allowed.
2. **The device's own unlock:** a fingerprint, a face, or the device's PIN,
   through a passkey prompt the browser draws. Stronger, and it cannot be
   imitated by a site. It needs a device and browser that can do it.

**Where it is opened.** At the sign-in address, on its own pages. Inside a
site, in a small panel the embedded signer's frame draws: no window, and no
trip to the sign-in address. The site cannot read the panel.

**How a PIN wraps what is kept.** Two layers, both needed:

- the non-extractable device key (§21.2), as now, so a record is useless
  off this browser profile; and
- a key stretched from the PIN with Argon2id, the KDF already in use, with
  a salt of the record's own.

A count of wrong tries is kept beside the record. Past a small number
(eight is the suggestion) the record is removed, and the user signs in
again the ordinary way. Nothing is lost by that: the PIN is never a way
into the account.

**What a PIN does and does not do,** to be said in the interface where it
is turned on, and not only here:

- It stops someone who sits down at an unlocked browser.
- It does not stop malware on the device, or someone who copies the browser
  profile: six digits are quickly guessed, and a count kept in software can
  be put back. `second-factor.md` §SF11 says the same of software-only PIN
  wrapping.
- It is not a credential. It replaces neither the password nor the recovery
  phrase, opens nothing on any other device, and is never sent anywhere.
  Forgetting it costs one ordinary sign-in.
- A site can draw a look-alike panel and learn a PIN. What it learns opens
  nothing: the record it would open is in storage only this origin can
  reach.

**How the device's unlock wraps it.** A passkey made at the sign-in
address, used only as a wrapping key: the WebAuthn PRF output takes the
place of the PIN-stretched key above. It is **not** a passkey account
(`passkey-login.md`): nothing is derived from it but the wrapping key, no
capsule is made, nothing goes to a relay, and the derivation chain is
untouched. Losing it costs one ordinary sign-in. This is also the answer,
for one device, to "a passkey for an account that already exists" (§SW7),
with none of that section's new capsule.

Tried, with simulated authenticators, in the NSWP repository's
`docs/plans/in-game-identity.md` (Part 1): a frame of one site embedded in
another gets the same PRF secret as on its own page, in Chrome 157 and
Firefox 160, when the embedding page allows it
(`allow="publickey-credentials-get"`). Not tried: Safari, real devices, a
headset.

**What it changes elsewhere.**

- The embedded signer's page gains an interface, for this one thing. §SW6
  says it has none, and its policy allows no styles: both change, and the
  policy tests with them. The panel must be drawn only when the user's own
  press asked for something that needs it, never unasked.
- The embedding site must show the frame and allow it the passkey prompt.
  The site-to-signer messages gain a way for the signer to say "show me"
  and "I am done".
- Inside a headset session nothing but the world can draw, so no panel can
  appear there. The device's unlock, if its prompt can appear in a headset,
  is the only one of the two that could work there, and that is untested.
- This is key handling at rest: it starts in `spec.md` §21, and the pull
  request says why as well as what (`CONTRIBUTING.md`).

# SW13. The sign-in address remembers you (mostly exists)

It already does: a session is cached (§21), so for someone signed in there
a new site's window goes straight to the question, with no password. What
is new is only that the lock (§SW12), when it is on, covers this session
too. Then a new site is: the window, unlock, Allow. The password is typed
once for a device, and after that only if the lock's record was removed.

# SW14. Profiles in the window (design only)

Wanted by the owner (2026-11-19): several profiles on a device, natively.
It rests on `account-switching.md`, which is a design and not built: each
profile is a whole account of its own, with its own password, phrase and
identity, and the device keeps more than one signed in.

With that in place:

- The window says which profile it would allow a site as, and offers the
  others: "Allow as: Personal / Work".
- What the signer remembers for a site (§SW11) is for one profile. Allowing
  the same site as another profile replaces it.
- A site learns the public key of the profile it was allowed as, and
  nothing of any other: not that they exist, and not how many.
- With the lock on, one unlock opens the device's profiles, not one each.
  Whether a profile may have a lock of its own is an open question.

# SW15. Fewer presses for a new site (to explore)

Decided by the owner (2026-11-19): one press for a new site stays, for now;
ways to make it lighter are to be explored here.

What must stay: a site that has never been allowed is not connected
without the user doing something deliberate. A site connected silently
learns who its visitor is, and could sign as them, by their merely arriving.

What might go: the window. Two things to try, neither tried yet, and both
different from browser to browser:

- **The browser's storage-access permission.** A button the signer's frame
  draws ("Continue as Alice"), a press on it, and the browser's own
  question. If granted, the frame can reach what the sign-in address keeps,
  and no window opens.
- **The browser's federated sign-in.** The browser draws the choice of
  account itself.

Not to be built: a list of sites that are connected without asking. That is
the silent connection above, by another name.

# SW16. Who someone is, in a world (built on `beta`)

Asked for by the NSWP session on 2026-11-19 and agreed by the owner the same
day. A visitor who signed in at a world could post, but was a guest in the
room and was shown as a key: the world had no name for them, and no pass.

**The profile.** A name, a picture and a line about them come from one
place: their own signed profile (kind 0).

- BitLogin's worker fetches it at the sign-in address, while the question
  is being read, and believes it only as far as its signature goes. The
  newest one their key signed is used, even if it says nothing.
- The name is the one they show: `display_name`, then the older
  `displayName`, then the short `name`, the order BitPortal and other
  Nostr clients use (owner's decision, 2026-11-19).
- It is cleaned as NSWP cleans it: a name of one line and 48 characters; a
  picture only at an `https` address with no credentials, at most 300
  characters; a line about them of at most 280.
- It is sealed into the hand-off with the key, and kept with the site's
  grant. The embedded signer does not fetch it, then or later. (What it
  does ask relays, since `docs/take-back.md`: whether its site was taken
  back, and where the user writes.)
- The world never supplies it and never fetches it. A world still asks no
  relay about its visitors.
- If no relay answers within a few seconds, the site is handed the key
  alone and told the name the sign-in address knew, as before.
- A world and an application are both told (an application since
  2026-12-04, the owner, from NSWP's list of what BitLogin narrowed for
  privacy). An application is still held to the set the user read (§SW9)
  for what it may sign.

The signer's `state` reply now carries `name`, `picture` and `about` where
there are any.

**The pass.** A new request, apart from `sign`:

```
site   → signer   { nswp: "nswp-signer", v: 1, id, t: "pass", session: <64 hex> }
signer → site     { nswp: "nswp-signer", v: 1, id, t: "signed", event }   or   { ..., t: "refused", id }
```

The event is NSWP's room pass (kind 27300, `protocol/10-identity.md`):
`["nswp:session", session]`, `["nswp:origin", site]`, `["expiration", …]`,
then `name`, `picture`, `banner`, `about` where the profile has them. Content
empty.

- **The banner** (2026-11-30, for NSWP's Docent figure, whose chest may show
  it): kind 0's `banner`, by exactly the picture's rules: an `https` address
  with no credentials, at most 300 characters, anything else left out. It is
  sealed into the hand-off and kept with the grant as the picture is. A
  guest's pass carries none. Since 2026-12-04 (the owner, from NSWP's list
  of what BitLogin narrowed for privacy: the banner goes with the look) the
  signer's `state` reply carries it too, beside the picture, so a world can
  draw it before any pass; never a guest's. Until then a world read it from
  the pass only. A verifier that doesn't know the tag ignores it.

- **The site supplies the session key and nothing else.** Anything more it
  sends with the request is not read.
- **The origin is the one the hand-off was sealed for.** The site's address
  now travels inside the seal for every hand-off, so the worker that signs
  knows which site it serves without being told by a page.
- **Four hours,** from the signer's own clock.
- **Built and signed in the worker,** by an action that takes a session key
  and has no other input.
- **Refused** when the signer is locked, for an application, for a session
  key that is the identity key, for a hand-off that named no site (one made
  before this was built), and over the limit. A refusal says nothing.
- **Counted apart from notes** (owner, 2026-11-19, with NSWP's numbers):
  two a minute and ten an hour, across page loads, so that signing in does
  not use up a post.
- **`sign` still refuses kind 27300.** The never-sign list is as it was.
  A pass for some other site is still BitPortal's alone to make (§SW9.4).
- **The window says so** before Allow: the site can tell the other people
  there who you are, at that site only, four hours at a time.

What a pass lets a world do that it could not before: show the others in a
room this person's name and picture, with proof. What it does not: it is
good at no other site, the session key signs nothing on Nostr, and it ends
in four hours whether or not the site is still allowed.

Checked against NSWP's own `verifyRoomPass` at its `main` of 2026-11-19
(`99f51a4`): a pass built here is accepted for its site and refused for
another.

# SW16a. What a world keeps for its visitor: saves (built on `beta`)

Asked for by the NSWP session on 2026-11-20 (NSWP-12, kit 0.36.0) and agreed
by the owner the same day. A world can keep something with its visitor's
own account, so it is there on their next device.

Three more requests, for a site that declared nothing. All need the signer
unlocked for that site. Anything else is `refused`, with no reason.

```
site → signer   { ..., t: "save", slot, data }     signer → site   { ..., t: "signed", event }
site → signer   { ..., t: "find", slot }           signer → site   { ..., t: "found", d }
site → signer   { ..., t: "open", event }          signer → site   { ..., t: "opened", slot, data, at }
```

- **A save is a note of kind 37304,** signed by the visitor's key, with the
  content encrypted to that same key (NIP-44). Its tags are `d` and `alt`,
  and nothing else: no `nswp:world`, no `bitlogin:site`. Nothing on a relay
  names the world.
- **Where it is kept is the signer's to say.** `d` is
  `HMAC-SHA256(K, "nswp-save\n" + origin + "\n" + slot)`, in hex, where `K`
  is the NIP-44 conversation key of the visitor's key with itself. The
  origin is the site the hand-off was sealed for, never anything in the
  request.
- **A save is opened only for the world it is from.** The signature must be
  good and the visitor's own; the kind 37304; what is inside must name the
  asking origin; and `d` must be the address the signer works out for that
  origin and slot.
- **Limits:** 32,768 bytes of UTF-8; a slot of lower-case letters, digits
  and hyphens, 32 at most; six saves a minute and sixty an hour.
- **The count is the world's own,** by its exact address, whether it was
  allowed by itself or as one of a family (`site-family.md`). It is kept
  across page loads, and apart from notes and passes. Finding and opening
  are not counted.
- **No other way in.** `sign` refuses kind 37304 for a world. An application
  may not have it in a permission set, to sign or to read. Kind 30078 stays
  refused for a world.
- **Not for an application,** which keeps its own data under kind 30078.
- **The window says so** before Allow: the site can keep its own saves with
  your account; only you can read them.

All of it is done in BitLogin's worker (`worldSave`, `worldFind`,
`worldOpen`), from `embedded/saves.ts`. Checked against NSWP's vectors
(`vectors/saves.json` at `8400ac7`): every address, the sealed save, and all
seven opening cases.

What it costs: a world the user allowed can put up to about 2 MB an hour of
encrypted notes on their relays, under their key. A relay sees that this key
saved something, how big, and when.

# SW16b. Following from inside a world (built on `beta`)

Asked for by the BitPortal session on 2026-11-20 (NSWP-10 "Asking for
more", NSWP-14, kit 0.40.0), on the owner's decision of the same day:
"worlds no differently than a Nostr client. Some trust is required."

**What can be asked.** Every `state` the signer sends a world, locked or
unlocked, carries `offers`: the names it can be asked for (today
`["follows", "messages"]`). A world asks for nothing that is not there
(asked for by the BitPortal session, 2026-11-20).

**Asking.** A world sends `{ t: "want", more: ["follows"] }`. It approves
nothing. The signer remembers it and the window shows it, in BitLogin's own
words, with two buttons: **Allow, and let it change who I follow** and
**Allow without that**. Neither is the default. What was allowed comes back
in `state` as `more: ["follows"]`.

- **A short closed list of names** (`WORLD_MORE`), today one. A name not on
  it is dropped.
- **For one site, by its own address.** Never with a family: no family is
  offered beside it, and a family's grant never carries it. Never for an
  application, which is held to its permission set. A hand-off that mixes
  them is refused whole.
- **It lasts as long as the grant,** is kept with it, and ends with `lock`.

**Following.** The world then sends
`{ t: "follow", list, add | remove }`, where `list` is the visitor's newest
kind 3 event as the world found it, or null. The answer is `signed`, with
the new list, or `refused`.

A follow list replaces the last one, so a wrong one loses everyone its owner
follows. Before anything is signed:

1. **The list is theirs.** A real signature, by the visitor's own key, kind
   3, at most 20,000 tags.
2. **BitLogin looks for itself.** Its worker asks the user's own write
   relays and the usual ones for their newest follow list. A world's own
   choice of relays is not asked.
3. **A world that is behind is refused:** a list older than one a relay
   has, or older than the newest this signer has signed, been handed or
   found (kept by public key).
4. **"They have none" is believed once,** and only where a relay answered
   and had none. With no relay answering it is refused. NSWP lets a signer
   take a world's word here; BitLogin does not.
5. **One change:** one person added or taken out. Everything else is kept
   as it was and in its order. Following oneself, someone already followed,
   or unfollowing someone not followed is refused.
6. **No mark of the site** is put on it, and any on the old list is
   dropped: a follow list that named a world would say where its owner had
   been.

- **Limits:** six a minute and sixty an hour for one world, kept across
  page loads.
- **`sign` still refuses kind 3** for a world.

Checked against NSWP's vectors (`vectors/people.json`, `fromAWorld`, at
`13d5feb`).

Where it stops short:

- **A list handed over stands where no relay answers.** It is theirs,
  signed, and not older than any this signer has seen. In a browser that
  has seen none, with every relay down, an old list of theirs would be
  taken as the newest.
- **A first follow is refused while relays are down.** The world says so,
  and the person tries again.
- **The list of sites allowed** (§SW18) does not yet say which sites may
  change who the person follows.
- **Tried in Chromium only,** with made-up addresses and mock relays.

# SW16c. Private messages from inside a world (built on `beta`)

Asked for by the BitPortal session on 2026-11-20 (NSWP-10 "Asking for
more", NSWP-14 "Messages from inside a world", kit 0.42.1), on the owner's
words that day: "Yes more like a nostr client." The owner said "Yes, build
it" to this design the same day.

**This is the most a world can be let do.** A world let do this can read
every private message sent to the person that it can find, and write as
them to anyone. It shows the messages on their screen, and nothing here can
stop a world that means to send what it read somewhere else. A message that
was read can't be unread.

**Asking.** A world sends `want` with `more` naming `messages` (with
`follows` too, where it has that already: NSWP's kit sends everything it
holds plus the new one). The window asks about what is new, in BitLogin's
words, with the two buttons of §SW16b: **Allow, and let it send and read my
private messages**, and **Allow without that**. What the site already had
is said on the page and kept either way.

- **For one site, by its own address.** Never with a family, never for an
  application: the same rules as `follows`, and the same refusal whole.
- **Asked again after seven days,** however well BitLogin knows the site: a
  grant that carries `messages` is kept seven days (owner, 2026-11-20),
  where every other remembered grant has no end (since 2026-12-04).
- **Ended by `lock`,** with everything else.

**Three requests,** each refused unless `more` has `messages`:

```
site → signer   { ..., t: "seal", to, text }       signer → site   { ..., t: "sealed", message, seals }
site → signer   { ..., t: "unwrap", event }        signer → site   { ..., t: "message", message }
site → signer   { ..., t: "reach", relays }        signer → site   { ..., t: "signed", event }
```

- **`seal`.** The signer writes the message itself (kind 14, never signed):
  from the visitor, one `p` tag naming `to`, the words cleaned, the time
  now. It seals it (kind 13, no tags, NIP-44) to the reader and again to
  the visitor, signs both, and hands back the message and
  `seals: [forReader, forWriter]`. The world wraps each with a key of its
  own, used once, and sends them. Nothing else a world sends with the
  request is read. Writing to oneself is refused.
- **`unwrap`.** A kind 1059 wrap, for the visitor, with a real signature.
  The signer opens both layers and answers `{ id, from, to, text, at }`.
  `from` is the key that signed the seal: a message that says it is from
  anyone else is dropped. So is a seal with tags, anything that is not a
  message, and a message the visitor neither wrote nor is a reader of.
- **`reach`.** A kind 10050 list of where the visitor's messages reach
  them: up to four `wss` relays at public names, each once. No mark of the
  site is put on it.
- **A world is never given a key,** and can't have anything else encrypted
  or decrypted. `sign` still refuses kinds 13, 14, 1059 and 10050.
- **Limits, for one world:** ten sealed a minute and two hundred an hour,
  kept across page loads; six hundred opened a minute and twelve thousand
  an hour (a first look opens some hundreds in a row; this count starts
  again with the page); three `reach` a minute and twelve an hour.

Checked against NSWP's vectors (`vectors/people.json` at `4cde6bf`): all
seven `messages` cases, and the message and seals of `sealedForAWorld`.

Where it stops short:

- **The count on opening is not a wall.** A world let read messages can
  read them: the count bounds a runaway script, not a world that means to.
- **Taking it back** is taking the site back (§SW18): the list of sites
  allowed does not yet show or end `messages` by itself.
- **Tried in Chromium only,** with made-up addresses.

# SW16d. A score on a world's board (built on `beta`)

Asked for by the BitPortal session on 2026-11-20 (NSWP-15, kit 0.44.0), on
the owner's words that day: "Yes, scores first".

```
site → signer   { ..., t: "score", world, board, score, title?, format? }     signer → site   { ..., t: "signed", event }
```

- **A score is a note of kind 37306** with no words: `d` is
  `<world coordinate>/<board>`, `a` the world's coordinate
  (`37300:<publisher>:<d>`), then `board`, `score` (a whole number, zero or
  more, as text), `alt`, and `["nswp:world", <origin>]`. One for each
  person on each board; a newer one replaces it.
- **The signer builds all of it.** The world names its coordinate, a board
  and a number. Nothing else it sends is read. The mark is the site the
  hand-off was sealed for, as for a note: a board counts a score only where
  the mark is the world's own address, so another site can't post to it.
- **For any site the user allowed** that declared nothing. It is not asked
  for by name (§SW16b): a score is less than a note, which such a site may
  already have signed. `offers` and `more` are unchanged.
- **Six a minute and sixty an hour** for one world, by its exact address,
  kept across page loads, apart from notes.
- **`sign` still refuses kind 37306** for a world. An application that
  declares the kind has it marked `bitlogin:site`, as everything it signs.
- **The window says so** before Allow.

- **`title` and `format` are optional** (NSWP kit 0.46.0). `title` is what
  the board is called, one plain line of 60 characters at most; `format`
  is `"time"` where the score counts thousandths of a second, and anything
  else is a plain number. Given, they are written as
  `["board", id, title]` and `["score", n, "time"]`, and into `alt`
  ("Lantern Run: 42.5 s"), so the score can be shown where the world
  isn't. NSWP's kit checks that what comes back carries what it asked.

A score is a claim: nothing checks that it was earned. Checked against
NSWP's vectors (`vectors/scores.json`, `signed` and `signedPlain`), as they
stood on its `on-cards` branch on 2026-11-20, before that was merged.

# SW16e. An achievement held in a world (built on `beta`)

Asked for by the BitPortal session on 2026-11-20 (NSWP-16, kit 0.45.0); the
owner said "Yes, build it" the same day. Built as a score is.

```
site → signer   { ..., t: "achieve", world, achievement, title }     signer → site   { ..., t: "signed", event }
```

- **A note of kind 37307** with no words: `d` is
  `<world coordinate>/<achievement>`, `a` the world's coordinate, then
  `achievement`, `title`, `alt`, and `["nswp:world", <origin>]`.
- **The signer builds all of it** and writes the mark itself. `title` is
  made one plain line of at most 60 characters; with none left, nothing is
  signed.
- **For any site the user allowed** that declared nothing, six a minute and
  sixty an hour, counted apart from scores and notes. A world that shows
  more than six at once has the rest refused, and asks again.
- **`sign` still refuses kind 37307** for a world.

It is a claim: nothing checks that it was earned. Checked against NSWP's
vector (`vectors/achievements.json`, `signed`, at `cdb91a4`).

# SW17. Not covered

- Safari, and phones, where a window is a tab: not tried.
- An asking site that cuts its link to windows it opens: the window finds
  no frame, and offers no Allow.
- Spending. The wallet mode in which BitLogin pays and the site never sees
  the connection is `nwc-connections.md`'s broker mode, and is not built.

# SW18. The list of sites allowed (built on `beta`)

Asked for by the owner on 2026-11-19: one page showing every site that can
sign as them, when it last did and how many times, with a remove button.
Part of that can be built, and part cannot without a decision.

**Built:** a page at the sign-in address, `/sites/`. It lists every site
Allow was pressed for from this browser: the address, the name BitLogin
knows it by if any, which account, what it may do, when it was allowed,
when it ends, and whether it is remembered or was for one visit. The record
is written by the window at Allow, in the sign-in address's own storage. It
holds no key and lets nothing sign.

**Not possible from that page by itself** (see the end of this section
for what was built to get round the first):

- **Switching a site off at once.** What lets a site sign is the grant the embedded
  signer keeps (§SW11), in storage a browser walls off by the site the
  signer is embedded in. No page of the sign-in address can read or remove
  it. A site is stopped by signing out at that site, by its date, or by
  clearing the browser's data. The page links to the site for the first.
- **When a site last signed, and how often.** That count is in the same
  walled-off storage.

"Remove from this list" takes a line off the page and stops nothing.

**One press where the browser didn't keep it (2026-12-23).** A browser may let
go of what a site's frames keep once the site's last tab is closed (measured
in Brave 159 with its own defaults). The site then asks again, though this
list still has it as allowed. The window reads the list, says "You allowed
this site on <date>, but this browser didn't keep it.", names the account it
signs in, hands over the same again with what they bought, and closes: the
press at the site is the one press. Only for the same account and the same
address, only what was remembered with no end of its own, and never more than
was allowed: an application that wants more is asked about in full. Relays are
asked first whether it was taken back, and what can't be learned within five
seconds counts as no. A relay that says nothing is waited for two and a half
seconds, and two others that answer are enough, as for the check every site's
frame makes; the frame goes on checking afterwards. The date stays the one it
was allowed on, so a take-back since then still ends it. The whole question
comes, as before, after a sign-out at the site, with the lock on, after
"Remove from this list", and where another account was allowed there too:
which one is for them to say. A sign-out is remembered where the site's frame
keeps things: a browser that lets go of those lets go of it too.

**A real "remove" is built on `beta`** (2026-11-19): `docs/take-back.md`.
"Take it back" and "Sign out of every site" on this page publish a record
that every embedded signer reads and obeys. It is not instant, and the page
says so. What follows is how the choice was put:

1. **A record on relays that every signer checks.** The sign-in address
   publishes "this site is taken back"; the embedded signer reads it when
   it loads and forgets the site. It works everywhere and on every device.
   Its cost is the one §SW6 was written to refuse: the page that holds the
   key would have to be allowed to contact relays (`connect-src`), where
   today it can contact nothing but its own address.
2. **Shorter memory.** Thirty days becomes a few; a site that is used keeps
   being asked for now and then, and one that is not falls away soon. It
   takes nothing back at once, and costs presses.

Opening the site from the list and telling its signer to forget was looked
at and left out: the opened site would hold a link back to a page of the
sign-in address, and could send that page somewhere else.


# SW19. The sign-in panel: BitLogin inside a client that keeps the screen (built on `beta`)

Asked for by the owner on 2026-11-21, after trying BitPortal's shell (one
top-level page that shows the room, the Airlock and each world in a frame,
so the screen stays filled from world to world): "Make them a part of our
menu rather than an escape and click situation", and then: "Keep all of it
in app and not in a separate window. I want all of bitportal to feel like
one cohesive experience." The owner confirmed in this repository's session
that day: "Yes that's what I want. In world as seamless as possible."

Opening a window gives up a filled screen, so every new world used to cost
the visitor the screen, a second window and the screen again. The panel is
the window's own page, drawn by the client where the world's menu is.

## SW19.1 What it is

- **The same page.** `/connect/panel/` is made from `/connect/index.html`
  at build time (`packages/demo/build.mjs`), so the panel and the window can
  never say different things. Only the paths and the headers differ. The
  page knows which it is by its own address.
- **Shown by a listed client, never by a world.** `PANEL_CLIENTS` in
  `embedded/panel.ts` is the list, by exact origin: today
  `https://portal.bitblocks.network`. The panel's `frame-ancestors` is that
  list and nothing else, and a test pins the two together. `/connect/`
  itself stays `frame-ancestors 'none'`.
- **It finds the world's signer the way the window does** (§SW3), in the
  client's frames and in theirs, two levels deep, never deeper. The signer
  reports which site embeds it, as the browser told it. The client says
  which world the panel is for, and the panel takes only a signer that
  reports that world. With none, it offers no Allow.
- **The embedded signer is unchanged.** The panel is a page of BitLogin's
  own origin, as the window is, and everything after "found" is the
  window's: the question, the account chooser, the lock, the hand-off
  (§SW4), the remembered grant (§SW11), more permissions (§SW9.3a).

## SW19.2 What the panel and its client say

Messages are `{ bitlogin: "bitlogin-panel", v: 1, t, ... }`. They carry
nothing about the visitor: no key, no name, no account, no public key.

| From | `t` | Fields | Meaning |
|---|---|---|---|
| client | `hello` | `world?`, `mode?` | Which world asked, and what for: `"ask"` (the default when `world` is given), `"switch"` (the account chooser), `"account"` (the account pages; the default without `world`), `"files"` (straight to the person's file browser), `"wallet"` (straight to their ecash wallet). Sent again every few hundred milliseconds until `ready`. |
| panel | `ready` | | It heard a listed client, and its first screen is drawn (2026-11-24): its content's height has stayed still for 0.15 s, or 3 s have passed since the hello. Nothing is said to any page before the hello. |
| panel | `size` | `size: "menu" \| "tall"`, `height?` | The size it would like: the menu's, or taller for sign-in and the account pages; and how tall its content is, in CSS pixels. The first is said just before `ready`, once: a client showing the panel at `ready` shows it at the size its first screen needs, not grown as that screen draws itself. Sent again when that changes. The client decides, and clamps both. |
| panel | `close` | `allowed: boolean` | Done; the client removes the frame. Whether the world was allowed. The world learns the rest from its own signer. |

- The panel listens only to `window.parent`, and only where the browser
  says the message came from a listed client (`panelClientAllowed`). A
  local copy of BitLogin answers only a local client, and the real address
  never answers a local page.
- The client frames `https://bitlogin.network/connect/panel/` (with the
  trailing slash: without it the window's headers apply, and framing is
  refused), with `allow="publickey-credentials-get https://bitlogin.network;
  publickey-credentials-create https://bitlogin.network"`. One panel load
  per question: for the next, the client loads it again.

## SW19.3 Signing in, in the panel

Everything is in the panel, by the owner's choice, including a typed
password. The panel's own headers allow passkeys
(`publickey-credentials-get=(self), publickey-credentials-create=(self)`).

- **Storage.** The panel is a frame of BitLogin's origin under the client's
  site, so a browser gives it storage of its own, apart from what
  bitlogin.network keeps when visited directly. Someone signed in at
  bitlogin.network is not signed in in the panel: they sign in once there,
  and the panel remembers them for that client, as the sign-in address
  does. The signer frames inside the client's worlds are under the same
  site, as before.
- **A passkey works in the frame** where the browser allows it and the
  client delegates it: tested in Chromium with a virtual authenticator
  (creating a passkey account in the panel's frame; signing in again with it there is not yet tested). Not yet tried: Brave, Firefox,
  Safari, and real platform passkeys.
- **A browser that keeps nothing for a framed page** (third-party cookies
  or site data blocked, some private windows; 2026-12-09, D3 of
  `docs/panel-on-phones-and-headsets.md`): the panel checks, as it opens,
  that it can write to IndexedDB. Where it can't, it shows one plain
  screen, "Sign in in BitLogin's own window", and its one button opens that
  window in the same press: at BitLogin's own address for the person's own
  pages, and for a world's question a window that answers that world's
  signer, found beside the panel (`findEmbeddedSigner` `viaPanel`, taken
  only where its opener is BitLogin's own panel). Only then is the client
  told, `{ t: "no-storage", opened: true }`, and it closes the panel. A
  client that never hears it leaves the plain screen up, which still works.
- **A browser that clears a framed page's storage when the client's last
  tab closes** (Brave does this for third-party storage) signs the visitor
  out of the panel each time. With a passkey that is one press. Not yet
  measured.

## SW19.4 Everything else, in the panel

"My account" (it said "Account and more" until 2026-12-10) opens the whole widget, as the account page has it:
switching and adding accounts, the lock, changing the password, the
recovery phrase, the key, the recovery file, the relays' health, and the
vault of connections. A client may open the panel for this alone
(`mode: "account"`). Everyday steps are up front; this is behind the one
button.

## SW19.5 What it costs: the threat model

- **There is no address bar.** The window's defence against a look-alike
  is the address bar (§SW3). A panel has none, and a filled screen shows
  none anyway. A hostile world can draw a copy of the panel inside its own
  frame, whatever BitLogin does, and ask for a password or a recovery
  phrase. What still tells them apart: a passkey, which can't be phished; a
  password manager, which fills only at BitLogin's own origin; and
  BitLogin's passwords being generated (§9.2), so they live in a manager.
  The panel says this where a password is typed ("A world can draw a copy
  of this panel… if your password manager offers nothing, stop"), and
  where the recovery phrase and key are shown. A recovery phrase typed into
  a copy has no such protection. That is the risk the owner accepted.
- **The client is trusted with the panel.** A page that frames the panel
  can cover it, shrink it or slide it under a press. That is why only a
  listed client may frame it, and never a world: the client is a top-level
  page the world inside it can't script. A client that is compromised could
  do to the panel what a hostile site could do to any framed page. It still
  can't read the panel, the key or the session: those are BitLogin's
  origin's, and the browser keeps them apart.
- **A press too soon is ignored,** as in the window: Allow does nothing for
  900 ms after the question appears.
- **The client learns only that the panel closed, and whether the world was
  allowed.** It hears nothing a world couldn't learn from its own signer.

- **Signed in means signed in (the owner, 2026-12-16; docs/no-allow.md).** A signed-in visitor whose frame has
  BitLogin's storage gets no per-world Allow. Any site with BitLogin's frame can then react, keep its own saves, and
  send chat, room and DM lines as them with no press; posting, profile, follows and files ask on BitLogin's own confirm
  (with "Don't ask again in this world"), and paying always asks. The owner: "We can always add this back in later if
  we need to". See no-allow.md NA4 for the whole cost.

## SW19.6 Not built yet, and not yet tried

- **Tried:** Chromium, Firefox and WebKit as Playwright ships them, with a
  password account made in the panel (sign-up, Allow, the world signs, and
  the panel still knows them after the client's page is loaded again); and
  Chromium with a virtual passkey. **Not tried:** Brave, Safari on a real
  device, a real platform passkey or password manager in the frame, and
  signing in again with an existing passkey in the frame.
- **Phones and headsets,** where BitPortal does not yet use the shell: the
  world opens the window as before. A world framing the panel itself would
  mean listing world origins, and the clickjacking question again: a
  separate decision.
- **Ecash (NIP-60)** is `docs/ecash.md`.

## SW19.7 The private key, in the panel

In the panel's account pages the widget is given `fresh-secrets`: "Reveal
private key" works only within five minutes of a proof of who is there (a
sign-in, or the lock opened with its PIN or the device). A session taken up
from what the browser kept, or a switch between kept accounts, is not
proof. Otherwise the widget says so and offers to sign out, so someone who
finds the panel open cannot read the key off it. `/connect/` opened by its
own address is the same account page, and asks the same
(`docs/account-at-its-own-address.md`). The integrators' demo, `demo.html`,
is unchanged. The recovery phrase is shown only while an
account is being made, as everywhere.

## SW19.8 A panel kept between openings: `show` and `hide` (built on `beta`, 2026-11-23)

A client may keep the panel's frame between openings, hidden, instead of
loading it anew each time (docs/panel-speed-2026-11-23.md). It then says:

- `{ bitlogin: "bitlogin-panel", v: 1, t: "show", mode, world? }`: show it
  again, for that mode, with the same meanings and checks as `hello`;
- `{ bitlogin: "bitlogin-panel", v: 1, t: "hide" }`: it has been hidden.

They are taken only from the page that said `hello`, at its exact origin,
and from the panel's own parent window. Anything else is ignored.

The panel says `{ t: "busy", busy: true }` in the same envelope when
something starts that would end badly if its frame went, such as a payment,
and `{ t: "busy", busy: false }` about a second after it is over and its
answer is given. Shown or hidden, only when it changes, and never what it
is. A client may keep a hidden busy frame for a while when its visitor goes
to another place, and sets its own limit: a frame that ends badly never
says it is over. One that says `ready` again starts as not busy.

**The contract: what a hidden panel may and may not do.** The panel holds
the visitor's session in its worker, exactly as an open panel does.
Keeping it changes nothing about how long that session lasts.

- **While hidden it listens only for `show`.**
  - A question a world had put to the person is answered "no" when the
    panel is hidden.
  - Every screen is put away. It answers no world's question, and runs no
    wallet or file action. The wallet stops checking for sats that arrive.
  - It signs nothing.
- **After five minutes hidden, its worker is let go.** That worker holds
  the session, and a new one starts at the next `show`.
- **On sign-out, its worker is let go at once.** The lock is checked again
  at each `show`, as at each opening.
- **A panel kept across a release brings itself up to date** (2026-11-24).
  The owner met this: he was signed in, and the wallet wouldn't open until
  he reloaded. Code for the wallet, Files and Purchases is fetched only
  when they are opened, and a page from one release then ran the next
  release's code against its older page. The panel isn't controlled by
  the service worker (only BitLogin's own front pages register it), so
  nothing kept a release together.
  - Each build has an id, in every page (`<meta name="bitlogin-build">`)
    and in `build.json`.
  - At each `show`, the panel asks `build.json` which build is served,
    waiting 1.5 s at most. If it is a newer one, the panel reloads itself
    and comes back to what it was shown for.
  - What it was asked is kept for a minute in its own session storage:
    the client's address, already heard from and checked, and the mode.
    It still speaks only to that address and hears only from it. Nothing
    is in hand at a showing, since every screen was put away when it was
    hidden.
  - Opened from the account page of a panel left open, where something
    may be typed, the page says "BitLogin has been updated since this page
    was opened", with one press that reloads it and opens what was asked.
  - Nothing new in the protocol: a client sees the same frame say `ready`
    again, which it already ignores, and then its sizes.
  - At a `show`, the panel says `size` at once, with the size it last
    said, before it checks its build. A client waits only a moment for
    that: BitPortal's shell gives 1.5 s, then takes the kept frame for one
    that doesn't know `show`. The check may take as long on a slow line.
  - **What a client does:** a `ready` from a kept frame the client holds
    hidden is answered with `hide`. A `hide` sent while the panel was
    reloading itself reached no page, and only the client knows the frame
    is hidden. (BitPortal: its PR 231.)
- **With the lock on, Files, the wallet and Purchases ask for the PIN in the
  panel itself, then open** (2026-11-24). The account widget has a worker of
  its own, and a PIN typed there opens that worker alone. Straight after it,
  the wallet used to say "Sign in first", as if nobody were signed in.
- **Each time it is shown, a press in the first 0.9 s is ignored**, as
  Allow ignores one, so a press meant for the world can't land on Allow,
  Pay or Send.
  Every button in the panel stands faded until then, the × too.
- **The client can't read it.** It is another origin, as before. Hidden or
  shown is the client's to say; the panel takes it at its word, and gains
  nothing from it.

**When the account here goes, the panel says so.** On sign-out, or when
the lock closes the session, the panel tells its client, shown or hidden:

- `{ bitlogin: "bitlogin-panel", v: 1, t: "gone", why: "signed-out" }`
- `{ bitlogin: "bitlogin-panel", v: 1, t: "gone", why: "locked" }`

It carries nothing about the account: not who, not which key, not when.
A client keeping the panel should remove the frame when it hears it; the
panel has already let its worker go. A client reads only `why`, and only
those two words. (Added on `beta`, 2026-11-23, for BitPortal's shell.)

A client that doesn't keep the panel goes on as before: a new frame and a
`hello` at each opening.

# SW20. Asking the person: careful kinds, and a wallet (built on `beta`)

**Added 2026-11-21:** `tip`, `buy` and `have` join this family, and `pay`
is held to a limit. They are in `docs/paying.md`, with the exact messages.
The panel takes `mode: "library"` (§SW19.2) for what a person has bought.

A site the user allowed can have a note and a reaction signed without
asking (§SW5). Two more things can now be **put to the person, each time,
on a page of BitLogin's own**: the panel where a client shows it, the
window otherwise. Nothing here is ever done without a press on that page.

| The site sends its signer | The signer answers at once | And later, under the same `id` |
|---|---|---|
| `{ t: "propose", id, event }`: a profile (kind 0), a deletion (5) or a relay list (10002) | `{ t: "asking", id }` | `{ t: "signed", id, event }`, or `refused` |
| `{ t: "wallet", id }` | `{ t: "asking", id }` | `{ t: "wallet", id, uri }`, or `refused` |
| `{ t: "pay", id, invoice }`: a Lightning invoice, paid from the person's own ecash wallet (`docs/ecash.md`) | `{ t: "asking", id }` | `{ t: "paid", id, preimage? }`, or `refused` |
| `{ t: "file-save", id, name, type, bytes, private? }`: a file to keep in the person's files (`docs/files.md`) | `{ t: "asking", id }` | `{ t: "file-saved", id, name, size, private, url? }`, or `refused` |
| `{ t: "file-pick", id }`: one of the person's files, of their choosing | `{ t: "asking", id }` | `{ t: "file", id, name, type, bytes, url? }`, or `refused` |

On `asking`, the site has BitLogin's page shown: it asks its client for the
panel (`hello` with its `world`, §SW19.2), or opens `/connect/`. The page
finds the signer as always, is told what is waiting and which account the
site is signed in as, shows it, and brings back the answer.

- **Only for a site already allowed.** An application the user approved
  may ask too (BitPortal's own room is one): asking widens nothing it may
  do on its own say, because every answer is a press on BitLogin's page.
  Not a wallet: an application asks for one through the widget, at its own
  address. Anything else answers `refused`.
- **One question at a time,** dropped after five minutes. A payment, a tip, a
  purchase or a note that stands in an open window or panel of BitLogin's is
  not ended by the next question: that one is refused with `why: "open"`, and
  the client brings the open window to the front (`embedded/openAsk.ts`). Any
  other question is ended by a new one. One nobody was shown, or whose window
  was closed, holds nothing up. Two a minute and ten an hour for each kind of
  question.
- **A window counts as open** only if it said hello and still answers its
  signer (`there`): a browser calls a crashed window open. One that was
  blocked, closed, crashed or loaded with something else holds nothing up.
  It has 0.7 s to answer. Once it was pressed it is asked four times in a
  row before it counts as gone: it may only be slow, with money on its way.
  Nor does a panel its client put away and kept, but while money is still on
  its way: then the words are "A payment is still on its way. Try again in a
  moment."
- **At the press, before any money goes,** BitLogin's window asks its signer
  whether the question still stands (`begin`, `begun`). Where the site no
  longer waits, nothing is paid and the window says so. It waits fifteen
  seconds for that answer; where none comes (a phone may let the page behind
  it sleep) nothing is paid, and the same button can be pressed again. From then on the
  window has a name of its own, so a sign-in, a change of account or a page
  loaded anew opens beside it, never over it.
- **What the site is told:** `{ t: "refused", id, why?, words? }`. `why` is
  "declined" for the person's own no with nothing paid, "open" for a question
  that was not put because an earlier one stands, "slow" for one that was not
  put because the site asked too often, with nothing paid, and "unclear" where
  it was pressed and how it ended isn't known. Treat anything but "declined"
  and "slow" as not confirmed. A site signed out of meanwhile hears "unclear"; the window says
  how it ended.
- **From the client,** `options.why` is told "declined", "slow", "open" or
  "unclear" before the answer `null`. `null` means not confirmed: look before you ask
  again.
- **The embedded signer signs none of it.** Its session still signs a note
  and a reaction and nothing else: the worker's floor (§SW4) is unchanged.
  A careful kind is signed by the session of BitLogin's own page, after the
  press, and passed back through the signer, which hands it to the site
  only if it is exactly what was put to the person: signed by the account
  the site is signed in as, the same kind, words and tags, and timed now.
- **Marked with the site,** like everything signed for one
  (`["nswp:world", origin]`).
- **Not a follow list** (kind 3): a whole list signed for a site could
  unfollow everyone; following is one person at a time (§SW16b). Not a
  never-kind. Not anything unnamed.
- **From an application, through the client** (`bitlogin-client.js`):
  `client.propose(event, { show? })` and `client.pay(invoice, { show? })`.
  The client sends the request and, on `asking`, has BitLogin's page shown:
  `show()` is called once, and returns true where the host showed it itself
  (its shell's panel); otherwise the client opens the window. It resolves
  with the signed event, checked to be what was asked, or the proof of
  payment; or null.
- **A profile is shown as what would change,** against the newest profile
  relays hold: each field changed, added or removed, with what it was, and
  how many stay as they are. Where the current one can't be read in five
  seconds, the whole new profile is shown, and a line says so.
- **Said in words** (`embedded/careful.ts`): a profile field by field, with
  "this replaces your whole profile" and a word about the lightning
  address; a deletion's notes, and that it can't be undone and reaches
  beyond this world; a relay list's relays, and what a wrong one costs.
- **The same account.** If the page is signed in as another account than
  the site, nothing is shown and the site hears `refused`.

**A wallet** is the widget's own wallet step (`nwc-connections.md`,
`vault-ux.md`), in reveal mode, said plainly: the site receives the
connection and can spend within the budget the wallet enforces.

- **Bitcoin Connect first, a pasted NWC connection second,** as the widget
  has always offered. A connection already made for this site is offered
  with one press.
- **Bound to the site's address,** the one shown on the page. The worker
  takes a named site (`site` on `vaultSaveNwc`, `vaultFindForOrigin`,
  `vaultRevealNwc`) only where it runs at one of BitLogin's own sign-in
  addresses (`SIGN_IN_ADDRESSES`, or a local copy). In a vendored copy at
  an application's address a named site is refused, as before: a host can
  never be handed a wallet the user connected to another site.
- **Bitcoin Connect may open a wallet's own page** to approve the
  connection. That is the wallet's doing and leaves a filled screen;
  pasting a connection does not.
- **The site's kit has to use what it is given.** That, and the name of
  these two requests in NSWP-10, are the NSWP session's.

# SW21. The window as a panel in a headset (built on `beta`, 2026-12-10)

**Asked:** NSWP `docs/backlog/bitlogin-window-in-vr-where-windows-work.md` (the owner, 2026-12-10: "Yes, build it
now"). Where a headset's browser shows windows in VR (BitBrowser: `nswp.can("windows")`), a world's Sign in opens
BitLogin's ordinary window, the one a desk gets, in place of the phone page. BitBrowser shows it as a panel over the
world. **Since BitBrowser's build 2026-12-28-files** the panel is laid out at 1104 by 676, with "Close" and the page's
true address in the browser's own bar above it; before that it was 480 by 760. The kit chooses which way to offer; this
is BitLogin's half: the window works there.

**What is built.** In a headset's browser (`inHeadsetBrowser`, `embedded/headset.ts`: Wolvic, BitBrowser in a headset, the Quest's
own browser, Pico's, by the browser's own word for itself, which changes only layout and where sign-in opens):
- **Approval layout.** The client requests 1140 by 760 for a headset popup. At 740 CSS pixels or more,
  a headset or embedded panel shows the origin and account beside the summary, with the decision below.
  The host controls the actual size. BitBrowser's panel, at 1104 by 676, gets the two beside each other; an older
  BitBrowser's, at 480 by 760, gets the stacked layout.
- **Larger.** The page's type is a fifth larger (`html.headset`), and the widget's too (`data-headset`, a `zoom` of
  1.2). Every target is at least 44 px whatever the pointer reports, since a laser pointer may count as a fine one.
- **The password first.** The widget is given `start="sign-in"`: where nobody is signed in and no account is kept
  in this browser, it opens at the password form with the login name focused, so the headset's keyboard comes up at
  once. Where an account is kept, its "Continue as" comes first, as at a desk.
- **A passkey where the platform has one.** `passkeyAvailable()` asks the browser, without a ceremony
  (`getClientCapabilities`, else `isUserVerifyingPlatformAuthenticatorAvailable`). A Quest has no Google Play
  services, so it answers no, and no passkey is offered there. Where it answers yes, "Use a passkey instead" is shown
  under the password form. Shown or hidden in place, never by drawing the form again, which would empty a field.
- **Closing, as at a desk.** Signed in, the site's question comes; on Allow the window tells its opener and closes
  itself. Nothing about that changed.

**Not changed:** a desk's or a phone's window; what a world may have; the phone's ways (`/headset/`) for a browser
that can't show a window in VR.

**Tried:** `e2e/headsetWindow.e2e.test.ts`, a browser saying it is BitBrowser at 480 by 760, with the platform
answering no passkey, then yes. **Not yet tried on a Quest:** whether the panel goes by itself after a yes, and whether
the world hears "not now" when "Close" in the bar is pressed.

---

# SW22. How a question ends (2026-12-25)

**Asked** (the owner, 2026-12-25): a window that closes by itself once it has done what it was opened for, says that it
worked, and always shows a way out.

**What is built.** One table, `packages/demo/public/assets/endings.js`, says for every question what the person sees when it
is over: a tick or none, the words, the buttons, and when it closes. `connect.js` shows it in one place (`#ended`).

- **The press is answered on the button.** It says what is going on ("Posting…"). The card stays until the site has said
  that it took the answer: never an empty window.
- **It worked:** a tick, a few words ("Allowed.", "Signed in as Ada."), and the window closes by itself: after 1.2 s, 2 s in
  a headset, 2.5 s for a payment and 3 s for one in a headset, counted from when it is in sight. A press on it closes it
  sooner. It stays only where there is something left for the person
  to do or to read, such as a receipt that couldn't be kept.
- **The site's next question may come while an ending stands.** It is put in the same window: from the moment that window
  sets out for it (`beforeunload`), the ending closes nothing any more. The question then has its own time to be read. After
  a payment it gets a window of its own instead: a window that Pay was pressed in goes by another name, so nothing is loaded over it. A
  window closed before the question was on screen says nothing of the person: the site isn't told that they said no.
- **BitLogin names a result only where it did the thing itself.** A follow, a post, a deletion and a world's list are signed
  here and sent out by the site: they end in "Sent to BitPortal.", by the name BitLogin knows that address by, or the
  address. What came of them is the site's to say.
- **Done here, and the site didn't get it:** a look that is changed, an item that is out and a file that is saved are said
  to be so, whether the site refused the answer or is only silent ("Published. This site doesn't know it yet.").
- **It didn't:** the line says what did not happen, and stays. "Try again" is there only where a second try can't do it
  twice. Until they press Close the site is still waiting, so a second try can still answer it.
- **A look or an item that no relay has confirmed** is sent again as the same signed note (`lookSave`, `itemSave` take a
  note that is signed already, check that it is this account's own and unchanged, and publish it as it is).
- **Nobody knows:** the line says so and says where to look. No "Try again". After a payment nobody is sure of, "Open
  wallet" stands beside Close: it opens the wallet, and offers nothing to be paid again. Close on a purchase's own card
  tells the site and closes the window: there is no second card.
- **Money** keeps its own rules (`paying.md`); only the end of it looks like the others.
- **The way out** reads "Not now" on every question ("Don't pay" where money is asked for, "Keep it" where something would be deleted), and "Close" at
  the top. Those, Escape, and the browser's own X all mean "not now". Escape does nothing while a payment is on its way or
  over something they have typed.
- **The site hears it at once.** A page that is closed by the browser often gets no word out, so the site's signer looks
  every 0.4 s whether the window its question was shown in is closed, and after the second look, where that window had read as open when it was shown the question, answers `refused` with
  `why: "declined"` (`closedOn`, `embedded/openAsk.ts`). Never once a payment has begun: that is told as "unclear", as
  before. Never for a panel, which a client may take out of its page and put back. Never for a site's own folder either: that
  question stands, and the next press on the site puts it again without being counted.
- **A yes that came to nothing is never told as their "no".** The page's answer carries `ended`: "failed", where nothing was
  done, or "unsure", where nobody knows; the site hears `refused` with `why: "failed"` or `"unclear"`, and the client's
  `options.why` says the same. Of a payment neither is said: only `"declined"`, and `"slow"` as a first answer, are certain
  that nothing was paid. A client or a frame from before this passes over the new word and answers as it always has.
- **Allow for agents and for a site's own folder** ends as every question does. Where relays took the yes and none confirmed
  it, it may be sent again: the same yes counts once.
- **Opened by nobody**, the panel says so and shows "Go to your account".
- **"Not now" in the page's own menu** (`client.notNow()`; `{ t: "notNow", id }`, answered `{ t: "putAway", id, how }`): the
  window is asked to close, and it decides, since only it knows whether Pay was just pressed. "closed": the question is
  answered under its own id, as at the window's own "Not now". "paying": it stays, since money may be on its way. "none":
  nothing stood. A window that gives no word in time is over all the same: the site hears "unclear", and no payment can
  begin for it any more, however late it wakes. It says nothing the page couldn't learn from its own question.
- **A press counts only if it also began** after the 0.9 s (`pressCounts`, `assets/press-guard.js`): a trigger held from
  the world behind and let go late was meant for that world. A press by keyboard or screen reader, where nothing goes
  down first, counts by its own time. One that is too early is answered by a small shake of the button, and forgotten.
- **Something typed:** the panel tells its client `{ t: "typed", typed: true }` once the person has typed into a field that
  still holds something, and `false` when it is empty or its screen has gone: never what, or in which. What a browser or
  BitLogin filled in isn't typed. For a client that would close the panel at a press beside it.
- **A browser that won't let the page close its window** leaves "All done. Close this window yourself, and go back to
  where you were." (without "All done." where nothing was), and no button: closing was tried.
- **A browser that gives the site's frame nothing to keep a yes in** is told of before the yes: the signer says so with
  its `frame` message (`visit: true`), and the window says "This browser won't keep it. You'll be asked again next time."
  Where that is learnt only afterwards, the same words stand under the tick.

**Not changed:** what is asked, what a yes allows, how long the 0.9 s are, or any limit. The headset's
own page (`/headset/`) and `/sites/` end as they did.

**Known:** a look or an item that went out and was not confirmed, and is then closed, is told to the site as "unclear":
a relay may have it.
