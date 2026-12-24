/**
 * VR way (NSWP docs/backlog/everything-in-vr.md; names given by the orchestrator, 2026-11-25): the visitor may choose,
 * at the pairing, to have their wallet and files drawn in VR by the world's kit. Built behind `VR_WAY`, off. Each
 * failing before it was built.
 */
import { describe, expect, it } from "vitest";
import { CONFIRM_LIMITS, createConfirmGate, createVrFetchGuard, VR_ADDS, VR_CHOICES, VR_LIMIT_LINE, VR_LISTED, VR_PARTS, VR_WAY, VR_WITH_SET, vrAllowedFor } from "./vrWay.js";

describe("VR way", () => {
  it("is on (2026-11-30), with the words given for the choice", () => {
    expect(VR_WAY).toBe(true);
    expect(VR_PARTS).toEqual(["wallet", "files", "buy", "post", "lists"]);
    expect(VR_CHOICES.inside.label).toBe("Use BitLogin inside VR");
    expect(VR_CHOICES.inside.line).toBe("Convenient. A world you're in could show you anything, and act on your wallet, read your files and save to them, change your profile and relay list, and delete what you've published. No single payment or purchase can be over your limit. It can also find out what you bought elsewhere.");
    // The phone's screen says it one thing to a line: the same things, in the same words, and none left out.
    // The phone's list says the same, each on a line of its own, what a world can find out among them.
    expect(VR_LISTED).toEqual([...VR_ADDS, "find out what you bought elsewhere"]);
    expect(VR_CHOICES.inside.line).toContain(`and ${VR_ADDS.slice(0, -1).join(", ")}, and ${VR_ADDS.at(-1)}. ${VR_LIMIT_LINE}`);
    expect(VR_WITH_SET.phone("BitPortal", ["Tessera"])).toBe("With one press BitPortal gets both lists above, and can do everything on them without asking you. The same goes for Tessera, once you allow its own list on this device.");
    expect(VR_WITH_SET.phone("BitPortal", ["Tessera", "Forge"])).toContain("The same goes for Tessera and Forge, once you allow their own lists on this device.");
    expect(VR_CHOICES.out.label).toBe("Step out to BitLogin each time");
    expect(VR_CHOICES.out.line).toBe("Safer. Your wallet and files open on BitLogin's own page.");
  });

  it("is offered only for a family, or a site BitLogin knows", () => {
    expect(vrAllowedFor("https://w1.bitblocks.network", "https://*.bitblocks.network")).toBe(true);
    expect(vrAllowedFor("https://portal.bitblocks.network", undefined)).toBe(true);
    expect(vrAllowedFor("https://stranger.example", undefined)).toBe(false);
  });
});

