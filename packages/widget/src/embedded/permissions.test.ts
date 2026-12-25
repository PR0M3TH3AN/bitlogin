import { describe, expect, it } from "vitest";
import {
  whyAppRefuses,
  APP_LIMITS,
  APP_SITE_TAG,
  describePermissions,
  limitClass,
  KNOWN_APPS,
  knownAppName,
  mayDecryptFrom,
  mayEncryptTo,
  mayHold,
  NAMED_ADDRESSES,
  nameOfAddress,
  RESERVED_KINDS,
  NEVER_FOR_APPS,
  prepareForApp,
  isLocalAddress,
  isReservedAppData,
  RESERVED_APP_DATA,
  readPeerFor,
  reservedKindsFor,
  readPeersFor,
  readPermissions,
  type AppPermissions
} from "./permissions.js";
import { knownAppsIn, vrAllowedFor } from "./vrWay.js";

const SITE = "https://app.example";
const ME = "a".repeat(64);
const SERVICE = "b".repeat(64);
const OTHER = "c".repeat(64);
const NOW = 1_800_000_000;

const set = (extra: Record<string, unknown> = {}): AppPermissions => {
  const perms = readPermissions({ name: "Example", sign: [1, 7, 27235, 30078], appData: ["example:"], proofs: ["https://api.example"], read: [30078], peers: [SERVICE], ...extra });
  if (!perms) throw new Error("fixture is not a permission set");
  return perms;
};

describe("readPermissions", () => {
  it("reads a well-formed set, tidied", () => {
    expect(readPermissions({ name: " Example\u200b ", sign: [7, 1, 1], read: [], peers: [] })).toEqual({ name: "Example", sign: [1, 7], appData: [], proofs: [], read: [], peers: [] });
  });

  it("refuses a set that names anything on the never list, whole", () => {
    for (const kind of NEVER_FOR_APPS) expect(readPermissions({ sign: [1, kind] })).toBeNull();
    // Wallet and remote-signer traffic, and room signals.
    expect(NEVER_FOR_APPS).toEqual(expect.arrayContaining([13194, 23194, 23195, 24133, 27301]));
  });

  it("refuses BitLogin's own names under application data, and any prefix that would cover them", () => {
    for (const prefix of ["bitlogin:", "bitlogin:password:v1", "bitlogin", "bit", "b", "bitlogin-drive:", "bitlogin-pay-settings:", "bitlogin-receipt:", "bitlogin-"]) {
      expect(readPermissions({ sign: [30078], appData: [prefix] }), prefix).toBeNull();
    }
    expect(readPermissions({ sign: [30078], appData: ["bitroad:"] })).not.toBeNull();
  });

  it("refuses a world owner's guest and block lists as application data, and any prefix that covers them", () => {
    for (const prefix of ["nswp:governance:", "nswp:governance:user-allow:", "nswp:", "nswp"]) {
      expect(readPermissions({ sign: [30078], read: [30078], appData: [prefix] }), prefix).toBeNull();
    }
  });

  it("grants only a name a site could call its own: eight characters or more, ending in / or :", () => {
    for (const prefix of ["*", "b", "myapp", "my-app-notes", "abc:", "ab/c/"]) expect(readPermissions({ sign: [30078], appData: [prefix] }), prefix).toBeNull();
    for (const prefix of ["bitroad:", "example:", "bitportal/", "nswp-agents/poc/"]) expect(readPermissions({ sign: [30078], appData: [prefix] }), prefix).not.toBeNull();
  });

  it("refuses any name for reading or writing: a set asking for \"*\" is refused whole", () => {
    expect(readPermissions({ sign: [30078], appData: ["*"] })).toBeNull();
    expect(readPermissions({ read: [30078], appData: ["*"] })).toBeNull();
    expect(readPermissions({ sign: [30078], read: [30078], appData: ["myapp:", "*"] })).toBeNull();
  });

  it("refuses anything malformed rather than approving part of it", () => {
    const bad: unknown[] = [
      null,
      [],
      "sign",
      { sign: "1" },
      { sign: [1.5] },
      { sign: [-1] },
      { sign: [70000] },
      { sign: [] },
      { sign: [1], appData: ["x:"] }, // prefixes without the kind
      { sign: [30078] }, // the kind without a prefix
      { sign: [30078], appData: [""] },
      { sign: [30078], appData: ["two\nlines"] },
      { sign: [1], proofs: ["https://api.example"] }, // origins without a web proof
      { sign: [27235], proofs: ["http://api.example"] },
      { sign: [27235], proofs: ["https://api.example/path"] },
      { sign: [27235], proofs: ["not a url"] },
      { sign: [1], peers: ["short"] },
      { sign: [1], peers: [ME.toUpperCase()] },
      { sign: Array.from({ length: 65 }, (_, i) => i + 100) },
      { sign: [27235], proofs: Array.from({ length: 9 }, (_, i) => `https://h${i}.example`) }
    ];
    for (const input of bad) expect(readPermissions(input), JSON.stringify(input)).toBeNull();
  });
});

