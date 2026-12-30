// Public pages only. Keep the path, query string and fragment out of the counter.
(() => {
  const pages = new Map([
    ["/", "landing"],
    ["/index.html", "landing"],
    ["/docs.html", "docs"],
  ]);
  const surface = pages.get(location.pathname);
  const eligible = () =>
    ["https://bitlogin.network", "https://login.bitblocks.network"].includes(location.origin) &&
    !location.search &&
    pages.get(location.pathname) === surface;
  if (surface && eligible()) {
    window.BitPulseUsage?.install({ app: "bitlogin", surface, eligible });
  }
})();

// The switch in the footer's Privacy part, whose place and words are this page's own. The line under it is the counting
// script's: it says so where the browser asks sites not to count, and that only the person's own press changes it.
(() => {
  const input = document.getElementById("usage-sharing");
  if (!input || !window.BitPulseUsage?.bind) return;
  // One switch covers every address on bitblocks.network; bitlogin.network has its own.
  if (location.hostname.endsWith(".bitblocks.network")) document.getElementById("usage-across").hidden = false;
  window.BitPulseUsage.bind(input, { app: "bitlogin", note: document.getElementById("usage-note") });
  input.closest("[data-usage-privacy]").hidden = false;
})();
