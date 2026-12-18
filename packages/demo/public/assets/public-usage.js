// Public pages only. Keep the path, query string and fragment out of the counter.
(() => {
  const pages = new Map([
    ["/", "landing"],
    ["/index.html", "landing"],
    ["/docs.html", "docs"],
  ]);
  const surface = pages.get(location.pathname);
  const eligible = () =>
    location.origin === "https://bitlogin.network" &&
    !location.search &&
    pages.get(location.pathname) === surface;
  if (surface && eligible()) {
    window.BitPulseUsage?.install({ app: "bitlogin", surface, eligible });
  }
})();
