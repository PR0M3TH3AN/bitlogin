# A Person's Files, on Blossom Servers

**Date:** 2026-11-21
**Status:** Built on `beta`. Not on `main`. Tried against a mock Blossom
server, in tests and in a browser. Real servers were only asked whether
they would take a file (nothing was uploaded): **no file has been saved to
a real Blossom server.** Experimental.

Asked for by the owner on 2026-11-21: file storage through BitLogin for
the apps that use it, so that people in BitPortal can send, post, receive
and save files in an in-game file browser; public and private files and
folders; servers ranked, free and paid; storage limits and usage shown
clearly. Decided the same day: each world gets a folder of its own,
automatically, and the person can choose another place; files can be
moved, copied and deleted, as in a file browser; a server that charges is
paid without asking up to a limit the person sets.

Written from the Blossom documents themselves (BUD-01, 02, 03, 04, 06, 07,
10, 11, 12, read 2026-11-21), not from memory.

**Flagged experimental in the interface** (owner, 2026-11-21): the way in
and the screen itself carry an "Experimental" mark and a line saying what
that means for the person.

## F1. What Blossom is, and what it is not

A Blossom server stores a blob under the SHA-256 of its bytes and hands it
to anyone who asks for that hash (BUD-01). Uploading and deleting need a
short-lived permission note, a signed Nostr event of kind 24242 (BUD-11).
A person publishes the list of servers they use, most trusted first, as
kind 10063 (BUD-03).

Blossom has **no names, no folders, no private files, and no way for a
server to say how much room an account has, what it has used, or what it
charges**. A server says "too large" (413), "limit reached" (429) or
"payment required" (402) only when asked to take a file. Listing an
account's blobs is marked unrecommended (BUD-12). Everything a file
browser needs beyond bytes-by-hash is therefore BitLogin's own.

## F2. The index: names, folders, keys

`drive/tree.ts`. One record per folder: its name, the folder it is in, and
its files. Each file: a name, the hash and size of the bytes a server
holds, which servers hold it, and, for a private file, its key.

- **Move, copy, rename, delete,** as in a file browser. Two things in one
  folder never share a name ("report (2).pdf").
- **A copy uploads nothing:** it is a second name for the same bytes. The
  bytes are deleted from their servers only when the last name for them is
  removed.
- **A folder for each site,** made the first time that site saves a file:
  `Files > Worlds > <the site's address>`. It is found by the address it
  was made for, so the person may rename or move it.
- **Limits:** 200 files in a folder (so its record stays small enough for
  any relay), 300 folders, 50 MB a file.

## F3. Where the index is kept

`worker/driveStore.ts`. The same rule as the ecash wallet: **this browser
first, then relays.** One sealed record per folder (NIP-78 application
data, kind 30078, `d` = `bitlogin-drive:<folder id>`), sealed to the
account's own key. A relay sees how many folders there are and when they
change, and nothing else: no name, no server, no hash, no key.

- A record no relay takes stays in the browser and is sent again when the
  drive is next opened. With no relay answering, the drive opens from the
  browser's copy, and says so.
- For each folder the later change wins. A removal is a record too, so a
  folder removed on one device does not come back from another.
- Two devices changing the same folder at once: the later one wins, and
  the earlier change to that folder is lost. Not merged.

**Changes made elsewhere.** A save carries whole folders. So each change reads the folders first, and changes are made
one after another. Of several copies of a folder, on relays and in this browser, the one changed last is taken, whenever
each was sent. With no relay answering, a change is made on the browser's own copy and sent later; where that copy lacks
a folder known here, or the top folder was never read and a file would go into it, the change is refused.

Tabs of one browser take turns (`navigator.locks`, by the account): one reads, changes and saves before the next reads.
A change that has waited 45 seconds for its turn is refused. Two devices, and a frame with its own storage, take no turns
with each other: there the later change to a folder wins, as above.

**An upload whose change is refused.** The change is tried before anything is sent or paid. If it is refused after the
upload all the same (the folder was removed elsewhere meanwhile), the bytes just sent are deleted from their servers.
They stay where any file here names them, where the server had them before, where it isn't known whether the change was
saved, and, for a public file, where no relay has answered since.

## F4. Public and private

- **Public:** uploaded as it is. Anyone with its link
  (`<server>/<sha256>`) can fetch it.
- **Private:** sealed on BitLogin's page before upload (AES-256-GCM, a key
  made for that file alone; the 12-byte nonce, then the sealed bytes), and
  sent as `application/octet-stream`. Its server holds bytes that say
  nothing: not the words, not the kind of file. The key is in the index.
  It has no link. The same file sealed twice is two different blobs.
