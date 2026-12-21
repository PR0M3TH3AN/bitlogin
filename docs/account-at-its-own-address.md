# Your BitLogin account at bitlogin.network itself (built on `beta`, 2026-12-08)

**Renamed "My account" (the owner, 2026-12-10).** The owner: "\"Try it\" is probably not a good name any more. Maybe
like \"My account\" or something?" The site's menu on every page, the home page's button ("Open my account"), this
page's title and the panel's door to it ("Account and more") now say `ACCOUNT_NAME` / `ACCOUNT_OPEN` from
`packages/widget/src/embedded/names.ts`. `bitlogin-window.js` and `bitlogin-client.js` export both, for a world's own
menu (the kit's You tab). `embedded/names.test.ts` holds every marked word in the HTML to them. The mint trial's
"Try it" became "Test this mint". Where this document says "Your BitLogin account" or "Your account", read "My account".

The owner's ask is NSWP's `docs/backlog/bitlogin-account-at-its-own-site.md` (2026-12-03). He was signed in at
`bitlogin.network/account.html` and found no wallet there: "im logged in but i dont see what your asking about". Then:
"we should probably change the "try it" page on bitlogin.network over to this new admin panel so it can be accessed
from bitlogin as well."

Planned and built on 2026-12-08. AO7's three questions were settled before the build. The e2e is
`packages/widget/src/e2e/ownAddress.e2e.test.ts`. Run against the old `connect.js`, it fails.

## AO1. What is there today (`beta`, 2026-12-08)

- **"Try it"** in the site's menu is `account.html`. It is the integrators' demo: a bare `<bitlogin-auth>` on a page.
  It shows accounts, the password, the recovery phrase, the key and the relays' health. It has no Files, no Purchases
  and no wallet. The installed app opens there too (`manifest.webmanifest` `start_url` is `./account.html`).
- **"Your BitLogin account"** is the `#account` section of `/connect/`. It is the same widget, plus the doors to
  Files, Purchases and the ecash wallet, and the guest line. It is reached two ways:
  - "Account and more" in the panel (`/connect/panel/`, framed by a listed client);
  - a client asking for it by `mode` (`account`, `files`, `wallet`, `library`, `secure`; §SW19.2).
- **Opened by its own address, `/connect/` does nothing.** With no opener it says "This window is opened by a site, when you ask it to sign in with
  BitLogin. There is nothing to do here on its own." (`assets/connect.js`, the last branch).
- So someone signed in at bitlogin.network has no way to their own wallet, files or receipts without going into a
  world.

## AO2. What it becomes

- **`/connect/` opened by its own address is "Your BitLogin account".** "Opened by its own address" means top level,
  with no opener and no parent. It is the page the panel's "Account and more" shows, with the same code, words and
  doors:
  - Signed out, the widget offers sign-in and making an account.
  - Signed in, it is the account page with Files, Purchases and Ecash wallet.
  - With the lock on, the PIN comes first, as in the panel.
  - It is one more branch of `connect.js` that calls the panel's own `showAccount()`, not a copy of the page.
- **Straight to a door by its address.** `/connect/#wallet`, `#files`, `#profile` and `#purchases` open that door through
  `openFromButton`, as the panel's modes do. A link from anywhere, or the owner's bookmark, lands on the wallet.
  - These words are read only at the page's own address. `#switch` keeps its meaning for a window a site opened.
  - A link to a door from the page already open opens it too: only the address's fragment changes, with no reload,
    so the page listens for that change.
  - On the standalone page, moving between sections replaces the fragment without adding a history entry.
    Returning to My account clears the section fragment. The previous browser menu is withdrawn before the
    address changes because replacing a history entry does not send a hashchange event.
  - Nothing in the address is ever acted on beyond which door opens. There is no question, payment or amount in it.
- **What the panel has that the page at its own address doesn't:**
  - The guest line. It needs a client's family, and here there is none.
  - The "Back" button. There is nothing to go back to, so it is hidden.
  - Nothing is said to any client.
- **"Try it" becomes "Your account"** in the site's menu on every page (`index.html`, `docs.html`, `account.html`,
  `sites/`), and points at `/connect/`. The home page's "Try the demo" button becomes "Open your account".
- **`account.html` sends you on to `/connect/`.** This is a redirect in `vercel.json`, not permanent, so it can be
  undone. Anyone with the old address, the owner's bookmark included, lands on their account.
- **The installed app opens at `/connect/`** (`start_url`).

## AO3. Where the integrators' demo goes

Nothing a developer uses is lost.

- The demo moves to `demo.html`, unchanged: the bare element, the same text, and the console log of sign-in and
  sign-out.
