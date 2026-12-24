/**
 * VR way (NSWP docs/backlog/everything-in-vr.md; the owner: "the only thing that should force us out of VR is the
 * initial phone pairing and the browsers immersive VR site to site limitation"; names given by the orchestrator,
 * 2026-11-25). At the pairing, the visitor chooses for the world's family: BitLogin inside VR, where the world's kit
 * draws their wallet and files from what the signer frame hands it, or a step out to BitLogin's own page each time.
 *
 * Inside VR means the account's key is in that world's signer frame (as an Allow gives it): a world's device key can't
 * open the wallet or the files. A world the visitor is in could show them anything, and act on their wallet and files
 * within their limits: the words say so, and every move of money or a file is a `confirm` the frame makes, answered by
 * the kit's press, once, after the press guard and within a minute.
 *
 * The frame may reach over https only the person's own mints and file servers (the owner's "Yes, allow it"), and only
 * in a session whose grant has VR way on.
 *
 * Built behind `VR_WAY`, off.
 */
import { knownFamily, readFamily } from "./family.js";
import { isLocalAddress, KNOWN_APPS, knownAppName } from "./permissions.js";
import { inFamily } from "./family.js";

/** Off until it is released on the owner's word. */
export const VR_WAY = true;
/**
 * What VR way draws in a world. Buying is said only where buying is open at this address (signer.ts). "post" is a
 * note the world proposes (a profile, a deletion, a relay list), and "lists" a world owner's guest and block lists.
 */
export const VR_PARTS = ["wallet", "files", "buy", "post", "lists"] as const;
/**
 * A world owner's lists drawn in VR, with VR way: the owner's "Yes, allow it" (2026-11-30) to the one address it
 * needs, the description file of the world the frame is in. Off, `guests` is put on BitLogin's page, and the frame
 * reaches nothing of the world.
 */
export const VR_LISTS = true;
export type VrPart = (typeof VR_PARTS)[number];

/**
 * Whether a world in VR may be shown a receipt for something bought elsewhere (through another site, or on another
 * device). Off: in VR the world draws the question and presses its own answer, so a world could name any listing,
 * learn that the person holds it, and take the receipt. Off, such a listing is answered exactly as one not held, up to
 * the press, and the press then buys nothing and shows nothing: "Do this on BitLogin's own page." On (the owner,
 * 2026-12-04: what you bought goes with you, shown in VR as on a screen): a receipt this frame holds from BitLogin's
 * page (handed only where the person lets worlds be told) is handed over with no question, no notice and no count, as
 * on a screen. Buying in VR keeps all its limits. The pairing's words say so.
 */
export const VR_SHOWS_BOUGHT_ELSEWHERE = true;
/** The line the pairing's words gain where that is on. */
export const VR_ELSEWHERE_LINE = "It can also find out what you bought elsewhere.";

/** What "Use BitLogin inside VR" adds, one thing to a line, for the phone's screen. Each stands in the choice's own line too. */
export const VR_ADDS = ["act on your wallet", "read your files and save to them", "change your profile and relay list", "delete what you've published"] as const;

/** What holds a world in VR, as it is: each ask by itself (docs/vr-way.md; vrSigner.ts `askPay`, `askBuy`). */
export const VR_LIMIT_LINE = "No single payment or purchase can be over your limit.";
/** The phone's list, one thing a line: what a world can do there, and what it can find out. */
export const VR_LISTED: readonly string[] = [...VR_ADDS, ...(VR_SHOWS_BOUGHT_ELSEWHERE ? ["find out what you bought elsewhere"] : [])];

/** The two presses at the pairing, of equal weight and with no default, as the owner chose them. */
export const VR_CHOICES = {
  inside: { label: "Use BitLogin inside VR", line: `Convenient. A world you're in could show you anything, and act on your wallet, read your files and save to them, change your profile and relay list, and delete what you've published. ${VR_LIMIT_LINE}${VR_SHOWS_BOUGHT_ELSEWHERE ? ` ${VR_ELSEWHERE_LINE}` : ""}` },
  out: { label: "Step out to BitLogin each time", line: "Safer. Your wallet and files open on BitLogin's own page." }
} as const;

/**
 * An application's own room in a family with VR way (BitPortal's is one; the owner's "Yes, build it", 2026-11-30).
 * An application's page may hold two of BitLogin's signers: its own client, which has the application's set and
 * never VR way, and a family site's signer beside it, which has VR way and never the set. No one session holds both;
 * the one page does. So each screen that grants one half where the other stands says so, plainly.
 */
