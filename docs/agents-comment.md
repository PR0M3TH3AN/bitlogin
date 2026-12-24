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
| `{ t: "agents", id }` | `{ t: "agents", id, asOf, count, computers: [{ name, heard, sessions: [{ id, name, kind, state, lastUsed }] }] }` |
| `{ t: "agentsAllow", id }` | `{ t: "agents-allowed", id }`, or `{ t: "asking", id }` first, within about a second, then BitLogin's window. `agents-allowed` can still follow `asking` where the account's yes was read late and no window was open yet |
| `{ t: "agentsSend", id, to, comment, points? }` | `{ t: "agents-sent", id, comment: { id, step, again? } }` |
| `{ t: "agentsComments", id, ids }` (at most 20) | `{ t: "agents-comments", id, comments: [{ id, step, again? }] }` |

`{ t: "agents-changed" }` comes by itself when the list or a comment's step has changed. It says nothing else: ask again.

- `id` of a session is a handle made for that site. It is the same each time there, and different at any other site.
- `agents` answers at once with what is known, then `agents-changed` follows as computers answer.
- `to` is a session's handle. `comment` is the whole NSWP-19 comment, whose `site` must be the world's own address.
- The id belongs to the comment, not to the press. Pressed again, the same comment carries the same id, so it never arrives twice.
- BitLogin never sends one again by itself. At a press with the same id it goes again only where nothing went, or where there was no word on it for 30
  seconds, and then only to the same computer, which knows the id. Otherwise the answer is where it stands, `unsure` included.
- A new id is for one case: the step is `unsure`, the person looked at the chat, it isn't there, and they press to send it again.
- Step `old`: "This computer needs a newer BitAgents." Nothing went.

Refused with `why`: `not-allowed` (ask with `agentsAllow`, from a press), `unread` (relays couldn't be read now, never a
no), `no-session`, `unreadable` (not a comment as NSWP-19 has it, or too large), `slow` (6 a minute, 60 an hour).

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

It covers a comment and nothing else: the verb is fixed in the worker.
