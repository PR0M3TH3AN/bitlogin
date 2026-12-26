export const WIDGET_STYLES = /* css */ `
:host {
  --bl-accent: #6d28d9;
  --bl-accent-hover: #5b21b6;
  --bl-accent-fg: white;
  --bl-link: var(--bl-accent);
  --bl-bg: #ffffff;
  --bl-fg: #16151a;
  --bl-muted: #6b7280;
  --bl-border: #e5e7eb;
  --bl-input-bg: #f9fafb;
  --bl-danger: #b91c1c;
  --bl-danger-bg: #fef2f2;
  --bl-warn: #92400e;
  --bl-warn-bg: #fffbeb;
  --bl-good: #166534;
  --bl-good-bg: #f0fdf4;
  --bl-radius: 14px;
  /* Caps the widget's own width; a host page that wants it to fill a wider
     container (rather than stay a fixed-width card) overrides this to a
     larger value or "none". */
  --bl-max-width: 380px;
  --bl-font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  all: initial;
  display: inline-block;
  width: 100%;
  max-width: var(--bl-max-width);
  font-family: var(--bl-font-family);
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :host {
    --bl-bg: #17151f;
    --bl-fg: #f4f2f8;
    --bl-muted: #9a94ab;
    /* The accent as text on a dark card is too dark to read (2.5 to 1): lightened, whatever accent a page has set. */
    --bl-link: color-mix(in srgb, var(--bl-accent) 45%, white);
    --bl-border: #322d40;
    --bl-input-bg: #201d2b;
    --bl-danger: #fca5a5;
    --bl-danger-bg: #3a1414;
    --bl-warn: #fcd34d;
    --bl-warn-bg: #3a2a0a;
    --bl-good: #86efac;
    --bl-good-bg: #0f2a1a;
  }
}
:host([data-theme="dark"]) {
  --bl-link: color-mix(in srgb, var(--bl-accent) 45%, white);
  --bl-bg: #17151f;
  --bl-fg: #f4f2f8;
  --bl-muted: #9a94ab;
  --bl-border: #322d40;
  --bl-input-bg: #201d2b;
  --bl-danger: #fca5a5;
  --bl-danger-bg: #3a1414;
  --bl-warn: #fcd34d;
  --bl-warn-bg: #3a2a0a;
  --bl-good: #86efac;
  --bl-good-bg: #0f2a1a;
}
:host([data-theme="light"]) {
  --bl-link: var(--bl-accent);
  --bl-bg: #ffffff;
  --bl-fg: #16151a;
  --bl-muted: #6b7280;
  --bl-border: #e5e7eb;
  --bl-input-bg: #f9fafb;
  --bl-danger: #b91c1c;
  --bl-danger-bg: #fef2f2;
  --bl-warn: #92400e;
  --bl-warn-bg: #fffbeb;
  --bl-good: #166534;
  --bl-good-bg: #f0fdf4;
}
* { box-sizing: border-box; }
.card {
  position: relative;
  /* Scrolled to, it stays clear of a bar the page keeps at its top. */
  scroll-margin-top: 5rem;
  width: 100%;
  background: var(--bl-bg);
  color: var(--bl-fg);
  border: 1px solid var(--bl-border);
  border-radius: var(--bl-radius);
  padding: 24px;
  font-size: 14px;
  line-height: 1.5;
}
h2 {
  font-size: 18px;
  font-weight: 600;
  margin: 0 0 4px;
}
/* One fixed SVG (icon + wordmark, same file as the marketing site's assets/lockup.svg)
   with the relative size and spacing between them baked in -- only the overall height
   is ever set here, so the lockup can never end up looking different in one place than
   another the way independently-sized icon + text elements could drift apart. */
.brand-lockup {
  display: block;
  height: 20px;
  width: auto;
  margin: 0 0 6px;
  color: var(--bl-fg);
}
/* Brief confirmation stamp shown over the destination screen right after a real
   security-relevant success (see flashSuccess() in element.ts) -- the same brass ring
   and checkmark as the brand mark, so a successful sign-in/create/recover/rotate reads
   as "sealed," not just a silent screen change. Covers the screen for 0.3 s and fades in 0.2 s,
   and takes every press until it is gone, as what is under it can't be seen; the JS timer that removes it entirely doesn't depend on the animation. */
.success-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: var(--bl-bg);
  border-radius: var(--bl-radius);
  animation: bl-overlay-fade-out 0.2s ease 0.3s both;
}
.success-stamp svg {
  width: 56px;
  height: 56px;
  animation: bl-stamp-in 0.25s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
.success-label {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--bl-fg);
  opacity: 0;
  animation: bl-label-in 0.15s ease both;
}
@keyframes bl-stamp-in {
  0% { transform: scale(0.5); opacity: 0; }
  60% { transform: scale(1.15); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes bl-label-in {
  to { opacity: 1; }
}
@keyframes bl-overlay-fade-out {
  0% { opacity: 1; }
  100% { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .success-overlay { animation: none; }
  .success-stamp svg { animation: none; }
  .success-label { animation: none; opacity: 1; }
}
p.sub {
  color: var(--bl-muted);
  margin: 0 0 18px;
  font-size: 13px;
}
label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  margin: 14px 0 6px;
}
input[type="text"], input[type="password"] {
  width: 100%;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--bl-border);
  background: var(--bl-input-bg);
  color: var(--bl-fg);
  font-size: 14px;
  font-family: inherit;
}
input:focus { outline: 2px solid var(--bl-accent); outline-offset: 1px; }
.credential-box {
  background: var(--bl-input-bg);
  border: 1px solid var(--bl-border);
  border-radius: 9px;
  padding: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13.5px;
  word-break: break-word;
  margin: 6px 0 2px;
  user-select: all;
}
.phrase-grid {
  /* Three in a row, or as many as have room for "12." and the longest word (8 letters) whole: a word broken over two
     lines is easily copied wrong. Measured in the words' own letters, by the card's width and not the window's. */
  --word: max(11ch + 22px, (100% - 13px) / 3);
  font-size: 12.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--word)), 1fr));
  gap: 6px;
  margin: 10px 0;
}
.phrase-word {
  background: var(--bl-input-bg);
  border: 1px solid var(--bl-border);
  border-radius: 7px;
  padding: 6px 8px;
  display: flex;
  gap: 4px;
  min-width: 0;
  white-space: nowrap;
}
.phrase-word span { flex: none; color: var(--bl-muted); }
button {
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  border-radius: 9px;
  border: none;
  padding: 11px 14px;
  cursor: pointer;
  width: 100%;
  margin-top: 14px;
}
button.primary { background: var(--bl-accent); color: var(--bl-accent-fg); }
button.primary:hover { background: var(--bl-accent-hover); }
button.primary:disabled { opacity: 0.55; cursor: default; }
button.secondary { background: transparent; color: var(--bl-fg); border: 1px solid var(--bl-border); }
button.secondary:hover { background: var(--bl-input-bg); }
button.link {
  display: block;
  background: none;
  color: var(--bl-link);
  width: auto;
  padding: 0;
  margin: 12px 0 0;
  font-weight: 500;
  font-size: 13px;
}
button:focus-visible { outline: 2px solid var(--bl-accent); outline-offset: 2px; }
[hidden] { display: none !important; }
/* A headset (2026-12-10, BitLogin's window as a panel in BitBrowser, about 0.6 m wide at 1.2 m and laid out at 480 by
   760): everything a fifth larger, so it reads at that distance, and every target taken by a laser pointer, which a
   browser may count as a fine pointer. Set by BitLogin's own page, as data-headset. */
:host([data-headset]) { zoom: 1.2; --bl-max-width: none; }
:host([data-headset]) button { min-height: 44px; min-width: 44px; }
:host([data-headset]) button.link { display: flex; align-items: center; min-height: 44px; margin-top: 4px; }
:host([data-headset]) input[type="text"], :host([data-headset]) input[type="password"], :host([data-headset]) input:not([type]), :host([data-headset]) textarea { font-size: 16px; min-height: 44px; }
/* A finger (2026-12-09, docs/panel-on-phones-and-headsets.md): wherever the screen can be touched, everything pressed
   is at least 44 px, and a field's text is 16 px, under which Safari on an iPhone zooms the page into the field. A
   desktop's mouse keeps the sizes above. */
@media (any-pointer: coarse) {
  button { min-height: 44px; min-width: 44px; }
  button.link { display: flex; align-items: center; min-height: 44px; margin-top: 4px; }
  input[type="text"], input[type="password"], input:not([type]), textarea, select { font-size: 16px; min-height: 44px; }
  .checkbox-row { min-height: 44px; align-items: center; }
  .checkbox-row input { margin-top: 0; width: 22px; height: 22px; flex: none; }
}
.screen-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 4px -8px; /* negative left margin optically aligns the chevron with the content edge */
}
.screen-head h2 { margin: 0; }
.icon-back {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 9px;
  background: none;
  color: var(--bl-muted);
}
.icon-back:hover { background: var(--bl-input-bg); color: var(--bl-fg); }
.icon-back svg { width: 20px; height: 20px; }
/* Right-aligned helper link under an input (e.g. "Forgot password?"). */
.field-hint { display: flex; justify-content: flex-end; margin-top: 8px; }
.field-hint .link-inline {
  width: auto;
  margin: 0;
  padding: 4px 0;
  border: none;
  background: none;
  color: var(--bl-link);
  font-size: 12.5px;
  font-weight: 500;
}
/* Collapsed disclosure for every non-primary sign-in path (§LM9.1: the
   password flow stays the visual headline; alternatives are one tap away).
   Rows are full-bleed buttons with generous minimum height so the menu works
   as well under a thumb as a pointer. */
.options-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  background: none;
  border: none;
  color: var(--bl-muted);
  font-size: 13px;
  font-weight: 500;
  padding: 10px 0 8px;
  margin-top: 8px;
}
.options-toggle:hover { color: var(--bl-fg); }
.options-toggle svg { width: 14px; height: 14px; transition: transform 0.18s ease; }
.options-toggle.open svg { transform: rotate(180deg); }
.option-menu {
  border: 1px solid var(--bl-border);
  border-radius: 12px;
  margin-top: 4px;
  overflow: hidden;
}
.option-group-label {
  padding: 10px 14px 6px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bl-muted);
}
.option-group-label + .option-row { border-top: none; }
.notice .link-inline, .small .link-inline {
  width: auto;
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font-size: inherit;
  font-weight: 600;
  text-decoration: underline;
}
.option-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin: 0;
  padding: 12px 14px;
  min-height: 56px;
  background: none;
  border: none;
  border-radius: 0;
  text-align: left;
  font-size: 14px;
  font-weight: 500;
  color: var(--bl-fg);
}
.option-row + .option-row { border-top: 1px solid var(--bl-border); }
.option-row:hover { background: var(--bl-input-bg); }
.option-row:disabled { opacity: 0.55; cursor: default; }
.option-icon { flex: none; width: 20px; height: 20px; color: var(--bl-muted); }
.option-icon svg { display: block; width: 100%; height: 100%; }
.option-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.option-sub { font-size: 12px; font-weight: 400; color: var(--bl-muted); }
@media (prefers-reduced-motion: reduce) {
  .options-toggle svg { transition: none; }
}
.row { display: flex; gap: 8px; }
.row > * { flex: 1; }
.notice {
  border-radius: 9px;
  padding: 10px 12px;
  font-size: 13px;
  margin: 12px 0;
}
.approval-title { text-align: center; text-wrap: balance; overflow-wrap: anywhere; }
.wallet-origin { text-align: center; overflow-wrap: anywhere; margin: 0 0 14px; }
.approval-info summary { display: list-item; min-height: 44px; padding-block: 12px; color: var(--bl-link); cursor: pointer; }
.approval-title ~ button, .approval-title ~ form button, .approval-info ~ button { min-height: 48px; border-radius: 28px; }
.approval-title ~ .notice { font-size: 14px; line-height: 1.45; border-radius: 13px; overflow-wrap: anywhere; }
.notice.warn { background: var(--bl-warn-bg); color: var(--bl-warn); }
.notice.error { background: var(--bl-danger-bg); color: var(--bl-danger); }
.notice.info { background: var(--bl-input-bg); color: var(--bl-fg); border: 1px solid var(--bl-border); }
.pubkey {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: var(--bl-muted);
  word-break: break-all;
}
.who { display: flex; align-items: center; gap: 12px; margin: 10px 0 12px; }
.who-pic {
  flex: none; width: 44px; height: 44px; border-radius: 50%; overflow: hidden;
  display: grid; place-items: center; font-weight: 700; font-size: 18px;
  background: var(--bl-input-bg); border: 1px solid var(--bl-border); color: var(--bl-fg);
}
.who-pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.who-text { min-width: 0; }
.who-text p { margin: 0; }
.who-name { font-weight: 600; font-size: 15px; overflow-wrap: anywhere; }
.account-list { display: grid; gap: 8px; margin: 10px 0 14px; }
.account-line { display: grid; gap: 2px; }
.account-row {
  display: flex; align-items: center; gap: 12px; width: 100%; text-align: left;
  padding: 8px 10px; border-radius: 10px; border: 1px solid var(--bl-border);
  background: var(--bl-input-bg); color: var(--bl-fg); font: inherit; margin: 0;
}
button.account-row { cursor: pointer; }
button.account-row:hover { border-color: var(--bl-fg); }
.account-row.current { background: transparent; }
.account-row .who-text { display: grid; flex: 1; }
.account-row .small { flex: none; }
.divider { border-top: 1px solid var(--bl-border); margin: 18px 0; }
.small { font-size: 12px; color: var(--bl-muted); }
/* Your relays (docs/relays.md): the answer carries the only colour; the rows are quiet, and their buttons sit beside them. */
.relays-answer { display: grid; gap: 2px; margin: 12px 0 14px; padding: 12px 14px; border-radius: 13px; font-size: 14px; line-height: 1.45; background: var(--bl-input-bg); }
.relays-answer strong { font-size: 17px; line-height: 1.3; }
.relays-answer.safe { background: var(--bl-good-bg); color: var(--bl-good); }
.relays-answer.thin, .relays-answer.stale { background: var(--bl-warn-bg); color: var(--bl-warn); }
.relays-answer.danger, .relays-answer.gone { background: var(--bl-danger-bg); color: var(--bl-danger); }
.relays-said { margin: 10px 0; font-size: 14px; }
.relay-group { margin: 18px 0; }
.relay-group h3 { margin: 0 0 2px; font-size: 14px; }
.relay-list { list-style: none; margin: 0; padding: 0; }
.relay-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; }
.relay-row + .relay-row { border-top: 1px solid var(--bl-border); }
.relay-line { flex: 1 1 160px; min-width: 0; font-size: 14px; line-height: 1.4; }
.relay-name, .relay-says { display: block; overflow-wrap: anywhere; }
.relay-name { font-weight: 600; }
.relay-says { color: var(--bl-muted); font-size: 13px; }
button.relay-act { flex: none; width: auto; min-height: 44px; margin: 0; padding: 0 14px; border: 1px solid var(--bl-border); border-radius: 22px; background: transparent; color: var(--bl-fg); font: inherit; font-size: 13px; cursor: pointer; }
button.relay-act:hover { background: var(--bl-input-bg); }
button.relay-act:disabled { opacity: 0.55; cursor: default; }
.relay-more { flex: 1 1 160px; min-width: 0; font-size: 14px; line-height: 1.4; }
.relay-more summary, .relay-fold > summary { cursor: pointer; }
.relay-more summary { position: relative; display: block; min-height: 44px; padding: 11px 28px 11px 0; list-style: none; }
.relay-more summary::-webkit-details-marker { display: none; }
.relay-more summary::after { content: ""; position: absolute; right: 6px; top: 17px; width: 7px; height: 7px; border: solid var(--bl-muted); border-width: 0 2px 2px 0; transform: rotate(45deg); }
.relay-more[open] summary::after { top: 21px; transform: rotate(225deg); }
.relay-more p { margin: 2px 0; font-size: 12px; color: var(--bl-muted); overflow-wrap: anywhere; }
.relay-line { padding: 8px 0; }
.relay-more .relay-act { margin: 8px 0 12px; }
.relay-fold { border-top: 1px solid var(--bl-border); font-size: 14px; }
.relay-fold > summary { min-height: 44px; padding-block: 12px; font-weight: 600; }
.relay-fold > summary span { color: var(--bl-muted); font-weight: 400; }
.relay-fold p { margin: 6px 0; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
.relay-fold form { margin: 0; }
.relay-fold[open] { padding-bottom: 12px; }
.relay-fold + .small { border-top: 1px solid var(--bl-border); padding-top: 12px; }
.checkbox-row { min-height: 44px; align-items: center; }
  .checkbox-row input { margin-top: 0; width: 22px; height: 22px; flex: none; }
}
.screen-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 4px -8px; /* negative left margin optically aligns the chevron with the content edge */
}
.screen-head h2 { margin: 0; }
.icon-back {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 9px;
  background: none;
  color: var(--bl-muted);
}
.icon-back:hover { background: var(--bl-input-bg); color: var(--bl-fg); }
.icon-back svg { width: 20px; height: 20px; }
/* Right-aligned helper link under an input (e.g. "Forgot password?"). */
.field-hint { display: flex; justify-content: flex-end; margin-top: 8px; }
.field-hint .link-inline {
  width: auto;
  margin: 0;
  padding: 4px 0;
  border: none;
  background: none;
  color: var(--bl-link);
  font-size: 12.5px;
  font-weight: 500;
}
/* Collapsed disclosure for every non-primary sign-in path (§LM9.1: the
   password flow stays the visual headline; alternatives are one tap away).
   Rows are full-bleed buttons with generous minimum height so the menu works
   as well under a thumb as a pointer. */
.options-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  background: none;
  border: none;
  color: var(--bl-muted);
  font-size: 13px;
  font-weight: 500;
  padding: 10px 0 8px;
  margin-top: 8px;
}
.options-toggle:hover { color: var(--bl-fg); }
.options-toggle svg { width: 14px; height: 14px; transition: transform 0.18s ease; }
.options-toggle.open svg { transform: rotate(180deg); }
.option-menu {
  border: 1px solid var(--bl-border);
  border-radius: 12px;
  margin-top: 4px;
  overflow: hidden;
}
.option-group-label {
  padding: 10px 14px 6px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bl-muted);
}
.option-group-label + .option-row { border-top: none; }
.notice .link-inline {
  width: auto;
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font-size: inherit;
  font-weight: 600;
  text-decoration: underline;
}
.option-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin: 0;
  padding: 12px 14px;
  min-height: 56px;
  background: none;
  border: none;
  border-radius: 0;
  text-align: left;
  font-size: 14px;
  font-weight: 500;
  color: var(--bl-fg);
}
.option-row + .option-row { border-top: 1px solid var(--bl-border); }
.option-row:hover { background: var(--bl-input-bg); }
.option-row:disabled { opacity: 0.55; cursor: default; }
.option-icon { flex: none; width: 20px; height: 20px; color: var(--bl-muted); }
.option-icon svg { display: block; width: 100%; height: 100%; }
.option-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.option-sub { font-size: 12px; font-weight: 400; color: var(--bl-muted); }
@media (prefers-reduced-motion: reduce) {
  .options-toggle svg { transition: none; }
}
.row { display: flex; gap: 8px; }
.row > * { flex: 1; }
.notice {
  border-radius: 9px;
  padding: 10px 12px;
  font-size: 13px;
  margin: 12px 0;
}
.approval-title { text-align: center; text-wrap: balance; overflow-wrap: anywhere; }
.wallet-origin { text-align: center; overflow-wrap: anywhere; margin: 0 0 14px; }
.approval-info summary { display: list-item; min-height: 44px; padding-block: 12px; color: var(--bl-link); cursor: pointer; }
.approval-title ~ button, .approval-title ~ form button, .approval-info ~ button { min-height: 48px; border-radius: 28px; }
.approval-title ~ .notice { font-size: 14px; line-height: 1.45; border-radius: 13px; overflow-wrap: anywhere; }
.notice.warn { background: var(--bl-warn-bg); color: var(--bl-warn); }
.notice.error { background: var(--bl-danger-bg); color: var(--bl-danger); }
.notice.info { background: var(--bl-input-bg); color: var(--bl-fg); border: 1px solid var(--bl-border); }
.pubkey {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: var(--bl-muted);
  word-break: break-all;
}
.who { display: flex; align-items: center; gap: 12px; margin: 10px 0 12px; }
.who-pic {
  flex: none; width: 44px; height: 44px; border-radius: 50%; overflow: hidden;
  display: grid; place-items: center; font-weight: 700; font-size: 18px;
  background: var(--bl-input-bg); border: 1px solid var(--bl-border); color: var(--bl-fg);
}
.who-pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.who-text { min-width: 0; }
.who-text p { margin: 0; }
.who-name { font-weight: 600; font-size: 15px; overflow-wrap: anywhere; }
.account-list { display: grid; gap: 8px; margin: 10px 0 14px; }
.account-line { display: grid; gap: 2px; }
.account-row {
  display: flex; align-items: center; gap: 12px; width: 100%; text-align: left;
  padding: 8px 10px; border-radius: 10px; border: 1px solid var(--bl-border);
  background: var(--bl-input-bg); color: var(--bl-fg); font: inherit; margin: 0;
}
button.account-row { cursor: pointer; }
button.account-row:hover { border-color: var(--bl-fg); }
.account-row.current { background: transparent; }
.account-row .who-text { display: grid; flex: 1; }
.account-row .small { flex: none; }
.divider { border-top: 1px solid var(--bl-border); margin: 18px 0; }
.small { font-size: 12px; color: var(--bl-muted); }
.health-list { margin: 12px 0 6px; border: 1px solid var(--bl-border); border-radius: 9px; overflow: hidden; }
.health-row { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 8px 10px; font-size: 12.5px; }
.health-row + .health-row { border-top: 1px solid var(--bl-border); }
.health-relay { flex: 1 1 100%; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-all; }
.health-cell.ok { color: var(--bl-muted); }
.health-cell.bad { color: var(--bl-danger); font-weight: 600; }
.health-note { flex: 1 1 100%; color: var(--bl-muted); font-size: 12px; word-break: break-word; }
.checkbox-row { display: flex; align-items: flex-start; gap: 8px; margin: 14px 0; font-size: 13px; }
.checkbox-row input { margin-top: 3px; }
.risk-list { margin: 8px 0 4px; padding-left: 18px; }
.risk-list li { margin: 6px 0; }
.notice .secondary { margin-top: 8px; }
.spinner {
  display: inline-block;
  width: 14px; height: 14px;
  border: 2px solid rgba(255,255,255,0.4);
  border-top-color: white;
  border-radius: 50%;
  animation: bl-spin 0.7s linear infinite;
  vertical-align: -2px;
  margin-right: 6px;
}
@keyframes bl-spin { to { transform: rotate(360deg); } }

/* nostrconnect QR (§LM5). The white backing and quiet zone are drawn inside
   the SVG itself -- scanners need them regardless of host theme -- so the
   wrapper only sizes and centers it. */
.qr-wrap {
  display: block;
  width: min(240px, 100%);
  margin: 14px auto;
}
.qr-wrap svg { display: block; width: 100%; height: auto; }

/* "Sign in using phone": the code is read across a room or typed on a phone, so it is large and spaced. */
.phone-code {
  margin: 4px 0 10px;
  text-align: center;
  font-size: 1.9rem;
  font-weight: 700;
  letter-spacing: .12em;
  font-variant-numeric: tabular-nums;
}
.phone-number { text-align: center; font-size: 1.1rem; margin: 0 0 10px; }
.phone-number strong { font-size: 1.6rem; margin-left: 6px; }
`;