- New files are private unless the person says otherwise.

## F5. Servers

- **Permission notes are as narrow as Blossom allows:** one verb, one
  file (`x`), one server (`server`), five minutes. Never a note that could
  be used at another server, or for another file. Signed by the worker,
  for a full session only: no embedded signer, and so no site, can have
  one signed.
- **A file is saved to the person's first two servers** (BUD-03 asks for
  at least the first). Fetched from whichever still has it, and **checked
  against its hash**: a server is believed only as far as the hash goes.
- **The person's own list is changed only once it has been read.** A new
  list replaces the old one on relays, so it is built on the one a relay
  answered with. When none answers, the folders stay on screen, read-only,
  and the list can't be changed: silence is never taken for "no servers"
  (2026-11-23).
- **Servers people use** are counted from the kind 10063 lists people
  publish, one voice per account, the person's own follows first; one
  stranger's word alone is not shown. Each is then asked whether it would
  take a file from this account (BUD-06), and marked **Free, any file**,
  **Pictures and video only**, **Charges**, **Not open to you** or
  **Didn't say**. A count is a hint, and the screen says so.
- **BitBlocks' own server is suggested** (the owner, 2026-12-16): `https://blossom.bitblocks.network`, BitRelay's
  Blossom (`SUGGESTED_SERVER`, `drive/tree.ts`). It is shown first under "Suggested" on the servers screen until it is
  chosen, marked like any other by asking it (BUD-06), and **added to the person's list only by their press**. At a
  press that saves files (a Forge item or a look, docs/forge-items.md) by a person whose list was read and is empty,
  the card says so and offers it in words: "You haven't chosen a file server yet. Publishing it also makes
  blossom.bitblocks.network, BitBlocks' own file server, yours, and saves the files there in public." The press then
  publishes their list naming it (kind 10063) before saving. It counts only where that line was on the card when they
  pressed. Its room and file size are the server's own (BitRelay's, at the time of writing: 25 MB for a BitLogin
  account, files up to 2 MB); like any server, it refuses a file over them in its own words.
  - It needs nothing in BitLogin's content rules: Files and the press run only on `/connect/` and `/connect/panel/`,
    whose `connect-src` already takes `https:`. The upload is fetched by the page; the worker only signs.
  - Its permission note is the one every server gets: `["t", verb]`, `["expiration", now + 300]`,
    `["server", "blossom.bitblocks.network"]` (the host name, lower case) and `["x", sha256]`, sent as
    `Authorization: Nostr <base64url, no padding>` (`worker/driveStore.ts`).
- **Many public servers take pictures and video only.** Asked on
  2026-11-21 with a throwaway key and nothing uploaded, five of the eight
  most listed servers refused `application/octet-stream` or did not
  answer the question. A private file is sealed, so a server can't see
  what kind it is, and such a server refuses it. A private file is kept
  on the first of the person's servers that takes any file; with none,
  it can't be kept, and the person is told why.
- **Usage is shown from the index:** how much, in how many files, on each
  server. **Limits can't be shown ahead of time,** because no server says
  them; when a server refuses a file as too large or over a limit, its own
  words are shown.
- **A server that charges (BUD-07)** is paid from the ecash wallet
  (`docs/ecash.md`) with its Lightning invoice: without asking up to the
  sats the person set for one file, and otherwise only on a yes. Raising
  that number asks for the password or passkey (`docs/paying.md` PY5). Paying
  with a Cashu token (`X-Cashu`) is not built. A server whose price the
  browser can't read (it must expose the header) can't be used.

## F6. What a site may ask

Two more things put to the person (`sign-in-window.md` §SW20), each
answered `asking` at once:

| The site sends its signer | And later, under the same `id` |
|---|---|
| `{ t: "file-save", id, name, type, bytes, private? }` | `{ t: "file-saved", id, name, size, private, url? }`, or `refused` |
| `{ t: "file-pick", id }` | `{ t: "file", id, name, type, bytes, url? }`, or `refused` |

- **Saving:** the person's file browser opens in that site's own folder,
  with the name to save under. They may go to another folder, change the
  name, and choose public or private (private unless the site said
  otherwise). The site hears the name it was given, and a link only if it
  was kept public. Never where it is, on which server, or a key.
- **Picking:** the file browser opens; the person chooses one file and
  confirms; that file is fetched, opened if private, and handed over.
- **25 MB** at most in one file either way. Each is a press. A site sees
  nothing of what the person keeps: not a list, not its own folder.

## F6b. The Drive inside a site's own page (2026-12-17)

