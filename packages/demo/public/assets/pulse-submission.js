// Voluntary one-run diagnostics. This module does no work on import.
const destination = "https://collect.relay.bitblocks.network/v1/diagnostics";
export function available(project) {
  try {
    const path =
      project === "bitportal"
        ? "https://portal.bitblocks.network/doors/"
        : project === "bitlogin"
          ? "https://bitlogin.network/speed/"
          : "";
    return (
      window === window.top &&
      location.origin + location.pathname === path &&
      !location.search &&
      !location.hash &&
      navigator.globalPrivacyControl !== true &&
      navigator.doNotTrack !== "1" &&
      document.visibilityState === "visible"
    );
  } catch {
    return false;
  }
}

// Construct a new object from named numbers only. Do not serialize application state.
export function submission(project, input) {
  const portal = project === "bitportal";
  const metrics = portal
    ? { fps: input.fps, peakMs: input.peakMs, slowFrames: input.slowFrames }
    : { signInMs: input.signInMs, pairingMs: input.pairingMs };
  const max = portal ? [500, 60000, 10000] : [600000, 600000];
  if (
    !available(project) ||
    !Object.values(metrics).every(
      (v, i) => Number.isSafeInteger(v) && v >= 0 && v <= max[i],
    )
  )
    return;
  let nonce,
    busy = false,
    sent = false;
  return async function send(event, signal) {
    if (
      !event.isTrusted ||
      !available(project) ||
      busy ||
      sent ||
      signal.aborted
    )
      return;
    busy = true;
    try {
      nonce ??= crypto.randomUUID().replaceAll("-", "");
      const result = await fetch(destination, {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        body: JSON.stringify({
          v: 1,
          project,
          test: portal ? "lobby" : "speed",
          synthetic: false,
          nonce,
          metrics,
        }),
      });
      if (result.status === 204) {
        sent = true;
        return nonce.slice(0, 10);
      }
    } catch {
      /* The local result is still usable. */
    } finally {
      busy = false;
    }
  };
}
