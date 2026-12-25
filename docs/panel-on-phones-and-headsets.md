# The sign-in panel on phones and headsets: a design (2026-12-09)

**Decided 2026-12-09 by the orchestrator:** D1 yes, D2 not now (in the backlog as the step after D1), D3 yes.
**Corrected the same day,** from BitPortal's code on main: phones and the Quest browser, flat, already use BitPortal's
shell, and sign-in there is already this framed panel (`usePanel`, with no device check). Only BitBrowser and a tab
gone plain have no shell. So D1 needs nothing from BitPortal: BitLogin's part (PF3) is live for those visitors now,
and comes first. Where PF1 to PF3 say otherwise below, this paragraph is right.

Asked for on the owner's word, 2026-12-08 (`docs/TODO.md`): the sign-in panel framed in a world on phones and
headsets too, so that all of BitLogin is in the game with no separate window, as the owner's standing rule says:
stay in the 3D world. This is the design first. No code until the orchestrator has it. Until it is built, the
window stays as the fallback.

## PF1. What can draw where

| Where | Can a framed panel show? | Today |
|---|---|---|
| A desktop browser, in BitPortal's shell | Yes | The panel, framed by the shell (`docs/sign-in-window.md` §SW19) |
| A phone's browser | Yes: a frame is a frame | The window, which on a phone is a new tab: the world is left |
| A headset's browser, flat (not in VR) | Yes, as on a desktop | The window, a new browser window over the world |
| A headset in VR (an immersive WebXR session) | **No.** The browser draws only the world; no page, frame or window shows until VR is left | The VR way: the world draws BitLogin's tabs itself, and anything that needs a person's word is asked on their phone (`docs/vr-way.md`, `docs/pair-a-headset.md`). Signing in to a new world still leaves VR for the press, then "Back into VR": the design for drawing it in VR is `docs/vr-sign-in.md` |

So inside VR the answer already exists, and it is not a panel. No frame of any origin can show there, and nothing
here changes that. Signing in, paying and allowing in VR stay the VR way, with the phone. The panel question is
about phones, and a headset's flat browser.

## PF2. Who frames it

The panel (`/connect/panel/`) may be framed only by a listed client: today BitPortal's shell
(`PANEL_CLIENTS` in `embedded/panel.ts`, pinned to its `frame-ancestors` by a test). Never by a world, because a page
that frames the panel can cover it, shrink it or slide it under a press (§SW19.5). The shell is a top-level page the
world inside it can't script.

~~On phones and headsets the panel isn't shown, only because BitPortal doesn't use its shell there yet.~~ Corrected:
BitPortal's shell already frames the panel on phones and in the Quest browser flat. Nothing in BitLogin stops it, and
nothing in BitLogin has yet been made or tried for those screens.

## PF3. Recommendation: the listed client, on every device; no world frames the panel

1. **BitPortal uses its shell on phones and in a headset's flat browser too,** and frames the panel there exactly
   as on a desktop. The list of who may frame the panel doesn't change, so the clickjacking question doesn't
   either: it is met as it is today.
2. **BitLogin's part** is to make the panel right on those screens:
   - a layout for a narrow, touch-only screen;
   - the press-too-soon guard (0.9 s after the question shows) tried with touch;
   - a passkey and a password manager inside the frame, tried on Android Chrome, Safari on an iPhone, and the
     Quest browser;
   - storage, below.
3. **In VR, the VR way,** unchanged.
4. **A world that isn't inside a listed client keeps the window.** Letting any world frame the panel is
   possible only with a weaker guard, and it is a separate decision (PF5).

What it costs a visitor:
- In BitPortal on a phone or a headset's browser, nothing is left: sign-in, Allow, the account and the wallet stay
  in the page.
- In another world, outside BitPortal, a window opens, as today.

## PF4. Storage on phones: the panel may forget sooner

The panel is a frame of bitlogin.network inside the client's site, so the browser keeps its storage apart: signed
in at bitlogin.network is not signed in in the panel (§SW19.3). Phones add three things to try before this ships:
- **Safari** gives a framed page storage of its own per site, and may clear what a script stored after seven days
  without a visit. A visitor might then sign in again in the panel about once a week. With a passkey that is one
  press; with a password, the manager fills it.
- **Safari may refuse a framed page storage altogether** unless the page asks for it (the Storage Access API),
  after a press. If so, the panel asks, at the visitor's press, before signing in, and says why in a plain line.
- **Brave** clears a framed page's storage when the client's last tab closes (§SW19.3): signed in again each time.

None of these exposes anything. They cost presses. They are measured before the panel is turned on for each
browser, and where a browser keeps nothing at all, that browser gets the window.

**Corrected 2026-12-09, and D3 built:**
- Safari does not refuse a framed page storage. It gives it storage of its own, apart for each site. Its Storage
  Access API unlocks cookies, and BitLogin keeps nothing in cookies, so the panel doesn't ask for it.
- What Safari keeps for a framed page goes when the browser is quit, not after seven days
  (webkit.org/tracking-prevention, read 2026-12-25).
- Where a browser keeps nothing at all for the frame, the panel says so on one plain screen, and its one button opens
  BitLogin's own window in the same press (`docs/sign-in-window.md` §SW19.3). Then the client is told
  `{ t: "no-storage", opened: true }`, and closes the panel.