The owner: "yes for bitrelay blossom files", and "lets unify the bitlogin and bitrelay files thing". The Drive is
the one file system everywhere: BitLogin, BitRelay's Files tab, and BitPortal.

- **Who may show it:** `PANEL_SITE_MODES` names each site and what it may show in its own page, on the owner's word
  for each. Today that is https://relay.bitblocks.network, for "ask" (a purchase) and "files". Nothing else, never
  a staging address. On a local copy, a local page.
- **The call:** `client.files({ panel })` → `{ close() }`, or null where this page can't show it. The page sees
  nothing inside. No `server` option: a page doesn't choose where the person's files go.
- **Guarded presses:** shown inside another site's page, the page could cover the panel and steer a press. So
  Delete and a public save name the file, and a press in the first second after they are shown isn't taken.
- **`client.driveHashes()`** → the hashes of the person's Drive files on the site's own file server
  (`DRIVE_HASH_SERVERS`: relay.bitblocks.network → blossom.bitblocks.network), so the site's own list can leave
  them out. Only for a site allowed in, only that one server (which already knows who uploaded what there), at the
  read pace. Hashes, nothing else: no names, folders or keys.
- **Servers:** blossom.bitblocks.network is offered first, labelled as the room a BitRelay plan includes.
- **Still to come:** files that other apps put on the person's servers, in a folder of their own; grid and list
  views, search and sort, folder sizes, share links and the storage meter; and leaving "Experimental" after a run
  against the real server. Marks from the framing site ("held", "reported") come with the file views.

## F7. Not built

- A site keeping files in its own folder **without a press**, or listing
  that folder. The embedded signer may reach relays and nothing else, so
  it can't upload; this needs a design of its own.
- Mirroring to another server after the fact (BUD-04); `blossom:` links
  (BUD-10); paying with a Cashu token; resuming an interrupted upload;
  files over 50 MB; sharing a private file with another person.
- `saveFile` / `pickFile` on the client library, for an application.
- A real Blossom server has not been tried.

## Standalone Files and the browser menu

On the standalone account page, [page actions v1](page-actions.md) can show
the current folder and range, a way up or back to the account, and the names
in the same order as Files. Folder rows show an item count. File rows say
Private or Public and show the size. Selecting the current folder focuses
the breadcrumb. Selecting a file shows its controls in BitLogin. Download,
copy link, send, payment and changes still require interaction on the page.

Up to 22 entries fit beside the two navigation rows. Larger folders show
20 entries at a time, leaving room for Previous items and Next items. A
paging press focuses the first row of that group on the page. Reopen the
menu for the new group. Changing folders resets the range.

BitLogin checks the displayed account, worker and cached public identity
before offering filenames and again before navigating. On a redraw, account
change or dismissal, an outstanding menu receives an empty string on its
original port before closure. A hidden, busy or checking view, a site
request, a move or copy in progress, and a confirmation have no Files
choices. Only text labels cross the port. No identity, internal IDs, keys,
links or file bytes are included.

## Inside BitBrowser

BitBrowser shows Files as a part of its own menu, not in a tab (the owner, 2026-12-23). It opens this page at
`https://bitlogin.network/connect/?in=menu#files`.

- **The address changes the layout only.** `assets/in-menu.js` marks the page before it is first drawn: no site header,
  the folders beside the list, the actions on top, and BitBrowser's colours and sizes (`assets/in-menu.css`). It is the
  same page, with the same worker, limits and questions. Any page may link to this address, so nothing may ever be
  allowed or left unasked because of it. `menuPage.test.ts` lists every place that reads the mark.
- It counts only at the top, and only where no page opened it. It is not known on `/connect/panel/`.
- **Sizes** are BitBrowser's own units, taken from the page's width: 1104 of them, however many pixels there are.
- **Back** goes out of one folder or form at a time. Each is an entry in the history, at the same address, holding a
  folder's id and no name. A form left by Back was answered "no". While something is being saved, Back waits.
- **Signing in and unlocking** happen on the same page, and Files is next.

BitBrowser hides the page when its menu closes, and asks it `agents-holds/1` before it closes it. The answer is one word
(`assets/holds.js`):

| Answer | Meaning |
|---|---|
| `paying` | money may be on its way |
| `sending` | a file, or a change to the files, is being fetched or saved |
| `words` | something is typed in a form of Files and not saved |
| nothing | closing it loses nothing |

Never an amount, a name or a file. A half-typed password or PIN is not told. A new release of BitLogin loads a hidden
page anew only when the answer is nothing, or after two hours out of sight. For `paying` it always waits: a payment is
over five minutes after its press at the latest.
