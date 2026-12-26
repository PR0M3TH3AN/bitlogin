# A site's own folder in the person's files

A site on a short list keeps its worlds as files of the person's, on the person's own file server, in a folder of its own.
BitLogin seals, sends, reads back and lists each file. The site is given back only files it made itself.

Code: `embedded/ownFolder.ts` (which sites, and the words), `embedded/ownFrame.ts` (what a site asks), `drive/ownFiles.ts` (a
save, step by step), `drive/ownVersions.ts` (what stays), `drive/ownPace.ts` (how many), `worker/siteYes.ts` (the permission).

## The permission

The list is `OWN_FOLDER_SITES`: exact addresses. Another address, or other words, is a new decision for the owner.

> **Save your worlds in your files, in a folder of their own**
>
> For this it sees only the files it made. It can save by itself while its page is open. It can't make them public or pay for
> storage.

- The site asks with `{ t: "want", id, more: ["own-files"] }`. Asked for before a sign-in, the line stands on that sign-in's card, in
  BitLogin's window or on the phone, and its Allow gives both. Asked for later, from a press, BitLogin's window asks it alone.
- It is kept sealed with the account, for that exact address, so it counts on every device. It is given and taken back on Sites you
  allowed, and a device that is already signed in stops within five minutes.
- "Not now" is told as `{ t: "refused", id, why: "declined" }` with the id of that `want`, and then the state. A window that is
  closed, or a question nobody answers, is never told as `declined`: the site may ask again at the person's next press.
- `state` then carries `"own-files"` in `more`. A guest, an application's client and a headset signed in with a key of its own can't
  have it.

## What the site can ask

| Ask | Answer |
| --- | --- |
| `own-put { key, name, bytes, type, uses?, base?, open?, checkpoint? }` | `own-saving { step }` while it goes, then `own-saved { file, sha256, size, at, listed, servers, room?, today?, already? }` |
| `own-list {}` | `own-worlds { worlds }` |
| `own-list { key }` | `own-versions { key, name, versions, newest?, room?, today? }` |
| `own-get { file }` | `file { name, type, bytes }` |
| `own-name { file, name }`, `own-remove { file }` | `own-done { file }` |

`key` is the site's id for one world (24 hex digits). `uses` names the earlier files a version needs, 40 at most; `base` the version it was made
from; `open` the version on screen. `newest` is the version to open: it isn't always the one with the latest time.

A save is sent, read back from the server and only then listed. `listed: false` means that the file is there and the list isn't yet: the same
bytes again finish it, and nothing is sent twice.

A refusal is `refused` with `why`: `not-allowed`, `signed-out`, `no-server`, `no-fitting-server`, `unreachable`, `full` (with `room`), `folders-full`, `too-many-today` and
`slow` (with `after`, in seconds), `too-big` (with `limit`), `server-refused`, `unread`, `not-found`, `missing` and `newer` (with `files`), or
`unclear`: it may have been saved, so the same bytes are sent again. Without `why`, the request itself wasn't one BitLogin takes.

A save goes to the first server on the person's list, and to the next where that one doesn't take it, or can't hand it back. A full one
is first made room in, as below. Only where none is left it is refused, with the reason that helps most. `no-fitting-server`: none of them
takes such files, as one for pictures only, or one that wants paying. Each server's day is counted by itself.
A question before or after a file waits 10 seconds for a server. One that couldn't be reached is asked last for the next five minutes.

## What stays

For each world: the newest 10 versions without a name, the last one from each of the 10 latest earlier days, and every version that was named,
renamed or moved. An older one makes room only after the new one is stored and read back, and waits a day before it is deleted. A version
that a later one needs keeps its bytes until nothing needs it.

**A full storage changes none of that.** Only what had made room already, and was waiting out its day, is deleted sooner. If that isn't enough, the
answer is `full`, with what uses the room; nothing of the new version stays behind, and nothing that was listed has gone. The site keeps
the version on the device and hands it over again later. `https://bitlogin.network/connect/#files-largest` opens the person's files with the
largest first.

## Who sends

BitLogin's worker decides, seals, signs and checks. It reaches no file server itself: its headers and its own guard allow BitLogin's
address and BitRelay's alone, and that stays so. The signer frame, whose headers allow https, carries each request
(`drive/fileDoor.ts`): a server's address, `/upload` or a file's hash, five headers and the sealed bytes, and nothing else. The
worker takes the addresses from the person's own server list alone: a server they took off it is asked for nothing, not for an
older version kept there either.

Somebody with no server on that list reads one line more before Allow: "Your files are kept on BitRelay. You can choose another
place under Files." Their Allow then puts BitRelay on the list; "Not now" changes nothing. A list counts as empty only
where the person's own relays are known and all of them have answered, BitRelay too, and more than half of all that were asked. For an
account made in this browser in the last half hour no relay's word is waited for. Otherwise nothing is added or allowed: "Your list of servers
couldn't be read. Try again, or choose a place yourself under Files." A server chosen there counts at once, also while a relay stays silent. Emptied later,
the next save is refused with `no-server`.

The site can't put a request, and the frame carries none for a guest, at an address that may have no folder, or without the person's yes.

The yes is asked for again before each request. Taken back on BitLogin's page, the folder shuts at once in every open page that
shares that browser storage; anywhere else a save reads the account's record first, so the next save is refused. Where no relay
answers, the last word read counts, for a day at most. No request is sent on to another address.

## Limits

10 saves a minute and 300 an hour for one site, and 60% of what the server takes from the account in a day. A save refused as full, or
because the server was still busy with that file, isn't counted towards the day. A file is 50 MB at most, or the server's own limit.
