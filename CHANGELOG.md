# Changelog

Tracks changes to `@bitlogin/core` and `@bitlogin/widget` that matter to a
site with its own vendored copy (see "Updating your integration" in
`README.md`). Not every commit needs an entry — only ones where a site
sitting on an older vendored copy is missing a fix or behavior change it
would plausibly want. Newest first.

## Unreleased · The whole backlog in one review

- `reviewBacklog({op:"bring", …})` signs and publishes up to 2,000 new proposals after one review, where
  `supportsBacklogBring` is true. A second try writes no card twice and changes none that was edited since
  (`docs/agents-backlog.md`). The other operations are as they were.

## Unreleased · The phone calls BitBrowser by its name

- When a headset signs in from a phone, the phone's question names BitBrowser, and the headset where BitBrowser says which:
  "BitBrowser on Quest 3S". It said "Wolvic" before. Other browsers keep their names.

## Unreleased · Purchases that can't be opened any more

- A purchase its selling service says can't be opened any more isn't said to be held, isn't handed to a site or a world,
  and isn't sold again. The window says why. Under Purchases it stays, with its order number, whom
  to ask and a way to look again.
- One that was only cancelled and still opens says so.
- A purchase part paid before its seller stopped selling can still be finished, at the price it was begun at. Nothing new
  is begun of it.
- After a late answer from the mint the window waits a minute where the service was asked too often, says so, and can be
  closed meanwhile. It stops asking where the answer won't change.

## Unreleased · A first visit makes one guest

- A first visit now makes one guest, however many frames of the page ask for it at once. Nothing changes for a site: this
  is in BitLogin's signer frame, not in the client.

## Unreleased · The buying window says more exactly how it stands

- A purchase that is part paid at an earlier price keeps that price, and shows what is paid and what is left. The rest is
  paid only at a press of its own. In VR it is finished on BitLogin's own page.
- Where the mint answers late and the window is still open, the window says how it ended. Where one part was paid and the
  mint gave no answer about the next, the window says that, and VR does too.
- Where an item or the selling service is paused, the window says so, and that anything paid before still counts.
- `buy()` takes `unknown: true`: a page that has words for it is then told `{ status: "unknown", order? }` where nobody
  knows whether anything was paid. Without it the answer is "paid-unconfirmed", as before.
- Something already held is handed over again with what it delivers only to the site it was bought through. Any other site
  gets the receipt alone, as before.
- A purchase begun at one site and finished at another says before the press that the second site gets what was bought too,
  and where nothing is left to pay it can be finished without that.
- The sign-in form's first line reads "One account for this site and many others. A name and a password are enough." With
  `start="sign-in"` there is none.
- A payment's question shows the most that sending it can cost, with the mint's own fee in it.
- Where more storage on BitRelay is offered, it says that worlds can keep a person's saves there too.
- BitLogin's own address is read whole in a narrow panel: the name makes way for it, or it has a line of its
  own. The buttons that name an address have a line of their own too, so it
  doesn't break in the middle.

## Unreleased · A question asked right after another one stands

- A site that asks its next question while BitLogin's window still shows how the last one ended gets that question put,
  also where the page is slow to load.
- A site that asks for a folder of its own hears "Not now" as `refused` with `why: "declined"`, and so can tell it from a
  question nobody answered.

## Unreleased · Computers are listed by their own names

- In the list a site shows of the person's own agents, a computer that was added without a name stands under the name it
  gives itself, and no longer as "A computer". A name the person gave stays.

## Unreleased · BitLogin's name can be read in the dark

- On a device set to dark, the name at the top of "Sites you allowed" and of the speed page was black on nearly black. It
  is light there now, and the account page and the page that signs in a device show the seal in its own colours again.

## Unreleased · A purchase paid at an earlier price is finished

- An order whose every part is paid is unlocked whatever its listing asks today. One that is part paid and doesn't match
  is said to be unchecked, with where to look.
- Where every part went and the selling service hasn't counted it yet, the window says so.

## Unreleased · Files says why a server didn't take a file

- Where a file server gives a reason a program can read (`X-Reason-Code`), Files says in its own words whether the
  storage is full, the day's uploads are used up or the file is too large, and what helps. Any other answer is shown with
  the server's words, as before.
- With two servers, the one that gave such a reason is told, not the last one asked. Where the other took the file, Files
  says where it is and why it isn't on both: `put()` tells it to `missed`.
- A chosen file that no server took stays in hand, with "Try again", until it is saved or let go.

## Unreleased · A purchase's notes are written one at a time

- What a wallet writes down about a purchase is written by one tab at a time, and no relay is waited for meanwhile. Where
  the browser doesn't give what was written, nothing is sold and nothing is changed.
- Notes that can't be opened or understood are kept as they are beside the new ones.
- A listing's older order stays beside a newer one where a part of it was paid or tried, and is taken up first.
- Once Pay is pressed, "Don't buy" is out of reach until the window says that nothing was paid.
- `payment_amount_differs` from BitUnlock is said for what it is, with the order's number.

## Unreleased · The wallet reads its copy again, and notes sats before they are added

- The wallet asks the browser again for its copy where a read fails. Where it still can't be read, the wallet says so and
  changes nothing. A copy that is there and can't be opened is put aside and tried again at every opening.
- Sats being added are written down before the mint is asked for them, as a payment is. Where that can't be done the paid
  invoice waits at the mint, and the wallet asks again when it is next opened.
- Sats being added belong to the account that asked for them: `EcashStore.canKeep(of?)` is told whose they are and may
  also answer `"cleared"` or `"other"`, and `SeedWorker.as(of)` names the account whose seed is meant.

## Unreleased · A view from the account's list begins at its top

- "Export identity", "Lock settings" and the others open scrolled to their heading, with Back beside it instead of at the
  foot. In BitPortal's panel such a view stands alone, without Files, Purchases and the wallet under it.

## Unreleased · A page's own "Not now"

- `client.notNow()`: asks BitLogin's window, opened by this page, to close. "closed", "paying" (it stays: say that it is
  still being checked) or "none" (docs/sign-in-window.md §SW22).

## Unreleased · Every question ends the same way

- BitLogin's window shows a tick and closes by itself when it has done what it was opened for. Where something didn't
  work it says what, stays, and offers "Try again" only where that can't do it twice (docs/sign-in-window.md §SW22).
- A window closed on its question is told to the site at once, as `refused` with `why: "declined"`, unless a payment had
  begun. A site that waited for its own time limit there hears it sooner; nothing to change.
- A yes that couldn't be carried out is told as `why: "failed"`, no longer without a reason: offer it again. Never said of
  a payment. `options.why` of the client has it too.
- The panel says `{ t: "typed", typed }` while something the person typed stands in it, for a client that closes it at a
  press beside it.
- A press counts only if it also began after a question's first 0.9 s.
- `lookSave()` and `itemSave()` take a note they returned signed, and publish that same note again.

## Unreleased · Raising a payment limit asks who it is

- Raising the limit on payments without a receipt, or what a file server may charge without a question, asks for the
  password or passkey. Lowering either doesn't. `pay.setLimit()` and `setAutoPay()` fail as `ProofNeededError` until
  `proveSelf()` has succeeded, for five minutes.
- The wallet offers BitLogin's lock once, when it holds more than 5,000 sats on a device without one.

## Unreleased · Signing out covers the sites signed in here

- Signing out of BitLogin also ends the sites kept in the same storage as the same account, and open worlds hear it at
  once. Taking an account off the device does the same. Other accounts stay.
- On BitLogin's own pages, sites it knows of and can't reach from there are named before the sign-out, with the choice to
  sign out of them on every device. The sign-out here waits for no relay.
- `bitlogin-logout` can carry `detail: { read, sent }`: two promises, for a host that keeps the page until the person has
  read how it went. The button is called "Sign out".
- What a press on "Sign out" opens is scrolled into sight, where the button was at the foot of a longer view.

## Unreleased · Files inside BitBrowser's menu

- `/connect/?in=menu#files` lays the Files page out for BitBrowser's menu. The address allows nothing more than the page
  does without it. BitLogin's own page only: nothing to re-vendor.
- A page of BitLogin's that is hidden is no longer loaded anew by a new release while a payment or a file is on its way.

## Unreleased · A world can keep its saves in a folder of its own in the person's files

- A world on BitLogin's list (the Forge, `https://forge.bitblocks.network`, alone) can save its worlds as files of the person's, on
  their own file server, and open them again on another device. It is given back only files it made. BitLogin sends each one,
  reads it back, lists it, and only then lets an older one make room.
- Asked once, on BitLogin's own page or in the phone's one Allow, and kept with the account. Taken back on Sites you allowed.
- Somebody with no file server on their list reads that BitRelay keeps their files. It goes on the list with their Allow.
- A pairing offer carries `own: true` where the world asks for it. Older pages leave it unread.
- `/connect/#files-largest` opens Files with every file in one list, the largest first.
- The messages are in docs/own-files.md. A site not on the list has nothing to change.

## Unreleased · A record of sats being added is opened like the wallet's others

- BitLogin asks each time before a site may open a record of sats being added (kind 7374), as it does for the wallet's other
  records. An application whose Allow names that kind reads it there, and the Allow now says so in words.
- "Add sats" says that the sats arrive in the browser the invoice was made in.

## Unreleased · A comment can start a new chat with an agent

- A world on BitLogin's list for this sees `starts` beside a computer that can begin a new chat, and sends a comment to it as
  to a session. The chat's own handle follows in `agentsComments` as `session` (docs/agents-comment.md).
- The line under "Send your comments to your agents" names this. An earlier yes stays good for comments, with no new question.
  For a new chat, `starts` then carries `ask: true`: send `agentsAllow` with `start: true` from the press that starts it.
- `siteYesSet()` of the headless signer takes the number of the line the page showed (`AGENTS_WORDS.version`). Left out, the
  yes is for comments alone.

## Unreleased · A comment to an agent can carry leave to build

- A world on BitLogin's list for comments to agents can send `build` along with a comment, after the person's own press for it. It
  goes only to a computer that is there now, and the answer says whether it went (docs/agents-comment.md). Without it nothing changes.

## Unreleased · A question asked too often says so

- A site that puts purchases, payments or tips to somebody too often hears `why: "slow"`, with words it can show, and
  the application client passes it on: nobody was asked and nothing was paid. It heard only "refused" before, which a
  site had to take for "not known". How often a site may ask is unchanged (docs/sign-in-window.md §SW20).

## Unreleased · Restoring compares the mints in your wallet first

- Restoring compares the mints in your wallet first, and a mint with the same keys as one you have isn't added twice
  (docs/ecash-seed-counter.md, rule 3b). Nothing for a site to change.

## Unreleased · Signing in before the page has finished opening

- A sign-in pressed in a page's very first moment keeps its connections: the profile's name and picture are found, and
  relays that lack the account's copies are given them, as after any other sign-in.
- Nothing for a site to change.

## Unreleased · A world's list is looked at again before it is signed

- A change to a world's guest or block list looks up the newest list again at the press. Where another device changed it
  meanwhile, nothing is signed and the page says so. `guests.sign()` now takes the list it replaces, or null.

## Unreleased · A guest is told in one line, and "Make this your account"

- The guest's line and its button say the same in the panel and in the sign-in window: "Make this your account", in place
  of "Secure this account". The step at sign-up is called "Save your 12 words".

## Unreleased · A new account's 12 words stay until they are saved

- The step that shows a new account's 12 words is part of the sign-in until it is finished: opened again, BitLogin goes
  back to it, for a password's account and a passkey's. Until then the words are kept sealed with the sign-in, in this
  browser only, and they are deleted when the step ends. No `bitlogin-login` is sent and `readCachedSession()` answers
  `null` before that, as at a sign-up.
- `logout()` during that step shows it again, with what signing out would lose; asked a second time, it signs out. The step
  has a "Sign out" of its own, which asks twice too.