describe("whyAppRefuses (errors with context, the person's words only)", () => {
  const perms = set();
  const proof = (u: string) => ({ kind: 27235, content: "", tags: [["u", u], ["method", "POST"]], created_at: NOW });
  it("names the kind the site didn't ask to sign", () => {
    expect(whyAppRefuses(set({ sign: [1], proofs: [] }), proof("https://api.example/x"), SITE)).toBe("It didn't ask, when you allowed it, to sign kind 27235 (a proof for a web request).");
    expect(whyAppRefuses(perms, { kind: 4, content: "", tags: [] }, SITE)).toBe("It didn't ask, when you allowed it, to sign kind 4.");
  });
  it("names the address a proof was for, where the site didn't ask for it (2026-12-17's failure)", () => {
    expect(whyAppRefuses(perms, proof("https://api.bitunlock.network/v1/quotes"), SITE)).toBe("It didn't ask, when you allowed it, to sign requests for api.bitunlock.network.");
    // One it asked for, or its own: not that reason.
    expect(whyAppRefuses(perms, proof("https://api.example/x"), SITE)).toBe("What it asked to sign doesn't fit what you allowed it.");
    expect(whyAppRefuses(perms, proof(`${SITE}/x`), SITE)).toBe("What it asked to sign doesn't fit what you allowed it.");
  });
  it("says something plain for anything else", () => {
    expect(whyAppRefuses(perms, "nope", SITE)).toBe("It asked to sign something that isn't a Nostr event.");
  });
});

