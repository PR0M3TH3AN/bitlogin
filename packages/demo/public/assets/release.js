// A new release of this site takes over at once (sw.js: skipWaiting and clients.claim, 2026-12-16). A page that was
// running under the release before is loaded again at its next quiet moment, when it is hidden, so no page goes on
// against another release's scripts and nothing the person is doing in front of them is thrown away.
// Top-level pages only: a frame (a world's signer, the panel) belongs to the page around it and is never reloaded here.
if (window.top === window && "serviceWorker" in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const again = () => location.reload();
    if (document.hidden) return again();
    const whenHidden = () => {
      if (!document.hidden) return;
      document.removeEventListener("visibilitychange", whenHidden);
      again();
    };
    document.addEventListener("visibilitychange", whenHidden);
  });
}
