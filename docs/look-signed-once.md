# A look signed once, known in every world

**Status:** BitLogin's side built, 2026-12-04 (the orchestrator's (a): built to the names below, before NSWP-05
and NSWP-10's text opens, and unused until the kit sends `look`). Designed 2026-12-03, approved by the orchestrator
the same day. Built since the design:

- **`eye` and `chest` too** (NSWP's builder, 2026-12-04): NSWP-05's two screens, by its rule: `picture` or `mark`
  for the eye, `banner`, `picture` or `mark` for the chest, or one emoji, alone, at most 32 bytes. The window shows an
  emoji as itself with its code points beside it, as it shows a colour by its six digits.
- **Two worker actions for BitLogin's own page session only:** `lookCurrent` reads the newest look from relays;
  `lookSave` signs a note only if it is exactly a look BitLogin builds (`isLookNote`), dated near now, and publishes it
  to the account's write relays and BitLogin's. A world's frame (a signer's session) is refused both, as neither is on
  `SIGNER_ONLY_ACTIONS`, and refused 37301 through `sign`, as a careful kind.
- **The figure** is drawn by BitLogin's page from the colours, the head and the build. The person's mark is not drawn
  on it yet: a small later piece.
- `embedded/look.ts` is pinned by `look.test.ts` against NSWP's `vectors/looks.json` (copied whole at NSWP main
  04788a12): every value NSWP's looks use, the eye's and chest's lists, the note's tags and order, and its models.

Asked for by the orchestrator from NSWP's `docs/backlog/a-look-signed-once.md` (option (b) of the Docent's phase 3
plan), which the owner wants as the long-term way: "That works for now but yes i like the long term version as well"
(2026-12-03). Read against NSWP-05 (`protocol/05-looks.md`) at NSWP's main `f7134a8`.

## What it is for

A look is NSWP-05's avatar note (kind 37301, `d` `default`). Today it is kept
only on the visitor's device by their client (BitPortal) and reaches a world
inline. So a world opened without BitPortal can't offer "Your look", and a
look doesn't follow its owner to another device or client.

Proposed: any world may put a look to the visitor. **BitLogin builds the
note itself from the parts the world names, shows it in words in BitLogin's
own window, and signs it only at the visitor's press there.** Every world
then reads it by the visitor's key.

Today a world can't do any of this. Kind 37301 is a careful kind
(`signClass`), so a world's `sign` of it is refused, and `propose` takes
only a profile, a deletion and a relay list (§SW20). An application whose
set the person approved, and which names 37301, can sign one on its own
say, as today. This design doesn't change that.

## The ask

A new question in the §SW20 family: **put to the person, each time, on
BitLogin's own page.**

```
site   → signer   { nswp: "nswp-signer", v: 1, id, t: "look", look: { …parts }, model?: { … } }
signer → site     { …, t: "asking", id }                   at once: show BitLogin's page
                  { …, t: "signed", id, event }            later, under the same id, after the press
                  { …, t: "refused", id, why? }            no, nobody answered, or not allowed
```

Names, given by the orchestrator (2026-12-03):

| Name | What |
|---|---|
| `look` | The ask |
| `signed` | The answer, as for `propose`: the look note, signed |
| `client.look(parts, { model?, show? })` | The same from an application, through `bitlogin-client.js` |
| `why`: `guest`, `parts`, `model`, `slow` | Why a refusal, where a world can say something true (below) |

**Why not `propose` with kind 37301?** `propose` takes a whole event the
site wrote: its tags, its content. A look a world could write tag by tag is
the mark NSWP-05 warns about. Here the world names **parts only**, from
NSWP-05's closed lists, and BitLogin writes every tag itself. So there is
nothing in the note that the window didn't say in words.

## What a world may pass

`look`: an object, each key one of NSWP-05's parts, each value on that
part's list. Every key is optional; a part left out keeps what the key
generates.

| Part | Allowed |
|---|---|
| `color`, `accent`, `light` | `#rrggbb`, six lowercase hex digits |
| `build` | `medium`, `slight`, `broad` |
| `head` | `round`, `square`, `tall`, `wedge`, `flat`, `faceted` |
| `face` | `band`, `split`, `dots`, `tee`, `slit`, `wide` |
| `accessory` | `none`, `antenna`, `halo`, `hat`, `crest`, `fins` |
| `body` | `cloak`, `coat`, `plate`, `robe` |
| `shoulders` | `none`, `pads`, `mantle`, `collar` |
| `pattern` | `plain`, `halves`, `stripe`, `bands`, `yoke` |
| `finish` | `matte`, `gloss`, `sheen` |