describe("prepareForApp", () => {
  const perms = set();

  it("signs an approved kind, marked with the site that asked", () => {
    const out = prepareForApp(perms, { kind: 1, content: "hello", tags: [["t", "x"], [APP_SITE_TAG, "https://evil.example"], ["nswp:world", "https://evil.example"]] }, SITE, NOW);
    expect(out).toEqual({ kind: 1, created_at: NOW, content: "hello", tags: [["t", "x"], [APP_SITE_TAG, SITE]] });
  });

  it("refuses a kind that was not approved, and a never kind even if a set somehow held one", () => {
    expect(prepareForApp(perms, { kind: 0, content: "{}", tags: [] }, SITE, NOW)).toBeNull();
    const forged = { ...perms, sign: [...perms.sign, 24133, 27302] };
    expect(prepareForApp(forged, { kind: 24133, content: "", tags: [] }, SITE, NOW)).toBeNull();
    expect(prepareForApp(forged, { kind: 27302, content: "", tags: [] }, SITE, NOW)).toBeNull();
  });

  it("holds application data to the approved prefixes, and never to BitLogin's", () => {
    const data = (d: string, p = perms) => prepareForApp(p, { kind: 30078, content: "x", tags: [["d", d]] }, SITE, NOW);
    expect(data("example:settings")).not.toBeNull();
    expect(data("other:settings")).toBeNull();
    expect(prepareForApp(perms, { kind: 30078, content: "x", tags: [] }, SITE, NOW)).toBeNull();
    expect(data("bitlogin:password:v1")).toBeNull();
    expect(data("bitlogin:recovery:v1")).toBeNull();
    // Every "d" the note carries is held to the rule, not only the first.
    expect(prepareForApp(perms, { kind: 30078, content: "x", tags: [["d", "example:a"], ["d", "bitlogin-drive:x"]] }, SITE, NOW)).toBeNull();
  });

  describe("what BitLogin keeps for the person is never written or opened for a site, whatever it was allowed", () => {
    // Sets as they could have been kept on a device before the names were tightened: not read again here, so
    // they hold exactly what was approved then. The rule is on each note.
    const kept = (appData: string[]): AppPermissions => ({ sign: [5, 30078], appData, proofs: [], read: [30078], peers: [] });
    const anyName = kept(["*"]);
    const driveName = kept(["bitlogin-drive:"]);
    const governance = kept(["nswp:"]);
    const note = (perms: AppPermissions, d: string) => prepareForApp(perms, { kind: 30078, content: "sealed", tags: [["d", d]] }, SITE, NOW);
    const theirs = (d: string) => ({ kind: 30078, pubkey: ME, tags: [["d", d]] });

    it("a site granted any name can't read the folders' note or replace the payment settings", () => {
      expect(readPeerFor(anyName, ME, theirs("bitlogin-drive:0123456789abcdef"))).toBeNull();
      expect(readPeersFor(anyName, ME, theirs("bitlogin-drive:0123456789abcdef"))).toEqual([]);
      expect(note(anyName, "bitlogin-pay-settings")).toBeNull();
      expect(note(anyName, "bitlogin-receipt:abc")).toBeNull();
      // Nor have them deleted by their address.
      expect(prepareForApp(anyName, { kind: 5, content: "", tags: [["a", `30078:${ME}:bitlogin-drive:0123456789abcdef`]] }, SITE, NOW)).toBeNull();
      // And a kept "*" no longer opens or writes anything at all.
      expect(note(anyName, "someone-else:notes")).toBeNull();
      expect(readPeerFor(anyName, ME, theirs("someone-else:notes"))).toBeNull();
    });

    it("a site granted bitlogin-drive: can't read the folders' note or replace the payment settings", () => {
      expect(readPeerFor(driveName, ME, theirs("bitlogin-drive:0123456789abcdef"))).toBeNull();
      expect(note(driveName, "bitlogin-drive:0123456789abcdef")).toBeNull();
      expect(note(driveName, "bitlogin-pay-settings")).toBeNull();
    });

    it("a world owner's guest list can't be rewritten or opened for a site", () => {
      const list = "nswp:governance:user-allow:v1:37300:" + ME + ":world";
      expect(note(governance, list)).toBeNull();
      expect(note(anyName, list)).toBeNull();
      expect(readPeerFor(governance, ME, theirs(list))).toBeNull();
      expect(prepareForApp(governance, { kind: 5, content: "", tags: [["a", `30078:${ME}:${list}`]] }, SITE, NOW)).toBeNull();
    });

    it("names what is reserved, and only that", () => {
      expect(RESERVED_APP_DATA).toEqual(expect.arrayContaining(["bitlogin", "nswp:governance:"]));
      for (const d of ["bitlogin:lock:v1", "bitlogin:taken-back:v1", "bitlogin-drive:x", "bitlogin-receipt:x", "bitlogin-pay-settings", "nswp:governance:block:v1:x"]) expect(isReservedAppData(d), d).toBe(true);
      for (const d of ["nswp-agents/poc/1", "bitportal/x", "example:settings"]) expect(isReservedAppData(d), d).toBe(false);
    });
  });

  it("keeps BitPortal's own data name for BitPortal: no other site may ask for it, or have it written or opened", () => {
    const portal = "https://portal.bitblocks.network";
    const asks = readPermissions({ sign: [30078], read: [30078], appData: ["bitportal/"] })!;
    expect(mayHold(portal, asks)).toBe(true);
    // The same at BitPortal's new address (2026-12-04/05), and its name and reserved kinds with it.
    for (const at of ["https://bitportal.network", "https://www.bitportal.network"]) {
      expect(mayHold(at, asks), at).toBe(true);
      expect(knownAppName(at)).toBe("BitPortal");
      expect(mayHold(at, readPermissions({ sign: [27300, 27302, 27303] })!), at).toBe(true);
    }
    expect(mayHold("https://grove.bitportal.network", asks)).toBe(false);
    expect(mayHold(SITE, asks)).toBe(false);
    // Nor a name inside it, nor one covering it.
    expect(mayHold(SITE, readPermissions({ sign: [30078], appData: ["bitportal/settings/"] })!)).toBe(false);
    expect(mayHold(SITE, readPermissions({ sign: [30078], appData: ["bitportal/x:"] })!)).toBe(false);
    // A set kept from before, held by another site: nothing under the name is signed for it.
    expect(prepareForApp(asks, { kind: 30078, content: "x", tags: [["d", "bitportal/settings"]] }, SITE, NOW)).toBeNull();
    expect(prepareForApp(asks, { kind: 30078, content: "x", tags: [["d", "bitportal/settings"]] }, portal, NOW)).not.toBeNull();
  });

  it("takes the agents playground's request as it is, and holds it to its own name", () => {
    const playground = readPermissions({ sign: [30078], appData: ["nswp-agents/poc/"], read: [30078] });
    expect(playground).toEqual({ sign: [30078], appData: ["nswp-agents/poc/"], proofs: [], read: [30078], peers: [] });
    const at = "http://127.0.0.1:4318";
    const saved = prepareForApp(playground!, { kind: 30078, content: "sealed", tags: [["d", "nswp-agents/poc/ada"]] }, at, NOW);
    expect(saved?.tags).toEqual([["d", "nswp-agents/poc/ada"], [APP_SITE_TAG, at]]);
    expect(prepareForApp(playground!, { kind: 30078, content: "sealed", tags: [["d", "nswp-agents/poc/ada/history"]] }, at, NOW)).not.toBeNull();
    // Read back: its own notes, sealed to the person's own key; and nothing outside its name.
    expect(readPeersFor(playground!, ME, { kind: 30078, pubkey: ME, tags: [["d", "nswp-agents/poc/ada"]] })).toEqual([ME]);
    expect(readPeersFor(playground!, ME, { kind: 30078, pubkey: ME, tags: [["d", "nswp-agents/other"]] })).toEqual([]);
    expect(describePermissions(playground!, at)).toEqual({ ordinary: ["save its own data (nswp-agents/poc/)", "read its own saved data (nswp-agents/poc/)"], sensitive: [] });
  });

  it("binds a web-request proof to the asking site or an origin the user was shown", () => {
    const proof = (...urls: string[]) => prepareForApp(perms, { kind: 27235, content: "", tags: [...urls.map((u) => ["u", u]), ["method", "GET"]] }, SITE, NOW);
    expect(proof(`${SITE}/v1/me`)).not.toBeNull();
    expect(proof("https://api.example/v1/orders")).not.toBeNull();
    // The attack this exists for: a proof that would work at someone else's server.
    expect(proof("https://api.bitunlock.network/v1/orders")).toBeNull();
    expect(proof(`${SITE}/v1/me`, "https://bank.example/transfer")).toBeNull();
    expect(proof()).toBeNull();
    expect(proof("not a url")).toBeNull();
    // A look-alike host is another origin.
    expect(proof("https://api.example.evil.test/x")).toBeNull();
  });

  it("keeps a seal free of tags and of the mark", () => {
    const seals = set({ sign: [13], appData: [], proofs: [], read: [] });
    expect(prepareForApp(seals, { kind: 13, content: "ciphertext", tags: [] }, SITE, NOW)).toEqual({ kind: 13, created_at: NOW, content: "ciphertext", tags: [] });
    expect(prepareForApp(seals, { kind: 13, content: "ciphertext", tags: [["p", OTHER]] }, SITE, NOW)).toBeNull();
  });

  it("takes the site's time only when it is close to the signer's own", () => {
    const at = (created_at: unknown) => prepareForApp(perms, { kind: 1, content: "", tags: [], created_at }, SITE, NOW)?.created_at;
    expect(at(NOW + 5)).toBe(NOW + 5);
    expect(at(NOW - 600)).toBe(NOW - 600);
    expect(at(NOW + 601)).toBe(NOW);
    expect(at(0)).toBe(NOW);
    expect(at("soon")).toBe(NOW);
  });

  it("refuses what is too large or not an event", () => {
    expect(prepareForApp(perms, { kind: 1, content: "x".repeat(100_001), tags: [] }, SITE, NOW)).toBeNull();
    expect(prepareForApp(perms, { kind: 1, content: "", tags: Array.from({ length: 2501 }, () => ["t", "x"]) }, SITE, NOW)).toBeNull();
    expect(prepareForApp(perms, { kind: 1, content: "", tags: [["t", 5]] }, SITE, NOW)).toBeNull();
    expect(prepareForApp(perms, { kind: 1, content: 5, tags: [] }, SITE, NOW)).toBeNull();
    expect(prepareForApp(perms, null, SITE, NOW)).toBeNull();
    expect(prepareForApp(perms, { kind: 1, content: "", tags: [] }, "not an origin", NOW)).toBeNull();
  });
});

