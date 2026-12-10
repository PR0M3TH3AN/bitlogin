import { describe, expect, it } from "vitest";
import { createKeeper, KEEP_AFTER_MS, PING_MS, readFromKeeper, readToKeeper, type FromKeeper, type KeeperPort } from "./lockKeeper.js";

const IDLE = 15 * 60_000;
const key = (n: number) => new Uint8Array(32).fill(n);

function setup() {
  let at = 1_000_000;
  const keeper = createKeeper(() => at, IDLE);
  const frame = () => {
    const heard: FromKeeper[] = [];
    const port: KeeperPort = { post: (m) => heard.push(m) };
    keeper.connect(port);
    return { port, heard };
  };
  return { keeper, frame, pass: (ms: number) => (at += ms) };
}

describe("the lock-keeper", () => {
  it("gives the key opened in one world to the next world's frame, and to frames already open", () => {
    const { keeper, frame } = setup();
    const a = frame();
    const b = frame();
    keeper.message(a.port, { t: "hold", key: key(7) });
    expect(b.heard).toEqual([{ t: "key", key: key(7) }]);
    expect(a.heard).toEqual([]);
    const c = frame();
    expect(c.heard).toEqual([{ t: "key", key: key(7) }]);
  });

  it("hands out copies: a frame wiping its copy wipes nothing else", () => {
    const { keeper, frame } = setup();
    const a = frame();
    const sent = key(3);
    keeper.message(a.port, { t: "hold", key: sent });
    sent.fill(0);
    const b = frame();
    const got = (b.heard[0] as { key: Uint8Array }).key;
    got.fill(0);
    expect(frame().heard).toEqual([{ t: "key", key: key(3) }]);
  });

  it("Lock now in one world locks every other, and the next frame gets nothing", () => {
    const { keeper, frame } = setup();
    const a = frame();
    const b = frame();
    keeper.message(a.port, { t: "hold", key: key(1) });
    keeper.message(b.port, { t: "clear", why: "locked" });
    expect(a.heard).toEqual([{ t: "cleared", why: "locked" }]);
    expect(keeper.holds()).toBe(false);
    expect(frame().heard).toEqual([]);
  });

  it("the lock turned off is told as off, so the other worlds keep their session", () => {
    const { keeper, frame } = setup();
    const a = frame();
    const b = frame();
    keeper.message(a.port, { t: "hold", key: key(1) });
    keeper.message(a.port, { t: "clear", why: "off" });
    expect(b.heard.at(-1)).toEqual({ t: "cleared", why: "off" });
  });

  it("keeps the key while any frame answers, and five minutes after the last stops", () => {
    const { keeper, frame, pass } = setup();
    const a = frame();
    keeper.message(a.port, { t: "hold", key: key(2) });
    for (let i = 0; i < 20; i++) {
      pass(PING_MS);
      keeper.message(a.port, { t: "ping" });
      keeper.message(a.port, { t: "used" });
      keeper.sweep();
    }
    expect(keeper.holds()).toBe(true);
    // The frame closes: silent from here.
    pass(3 * PING_MS + 1);
    keeper.sweep();
    expect(keeper.frames()).toBe(0);
    pass(KEEP_AFTER_MS - 3 * PING_MS - 1000);
    keeper.sweep();
    expect(keeper.holds()).toBe(true);
    pass(3 * PING_MS + 2000);
    keeper.sweep();
    expect(keeper.holds()).toBe(false);
  });

  it("never locks sooner than today's idle rule, and locks every world once nothing has been used for it", () => {
    const { keeper, frame, pass } = setup();
    const a = frame();
    const b = frame();
    keeper.message(a.port, { t: "hold", key: key(4) });
    pass(IDLE - 1000);
    keeper.message(a.port, { t: "ping" });
    keeper.message(b.port, { t: "ping" });
    keeper.sweep();
    expect(keeper.holds()).toBe(true);
    // Used in world B: the idle time counts again from there, for both.
    keeper.message(b.port, { t: "used" });
    pass(IDLE - 1000);
    keeper.message(a.port, { t: "ping" });
    keeper.message(b.port, { t: "ping" });
    keeper.sweep();
    expect(keeper.holds()).toBe(true);
    pass(2000);
    keeper.sweep();
    expect(keeper.holds()).toBe(false);
    expect(a.heard.at(-1)).toEqual({ t: "cleared", why: "locked" });
    expect(b.heard.at(-1)).toEqual({ t: "cleared", why: "locked" });
  });

  it("takes only a 32-byte key, and reads nothing else as one", () => {
    expect(readToKeeper({ t: "hold", key: new Uint8Array(31) })).toBeNull();
    expect(readToKeeper({ t: "hold", key: Array.from(key(1)) })).toBeNull();
    expect(readToKeeper({ t: "clear", why: "now" })).toBeNull();
    expect(readToKeeper({ t: "get" })).toBeNull();
    expect(readFromKeeper({ t: "key", key: "AAAA" })).toBeNull();
    const { keeper, frame } = setup();
    const a = frame();
    keeper.message(a.port, { t: "hold", key: new Uint8Array(16) });
    expect(keeper.holds()).toBe(false);
  });
});