- Brave's clearing when the tabs close can't be seen from the frame: the panel stays there, with a sign-in each visit.

## PF5. If worlds were to frame the panel: what it would take

Asked, so that the choice is plain. Not recommended now.
- **Which origins:** any https page (`frame-ancestors https:`), on a page of its own,
  `/connect/world-panel/`. It would offer only the question for the world framing it, never the account pages, the
  wallet, the recovery phrase or the key, and never a typed password.
- **The clickjacking guard:**
  - The page refuses a press unless the browser says it has been fully visible and uncovered for the last
    900 ms (`IntersectionObserver` with `trackVisibility`).
  - Only Chromium browsers say that. Elsewhere, and wherever the browser can't say, the frame shows one button,
    "Open BitLogin", which opens the window.
- **What it still can't stop:**
  - A world can show the real frame honestly and still mislead with what it draws around it.
  - A world can draw a fake panel, as it can today, whatever BitLogin does. Here a passkey and a password manager
    remain the defence (§SW19.5).
  - The gain is small for that: one fewer window on Chromium for worlds outside BitPortal.
- **Cost:** a second framed page to keep and test, and a guard that holds on only some browsers.

## PF6. Tests, when it is built

- The panel framed by the listed client at a phone's size and a headset's, with touch: sign-in, Allow, the account,
  the wallet.
- A press in the first 0.9 s is ignored with touch too.
- `/connect/panel/` still refuses any frame that isn't a listed client (the existing headers test, unchanged).
- Not by e2e: a passkey and a password manager in the frame on a real Android phone, an iPhone and a Quest. Those
  are the owner's checks at the desk visit, added to `owner-quest-checks.md`.

## PF6a. Measured, 2026-12-09 (D1's first part)

`packages/widget/src/e2e/panelTouch.e2e.test.ts` frames the panel as BitPortal does (its width and its `allow`), with
BitLogin's own headers and three stand-in relays, on five screens: Android Chrome (a Pixel 7, and a 360 px Galaxy S8),
Safari (an iPhone 14, and the 320 px iPhone SE), and the Quest browser flat. By touch, it goes through the account
page, making an account (name, password, phrase, its check), signed in, and a world's question.

Before (beta 2a32c19), on all five:
- Nothing pressed was under 44 px on a desktop's terms, but by a finger: "Account and more" 21 px tall, "Back to
  phrase" and "Add another account" 15 px, "Use a different account" 26 px, the close button 32 px, the main buttons
  and fields 33 to 41 px, and on the Quest the saved-password box's row 20 px.
- Every field's text was 14 px, so Safari on an iPhone zooms the page into a field when it is touched.
- On the iPhone SE the recovery phrase ran 54 px past the panel's edge.
- Held already: a tap in the first 0.9 s after a showing is ignored, and one after it works. Signed in, the account is
  kept across a reload. The frame keeps what it stores, and Chromium lets it use a passkey.

After: wherever the screen can be touched (`any-pointer: coarse`), everything pressed is at least 44 px and every
field's text is 16 px; the phrase is two words a row below 340 px. A desktop's mouse keeps the sizes it had (the
panel's size tests pass unchanged). All five pass with nothing under 44 px, nothing wider than the panel, and no field
under 16 px.

**Second part (2026-12-09):** the same five screens, carried on past the question to the wallet's first screen, the
lock's settings, the PIN asked in the account page after Lock now, the panel's own unlock before the wallet, and
"Already have a BitLogin account?" (shown where the panel names an address to bring from). Found on all five: the
wallet's mint field and "Use this mint" were 41 to 42 px; the panel's own PIN field (`#unlock-pin`, with no class of
its own) 21 to 28 px, and its text 13 px in Chromium, which a phone zooms into. Fixed with one rule under
`any-pointer: coarse`: every field of the page 16 px text and at least 44 px, and every button at least 44 px, on
every screen, the wallet's other forms included. All five pass; a desktop's sizes are unchanged (the size tests pass).

What a stand-in can't tell, for the owner's checks on real devices (to go on NSWP's `docs/owner-quest-checks.md`,
which BitLogin doesn't edit):
1. **The Quest browser, flat, in BitPortal:** do the panel's buttons come up large (it tells pages it can be touched)?
   Sign in with a passkey there, and with the password manager's fill.
2. **An Android phone in Chrome, in BitPortal:** make an account in the panel; the password manager offers to save it;
   close the tab, open it again: still signed in. Sign in with a passkey.
3. **An iPhone in Safari, if he has one:** tapping a field doesn't zoom; a passkey works in the frame (Playwright's
   WebKit has none); signed in after a day, and after a week away (Safari may clear a framed page's storage then: D3).
4. **Brave on the phone:** signed in after the tab is closed and opened again? If not, D3 applies to Brave.

## PF7. Decisions

- **D1.** PF3, the listed client on every device, with no new framer. **Decided: yes.** BitPortal already does its
  part; BitLogin's part is being built.
- **D2.** Whether worlds outside a listed client may ever frame a question-only panel (PF5). **Decided: not now;** the
  step after D1, in `docs/TODO.md`. Its first gain would be the Quest browser, which is Chromium, so the visibility
  guard holds there.
- **D3.** Where a phone's browser keeps nothing for the frame (PF4), the window, not a weekly sign-in in the panel.
  **Decided: yes.**
