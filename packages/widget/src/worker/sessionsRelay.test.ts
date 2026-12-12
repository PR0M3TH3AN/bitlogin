import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { computeEventId, verifyNostrEvent, type NostrEvent, type NostrFilter, type RelayPublishOutcome } from "@bitlogin/core/nostr";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { readSignerRequest } from "../embedded/policy.js";
import {
  buildRelayAuth,
  cleanChallenge,
  cleanSessionsRelay,
  KnownSessions,
  loadSessionsRelay,
  openFromSession,
  saveSessionsRelay,
  sealToSession,
  SESSIONS_RELAY_D,
  sessionsRelaySite,
  type SessionsRelayRelays
} from "./sessionsRelay.js";

const RELAY = "wss://192.168.1.20:5173/sessions-relay";

/** A message as a session (or anyone) writes it to `to`, sealed and wrapped as NIP-17 asks. */
function wrapFrom(writer: NostrSigner, to: string, content: string, tags: string[][] = [], at = 1_765_000_000): NostrEvent {
  const written = { kind: 14, pubkey: writer.getPublicKey(), created_at: at, tags: [["p", to], ...tags], content };
  const rumor = { ...written, id: computeEventId(written) };
  const seal = writer.signEvent({ kind: 13, created_at: at, tags: [], content: writer.nip44Encrypt(to, JSON.stringify(rumor)) });
  const once = new NostrSigner(generatePrivateKey());
  return once.signEvent({ kind: 1059, created_at: at, tags: [["p", to]], content: once.nip44Encrypt(to, JSON.stringify(seal)) });
}
const announce = (session: NostrSigner, owner: string) => wrapFrom(session, owner, 'Session "web" started in ~/x on main.', [["subject", "web"], ["nswp-session", "start", "web", "~/x", "main"]]);

describe("your sessions relay's address (docs/sessions-relay.md R1)", () => {
  it("takes a wss relay on the person's own network, in one form", () => {
    expect(cleanSessionsRelay(RELAY)).toBe(RELAY);
    expect(cleanSessionsRelay("WSS://192.168.1.20:5173/sessions-relay/")).toBe(RELAY);
    expect(cleanSessionsRelay("wss://laptop.local/sessions-relay")).toBe("wss://laptop.local/sessions-relay");
    expect(cleanSessionsRelay("wss://box.home.arpa:443/r")).toBe("wss://box.home.arpa/r");
    expect(cleanSessionsRelay("wss://10.0.0.5:8443")).toBe("wss://10.0.0.5:8443");
    expect(cleanSessionsRelay("wss://localhost:4374")).toBe("wss://localhost:4374");
  });

  it("refuses a public host, any scheme but wss, a user and password, a query, a fragment, or anything not an address", () => {
    for (const bad of ["wss://relay.damus.io", "wss://8.8.8.8/r", "wss://172.32.0.1/r", "http://192.168.1.20:4374", "https://192.168.1.20:5173", "wss://u:p@192.168.1.20/r", "wss://192.168.1.20/r?x=1", "wss://192.168.1.20/r#x", "wss://evil.local.example.com/r", "", 5, null])
      expect(cleanSessionsRelay(bad), String(bad)).toBe("");
  });

  it("names the one site that may use it: https, the relay's own host and port", () => {
    expect(sessionsRelaySite(RELAY)).toBe("https://192.168.1.20:5173");
    expect(sessionsRelaySite("wss://laptop.local/sessions-relay")).toBe("https://laptop.local");
    expect(sessionsRelaySite("wss://relay.damus.io")).toBe("");
  });
});

describe("the relay's sign-in, built whole (R3)", () => {
  it("is kind 22242 with exactly the relay held and the challenge, no words, the signer's own time", () => {
    const auth = buildRelayAuth(RELAY, { relay: `${RELAY}/`, challenge: "abc-123" }, 1_765_000_000.7)!;
    expect(auth).toEqual({ kind: 22242, created_at: 1_765_000_000, tags: [["relay", RELAY], ["challenge", "abc-123"]], content: "" });
  });

  it("is refused for another relay, another port, or a challenge that isn't one", () => {
    expect(buildRelayAuth(RELAY, { relay: "wss://192.168.1.20:5174/sessions-relay", challenge: "c" }, 1)).toBeNull();
    expect(buildRelayAuth(RELAY, { relay: "wss://192.168.1.21:5173/sessions-relay", challenge: "c" }, 1)).toBeNull();
    expect(buildRelayAuth(RELAY, { relay: "wss://relay.damus.io", challenge: "c" }, 1)).toBeNull();
    expect(buildRelayAuth(RELAY, { relay: RELAY, challenge: "" }, 1)).toBeNull();
    expect(buildRelayAuth(RELAY, { relay: RELAY, challenge: "a b" }, 1)).toBeNull();
    expect(buildRelayAuth(RELAY, { relay: RELAY, challenge: "x".repeat(257) }, 1)).toBeNull();
    expect(buildRelayAuth("", { relay: RELAY, challenge: "c" }, 1)).toBeNull();
    expect(cleanChallenge("x".repeat(256))).toHaveLength(256);
  });
});

