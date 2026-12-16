import { describe, expect, it } from "vitest";
import { BITRELAY, BITRELAY_PATHS, BitrelayEnroll, claimBodyOk, readAnswer, readMemory, relayProofTemplate, type BitrelayPath } from "./bitrelayEnroll.js";

const HASH = "a".repeat(64);
const NONCE = "b".repeat(32);
const PLAN = { id: "bitlogin", label: "BitLogin allowance", liveBytes: 10_000_000, dailyEvents: 100 };

describe("the proofs BitLogin signs for BitRelay (docs/bitrelay-enroll.md)", () => {
  it("names exactly the call: its URL, its method, the body's hash on a POST, and a fresh nonce", () => {
    expect(relayProofTemplate(BITRELAY_PATHS.claim, "POST", HASH, NONCE, 1000.7)).toEqual({
      kind: 27235,
      created_at: 1000,
      content: "",
      tags: [["u", `${BITRELAY}/v1/enrollment/claim`], ["method", "POST"], ["payload", HASH], ["nonce", NONCE]]
    });
    expect(relayProofTemplate(BITRELAY_PATHS.usage, "GET", null, NONCE, 1).tags).toEqual([["u", `${BITRELAY}/v1/me/usage`], ["method", "GET"], ["nonce", NONCE]]);
  });
  it("is signed for nothing else: another path, the wrong method, a POST with no body, a GET with one", () => {
    expect(() => relayProofTemplate("/v1/events", "POST", HASH, NONCE, 1)).toThrow();
    expect(() => relayProofTemplate(`${BITRELAY_PATHS.claim}?x=1`, "POST", HASH, NONCE, 1)).toThrow();
    expect(() => relayProofTemplate(BITRELAY_PATHS.claim, "GET", HASH, NONCE, 1)).toThrow();
    expect(() => relayProofTemplate(BITRELAY_PATHS.claim, "POST", null, NONCE, 1)).toThrow();
    expect(() => relayProofTemplate(BITRELAY_PATHS.usage, "GET", HASH, NONCE, 1)).toThrow();
    expect(() => relayProofTemplate(BITRELAY_PATHS.usage, "GET", null, "short", 1)).toThrow();
  });
  it("takes only the bodies BitLogin sends", () => {
    expect(claimBodyOk(BITRELAY_PATHS.challenge, "{}")).toBe(true);
    expect(claimBodyOk(BITRELAY_PATHS.challenge, '{"x":1}')).toBe(false);
    expect(claimBodyOk(BITRELAY_PATHS.claim, JSON.stringify({ challenge: "c1", setup: "imported" }))).toBe(true);
    expect(claimBodyOk(BITRELAY_PATHS.claim, JSON.stringify({ challenge: "c1", setup: "other" }))).toBe(false);
    expect(claimBodyOk(BITRELAY_PATHS.claim, JSON.stringify({ challenge: "c1", setup: "new", capsule: "x" }))).toBe(false);
    expect(claimBodyOk(BITRELAY_PATHS.claim, '{ "challenge": "c1", "setup": "new" }')).toBe(false);
  });
  it("reads BitRelay's answers, and anything else as unavailable", () => {
    expect(readAnswer(BITRELAY_PATHS.usage, 200, { account: { enrolled: true } }, null)).toEqual({ t: "enrolled" });
    expect(readAnswer(BITRELAY_PATHS.usage, 200, { account: { enrolled: false } }, null)).toEqual({ t: "not-enrolled" });
    expect(readAnswer(BITRELAY_PATHS.challenge, 200, { alreadyEnrolled: true }, null)).toEqual({ t: "enrolled" });
    expect(readAnswer(BITRELAY_PATHS.claim, 429, { error: { code: "enrollment-busy" } }, "120")).toEqual({ t: "busy", retryAfter: 120 });
    expect(readAnswer(BITRELAY_PATHS.claim, 401, { error: { code: "auth-stale" } }, null)).toEqual({ t: "stale-clock" });
    // Retry-After not readable across origins: BitRelay's day ends at 00:00 UTC.
    expect(readAnswer(BITRELAY_PATHS.claim, 429, {}, null, Date.UTC(2026, 11, 16, 23, 0, 0))).toEqual({ t: "busy", retryAfter: 3600 });
    expect(readAnswer(BITRELAY_PATHS.claim, 403, { error: { code: "origin-not-allowed" } }, null)).toEqual({ t: "unavailable" });
    expect(readAnswer(BITRELAY_PATHS.claim, 502, null, null)).toEqual({ t: "unavailable" });
  });
});