describe("the signer frame's guard on what it reaches over https", () => {
  const guard = createVrFetchGuard();
  const own = { vr: true, signedIn: true, mints: ["https://mint.example"], servers: ["https://files.example"] };

  it("lets through only the person's own mints and file servers, in a session with VR way on", () => {
    guard.set(own);
    expect(guard.allows("https://mint.example/v1/keys")).toBe(true);
    expect(guard.allows("https://files.example/abc")).toBe(true);
    // Any other https host, a look-alike, another scheme, or a port: refused.
    expect(guard.allows("https://evil.example/v1/keys")).toBe(false);
    expect(guard.allows("https://mint.example.evil.example/v1/keys")).toBe(false);
    expect(guard.allows("http://mint.example/v1/keys")).toBe(false);
    expect(guard.allows("https://mint.example:8443/v1/keys")).toBe(false);
    expect(guard.allows("not a url")).toBe(false);
  });

  it("lets a person's own local mint through only where BitLogin itself runs at a local address", () => {
    const live = createVrFetchGuard("https://bitlogin.network");
    live.set({ ...own, mints: ["http://127.0.0.1:3338"] });
    expect(live.allows("http://127.0.0.1:3338/v1/info")).toBe(false);
    const dev = createVrFetchGuard("http://localhost:8080");
    dev.set({ ...own, mints: ["http://127.0.0.1:3338"] });
    expect(dev.allows("http://127.0.0.1:3338/v1/info")).toBe(true);
    expect(dev.allows("http://127.0.0.1:9999/v1/info")).toBe(false);
    expect(dev.allows("http://evil.example/")).toBe(false);
  });

  it("refuses everything when VR way is off, and with no session", () => {
    guard.set({ ...own, vr: false });
    expect(guard.allows("https://mint.example/v1/keys")).toBe(false);
    guard.set({ ...own, signedIn: false });
    expect(guard.allows("https://mint.example/v1/keys")).toBe(false);
    guard.set(null);
    expect(guard.allows("https://files.example/abc")).toBe(false);
  });

  it("wraps fetch so a refused address is never asked", async () => {
    let asked = 0;
    const fetchLike = async () => {
      asked++;
      return new Response("ok");
    };
    const g = createVrFetchGuard("https://bitlogin.network");
    const guarded = g.wrap(fetchLike as typeof fetch);
    // BitLogin's own address is always its own, VR way or not; nothing else is, with no session.
    await guarded("/vendor/bitlogin/bitlogin-ecash.js");
    await guarded("https://bitlogin.network/signer/index.html");
    await expect(guarded("https://mint.example/v1/info")).rejects.toThrow();
    g.set(own);
    await guarded("https://mint.example/v1/info");
    await expect(guarded("https://evil.example/")).rejects.toThrow(/isn't one of your mints or file servers/u);
    g.set(null);
    await expect(guarded("https://mint.example/v1/info")).rejects.toThrow();
    expect(asked).toBe(3);
  });
});

describe("a confirm the kit draws", () => {
  it("is answered once, for its own id, after the press guard and within the minute", () => {
    expect(CONFIRM_LIMITS).toEqual({ guardMs: 900, expiryMs: 60_000 });
    const gate = createConfirmGate();
    const id = gate.issue({ what: "pay", sats: 21 }, 1000);
    expect(id).toMatch(/^[0-9a-f]{24}$/u);
    // Too soon, another id, or late: a no.
    expect(gate.answer(id, true, 1500)).toBe(null);
    const second = gate.issue({ what: "pay", sats: 5 }, 2000);
    expect(gate.answer("ab".repeat(12), true, 4000)).toBe(null);
    expect(gate.answer(second, true, 2000 + 61_000)).toBe(null);
    // In time, once.
    const third = gate.issue({ what: "pay", sats: 8 }, 10_000);
    expect(gate.answer(third, true, 11_000)).toEqual({ what: "pay", sats: 8 });
    expect(gate.answer(third, true, 11_500)).toBe(null);
    // A no is a no, and ends it.
    const fourth = gate.issue({ what: "save" }, 20_000);
    expect(gate.answer(fourth, false, 21_000)).toBe(null);
    expect(gate.answer(fourth, true, 21_500)).toBe(null);
  });
});

describe("VR way turned off from BitLogin's page: the take-back's vr scope", () => {
  it("ends VR way for that site or family, and leaves the sign-in standing", async () => {
    const { isTakenBack, isVrTakenBack, mergeTakenBack, NOTHING_TAKEN_BACK, readTakenBack, takeBack, writeTakenBack } = await import("./takeBack.js");
    const family = "https://*.bitblocks.network";
    const record = takeBack(NOTHING_TAKEN_BACK, { site: family, vr: true }, 500);
    expect(isVrTakenBack(record, family, 400)).toBe(true);
    expect(isVrTakenBack(record, "https://w1.bitblocks.network", 400)).toBe(true);
    expect(isVrTakenBack(record, family, 501)).toBe(false);
    expect(isTakenBack(record, family, 400)).toBe(false);
    const read = readTakenBack(JSON.parse(writeTakenBack(record)))!;
    expect(isVrTakenBack(mergeTakenBack(read, NOTHING_TAKEN_BACK, 600), family, 400)).toBe(true);
  });
});

describe("VR way in the hand-off and the worker", () => {
  it("is sealed only with the account's own key, for a family or a site BitLogin knows, never for an application", async () => {
    const { generatePrivateKey, getPublicKeyHex } = await import("@bitlogin/core/crypto");
    const { openAppHandoff, sealHandoff } = await import("../worker/handoff.js");
    const recipient = generatePrivateKey();
    const to = getPublicKeyHex(recipient);
    const seal = (also: Record<string, unknown>) => sealHandoff(generatePrivateKey(), to, generatePrivateKey(), undefined, also);
    expect(openAppHandoff(seal({ site: "https://w1.bitblocks.network", remember: true, family: "https://*.bitblocks.network", vr: true }), recipient).vr).toBe(true);
    expect(openAppHandoff(seal({ site: "https://w1.bitblocks.network", remember: true }), recipient).vr).toBeUndefined();
    // BitPortal's own room is one place of the family (the owner: every flat function in VR): signed in from a phone
    // for the family, it is a plain family site with VR way on. The rule is where it has its purpose: never together
    // with an application's permission set.
    const portal = "https://portal.bitblocks.network";
    expect(openAppHandoff(seal({ site: portal, remember: true, family: "https://*.bitblocks.network", vr: true }), recipient)).toMatchObject({ vr: true, app: null, site: portal });
    expect(() => sealHandoff(generatePrivateKey(), to, generatePrivateKey(), { site: portal, permissions: { sign: [27300] } }, { site: portal, remember: true, family: "https://*.bitblocks.network", vr: true })).toThrow("VR way isn't offered for this.");
    // Allowed in the same press on the phone, the set goes beside it: opened apart, never as this session's own.
    const family = "https://*.bitblocks.network";
    const set = { name: "BitPortal", sign: [1, 27300] };
    const opened = openAppHandoff(seal({ site: portal, remember: true, family, vr: true, beside: set }), recipient);
    expect(opened).toMatchObject({ vr: true, app: null, site: portal, family, beside: { sign: [1, 27300] } });
    // Only with VR way, only for a family that is kept, and only a set the site may hold.
    expect(() => seal({ site: portal, remember: true, family, beside: set })).toThrow("may be given");
    expect(() => seal({ site: portal, remember: true, vr: true, beside: set })).toThrow("may be given");
    expect(() => seal({ site: portal, visitOnly: true, remember: true, family, vr: true, beside: set })).toThrow();
    expect(() => seal({ site: portal, remember: true, family, vr: true, beside: { sign: "all" } })).toThrow("may be given");
    expect(() => seal({ site: "https://w1.bitblocks.network", remember: true, family, vr: true, beside: { sign: [27300] } })).toThrow("may be given");
    // A site BitLogin doesn't know, or anything but `true`: refused whole.
    expect(() => seal({ site: "https://stranger.example", remember: true, vr: true })).toThrow();
    expect(() => seal({ site: "https://w1.bitblocks.network", remember: true, family: "https://*.bitblocks.network", vr: "yes" })).toThrow();
  });

  it("opens to a signer frame only the wallet's and files' own actions, never their settings or the account's", async () => {
    const { readFileSync } = await import("node:fs");
    const { SIGNER_ONLY_ACTIONS, VR_ACTIONS } = await import("../worker/handoff.js");
    // Beside the wallet's and files': what buying takes (two of them held narrowly in the worker), and what a proposed
    // note and a world owner's lists take (vrBuy.test.ts).
    // `ecashBegun` (2026-12-21): a payment made in VR is written down before the mint is asked, as any other is.
    // `ecashFunding` (2026-12-21): an invoice for adding sats, made in VR, is written down before it is shown, likewise.
    expect([...VR_ACTIONS].sort()).toEqual(["blossomAuth", "blossomServers", "driveLoad", "drivePeek", "driveSave", "ecashBegun", "ecashFunding", "ecashLoad", "ecashPeek", "ecashRoll", "guestListFind", "guestListSign", "nip44Decrypt", "payListing", "payProfile", "paySettingsLoad", "paySettingsSave", "profileContent", "receiptsKeep", "receiptsLoad", "unlockAuth", "vrDelete", "vrNotice", "vrOff", "vrProposeCheck"]);
    for (const never of ["ecashSetMints", "blossomSetServers", "nip44Encrypt", "nip04Decrypt", "exportIdentity", "changePassword", "vaultRevealNwc", "takeBack", "handoffExport", "buildRecoveryExport", "pairAnswer"]) expect(VR_ACTIONS.has(never), never).toBe(false);
    for (const a of VR_ACTIONS) expect(SIGNER_ONLY_ACTIONS.has(a), a).toBe(false);
    const worker = readFileSync(new URL("../worker/cryptoWorker.ts", import.meta.url), "utf8");
    expect(worker).toContain("if (session.signerOnly && !SIGNER_ONLY_ACTIONS.has(action) && !(session.vr && VR_ACTIONS.has(action))) {");
    expect(worker).toContain("let vrWayHere = VR_WAY;");
    expect(worker).toContain("if (p.vrWay === true && isLocalAddress(selfOrigin())) vrWayHere = true;");
    // Chosen on the phone with the account's own key: never a device key with it.
    expect(worker).toContain("const own = deviceKeysHere && !vr ? generatePrivateKey() : null;");
  });
});

describe("every other way under connect-src (the review of 63684d9)", () => {
  it("refuses XMLHttpRequest, EventSource, WebSocket, WebTransport and sendBeacon outright in the frame", async () => {
    const { refuseOtherWays } = await import("./vrWay.js");
    const target: Record<string, unknown> & { navigator: { sendBeacon: (url: string) => boolean } } = {
      XMLHttpRequest: class {},
      EventSource: class {},
      WebSocket: class {},
      WebTransport: class {},
      navigator: { sendBeacon: () => true }
    };
    refuseOtherWays(target);
    for (const name of ["XMLHttpRequest", "EventSource", "WebSocket", "WebTransport"]) {
      expect(() => new (target[name] as new (url: string) => unknown)("https://mint.example/"), name).toThrow(/isn't used by BitLogin's signer/u);
    }
    expect(target.navigator.sendBeacon("https://mint.example/")).toBe(false);
    // And it stays so: it can't be set again.
    expect(() => {
      target.XMLHttpRequest = class {};
    }).toThrow();
    expect(() => new (target.XMLHttpRequest as new () => unknown)()).toThrow(/isn't used by BitLogin's signer/u);
  });

  it("guards the worker's own fetch: its own address, and over https nothing else", async () => {
    const { guardWorkerFetch } = await import("./vrWay.js");
    const asked: string[] = [];
    const f = guardWorkerFetch((async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response("ok");
    }) as typeof fetch, "https://bitlogin.network");
    await f("https://bitlogin.network/relays.json");
    await expect(f("https://mint.example/v1/info")).rejects.toThrow(/no other address over https/u);
    await expect(f("https://relay.example/")).rejects.toThrow();
    await expect(f("https://relay.bitblocks.network/v1/me/usage")).rejects.toThrow(/no other address over https/u);
    expect(asked).toEqual(["https://bitlogin.network/relays.json"]);
    // The worker's: BitRelay's one origin as well (the BitLogin allowance's claim), and nothing like it.
    const { BITRELAY } = await import("../bitrelayEnroll.js");
    const withRelay = guardWorkerFetch((async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response("ok");
    }) as typeof fetch, "https://bitlogin.network", [BITRELAY]);
    await withRelay("https://relay.bitblocks.network/v1/me/usage");
    for (const near of ["https://relay.bitblocks.network.example/v1/me/usage", "https://evil.relay.bitblocks.network/", "https://bitblocks.network/", "https://relay.bitblocks.network:8443/", "https://mint.example/"]) {
      await expect(withRelay(near)).rejects.toThrow(/no other address over https/u);
    }
    expect(asked).toEqual(["https://bitlogin.network/relays.json", "https://relay.bitblocks.network/v1/me/usage"]);
    const { readFileSync } = await import("node:fs");
    const worker = readFileSync(new URL("../worker/cryptoWorker.ts", import.meta.url), "utf8");
    expect(worker).toContain('if (typeof globalThis.fetch === "function") globalThis.fetch = guardWorkerFetch(globalThis.fetch.bind(globalThis), selfOrigin(), [BITRELAY]);');
    const frame = readFileSync(new URL("./vrSigner.ts", import.meta.url), "utf8");
    expect(frame.indexOf("refuseOtherWays(globalThis")).toBeGreaterThan(frame.indexOf("globalThis.fetch = guard.wrap("));
  });
});

