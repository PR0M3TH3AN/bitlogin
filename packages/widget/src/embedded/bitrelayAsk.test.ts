import { describe, expect, it } from "vitest";
import { HANDOFF_PROTOCOL, PROTOCOL_VERSION, readBitrelayResult, readHandoffMessage, readSignerRequest, SIGNER_PROTOCOL } from "./policy.js";

const plan = { label: "BitLogin allowance", liveBytes: 10_000_000, dailyEvents: 100 };

describe("the BitLogin allowance claimed from BitRelay's own page (docs/bitrelay-enroll.md)", () => {
  it("reads the ask, with nothing else in it", () => {
    expect(readSignerRequest({ nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, id: "b1", t: "bitrelay", proof: "x" })).toEqual({ t: "bitrelay", id: "b1" });
  });
  it("reads how it went, and only that", () => {
    expect(readBitrelayResult({ result: "claimed", plan })).toEqual({ result: "claimed", plan });
    expect(readBitrelayResult({ result: "enrolled" })).toEqual({ result: "enrolled" });
    expect(readBitrelayResult({ result: "later", retryAfter: 3600.4 })).toEqual({ result: "later", retryAfter: 3600 });
    expect(readBitrelayResult({ result: "later", retryAfter: 10 ** 9 })).toEqual({ result: "later", retryAfter: 86_400 });
    expect(readBitrelayResult({ result: "later" })).toBeNull();
    expect(readBitrelayResult({ result: "claimed", plan: { label: "x", liveBytes: -1, dailyEvents: 1 } })).toBeNull();
    expect(readBitrelayResult({ result: "done" })).toBeNull();
  });
  it("passes between BitLogin's pages as one answer, never beside another", () => {
    const base = { nswp: HANDOFF_PROTOCOL, v: PROTOCOL_VERSION, nonce: "n1", t: "answer", world: "https://relay.bitblocks.network" };
    expect(readHandoffMessage({ ...base, claimed: { result: "claimed", plan } })).toMatchObject({ t: "answer", claimed: { result: "claimed", plan } });
    expect(readHandoffMessage({ ...base, failed: "clock" })).toMatchObject({ t: "answer", failed: "clock" });
    expect(readHandoffMessage({ ...base, failed: "nope" })).toBeNull();
    expect(readHandoffMessage({ ...base, claimed: { result: "claimed" }, failed: "clock" })).toBeNull();
    expect(readHandoffMessage({ ...base, claimed: { result: "maybe" } })).toBeNull();
  });
});
