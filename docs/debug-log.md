# The debug log

A site that asks BitLogin for something hears only "refused" when the answer is no. That is on purpose, so it can't
probe the account, but it also left nothing to go by when something went wrong. BitLogin's signer now keeps a short
log for the person.

- **What it holds:** fixed words and whole numbers, listed in `packages/widget/src/debug/bitlogin.ts`. Anything else is
  stored as unknown. No site, account, name, event kind, relay, amount or error text. Everything to do with money is
  one word, "money".
- **How much:** the last 256 events of the last ten minutes, in fixed memory.
- **Where:** in the signer's frame, and in BitLogin's own storage once something was refused, a question ended
  unanswered, or the person was signed out of the site. Only the newest is kept, for a day at most.
- **Who sees it:** the person, on BitLogin's Sites page, where they can read, copy or clear it.
- **Nothing sends it.** The log has no network code, and a test holds it to that.

Browsers keep a framed page's storage apart for each site. Where the browser lets BitLogin's frame use BitLogin's own
storage (docs/storage-access.md), the log is kept there and the Sites page shows it. Where it doesn't, the log stays in
that frame's storage and the Sites page can't show it.

## Reading it

| Line | Meaning |
| --- | --- |
| `worker` | BitLogin's worker started, or couldn't |
| `found` | Who was signed in when the frame opened |
| `allow` | A sign-in for this site: from the window, in VR or from a phone, and how it went |
| `ask` | One request: its group, the answer, the reason if refused. `since` counts requests since Allow |
| `question` | A request put to the person: asked, shown, then yes, no, timed out, or never shown |
| `ended` | Why the site is no longer signed in |

`never-shown` means BitLogin's own page never came to collect the question. `worker-timed-out` means the worker didn't
answer in time; `worker-refused` means it answered no.

Not covered yet: the page's own side, which alone can tell that no answer came at all.
