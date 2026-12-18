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
