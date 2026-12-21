// One standalone Files opening. The native menu closes on selection, so paging
// brings the next group into view on the page and remembers it for the next press.
const PAGE = 20;
const name = (value) => {
  const clean = value.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim() || "Untitled";
  if (clean.length <= 96) return clean;
  // Keep the extension and distinguishing suffix without splitting surrogate pairs.
  return clean.slice(0, 69).replace(/[\uD800-\uDBFF]$/u, "") + "…" + clean.slice(-26).replace(/^[\uDC00-\uDFFF]/u, "");
};

export function createFilesMenu(current) {
  let view = null;
  let offset = 0;
  let invalidate = () => {};
  return {
    invalidate() { invalidate(); },
    draw(next) {
      invalidate();
      if (!next || next.folder.id !== view?.folder.id || offset >= next.entries.length) offset = 0;
      view = next;
    },
    offer(port, visible, offer) {
      invalidate();
      const page = view;
      let active = true;
      let consumed = false;
      let channel;
      let watch;
      let disconnect;
      let close = () => port.close();
      const revoke = () => {
        if (!active) return;
        active = false;
        clearTimeout(timer);
        clearInterval(watch);
        channel?.close();
        disconnect?.();
        invalidate = () => {};
        // The browser discards an already displayed list on an empty response.
        if (!consumed) {
          try { port.postMessage(""); } finally { close(); }
        }
      };
      invalidate = revoke;
      // Match the native response deadline, then the one-shot selection window.
      let timer = setTimeout(revoke, 2000);
      const shown = () => active && page && visible() && page.visible();
      const valid = async () => {
        try { return shown() && await current() && shown(); }
        catch { return false; }
      };
      if (!shown()) {
        revoke();
        return revoke;
      }
      disconnect = page.watch(revoke);
      // The account worker's existing switch/logout signal (publicSession.ts).
      // The signal can only withdraw the offer. It never supplies a new identity.
      try {
        channel = new BroadcastChannel("bitlogin-signer:v1");
        channel.onmessage = ({ data }) => { if (data?.account === true) revoke(); };
      } catch {
        watch = setInterval(async () => { if (!await valid()) revoke(); }, 500);
      }
      const { entries, folder, parent, go, focus, back } = page;
      const total = entries.length;
      // Two navigation rows. With overflow, also reserve room for both directions.
      const limit = total > 22 ? PAGE : 22;
      const first = total > 22 ? offset : 0;
      const end = Math.min(total, first + limit);
      const range = total ? `${first + 1}–${end} of ${total}` : "Empty";
      const choice = (title, detail, run) => ({
        title: name(title), detail,
        async open() {
          consumed = true;
          const ok = await valid();
          if (!active) return;
          revoke();
          if (ok && page.visible() && visible()) run();
        }
      });
      const rows = [
        choice(folder.name, "Current folder · " + range, () => focus()),
        parent ? choice(parent.name, "Up one folder", () => go(parent.id))
          : choice("Back to account", "Leave Files", back)
      ];
      const turn = (start, title) => choice(title, "Reopen menu for items " + (start + 1) + "–" + Math.min(total, start + PAGE), () => {
        offset = start;
        focus(start);
      });
      if (first) rows.push(turn(first - PAGE, "Previous items"));
      for (const entry of entries.slice(first, end)) rows.push(choice(entry.title, entry.detail, entry.open));
      if (end < total) rows.push(turn(end, "Next items"));
      void valid().then(ok => {
        if (!ok || !shown()) return revoke();
        clearTimeout(timer);
        timer = setTimeout(revoke, 30_000);
        close = offer(port, visible, rows);
      });
      return revoke;
    }
  };
}
