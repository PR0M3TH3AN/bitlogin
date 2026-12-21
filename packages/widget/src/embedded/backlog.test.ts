import { expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, hexToBytes, nip44Decrypt } from "@bitlogin/core/crypto";
import { verifyNostrEvent } from "@bitlogin/core/nostr";
import { signBacklog } from "../worker/backlog.js";
import { SIGNER_ONLY_ACTIONS, DEVICE_ACTIONS, VR_ACTIONS } from "../worker/handoff.js";
import { backlogSite, checkedBacklogResult, readBacklog, type BacklogRequest } from "./backlog.js";
import { readPermissions, prepareForApp } from "./permissions.js";
import { handoffMessage, readHandoffMessage, readSignerRequest } from "./policy.js";

const account = () => new NostrSigner(generatePrivateKey());
const signer = account(),
  runner = account(),
  agent = account();
const owner = signer.getPublicKey();
const relay = "wss://relay.bitblocks.network";
const world = "https://bitportal.network";
const event = {
  kind: 30441,
  created_at: 1,
  content: "",
  tags: [
    ["d", "bitblocks.backlog.roster"],
    ["L", "bitblocks.backlog"],
    ["l", "roster", "bitblocks.backlog"],
    ["p", runner.getPublicKey(), "runner"],
    ["p", agent.getPublicKey(), "agent", "Assistant"],
    ["relay", relay],
    ["decider", relay],
    ["lease", "30"],
    ["settle", "10"],
    ["claims", "1"]
  ]
};
const request = { op: "roster", owner, event } as const;
const roster = signBacklog(signer, request)[0]!;
const items = [{ title: "A", body: "Private description", area: "Portal", priority: 1, checks: ["offline"] }, { title: "B" }];
const batch: BacklogRequest = { op: "propose", owner, roster, items };

it("keeps review out of all background signing paths", () => {
  for (const k of [30441, 30442, 4442]) {
    expect(readPermissions({ sign: [k] })).toBeNull();
    expect(prepareForApp({ sign: [k], read: [], appData: [], peers: [], proofs: [] }, { ...event, kind: k }, world, 1)).toBeNull();
  }
  for (const actions of [SIGNER_ONLY_ACTIONS, DEVICE_ACTIONS, VR_ACTIONS]) expect(actions.has("signBacklog")).toBe(false);
  expect(backlogSite(world + ".example")).toBe(false);
  expect(backlogSite("https://relay.bitblocks.network")).toBe(false);
});
it("binds the window request to a Portal application and owner", () => {
  expect(readSignerRequest({ nswp: "nswp-signer", v: 1, t: "backlog", id: "1", request })).toMatchObject({ request });
  const frame = handoffMessage({
    t: "frame",
    world,
    nonce: "test",
    recipient: owner,
    pubkey: owner,
    ask: { what: "backlog", request, review: "abc" },
    wants: { sign: [1], read: [], appData: [], peers: [], proofs: [] }
  });
  expect(readHandoffMessage(frame)).toMatchObject({ ask: { request } });
  for (const change of [{ guest: true }, { world: world + ".invalid" }, { pubkey: agent.getPublicKey() }, { wants: undefined }])
    expect(readHandoffMessage({ ...frame, ...change })).toBeNull();
});
it("checks all roster roles, relay choices, settings, key validity and unique tags", () => {
  expect(checkedBacklogResult(request, { events: [roster] })).toBeTruthy();
  expect(roster.created_at).toBeGreaterThan(1);
  const bad = [
    ["p", owner, "runner"],
    ["p", "f".repeat(64), "runner"],
    ["p", agent.getPublicKey(), "runner"],
    ["p", runner.getPublicKey(), "owner"],
    ["relay", "wss://a.example"],
    ["lease", "0"],
    ["claims", "1", "extra"],
    ["d", "other"]
  ];
  for (const tag of bad) {
    const tags = event.tags.map((t, i) => (t[0] === tag[0] && i !== 4 ? tag : t));
    expect(readBacklog({ ...request, event: { ...event, tags } })).toBeNull();
  }
  expect(readBacklog({ ...request, event: { ...event, tags: [...event.tags, ["d", "other"]] } })).toBeNull();
  expect(readBacklog({ ...request, event: { ...event, content: "extra" } })).toBeNull();
  expect(() => signBacklog(agent, request)).toThrow();
});
it("rejects invalid roster signatures, edits, readiness, duplicate or oversized proposals and wrong authors", () => {
  for (const bad of [
    { roster: { ...roster, created_at: 1 } },
    { owner: agent.getPublicKey() },
    { items: [] },
    { items: Array(101).fill(items[0]) },
    { items: [{ title: "x" }, { title: "X" }] },
    ...[
      { status: "ready" },
      { id: "0123456789ab" },
      { removed: true },
      { body: "a".repeat(4001) },
      { title: "x\ny" },
      { checks: [null] },
      { priority: 4 }
    ].map((o) => ({ items: [{ title: "x", ...o }] }))
  ]) {
    expect(readBacklog({ ...batch, ...bad })).toBeNull();
  }
});
it("signs a proposed batch with fresh IDs and NIP-44 keys only for the listed readers", () => {
  const events = signBacklog(signer, batch);
  expect(checkedBacklogResult(batch, { events })).toEqual({ events });
  expect(checkedBacklogResult(batch, { events: [events[0], events[0]] })).toBeNull();
  expect(checkedBacklogResult(batch, { events: [events[0]] })).toBeNull();
  expect(checkedBacklogResult(batch, { events: [events[0], roster] })).toBeNull();
  const keys = new Set();
  for (const [i, e] of events.entries()) {
    expect(verifyNostrEvent(e)).toBe(true);
    expect(e.kind).toBe(30442);
    expect(e.content).not.toContain("Private description");
    const sealed = JSON.parse(e.content);
    expect(Object.keys(sealed.keys)).toEqual([owner, runner.getPublicKey(), agent.getPublicKey()]);
    for (const reader of [signer, runner, agent]) {
      const key = reader.nip44Decrypt(owner, sealed.keys[reader.getPublicKey()]);
      keys.add(key);
      expect(JSON.parse(nip44Decrypt(hexToBytes(key), sealed.body))).toEqual(items[i]);
    }
  }
  expect(keys.size).toBe(2);
});
it("accepts only bounded, private, owner-bound export requests and receipts", () => {
  const req = { op: "export", owner, name: "BACKLOG.md", bytes: new Uint8Array([1]) } as const;
  for (const change of [
    { name: "../BACKLOG.md" },
    { bytes: new Uint8Array() },
    { private: false },
    { server: relay },
    { bytes: new Uint8Array(new SharedArrayBuffer(2)) }
  ])
    expect(readBacklog({ ...req, ...change })).toBeNull();
  expect(checkedBacklogResult(req, { saved: { name: req.name, size: 1, private: false } })).toBeNull();
  expect(checkedBacklogResult(req, { saved: { name: req.name, size: 2, private: true } })).toBeNull();
});
