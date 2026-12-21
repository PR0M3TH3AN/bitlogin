import { describe, expect, it } from "vitest";
import { BlossomError } from "../drive/blossom.js";
import { DriveError } from "../drive/tree.js";
import { DANGER_OPS, DRIVE_API_SITES, DRIVE_DANGER_LIMITS, driveApiAllowed, driveErrorCode, fileOut, forgetDriveActs, loadDriveActs, noteDriveAct, readDriveAsk } from "./driveApi.js";
import { createSignGate, readSignerRequest, PROTOCOL_VERSION, SIGNER_PROTOCOL } from "./policy.js";

const id = "0123456789abcdef";
const hash = "a".repeat(64);

describe("the Drive API (docs/files.md F6c)", () => {
  it("is for relay.bitblocks.network in production, and a local page on a local copy, and nothing else", () => {
    expect(DRIVE_API_SITES).toEqual(["https://relay.bitblocks.network"]);
    const me = "https://bitlogin.network";
    expect(driveApiAllowed("https://relay.bitblocks.network", me)).toBe(true);
    expect(driveApiAllowed("https://relay.bitblocks.network", "https://login.bitportal.network")).toBe(true);
    for (const other of ["https://staging.relay.bitblocks.network", "http://relay.bitblocks.network", "https://relay.bitblocks.network.evil.example", "https://bitportal.network", "http://localhost:5173"]) expect(driveApiAllowed(other, me), other).toBe(false);
    expect(driveApiAllowed("http://localhost:5173", "http://localhost:4000")).toBe(true);
    expect(driveApiAllowed("https://relay.bitblocks.network", "http://localhost:4000")).toBe(false);
  });

  it("reads each request whole, or not at all", () => {
    expect(readDriveAsk({ op: "list" })).toEqual({ op: "list", folder: "root" });
    expect(readDriveAsk({ op: "list", folder: id })).toEqual({ op: "list", folder: id });
    expect(readDriveAsk({ op: "remove", target: { folder: id } })).toEqual({ op: "remove", target: { folder: id } });
    expect(readDriveAsk({ op: "put", folder: "root", name: "a.txt", type: "text/plain", bytes: new Uint8Array(2), private: true })).toMatchObject({ op: "put", name: "a.txt", private: true });
    expect(readDriveAsk({ op: "put", folder: "root", name: "a.txt", type: "<script>", bytes: new Uint8Array(2), private: false })).toMatchObject({ type: "application/octet-stream" });
    expect(readDriveAsk({ op: "removeOther", other: { sha256: hash, server: "https://cdn.example.com/" } })).toEqual({ op: "removeOther", other: { sha256: hash, server: "https://cdn.example.com" } });
    expect(readDriveAsk({ op: "find", sha256: hash })).toEqual({ op: "find", sha256: hash });
    for (const bad of [
      null,
      { op: "setServers", servers: [] },
      { op: "list", folder: "../x" },
      { op: "remove", target: { folder: "root" } },
      { op: "remove", target: { file: id, folder: id } },
      { op: "rename", target: { file: id }, name: "" },
      { op: "put", folder: "root", name: "a", bytes: "not bytes", private: true },
      { op: "put", folder: "root", name: "a", bytes: new Uint8Array(1) },
      { op: "find", sha256: "A".repeat(64) },
      { op: "removeOther", other: { sha256: hash, server: "javascript:alert(1)" } }
    ])
      expect(readDriveAsk(bad), JSON.stringify(bad)).toBeNull();
  });

  it("goes through the signer's own reading, and nothing it doesn't read gets in", () => {
    const base = { nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, id: "x1" };
    expect(readSignerRequest({ ...base, t: "drive", ask: { op: "usage" } })).toEqual({ t: "drive", id: "x1", ask: { op: "usage" } });
    expect(readSignerRequest({ ...base, t: "drive", ask: { op: "pay" } })).toBeNull();
  });

  it("tells a site a file without its key; a public file with its link", () => {
    const at = { id, name: "a", type: "text/plain", size: 3, sha256: hash, servers: ["https://cdn.example.com"], at: 5 };
    expect(fileOut({ ...at, key: "b".repeat(64) })).toEqual({ id, name: "a", type: "text/plain", size: 3, sha256: hash, private: true, servers: ["https://cdn.example.com"], added: 5 });
    expect(fileOut(at)).toMatchObject({ private: false, url: `https://cdn.example.com/${hash}` });
  });

  it("says a failure as a code a page can show", () => {
    expect(driveErrorCode(new BlossomError("too-large", "x"))).toEqual({ code: "too-big", message: "x" });
    expect(driveErrorCode(new BlossomError("quota", "x"))).toEqual({ code: "full", message: "x" });
    expect(driveErrorCode(new BlossomError("payment", "x"))).toEqual({ code: "payment-needed", message: "x" });
    // BitLogin's own words go with it (BitRelay's trial: "server-refused" alone hid what was wrong); the server's don't.
    expect(driveErrorCode(new BlossomError("network", "The file server couldn't be reached.", "server words"))).toEqual({ code: "server-refused", message: "The file server couldn't be reached." });
    expect(driveErrorCode(new DriveError("That file is no longer there."))).toEqual({ code: "not-found", message: "That file is no longer there." });
    expect(driveErrorCode(new DriveError("Choose a file server first."))).toEqual({ code: "invalid", message: "Choose a file server first." });
    expect(driveErrorCode(new Error("a secret"))).toEqual({ code: "refused" });
  });

  it("lets a site delete or publish 20 times a minute, then no more until the minute is up", () => {
    expect(DANGER_OPS).toEqual(["remove", "removeOther", "share"]);
    const gate = createSignGate(DRIVE_DANGER_LIMITS);
    for (let i = 0; i < 20; i++) expect(gate.take(1_000 + i)).toBe(true);
    expect(gate.take(2_000)).toBe(false);
    expect(gate.take(61_001)).toBe(true);
  });

  it("notes what a site deleted or made public, for the person's /sites/ page: newest first, a week, 50 at most", () => {
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    noteDriveAct({ site: "https://relay.bitblocks.network", what: "remove", name: "Old", files: 3 }, store, 1_000);
    noteDriveAct({ site: "https://relay.bitblocks.network", what: "share", name: "plan.txt" }, store, 2_000);
    expect(loadDriveActs(store, 3_000).map((a) => a.name)).toEqual(["plan.txt", "Old"]);
    expect(loadDriveActs(store, 1_000 + 7 * 24 * 3_600_000).map((a) => a.name)).toEqual(["plan.txt"]);
    for (let i = 0; i < 60; i++) noteDriveAct({ site: "s", what: "remove", name: `n${i}` }, store, 3_000 + i);
    expect(loadDriveActs(store, 4_000)).toHaveLength(50);
    kept.set("bitlogin:drive-acts", JSON.stringify([{ site: "s", what: "pay", name: "x", at: 1 }]));
    expect(loadDriveActs(store, 2)).toEqual([]);
    forgetDriveActs(store);
    expect(loadDriveActs(store, 2)).toEqual([]);
  });

  it("opens to a site's signer session only the Drive's own actions, only for that site, never servers or paying", async () => {
    const { readFileSync } = await import("node:fs");
    const { DRIVE_API_ACTIONS, SIGNER_ONLY_ACTIONS } = await import("../worker/handoff.js");
    // The owner, 2026-12-21: "Yes bitrelay can hold them. Go native".
    expect([...DRIVE_API_ACTIONS].sort()).toEqual(["bitrelayFiles", "blossomAuth", "blossomServers", "driveLoad", "drivePeek", "driveSave"]);
    for (const never of ["blossomSetServers", "ecashLoad", "paySettingsSave", "payListing", "nip44Decrypt", "exportIdentity"]) expect(DRIVE_API_ACTIONS.has(never), never).toBe(false);
    for (const a of DRIVE_API_ACTIONS) expect(SIGNER_ONLY_ACTIONS.has(a), a).toBe(false);
    const worker = readFileSync(new URL("../worker/cryptoWorker.ts", import.meta.url), "utf8");
    expect(worker).toContain("const driveApi = DRIVE_API_ACTIONS.has(action) && !!session.app && !session.guest && !!session.site && driveApiAllowed(session.site, selfOrigin());");
    expect(worker).toContain("if (!driveApi) throw new Error(");
  });
});
