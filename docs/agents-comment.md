# A comment straight to the person's agents

A spatial comment (NSWP-19) made in a world, sent to one of the person's own agent sessions by BitLogin itself. No agents
page needs to be open in any browser. The person's computer can be off: the comment is delivered once, later, within seven
days.

Code: `embedded/agents.ts` (what is sealed and read), `worker/agentsLine.ts` (the connection), `worker/siteYes.ts` (the
permission), `embedded/spatialComment.ts` (the comment, read strictly).

## What a world on the list can ask

The list is `AGENT_COMMENT_SITES`: exact addresses. `state` carries `agents: true` where these can be asked: a person is
signed in, not a guest.

| Ask | Answer |
| --- | --- |
| `{ t: "agents", id }` | `{ t: "agents", id, asOf, count, computers: [{ name, heard, sessions: [{ id, name, kind, state, lastUsed, builds? }] }] }` |
| `{ t: "agentsAllow", id }` | `{ t: "agents-allowed", id }`, or `{ t: "asking", id }` first, within about a second, then BitLogin's window. `agents-allowed` can still follow `asking` where the account's yes was read late and no window was open yet |
| `{ t: "agentsSend", id, to, comment, points?, build? }` | `{ t: "agents-sent", id, comment: { id, step, again?, build? } }` |
| `{ t: "agentsComments", id, ids }` (at most 20) | `{ t: "agents-comments", id, comments: [{ id, step, again?, build? }] }` |

`{ t: "agents-changed" }` comes by itself when the list or a comment's step has changed. It says nothing else: ask again.

- `id` of a session is a handle made for that site. It is the same each time there, and different at any other site.
- `builds` is `"yes"` or `"no"` where the computer can tell whether that session has the tools to build in a world, and absent where it can't. It is told only to a
  world on `AGENT_BUILD_SITES`, the list `build` below is held to as well.
- `agents` answers at once with what is known, then `agents-changed` follows as computers answer.
- `to` is a session's handle. `comment` is the whole NSWP-19 comment, whose `site` must be the world's own address.
- The id belongs to the comment, not to the press. Pressed again, the same comment carries the same id, so it never arrives twice.
- BitLogin never sends one again by itself. At a press with the same id it goes again only where nothing went, or where there was no word on it for 30
  seconds, and then only to the same computer, which knows the id. Otherwise the answer is where it stands, `unsure` included.
- A new id is for two cases: the step is `unsure`, the person looked at the chat, it isn't there, and they press to send it again; or the comment
  is `given` or `unsure`, went without leave to build, and the person lets the agent build. Then `build.of` names the first one.
- `build` is leave to build in the world: `{ v: 1, page, relays, seat, place: { x, z }, world, until, of? }`, at most 1,000 characters as JSON. `page` is a key the
  page made for this alone (64 hex), `relays` one to three `wss://` addresses, `seat` a secret (32 hex), `world` at most 80 characters, `until` in seconds and at
  most 61 minutes ahead, `of` the id of the comment this one repeats, where that was sent without it.
  - **The world sends `build` only after the person's own press for it, on that comment and that session.** It may go a while after the press,
    where the comment was still waiting: `until` counts from the sending.
  - It goes along, inside the seal, only to a computer that answered within the last minute: for its list, or on a comment, by the time inside that answer. BitLogin asks it once more first, for two and a half seconds at most.
    To any other the comment goes without it.
  - Every answer to a comment given with `build` carries `build`: `true` where it went along, then the computer's own word on whether it could be used; `false` where it
    didn't, or where nothing went. No `build` in the answer means the same as `false`: a BitLogin from before this.
  - Pressed again on one invitation: the same comment id and the same `seat`. BitLogin keeps neither `seat` nor `page`.
- Step `old`: "This computer needs a newer BitAgents." Nothing went.

Refused with `why`: `not-allowed` (ask with `agentsAllow`, from a press), `unread` (relays couldn't be read now, never a
no), `no-session`, `unreadable` (not a comment as NSWP-19 has it, or too large), `build` (the invitation isn't as above, or its
time is over: the comment didn't go either), `slow` (6 a minute, 60 an hour).

## The permission

"Send your comments to your agents": one yes for each exact address, kept sealed with the person's account (kind 30078,
`d` `bitlogin-site-yes`), so it counts on every device. It is given only on BitLogin's own page: its window, the phone's
Allow for a headset, or Sites you allowed. Never on a card a world draws, and never by a world's signer, which only reads
it. Taking the site back ends it too. A device reads it again after five minutes, and after five seconds while it isn't
given. Where no relay answers, the last word read counts for a day.

One relay is enough for it to count. Sites you allowed passes the newest word on to relays that missed it. Where no relay
confirmed it and none turned it down for certain, the page says that it isn't known.

The phone and Sites you allowed show it only to a person who has a computer for agents on their list, or who said
something on it before. The phone waits a second at most to learn that, and then goes on without it; three seconds where
it knows from before that it does.

In a headset, where no window can open, a world doesn't send `agentsAllow`: `agents`, refused with `not-allowed`, is
enough, and the world says "Allow this on your phone, under Sites you allowed." Asked again, `agents` finds the yes
within seconds.

It covers a comment and what the person lets go with it, and nothing else: the verb is fixed in the worker.
