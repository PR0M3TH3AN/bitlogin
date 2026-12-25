# A world announced by its maker: `announceWorld`

**Date:** 2026-12-15. **Status:** design agreed (orchestrator, 2026-12-15), nothing built. It waits on NSWP's revision tags. Asked for by the orchestrator. Astra (the Forge)
found the gap after the owner chose per-maker keys (NSWP `docs/backlog/forge-per-maker-keys.md`: "Yes, per-maker
keys"). A world a visitor makes in the Forge is signed by the visitor's own key,
never by the Forge's. The owner's later word: publishing needs a login, never a guest key (below).

## The gap

A world announcement is NSWP-01's kind 37300. For a world's frame, 37300 is a careful kind (`signClass`): a `sign`
of it is refused, and `propose` takes only a profile, a deletion and a relay list (§SW20). An application whose set
the person approved, and that names 37300, can sign one on its own say. That is a standing grant to announce any
world under the person's key. That's too much to hand a world-making site for each visitor, and a guest has no
application grant at all.

## The answer: one more ask in the §SW20 family, built like `look`

`announceWorld` follows `look` (docs/look-signed-once.md). The site names **fields**, BitLogin **writes every tag
itself**, shows the announcement in words on its own page (or in VR way's `confirm`), and signs it only at the
person's press. Each announcement is asked for, every time. Nothing standing is granted, `sign` isn't widened,
37300 stays careful, and an application's grant naming 37300 is unchanged.

```
site   → signer   { nswp: "nswp-signer", v: 1, id, t: "announceWorld", maker, world: { …fields } }
signer → site     { …, t: "asking", id }                 at once
                  { …, t: "signed", id, event }          after the press: signed and published
                  { …, t: "refused", id, why? }          no, nobody answered, or not allowed
```

### What the site may pass, and the checks

| Field | Written as | Checked |
|---|---|---|
| `maker` | (none) | 64 hex. It must be the key this frame is signed in as, or `refused`, `why: "maker"`. A sign-in that changed between the Forge's page and the press never publishes under the wrong key. |
| `world.d` | `d` | The project's stable name: 1–64 of `a-z 0-9 -`. |
| `world.route` | `r` | `https` only, and **at the asking site's own origin**, exactly. A site can announce only worlds it hosts. |
| `world.title` | `title`, `alt` | 1–80 characters, no control characters. BitLogin writes `alt` itself ("Spatial world listing: <title>"). |
| `world.summary` | `summary` | Optional, at most 200 characters. |
| `world.preview` | `preview` | NSWP-04's tag: an `https` URL, `pano` or `flat`, its SHA-256 (64 hex), optional `WxH`. |
| `world.revision` | the Forge's revision tags | The post id, the recipe root, and the policy and preview hashes, each 64 hex. Written under tag names NSWP fixes (below), never names the site chooses. |
| others | NSWP-01's closed lists only | `mode`, `capability`, `comfort`, `input`, `perf`, `audience`, `category`, `items`, `discovery`, `status`: each value from its list, or the field is refused (`why: "fields"`). |

The site writes no tag of its own, no `content`, no `p`, and no `a`, so nothing in the announcement goes unshown on
the confirm. `audience: "adult"` makes BitLogin add `content-warning` itself, as NSWP-01 says. A paid world's
`access` and co-creators (`p`) are left out of this first version. They name other keys and money, and would each need
their own words on the confirm.

**What must be fixed first (NSWP's work, with Astra; asked of NSWP's builder, 2026-12-15):** the revision tags' names and shape, written into NSWP-01 (or
the Forge's own NSWP page) with vectors. BitLogin pins its builder to those vectors, as `look.ts` is pinned to
`looks.json`. BitLogin signs no tag that exists only in one application's code.

### Replacing a world is said, and kept to its own site

A 37300 is addressable, so a second announcement with the same `d` replaces the first. Before it asks, BitLogin
reads the maker's current announcement at that `d` (as `lookCurrent` does):
- **None:** the confirm says "Announce a new world".
- **One whose `r` is at this same site:** "Update your world <old title>". The old and new title and address are
  shown where they differ.
- **One whose `r` is at another site:** `refused`, `why: "elsewhere"`. A site can't take over a world its maker
  announced somewhere else by reusing its name.

### The confirm

On BitLogin's own page, or in a headset on the "BitLogin asks" card (below), for a logged-in account:

> **Announce a world as <maker's name or short key>?**
> <title> — at <route's origin + path>
> Made in <the asking site>. Anyone can see it, and its door will name you as its maker.
> Revision <short root>. [Announce] [Not now]

The hashes are shown short. BitLogin doesn't fetch the recipe, so they are the site's word for which revision this
is. What the person approves is the key, the title, the address, and that it's new or an update.

**Limits:** `ASK_LIMITS`, as every ask (2 a minute, 10 an hour). Published to the maker's write relays and BitLogin's.

## A guest as a maker: a login first

**Decided by the owner (2026-12-15, NSWP 1685):** "Yes everyone but some limits apply like for publishing the world.
That should require a login." This replaces the earlier reading, which let a guest key publish. Publishing a world
needs a logged-in account, never a guest key. G5/G6 (docs/guest-accounts.md) stand as written: nothing of value is
published for a guest.

1. **Nothing is ever signed with a guest key.** A guest's Publish press opens the choice in the same
   panel (the "BitLogin asks" card in VR, docs/vr-sign-in.md):
   - **"Make this your account"** (G6, G6a; Create using Phone in a headset);
   - **"Sign in"**, to an account the person already has.

   The words: "Publishing a world needs an account. Secure this one and keep everything it has, or sign in." Both
   options get equal weight. While the person is securing or signing in, the site's ask stays `asking`. "Not now",
   or a wait past `ASK_WAIT_MS`, answers it `refused`, `why: "login"`.
2. **Securing keeps the same key** (G6), so the world will be the secured account's. Once securing ends, the publish
   carries on from where it was. The signer keeps the pending `announceWorld` (its fields as checked, and its id) for
   as long as securing takes, up to `ASK_WAIT_MS`. Then it puts the ordinary confirm to the person, now as the
   account. The press there publishes. Nothing is published without that press, and the site gets `signed` under
   the same id.
3. **Signing in to another account instead:** the pending ask is checked again. `maker` named the guest's key, so it
   now differs from the signed-in key, and the ask ends `refused`, `why: "maker"`. The Forge asks again as the new
   account, and its project is that account's from then on. A guest's work is never published under another key
   without the Forge's fresh ask.
4. A guest kept only for this visit (a private window, Brave's default) gets the same choice. Securing there makes an
   ordinary account like any other, so nothing in this version is narrowed for it.

## In a headset

The announce confirm is drawn in VR for everyone in a headset (the owner, through the orchestrator, 2026-12-15). It
goes on the kit's "BitLogin asks" card (docs/vr-sign-in.md VS2), `confirm` with `what: "announce"`. No phone pairing
and no VR way choice are needed. The same rules apply as for that card:
- every word is BitLogin's own;
- Announce and Not now get equal weight;
- one card at a time;
- a press sooner than 0.9 s after the card is refused, and the card is sent again;
- `ASK_LIMITS`.

The card carries none of VS3's secrets. A guest's "Make this your account" goes through Create using Phone, since
nothing can be typed safely in VR.

## Answers to the orchestrator

- **Does it fit the grant model?** Yes: a per-time ask in the §SW20 family, as `look`, `guests` and `propose` are.
  It grants nothing standing and widens no kind.
- **The request and its confirm:** above. The site names fields, BitLogin writes the tags, the maker must be the
  signed-in key, the route must be at the asking origin, and a world at another site is never replaced. The confirm
  says new or update.
- **A guest key:** never publishes. Decided by the owner: publishing needs a login. A guest is refused
  (`why: "login"`) and offered "Make this your account" or "Sign in" in the same panel and in VR. Securing keeps the same
  key, and the publish carries on from where it was, at the account's own press.

## Tests, when built (stand-in relays only)

- The fields: each refused shape (a route at another origin, a `d` out of shape, a value off its list, a hash not 64
  hex, a tag name not NSWP's). The built event equals NSWP's vectors.
- A maker that isn't the signed-in key: refused. A world at another site with the same `d`: refused. An update
  shows the old title.
- A guest: nothing signed, and the choice shown. Not now: `refused`, `why: "login"`. After securing, the pending ask is put
  again as the account and publishes at its press, at the guest's same coordinate. After signing in to another
  account, it is refused (`why: "maker"`). A pending ask older than `ASK_WAIT_MS` is dropped.
- In a headset with no pairing: the "BitLogin asks" card, `what: "announce"`. A press under 0.9 s is refused.
- VR way: `confirm` with `what: "announce"`, after the press guard. No press, nothing published.