export const VR_WITH_SET = {
  /** On the Allow screen for an application's set, where its family already has BitLogin inside VR in this browser. */
  allow: (app: string): string =>
    `You chose BitLogin inside VR for these worlds. If you allow this, ${app} has both at once: everything listed here, done without asking you, and your wallet, your files and the rest of BitLogin inside VR, at its own press.`,
  /** On the phone, where the one press gives both: the two parts stand above, each by itself (2026-12-23). */
  phone: (app: string, others: readonly string[]): string =>
    `With one press ${app} gets both lists above, and can do everything on them without asking you.${others.length ? ` The same goes for ${others.join(" and ")}, once you allow ${others.length === 1 ? "its own list" : "their own lists"} on this device.` : ""}`,
  /** On the phone, choosing BitLogin inside VR for a family that has applications BitLogin knows. */
  pairing: (apps: readonly string[]): string =>
    `${apps.join(" and ")} ${apps.length === 1 ? "is an application" : "are applications"} in these worlds. Where you have allowed ${apps.length === 1 ? "it its" : "one its"} own permissions on this device, or allow them later, ${apps.length === 1 ? "it has" : "it then has"} both at once: those, done without asking you, and BitLogin inside VR, at its own press.`
} as const;
/** The applications BitLogin knows at addresses of a family, by name. */
export function knownAppsIn(family: string | undefined): string[] {
  if (!family) return [];
  return [...new Set(Object.keys(KNOWN_APPS).filter((site) => inFamily(site, family)).map((site) => KNOWN_APPS[site]!.name))];
}

/** VR way is offered for a family, or a site BitLogin knows: one storage partition, so one wallet copy and one lane. */
export function vrAllowedFor(site: string, family: string | undefined): boolean {
  if (family) return !!readFamily(family) && knownFamily(family);
  return knownAppName(site) !== null;
}

/** What the guard is told: whether VR way is on, whether a session is signed in, and the person's own addresses. */
export interface VrReach {
  vr: boolean;
  signedIn: boolean;
  mints: readonly string[];
  servers: readonly string[];
  /** The selling services BitLogin itself knows (pay/listing.ts), for buying. Never one a world or a listing named. */
  services?: readonly string[];
  /** The world this frame is in: its own file saying who keeps its lists may be read, and nothing else of it. */
  site?: string;
}

/**
 * The signer frame's guard on https: only the person's own mints and file servers, and the selling services BitLogin
 * itself knows, by exact origin, and only while VR way is on in a signed-in session. Everything else is refused before it is asked.
 */
