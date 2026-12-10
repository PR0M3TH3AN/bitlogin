import { describe, expect, it } from "vitest";
import { mayMoveTo, MOVE_FROM, MOVE_TO, sessionFromCarry, sessionToCarry, takesMove } from "./move.js";
import { PASSKEY_RP_ID, rpIdFor } from "../passkey.js";
import { parseLockRecord } from "./lock.js";
import { SIGN_IN_ADDRESSES } from "../embedded/permissions.js";

const event = (id: string) => ({ id, pubkey: "a".repeat(64), created_at: 1, kind: 1, tags: [], content: "", sig: "b".repeat(128) });

describe("bringing BitLogin's sign-ins to login.bitportal.network", () => {
  it("is BitLogin's own address", () => {
    expect(SIGN_IN_ADDRESSES).toContain("https://login.bitportal.network");
    expect(MOVE_TO).toBe("https://login.bitportal.network");
    expect(MOVE_FROM).toBe("https://bitlogin.network");
  });

  it("seals only from bitlogin.network for the new address, or between two local copies", () => {
    expect(mayMoveTo(MOVE_FROM, MOVE_TO)).toBe(true);
    for (const to of ["https://bitportal.network", "https://login.bitportal.network.evil.example", "https://w3.bitportal.network", "http://login.bitportal.network", MOVE_FROM, null, undefined, 7]) expect(mayMoveTo(MOVE_FROM, to), String(to)).toBe(false);
    expect(mayMoveTo("https://bitlogin-beta.vercel.app", MOVE_TO)).toBe(false);
    expect(mayMoveTo(MOVE_TO, MOVE_FROM)).toBe(false);
    expect(mayMoveTo("http://localhost:5173", "http://127.0.0.4:5174")).toBe(true);
    expect(mayMoveTo("http://localhost:5173", "http://localhost:5173")).toBe(false);
    expect(mayMoveTo("http://localhost:5173", MOVE_TO)).toBe(false);
    expect(mayMoveTo(MOVE_FROM, "http://localhost:5173")).toBe(false);
  });

  it("is taken only at the new address, or a local copy", () => {
    expect(takesMove(MOVE_TO)).toBe(true);
    expect(takesMove("http://127.0.0.4:5174")).toBe(true);
    for (const here of [MOVE_FROM, "https://bitlogin-beta.vercel.app", "https://bitportal.network"]) expect(takesMove(here), here).toBe(false);
  });

  it("carries a sign-in whole, and reads nothing else as one", () => {
    const data = {
      everydayPrivateKey: new Uint8Array(32).fill(9),
      accountId: "acct",
      recoveryPublicKey: "c".repeat(64),
      activeCredentialEvent: event("cred"),
      activeRecoveryEvent: event("rec"),
      connectionVaultRoot: new Uint8Array(32).fill(3),
      vaultEnabled: true,
      everydayKeyDerived: false
    };
    const back = sessionFromCarry(JSON.parse(JSON.stringify(sessionToCarry(data))));
    expect(back).toEqual(data);
    expect(sessionFromCarry({ ...sessionToCarry(data), key: "zz" })).toBeNull();
    expect(sessionFromCarry({ ...sessionToCarry(data), activeRecoveryEvent: "x" })).toBeNull();
    expect(sessionFromCarry(null)).toBeNull();
  });

  it("brings the lock's record as it was, and only a lock record", () => {
    const record = { v: 1, tries: 2, pin: { salt: "s", iv: "i", wrapped: "w" } };
    expect(parseLockRecord(record)).toEqual(record);
    expect(parseLockRecord({ ...record, tries: -1 })).toBeNull();
    expect(parseLockRecord({ ...record, pin: { iv: "i", wrapped: "w" } })).toBeNull();
    expect(parseLockRecord("x")).toBeNull();
  });
});

describe("passkeys at both addresses", () => {
  it("are bitlogin.network's, named explicitly, at both real addresses, and the page's own elsewhere", () => {
    expect(rpIdFor("https://bitlogin.network")).toBe(PASSKEY_RP_ID);
    expect(rpIdFor("https://login.bitportal.network")).toBe(PASSKEY_RP_ID);
    for (const origin of ["https://bitlogin-beta.vercel.app", "http://localhost:5173", "https://bitportal.network", undefined]) expect(rpIdFor(origin), String(origin)).toBeUndefined();
  });
});