describe("kinds reserved to a named address", () => {
  const PORTAL = "https://portal.bitblocks.network";
  const passes = readPermissions({ sign: [27300, 27302, 27303] })!;

  it("lets only the named address hold a set with a reserved kind", () => {
    expect(RESERVED_KINDS).toEqual([27300, 27302, 27303]);
    expect(mayHold(PORTAL, passes)).toBe(true);
    // Anyone else: not at all, whatever they declare and whatever a user would press.
    for (const site of [SITE, "https://portal.bitblocks.network.evil.example", "http://portal.bitblocks.network", "https://bitvid.network", ""]) {
      expect(mayHold(site, passes), site).toBe(false);
    }
    // A set with no reserved kind is anyone's to ask for.
    expect(mayHold(SITE, set())).toBe(true);
  });

  it("signs a reserved kind only for the address it is reserved to, even from a set that names it", () => {
    const grant = { kind: 27302, content: "", tags: [] };
    expect(prepareForApp(passes, grant, PORTAL, NOW)).not.toBeNull();
    expect(prepareForApp(passes, grant, SITE, NOW)).toBeNull();
    expect(prepareForApp(passes, grant, "https://bitvid.network", NOW)).toBeNull();
  });

  it("knows an application by its address, never by what it calls itself", () => {
    expect(knownAppName("https://bitvid.network")).toBe("Bitvid");
    expect(knownAppName(PORTAL)).toBe("BitPortal");
    expect(knownAppName("https://bitvid.network.evil.example")).toBeNull();
    expect(knownAppName("http://bitvid.network")).toBeNull();
    // A name on Object.prototype is not an application.
    expect(knownAppName("constructor")).toBeNull();
    expect(knownAppName("__proto__")).toBeNull();
    // Only BitPortal's addresses have anything reserved to them: its old one and its new ones (2026-12-04/05).
    expect(Object.entries(KNOWN_APPS).filter(([, app]) => app.reserved?.length).map(([site]) => site)).toEqual([PORTAL, "https://bitportal.network", "https://www.bitportal.network"]);
    expect(new Set(Object.entries(KNOWN_APPS).filter(([, app]) => app.reserved?.length).map(([, app]) => app.name))).toEqual(new Set(["BitPortal"]));
    for (const site of Object.keys(KNOWN_APPS)) expect(site, site).toMatch(/^https:\/\/[a-z0-9.-]+$/u);
  });

  it("knows some addresses by name alone, and lets them do nothing more for it", () => {
    expect(nameOfAddress("https://pulse.bitblocks.network")).toBe("BitPulse");
    expect(nameOfAddress("https://www.combatrig.net")).toBe("COMBATRIG");
    expect(nameOfAddress(PORTAL)).toBe("BitPortal");
    // Not a look-alike, not the family's other sites, and nothing on Object.prototype.
    for (const not of ["https://pulse.bitblocks.network.evil.example", "http://pulse.bitblocks.network", "https://other.bitblocks.network", "https://bitblocks.network", "https://combatrig.net", "constructor", "__proto__"]) expect(nameOfAddress(not), not).toBeNull();
    for (const site of Object.keys(NAMED_ADDRESSES)) {
      expect(site, site).toMatch(/^https:\/\/[a-z0-9.-]+$/u);
      expect(knownAppName(site), `${site} is an application BitLogin trusts with more`).toBeNull();
      expect(vrAllowedFor(site, undefined), `${site} alone is offered BitLogin inside VR`).toBe(false);
      for (const kind of RESERVED_KINDS) expect(mayHold(site, { ...passes, sign: [kind] }), `${site}: ${kind}`).toBe(false);
    }
    // What the phone says of the applications in a family names the ones it can matter for, as before.
    expect(knownAppsIn("https://*.bitblocks.network")).toEqual(["BitPortal", "Tessera"]);
  });

  it("says in the window what a pass or a grant is, with the sensitive ones", () => {
    expect(describePermissions(passes, PORTAL).sensitive).toEqual([
      "give worlds a pass that says who you are",
      "let a world open a terminal on a computer of yours",
      "give a world access you have granted it"
    ]);
  });
});