const WORLD_FILE = "/.well-known/nswp.json";
export function createVrFetchGuard(selfOrigin = "") {
  let reach: VrReach | null = null;
  let origins = new Set<string>();
  /** The person's file servers, apart: a blob fetched from one may be sent on to a CDN (BUD-01), and nothing else may. */
  let fileServers = new Set<string>();
  // Only where BitLogin itself runs at a local address (a test, or a developer's own copy) may a person's own mint be
  // a local one, over http with a port. Never on a live address.
  const local = isLocalAddress(selfOrigin);
  const originOf = (value: unknown): string => {
    try {
      const u = new URL(String(value));
      if (local && u.protocol === "http:" && isLocalAddress(u.origin) && !u.username && !u.password) return u.origin;
      return u.protocol === "https:" && !u.port && !u.username && !u.password ? u.origin : "";
    } catch {
      return "";
    }
  };
  /** The description file of the world the frame is in, by its exact address: read, and nothing else of that world. */
  const worldFile = (url: unknown): boolean => {
    if (!reach || !reach.vr || !reach.signedIn || !reach.site) return false;
    const origin = originOf(url);
    return !!origin && origin === originOf(reach.site) && String(url) === `${origin}${WORLD_FILE}`;
  };
  const allows = (url: unknown): boolean => {
    if (!reach || !reach.vr || !reach.signedIn) return false;
    const origin = originOf(url);
    if (worldFile(url)) return true;
    return !!origin && origins.has(origin);
  };
  return {
    set(next: VrReach | null) {
      reach = next;
      origins = new Set([...(next?.mints ?? []), ...(next?.servers ?? []), ...(next?.services ?? [])].map(originOf).filter(Boolean));
      const strict = new Set([...(next?.mints ?? []), ...(next?.services ?? [])].map(originOf).filter(Boolean));
      fileServers = new Set((next?.servers ?? []).map(originOf).filter((origin) => origin && !strict.has(origin)));
    },
    allows,
    /**
     * A world's own description file, read for the frame's own code outside VR way too (docs/bag-add.md: what the
     * world says it offers). One door, for one address: `site` is the frame's own word for the world it is in, never
     * a caller's choice of path. A GET with no credentials and nothing of the person in it, never sent on, and not
     * read past 256 KB. Null for anything that isn't that file, or isn't JSON.
     */
    async readWorldFile(inner: typeof fetch, site: string): Promise<unknown> {
      const origin = originOf(site);
      if (!origin || origin !== site) return null;
      try {
        const response = await inner(`${origin}${WORLD_FILE}`, { method: "GET", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
        if (!response.ok) return null;
        const text = await response.text();
        return text.length <= 256 * 1024 ? (JSON.parse(text) as unknown) : null;
      } catch {
        return null;
      }
    },
    /** A fetch that asks only what `allows`, and BitLogin's own address (its own files, never a third party). */
    wrap(inner: typeof fetch): typeof fetch {
      return ((input: RequestInfo | URL, init?: RequestInit) => {
        const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
        let own = false;
        try {
          own = !!selfOrigin && new URL(raw, selfOrigin).origin === selfOrigin;
        } catch {
          own = false;
        }
        if (!own && !allows(raw)) return Promise.reject(new TypeError("That address isn't one of your mints or file servers."));
        if (own) return inner(input, init);
        const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
        // The world's own file is only read: a GET, with no credentials and nothing of the person in it.
        if (worldFile(raw) && !origins.has(originOf(raw))) {
          if (method !== "GET" || init?.body != null) return Promise.reject(new TypeError("That address isn't one of your mints or file servers."));
          return inner(raw, { method: "GET", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
        }
        // "Only these addresses" holds for where an answer sends the request on, too: an allowed address that answers
        // with a redirect is not followed (a 307 or 308 would carry what was sent with it). The one exception is a
        // plain GET of a blob from a file server, which may be served from elsewhere (BUD-01): what comes back is
        // checked against the hash it was asked for by (drive/blossom.ts, downloadBlob). It has no body, and the
        // browser drops its permission note when it is sent on to another address.
        const mayFollow = method === "GET" && init?.body == null && fileServers.has(originOf(raw));
        return inner(input, mayFollow ? init : { ...init, redirect: "error" });
      }) as typeof fetch;
    }
  };
}

/**
 * The other ways a page reaches an address under `connect-src` (the orchestrator's review of 63684d9): the signer
 * frame's own code uses none of them, so each is refused outright: XMLHttpRequest, EventSource, WebSocket (its
 * relays are the worker's), WebTransport and sendBeacon. `fetch` alone goes on, through the guard.
 */
export const REFUSED_WAYS = ["XMLHttpRequest", "EventSource", "WebSocket", "WebTransport"] as const;
export function refuseOtherWays(target: Record<string, unknown> & { navigator?: { sendBeacon?: unknown } }): void {
  for (const name of REFUSED_WAYS) {
    if (!(name in target)) continue;
    const refused = function () {
      throw new TypeError(`${name} isn't used by BitLogin's signer.`);
    };
    try {
      Object.defineProperty(target, name, { value: refused, writable: false, configurable: false });
    } catch {
      target[name] = refused;
    }
  }
  if (target.navigator && typeof target.navigator.sendBeacon === "function") {
    try {
      Object.defineProperty(target.navigator, "sendBeacon", { value: () => false, writable: false, configurable: false });
    } catch {
      target.navigator.sendBeacon = () => false;
    }
  }
}

/**
 * The worker's own fetch: it reaches BitLogin's own address, and over https nothing else but the exact origins it is
 * given (its headers say `connect-src 'self' wss:` and those, already; this says it again in its code). The worker
 * gives BitRelay's one origin, for the BitLogin allowance's claim (the owner, 2026-12-16: "yes A"). Relays are
 * WebSockets, as before.
 */
export function guardWorkerFetch(inner: typeof fetch, selfOrigin: string, alsoAllowed: readonly string[] = []): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    let u: URL | null = null;
    try {
      u = new URL(raw, selfOrigin);
    } catch {
      u = null;
    }
    if (!u || (u.protocol === "https:" && u.origin !== selfOrigin && !alsoAllowed.includes(u.origin))) return Promise.reject(new TypeError("BitLogin's worker reaches no other address over https."));
    return inner(input, init);
  }) as typeof fetch;
}

/** A confirm is answered after the press guard, and within a minute. */
export const CONFIRM_LIMITS = { guardMs: 900, expiryMs: 60_000 } as const;

/**
 * The confirms the frame puts to the kit: each with an id the frame made, answered once. Too soon after it was put,
 * late, for another id, or a no: nothing is done.
 */
export function createConfirmGate<T>() {
  const open = new Map<string, { what: T; at: number }>();
  return {
    issue(what: T, now = Date.now()): string {
      for (const [id, c] of open) if (now - c.at > CONFIRM_LIMITS.expiryMs) open.delete(id);
      const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
      open.set(id, { what, at: now });
      return id;
    },
    /** Take a confirm down unanswered: nothing is done for it. */
    forget(id: string): void {
      open.delete(id);
    },
    /** Whether this confirm is one this gate put and has not yet been answered. */
    has(id: unknown): boolean {
      return typeof id === "string" && open.has(id);
    },
    answer(id: unknown, yes: unknown, now = Date.now()): T | null {
      if (typeof id !== "string") return null;
      const c = open.get(id);
      if (!c) return null;
      const soon = now - c.at < CONFIRM_LIMITS.guardMs;
      const late = now - c.at > CONFIRM_LIMITS.expiryMs;
      // A press too soon is not taken, and the confirm stays: a person's later press still counts.
      if (soon) return null;
      open.delete(id);
      return yes === true && !late ? c.what : null;
    }
  };
}
