/** Generated at build time: the version and manifest cover the complete release graph. */
const CACHE_NAME = "bitlogin-demo-__BITLOGIN_BUILD_HASH__";
const PRECACHE_PATHS = ["__BITLOGIN_PRECACHE_MANIFEST__"];
const PRECACHE_URLS = new Set(
  PRECACHE_PATHS.map((path) => new URL(path, self.location.href).toString()),
);

self.addEventListener("install", (event) => {
  // A new release takes over at once (2026-12-16): skipWaiting here, and
  // clients.claim on activate. Waiting for every tab to close left a phone on
  // an old release for days, and a page could meet another release's scripts.
  // A page from the release before is loaded again at its next quiet moment
  // (assets/release.js); until then it keeps what it already loaded.
  //
  // cache: "reload" bypasses the HTTP cache for every precache fetch. Without
  // it, an asset whose bytes didn't change between deploys revalidates to a
  // 304 and keeps its OLD stored headers -- and headers are load-bearing: a
  // worker script cached with a stale Content-Security-Policy runs under that
  // stale policy for the whole release (this shipped once: cryptoWorker.js
  // kept a pre-'wasm-unsafe-eval' CSP and Argon2id could not compile).
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(
          [...PRECACHE_URLS].map((url) => new Request(url, { cache: "reload" })),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith("bitlogin-demo-") && key !== CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request, {
    cacheName: CACHE_NAME,
    ignoreSearch: true,
  });
  return cached ?? fetch(request);
}

async function navigationForThisRelease(request) {
  const url = new URL(request.url);
  const relativePath = url.pathname.slice(
    new URL("./", self.location.href).pathname.length,
  );
  const inRelease = (path) =>
    caches.match(new URL(path, self.location.href), {
      cacheName: CACHE_NAME,
      ignoreSearch: true,
    });
  // A page is this release's page, whole: its scripts come from this cache, so
  // the page must too (2026-12-16). A page folder ("pair/") is cached as its
  // index.html; asked for by the folder, it once missed, and the next release's
  // page came from the network over this release's scripts: a new button, and
  // an old script with nothing listening to it. Named without its slash
  // ("pair"), it is sent to the slashed address first, so the page and what it
  // loads resolve as the release has them.
  const last = relativePath.split("/").pop();
  if (relativePath && !relativePath.endsWith("/") && !last.includes(".")) {
    if (await inRelease(`./${relativePath}/index.html`)) {
      return Response.redirect(
        new URL(`./${relativePath}/${url.search}`, self.location.href).href,
        302,
      );
    }
  }
  const releasePath =
    relativePath === "" || relativePath.endsWith("/")
      ? `./${relativePath}index.html`
      : `./${relativePath}`;
  const cached = await inRelease(releasePath);
  return cached ?? fetch(request);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin)
    return;

  if (event.request.mode === "navigate") {
    event.respondWith(navigationForThisRelease(event.request));
    return;
  }

  if (!PRECACHE_URLS.has(url.toString())) return;
  // Every controlled client stays on one complete release graph. This is
  // especially important for lazy chunks and the main/worker protocol pair.
  event.respondWith(cacheFirst(event.request));
});