/** A stand-in BitRelay: answers by path, and records what it was sent. */
function standIn(answers: Partial<Record<BitrelayPath, Array<[number, unknown, string?]>>>) {
  const sent: Array<{ path: string; body?: string; authorization: string }> = [];
  const store = new Map<string, string>();
  let clock = 1_000_000;
  let proofs = 0;
  let changes = 0;
  const deps = {
    proof: async (p: { path: BitrelayPath; method: string; body?: string }) => ({ authorization: `Nostr proof-${++proofs}-${p.path}`, setup: "imported" as const }),
    fetch: (async (url: string, init: RequestInit) => {
      const path = url.slice(BITRELAY.length) as BitrelayPath;
      sent.push({ path, ...(init.body !== undefined ? { body: String(init.body) } : {}), authorization: (init.headers as Record<string, string>).Authorization ?? "" });
      const next = answers[path]?.shift();
      if (!next) throw new TypeError("network");
      return new Response(JSON.stringify(next[1]), { status: next[0], headers: next[2] ? { "Retry-After": next[2] } : {} });
    }) as typeof fetch,
    storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    now: () => clock,
    changed: () => void changes++
  };
  return { deps, sent, store, tick: (ms: number) => (clock += ms), changes: () => changes };
}
const CHALLENGE = (id = "c1", policyVersion = "p1") => [201, { pubkey: "me", challenge: id, expiresAt: 0, policyVersion, disclosure: "BitRelay keeps your public key and the time.", plan: PLAN }] as [number, unknown];
const CLAIMED = [201, { pubkey: "me", alreadyEnrolled: false, account: { enrolled: true, setup: "imported", plan: PLAN } }] as [number, unknown];
const NOT_ENROLLED = [200, { account: { enrolled: false } }] as [number, unknown];

