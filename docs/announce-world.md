# A world announced by its maker: `announceWorld`

**Date:** 2026-12-15. **Status:** design agreed (orchestrator, 2026-12-15), nothing built. It waits on NSWP's revision tags. Asked for by the orchestrator. Astra (the Forge)
found the gap after the owner chose per-maker keys (NSWP `docs/backlog/forge-per-maker-keys.md`: "Yes, per-maker
keys"). A world a visitor makes in the Forge is signed by the visitor's own key, or by the guest key made for them,
never by the Forge's.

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

On BitLogin's own page, or in VR way's `confirm` (`what: "announce"`, after the press guard and within a minute, as
`sign` and `list` are):

> **Announce a world as <maker's name or short key>?**
> <title> — at <route's origin + path>
> Made in <the asking site>. Anyone can see it, and its door will name you as its maker.
> Revision <short root>. [Announce] [Not now]

The hashes are shown short. BitLogin doesn't fetch the recipe, so they are the site's word for which revision this
is. What the person approves is the key, the title, the address, and that it's new or an update.

**Limits:** `ASK_LIMITS`, as every ask (2 a minute, 10 an hour). Published to the maker's write relays and BitLogin's.

## A guest as a maker

The per-maker rule names "the guest key made for them automatically". That departs from G5/G6
(docs/guest-accounts.md): today nothing is published for a guest that BitLogin would have to forget, because a guest
that is never secured can't be got back. A world announced by a guest **is** something of value to lose: when that
browser's data is cleared, the world can't be updated or retired by anyone. It stays announced, and stays verified
for as long as the Forge hosts it.

So, for a guest:
1. **The confirm says it, every time:** "This world is signed by a guest account that lives in this browser only. If
   this site's data is cleared, nobody can update it again. Secure your account first to keep it." "Secure this
   account" is offered first on the same screen. The announce button is second.
2. **Securing keeps the same key** (G6, and Create using Phone in a headset), so a world announced as a guest is the
   secured account's world after securing. Nothing moves and nothing is announced again.
3. **A guest kept only for this visit is warned in its own words, not refused.** This covers Brave's default, a
   private window, or `state().remembered === false`. The confirm says: "This window forgets your key when it
   closes. Nobody can update this world after that." "Secure this account" is offered first, and the person may go
   on. Someone who chose a private window may still want to publish, and function isn't narrowed without the
   owner's word (orchestrator, 2026-12-15).
4. **The same limits**, and the family rule as for the bag: only a family BitLogin knows.

**Decided (orchestrator, 2026-12-15, from the owner's own words):** guests publish. The per-maker rule (NSWP
`forge-per-maker-keys.md`, item 1) says a visitor's world is signed by "their BitPortal identity, or the guest key".
This is the one departure from G5/G6: a guest's world is something published that can be lost. The warnings above
are how it is said.

## Answers to the orchestrator

- **Does it fit the grant model?** Yes: a per-time ask in the §SW20 family, as `look`, `guests` and `propose` are.
  It grants nothing standing and widens no kind.
- **The request and its confirm:** above. The site names fields, BitLogin writes the tags, the maker must be the
  signed-in key, the route must be at the asking origin, and a world at another site is never replaced. The confirm
  says new or update.
- **A guest key needs:** the warning every time, in words that match its case (kept in this browser, or forgotten
  when this window closes), "Secure this account" offered first on the same screen, and the same key after securing.
  Decided: guests publish, and nobody is refused for being a guest.

## Tests, when built (stand-in relays only)

- The fields: each refused shape (a route at another origin, a `d` out of shape, a value off its list, a hash not 64
  hex, a tag name not NSWP's). The built event equals NSWP's vectors.
- A maker that isn't the signed-in key: refused. A world at another site with the same `d`: refused. An update
  shows the old title.
- A guest: the warning shown, with "Secure this account" first. Kept only for this visit: the window-closes warning,
  and it still publishes at the press. After securing: the same coordinate.
- VR way: `confirm` with `what: "announce"`, after the press guard. No press, nothing published.