describe("encrypting and reading", () => {
  const perms = set({ read: [30078, 1573] });

  it("encrypts to the user's own key or one they were shown, and decrypts raw only against the latter", () => {
    expect(mayEncryptTo(perms, ME, ME)).toBe(true);
    expect(mayEncryptTo(perms, ME, SERVICE)).toBe(true);
    expect(mayEncryptTo(perms, ME, OTHER)).toBe(false);
    expect(mayDecryptFrom(perms, ME, SERVICE)).toBe(true);
    // Raw decrypting against the user's own key would read everything they ever encrypted to themselves.
    expect(mayDecryptFrom(perms, ME, ME)).toBe(false);
    expect(mayDecryptFrom(readPermissions({ peers: [ME, SERVICE] })!, ME, ME)).toBe(false);
    expect(mayDecryptFrom(perms, ME, OTHER)).toBe(false);
    expect(mayDecryptFrom(perms, ME, 5)).toBe(false);
  });

  it("reads only the kinds approved, against the right key", () => {
    // Someone else's event: against its author.
    expect(readPeerFor(perms, ME, { kind: 1573, pubkey: OTHER, tags: [["p", ME]] })).toBe(OTHER);
    // The user's own, addressed to someone: against that someone. Addressed to nobody: against themselves.
    expect(readPeerFor(perms, ME, { kind: 1573, pubkey: ME, tags: [["p", OTHER]] })).toBe(OTHER);
    expect(readPeerFor(perms, ME, { kind: 30078, pubkey: ME, tags: [["d", "example:draft:1"]] })).toBe(ME);
  });

  it("tries the user's own key too, for a note of their own that names somebody", () => {
    // A note an application saved for the user alone is sealed to their own key, whatever tags it carries.
    expect(readPeersFor(perms, ME, { kind: 30078, pubkey: ME, tags: [["d", "example:settings"], ["p", OTHER]] })).toEqual([OTHER, ME]);
    expect(readPeersFor(perms, ME, { kind: 30078, pubkey: ME, tags: [["d", "example:settings"]] })).toEqual([ME]);
    // Never for somebody else's event, and never for one the set may not read at all.
    expect(readPeersFor(perms, ME, { kind: 1573, pubkey: OTHER, tags: [["p", ME]] })).toEqual([OTHER]);
    expect(readPeersFor(perms, ME, { kind: 7375, pubkey: ME, tags: [["p", OTHER]] })).toEqual([]);
    expect(readPeersFor(perms, ME, { kind: 30078, pubkey: ME, tags: [["d", "adzap:draft:1"], ["p", OTHER]] })).toEqual([]);
  });

  it("approval to read one kind is not approval to read another", () => {
    // The user's Cashu tokens, and their private messages, are other kinds.
    expect(readPeerFor(perms, ME, { kind: 7375, pubkey: ME, tags: [] })).toBeNull();
    expect(readPeerFor(perms, ME, { kind: 1059, pubkey: OTHER, tags: [["p", ME]] })).toBeNull();
    expect(readPeerFor(perms, ME, { kind: 4, pubkey: OTHER, tags: [["p", ME]] })).toBeNull();
    // Nor another application's data of the same kind.
    expect(readPeerFor(perms, ME, { kind: 30078, pubkey: ME, tags: [["d", "adzap:draft:1"]] })).toBeNull();
    expect(readPeerFor(perms, ME, { kind: 30078, pubkey: ME, tags: [["d", "bitlogin:anything"]] })).toBeNull();
    expect(readPeerFor(perms, ME, { kind: 30078, pubkey: "nope", tags: [] })).toBeNull();
  });
});