describe("the claim on the account page", () => {
  it("asks only /v1/me/usage on a visit; an account already enrolled is shown nothing, and not asked again", async () => {
    const relay = standIn({ [BITRELAY_PATHS.usage]: [[200, { account: { enrolled: true } }]] });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    expect(enroll.view).toEqual({ t: "hidden" });
    expect(readMemory(relay.deps.storage, "me")).toEqual({ enrolled: true });
    await new BitrelayEnroll("me", relay.deps).check();
    expect(relay.sent.map((s) => s.path)).toEqual([BITRELAY_PATHS.usage]);
  });

  it("offers it once; Not now leaves the lasting row, and nothing is registered", async () => {
    const relay = standIn({ [BITRELAY_PATHS.usage]: [NOT_ENROLLED, NOT_ENROLLED] });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    expect(enroll.view).toEqual({ t: "offer", once: true });
    enroll.notNow();
    expect(enroll.view).toEqual({ t: "offer", once: false });
    const again = new BitrelayEnroll("me", relay.deps);
    await again.check();
    expect(again.view).toEqual({ t: "offer", once: false });
    expect(relay.sent.map((s) => s.path)).toEqual([BITRELAY_PATHS.usage, BITRELAY_PATHS.usage]);
  });

  it("shows BitRelay's disclosure as it is; an imported key claims only with its private key saved separately", async () => {
    const relay = standIn({ [BITRELAY_PATHS.usage]: [NOT_ENROLLED], [BITRELAY_PATHS.challenge]: [CHALLENGE()], [BITRELAY_PATHS.claim]: [CLAIMED] });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    await enroll.begin();
    expect(enroll.view).toEqual({ t: "confirm", disclosure: "BitRelay keeps your public key and the time.", plan: { label: PLAN.label, liveBytes: PLAN.liveBytes, dailyEvents: PLAN.dailyEvents }, keySaved: true });
    await enroll.claim(false);
    expect(relay.sent.map((s) => s.path)).not.toContain(BITRELAY_PATHS.claim);
    await enroll.claim(true);
    expect(enroll.view).toEqual({ t: "done", words: "10 MB of saved records and 100 new records a day on BitRelay" });
    expect(relay.sent.at(-1)).toMatchObject({ path: BITRELAY_PATHS.claim, body: JSON.stringify({ challenge: "c1", setup: "imported" }) });
    expect(readMemory(relay.deps.storage, "me")).toEqual({ enrolled: true });
    expect(new Set(relay.sent.map((s) => s.authorization)).size).toBe(relay.sent.length);
  });

  it("closing the disclosure registers nothing", async () => {
    const relay = standIn({ [BITRELAY_PATHS.usage]: [NOT_ENROLLED], [BITRELAY_PATHS.challenge]: [CHALLENGE()] });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    await enroll.begin();
    enroll.close();
    expect(enroll.view).toEqual({ t: "offer", once: false });
    expect(relay.sent.map((s) => s.path)).toEqual([BITRELAY_PATHS.usage, BITRELAY_PATHS.challenge]);
  });

  it("a 'try later' keeps the yes, and claims on a visit after the day turns, with no second disclosure under the same policy", async () => {
    const relay = standIn({
      [BITRELAY_PATHS.usage]: [NOT_ENROLLED, NOT_ENROLLED, NOT_ENROLLED],
      [BITRELAY_PATHS.challenge]: [CHALLENGE("c1"), CHALLENGE("c2")],
      [BITRELAY_PATHS.claim]: [[429, { error: { code: "enrollment-busy" } }, "600"], CLAIMED]
    });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    await enroll.begin();
    await enroll.claim(true);
    expect(enroll.view).toEqual({ t: "later" });
    // Too soon: the row, and the yes still kept.
    const soon = new BitrelayEnroll("me", relay.deps);
    await soon.check();
    expect(soon.view).toEqual({ t: "offer", once: false });
    relay.tick(601_000);
    const later = new BitrelayEnroll("me", relay.deps);
    await later.check();
    expect(later.view.t).toBe("done");
    expect(relay.sent.at(-1)).toMatchObject({ path: BITRELAY_PATHS.claim, body: JSON.stringify({ challenge: "c2", setup: "imported" }) });
  });

  it("a claim that may have happened is sent again once, and an answered 'already' is success", async () => {
    const relay = standIn({
      [BITRELAY_PATHS.usage]: [NOT_ENROLLED],
      [BITRELAY_PATHS.challenge]: [CHALLENGE()],
      [BITRELAY_PATHS.claim]: [[502, null], [200, { pubkey: "me", alreadyEnrolled: true, account: { enrolled: true, plan: PLAN } }]]
    });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    await enroll.begin();
    await enroll.claim(true);
    expect(enroll.view.t).toBe("done");
    const claims = relay.sent.filter((s) => s.path === BITRELAY_PATHS.claim);
    expect(claims).toHaveLength(2);
    expect(claims[0]!.body).toBe(claims[1]!.body);
    expect(claims[0]!.authorization).not.toBe(claims[1]!.authorization);
  });

  it("a challenge gone stale is asked again; a changed policy shows its disclosure again", async () => {
    const relay = standIn({
      [BITRELAY_PATHS.usage]: [NOT_ENROLLED],
      [BITRELAY_PATHS.challenge]: [CHALLENGE("c1", "p1"), CHALLENGE("c2", "p2")],
      [BITRELAY_PATHS.claim]: [[409, { error: { code: "challenge-invalid" } }]]
    });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    await enroll.begin();
    await enroll.claim(true);
    expect(enroll.view.t).toBe("confirm");
    expect(relay.sent.filter((s) => s.path === BITRELAY_PATHS.claim)).toHaveLength(1);
  });

  it("BitRelay offline or refusing: nothing shown on a visit, and a press says it didn't answer", async () => {
    const relay = standIn({ [BITRELAY_PATHS.usage]: [[403, { error: { code: "origin-not-allowed" } }], NOT_ENROLLED] });
    const enroll = new BitrelayEnroll("me", relay.deps);
    await enroll.check();
    expect(enroll.view).toEqual({ t: "hidden" });
    const next = new BitrelayEnroll("me", relay.deps);
    await next.check();
    await next.begin();
    expect(next.view).toEqual({ t: "unavailable" });
  });
});