describe("the frame's guard, where an allowed address answers by sending the request on (the orchestrator's review of e4661ae)", () => {
  it("follows no redirect from a mint, a selling service or the world's file, nor a file server's for anything but a plain GET of a blob, which is checked by its hash", async () => {
    const { createServer } = await import("node:http");
    const { createHash } = await import("node:crypto");
    const { downloadBlob } = await import("../drive/blossom.js");
    const blob = new TextEncoder().encode("a file's bytes");
    const sha = createHash("sha256").update(blob).digest("hex");
    const start = (answer: (req: { method?: string; url?: string }, res: import("node:http").ServerResponse) => void) =>
      new Promise<{ url: string; seen: string[]; close(): Promise<void> }>((done) => {
        const seen: string[] = [];
        const server = createServer((req, res) => {
          seen.push(`${req.method} ${req.url}`);
          req.resume();
          answer(req, res);
        });
        server.listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen, close: () => new Promise((closed) => (server.closeAllConnections(), server.close(() => closed()))) }));
      });
    // Somewhere else: not one of the person's addresses. It hands back the blob, or something that isn't it.
    let honest = true;
    const elsewhere = await start((req, res) => {
      res.writeHead(200, { "content-type": "application/octet-stream", connection: "close" });
      res.end(req.url === `/cdn/${sha}` && honest ? Buffer.from(blob) : "something else");
    });
    const sendsOn = (to: (req: { url?: string }) => string, status = 307) => start((req, res) => (res.writeHead(status, { location: to(req), connection: "close" }), res.end()));
    const mint = await sendsOn(() => `${elsewhere.url}/v1/info`);
    const files = await sendsOn((req) => `${elsewhere.url}/cdn${req.url}`);
    const world = await sendsOn(() => `${elsewhere.url}/nswp.json`, 302);
    const plain = globalThis.fetch;
    const guard = createVrFetchGuard("http://127.0.0.1:9");
    guard.set({ vr: true, signedIn: true, mints: [mint.url], servers: [files.url], site: world.url });
    const guarded = guard.wrap(plain);
    const tried = (p: Promise<unknown>) => p.then(() => "reached", () => "refused");
    try {
      // A mint: asked, and what it sends on is not followed, with a body or without.
      expect(await tried(guarded(`${mint.url}/v1/info`))).toBe("refused");
      expect(await tried(guarded(`${mint.url}/v1/melt/bolt11`, { method: "POST", body: "{}" }))).toBe("refused");
      // The world's own file.
      expect(await tried(guarded(`${world.url}/.well-known/nswp.json`))).toBe("refused");
      // A file server: an upload or a delete sent on is refused.
      expect(await tried(guarded(`${files.url}/upload`, { method: "PUT", body: "bytes" }))).toBe("refused");
      expect(await tried(guarded(`${files.url}/${sha}`, { method: "DELETE" }))).toBe("refused");
      expect(mint.seen.length + world.seen.length + files.seen.length).toBe(5);
      expect(elsewhere.seen).toEqual([]);
      // A blob fetched by its hash may be sent on (a CDN), and is believed only as far as the hash goes.
      globalThis.fetch = guarded;
      expect(await downloadBlob(files.url, sha)).toEqual(blob);
      expect(elsewhere.seen).toEqual([`GET /cdn/${sha}`]);
      honest = false;
      await expect(downloadBlob(files.url, sha)).rejects.toMatchObject({ code: "mismatch" });
    } finally {
      globalThis.fetch = plain;
      await Promise.all([mint.close(), files.close(), world.close(), elsewhere.close()]);
    }
  });
});