describe("a world grant keeps the world it is for (NSWP kind 27303)", () => {
  const PORTAL = "https://portal.bitblocks.network";
  const portal = readPermissions({ name: "BitPortal", sign: [1, 27300, 27302, 27303] })!;
  const grant = (world: string[][]) => ({ kind: 27303, content: "", tags: [["nswp:session", OTHER], ["nswp:bridge", ME], ...world, ["expiration", "1794003600"]] });

  it("is signed with its one nswp:world, which is the grant's subject and not the signer's mark", () => {
    const out = prepareForApp(portal, grant([["nswp:world", "https://garden.example"]]), PORTAL, NOW);
    expect(out!.tags).toEqual([["nswp:session", OTHER], ["nswp:bridge", ME], ["nswp:world", "https://garden.example"], ["expiration", "1794003600"], [APP_SITE_TAG, PORTAL]]);
    // Prepared again, as the worker does, it is the same.
    expect(prepareForApp(portal, out, PORTAL, NOW)!.tags).toEqual(out!.tags);
  });

  it("is refused whole where that tag is not exactly one origin", () => {
    for (const world of [
      [["nswp:world", "https://a.example"], ["nswp:world", "https://b.example"]],
      [["nswp:world", "https://a.example/path"]],
      [["nswp:world", "https://a.example", "extra"]],
      [["nswp:world", "not an address"]],
      [["nswp:world"]]
    ]) {
      expect(prepareForApp(portal, grant(world), PORTAL, NOW), JSON.stringify(world)).toBeNull();
    }
  });

  it("is still the signer's to write in every other kind, and the grant only at the address it is reserved to", () => {
    for (const kind of [1, 27300, 27302]) {
      const out = prepareForApp(portal, { kind, content: "", tags: [["nswp:world", "https://evil.example"]] }, PORTAL, NOW);
      expect(out!.tags, String(kind)).toEqual([[APP_SITE_TAG, PORTAL]]);
    }
    expect(prepareForApp(portal, grant([["nswp:world", "https://garden.example"]]), SITE, NOW)).toBeNull();
    // The signer's own mark can never be written by the application, in a grant or anywhere.
    const marked = prepareForApp(portal, { ...grant([["nswp:world", "https://garden.example"]]), tags: [...grant([["nswp:world", "https://garden.example"]]).tags, [APP_SITE_TAG, "https://evil.example"]] }, PORTAL, NOW);
    expect(marked!.tags.filter((t) => t[0] === APP_SITE_TAG)).toEqual([[APP_SITE_TAG, PORTAL]]);
  });
});