## Unreleased · A world's saves can use the room claimed on BitRelay

- A world can hand BitLogin a record that was signed for it (`relayPublish`), and BitLogin sends it to BitRelay signed in
  as the person, so that it counts towards the room they claimed. The world never gets the sign-in. Offered as
  `supportsRelayPublish` in `state`; not to a guest or an application's set (docs/bitrelay-enroll.md, "A world's saves").
- The last 1 MB there, and a fifth of the day's records, stay free for BitLogin's own.
- A save left behind when the page closed can be handed over at the next visit: only a world's own, and never one that
  was deleted, or that a relay of theirs has a newer one of.

## Unreleased · "Add sats" knows what a purchase is missing

- A purchase the wallet can't cover says how many sats are missing. "Add sats" opens the wallet with that sum filled in,
  what sending costs included, and leads back to the purchase once they have arrived. The site waits for its
  answer for about five minutes; after that Pay is no longer offered, and it says to press Buy again. Nothing
  is paid without the person's press (docs/paying.md PY18).
- On a phone the invoice has "Open a wallet app", as a phone can't scan its own screen.
- What is held is counted at the mint that pays, with the mint's own fees where it takes any. In VR too.
- Purchases names something that was bought elsewhere by its seller's own listing.
- Nothing for a site to change.

## Unreleased · A comment in a world can go straight to the person's agents

- A world on BitLogin's list (the Forge, `https://forge.bitblocks.network`, first) can send a spatial comment to one of
  the person's own agent sessions, with no agents page open anywhere. BitLogin's worker seals it, sends it over its own
  connection signed in as the person, and hears how it went. The world gets names, a handle for each session and the
  comment's step: no key, envelope, relay or challenge.
- Asked once, on BitLogin's own page, and kept sealed with the person's account, so a headset signed in earlier has it
  too. A phone that signs a headset in to such a world shows the line beside the rest, before its one Allow. Given and
  taken back on Sites you allowed.
- `@bitlogin/core`: `RelayConnection` takes `askAgainSignedIn`, which asks its open questions again once a relay has
  taken its sign-in. Off unless set.
- The messages are in docs/agents-comment.md. A site not on the list has nothing to change.

## Unreleased · BitLogin signs in to BitRelay for a claimed room

- Where BitRelay answers a record of BitLogin's own with "auth-required", BitLogin signs in there as the person and
  sends it again, so the room they claimed counts. BitRelay alone; never for a guest, nor where the person stopped
  using it (docs/bitrelay-enroll.md, "Using it").
- A record of BitLogin's own that BitRelay has no copy of is sent on to it when BitLogin next reads that record.
- Core: `RelayConnection` takes `signInAs`, in place of `authPrivateKey`: asked for a key only once the relay has
  refused a record for want of a sign-in.

## Unreleased · The mark of a success is shorter

- The ring and tick after a sign-in, a new account or a saved wallet covers the widget for half a second, not for 1.1.
  Nothing under it can be pressed until it is gone. Where less motion is asked for, it doesn't fade.
- On the page that signs in a headset, a notice that is a list has its marks inside its frame.
- The account page says when an account already has more storage on BitRelay, and when BitRelay didn't answer. Before,
  the button was just missing.

## Unreleased · A sealed text is signed only for the site it was sealed for

- `client.encrypt` marks what it seals with the site that asked, in a way only the account itself can read. Any other
  application opens the text as before.
- A note whose text is sealed is signed for an application where BitLogin sealed that text for the same site, or where
  the same replaceable record already held it: a list whose public part changes keeps its private one. Otherwise it is
  refused, and the application seals the text again. A site without a permission set has no sealed text signed.
- A text in the older scheme (NIP-04) is judged by its form, so what comes back never depends on whether it opens. The
  same goes for notes put to the person on BitLogin's own page.
- `decryptEvent` opens BitLogin's own records for nobody, whatever note they lie in. The wallet's records (NIP-60) are
  opened in their own kinds, for a set that names them, as before.
- `decrypt` never takes the person's own key for a service, whatever the set names. Records of theirs are opened with
  `decryptEvent`, as before.

## Unreleased · "Get more storage on BitRelay" says what it gives

- The account page's button for BitRelay's free allowance names what is in it: 25 MB for files, 10 MB for posts and
  settings, and more uploads a day, and says who can use the 10 MB so far. Its old comparison with an account that
  hasn't claimed was out of date, and is gone. BitLogin's own page only: nothing to re-vendor.

## Unreleased · One press on the phone covers BitLogin inside VR and an application's permissions

- Signing in a headset from a phone: an application's permissions and "Use BitLogin inside VR" are given together, each
  as a grant of its own. Nothing is left to allow in the headset.
- The phone's screen shows them as two parts: what the application can do, then what BitLogin inside VR adds, one thing to
  a line, and for which worlds.
- A phone that can't finish says why, and the headset stops waiting.

## Unreleased · A name that is cut ends in dots

- A name over 48 characters, a person's or an application's, was cut without a sign. It now ends in "…", in BitLogin's
  own windows and in what a site is told (`state().profile.name`). It is for showing: read the kind 0 note itself before
  you write a profile back.

## Unreleased · A door opened by its address tells BitBrowser who is signed in

- `/connect/#files`, `#wallet` and `#purchases` say it too, as the account page does, so BitBrowser closes its window to
  the room there. Hosted pages only: nothing to re-vendor.
- While a code or number for your phone is on screen, the page's title is `Code for your phone · BitLogin`, so BitBrowser
  can open that window only then. On BitLogin's own pages only; a site's title is never touched.

## Unreleased · Kinds kept to one application are kept to it in encrypted text too

- As with the kinds only BitPortal's addresses may have signed, a note of a kind of its own is encrypted only for them.
  Two local copies may still do it. Hosted pages only: nothing to re-vendor.

## Unreleased · A button shows when a press on it counts

- BitLogin ignores a press in the first 0.9 seconds of a question, as one meant for the site. Its buttons now stand
  slightly faded for that time and come up to full when they work. Hosted pages only: nothing to re-vendor.

## Unreleased · The price, the seller, the payer and Pay stay in sight

- While a purchase is read, a foot at the bottom keeps the whole price, the item, who gets it, who pays, "Don't buy" and
  "Pay" in sight, and shows when more is behind it. Who pays is new there: the account as BitLogin knows it (docs/paying.md PY17).
- The list of parts begins with the sum, "You pay", for a page that shows the panel at its full height.
- A purchase begun before shows what is left to pay as the sum, and beside it what was paid already.
- Pay does nothing unless price, item, seller and payer are in the frame at that press.
- With every part paid already, the other button says "Not now". Where some of a purchase was paid, a site that asked is
  no longer told "declined".
- An item's title over 80 characters ends in dots where it is cut.
- A page showing the panel for a purchase may give its frame a `max-height`, of 200 px or more.

## Unreleased · Purchases in VR follow the payment limit

- With BitLogin inside VR, a purchase is held to the limit a payment has: 1,000 sats unless the person chose another.
  Over it, the world hears `refused` with words that name the price, the limit and BitLogin's own page. What is held
  already opens at any price (docs/vr-way.md). In BitLogin's signer: nothing to re-vendor.

## Unreleased · The recovery phrase's file fills in its words

- "Restore from an export file" takes the recovery phrase's text file too: its 12 words are put in the field, and
  Continue is the person's own press. The file is read on the device and kept nowhere.
- The page that asks for the 12 words offers it too: "Read them from my saved file", under the field. Another kind of
  file is told where it goes. Continue now stands above the optional export file.
- Choosing an export file beside a typed recovery phrase no longer empties the field.

## Unreleased · More of our own sites are called by their names

- BitLogin's questions and its list of allowed sites now name BitPulse, BitRelay, Forge, COMBATRIG and ten worlds of
  bitblocks.network. It goes by the exact address, and a name is all they get: what a site may do stays as it was.

## Unreleased · A first purchase is known at the next site

- A purchase notes in this browser that the account holds a receipt, so the next site the person allows is handed it with
  the sign-in. Before, that waited until their purchases had been read once. No site needs to change anything.

## Unreleased · The page head on a phone

- On BitLogin's own pages the links take a line of their own on a phone, so none breaks in two or touches the name.

## Unreleased · The recovery phrase can be saved as a text file

- At sign-up, "Download as a text file" stands beside "I'll write them down". After it the person says that they can read
  the words in the file, and no words are asked. The file is made in the page and sent nowhere.
- In a headset, writing down comes first. An imported key is still shown and confirmed after either way.
- Recovery takes the words as they are typed or pasted, the file's numbered lines too.
- Files saved from the account pages wait up to a minute for the browser to take them.
- The 12 words stand whole, two in a row where three have no room. Links are lighter in dark: `--bl-link` sets their colour.

## Unreleased · The wallet says what became of an earlier payment

- A payment found paid later is said on the wallet's first screen and in its history. An open wallet asks the mint once
  each time it is looked at again.
- The screen that asks says how many sats wait, and shows a warning between the amount and the buttons.

## Unreleased · A site is told how long a sign-in lasts

- The client's `remembered` is true for someone signed in with no Allow, as a page loaded again knows them; it is absent
  where that isn't known. `needsMore` is no longer said of a guest.
- BitLogin's question says that a new tab asks again too, where a sign-in is for one visit.

## Unreleased · After a sign-out, the guest a page asked for

- A page that asked for its family's guest is answered with the guest at a sign-out, not only once it is loaded again.
- BitLogin's window says so where this browser won't keep a sign-in for the site.

## Unreleased · One press where the browser didn't keep a sign-in

- Where a site was allowed and remembered, and its browser let go of it since, BitLogin's window signs it in again at the
  site's own press, with nothing new to allow. It asks in full where the site wants more, was signed out of or taken back.
- No new client copy is needed for it.

## Unreleased · An account made from a headset's guest is said to be made

- Where the headset then isn't signed in, its page and the phone both say the account is made and how to sign in with it,
  and the headset's page offers no code for another.

## Unreleased · A purchase in the panel tells its page why too

- `buy` with `panel` calls `options.why` before the answer `null`, as it does with the window.
- Docs: `null` means not confirmed; `llms.txt` begins with BitLogin's own window.

## Unreleased · The phone says what a sign-in gives

- With "Use BitLogin inside VR", an application's own permissions are asked for on the device, and the phone says so.
- A phone that can't finish says so, and the headset stops waiting.

## Unreleased · The wallet leaves out sats that wait on an earlier payment

- The next payment uses the others, and the page says how many wait where the rest isn't enough.

## Unreleased · Files changes start from the folders as they are now

- `createFiles`: each change reads the folders first, and changes are made one after another. With no relay answering it
  is made on the browser's own copy and sent later, as before. `put` also takes a function that finds or makes the folder.
- Of several copies of a folder, on relays and in the browser, the one changed last is taken, whenever each was sent. It
  is sent again to relays where an earlier one has the later date.
- Tabs of one browser make changes in turn. `FilesStore` takes an optional `pubkey` for it.
- `put` tries its change before it uploads, and deletes what it sent where the change is refused afterwards.

## Unreleased · One question at a time

- A question put to the person is finished before the next one of the same page. `pay`, `tip`, `buy` and the others take
  `options.why`, told "declined", "open" or "unclear" before the answer `null`. `null` means not confirmed: look before
  you ask again.

## Unreleased · A site that was allowed may ask for more room passes

- Ten a minute and 120 an hour (it was two and ten), as for a signed-in person's and a guest's. Nothing else is raised.

## Unreleased · What a site has signed is counted in one place

- The count of a site's notes, reactions and passes is kept before they are signed, for every site.
- A signed-in person's and a guest's passes: ten a minute and 120 an hour for each site.
- `sign` and `pass` are refused with `why: "slow"` where a site asks too often, and `why: "unsaved"`, with `words`, where
  the browser couldn't save.

