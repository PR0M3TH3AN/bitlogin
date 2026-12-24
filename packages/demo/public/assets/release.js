// A new release of this site takes over at once (sw.js: skipWaiting and clients.claim, 2026-12-16). A page that was
// running under the release before is loaded again at its next quiet moment, when it is hidden, so no page goes on
// against another release's scripts and nothing the person is doing in front of them is thrown away. Hidden isn't quiet
// while a payment or a file is on its way, or something typed is not saved (holds.js): then it waits for that too.
// Top-level pages only: a frame (a world's signer, the panel) belongs to the page around it and is never reloaded here.
import { holds } from "./holds.js";

const LOOK_AGAIN_MS = 5000;
if (window.top === window && "serviceWorker" in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    let timer = 0;
    const whenQuiet = () => {
      clearTimeout(timer);
      if (!document.hidden) return;
      if (holds()) return void (timer = setTimeout(whenQuiet, LOOK_AGAIN_MS));
      document.removeEventListener("visibilitychange", whenQuiet);
      location.reload();
    };
    document.addEventListener("visibilitychange", whenQuiet);
    whenQuiet();
  });
}