`model`, optional, NSWP-05's model tier:

| Key | Allowed |
|---|---|
| `url` | `https://`, no credentials, a public host name, 300 characters at most |
| `format` | `vrm` or `glb` |
| `sha256` | 64 lowercase hex digits |
| `height` | A number from 0.85 to 2.55 (metres), two decimals |
| `thumb` | `{ url, sha256 }`, by the same rules as the file |

The lists are BitLogin's own copy of NSWP-05's, pinned by a test against
NSWP's vectors, so a newer list in NSWP is a BitLogin change, not a world's
word.

**Nothing else is read.** No `d` (it is always `default`), no `mark` (NSWP-05
ignores one anyway), no free text, no other tags. Unknown keys are dropped
without being shown. **A known part with a value not on its list is a
refusal** (`why: "parts"`), never a silent drop: a world's editor that sent
something wrong learns it, and the person is never shown a look that
differs from what the editor showed them.

## The note BitLogin builds

```json
{
  "kind": 37301,
  "tags": [
    ["d", "default"],
    ["simple", "head", "tall"],
    ["simple", "light", "#47f561"],
    ["model", "https://files.example/<sha256>.vrm", "vrm", "<sha256>"],
    ["height", "1.92"],
    ["alt", "Avatar preference"]
  ],
  "content": ""
}
```

- Parts in NSWP-05's order, then `model`, `height`, `thumb`, then `alt`.
  Content empty.
- A part equal to what the key generates is still written. The person
  chose it, and the window says so.
- **No site mark.** Everything signed for a site carries
  `["nswp:world", origin]` (§SW5), except where that mark would say where a
  person has been: a follow list (§SW16b), a bag (`docs/bag-add.md`). A look
  is the same. It travels to every world, and a mark on it would say to each
  of them which world the person last changed it in.
- `created_at` is BitLogin's own clock, and later than the newest look of
  theirs found, so it replaces it.

## What the window shows

On BitLogin's page (the panel where a client shows it, the window otherwise,
as for every §SW20 question), signed in as the account the site is signed in
as:

- **The title:** "Change how you look in every world?", and the site's
  address: "Asked by grove.bitblocks.network."
- **The figure, drawn.** A small figure in the proposed look beside the
  current one, with the person's mark on both. Drawn by BitLogin's own code
  from the parts, never a picture the world sent.
- **The look in words, a line a part,** as what changes against the newest
  look of theirs on their relays: "Head: round → tall", "Light: #3a9f5c →
  #47f561" with a swatch of each, and how many parts stay as they are. **Every
  colour is shown exactly, as its six hex digits,** never only as a swatch
  or a name like "green", so nothing can hide in a colour. Where
  the current look can't be read in five seconds, the whole new look is
  shown, and a line says so (as for a profile).
- **A model, said plainly:** "Wear a 3D model (VRM) in worlds that draw
  them", the file's host name ("kept at files.example"), its height
  ("1.92 m tall"), and that each viewer fetches it only from file hosts on
  their own list. No model file is fetched by this page.
- **The cost, the first time:** where no look of theirs is found, NSWP-05's
  warning, in BitLogin's words: "Your look will be the same in every world
  that draws people, so anyone there can tell it's you. You can still go
  plain for any trip."
- **Two buttons:** "Use this look everywhere" and "Not now". Neither is the
  default, and a press sooner than the page could be read is ignored, as
  for Allow.

After the press, BitLogin's page signs the note with its own session, and
**publishes it to the person's own write relays** (and BitLogin's usual
ones). It then hands it back through the signer, which passes it to the
site only if it is exactly what was shown. The world may publish it too.
BitLogin publishes it itself because the look must follow the person even
if the world drops it.

## Refused

| Case | Answer |
|---|---|
| A guest | `refused`, `why: "guest"`. A guest has no key worth a public look: it stays on the device, as today. Nothing is shown. |
| Not signed in, a locked signer, another account on BitLogin's page | `refused` |
| A part off its list | `refused`, `why: "parts"` |
| A model that breaks a rule above | `refused`, `why: "model"` |
| Over the rate | `refused`, `why: "slow"` |
| A frame in VR way | `refused`, with the words "Change your look on BitLogin's page." A first round doesn't draw this question in VR, since a world draws everything a person sees there. A stage only: see "In VR, later". |
| Through `sign` or `propose` | Refused, as today: `look` is the one way in for a world |

## Limits

- **Rate:** §SW20's own for each kind of question: two a minute and ten an
  hour, per site. One question at a time, dropped after five minutes.
