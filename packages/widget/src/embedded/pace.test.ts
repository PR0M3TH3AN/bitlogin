/** How often a site may ask for each thing. Room passes were raised on 2026-12-22 (the owner); everything else stands. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { takeKeptCount } from "../worker/keptCounts.js";
import { SESSIONS_AUTH_LIMITS, SESSIONS_OPEN_LIMITS, SESSIONS_SEND_LIMITS } from "../worker/sessionsRelay.js";
import { ACHIEVEMENT_LIMITS } from "./achievements.js";
import { BAG_ADD_LIMITS, BAG_LOOK_LIMITS } from "./bag.js";
import { FOLLOW_LIMITS } from "./follows.js";
import { MESSAGE_AUTH_WORLD_LIMITS, MESSAGE_WORLD_LIMITS, REACH_WORLD_LIMITS, UNWRAP_WORLD_LIMITS } from "./messages.js";
import { APP_LIMITS } from "./permissions.js";
import { ASK_LIMITS, createSignGate, SIGN_LIMITS } from "./policy.js";
import { SAVE_LIMITS } from "./saves.js";
import { SCORE_LIMITS } from "./scores.js";

type Pace = { burst: number; perMs: number; hourly: number };
const PASS: Pace = { burst: SIGN_LIMITS.passBurst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.passHourly };

describe("how often a site may ask", () => {
  it("ten loads in five minutes by somebody signed in who allowed the site: a pass each time, and one more as who they are changes", async () => {
    const held = new Map<string, string>();
    const store = { get: async (k: string) => held.get(k) ?? null, set: async (k: string, v: string) => void held.set(k, v) };
    const said: string[] = [];
    for (let load = 0; load < 10; load++) {
      // Each load is a page of its own, with nothing in memory.
      const memory = new Map<string, number[]>();
      for (const after of [0, 900]) said.push(await takeKeptCount({ store, memory, key: "pass:https://room.example", limits: PASS, outlives: true, write: true, now: () => load * 30_000 + after }));
    }
    expect(said).toEqual(Array(20).fill("ok"));
  });

  // What each may do in a minute and in an hour. A number here changes only by a decision of its own.
  const rest: [string, Pace, number, number][] = [
    ["a note or a reaction", SIGN_LIMITS, 3, 20],
    ["a question put to the person: a payment, a tip, a purchase, a file, a profile, a guest list", ASK_LIMITS, 2, 10],
    ["a save", SAVE_LIMITS, 6, 60],
    ["a score", SCORE_LIMITS, 6, 60],
    ["an achievement", ACHIEVEMENT_LIMITS, 6, 60],
    ["a follow", FOLLOW_LIMITS, 6, 60],
    ["an item for the bag", BAG_ADD_LIMITS, 3, 20],
    ["a look in the bag", BAG_LOOK_LIMITS, 6, 60],
    ["a private message", MESSAGE_WORLD_LIMITS, 10, 200],
    ["a private message opened", UNWRAP_WORLD_LIMITS, 600, 12_000],
    ["where somebody takes messages", REACH_WORLD_LIMITS, 3, 12],
    ["a message relay's sign-in", MESSAGE_AUTH_WORLD_LIMITS, 10, 60],
    ["the sessions relay's sign-in", SESSIONS_AUTH_LIMITS, 10, 60],
    ["a message to a session", SESSIONS_SEND_LIMITS, 20, 120],
    ["a session's message opened", SESSIONS_OPEN_LIMITS, 600, 12_000],
    ["an application, quietly", APP_LIMITS.quiet, 300, 6000],
    ["an application, in public", APP_LIMITS.public, 60, 1200],
    ["an application, with care", APP_LIMITS.sensitive, 30, 300],
    ["an application, reading", APP_LIMITS.read, 600, 12_000]
  ];
  it.each(rest)("%s is stopped where it was", (_what, pace, minute, hour) => {
    const taken = (gate: { take(at: number): boolean }, at: number, tries: number) => Array.from({ length: tries }, () => gate.take(at)).filter(Boolean).length;
    expect(taken(createSignGate(pace), 0, minute + 5)).toBe(minute);
    const gate = createSignGate(pace);
    let all = 0;
    for (let m = 0; m < 59; m++) all += taken(gate, m * 60_001, minute + 5);
    expect(all).toBe(hour);
  });

  it("only room passes are counted by the raised number", () => {
    const worker = readFileSync(new URL("../worker/cryptoWorker.ts", import.meta.url), "utf8");
    expect(worker.match(/SIGN_LIMITS\.passBurst|SIGN_LIMITS\.passHourly/gu)).toHaveLength(2);
    expect(worker).toContain("pass: { burst: SIGN_LIMITS.passBurst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.passHourly },");
    expect(worker).toContain("note: { burst: SIGN_LIMITS.burst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.hourly },");
    const signer = readFileSync(new URL("./signer.ts", import.meta.url), "utf8");
    expect(signer).not.toMatch(/passBurst|passHourly/u);
    // A guest's own asks, which stand in the signer itself.
    expect(signer).toContain("const GUEST_LIMITS = { burst: 10, perMs: 60_000, hourly: 60 } as const;");
  });
});
