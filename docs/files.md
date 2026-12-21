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
- For each folder the newer record wins. A removal is a record too, so a
  folder removed on one device does not come back from another.
- Two devices changing the same folder at once: the later one wins, and
  the earlier change to that folder is lost. Not merged.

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
  sats the person set for one file, and otherwise only on a yes. Paying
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
- **From other apps:** a folder at the top of the Drive shows the files the person's servers hold for their key
  that the Drive doesn't name, put there by other apps. blossom.bitblocks.network is asked through BitRelay's own
  list (GET https://relay.bitblocks.network/v1/me/files, a NIP-98 GET signed for that exact URL, page by page);
  other servers through BUD-02 `/list/<key>` with a list permission note naming no file. A server that won't say is
  named. Each file can be moved into the Drive (taken in as it is, public, under the name given), copied as a
  private sealed copy (the original stays), or deleted from its server after a named, guarded confirmation.
- **Still to come:** grid and list
  views, search and sort, folder sizes, share links and the storage meter; and leaving "Experimental" after a run
  against the real server. Marks from the framing site ("held", "reported") come with the file views.

## F6c. The Drive API: a site's own Files page (2026-12-21)

The owner chose a native Files page in BitRelay over BitLogin's frame: "Yes remove the framed version of drive and make
it feel native", and, asked whether BitRelay may then see file names and contents, "Yes bitrelay can hold them. Go
native" (both relayed by the BitPortal Orchestrator, 2026-12-21). So relay.bitblocks.network no longer frames the
Drive (F6b's "files" mode is gone for it), and reads and changes it through `client.drive` instead.

- **Who:** `DRIVE_API_SITES`, today only https://relay.bitblocks.network. Production only: staging, http and
  look-alikes are refused. On a local copy of BitLogin, a local page may use it, for testing. The person must be signed
  in on the full account and have allowed the site as an application. A guest, a headset's own key, or a locked
  BitLogin gets "refused".
- **What:** `list`, `usage`, `newFolder`, `rename`, `move`, `copy`, `put`, `get`, `link`, `share`, `unshare`,
  `remove`, `find`, `others`, `adopt`, `sealCopy`, `removeOther`, and `onChange`.
  - A private file is sealed in BitLogin before upload, and `get` opens it: the site then holds the contents, as agreed.
  - Its key never leaves BitLogin, and `sha256` is always of the bytes the server holds.
  - `share` makes a file public where it is: the same id and name, now plain bytes. The sealed bytes are deleted.
    `unshare` does the reverse.
- **What stays BitLogin's:** choosing servers, and every payment for storage. No payer is given, so a server that
  charges is refused ("payment-needed"), and the person pays on BitLogin's own page.
- **Limits:**
  - reads at the read pace, changes at the sensitive pace;
  - `remove`, `removeOther` and `share`: 20 a minute (`DRIVE_DANGER_LIMITS`), a folder and all in it counting once;
  - each of those is noted in BitLogin's own storage, and shown on /sites/ under "What sites did in your Drive", for a
    week, 50 at most.
- **Errors:** a `BitLoginDriveError` with a `code`: too-big, full, server-refused, payment-needed, not-found,
  too-fast, invalid, refused. `invalid` and `not-found` carry BitLogin's own words about the Drive.

**What the hidden frame may reach** (2026-12-21): the signer frame's guard (vr-way.md) refuses every address but
BitLogin's own. While the Drive is open for a site, it also reaches the person's own file servers: those on their list,
and those holding files the Drive names. The list is the Drive's, never the site's; it is read at each request, and is
empty once the session it was opened with is gone. The server list is read from relays again after a minute, or at once
where none is known, so one chosen in another tab is used without a reload.

## F6d. One save's files at one press (2026-12-21)

The owner: "in forge, right now to save a world and publish a door i have to approve like 23 bitlogin signs. This is
not good. It needs to be one approval and signing and pushing every blob." Agreed with the Forge session the same day.

- **Asked:** `{t:"file-save-batch", id, title, files:[{name, type, bytes}], post?}` on `nswp-signer` v1. At most 200
  files and 200 MB together, 25 MB a file. One file that doesn't read refuses all of it.
- **Public files only.** A world is never told the server, hash or key of a private file (F6). A private one in a batch
  is refused before anything is asked; a world saving one asks for it alone, with `file-save`.
- **One press, on BitLogin's own page:** the title the world gave, "N files, X MB in all", that they are in public, the
  person's servers, and "then one post" where `post` is set. With no server chosen, BitBlocks' own is offered on the card,
  as for an item. Nothing is saved before the press.
- **Saved in order,** in a folder named for the save, under the world's own. A folder holds 200 files; the next is
  "Name 2". The index is written once for every 25 files. A file the Drive already holds in public, by its hash, is answered from it
  with nothing uploaded (`already: true`): a republish resends mostly unchanged files.
- **Answers:** `{t:"files-saving", id, done, total}` after each file, then `{t:"files-saved", id, files:[{sha256, url,
  size, already?}]}` in the order given. Stopped partway, the files saved so far with `partial: true` and `reason`:
  `server-refused`, `payment-needed`, `full`, `too-big`, `no-server` or `window-closed`. A retry is a new batch.
- **Checked in the world's signer:** each entry is held to the file asked (its size, a link to its own hash, http(s)).
  The page's progress is checked the same way as it comes; the wait for the page starts again with each file.
- **`post`:** after a whole batch, the world's next kind-1 note is signed with no question, once, within 10 minutes. It is for the site and account that
  had the yes, and is gone after a lock, a sign-out, a switch of account, or a reload.
  Only the "are you sure?" a note asks the first time in a world (docs/no-allow.md NA2) is passed; every other rule a note
  is held to stands. Nothing else stands after a batch: no grant to save more.
- **Pace:** two asks a minute and ten an hour, as for any question put to the person. A batch they said yes to, with a
  file saved, starts the count again, so only the unwanted ones add up.
- **Not for** a guest, a headset's own key (deviceGrant), or VR way yet: there a world saves file by file. Where the
  signer answers it, `state` says `supportsFileBatch: true`; a world that doesn't see it keeps to `file-save`.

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
