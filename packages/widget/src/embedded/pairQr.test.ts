import { describe, expect, it, vi } from "vitest";
import { MAKE_CODE_MS, makeQrSecret, qrNumber, qrNumberChoices, qrTag, qrText, readQrText, SCAN_WAIT_MS, showQrNumber, TookTooLong, within } from "./pairQr.js";
import { readQrAnswer, PAIR_KIND } from "./pair.js";

const P = "a".repeat(64);
const H = "b".repeat(64);
const R = "c".repeat(64);
const NOW = 1_800_000_000;

describe("the phone's QR (docs/phone-shows-the-code.md Q1)", () => {
  it("is BitLogin's headset address with the phone's key and the secret in the fragment, and reads back", () => {
    const s = makeQrSecret();
    expect(s).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    const text = qrText("https://bitlogin.network", P, s);
    expect(text).toBe(`https://bitlogin.network/headset/#q1.${P}.${s}`);
    expect(readQrText(text)).toEqual({ phoneAt: "https://bitlogin.network", phoneKey: P, secret: s });
  });

  it("reads nothing that isn't Q1's address", () => {
    const s = makeQrSecret();
    for (const bad of [
      null,
      42,
      "",
      "hello",
      `https://bitlogin.network/pair/#q1.${P}.${s}`,
      `https://bitlogin.network/headset/#q2.${P}.${s}`,
      `https://bitlogin.network/headset/#q1.${P.slice(1)}.${s}`,
      `https://bitlogin.network/headset/#q1.${P.toUpperCase()}.${s}`,
      `https://bitlogin.network/headset/#q1.${P}.${s}x`,
      `https://bitlogin.network/headset/#q1.${P}.${s}.more`,
      `https://bitlogin.network/x/headset/#q1.${P}.${s}`,
      `javascript:alert(1)/headset/#q1.${P}.${s}`,
      `https://bitlogin.network/headset/#q1.${P}.${s}${" ".repeat(300)}`
    ]) {
      expect(readQrText(bad), String(bad)).toBeNull();
    }
  });

  it("tags an answer by the secret alone, the same each time and different for another secret", async () => {
    const s = makeQrSecret();
    expect(await qrTag(s)).toMatch(/^[0-9a-f]{32}$/u);
    expect(await qrTag(s)).toBe(await qrTag(s));
    expect(await qrTag(s)).not.toBe(await qrTag(makeQrSecret()));
  });
});

describe("the number on both screens (Q4)", () => {
  it("is four digits, the same on both sides, and changes with every part", async () => {
    const s = makeQrSecret();
    const n = "0".repeat(32);
    const right = await qrNumber(s, P, H, R, n);
    expect(right).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThan(10_000);
    expect(await qrNumber(s, P, H, R, n)).toBe(right);
    const others = await Promise.all([qrNumber(makeQrSecret(), P, H, R, n), qrNumber(s, H, P, R, n), qrNumber(s, P, R, H, n), qrNumber(s, P, H, R, "1".repeat(32))]);
    // Not all four by chance: each is 1 in 10,000.
    expect(others.filter((other) => other === right).length).toBeLessThan(2);
    expect(showQrNumber(7)).toBe("0007");
  });

  it("offers three different numbers, the right one among them", () => {
    for (let i = 0; i < 50; i++) {
      const choices = qrNumberChoices(4721);
      expect(choices).toHaveLength(3);
      expect(new Set(choices).size).toBe(3);
      expect(choices).toContain(4721);
      for (const c of choices) expect(c >= 0 && c < 10_000).toBe(true);
    }
  });
});

describe("a device's answer to the QR (Q3)", () => {
  const s = makeQrSecret();
  const event = (expires = NOW + 120) => ({ id: "e".repeat(64), kind: PAIR_KIND, pubkey: H, created_at: NOW, tags: [["nswp:pairq", "x"], ["expiration", String(expires)]], content: "sealed" });
  const plain = (o: Record<string, unknown>) => JSON.stringify({ s, site: "https://world.example", device: "Meta Quest Browser", ...o });

  it("is read for a world's signer, and for the whole account beside it or alone", () => {
    expect(readQrAnswer(event(), plain({ to: R }), s, NOW)).toMatchObject({ key: H, site: "https://world.example", device: "Meta Quest Browser", to: R, qr: true });
    expect(readQrAnswer(event(), plain({ to: R, account: P, page: "https://bitlogin.network" }), s, NOW)).toMatchObject({ to: R, account: P, page: "https://bitlogin.network" });
    expect(readQrAnswer(event(), plain({ site: "https://bitlogin.network", account: P, page: "https://bitlogin.network" }), s, NOW)).toMatchObject({ account: P, page: "https://bitlogin.network" });
    expect(readQrAnswer(event(), plain({ to: R, site: "https://forge.bitblocks.network", own: true }), s, NOW)?.own).toBe(true);
    expect(readQrAnswer(event(), plain({ to: R, own: true }), s, NOW)?.own).toBeUndefined();
  });

  it("is not read without this QR's secret, out of date, or naming no one to seal to", () => {
    expect(readQrAnswer(event(), plain({ to: R, s: makeQrSecret() }), s, NOW)).toBeNull();
    expect(readQrAnswer(event(), JSON.stringify({ site: "https://world.example", to: R }), s, NOW)).toBeNull();
    expect(readQrAnswer(event(NOW - 1), plain({ to: R }), s, NOW)).toBeNull();
    expect(readQrAnswer(event(NOW + 3600), plain({ to: R }), s, NOW)).toBeNull();
    expect(readQrAnswer(event(), plain({}), s, NOW)).toBeNull();
    // The account alone is for the asking page's own address only.
    expect(readQrAnswer(event(), plain({ account: P, page: "https://bitlogin.network" }), s, NOW)).toBeNull();
    expect(readQrAnswer(event(), plain({ to: R, site: "https://world.example/path" }), s, NOW)).toBeNull();
    expect(readQrAnswer(event(), "not json", s, NOW)).toBeNull();
    expect(readQrAnswer({ ...event(), kind: 1 }, plain({ to: R }), s, NOW)).toBeNull();
  });
});

describe("every wait on the way to a code ends (2026-12-16: \"It just says \"generating code\" and never actualy does it\")", () => {
  it("a wait that never answers ends with TookTooLong, at its time", async () => {
    vi.useFakeTimers();
    try {
      const never = within(new Promise<string>(() => {}), MAKE_CODE_MS);
      const caught = never.catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(MAKE_CODE_MS - 1);
      let settled = false;
      void caught.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await caught).toBeInstanceOf(TookTooLong);
    } finally {
      vi.useRealTimers();
    }
  });
  it("an answer, or an error, in time is passed on as it is", async () => {
    expect(await within(Promise.resolve("code"), 1000)).toBe("code");
    const boom = new Error("relays");
    await expect(within(Promise.reject(boom), 1000)).rejects.toBe(boom);
  });
  it("a scan is given longer than making a code, and both are bounded", () => {
    expect(SCAN_WAIT_MS).toBeGreaterThan(MAKE_CODE_MS);
    expect(MAKE_CODE_MS).toBeLessThanOrEqual(30_000);
    expect(SCAN_WAIT_MS).toBeLessThanOrEqual(120_000);
  });
});