describe("reserved kinds at a local address (a developer's own copy of BitLogin)", () => {
  const REAL = "https://bitlogin.network";
  const LOCAL_SIGNIN = "https://192.168.68.84:4311";
  const LOCAL_SITE = "https://192.168.68.84:4300";

  it("knows this machine and this network from the internet, whatever a name is made to look like", () => {
    for (const local of ["http://localhost:4300", "https://app.localhost", "http://127.0.0.1:8080", "http://127.9.9.9", "http://[::1]:4300", "https://10.0.0.5", "https://172.16.0.1", "https://172.31.255.255", LOCAL_SITE]) {
      expect(isLocalAddress(local), local).toBe(true);
    }
    for (const not of [
      "https://portal.bitblocks.network",
      "https://192.168.68.84.evil.example",
      "https://127.0.0.1.nip.io",
      "https://localhost.evil.example",
      "https://notlocalhost",
      "https://172.15.0.1",
      "https://172.32.0.1",
      "https://11.0.0.1",
      "https://192.169.0.1",
      "https://999.1.1.1",
      "ftp://localhost",
      "localhost",
      "",
      null,
      7
    ]) {
      expect(isLocalAddress(not), String(not)).toBe(false);
    }
  });

  it("at BitLogin's real address they are the named site's and nobody else's, local or not", () => {
    expect(reservedKindsFor("https://portal.bitblocks.network", REAL)).toEqual([27300, 27302, 27303]);
    expect(reservedKindsFor(LOCAL_SITE, REAL)).toEqual([]);
    expect(reservedKindsFor("http://localhost:4300", REAL)).toEqual([]);
    expect(reservedKindsFor("https://evil.example", REAL)).toEqual([]);
    // With no address at all (a test, a script): the same.
    expect(reservedKindsFor(LOCAL_SITE, "")).toEqual([]);
  });

  it("at a local copy, a local site may hold them, and a site on the internet still may not", () => {
    expect(reservedKindsFor(LOCAL_SITE, LOCAL_SIGNIN)).toEqual([27300, 27302, 27303]);
    expect(reservedKindsFor("http://localhost:4300", "http://localhost:4311")).toEqual([27300, 27302, 27303]);
    expect(reservedKindsFor("https://evil.example", LOCAL_SIGNIN)).toEqual([]);
    expect(reservedKindsFor("https://192.168.68.84.evil.example", LOCAL_SIGNIN)).toEqual([]);
    // A named site keeps exactly what it was given, wherever BitLogin runs.
    expect(reservedKindsFor("https://bitvid.network", LOCAL_SIGNIN)).toEqual([]);
  });

  it("where this code runs with no address of its own, as here, nothing local is assumed", () => {
    const set = readPermissions({ name: "Local", sign: [1, 27300] })!;
    expect(mayHold(LOCAL_SITE, set)).toBe(false);
    expect(prepareForApp(set, { kind: 27300, content: "", tags: [] }, LOCAL_SITE, NOW)).toBeNull();
  });
});

describe("limits", () => {
  it("counts what applications sign on timers apart from what the world sees", () => {
    expect(limitClass(27235)).toBe("quiet");
    expect(limitClass(24242)).toBe("quiet");
    expect(limitClass(30310)).toBe("quiet");
    expect(limitClass(1)).toBe("public");
    expect(limitClass(0)).toBe("sensitive");
    // A pass, a terminal on the user's computer, and access granted to a world: counted as the window warns of them.
    for (const kind of [27300, 27302, 27303]) expect(limitClass(kind), String(kind)).toBe("sensitive");
    expect(limitClass(5)).toBe("sensitive");
    expect(limitClass(10002)).toBe("sensitive");
    // Sized to what the applications do today: about eighty proofs a minute, a hundred entries at once.
    expect(APP_LIMITS.quiet.burst).toBeGreaterThanOrEqual(120);
    expect(APP_LIMITS.sensitive.burst).toBeLessThan(APP_LIMITS.public.burst);
  });
});