describe("messages only to and from sessions that announced themselves (R4)", () => {
  it("opens an announcement, which makes its writer a session; then its replies, and sends to it", () => {
    const owner = new NostrSigner(generatePrivateKey());
    const session = new NostrSigner(generatePrivateKey());
    const known = new KnownSessions();
    // Before it announced: nothing can be sent to it.
    expect(sealToSession(owner, known, { to: session.getPublicKey(), text: "hi", nowSeconds: 1 })).toBeNull();
    const heard = openFromSession(owner, known, announce(session, owner.getPublicKey()));
    expect("message" in heard && heard.message.pubkey).toBe(session.getPublicKey());
    expect(known.has(session.getPublicKey())).toBe(true);

    const sent = sealToSession(owner, known, { to: session.getPublicKey(), text: "Make the floor blue.", nowSeconds: 1_765_000_100 })!;
    expect(sent.message).toMatchObject({ kind: 14, pubkey: owner.getPublicKey(), tags: [["p", session.getPublicKey()]], content: "Make the floor blue." });
    expect(sent.message.id).toBe(computeEventId({ kind: 14, pubkey: sent.message.pubkey, created_at: sent.message.created_at, tags: sent.message.tags, content: sent.message.content }));
    expect(sent.seals.every((seal) => verifyNostrEvent(seal) && seal.kind === 13 && seal.tags.length === 0 && seal.pubkey === owner.getPublicKey())).toBe(true);
    // The session can open the first seal; the second is the owner's own copy.
    expect(JSON.parse(session.nip44Decrypt(owner.getPublicKey(), sent.seals[0].content))).toEqual(sent.message);
    expect(JSON.parse(owner.nip44Decrypt(owner.getPublicKey(), sent.seals[1].content))).toEqual(sent.message);

    const long = "y".repeat(20_000);
    const reply = openFromSession(owner, known, wrapFrom(session, owner.getPublicKey(), long, [["e", sent.message.id, "", "reply"], ["subject", "web"]]));
    expect("message" in reply && reply.message.content).toBe(long);
    const answered = sealToSession(owner, known, { to: session.getPublicKey(), text: "Thanks", replyTo: sent.message.id, nowSeconds: 2 })!;
    expect(answered.message.tags).toEqual([["p", session.getPublicKey()], ["e", sent.message.id, "", "reply"]]);
  });

  it("opens the owner's own copy of a message to a session heard, and nothing else of theirs", () => {
    const owner = new NostrSigner(generatePrivateKey());
    const session = new NostrSigner(generatePrivateKey());
    const friend = new NostrSigner(generatePrivateKey());
    const known = new KnownSessions();
    openFromSession(owner, known, announce(session, owner.getPublicKey()));
    // The copy to self: a message of the owner's to the session, wrapped to the owner.
    const toSelf = (to: string) => {
      const written = { kind: 14, pubkey: owner.getPublicKey(), created_at: 5, tags: [["p", to]], content: "said" };
      const seal = owner.signEvent({ kind: 13, created_at: 5, tags: [], content: owner.nip44Encrypt(owner.getPublicKey(), JSON.stringify({ ...written, id: computeEventId(written) })) });
      const once = new NostrSigner(generatePrivateKey());
      return once.signEvent({ kind: 1059, created_at: 5, tags: [["p", owner.getPublicKey()]], content: once.nip44Encrypt(owner.getPublicKey(), JSON.stringify(seal)) });
    };
    expect("message" in openFromSession(owner, known, toSelf(session.getPublicKey()))).toBe(true);
    // The owner's own message to a friend: not of the threads, unread.
    expect(openFromSession(owner, known, toSelf(friend.getPublicKey()))).toEqual({ refused: "not-sessions" });
  });

  it("never gives back a friend's message, a forged one, or one not for the owner", () => {
    const owner = new NostrSigner(generatePrivateKey());
    const session = new NostrSigner(generatePrivateKey());
    const friend = new NostrSigner(generatePrivateKey());
    const known = new KnownSessions();
    openFromSession(owner, known, announce(session, owner.getPublicKey()));
    expect(openFromSession(owner, known, wrapFrom(friend, owner.getPublicKey(), "a secret"))).toEqual({ refused: "not-sessions" });
    expect(known.has(friend.getPublicKey())).toBe(false);
    // A message claiming to be the session's, sealed by the friend.
    const forgedRumor = { kind: 14, pubkey: session.getPublicKey(), created_at: 1, tags: [["p", owner.getPublicKey()]], content: "x" };
    const seal = friend.signEvent({ kind: 13, created_at: 1, tags: [], content: friend.nip44Encrypt(owner.getPublicKey(), JSON.stringify({ ...forgedRumor, id: computeEventId(forgedRumor) })) });
    const once = new NostrSigner(generatePrivateKey());
    const forged = once.signEvent({ kind: 1059, created_at: 1, tags: [["p", owner.getPublicKey()]], content: once.nip44Encrypt(owner.getPublicKey(), JSON.stringify(seal)) });
    expect(openFromSession(owner, known, forged)).toEqual({ refused: "not-a-wrap" });
    // For someone else.
    const other = new NostrSigner(generatePrivateKey());
    expect(openFromSession(owner, known, wrapFrom(session, other.getPublicKey(), "x"))).toEqual({ refused: "not-a-wrap" });
    // Not a wrap at all.
    expect(openFromSession(owner, known, { kind: 1 })).toEqual({ refused: "not-a-wrap" });
  });

  it("sends no empty or oversized message, and to no one but a session heard", () => {
    const owner = new NostrSigner(generatePrivateKey());
    const session = new NostrSigner(generatePrivateKey());
    const known = new KnownSessions();
    openFromSession(owner, known, announce(session, owner.getPublicKey()));
    const to = session.getPublicKey();
    expect(sealToSession(owner, known, { to, text: "   ", nowSeconds: 1 })).toBeNull();
    expect(sealToSession(owner, known, { to, text: "x".repeat(64_001), nowSeconds: 1 })).toBeNull();
    expect(sealToSession(owner, known, { to, text: "x", replyTo: "not an id", nowSeconds: 1 })).toBeNull();
    expect(sealToSession(owner, known, { to: owner.getPublicKey(), text: "x", nowSeconds: 1 })).toBeNull();
    expect(sealToSession(owner, known, { to: new NostrSigner(generatePrivateKey()).getPublicKey(), text: "x", nowSeconds: 1 })).toBeNull();
  });
});

