// BitLogin's page inside BitBrowser's menu (docs/files.md, "Inside BitBrowser"): `/connect/?in=menu`. Marked before the
// first drawing, so the page never stands there in its other layout first. The mark says how the page is laid out, and
// that Back goes one step back in it. Nothing is allowed or asked by it: any page may link to this address.
if (window.top === window && !window.opener && /\/connect\/(?:index\.html)?$/u.test(location.pathname) && new URLSearchParams(location.search).get("in") === "menu") {
  document.documentElement.classList.add("in-menu");
}