- It is linked from "Integrate" (`docs.html`), where the text already says "the account manager demo". That link and
  the side text point at `demo.html`.
- `llms.txt` and the README name the new address where they name the old one.

## AO4. Sign-in, storage and the panel

- **The page at its own address uses bitlogin.network's own storage.** This is the same storage as `account.html`
  and the sign-in window. Whoever is signed in at `account.html` today is signed in at `/connect/` at once, with no
  new sign-in. That covers the owner's case.
- **The panel's storage is apart.** The browser partitions it under the client's site (§SW19.3). Someone signed in
  only in the game's panel signs in once at bitlogin.network, and the other way round.
  - What lives on relays is the same either way: the account, the wallet's records (NIP-60), files and receipts.
  - What lives in one browser's storage is not shared: the lock and its PIN, the list of kept accounts, and guests.
  - This is the browser's rule, not BitLogin's. No storage-access request is planned.
  - It is said once, small, under the doors: "Signed in here and in a world's menu are kept apart by your browser.
    Your wallet, files and purchases are the same in both."
- **Nothing about who may frame anything changes.** `/connect/` stays `frame-ancestors 'none'`. The panel's list
  stays `PANEL_CLIENTS`. The page at its own address is a top-level page with an address bar. That is the window's
  own defence (§SW3), and the strongest place BitLogin's pages can be.
- **The private key.**
  - In the panel, "Reveal private key" asks for a proof of who is there within five minutes (`fresh-secrets`,
    §SW19.7).
  - At `account.html` it never has.
  - At the page's own address it asks for that proof, the same as the panel (AO7, decided by the orchestrator on the owner's word, 2026-12-08).
    `demo.html` stays without it.

## AO5. Phones and a headset's browser

- **It is a full page here, not a 34rem window.** `.connect-main` is centred at 34rem, which reads well on a phone
  and leaves a desktop page narrow. The plan keeps the card at that width and adds only the site's menu and footer
  above and below it. A wide two-column layout would be a second design to keep in step.
- **On a phone** it is the same page the window already is on a phone. The doors stack, the wallet and Files are the
  panel's, and nothing needs a hover.
- **In the Quest browser** it is an ordinary top-level page. The owner's stay-in-the-3D-world rule is about mid-game.
  This page is for when he chooses to visit bitlogin.network. Passkeys in the Quest browser are not tried; a typed
  password works.
- **Checked on:**
  - Chromium, Firefox and WebKit as Playwright ships them;
  - the phone and tablet viewports (375 by 812, 768 by 1024);
  - on the owner's desk visit (NSWP `docs/owner-quest-checks.md`): his phone and the Quest browser.

## AO6. Tests

New e2e, on stand-in relays and a mock mint only:

- `/connect/` at its own address, signed out: the widget offers sign-in. Making an account there leads to "Your
  BitLogin account" with its three doors.
- Signed in at `account.html`'s storage, then `/connect/`: the account page at once, with no second sign-in.
- `/connect/#wallet` opens the wallet. With the lock on, the PIN comes first, then the wallet.
- `/connect/` opened by a site (with an opener) is unchanged. So is the panel at `/connect/panel/`, with every
  existing panel and window test unchanged.
- `/connect/` still refuses to be framed. This is the header test, extended.
- `account.html` answers with the redirect to `/connect/`. `demo.html` holds the bare element.

## AO7. Settled before the build (decided by the orchestrator on the owner's word, 2026-12-08)

Yes to the fresh proof ("the two can't differ"), `/connect/` itself, and the redirect. What was asked:

1. **The private key at the page's own address: `fresh-secrets` or not.**
   - Recommended: yes, the same as the panel. Someone who finds a signed-in browser open can't read the key off it.
   - The cost: the owner, signed in for days, signs in again or enters the PIN before "Reveal private key". The
     recovery file and everything else are unchanged.
   - `demo.html` stays without it, as an integrator's page would be.
2. **The address: `/connect/` itself, or a new `/account/`.**
   - Recommended: `/connect/` with `account.html` redirected to it. The panel and the window are already that page,
     and one address is one place.
   - `/account/` would read better in the address bar, but it would be a third address for the same page.
3. **The redirect for `account.html`: send it on, or leave a link.**
   - Recommended: send it on. The owner's ask was that "Try it" becomes the account page.

## AO8. The build, once settled

The build is one branch, and one PR to `beta`:

1. `connect.js`: the own-address branch, the hash doors, and the hidden Back.
2. `connect/index.html`: the site's menu and footer, shown at the own address only.
3. The demo moved to `demo.html`; `account.html` redirected; the menus and `start_url` changed.
4. The tests in AO6, then the narrow checks and the PR.
