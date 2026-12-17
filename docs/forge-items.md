# Items and looks made in a world (the Forge)

The owner, 2026-12-16. A world where people make things (the Forge) hands BitLogin what was made: an item's
description and its files, or a look whose model it holds as bytes. BitLogin's own page puts it to the person,
and at **one press** saves the files in public to the person's own file servers and signs the note that names them.
Code: `packages/widget/src/embedded/itemAsk.ts` (reading, stand-ins, words), `item.ts` (NSWP's builder, ported),
`signer.ts` (the frame), `assets/connect.js` and `assets/press-files.js` (the page), and the worker's `itemCurrent`
and `itemSave`.

## The `item` ask

```js
{ t: "item", id, item: { d, title, summary?, size, colliders?, clips?, behaviors?, fits?, use?, tints?, license?,
                          sounds?, sends?, effects?, does?, aim?, rounds?, plays?, grips?, carry?, muzzle?, guests? },
  model: { bytes } | { url, sha256 },
  thumb?: { bytes } | { url, sha256 } }
```

- `item` is NSWP-17's item input (kind 37303) without `model` and `thumb`, which come beside it. Its `script`, a sound,
  and a thing the item sends may each name its file as bytes (`{ bytes, type? }`) or as an address with its hash.
- Each file given as bytes is at most 25 MB (`FILE_LIMIT_BYTES`) and must be what its place takes: a GLB for a model
  (VRM is one), PNG or WebP for a picture, Ogg, MP3, WAV or WebM for a sound, and whole UTF-8 text with no NUL for a
  script (JavaScript, as NSWP-17 runs it), at most 64 000 characters: NSWP core's `SCRIPT_LIMITS.bytes`, measured as a
  world's box measures it, so no page signs a script no world will run. A script given as an address can't be measured
  here; the world's box refuses it if it is longer. The description, with bytes counted as
  nothing, is at most 64 KB.
- Built by BitLogin with NSWP's builder, ported at NSWP 65320b4 (PR 1834) and pinned to its `building` vectors
  (`item.vectors.json`, `item.test.ts`).
- **Scripted items are in the first cut** (the owner, 2026-12-16: "let's go ahead and use scripted items in the first
  version"). The script is one more file, saved at the same press. The page says: "It has its own script (<size>). It
  runs only for whoever carries it, shut away: no network, no storage, nothing of yours or the world's. Each world
  chooses whether scripted items run there, and each person is asked the first time they use it." (NSWP-17, "What an
  item does" and "The box": it is the world that runs it, in its locked box, never BitLogin.)
- **Not taken yet:** `sale`, refused with `why: "item"`, never dropped, so the person is never shown less than the
  world asked. So is a behaviour or a place NSWP doesn't know, which its builder would drop unseen. Sounds, sends,
  effects, does and aim are declarative: taken, and said in words.
- Asked each time, never through `propose`, and never kept as a standing yes: a world can't replace one of a person's
  items unseen.

Replies: `{ t: "asking", id }` at once, then `{ t: "signed", id, event, files: { model: { url, sha256 }, thumb?,
"sound <name>"?, "send <name>"? } }`, or `{ t: "refused", id, why }` with `why` one of:

| why | |
|---|---|
| `guest` | signed in as a guest account, not yet secured |
| `item` | a sale, a behaviour or place NSWP doesn't know, or a description that doesn't build |
| `files` | a file that isn't what its place takes, too large, or missing |
| `host` | no file server could be used (their list couldn't be read, or BitBlocks' wasn't offered or pressed), or none took the files: nothing was signed |
| `slow` | more than two asks a minute, or ten an hour |
| (none) | the person said no, or nothing came back |

## A look with its model's bytes

`{ t: "look", id, look, model: { bytes, format: "vrm" | "glb", height?, thumb?: { bytes } } }`. The same one press:
the model and its picture are saved, then the look is signed naming them. A model as an address goes the way it always
did (docs/look-signed-once.md). The look's `why` gains `files` and `host`.

## Stand-ins: how the frame knows what was signed

The frame hashes each file given as bytes and builds the note with a stand-in address,
`https://upload.bitlogin.network/<sha256>`, in that file's place. It hands BitLogin's page the note and the files.
The page saves each file and fills each stand-in with the address the server gave it (`fillStandins`). The frame
passes the signed note on only if every tag is exactly the one it built, but for each stand-in, which must now be an
address that names the same hash, on a server as Files keeps one (`standinsFilled`, `savedUrlFor`). So a page can't
change what was put to the person, and no note is signed that names a file nobody saved. The worker's `itemSave`
refuses a note that still holds a stand-in.

## Saving the files

Public, in the world's own folder in the person's Files, through the same engine as Files (docs/files.md). A person
who has chosen no file server is offered BitBlocks' own on the card, and the same press makes it theirs (docs/files.md
F5; the owner, 2026-12-16). A server
that charges is paid as Files pays it: from the person's ecash wallet, without asking up to what they allowed there,
and otherwise only on a yes to the server's own question, asked on the same card. **If signing fails after the files
were saved, they stay on the server** (the owner, 2026-12-16): they are in the person's Files, where they can delete
them.

## What the page says

The item in words (`describeItem`): its title and summary, its size, what it can be, where it goes, who may use it,
what it sends and what that takes, its rounds, its buttons' words, its sight, its colours, its script, its sounds, its licence,
and the files to be saved and their sizes. Where the person already has an item by that name, found on relays in time:
"This replaces your item "<title>"." Then: "It's published in public, under your name: anyone can see it and the
files it names." Buttons: "Publish it" and "No".

## What a hostile world can still do

- Ask a person to publish something under their name: the page says what it is, and nothing happens without the press.
- Spend the person's server space, at most 25 MB a file, two asks a minute and ten an hour, and only with that press.
- Learn which server the person saves to: the note names it, as any public file's address does.

## Next

- **Sales (`sale`), the very next step** (the orchestrator, 2026-12-16): makers selling what they make in the Forge is
  the point of BitUnlock. Refused with `why: "item"` until NSWP's sale vectors are pinned. The page's words are kept
  (the owner, via the orchestrator, 2026-12-16): "Sell this item?", the price, "To you, the maker", "To <service>, its
  fee", what signing means, and "A refund is yours to give". Settled by NSWP docs/plans/paying-for-things.md (§8, §9,
  §13) and docs/backlog/bitunlock-revenue-splits.md: the maker is paid where BitUnlock holds them as a seller (their
  Lightning address or NWC; the profile's lud16 by default, shown in full and changeable on the page; ecash locked to
  their key later); the fee is BitUnlock's published policy (1%, at least 10 sats, from the seller's part only); share
  lines show only once the owner switches shares on, the world that brought the buyer then being one. A maker who isn't
  yet a BitUnlock seller is told on the page how to become one, inside the game where possible.
