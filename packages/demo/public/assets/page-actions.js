// Local UI convention in docs/page-actions.md. A choice can navigate or preview, never approve.
import { cleanField } from "./profile-editor.js";

export function fromBrowser(event) {
  return event.isTrusted && event.source === null && event.origin === "https://menu.bitbrowser.invalid" &&
    event.data === "page-actions/1" && event.ports.length === 1;
}

function text(s, size) {
  return s.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim()
    .slice(0, size).replace(/[\uD800-\uDBFF]$/u, "");
}

export function labels(rows) {
  return rows.slice(0, 24).map(r => (text(r.title, 96) || "Untitled") + "\t" + text(r.detail, 56)).join("\n");
}

export function offer(port, visible, rows, draft, watchAccount = false) {
  const duration = draft ? 180000 : 30000;
  const deadline = performance.now() + duration;
  let stopped = false;
  let channel;
  const stop = (withdraw = false) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    channel?.close();
    port.onmessage = null;
    try {
      if (withdraw) port.postMessage("");
    } finally { port.close(); }
  };
  const cancel = () => stop(true);
  const timer = setTimeout(cancel, duration);
  if (watchAccount) {
    try {
      channel = new BroadcastChannel("bitlogin-signer:v1");
      channel.onmessage = ({ data }) => { if (data?.account === true) cancel(); };
    } catch { /* Recheck the stored account on selection even without a channel. */ }
  }
  port.onmessage = ({ data }) => {
    if (stopped) return;
    stop();
    if (!visible() || performance.now() >= deadline || typeof data !== "string" || data.length > 410) return;
    if (draft) {
      const [kind,...values] = data.split("\n");
      if (kind === "public-profile/1" && values.length === 3 && values.every(cleanField))
        void draft.review(values).catch(() => {});
      return;
    }
    if (/^(0|[1-9]|1[0-9]|2[0-3])$/u.test(data)) rows[Number(data)]?.open();
  };
  port.postMessage(draft ? ["public-profile/1",...draft.lines].join("\n") : labels(rows));
  if (!draft && !rows.length) stop();
  // Files controls its own revocation, including asynchronous folder validation.
  return watchAccount ? cancel : stop;
}

export function pageActions(choices, publicDraft) {
  let cancel = () => {};
  const visible = () => window.top === window && !window.opener && !document.hidden;
  for (const type of ["pagehide","hashchange","input"]) window.addEventListener(type, () => cancel());
  // A local tap can replace the visible wallet controls without changing the URL.
  window.addEventListener("click", () => cancel(), true);
  document.addEventListener("visibilitychange", () => { if (!visible()) cancel(); });
  window.addEventListener("message", event => {
    if (!visible() || !fromBrowser(event)) return;
    cancel();
    const draft = publicDraft?.();
    const rows = draft ? [] : choices();
    // Files checks the account before offering names and can revoke the open list.
    cancel = Array.isArray(rows) ? offer(event.ports[0],visible,rows.slice(0,24),draft,true)
      : rows.offer(event.ports[0], visible, offer);
  });
  return () => cancel();
}