describe("the world's own file, read outside VR way too (docs/bag-add.md)", () => {
  const asked: { url: string; init?: RequestInit }[] = [];
  const inner = (answer: () => Response | Promise<Response>) =>
    ((url: RequestInfo | URL, init?: RequestInit) => {
      asked.push({ url: String(url), ...(init ? { init } : {}) });
      return Promise.resolve(answer());
    }) as typeof fetch;

  it("reads exactly that file of exactly the frame's world: a GET with nothing of the person in it, never sent on", async () => {
    asked.length = 0;
    const guard = createVrFetchGuard("https://bitlogin.network");
    // No reach was ever set: VR way is off, and nobody need be signed in to the wallet.
    expect(await guard.readWorldFile(inner(() => new Response('{"items_offered":["x"]}')), "https://world.example")).toEqual({ items_offered: ["x"] });
    expect(asked).toEqual([{ url: "https://world.example/.well-known/nswp.json", init: { method: "GET", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" } }]);
    // The guard on every other fetch is as it was: that same address is still refused through it.
    await expect(guard.wrap(inner(() => new Response("{}")))("https://world.example/.well-known/nswp.json")).rejects.toThrow();
  });

  it("is nothing for a site that isn't a plain https origin, an answer that isn't the file, or one too long", async () => {
    asked.length = 0;
    const guard = createVrFetchGuard("https://bitlogin.network");
    for (const site of ["https://world.example/path", "http://world.example", "https://world.example:8443", "https://user:pw@world.example", "", "world.example"]) expect(await guard.readWorldFile(inner(() => new Response("{}")), site)).toBeNull();
    expect(asked).toEqual([]);
    expect(await guard.readWorldFile(inner(() => new Response("nope", { status: 404 })), "https://world.example")).toBeNull();
    expect(await guard.readWorldFile(inner(() => new Response("not json")), "https://world.example")).toBeNull();
    expect(await guard.readWorldFile(inner(() => new Response(`{"x":"${"a".repeat(256 * 1024)}"}`)), "https://world.example")).toBeNull();
    expect(await guard.readWorldFile(inner(() => Promise.reject(new TypeError("redirected"))), "https://world.example")).toBeNull();
  });
});