function fakeRelays() {
  const events = new Map<string, NostrEvent>();
  const self = {
    up: true,
    events,
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      if (!self.up) return { outcomes: [], respondedCount: 0 };
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent): Promise<RelayPublishOutcome[]> {
      if (self.up) events.set(event.tags.find((t) => t[0] === "d")?.[1] ?? event.id, event);
      return self.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: self.up, message: "" } })) as RelayPublishOutcome[];
    }
  };
  return self as typeof self & SessionsRelayRelays;
}

describe("the setting, kept with the account (R1, R5)", () => {
  it("is off until set; set on one device, it is read on another, sealed on relays; off wins once newer", async () => {
    const signer = new NostrSigner(generatePrivateKey());
    const relays = fakeRelays();
    const here = { signer, store: new InMemoryKeyValueStore(), relays };
    expect(await loadSessionsRelay(here)).toEqual({ relay: "", on: false, at: 0 });
    expect(await saveSessionsRelay({ ...here, now: 100 }, { relay: `${RELAY}/` })).toEqual({ relay: RELAY, on: true, at: 100, saved: true });
    expect(relays.events.get(SESSIONS_RELAY_D)!.content).not.toContain("192.168");
    const headset = { signer, store: new InMemoryKeyValueStore(), relays };
    expect(await loadSessionsRelay(headset)).toMatchObject({ relay: RELAY, on: true });
    await saveSessionsRelay({ ...here, now: 200 }, { on: false });
    expect(await loadSessionsRelay(headset)).toMatchObject({ relay: RELAY, on: false });
  });

  it("refuses a relay that isn't on the person's own network, and changes nothing", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    await expect(saveSessionsRelay(deps, { relay: "wss://relay.damus.io" })).rejects.toThrow("own network");
    expect(await loadSessionsRelay(deps)).toEqual({ relay: "", on: false, at: 0 });
  });

  it("is off where a record can't be read: another account's, or one not sealed to this one", async () => {
    const mine = new NostrSigner(generatePrivateKey());
    const someone = new NostrSigner(generatePrivateKey());
    const relays = fakeRelays();
    await saveSessionsRelay({ signer: someone, store: new InMemoryKeyValueStore(), relays, now: 100 }, { relay: RELAY });
    expect(await loadSessionsRelay({ signer: mine, store: new InMemoryKeyValueStore(), relays })).toEqual({ relay: "", on: false, at: 0 });
  });
});

describe("what a world sends the signer for it", () => {
  const wrap = (body: Record<string, unknown>) => ({ nswp: "nswp-signer", v: 1, id: "s1", ...body });
  it("reads the three asks, and refuses malformed ones", () => {
    expect(readSignerRequest(wrap({ t: "sessionsAuth", relay: RELAY, challenge: "c" }))).toEqual({ t: "sessionsAuth", id: "s1", relay: RELAY, challenge: "c" });
    expect(readSignerRequest(wrap({ t: "sessionsAuth", relay: RELAY, challenge: "" }))).toBeNull();
    const to = "a".repeat(64);
    expect(readSignerRequest(wrap({ t: "sessionsSeal", to, text: "hi", replyTo: "b".repeat(64) }))).toEqual({ t: "sessionsSeal", id: "s1", to, text: "hi", replyTo: "b".repeat(64) });
    expect(readSignerRequest(wrap({ t: "sessionsSeal", to: "nope", text: "hi" }))).toBeNull();
    expect(readSignerRequest(wrap({ t: "sessionsSeal", to, text: "x".repeat(64_001) }))).toBeNull();
    expect(readSignerRequest(wrap({ t: "sessionsOpen", event: { kind: 1059 } }))).toEqual({ t: "sessionsOpen", id: "s1", event: { kind: 1059 } });
  });
});