- **Size:** at most 9 `simple` tags, one `model`, one `height`, one
  `thumb`, plus `d` and `alt`: 14 tags. Each value is from a closed list or
  bounded as above, so the note is under 1 KB.
- **The ask itself** is not read past 4 KB.

## How it fits BitLogin's permission words

`items`, `follows` and `messages` (`WORLD_MORE`) each let a world do
something **without asking each time**, so the window asks once, at Allow.
A look is never done without a press, so **it needs no word of its own**,
and nothing at Allow changes. It sits with `propose`, `pay`, `buy` and
`file-save` (§SW20): only for a site the person already allowed, and every
answer is a press on BitLogin's page. `state.offers` is unchanged.

An application asks the same way, through the client. An application whose
approved set already names 37301 can still sign one through `sign`. That is
the person's own earlier choice, shown at its Allow.

## What a hostile world can still do

- **Pick colours as a tracker.** Three `#rrggbb` values are 72 bits,
  enough to tag one person. Decided (the orchestrator, 2026-12-03): accepted,
  and **colours are not snapped to a palette.** The look is signed by the
  person's own key and published as theirs, so anyone who sees it already
  knows whose it is: three colours tell a world nothing the key doesn't. The
  owner's aim is one identity known in every world. The case where colours
  would matter, a guest with no key worth knowing, is refused. What is
  required instead: the window shows every colour exactly (above), and the
  person presses for each change.
- **Name a model kept on its own server,** to see who fetches it. NSWP-05
  already says a model is fetched by its hash, only from hosts on each
  viewer's own list, so its host is not asked unless the viewer turned on
  loading from anywhere. The window names the host.
- **Ask again and again.** The rate above, and "Not now" costs nothing.

## In VR, later

Refusing in VR is the first round's stage, not the end. The owner's rule is
that every flat function works in VR (`vr-is-the-point`). So the look
window comes with BitLogin's headset work (NSWP backlog
`bitlogin-from-a-headset`): BitLogin's own page drawing this question in a
headset, where a world can't draw over it. Until then, a person in VR changes
their look on BitLogin's page in the headset's 2D browser, or on their phone.

## Changing it back

Going plain for one trip is the client's (NSWP-05's Airlock), unchanged.
Taking a published look away everywhere is a deletion of the note, which
`propose` already puts to the person (kind 5), or a look with no parts. A
"Remove my look" on BitLogin's own account page is a small later piece.

## What NSWP-05 and the kit need

**NSWP-05** (`protocol/05-looks.md`):

- "Changing a look": today it says a world never edits a look, and only the
  visitor's client changes it. Add: a world may offer an editor that saves
  through the visitor's signer, by `look` (NSWP-10's signer messages), which
  signs only after showing the look in words in the signer's own window at
  the visitor's press. The world still never writes a look itself.
- "How a look reaches a world": a signed-in person's look may be read from
  relays by their key (kind 37301, `d` `default`, newest), not only from the
  arrival's `avatar`. Going plain still sends none, and a world should then
  not look it up.
- The parts lists pinned in the vectors, with a note that BitLogin refuses
  values off them, so adding a value is a change in both places.
- Colours are not snapped (decided above); the text may say why.

**NSWP-10** (signer messages): `look`, its answer `signed`, and `why`, beside
`propose`.

**The kit:**

- `addLookEditor`'s store that saves through BitLogin: it sends `look` with
  the parts the editor holds, and only the parts. On `asking` it does what
  `propose` does (asks the client for the panel, or opens `/connect/`). On
  `signed` it takes the note, checks it is this visitor's and says what was
  asked, and draws them in it. On `refused` with a `why`, it says so:
  `guest` ("Secure your account to keep a look in every world"), `parts`,
  `model`, `slow` ("Try again in a minute").
- For a guest, the editor keeps saving on the device. It never sends `look`.
- Reading: a visitor's look from relays by their key where they didn't go
  plain, newest first; the arrival's `avatar` still wins for that trip.

**BitPortal:** its own room can keep signing through its approved set, or
move to `look` to get the same window. Its store may read the signed note
by key, so a look made in any world shows up at home.

## Building it, when asked

A pure module (`embedded/look.ts`: reading the parts, building the note,
the words), checked against NSWP's `looks` vectors; `look` in the signer and
the client; BitLogin's page drawing the question (the figure, the lines, the
first-time warning) and publishing; the worker's floor taking 37301 only
from BitLogin's own page session, exactly as asked; unit tests and one
Chromium case. About a day and a half, then the full gate and the owner's
word for the commit.
