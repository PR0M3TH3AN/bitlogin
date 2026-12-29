/**
 * Signing in a headset from your phone (docs/pair-a-headset.md): the code, the offer, the numbers to match, and a
 * take-back for one device. Each failing before it was built.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { makePairSalt, pairHint, pairSecret, deviceLabel, makeCode, normalizeCode, numberChoices, PAIR_KIND, PAIRING_PAUSED, pairingPaused, PAUSED_WORDS, pairUrl, readOffer, phoneAddress, headsetPairUrl, headsetPagesFor, readPairLink, accountPageOk } from "./pair.js";
import { isTakenBack, mergeTakenBack, NOTHING_TAKEN_BACK, readTakenBack, takeBack, writeTakenBack } from "./takeBack.js";

const SITE = "https://portal.bitblocks.network";
const KEY = "aa".repeat(32);

describe("a pairing code", () => {
  it("is eight characters a person can read out, in two groups, from an alphabet with nothing to confuse", () => {
    for (let i = 0; i < 50; i++) {
      const code = makeCode();
      expect(code).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}$/u);
    }
    // Typed by hand, as people do: lower case, spaces, the letters that look like digits.
    expect(normalizeCode(" k7qf 3mpx ")).toBe("K7QF-3MPX");
    expect(normalizeCode("K7QF-3MPO")).toBe("K7QF-3MP0");
    expect(normalizeCode("i1lL-0000")).toBe("1111-0000");
    expect(normalizeCode("K7QF-3MP")).toBe("");
    expect(normalizeCode("K7QF-3MPU")).toBe("");
    // What an offer says of it: a hint of 8 bits, under the offer's own salt, the same however the code was typed.
    const salt = makePairSalt();
    expect(salt).toMatch(/^[0-9a-f]{32}$/u);
    expect(makePairSalt()).not.toBe(salt);
    expect(pairHint("k7qf 3mpx", salt, KEY)).toBe(pairHint("K7QF-3MPX", salt, KEY));
    expect(pairHint("K7QF-3MPX", salt, KEY)).toMatch(/^[0-9a-f]{2}$/u);
    expect(pairHint("K7QF-3MPX", "nope", KEY)).toBe("");
    expect(pairHint("K7QF", salt, KEY)).toBe("");
    // And under the offer's own key: for another key it is another hint, more often than not, and none without a key.
    expect(pairHint("K7QF-3MPX", salt, "nope")).toBe("");
    expect(new Set(Array.from({ length: 40 }, (_, i) => pairHint("K7QF-3MPX", salt, i.toString(16).padStart(64, "0")))).size).toBeGreaterThan(10);
    // Under other salts the same code's hint is another, more often than not: nothing fixed names a code.
    expect(new Set(Array.from({ length: 40 }, () => pairHint("K7QF-3MPX", makePairSalt(), KEY))).size).toBeGreaterThan(10);
    expect(new TextDecoder().decode(pairSecret("k7qf 3mpx")!)).toBe("bitlogin/pair/v2:K7QF-3MPX");
    expect(pairSecret("K7QF")).toBeNull();
    // The QR's address: the code in the fragment, which reaches no server.
    expect(pairUrl("https://bitlogin.network", "K7QF-3MPX")).toBe("https://bitlogin.network/pair/#K7QF-3MPX");
  });

  it("is found by an offer that says nothing secret, read only while it is in date", () => {
    const now = 1_000_000;
    const TAG = "ee".repeat(32);
    const SALT = "ab".repeat(16);
    const offer = (o: Partial<{ kind: number; tags: string[][]; content: string; pubkey: string }> = {}) => ({
      id: "bb".repeat(32),
      kind: PAIR_KIND,
      pubkey: KEY,
      created_at: now - 10,
      tags: [["nswp:pair", TAG], ["nswp:origin", SITE], ["expiration", String(now + 290)]],
      content: JSON.stringify({ device: "Meta Quest Browser", salt: SALT, hint: "7f" }),
      sig: "cc".repeat(64),
      ...o
    });
    expect(readOffer(offer(), now)).toEqual({ id: "bb".repeat(32), key: KEY, hash: TAG, salt: SALT, hint: "7f", at: now - 10, site: SITE, device: "Meta Quest Browser", expires: now + 290 });
    // The whole account (2026-12-15): the page's key and address, read only together, only an address, never with create.
    const P = "dd".repeat(32);
    const withAccount = (extra: Record<string, unknown>) => offer({ content: JSON.stringify({ device: "a browser", salt: SALT, hint: "7f", ...extra }) });
    expect(readOffer(withAccount({ account: P, page: "https://bitlogin.network" }), now)).toMatchObject({ account: P, page: "https://bitlogin.network" });
    expect(readOffer(withAccount({ account: P }), now)?.account).toBeUndefined();
    expect(readOffer(withAccount({ account: P, page: "https://bitlogin.network/connect/" }), now)?.account).toBeUndefined();
    expect(readOffer(withAccount({ account: "zz", page: "https://bitlogin.network" }), now)?.account).toBeUndefined();
    expect(readOffer(withAccount({ account: P, page: "https://bitlogin.network", to: "ee".repeat(32), create: true }), now)?.account).toBeUndefined();
    // An offer with no salt or no hint is of the kind before 2026-11-30, whose code could be searched for: no offer.
    expect(readOffer(offer({ content: JSON.stringify({ device: "Meta Quest Browser" }) }), now)).toBeNull();
    expect(readOffer(offer({ content: JSON.stringify({ device: "Meta Quest Browser", salt: SALT }) }), now)).toBeNull();
    expect(readOffer(offer({ content: JSON.stringify({ device: "Meta Quest Browser", salt: "short", hint: "7f" }) }), now)).toBeNull();
    expect(readOffer(offer({ tags: [["nswp:pair", TAG], ["nswp:origin", SITE], ["expiration", String(now - 1)]] }), now)).toBeNull();
    expect(readOffer(offer({ tags: [["nswp:pair", TAG], ["nswp:origin", "javascript:x"], ["expiration", String(now + 10)]] }), now)).toBeNull();
    expect(readOffer(offer({ kind: 1 }), now)).toBeNull();
    // A device label that is too long, or not text, is said as "a device".
    expect(readOffer(offer({ content: JSON.stringify({ device: "x".repeat(200), salt: SALT, hint: "7f" }) }), now)?.device).toBe("a device");
    // Way 1: an offer may name the world's signer's hand-off key, as \`to\`; one that isn't a key is left out.
    expect(readOffer(offer({ content: JSON.stringify({ device: "Meta Quest Browser", salt: SALT, hint: "7f", to: "dd".repeat(32) }) }), now)?.to).toBe("dd".repeat(32));
    expect(readOffer(offer({ content: JSON.stringify({ device: "Meta Quest Browser", salt: SALT, hint: "7f", to: "nope" }) }), now)?.to).toBeUndefined();
    // The world's application set rides with `to`, on a creating offer too (2026-12-11); never without `to`.
    const SET = { sign: [1, 7], read: [] };
    const withSet = (extra: Record<string, unknown>) => readOffer(offer({ content: JSON.stringify({ device: "Meta Quest Browser", salt: SALT, hint: "7f", wants: SET, ...extra }) }), now);
    expect(withSet({ to: "dd".repeat(32) })?.wants).toBeTruthy();
    expect(withSet({ to: "dd".repeat(32), create: true })).toMatchObject({ create: true, wants: expect.anything() });
    expect(withSet({ create: true })?.wants).toBeUndefined();
    expect(withSet({})?.wants).toBeUndefined();
    // A folder of its own in the person's files: carried for a site that may have one, and for no other.
    const folder = (site: string, extra: Record<string, unknown>) => readOffer({ ...offer({ content: JSON.stringify({ device: "Meta Quest Browser", salt: SALT, hint: "7f", ...extra }) }), tags: offer({}).tags.map((t: string[]) => (t[0] === "nswp:origin" ? ["nswp:origin", site] : t)) }, now);
    expect(folder("https://forge.bitblocks.network", { to: "dd".repeat(32), own: true })?.own).toBe(true);
    expect(folder("https://forge.bitblocks.network", { to: "dd".repeat(32) })?.own).toBeUndefined();
    expect(folder("https://forge.bitblocks.network", { own: true })?.own).toBeUndefined();
    expect(folder("https://portal.bitblocks.network", { to: "dd".repeat(32), own: true })?.own).toBeUndefined();
    // An offer that lasts more than five minutes is not one.
    expect(readOffer(offer({ tags: [["nswp:pair", TAG], ["nswp:origin", SITE], ["expiration", String(now + 3600)]] }), now)).toBeNull();
  });

  it("names BitBrowser, with the headset where it says which", () => {
    const bitBrowser = (end: string) => `Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Mobile VR BitBrowser/1.5-2026-12-28-files Wolvic/1.5-2026-12-28-files${end}`;
    expect(deviceLabel(bitBrowser(""))).toBe("BitBrowser");
    for (const headset of ["Quest 3S", "Quest 3", "Quest Pro", "Quest 2"]) expect(deviceLabel(bitBrowser(` (${headset})`))).toBe(`BitBrowser on ${headset}`);
    // A headset it doesn't know, or anything else written there, is not shown.
    for (const other of ["Quest 9", "Quest 3S; your bank", "Pico 4"]) expect(deviceLabel(bitBrowser(` (${other})`))).toBe("BitBrowser");
    // The desktop site names no headset; nor does BitBrowser on a computer.
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 BitBrowser/1.5-2026-12-28-files Wolvic/1.5-2026-12-28-files")).toBe("BitBrowser");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/162.0.0.0 Safari/537.36 BitBrowser/2.0-2027-03-01")).toBe("BitBrowser");
    // The Quest's own browser and a plain Wolvic keep their names.
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 10; Quest 3S) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/36.0.0 Chrome/132.0 VR Safari/537.36")).toBe("Meta Quest Browser");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Mobile VR Wolvic/1.8")).toBe("Wolvic");
  });

  it("names the headset's browser, and offers three numbers, the right one among them", () => {
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126 VR Safari/537.36")).toBe("Meta Quest Browser");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/126 Safari/537.36")).toBe("a browser");
    for (let i = 0; i < 50; i++) {
      const choices = numberChoices(47);
      expect(choices).toHaveLength(3);
      expect(new Set(choices).size).toBe(3);
      expect(choices).toContain(47);
      for (const n of choices) expect(n >= 10 && n <= 99).toBe(true);
    }
  });
});

describe("a take-back for one device", () => {
  it("ends that device's grant, and no other's, and is kept when records are joined", () => {
    const device = "0123456789abcdef0123456789abcdef";
    const record = takeBack(NOTHING_TAKEN_BACK, { device }, 500);
    expect(isTakenBack(record, SITE, 400, device)).toBe(true);
    expect(isTakenBack(record, SITE, 400, "fe".repeat(16))).toBe(false);
    expect(isTakenBack(record, SITE, 400)).toBe(false);
    // A grant made after it is not ended.
    expect(isTakenBack(record, SITE, 501, device)).toBe(false);
    // Written, read back and joined with an older copy: still there.
    const read = readTakenBack(JSON.parse(writeTakenBack(record)))!;
    expect(isTakenBack(mergeTakenBack(read, NOTHING_TAKEN_BACK, 600), SITE, 400, device)).toBe(true);
  });
});

describe("what a site may ask the signer about pairing", () => {
  it("is to begin one and to cancel it, by id, and nothing more is read from it", async () => {
    const { readSignerRequest, SIGNER_PROTOCOL } = await import("./policy.js");
    const say = (more: Record<string, unknown>) => readSignerRequest({ nswp: SIGNER_PROTOCOL, v: 1, id: "p1", ...more });
    expect(say({ t: "pair" })).toEqual({ t: "pair", id: "p1" });
    // A site can't name the code, the relays or the device: the signer makes and reads those itself.
    expect(say({ t: "pair", code: "K7QF-3MPX", relays: ["wss://x"], device: "me" })).toEqual({ t: "pair", id: "p1" });
    expect(say({ t: "pairCancel" })).toEqual({ t: "pairCancel", id: "p1" });
  });
});

describe("a headset on the phone's list of sites", () => {
  it("is kept apart from the phone's own grant for the same site, with its label, and removed alone", async () => {
    const { addAllowed, readAllowed, removeAllowed } = await import("./allowed.js");
    const pubkey = "ab".repeat(32);
    const device = "0123456789abcdef0123456789abcdef";
    const own = { site: SITE, pubkey, at: 100, until: 200, remembered: true };
    const headset = { ...own, at: 150, device, deviceLabel: "Meta Quest Browser" };
    const list = addAllowed(addAllowed([], own), headset);
    expect(list).toHaveLength(2);
    expect(readAllowed(JSON.stringify(list), 160).find((e) => e.device)).toEqual(headset);
    // A device id that isn't one is no entry; a label that isn't text is left out.
    expect(readAllowed(JSON.stringify([{ ...own, device: "nope" }]), 160)).toEqual([]);
    expect(readAllowed(JSON.stringify([{ ...headset, deviceLabel: "<b>x</b>" }]), 160)[0]?.deviceLabel).toBeUndefined();
    expect(removeAllowed(list, SITE, pubkey, device)).toEqual([own]);
    expect(removeAllowed(list, SITE, pubkey)).toEqual([headset]);
  });
});

describe("pairing, paused (the owner's \"Yes, pause it now\", 2026-11-25)", () => {
  it("is paused, and says so in words, with a code of its own", () => {
    expect(PAIRING_PAUSED).toBe(true);
    expect(PAUSED_WORDS).toBe("Signing in a device from your phone is paused while we make it safe. Sign in on the device with the sign-in window instead.");
    expect(() => pairingPaused()).toThrow(PAUSED_WORDS);
    try {
      pairingPaused();
    } catch (err) {
      expect((err as { code?: string }).code).toBe("paused");
    }
  });

  it("refuses in the worker: an in-world pairBegin before anything else is read, and pairAnswer for any offer not from BitLogin's own page", () => {
    const worker = readFileSync(new URL("../worker/cryptoWorker.ts", import.meta.url), "utf8");
    // Way 1: the phone answers only an offer naming the world's signer (from /headset/), and seals to that signer.
    const answer = worker.slice(worker.indexOf('case "pairAnswer": {'), worker.indexOf('case "handoffAccept": {'));
    // The whole account (2026-12-15) is the one other offer answered: for one of BitLogin's own pages only, refused
    // otherwise before anything is sealed.
    const paused = "if (PAIRING_PAUSED && !offer.to && !offer.account) pairingPaused();";
    expect(answer.indexOf(paused)).toBeGreaterThan(-1);
    expect(answer.indexOf(paused)).toBeLessThan(answer.indexOf("sealHandoff("));
    const address = "if (offer.account && (!offer.page || !isSignInAddress(offer.page))) {";
    expect(answer.indexOf(address)).toBeGreaterThan(-1);
    expect(answer.indexOf(address)).toBeLessThan(answer.indexOf("sealAccount("));
    expect(answer.indexOf(address)).toBeLessThan(answer.indexOf("sealHandoff("));
    expect(answer.indexOf(address)).toBeLessThan(answer.indexOf("phonePaired.numbers.get("));
    // Way 2: the headset's own key where the switch is on, else the account's, as Way 1.
    expect(answer).toContain("sealHandoff(own ?? everydayPrivateKey, offer.to ?? offer.key,");
    for (const action of ["pairBegin"]) {
      const start = worker.indexOf(`case "${action}": {`);
      expect(start, action).toBeGreaterThan(-1);
      const first = worker.slice(start, worker.indexOf("\n", worker.indexOf("\n", start) + 1));
      expect(first, action).toContain("if (PAIRING_PAUSED) pairingPaused();");
    }
  });

  it("is answered at once in the signer, before a code is made", () => {
    const signer = readFileSync(new URL("./signer.ts", import.meta.url), "utf8");
    const at = signer.indexOf('if (ask.t === "pair") {');
    expect(signer.slice(at, at + 400)).toContain('if (PAIRING_PAUSED) return say({ t: "pairing-expired", id: ask.id, why: "paused" });');
  });
});

describe("the headset page at login.bitportal.network sends the phone to bitlogin.network (2026-12-10)", () => {
  const OLD = "https://bitlogin.network";
  const NEW = "https://login.bitportal.network";
  it("sends the phone where the accounts are, and names the headset page's own address after the code", () => {
    expect(phoneAddress(NEW)).toBe(OLD);
    expect(phoneAddress(OLD)).toBe(OLD);
    expect(headsetPairUrl(OLD, "K7QF-3MPX")).toBe(`${OLD}/pair/#K7QF-3MPX`);
    expect(headsetPairUrl(NEW, "K7QF-3MPX")).toBe(`${OLD}/pair/#K7QF-3MPX@${NEW}`);
    // A local copy names its phone's address on its page; nothing else is taken.
    expect(phoneAddress("http://127.0.0.1:4000", "http://127.0.0.1:4001")).toBe("http://127.0.0.1:4001");
    expect(phoneAddress("http://127.0.0.1:4000", "https://evil.example")).toBe("http://127.0.0.1:4000");
    expect(phoneAddress(OLD, "http://127.0.0.1:4001")).toBe(OLD);
    expect(phoneAddress("https://evil.example", OLD)).toBe("https://evil.example");
  });
  it("believes a link's address only where it is one of BitLogin's headset pages this phone takes codes from", () => {
    expect(headsetPagesFor(OLD)).toEqual([OLD, NEW]);
    expect(headsetPagesFor(NEW)).toEqual([NEW]);
    expect(readPairLink(`#K7QF-3MPX@${NEW}`, OLD)).toEqual({ code: "K7QF-3MPX", page: NEW });
    expect(readPairLink("#K7QF-3MPX", OLD)).toEqual({ code: "K7QF-3MPX", page: OLD });
    expect(readPairLink(`#${encodeURIComponent(`k7qf 3mpx@${NEW}`)}`, OLD)).toEqual({ code: "K7QF-3MPX", page: NEW });
    // Named but not BitLogin's: the code still, and the phone's own address is what it names.
    expect(readPairLink("#K7QF-3MPX@https://bitlogin.network.evil.example", OLD)).toEqual({ code: "K7QF-3MPX", page: OLD });
    expect(readPairLink(`#K7QF-3MPX@${NEW}/x`, OLD)).toEqual({ code: "K7QF-3MPX", page: OLD });
    expect(readPairLink(`#K7QF-3MPX@${NEW}`, "https://bitlogin-beta.vercel.app")).toEqual({ code: "K7QF-3MPX", page: "https://bitlogin-beta.vercel.app" });
    expect(readPairLink("#%E0%A4%A", OLD)).toEqual({ code: "", page: OLD });
    expect(readPairLink("", OLD)).toEqual({ code: "", page: OLD });
    // Local copies take each other's.
    expect(readPairLink("#K7QF-3MPX@http://127.0.0.1:4000", "http://127.0.0.1:4001")).toEqual({ code: "K7QF-3MPX", page: "http://127.0.0.1:4000" });
  });
});

describe("the whole account's page, on the phone (2026-12-15)", () => {
  it("is one of BitLogin's own pages this phone takes codes from, and nothing else", () => {
    expect(accountPageOk("https://bitlogin.network", "https://bitlogin.network")).toBe(true);
    expect(accountPageOk("https://bitlogin.network", "https://login.bitportal.network")).toBe(true);
    expect(accountPageOk("https://bitlogin.network", "https://bitlogin.network.evil.example")).toBe(false);
    expect(accountPageOk("https://bitlogin.network", "https://portal.bitblocks.network")).toBe(false);
    expect(accountPageOk("https://bitlogin.network", undefined)).toBe(false);
    expect(accountPageOk("https://bitlogin.network", "https://bitlogin.network/")).toBe(false);
    // A local copy takes local addresses, for tests, and nothing from outside.
    expect(accountPageOk("http://127.0.0.1:4001", "http://127.0.0.1:4000")).toBe(true);
    expect(accountPageOk("http://127.0.0.1:4001", "https://bitlogin.network")).toBe(false);
  });
});
