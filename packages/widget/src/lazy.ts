/**
 * What the panel's first screen doesn't need, loaded apart (2026-12-08): the passphrase wordlist (making an account,
 * a new password) and the QR code (a remote signer's connection code). Both are fetched while the browser is idle
 * after the panel's first paint, so a press that needs one finds it already here, as before. The service worker
 * keeps both, so this works offline too.
 */
type PassphraseModule = typeof import("./passphraseEntry.js");
type QrModule = typeof import("./qr.js");

let passphraseLoading: Promise<PassphraseModule> | undefined;
let passphraseLoaded: PassphraseModule | undefined;
let passphraseTries = 0;
let qrLoading: Promise<QrModule> | undefined;
let qrLoaded: QrModule | undefined;
let qrTries = 0;

/**
 * A built file asked for again, under a new address. A browser keeps a failed `import()`'s answer for the life of the
 * page, so the same address would fail again without being fetched; a query makes it a new one. The service worker
 * matches without the query (sw.js: ignoreSearch), so offline it still answers from what it kept. The name is joined
 * at run time so the bundler leaves it alone, as workerClient.ts does for the worker.
 */
function again(file: string, attempt: number): string {
  const url = new URL([".", file].join("/"), import.meta.url);
  url.searchParams.set("retry", String(attempt));
  return url.href;
}

export function loadPassphrase(): Promise<PassphraseModule> {
  const attempt = passphraseTries++;
  passphraseLoading ??= (
    attempt === 0 ? import("./passphraseEntry.js") : (import(/* @vite-ignore */ again("bitlogin-passphrase.js", attempt)) as Promise<PassphraseModule>)
  ).then(
    (module) => (passphraseLoaded = module),
    (err: unknown) => {
      // Asked again on the next press: a failed fetch (offline before the service worker had it) is not kept.
      passphraseLoading = undefined;
      throw err;
    }
  );
  return passphraseLoading;
}

export function loadQr(): Promise<QrModule> {
  const attempt = qrTries++;
  qrLoading ??= (attempt === 0 ? import("./qr.js") : (import(/* @vite-ignore */ again("bitlogin-qr.js", attempt)) as Promise<QrModule>)).then(
    (module) => (qrLoaded = module),
    (err: unknown) => {
      qrLoading = undefined;
      throw err;
    }
  );
  return qrLoading;
}

/** A generated passphrase: at once when the wordlist is here, which after the idle fetch it is. */
export async function generatedPassphrase(): Promise<string> {
  return (passphraseLoaded ?? (await loadPassphrase())).generatePassphrase().secret;
}

/** The QR code's SVG, or null while its code is still on its way (it is fetched now, and `ready` runs once it's here). */
export function qrSvgIfReady(data: string, label: string, ready: () => void): string | null {
  if (qrLoaded) return qrLoaded.renderQrSvg(data, label);
  void loadQr().then(ready, () => undefined);
  return null;
}

let prefetched = false;

/** Fetch both while the browser has nothing else to do, once, after the first paint. */
export function prefetchWhenIdle(): void {
  if (prefetched) return;
  prefetched = true;
  const idle: (run: () => void) => void =
    typeof requestIdleCallback === "function" ? (run) => void requestIdleCallback(run, { timeout: 3000 }) : (run) => void setTimeout(run, 200);
  const afterPaint = typeof requestAnimationFrame === "function" ? (run: () => void) => requestAnimationFrame(() => setTimeout(run, 0)) : (run: () => void) => setTimeout(run, 0);
  afterPaint(() =>
    idle(() => {
      void loadPassphrase().catch(() => undefined);
      void loadQr().catch(() => undefined);
    })
  );
}