## Unreleased · A page that takes long says so

- The panel's wallet, files and purchases have one limit over the whole opening, and "Try again" begins on a new worker.
- `createHeadlessSigner` takes `signal`: ended, also while its worker is still starting.
- In Safari a page carries out its crypto worker's reads and writes. Copy all files of a release together, as always.

## Unreleased · Your relays

- BitRelay (`wss://relay.bitblocks.network`) is first in the built-in relays. It is one more copy, and never one of the
  two a new account needs. A page that sets `vault-relays` is left alone.
- "Account backup health" is now "Your relays" (docs/relays.md). It says first whether the account is safe, then what
  can be done: send copies where they are missing, stop using a relay that doesn't work, use it again, or add one. A
  relay of one's own is one more copy, as a new device doesn't look there: `changePassword` takes `uncounted` for it,
  and `alsoEndedAt` for relays that only get the end of the old password.
- Copies are topped up by themselves, once, for someone who stays signed in.
- Nothing new is written to relay.mostr.pub or nostr-pub.wellorder.net. An account is still looked for there, last.
- A relay that asks for a sign-in before it takes a login record gets one, as the record's own key, once.
- A relay that is only an extra copy (BitRelay, a relay of one's own) and stalls no longer stops a new account, a password
  change or a recovery. It isn't written to then, and is waited for only a moment longer than the rest (`RelayPool`'s
  `extras`).
- The signer answers `state` with an Allow only once it is kept, so `remembered` and `until` no longer change a moment
  after `unlocked` is first true.

## Unreleased · A page that can't be loaded says so

- Opening the wallet, your files or Purchases says so at once. Where part of BitLogin's page can't be loaded, or takes
  over 12 seconds, it says that, with "Try again". The same for a site's question that needs one of them.

## Unreleased · The password form takes a login name

- "Rotate password" has a login name that can be typed. It is filled in where it is known: since a sign-in on this page.
- `changePassword` takes `expectPublicKey`: a login name and password that open another account are refused.

## Unreleased · A purchase that is paid finishes by itself

- Purchases collects an order whose every part is paid, also where its listing was withdrawn or changed since. Where
  finishing starts a provider's work, or that isn't known, it waits for "Finish", and says so first.
- `UnlockClient` has `paidUp`, and `unlock` takes a listing's coordinate alone.

## Unreleased · Files: changes made in quick succession

- Files dates each record of a folder, a removal and its settings after the one it replaces, so the last of several
  quick changes is the one relays keep. A folder removed with no relay answering, and changed on another device since,
  is kept.

## Unreleased · Switching accounts finishes a payment first

- Choosing another account, or adding one, while BitLogin is paying in any of its tabs, windows or panels says
  "Finishing your payment, then switching you." and does so, as signing out does. `switchAccount` and `addAccount` of the
  headless signer take a `waiting` callback, told when there is a payment to wait for.
- Signing out and switching wait for sats being received or added as for a payment.
- The account list marks the one signed in now, also in a window just opened.

## Unreleased · "Lock now" during a payment asks first

- With a payment going, "Lock now" says "A payment is still going. It will be finished after you unlock.", with "Lock
  now" and "Wait". "Lock now" locks at once, as ever; "Wait" locks by itself once the payment is over, after 90 seconds
  at most. Too many wrong PINs lock at once, with no question.
- Purchases no longer lists as not finished one whose receipt is there.

## Unreleased · Signing out finishes a payment first

- Signing out while BitLogin is paying, in any of its tabs, windows or panels in this browser, says "Finishing your
  payment, then signing you out." and does so: after 90 seconds at most, and then up to 10 more to send what is left to
  finish to the account's relays. No new payment begins meanwhile. With nothing being paid, signing out is as before.
- In VR a world's own sign-out, and a change of account elsewhere, wait for that frame's payment the same way.
- BitLogin's own window or tab asks before it is closed while a payment is going, in the browser's own words.
- An unfinished purchase this browser couldn't send to its account's relays is sent at that account's next sign-in here.
  Newer settings from another device no longer replace what was noted here as paid, or as asked of a mint: it is added.
- Of more than 20 unfinished purchases, the oldest with nothing paid is let go first, not simply the oldest.
- Browser data cleared, and a site taken back on another device, wait for nothing.

## Unreleased · The backup check and re-send reach every relay

- The check, and the re-send after a sign-in, go a few relays at a time and one record after the other, and ask a relay
  that refused the connection once more. BitLogin keeps its open connections under the thirty Brave gives a site: past
  that, relays were shown as not answering, and copies didn't reach them. `RelayPool` takes `atOnce`.
- "Test this mint" knows a mint that answers "Duplicate outputs", and says what became of the sat when it can't finish.

## Unreleased · You can leave while an invoice for adding sats is paid

- An invoice made to add sats is written down, sealed in this browser, before it is shown. Its sats are taken at the next
  opening of the wallet, or when its page comes back to the front, and "1,000 sats arrived" is said. Where it can't be
  written down, no invoice is shown. A VR session may ask one more action for it, `ecashFunding`.
- Received and added ecash is written down before the mint is asked, as a payment is. A wallet's writes name their account.

## Unreleased · Purchases finishes an order whose parts are all paid

- "Finish, nothing more to pay" is offered for it, whatever the wallet holds.

## Unreleased · A payment is written down before the mint is asked

- The ecash a payment is about to have made is sealed in this browser before the mint is asked for it, and let go once
  it is kept. A payment that stopped half way is picked up at the next opening of the wallet, from what the mint signed.
  Where it can't be written down, nothing is asked of the mint and nothing is paid.
- What was written down is let go only once its mint has settled it, or hasn't in 30 days from the first time it was
  asked. The mints are asked side by side, each for 20 seconds at most, behind the open wallet: the balance can go up
  when one answers.
- A world's own VR payments do the same (`ecashBegun`, one more action a VR session may ask).

## Unreleased · No button for storage a browser won't give

- "Stay signed in across worlds", and "Keep me signed in here", are shown only where a press can still change something.
  Brave says a framed page has access already, and refuses BitLogin's own storage even at a press: the panel there keeps
  a sign-in of its own, and says nothing of it.

## Unreleased · The mint is asked before an unfinished order is checked again

- Before a mint is asked to pay a part of a purchase, which mint and its own id for the payment are kept with the order.
  When the purchase is taken up again, that mint is asked first how the payment ended.
- While it is still being sent, or the mint can't say, the order is only read: no invoice is replaced and no Pay is
  offered. The site hears "unconfirmed". Once the mint says it was paid, its proof is kept and goes with the check.
- A mint's "not paid" within a minute of being asked to pay counts as not known yet.
- Where money went and isn't counted yet, the person is told which seller to write to.
- A purchase isn't begun where what was bought before can't be read.

## Unreleased · Nothing is offered to be paid until an unfinished order was checked

- Where the selling service can't say how an unfinished purchase stands, BitLogin says it couldn't be checked and to try
  again, and offers no Pay. Its invoice may have been replaced meanwhile, and the new one could have been paid as well.
- Each part the wallet says was paid is kept with the order, with its proof of payment. The proof goes with every later
  check, and a part that isn't counted yet is said to be paid already, and never offered again under a new invoice.

## Unreleased · In VR, a payment nobody knows the end of is said to be that

- An invoice paid inside VR is waited for 90 seconds, as a purchase is. Where the mint doesn't say whether it was paid,
  the person is told so, and to check their wallet before paying it again. The mint's own error isn't shown for it.
- One that turns out to have been paid later is told to the phone.

## Unreleased · A payment goes on when the panel is put away

- A purchase being paid when BitLogin's panel is hidden is finished behind it, and its receipt is kept. The site is told
  "unconfirmed", and has the receipt when it next asks.
- The panel tells the page showing it `busy` while something is under way, and when it is over (docs/sign-in-window.md
  §SW19.8). A client that keeps the panel can wait for that before it lets the frame go.
- A tip or an invoice that couldn't be paid is answered "no" when the panel was put away meanwhile. Where the mint
  doesn't say whether it was paid, within 90 seconds, the person is told so, and to check their wallet before paying
  again, and the site isn't told "no". The payment is followed for up to five minutes, so that its change is kept, and
  the site is told if it turns out to have been paid.

## Unreleased · A purchase is kept until its payment is known

- Where a mint gives no clear answer to a payment, the purchase stays under Purchases as not finished, in the panel and
  the headset's own way, and the site is told it is unconfirmed.

## Unreleased · A press is no longer lost to a redraw

- A name, a list or an offer that arrives while a button is held waits until the press is over. Before, the button was
  replaced under the finger, and the press did nothing.
- A button in focus keeps the focus when the widget is drawn again by itself.

## Unreleased · A part already paid is never asked for again

- An order begun in BitUnlock's own checkout or on another device, with money in it, is found and finished at BitLogin.
  It was looked for at an address BitUnlock doesn't have, so a new order was made and its first part charged again.
- An unfinished order BitLogin kept is no longer dropped, and a new one made, because one question about it failed.
  The page says it couldn't be checked, that nothing was paid just now, and offers "Try again". The headset's own way too.

## Unreleased · One question after another in a kept panel

- After a yes in BitLogin's panel (Allow, a profile change, a first post, a look, an item), the next question in the same panel is answered by a new worker. Before, a client that keeps the panel between openings, as BitPortal's shell does, had the next purchase, post, profile change or look fail until its page was loaded again. The button that says yes (Allow, "Post it", "Sign it", "Use this look everywhere") is also on again for each question: it stayed greyed out after its first press. The hosted page only: nothing to re-vendor.
- A purchase that couldn't be opened, with nothing spent, offers "Try again" beside "Close".

## Unreleased · Agents backlog review

- Check `client.supportsBacklogImport === true` after sign-in. After signing, a separate `reviewBacklog({op: "import", owner, roster, events}, {show})` review can publish the exact proposals to BitRelay. Check each returned status and refresh relay history. No new permission is required.
- BitPortal can call `client.reviewBacklog(request, { show })` for one roster replacement, one batch of new owner-signed proposals or one private Drive export. Each operation requires review on BitLogin's own page. See [the integration contract](docs/agents-backlog.md).
- Kinds 30441, 30442 and 4442 are unavailable to generic application signing. A stored grant containing them will no longer load. Update the hosted signer and review page together and re-vendor the client before enabling the feature.

## 2026-12-20 (account menus)

- Public profile edits preserve existing multiline bios, refresh the display name and picture from the acknowledged profile, and check the shared account again after relay reads.
- The standalone Files menu shows the current folder, parent navigation, privacy labels and pages of items. BitLogin withdraws stale choices and keeps downloads, sharing and changes on its own page.
- Added public profile review and publishing to the top-level account page. The headless worker rechecks verified metadata before updating the three editable fields. Signer-only sessions and delegated device grants cannot use these operations.
- Standalone account views can offer navigation choices to the active browser menu. Opening a choice never publishes a profile or initiates payment.

## 2026-12-20 (approval windows)

- BitLogin now summarizes the requested access before the decision. Sensitive access stays visible. More info shows each permission and the full account key. The same design covers the phone pairing review and the embedded panel.
- The client requests a 1140 × 760 popup on headsets. A host that fixes the window width still gets the compact layout with large controls. Re-vendor the client for the new popup size and the widget for the updated wallet consent screens. The hosted approval page needs no client update. Grant rules and wire formats are unchanged.

## 2026-12-18 (public site privacy)

- Moved the public page counter preference into Privacy in the footer. Existing opt-outs are preserved. The hosted widget and signer are unchanged.

## 2026-12-18 (framed sign-in and switching accounts)

- A signer frame now waits for its storage worker to answer a startup probe before sending account operations. If the browser gives it a silent port, the frame falls back to its own isolated worker after eight seconds. Opening a kept account announces the change to other tabs only after verification and saving the active session. Re-vendor the widget to pick up both fixes.