describe("describePermissions", () => {
  it("has plain words for everything BitPortal asks at home, and warns only about what deserves it", () => {
    // BitPortal's whole set, everything it asks on first use included (its src/shared/session.ts, 2026-11-20).
    const words = describePermissions(readPermissions({ name: "BitPortal", sign: [1, 3, 13, 10050, 27300, 27302, 27303, 30004, 30078, 37300, 37305, 37308], appData: ["bitportal/"], read: [30078, 13, 1059] })!, "https://portal.bitblocks.network");
    expect(JSON.stringify(words)).not.toMatch(/no words for|own kind of data|kind \d/u);
    expect(words.ordinary).toContain("change what is in your bag: the items you carry between worlds");
    // A bag is public, like a rating: it is not put under the warning.
    expect(words.sensitive.join(" ")).not.toContain("bag");
    expect(words.sensitive).toContain("read your private messages");
  });

  it("has words for a score and an achievement, should an application ask to sign them", () => {
    const words = describePermissions(set({ sign: [1, 37306, 37307], appData: [], proofs: [], read: [], peers: [] }), SITE);
    expect(words.ordinary).toEqual(expect.arrayContaining(["post your scores on worlds' boards", "show which achievements you hold in worlds"]));
    expect(JSON.stringify(words)).not.toMatch(/own kind of data/u);
  });

  it("has words for a rating of a world, as an ordinary thing to sign", () => {
    const words = describePermissions(set({ sign: [1, 37305], appData: [], proofs: [], read: [], peers: [] }), SITE);
    expect(words.ordinary).toContain("rate worlds, from one to five stars");
    expect(JSON.stringify(words)).not.toContain("no words for");
    expect(words.sensitive).toEqual([]);
  });

  it("puts a set into words, the ones that deserve a second look apart", () => {
    const words = describePermissions(set({ sign: [0, 1, 5, 7, 24242, 27235, 30078, 30310, 9999], read: [30078, 1059, 7374, 7375] }), SITE);
    expect(words.ordinary).toEqual([
      "prove who you are to app.example, api.example",
      "post notes",
      "post reactions",
      "save its own data (example:)",
      "save its own kind of data (kind 30310)",
      "sign kinds BitLogin has no words for: 9999",
      "read its own saved data (example:)",
      "exchange encrypted messages with one service it names (bbbbbbbb…)"
    ]);
    expect(words.sensitive).toEqual([
      "change your profile",
      "delete what you have posted, which can include records BitLogin keeps for you on relays",
      "upload, list and delete your files at file hosts",
      "read your private messages",
      "read the invoices you add sats with, and collect those sats",
      "read the money in your Cashu wallet"
    ]);
  });

  it("names what it may save and read, in its own words", () => {
    const words = describePermissions(set(), SITE);
    expect(words.ordinary).toEqual(expect.arrayContaining(["save its own data (example:)", "read its own saved data (example:)"]));
  });

  it("never shows a site's own text beyond its cleaned name and prefixes", () => {
    const perms = readPermissions({ name: "<b>Bank</b>\u202e", sign: [1] });
    expect(perms?.name).toBe("<b>Bank</b>");
    // Markup is the page's to escape; what matters here is that nothing invisible or multi-line survives.
    expect(describePermissions(perms!, SITE).ordinary).toEqual(["post notes"]);
  });
});

describe("where buying is open (docs/paying.md PY11)", () => {
  it("is every address BitLogin signs in at, and a local copy, and nowhere else", async () => {
    const { BUYING_OPEN_AT, buyingOpenAt } = await import("./permissions.js");
    expect(BUYING_OPEN_AT).toEqual(["https://bitlogin.network", "https://bitlogin-beta.vercel.app", "https://login.bitportal.network"]);
    expect(buyingOpenAt("https://bitlogin-beta.vercel.app")).toBe(true);
    expect(buyingOpenAt("http://localhost:5173")).toBe(true);
    expect(buyingOpenAt("https://bitlogin.network")).toBe(true);
    expect(buyingOpenAt("https://login.bitportal.network")).toBe(true);
    // Only the exact addresses: a look-alike, another scheme or another port is not one of them.
    expect(buyingOpenAt("https://bitlogin.network.evil.example")).toBe(false);
    expect(buyingOpenAt("http://bitlogin.network")).toBe(false);
    expect(buyingOpenAt("https://bitlogin.network:8443")).toBe(false);
    expect(buyingOpenAt("https://evil.example")).toBe(false);
    expect(buyingOpenAt(undefined)).toBe(false);
  });
});

describe("signing in to relays for an application (NIP-42, kind 22242; BitPortal's Agents panel, 2026-12-15)", () => {
  // The owner, through the orchestrator: "Yes please cover as much as possible". BitPortal names 22242 in its set, so
  // its Agents panel can answer relays that ask it to sign in. A set that names it is signed for, as any kind in it;
  // a site with no set never is (policy.ts NEVER_KINDS).
  const withAuth = readPermissions({ sign: [1, 22242] })!;

  it("is a kind an application may ask for, shown with the kinds that deserve a second look", () => {
    expect(withAuth).not.toBeNull();
    expect(NEVER_FOR_APPS).not.toContain(22242);
    expect(mayHold("https://bitportal.network", withAuth)).toBe(true);
    expect(describePermissions(withAuth, SITE).sensitive.join(" ")).toContain("sign in to relays as you");
    // Answered on timers, as relays ask: counted with the quiet ones.
    expect(limitClass(22242)).toBe("quiet");
  });

  it("is signed with exactly the relay's tags and the site's mark, and never without the set", () => {
    const auth = { kind: 22242, content: "", tags: [["relay", "wss://relay.example"], ["challenge", "abc123"]] };
    expect(prepareForApp(withAuth, auth, SITE, NOW)).toEqual({ kind: 22242, created_at: NOW, content: "", tags: [["relay", "wss://relay.example"], ["challenge", "abc123"], [APP_SITE_TAG, SITE]] });
    expect(prepareForApp(readPermissions({ sign: [1] })!, auth, SITE, NOW)).toBeNull();
  });
});