## 2026-12-18 (public site usage)

- BitPulse counts visible landing and documentation views by default on bitlogin.network and login.bitblocks.network. Each origin stores its own opt-out. The switch under Privacy in the footer, Global Privacy Control or Do Not Track disables counting. This is separate from the optional speed report. Nothing changes in sign-in, account, recovery or widget code. No consumer update is required.

## 2026-12-17 (optional speed-test report)

- On the official site's `/speed/` page, visitors can send the two median benchmark times to BitPulse after a local test. The account pages, embedded signer, crypto workers and vendored widget are unchanged. No consumer update is required.

## 2026-12-17 (the Drive inside BitRelay's page)

- **relay.bitblocks.network may show the person's Drive in its own page** (the owner: "yes for bitrelay blossom
  files"): `client.files({ panel })`. Delete and a public save name the file, and wait a moment, there.
- **`client.driveHashes()`**: the hashes of the person's Drive files on the site's own file server, for a site
  allowed in (docs/files.md F6b).
- blossom.bitblocks.network is labelled as the room a BitRelay plan includes.

## 2026-12-17 (errors with context)

- **BitLogin says why it refused, to the person only** (the owner: "all the errors like this need more context so
  users can get a better idea of what the issue is"). A site still hears only "refused", so it can't probe the
  account. BitLogin's own /sites/ page now has "What BitLogin refused lately, and why", with one fix for each:
  - locked: Unlock BitLogin;
  - nobody signed in: Sign in to BitLogin;
  - not allowed for this site, naming what was missing (for example "It didn't ask, when you allowed it, to sign
    requests for api.bitunlock.network"): Copy this for the site;
  - asked too often: wait.
- **`client.whyRefused()`** opens that page, for a site's "See why in BitLogin" button after a refusal.
- Kept in BitLogin's own storage only: the site's address, the sentence, the fix and the time; at most 20, for a
  day. Never what was asked, and no key.

## 2026-12-17

- **`buy()` results carry a `status`** (docs/paying.md PY16): `"bought"` with the receipt, or `"paid-unconfirmed"`
  (money went, no receipt yet: don't ask the person to pay again), and null only where nothing was paid. A page that
  read `r?.receipt` still works; one that took any non-null as bought should check `status`.
- **The buy screen shows the seller as a person:** picture and name, with the npub shortened below (npub1 + 6 … 6),
  and the short npub as the name where there's no profile. It was the raw hex key.

- **`client.buy(listing, { panel })`** (docs/paying.md PY15): on a page BitLogin names in `client.panelHosts`
  (https://relay.bitblocks.network), the purchase runs in BitLogin's panel inside an element of the page, not in a
  window. The panel's `frame-ancestors` adds that origin, for "ask" mode only.

- **"Open my wallet" on the buy screen no longer ends the purchase.** It used to answer the site "no" at once, so
  `buy()` returned null while the person was still adding sats. Now the wallet opens with the site still waiting, and
  closing it brings the same purchase back to Pay, asked afresh. `buy()` resolves once, with the receipt.

## 2026-12-16

- **Buying is open at bitlogin.network and login.bitportal.network** (docs/paying.md PY11). A site's `buy`, and
  `client.buy`, now work at BitLogin's real addresses. Until now they answered nothing there and `client.buy` returned
  null. Real sats, from the buyer's own wallet, on the buyer's press.

- **BitBlocks' own file server is suggested** (docs/files.md F5): `https://blossom.bitblocks.network`, first under
  "Suggested" in Files until chosen, and offered in words on an item's or a look's card when the person has chosen no
  server; the one press makes it theirs (their kind 10063 list) and saves the files there. Never added without that
  press.
- **Items and looks made in a world** (docs/forge-items.md, the owner's Forge ask): a world may send `{t:"item"}`, an
  item's description (NSWP-17, kind 37303) and its files as bytes or addresses, and a `look` may carry its model's
  bytes. BitLogin's page says the item in words, and "This replaces your item …" where one has that name; at one
  press the files are saved in public to the person's own file servers and the note, built by BitLogin, is signed and
  published. An item's script is one more file, said on the page; a sale is refused for now (`why: "item"`), and so
  is a behaviour or place NSWP doesn't know; a person with no server that takes the files hears
  `why: "host"`, and nothing is signed. Asked each time.
- **A world's first post or follow asks once** (docs/no-allow.md NA10, the owner's rule): the first yes on BitLogin's
  page is that world's standing yes for posting and following there, said under the buttons. The "Don't ask again in
  this world" box is gone. A no is for that ask only. BitLogin's sites list takes a world's yes back. A world's page
  sees the same replies as before (`asking`, then `signed` or a refusal).
- **BitBrowser:** a scan left for the typed code closes the browser's camera (`nswp.cancelScan`, where offered); after
  a phone sign-in on /headset/, the browser's Settings line gets the account's name and picture.

## 2026-12-11

- **BitLogin's sign-in window works as a panel in a headset's browser** (docs/sign-in-window.md SW21): larger type and
  targets; the password form first with its field focused where nobody is signed in; a passkey offered only where the
  platform says one can be used (a Quest has none). A desk's window is unchanged.
- **New on `<bitlogin-auth>`:** `start="sign-in"` opens at the password form, focused, and offers a passkey only where
  the platform has one. **New export** `inHeadsetBrowser(userAgent)` in `bitlogin-window.js`.
- **A world's guest can be secured in BitLogin's window, with no phone** (docs/guest-accounts.md G6a). Opened by a
  world whose visitor is its family's guest, the window offers "Secure this account"; opened at `/connect/#secure`, it
  starts at once. The world's BitLogin frame seals the guest to the window, and nothing passes through the world's
  page. The account keeps the guest's key, so every world keeps who they are. Nothing is made until the visitor goes on.

## 2026-12-10

- **"My account"** (the owner: "\"Try it\" is probably not a good name any more. Maybe like \"My account\""). The
  site's menu on every page, the home page's button ("Open my account"), the account page's title and the panel's
  door to it (it said "Account and more") all say it. **New exports** `ACCOUNT_NAME` and `ACCOUNT_OPEN`, in
  `bitlogin-client.js` and `bitlogin-window.js`, so a world's own menu can say the same words.
- The ecash wallet's mint trial says "Test this mint" (it said "Try it").
- **bitlogin.network's home page and integration guide** say what an account does today: guests, passkeys, a headset
  signed in from a phone, the account page, several accounts, Files and the wallet (Experimental), and
  login.bitportal.network. The guide leads with BitLogin's own window (`createBitLoginClient`).

## 2026-12-07

- **Signing out of a site answers only once its grant is forgotten.** `lock`
  (an application's `signOut`) waited for nothing: a page loaded again at
  once could still find the grant kept, and be signed in. The take-back
  listener's work on page load made that race lose. The listener stops
  first, the grant is forgotten, and then the answer is sent. Found by the
  release gate on beta 30d7439, bisected to PR 103.

- **A guest is carried to BitPortal's new address** (BitPortal's move to
  bitportal.network). BitLogin's frame under the new portal makes a one-time
  key (`carryReady`). The frame under the old portal seals the guest's phrase
  to it (`carrySeal`). The new one opens it and keeps the guest
  (`carryOpen`): the same key, name and bag.
  - Only at the exact addresses, never a world.
  - Never over a guest or an account already there.
  - The one-time key is used once, within ten minutes, and a seal is made at
    most once a minute.
  - The old guest is kept.
  - Refusals say why: `address`, `none`, `taken`, `slow`, `expired`, `box`.
  - The limit is in docs/site-family.md: the old side trusts BitPortal's
    page to carry the new side's key.

- **BitPortal's new address is known** (the owner: "bitportal.network is
  the main one going forward"). `https://bitportal.network` and
  `https://www.bitportal.network` join `KNOWN_APPS` beside
  `https://portal.bitblocks.network`, with the same name, reserved kinds
  (27300, 27302, 27303) and `bitportal/` names: one application at three
  addresses, whose names are its own at each.
  - `bitportal.network` joins the known families, so its worlds share one
    Allow.
  - The new addresses may draw the panel (`PANEL_CLIENTS`, and its
    `frame-ancestors` in `vercel.json`), and may sign a guest's bag whole.
  - A site that vendors BitLogin and draws the panel needs nothing new. A
    deployment must change one header: the panel's `frame-ancestors`.
  - A guest made at the old address doesn't follow to the new one by itself
    yet: that is the next piece.

## 2026-12-04

- **A take-back reaches an open page within seconds** (the owner,
  2026-12-04: "Yes to all"). While a site's page is visible, its signer frame
  asks its worker to listen on the account's own write relays (at most 4;
  BitLogin's own, where every take-back is also published, where the grant
  knows none yet) for a new take-back record. On one, the worker checks afresh
  (`signerCheck` with `fresh`, past any shared round) and tells the frame
  (`taken-back`) if that ends the grant, and it locks with no reload. Hidden,
  it stops (`signerWatch` off). The frame opens no socket itself. Cost: up to
  4 connections per visible sign-in frame, and relays see that a page is open.

- **A look, signed once and known in every world** (docs/look-signed-once.md;
  BitLogin's side, unused until the kit sends `look`).
  - A world sends `look` with NSWP-05's parts only (eye and chest included),
    and optionally a `model`. BitLogin builds every tag of the note (kind
    37301, `d` `default`, NSWP-05's order, `alt`, no site mark). It asks on
    its own page, in a figure and in words, every colour as its digits and
    every emoji with its code points.
  - It signs and publishes the note only on "Use this look everywhere".
  - Refused with `why`: `guest`, `parts` (a value off its list), `model`,
    `slow`. In VR way, for now: "Change your look on BitLogin's page."
  - `client.look(parts, { model })` for applications.
  - Two worker actions for BitLogin's own page only, `lookCurrent` and
    `lookSave`; a world's frame can't reach either.

- **What you bought goes with you** (the owner, 2026-12-04;
  docs/bought-goes-with-you.md). A world is told about any listing it names
  that the person holds, whoever sold it and wherever it was bought, where
  they let worlds be told:
  - BitLogin's page hands a site's signer every good receipt of the
    account's, newest first, at most 200 (until now only the site's own).
  - `have` takes one `listing` or several `listings` (at most 100), answered
    `{t:"receipts"}`, and the application client gains `haveAll`. A world is
    never told about a listing it didn't name.
  - `buy` of something held anywhere hands the receipt over with no window.
  - The switch is now "Tell worlds what I own, without asking me each time",
    on by default. Off, `have` says `none` and `buy` asks first.
  - In VR, a held receipt from elsewhere is handed over as on a screen. The
    question, the phone notice and the 5 a day from earlier today are gone.
    Buying in VR keeps its limits.
  - A relying party must check who presents a receipt (the key `state`
    gives after Allow), never the key the receipt names on its own.

- **A take-back is checked on every load, not once a day** (the owner,
  2026-12-04, on NSWP's list of what BitLogin narrowed for privacy). A
  remembered site's signer asks the user's relays whether it was taken back
  each time it loads (unless one did in the last ten seconds, as frames
  loading together under one shell would: they share one round), and hourly
  while the page stays open. A "Take it back" on another device now stops the
  site at its next load ten seconds or more after its last check. Relays see the account asked about that much more often.
  The three days before an unchecked grant locks are unchanged.
- **An application is handed the profile, as a world is** (the owner,
  2026-12-04, on NSWP's list of what BitLogin narrowed for privacy). Its
  signer's `state` now carries `picture` and `about` from the person's own
  signed profile, cleaned as for a world, where until now an application
  got only a name. What it may sign is still only the set the user read.
- **A remembered site stays allowed until it is taken back** (the owner,
  2026-12-04, on NSWP's list of what BitLogin narrowed for privacy). The
  one press of Allow for a new site stays; the asking again after 7 or 30
  days goes. A remembered grant now has no end of its own, held as
  `until: 253402300799` (9999-12-31), so a site's `state` says that. It ends
  when the user takes it back on Sites you allowed, signs out at the site,
  or clears the browser's data.
  - **Unchanged:** unticking "remember" (this visit, at most 12 hours);
    the lock (every site for one visit); a grant that lets a site read
    private messages (seven days); a headset's own key (its grant's end).
  - **Grants already kept with an end** are judged once per browser, by
    when this version first ran there (a marker). An end later than that
    becomes no end, and the grant is written again so. An end at or before
    it stays ended, and the grant is removed. Nothing that was off is turned on.
  - **Take-back entries** for sites are no longer dropped after 31 days,
    since the grant one ends may be any age. There is one per site, at most
    200. When full, the oldest go and `all_before` rises to the newest one
    pushed out, so every grant made before then needs its one press again.
    It fails closed, and an older BitLogin is held to it too.
  - The Allow window and Sites you allowed no longer show a day count or
    an end date for a remembered site.
- **The banner is told with the rest of who someone is** (the owner,
  2026-12-04, on NSWP's list of what BitLogin narrowed for privacy). The
  signer's `state` reply carries `banner` beside `picture` and `about`, and
  BitLogin's application client passes it on, so a world can draw it before
  any pass. A guest's state carries none, as a guest's pass carries none.
- **In VR, what you bought elsewhere is shown to a world** (the owner,
  2026-12-04, on NSWP's list of what BitLogin narrowed for privacy: what you
  bought goes with you, shown in VR as on a screen).
  `VR_SHOWS_BOUGHT_ELSEWHERE` is on. A world asking about something held but
  bought through another site, or on another device, is put
  `confirm {what:"have"}`. A yes shows the receipt, and the phone is told
  which world saw what. At most 5 a day for one world. The pairing's words
  gain "It can also find out what you bought elsewhere." Off stays a setting
  and is still tested.

- **Clearing BitLogin's site data signs an open tab out** (the owner, 2026-12-03:
  "Yes, sign it out for bitlogin clear data"). When the browser closes a
  worker's storage connection under it, the worker reads whether its own
  record is still there. For a full session that is its kept slot, or the
  active slot while the public record names it. For a signer's session it
  is `bitlogin:here:v1`, a witness each worker writes, which goes only when
  the site's data does.
  - **Gone:** the session is let go. Nothing uses it from then on, and
    nothing of it is written back, not even by an action that was already
    under way (a password rotation finishes on relays only).
  - **Still there, or the store can't be read:** it carries on.
  - **What a visitor sees:**
    - The panel says "This browser's BitLogin data was cleared, so you're
      signed out here. Sign in again."
    - An account box that was signed in shows the same line, once any
      action it had under way has ended.
    - A world's question showing in the panel is answered no, and no key is
      handed over from memory.
    - A world's signer frame tells its world it is signed out, as after a
      take-back.
    - An open wallet stays on screen with the panel's line.
  - **The one exception is money already in hand** (the owner, 2026-12-03:
    "Yes, save them first"). For one hour, a wallet roll still passes, but
    only its keep: the proofs the page already holds from a mint.
    - It is sealed to the account and published to its relays only, never to
      this browser. Nothing on relays is deleted and no history is written.
    - A roll with nothing to keep is refused, and so is everything else.
    - The wallet says "Added 20 sats. Sats received just now were saved to
      your account."
    - Where no relay takes it, the wallet gives the amount and points to
      "Restore from the mints", and never says the sats were saved.
    - A funding invoice paid in that hour is claimed unseeded.
    - The hour is how long a mint commonly leaves an add-sats invoice
      payable. After it, a claim stops before it asks the mint
      (`ecashCanKeep`). The invoice stays paid and on screen, and signing in
      again in that tab, as the same account, claims it.
  - **For hosts:** `bitlogin-logout` then carries `detail.cleared`, and the
    headless signer has `onSignedOut()`.

## 2026-12-03

- **A worker's storage connection is opened again when the browser closes
  it.** The worker keeps one IndexedDB connection for as long as its page
  is open. When the browser closed it under a live page (the site's data
  cleared, say), every read through it failed and was taken as "no
  session". A panel kept open in a shell said "Sign in first" to someone
  just signed in below, and only a reload fixed it. Now a closed
  connection is let go when the browser says so, and a failed open is not
  kept. An action that finds its connection closed opens a new one and is
  tried once more. A connection asked to close for a newer version
  elsewhere now closes.
- **`restore()` can say why it found nothing.** `RestoreSessionResult` has
  `why`, the name of the error that kept a cached session from being read
  (only the name). The headless signer has `whyNotRestored()`. BitLogin's
  panel writes one console warning, with that name and nothing that names
  the account, when it says "Sign in first" while this browser's public
  record names someone. The wallet's own "couldn't be opened" console line
  now names its error too (`InvalidStateError` for a dead connection): an
  error from the worker used to read only as "Error".

## 2026-12-02

- **A guest's bag is signed whole only at BitPortal's own address**
  (`https://portal.bitblocks.network`). From any other site of the family,
  `sign` of a guest's bag (kind 37308, `d` `bag`) is refused; a world puts
  one thing in with `bagAdd`. A guest's notes and reactions are as before.

- **A world can put one thing it offers in its visitor's bag**
  (`docs/bag-add.md`). A new ask, `bagAdd`, with one item's coordinate; the
  answer is `bagAdded` with the signed bag (`had: true` where it was there
  already), or `refused` with `why`: `full`, `unread`, `item` or `slow`. The
  signer finds the newest bag itself and adds that one item last: never a
  removal, never a reorder. An account is asked once for that world (`want`
  with `more: ["items"]`; `offers` in `state` now names `items`); a guest is
  not asked. Only an item listed under `items_offered` in the world's own
  `/.well-known/nswp.json` (a coordinate, or an `naddr` whose relay hints
  say where its note is kept), whose note verifies; three a minute, twenty an
  hour, twenty a day for one world. A site that asks for nothing new is
  unchanged.
- **The signer's page reads a world's `/.well-known/nswp.json` outside VR way
  too,** for that one purpose: a GET of that exact file at the world's own
  address, with nothing of the person in it. Every other request the frame
  makes is guarded as before.

## 2026-11-30

- **A room pass carries the person's banner.** Kind 0's `banner` goes on the
  pass as a `banner` tag, by exactly the picture's rules: an `https` address
  with no credentials, at most 300 characters, anything else left out, and
  absent where there is none. A guest's pass carries none. The signer's
  `state` reply is as it was. A verifier that doesn't know the tag loses
  nothing. A headset or site signed in before this shows a banner from its
  next sign-in, as the profile is fetched at the sign-in address only.
- **An application's own room may have BitLogin inside VR beside its own
  permissions, in two frames.** `createBitLoginClient`'s frame is the
  application: its set, never VR way. A second signer frame on the same
  page whose page declares no set (the kit's `createWorldSigner`) is a site
  of the family: VR way where the person chose it, never the set. No one
  session holds both. A frame takes up an application's set only once its
  page has declared one (`want` with permissions); before that, and for any
  page that declares none, it is a site of the family. The Allow screen and
  the phone's pairing each say, in plain words, where a page will have both.
- **The pairing's words say a world let in can read your files and save to
  them.**

- **A headset signed in from a phone is asked how it uses BitLogin, at
  every pairing.** Two presses of equal weight on the phone, no default:
  - *Use BitLogin inside VR* (for a family, or a site BitLogin knows): the
    world's signer answers the wallet, files, buying and the careful asks
    for the kit to draw, each at a press on a `confirm` the signer makes.
    `state.vr` lists the parts. See `docs/vr-way.md`.
  - *Step out to BitLogin each time*: as a paired headset has been until
    now. The account's key, and the careful things on BitLogin's own page.
  A headset's own key (device grants, kind 27305) is built and **not on**.
- **A new account is always shown its recovery phrase.** A sign-up finished
  before the page's first look for a kept session came back was taken up as
  that session, and the phrase screen never showed.
- **`client.createFromPhone()`**: "Create an account using Phone", for a
  headset's guest. Answers as `signInFromPhone()` does.

- **Signing in a headset from a phone hears only a phone that knows the
  code.** The pairing offer is a public note, and the headset took the first
  phone that answered it, so someone listening on the relays could answer
  first and sign the headset in as an account of their own. The phone's
  first note now carries the code, sealed to the headset, and the headset
  ignores any without it. The offer also names its code by a salted slow
  hash (Argon2id) in place of one SHA-256, which could be searched inside
  the code's five minutes. It is all inside BitLogin's own pages and worker:
  a site calls `signInFromPhone()` as before. A page from before this finds
  no headset until it is loaded again.

## 2026-11-26

- **`client.signInFromPhone()` returns `{ opened, done }`** in place of a
  promise (the kit's own shape): `opened` is false where the browser
  refused the window, so a site can offer its own press, and `done`
  settles once the window closes, true if signed in. The window is now
  opened in the press itself, before anything is waited on.

## 2026-11-25

- **VR way's first part is built, behind `VR_WAY`, which is off** (`docs/vr-way.md`).
  Where a person chooses it at the pairing, a world's signer frame answers
  `walletState`, `walletReceive`, `walletClaim`, `walletSend`, `walletTake`,
  `filesList`, `fileOpen`, `fileSave` and `vrOff`, with a `confirm` for
  anything that moves money or a file. The embedded signer's
  `connect-src` gains `https:`, narrowed in the page to the person's own
  mints and file servers.
  For every payment made in VR, the account sends itself a sealed NIP-17
  notice ("You paid 22 sats in …"), and Sites you allowed lists
  "Payments made in VR" from the wallet's own history.

- **A headset's own key (Way 2) is built, behind `DEVICE_KEYS`, which is off.**
  Nothing changes for any site until it is turned on. Then a headset's pass
  is signed by its own key with the account's grant (kind 27305) beside it,
  in `pass`'s answer as `device`, and `state` says `device: true`.

- **Signing in a headset from your phone is back, on BitLogin's own page**
  (`docs/pair-a-headset.md`, Way 1): a world opens `<signIn>/headset/` in a
  window from a press (or calls `client.signInFromPhone()`), and the code,
  QR and number appear only there. In-world `pair` stays paused.

- **Signing in a headset from your phone is paused** the same day it was
  released: a world draws the code and the number a headset shows, so a
  hostile one could have them answered for its own headset. A headset's
  `pair` is answered `pairing-expired` with `why: "paused"` at once, and
  `client.pair()` resolves false.

- **A headset is signed in from the person's phone** (`docs/pair-a-headset.md`):
  a world sends `pair` to its signer frame and shows the code and a QR of
  `/pair/#CODE`; the phone, signed in to BitLogin, finds it, has the person
  tap the number the headset shows, and sends what Allow sends. Nothing is
  typed in the headset. An application uses `client.pair(onCode)`. The
  phone's list of sites signs one headset out alone.

## 2026-11-22

- **A world's owner can change its guest list and block list** from inside
  the world (`docs/guest-lists.md`): a world sends `guests` with one
  change; BitLogin asks the owner in words every time, checks they keep the
  world by its own manifest, and builds and signs the new list itself.

## 2026-11-21, later still (released on `main` 2026-11-21)

- The paying screens don't wait on the slowest relay; a listing lasting an
  hour says "an hour".
- **A price shared between several people** (`docs/paying.md` PY14) is
  built and switched off. Until it is switched on, a listing carrying
  `nswp:share` is not shown for sale.

## 2026-11-21, later (on `main`, with buying closed there)

- **Tips, purchases and receipts** (`docs/paying.md`), on BitLogin's own
  sign-in page and panel. A site may ask its signer for `tip` (a person or
  itself, and an amount), `buy` (a BitUnlock listing, by coordinate) and
  `have` (answered with no question, for the site's own listings only).
  BitLogin finds the lightning address, runs the purchase as the buyer,
  keeps the receipt with the account, and hands the site the receipt.
  `client.tip`, `client.buy` and `client.have` do the same for an
  application. Experimental: not tried against BitUnlock or real money.
- **A limit on a payment that leaves no receipt:** `pay` and `tip` are
  refused above 1,000 sats in one payment unless the person raised the
  limit in their wallet. **A site that relied on `pay` for more than
  1,000 sats will now hear `refused`.** The page for `pay` says that
  nothing will be recorded as the person's.
- The panel takes `mode: "library"`: what the person has bought.
- The limit is one of four steps (1,000, 10,000, 100,000, none) and is
  kept with the account. A tip carries a note to the person tipped where
  their lightning address takes one. A listing for something in a world
  priced under 500 sats is not shown for sale.

## 2026-11-21 (on `main`)

- **The sign-in panel** (`docs/sign-in-window.md` §SW19):
  `/connect/panel/`, the sign-in window's own page, shown in a frame by a
  client BitLogin lists (BitPortal's shell) where the world's menu is, so a
  visitor never leaves the world. Sign-in (passkey or password), Allow, the
  account chooser, the lock and every account page are in it. Only
  `https://portal.bitblocks.network` may frame it. Nothing changes for a
  site that opens the window.
- **The ecash wallet and the file browser are marked "Experimental"** in
  the interface, on the way in and on every one of their screens.
- **A person's files, on Blossom servers** (`docs/files.md`), on
  BitLogin's own sign-in page and panel: a file browser with folders,
  move, copy, rename and delete; public files, and private ones sealed
  before upload; servers people use, marked free or paid; a server that
  charges paid from the ecash wallet up to a limit the person sets.
  Experimental: not tried against a real server.
- **A site can offer a file to be saved, or ask for one** (`file-save`,
  `file-pick`): the person's file browser is shown, and the site sees
  nothing of what they keep.
- **An ecash wallet kept with the account** (NIP-60; `docs/ecash.md`), on
  BitLogin's own sign-in page and panel. Add sats by Lightning, receive a
  Cashu token, pay an invoice. Kept in the browser first and then on the
  account's relays, sealed to its key. Mints people recommend (NIP-87) are
  listed to choose from. Experimental: not tried with real money.
- **A site can ask to be paid** (`pay`, with a Lightning invoice): the
  person's own wallet pays it on a press, and the site hears `paid`. It
  never sees a token.
- **`/connect/` pages may reach https addresses** (a mint). No other page.
- **New dependency:** `@cashu/cashu-ts` 4.13.1, in `bitlogin-ecash.js`
  only. A site that vendors the widget does not need that file.
- **`propose` and `pay` on the client** (`bitlogin-client.js`), for an
  application: `client.propose(event, { show? })`,
  `client.pay(invoice, { show? })`. An approved application may ask what a
  world may, except a wallet.
- **A proposed profile is shown as what would change,** against the one
  relays hold now.
- **A site can put a careful kind to the person** (§SW20): `propose`, for
  a profile, a deletion or a relay list. Answered `asking`, shown in words
  on BitLogin's own page (the panel or the window), signed there on a
  press, and handed back as `signed`. The embedded signer's own session
  still signs a note and a reaction only.
- **A site can ask for a wallet** (§SW20): `wallet`. The widget's wallet
  step on BitLogin's own page, Bitcoin Connect first and a pasted NWC
  connection second, bound to the site's address.
  `requestNwcConnection({ forSite })` exists for that page alone: the
  worker refuses a named site anywhere but BitLogin's sign-in addresses.
- **`fresh-secrets` on `<bitlogin-auth>`:** "Reveal private key" then
  works only within five minutes of a sign-in or of the lock being opened.
  BitLogin's panel sets it. Without the attribute nothing changes.
- **A local copy's panel accepts a client on a private network address**
  (10.x, 172.16-31.x, 192.168.x), where it is served from one itself.
- **The window's sign-in widget uses the relays its page names,** where it
  names any. It used BitLogin's built-in list whatever the page said.

## 2026-11-20 (on `beta` only)

- **Words for kind 37308** in the window, a visitor's bag: "change what is
  in your bag: the items you carry between worlds". And for a score
  (37306) and an achievement (37307), should an application ask to sign
  them.
- **A world can have an achievement its visitor holds signed** (NSWP-16;
  `docs/sign-in-window.md` §SW16e): `achieve` with a world's coordinate,
  the achievement's name and its title. Built and marked by the signer, as
  a score is.
- **`score` takes an optional `title` and `format`** (NSWP kit 0.46.0), and
  writes them into the note.
- **A world can have its visitor's score signed** (NSWP-15;
  `docs/sign-in-window.md` §SW16d): `score` with a world's coordinate, a
  board and a number. The signer builds the kind 37306 note and marks it
  with the site that asked. For any site the user allowed; six a minute
  and sixty an hour.
- **`scripts/vendor.mjs`: one way to vendor BitLogin into any site.** It
  builds from a clean checkout, copies the files a site needs (all of them,
  or `--set widget`), removes only BitLogin's own stale files, and writes
  the integrity record the sites already check; `--check` verifies a folder
  without changing it. README, "Updating your integration".
- **The import screen leads with the fresh-account choice.** On a phone,
  "Create a fresh account instead" was five paragraphs down. It now comes
  first, with the full warning right beneath it, unchanged.
- **Importing a key says plainly where the key will be kept** (`docs/spec.md`
  §28.1). The import screen now states that an encrypted copy is published
  to public relays, that anyone can download it, that it can't be taken
  back, and that a Nostr key can't be changed. It recommends a fresh
  account or a signer that never stores the key, and the user must tick
  that they understand before going on. A site that drives the widget's
  import flow in its own tests needs to tick `#import-ack-check`.
- **A world can keep saves with its visitor's account** (NSWP-12;
  `docs/sign-in-window.md` §SW16a). The embedded signer answers `save`,
  `find` and `open` for a site that declared nothing. A save is an
  encrypted note of kind 37304 that names no world, and is opened only for
  the world it is from. Six a minute and sixty an hour for one world. No
  application may sign or read kind 37304.
- **A world can be let follow and unfollow people** (NSWP-14; §SW16b). It
  asks with `want` and `more: ["follows"]`; the window asks the user, with
  two buttons; `state` then carries `more`. `follow` hands over the
  user's newest follow list and one change. BitLogin checks the list is
  theirs and looks at their relays itself before it signs. Never with a
  family grant, never for an application.
- **A world can be let send and read private messages** (NSWP-14; §SW16c):
  `want` with `more` naming `messages`, then `seal`, `unwrap` and `reach`.
  The largest thing a world can be let do, and the window says so. One
  site at a time, never a family or an application, and asked again after
  seven days.
- **`state` carries `offers`** for a world: the names it can ask to be let
  do (`["follows", "messages"]`), said locked or unlocked.
- **`FoundSigner.more` and `.has`, and a fifth argument to `grant`**
  (`withMore`), for a site that draws its own sign-in window. `more` is
  what is newly asked; `has` is what the site already held, kept either
  way.
- **A follow list of more than 2,500 people can be signed** by an
  application that may sign kind 3: up to 20,000 tags for that kind.
- **Words for kind 37305** in the window: "rate worlds, from one to five
  stars".

## 2026-11-19 (later, on `beta` only)

- **A site that asks for more than it may have is told so, and so is the
  user** (`docs/sign-in-window.md` §SW9.3a). The window's plain question
  now carries a line saying more was asked and will not be given. The
  answer to `want` carries `taken`; `createBitLoginClient` gives it as
  `state().canAsk`.
- **At a local copy of BitLogin, a local site may hold the reserved
  kinds** (27300, 27302, 27303), so an application that uses them can be
  tried before it is live. The window says so. BitLogin's real address is
  unchanged.
- **A recovery phrase typed with a capital letter is accepted.** It was
  refused as "not a valid phrase", and a phone capitalises the first word
  of a field. Every word in the list is in small letters, so no account
  was ever made from a capitalised phrase and none changes.
- **"Restore from an export file"** under "More sign-in options": either
  file that Export identity makes is read and taken to the step that uses
  it. The recovery export (`.json`) goes to the recovery phrase with the
  file already loaded; the key file (`.txt`) goes to "Import a Nostr key"
  with the key already checked. Before, the recovery export could only be
  given as an optional extra under "Recover account", and the key file
  could not be loaded at all.
- **Five things for applications that sign through the window**
  (`docs/sign-in-window.md` §SW9.4 to §SW9.6), after the BitPortal session
  moved its sign-in to it:
  - `decryptEvent` on the user's own event that carries a `p` tag now also
    tries the user's own key. A saved note with a `p` tag was unreadable.
  - The reserved kinds (27300, 27302, 27303) are counted at the sensitive
    rate, 30 a minute and 300 an hour, where they were 60 and 1,200.
  - The embedded signer's page loads itself again, once, if one of its
    files fails to arrive (a page caught in the middle of a deploy).
  - A world grant (kind 27303) keeps its one `nswp:world` tag, which names
    the world the grant is for. It was taken off, so the grant could not
    be signed through the window. Every other kind is as before.
  - Written down, not changed: a tag named `nswp:world` or `bitlogin:site`
    is taken off what an application sends; and a `created_at` more than
    ten minutes off is replaced, so read it from the event that comes back.
- **Several accounts can be kept signed in on one device, and switched
  between with one press** (`docs/account-switching.md`, "What is built").
  Signing in as another account no longer signs the first one out. The
  signed-in view has "Switch account"; the welcome screen offers "Continue
  as"; the sign-in window has a chooser, and asks which account when more
  than one is kept and a site asks for the first time.
- **Log out now forgets only the account that is signed in.** Other
  accounts kept on the device stay, and so does the lock they are under.
- **New for a site:** `switchAccount()` on `createBitLoginClient` opens
  the window at its chooser (`/connect/#switch`). The site never sees the
  list of accounts.
- **New on the headless signer:** `accounts()`, `switchAccount(pubkey)`,
  `addAccount()`. New on `<bitlogin-auth>`: `switchAccount(pubkey)`.
- **For a site with its own vendored copy:** new storage keys
  `bitlogin:kept-session:v1:<pubkey>` and `bitlogin:kept-accounts:v1`,
  beside the session the widget already kept. Nothing is migrated: an
  account is kept from its next sign-in or page load.
- **The widget's signed-in view shows who is signed in:** a picture, the
  name from the account's own signed profile, the line about them and the
  whole npub, where it showed the key alone. So does the sites page. For a
  BitLogin account only: an extension or remote-signer session still shows
  the key. **For a site with its own vendored copy:** the worker asks up
  to eight relays for the profile once per sign-in, and the picture is
  fetched from its https address. A page whose policy forbids remote
  images (`img-src`) shows a letter in its place; nothing breaks.
- **The Allow screen shows who you are signing in as, and the buttons
  come first** (asked for by the owner after the window signed them in to
  a world as an account they did not mean). Under the site's address: the
  name and picture from the account's own signed profile, the whole npub,
  the line about them, and "Use a different account". Then Allow and
  Don't allow, on screen without scrolling. What it allows is listed below.
- **"Use a different account"** signs this browser out of BitLogin as the
  account shown (and removes the lock, if one is on) and offers the
  ordinary sign-in. Sites already allowed as the first account stay
  allowed as it.
- **A deployment must change one header:** `img-src` gains `https:` on the
  sign-in address's pages, so a profile picture can be fetched. The
  embedded signer's page is unchanged: it fetches no pictures.
- **An application is never handed the profile.** The window now reads it
  for every site, to show the user; the worker leaves it out of an
  application's hand-off.
- **Words on the Allow screen for two kinds:** 30004 ("change your lists
  of worlds") and 37300 ("announce a world as yours").
- **One Allow can cover every site under one domain
  (`docs/site-family.md`).** At the second site of a family the sign-in
  window offers "Allow every example.com site" beside "Just this one".
  After that, any site under that domain is signed in with nothing
  pressed, for notes, reactions and room passes. An application's own
  permissions still need its own Allow. Never offered on shared hosting
  names (`x.vercel.app`, `alice.github.io`).
- **New files to deploy with the sign-in window and signer:** one more
  `bitlogin-shared-*.js` chunk, holding the Public Suffix List (45 KB
  compressed). A site that vendors only `bitlogin.js` and the worker is
  not affected.
- **New on the headless signer:** `exportHandoff()` takes a family;
  `restoreSignerGrant()` takes the site's family. `FoundSigner` gains
  `family` and `knownFamily`, and `grant()` a fourth argument.
- **The take-back record may list a family** (`https://*.example.com`). An
  older signer ignores such an entry; it holds no family grants.
- **The name a site is told is the one a person shows** (§SW16): their
  profile's `display_name`, then `displayName`, then `name`, the order
  BitPortal and other Nostr clients use. It was `name` first. A room pass
  made from a sign-in after this carries the new name.

## 2026-11-19

**A site can be taken back from one place (`docs/take-back.md`).** For
sites that sign in through the window.

- **"Take it back" and "Sign out of every site" at `/sites/`** publish a
  record, sealed to the user's own key, on their relays. Every embedded
  signer asks for it on its first page load after Allow and then once a
  day, and forgets its site if the record says so. It is not instant.
- **A deployment must change one header:** the embedded signer's page
  needs `connect-src 'self' wss:` where it had `connect-src 'self'`.
  Without it the check cannot run, and a remembered site locks after three
  days.
- **A grant kept more than three days without a check that succeeded is
  locked** until a relay answers.
- **New on the headless signer:** `takeBack()`, `checkTakenBack()`;
  `loadProfile()` takes `{ profile: false }` and also reads the user's
  relay list (kind 10002). `startEmbeddedSigner()` takes relay options.

**An optional lock (`docs/spec.md` §21.5, `docs/sign-in-window.md` §SW12).**
Off unless the user turns it on, from the account screen.

- **A PIN, and optionally the device's own unlock.** With it on, what the
  browser keeps is sealed a second time, and the widget shows an unlock
  screen on each page load and after fifteen minutes unused. Five wrong
  tries sign the browser out.
- **"Lock now"** on the account screen.
- **For a host page:** locking fires `bitlogin-logout` and unlocking fires
  `bitlogin-login`, as signing out and in do. Nothing changes for a user
  who never turns it on.
- **While it is on, no asking site is remembered:** each is allowed for
  one visit.
- **New on the headless signer:** `lockStatus()`, `lockOpen()`. `restore()`
  resolves null while locked.

**A world is held tighter, and an unknown site is remembered for a week
where it was a month (`docs/sign-in-window.md` §SW11, §SW18).** For sites that sign in
through the window.

- **Three signatures a minute and twenty an hour** for a site that
  declared no permissions, where it was six and sixty. NSWP's kit 0.28.0
  uses the same numbers. An application's own limits (§SW9.6) are as they
  were.
- **A site is remembered unless the user unticks it in the window:**
  thirty days for a site BitLogin knows, seven for any other (it was
  thirty for all). Unticked, it is allowed for the visit and asks again
  when its page is next loaded. `state` says `remembered: true` or
  `false`.
- **A room pass is counted apart from notes:** two a minute and ten an
  hour.
- **A page at the sign-in address, `/sites/`,** lists the sites allowed
  from this browser. It cannot switch one off: a browser does not let it.
- **`exportHandoff()` takes a fourth argument,** whether "remember" was
  left ticked; `FoundSigner.grant()` a third, the same; `FoundSigner.known`
  says whether BitLogin knows the address.

**A world can know its visitor by name (`docs/sign-in-window.md` §SW16).**
For a site that signs in through the window and declared no permissions.

- **`state` carries `name`, `picture` and `about`,** from the person's own
  signed profile. BitLogin's worker fetches and checks it at the sign-in
  address and seals it into the hand-off; the site never supplies it.
- **New request `{ t: "pass", id, session }`.** The reply is NSWP's room
  pass (kind 27300) for the asking site, four hours long, naming that
  session key. The site sends a session public key and nothing else.
- **`sign` still refuses kind 27300.**
- **New on the headless signer:** `loadProfile()`, `roomPass()`, and a
  third argument to `exportHandoff()`: the site the hand-off is for.
- **A site allowed before this build** keeps working, with no picture and
  no profile name until the user is next asked there: its kept grant holds
  no profile.

**The browser can save a new password (`docs/TODO.md` item 11).** The
generated password was shown as text only, so a browser or password manager
had nothing to save from at sign-up, after recovery, or after a rotation,
except in Chromium, which was asked outright.

- **Sign-up, recovery and rotation are real forms now:** the login name
  marked `username`, and the generated password in a field of type
  `password` marked `new-password`. Rotation also keeps the old password
  marked `current-password`, the shape a browser reads as a changed
  password.
- **The field cannot differ from the account's password.** It is put back
  if it is typed in or filled by a password manager's own suggestion.
- **Nothing for an integrator to change.** The saved login belongs to the
  address the form is on: the application's, where the widget is embedded;
  BitLogin's, in the sign-in window.
- **Not verified:** the browsers' own prompts. The forms are checked in
  three engines; whether each browser then offers to save and fill has to
  be looked at by a person.

**The embedded signer remembers a site (`docs/sign-in-window.md` §SW11).**
It held the handed-over key in memory, so every load of the asking site's
page began locked and the window had to be opened again.

- **A site the user allowed stays allowed** for thirty days on that device,
  or until they sign out of it there. Loading the page again asks nothing.
- **What is kept** is a grant for that one site: the key, encrypted at rest
  like the session cache, under names of its own. What is taken up from it
  can only sign.
- **The count is kept with it,** so loading the page again is not a way
  round six a minute and sixty an hour.
- **New on the headless signer:** `keepSignerGrant()`,
  `restoreSignerGrant()`, `touchSignerGrant()`, `forgetSignerGrant()`. Only
  the embedded signer's page has a use for them.
- **A limit to know:** the sign-in address cannot list or take back what
  was kept inside other sites. A grant ends at the site, at its date, or
  with the browser's data.

**The sign-in window and the embedded signer, on BitLogin's own site
(`docs/sign-in-window.md`).** A site no longer has to embed the widget, and
so see the password, to have something signed.

- **Two new pages on the site:** `/signer/`, which other sites embed
  unseen, and `/connect/`, the window a site opens. The password is typed
  on BitLogin's own page, in that window. The site is handed a signer it
  can ask, and never a key.
- **Two new files in the widget build:** `bitlogin-signer.js`
  (`startEmbeddedSigner()`, the whole of the signer's page) and
  `bitlogin-window.js` (`findEmbeddedSigner()`, for the window's page).
  A deployment that serves its own sign-in address ships both.
- **What the signer signs for a site:** a note and a reaction, once the
  user has allowed that site. Everything else is refused, without saying
  why. Six a minute, sixty an hour, four hours at most.
- **Headers changed for those two pages only** (`vercel.json`): the signer
  may be framed by an https site, and the window keeps its link to the page
  that opened it (no `Cross-Origin-Opener-Policy`). Every other page is as
  it was, and the policy tests pin all three sets.
- **Nothing changes for a site that embeds the widget today.**
- **Not built:** permissions an application declares (a note and a
  reaction are not enough for an app), and a passkey added to an existing
  account.

**A signer hand-off, for a sign-in window (`docs/sign-in-window.md`).** A
site that embeds the widget can read the password as it is typed. The way
out is for the password to be typed at one address the user trusts, and for
other sites to ask a hidden signer of that address. This is the piece of
that which belongs here.

- **The headless signer can hand its key to another of itself on the same
  origin:** `beginHandoff()` and `acceptHandoff()` on the receiving side,
  `exportHandoff()` on the sending side, `isSignerOnly()`. The everyday key
  moves worker to worker, sealed between two throwaway keys; the pages
  carry a public key and ciphertext.
- **What arrives is a session that can only sign.** `getPublicKey` and
  `signEvent` work. Decrypting, encrypting, exporting the key, the vault and
  every account action are refused, and nothing is cached. `getSessionStatus`
  says `signerOnly`.
- **Nothing existing changes.** No wire format, no stored format, no header.
  A site that never calls these is unaffected.
- **Not here, at first:** the sign-in window page and the per-site
  permission list. They followed the same day: see the entry above.

## 2026-11-19 (on `beta` only; not yet on `main`)

- **An application can sign in through the sign-in window and then act in
  the background.** It declares a permission set; the user sees all of it
  once, in the window; after Allow it signs those kinds with no prompt for
  thirty days or until the user signs out of it. New file to vendor:
  `bitlogin-client.js` (`createBitLoginClient`). See
  `docs/sign-in-window.md` §SW8 and §SW9.
- **What an application may and may not have.** Never: wallet and
  remote-signer traffic, NSWP passes and grants, BitLogin's own data. A
  web-request proof is signed only for the application's own origin or one
  it declared. Reading is tied to a signed event of a kind it declared, so
  approval to read one kind is not approval to read another; raw decrypting
  against the user's own key is not offered.
- **Changed for integrators already on the window (worlds):** nothing. A
  site that declares no permissions gets a note and a reaction, as before.
- **A beta channel.** Work lands on the `beta` branch and
  `https://bitlogin-beta.vercel.app/` before production
  (`CONTRIBUTING.md`, "Release channels").

## 2026-11-18

**Relay list (later the same day).** A probe of the eight built-in storage
relays found only about half dependable: two never connect, one connects
about one time in eight, one refuses capsule keys under a web-of-trust rule,
and one acknowledges capsules and then drops half within minutes.

- **A signed, updatable relay list (spec §19.1) is now wired in, switched
  off.** The widget remembers the last signed list it accepted, applies it at
  start, and looks for a newer one in the background. It stays off until a
  maintainer public key is pinned in `packages/core/src/nostr/bootstrap.ts`;
  until then nothing is fetched. A host page that configures its own relays
  is never extended by it. A signed list can add at most one fewer relay than
  the widget pins, so it can never form a read quorum by itself, and a list
  cannot be rolled back to an older version.
- **Five storage relays added, none removed.** `nostr.mom`,
  `relay.nostr.net`, `nostr-01.yakihonne.com`, `relay.nostr.wirednet.jp` and
  `nostr.sathoarder.com` join the built-in list, and `nos.lol` joins the
  lookup list. A live sign-up now lands on 10 of 13 relays, where it landed
  on 3 to 5 of 8 before. Existing accounts are still looked for on every
  relay they were ever written to. Sign-in opens more connections than it
  did.
- **Capsules store at most four relay hints.** They used to store the whole
  relay list, twice, in a fixed-size payload that had only a few dozen bytes
  to spare. Growing the list to thirteen made registration fail outright;
  this was caught by a live run, not by the test suite, which now registers
  against the largest relay list a client can have. Older widgets read the
  shorter hints without change.
- **`scripts/relay-probe.mjs`** tests relays the way BitLogin uses them
  (capsule-shaped events from throwaway keys, read back now and later) and
  can take candidates from NIP-66 monitors. **`scripts/sign-relay-list.mjs`**
  signs and publishes the list.

Spec v0.7. Prompted by a real loss: every relay dropped one account's
capsules, and neither the password nor the recovery phrase could bring the
identity back.

- **New accounts derive their identity key from the recovery phrase.**
  Previously the key was random and the phrase only located a capsule on a
  relay. Now the phrase alone rebuilds the identity when no relay holds
  anything (spec §11.6). This applies to accounts created from this version
  on; existing accounts keep the key they have, and nothing about how they
  sign in changes. The derivation is a frozen contract, pinned in
  `knownAnswer.test.ts`.
- **Rebuild from phrase.** When "Recover account" finds no account on the
  relays, the widget shows the identity the phrase derives and, once the user
  confirms the npub is theirs, republishes a recovery capsule and continues
  to "set a new login" (spec §17.6). Saved wallet connections are not
  rebuilt. For an imported key or an older account the identity shown is not
  theirs, and the screen says so. In core: `previewPhraseRebuild` and
  `rebuildAccountFromPhrase`.
- **Imported keys are told they are different.** An imported `nsec` is not in
  the phrase. After the phrase quiz, an imported-key sign-up shows the key
  with copy and download buttons and grants the session only once the user
  ticks that it is saved. **Integration-visible:** for imported keys only,
  `bitlogin-login` fires one screen later than before.
- **Capsules record where the key came from.** A new optional
  `protocol.everyday_derivation` field in both capsule payloads (spec §12.1).
  Older vendored widgets ignore it, and can read and write these accounts as
  before; if one rewrites a capsule the hint is dropped, which only changes
  what the newer widget says about backups. `LoginResult`, `RegisterAccountResult`
  and `RecoveredIdentity` gain `everydayKeyDerived`.
- **Backup health check on the dashboard.** "Check account backup health"
  asks each vault relay for the two capsules this session holds, verifies
  what comes back, and reports how many relays hold each one. "Re-send my
  account to every relay" republishes both signed events, which restores an
  account that relays have dropped as long as one signed-in device still has
  it. It runs only when the user asks. In core:
  `checkReplicaHealth({ relayUrls, credentialEvent, recoveryEvent })`; in the
  worker: a `checkReplicaHealth` action beside the existing `repairReplicas`.
- **The health screen says why a relay lacks a copy.** After a re-send, each
  relay that still lacks a capsule shows its own reply (a refusal reason, a
  connection error, or "accepted it but does not return it"). Relay text is
  flattened, capped at 140 characters and escaped. In core,
  `rebroadcastCapsules` returns a per-relay `relays` array alongside the
  counts; the worker's `repairReplicas` result carries the same array.
- **Sign-in repairs relays on its own.** After each password or passkey
  sign-in the worker re-sends both capsules to every vault relay in the
  background, so relays dropping an account one at a time are topped up
  before the last copy goes. It is skipped when the sign-in showed a rollback
  or relay disagreement, and it does not run on a restored session. Expect a
  short burst of extra relay connections after sign-in.
- **Standing notice for accounts the phrase can't rebuild.** Imported keys,
  and every account created before this version, see a dashboard notice that
  their key is not in the recovery phrase, with a link to Export identity.
- **The revealed private key no longer lingers.** The Export identity screen
  kept a revealed `nsec` in the element until logout; it is now dropped on
  leaving the screen. That screen also gains "Copy" and "Download key file".

## 2026-11-17

- **A release artifact set with an integrity manifest.**
  `npm run release:artifacts` builds the widget and assembles
  `release/bitlogin-widget-v<version>/`: every file a site deploys side by
  side, plus `integrity.json` (version, source commit, and a sha256 and SRI
  hash per file) and `SHA256SUMS.txt`. Vendor that folder and keep the
  hashes, so you can tell whether your copy still matches a known build.
  Nothing about the build or the widget changed, and nothing is published by
  the script.
- **The build is reproducible, and one of the builds in circulation is now
  identified.** Rebuilding from this commit's source gives byte-identical
  files, and `bitlogin.js` (144,005 bytes, sha256 `33b1affe…281b839a`) matches
  what `login.bitblocks.network` serves. A vendored copy with a different
  hash was built from other source.

## 2026-08-04 (security-audit response, same day)

- **External signers are now verified, not trusted.** NIP-07 and NIP-46
  `signEvent` results are checked for a valid signature, the session's
  identity, and field-for-field equality with the requested event; NIP-46
  `auth_url` is surfaced only as a validated https URL with its hostname
  shown. Relay queries enforce `filter.limit` locally, drop replayed
  duplicates, cap buffering, and can no longer be stranded by a relay dying
  mid-query. Passkey PRF fallback assertions are pinned to the
  just-created credential. If your integration relied on an extension
  returning altered events, that now errors — by design.

## 2026-08-04

- **CSP fix every self-hosting site needs: add `'wasm-unsafe-eval'` to
  `script-src`.** Argon2id (hash-wasm) compiles a WASM module in the crypto
  worker; a `script-src 'self'` policy without that keyword blocks
  `WebAssembly.compile` and breaks every password flow. The keyword permits
  WASM compilation only — JS `eval` stays banned. Related: if your service
  worker precaches the widget, fetch with `cache: "reload"` during install —
  an asset revalidating to a 304 keeps its OLD stored headers, and a worker
  script cached with a stale CSP runs under that stale policy (this shipped
  once; see the demo's `sw.js` for the pattern).
- **One login surface, four methods.** Behind a collapsed "More sign-in
  options" menu (password stays primary): NIP-07 extension delegation,
  NIP-46 remote signers (bunker:// paste + a dot-style nostrconnect QR;
  NIP-44 transport only; memory-only sessions), and passkey sign-in
  (WebAuthn PRF derives the account credential under a frozen contract —
  zero site setup). Alternative-method sessions are signer-only: no vault
  (`requestNwcConnection` resolves null), no persistence.
- **Host API additions.** `bitlogin-login` now carries `detail.method` and
  `detail.capabilities` (existing `detail.publicKey` unchanged);
  `window.bitlogin` gains `activeMethod()` / `activeSession()` — use these
  for session state, NOT `isActiveSigner()`, which stays a window.nostr
  ownership check and is deliberately false during NIP-07 sessions.
  `window.nostr` is now an element-routed provider that follows the active
  signer.
- **UI polish.** Screen headers with icon back buttons, right-aligned
  "Forgot password?", icon+description option rows with 56px touch targets.
- New widget dependency bundled in: `qrcode-generator` (QR for
  nostrconnect). File count and deployment layout unchanged.

## 2026-07-30

- **Widget: `requestNwcConnection()` — the Connection Vault authorization
  layer (reveal mode).** Apps ask for a wallet; the widget owns sign-in,
  one-tap approval for an origin-bound connection, or guided import via
  Bitcoin Connect's chooser (lazy chunks — never downloaded unless the flow
  opens) or a pasted URI, stored as an encrypted vault record. Dashboard
  gains a "Wallet connections" management screen (revoke app access vs
  remove-from-BitLogin, honestly distinguished). The vault root now rides
  the encrypted session cache, so restored sessions can use connections
  without re-login; the sudo key is never cached. New deploy note: the
  widget now ships FIVE files (two extra lazy chunks) that must travel
  together, and hosts using the wallet flow need `style-src-attr
  'unsafe-inline'` in their CSP.
- **Widget: `offerNwcConnection()` — offer-to-save for app-obtained
  wallets.** The inverse of `requestNwcConnection`: an app that got an NWC
  URI through its own chooser or paste box can offer the user a portable
  copy. Consent-gated in the widget's own UI, never silent (the write goes
  to the user's account); duplicates by wallet+secret resolve
  `already-saved` with a silent origin-binding refresh and no UI, so apps
  can fire it after every successful connect.
- **Connection Vault protocol layer in `@bitlogin/core`** (`src/vault/`):
  encrypted per-connection records signed by a derived vault identity, the
  finalized §CV6 key hierarchy with pinned test vectors, the NWC credential
  profile (lossless URI parse/export), relay sync with quorum readback and
  per-record rollback detection, and the two-tier model — connectable
  records vs sudo-gated personal records (`connection-vault.md` §18).
- **Capsules gained paired optional fields** `connection_vault_root` and
  `vault_sudo_key` (both or neither; validated). Registration mints them for
  new accounts; `enableConnectionVault` is the phrase-gated, fail-closed,
  idempotent migration for existing accounts. Login, password change, and
  phrase recovery all carry them forward.
  **Integration caveat:** a site on an OLDER vendored widget that performs a
  password change will rebuild the credential capsule WITHOUT these fields,
  stranding connectable records until a phrase ceremony repairs them —
  update vendored copies before enabling the vault for users.

## 2026-07-21

- **Fix: registration/login could fail quorum if a single built-in relay was
  down.** `BUILTIN_VAULT_RELAYS` had only 3 relays and `BUILTIN_DISCOVERY_RELAYS`
  only 2, sharing `relay.nostr.band` between both lists. `publishAndVerify()`
  requires a fixed `minAcks`/`minReadbacks` of 2 regardless of relay count, so
  losing that one relay left zero margin — surfacing as "Registration did not
  reach the required relay acknowledgement and readback quorum." Added
  `nostr.wine` and `relay.snort.social` to the vault list, and
  `nostr-pub.wellorder.net` to discovery. (`681f622`)
  **Re-vendor if:** your site uses the default built-in relay list (i.e. you
  don't pass your own `vault-relays`/`discovery-relays` attributes). If you
  already pass your own relay list, this doesn't affect you.

- **Fix: widget completely unstyled (giant logo, unstyled buttons) under a
  strict `style-src` CSP.** `element.ts` injected its CSS as an inline
  `<style>` tag inside the shadow root on every render. A host with
  `style-src 'self'` and no `'unsafe-inline'` silently drops an inline
  `<style>`'s rules entirely — visible as the brand SVG rendering at its raw
  ~590×119px intrinsic size instead of the intended 20px-tall lockup, with
  every other shadow-DOM element similarly falling back to unstyled browser
  defaults. Switched to building the stylesheet once as a `CSSStyleSheet` and
  assigning it via `adoptedStyleSheets`, which isn't subject to `style-src`.
  (`e8712f9`)
  **Re-vendor if:** your site's CSP sets `style-src` without `'unsafe-inline'`
  (check your CSP header/meta tag). If your `style-src` already includes
  `'unsafe-inline'`, or you have no CSP, this was invisible to you either
  way, but re-vendoring is still a good idea (this fix also drops needless
  per-render CSS reparsing).

- **Feature: NIP-04 support, for drop-in parity with a real NIP-07
  extension.** `window.nostr.nip04` (and the element-scoped
  `nip04Encrypt`/`nip04Decrypt`) didn't exist at all before this — only
  NIP-44 was implemented. A site (or its own legacy DM code path) calling
  `window.nostr.nip04.encrypt(...)` while BitLogin was the active signer got
  `Cannot read properties of undefined` instead of a working call. (`2838402`)
  **Re-vendor if:** your site (or any third-party code running on it) uses
  `window.nostr.nip04` — a real NIP-07 extension always has it, so anything
  written against "whatever `window.nostr` provides" may already assume it's
  there. No attribute/config changes needed; this is purely additive.

## 2026-07-22

- **Feature: sessions persist across a page reload.** Previously every reload
  destroyed the crypto worker, requiring the full login-name + password flow
  again — re-running Argon2id and a relay quorum read on every navigation,
  not just the first sign-in. After a successful register/login/recover/
  changePassword, the everyday private key and active capsule events are now
  cached in IndexedDB; `connectedCallback()` tries to restore that cache
  before ever showing the welcome screen, firing `bitlogin-login` exactly as
  a fresh login would if one is found. Logout clears it. (`9e3787d`)
  **Security note:** this means the decrypted everyday private key now sits
  in the browser's IndexedDB for that origin until logout — the same
  tradeoff every NIP-07 extension and crypto wallet already makes for the
  same "don't ask for the password every navigation" reason, scoped by
  IndexedDB's own per-origin isolation. The recovery phrase and login
  name/password are never cached.
  **Re-vendor if:** you want this — it's the reason to re-vendor this entry.
  No attribute/config or host-integration changes needed; a host page's
  existing `bitlogin-login` listener (see "Embedding BitLogin" below) fires
  the same way whether the sign-in was just typed or silently restored.
