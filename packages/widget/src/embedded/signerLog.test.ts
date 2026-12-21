import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { checkSchema } from "../debug/log.js";
import { bitlogin, bitloginPage } from "../debug/bitlogin.js";
import { askGroup, createSignerLog, deviceOf, forgetSignerLog, loadSignerLog, workerWhy } from "./signerLog.js";
import type { SignerReply } from "./policy.js";

const store = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: vi.fn((k: string, v: string) => void kept.set(k, v)), removeItem: (k: string) => void kept.delete(k) };
};
const made = () => {
  let now = 1000;
  const s = store();
  return { s, log: createSignerLog(s, "Mozilla/5.0 (X11; Linux x86_64)", () => now), later: (ms: number) => void (now += ms) };
};

describe("the signer's debug log", () => {
  it("its lists hold only fixed words", () => {
    expect(() => (checkSchema(bitlogin), checkSchema(bitloginPage))).not.toThrow();
  });

  it("has no way to send anything", () => {
    for (const file of ["../debug/log.ts", "../debug/bitlogin.ts", "./signerLog.ts"])
      expect(readFileSync(new URL(file, import.meta.url), "utf8")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|postMessage|EventSource|import\(/);
  });

  it("a refusal is kept with its reason, and nothing of what was asked", () => {
    const { s, log, later } = made();
    log.began("secret-id", "sign");
    later(40);
    log.why("secret-id", "too-often");
    log.said({ t: "refused", id: "secret-id", words: "private words" });
    const kept = loadSignerLog(s)!;
    expect(kept.text).toContain("ask · ask sign · result refused · why too-often · ms 40 · since 0");
    expect(kept.text).not.toMatch(/secret-id|private words/);
    forgetSignerLog(s);
    expect(loadSignerLog(s)).toBeNull();
  });

  it("an answer is noted and nothing is written to storage", () => {
    const { s, log } = made();
    log.began("a", "pass");
    log.said({ t: "text", id: "a", text: "opened words" });
    expect(log.text()).toContain("ask pass · result answered");
    expect(log.text()).not.toContain("opened words");
    expect(s.setItem).not.toHaveBeenCalled();
  });

  it("a question is told apart: never shown, shown and timed out, said no, yes and then failed", () => {
    const { log, later } = made();
    const ask = (id: string) => (log.began(id, "buy"), log.said({ t: "asking", id }));
    ask("a");
    log.dropped("a", "time");
    ask("b");
    log.shown("b");
    log.shown("b");
    log.dropped("b", "time");
    ask("c");
    log.pressed("c", false);
    log.said({ t: "refused", id: "c" });
    ask("d");
    later(5);
    log.pressed("d", true);
    log.why("d", "worker-timed-out");
    log.said({ t: "refused", id: "d" });
    const lines = log.text().split("\n").slice(1).map((l) => l.replace(/^.*? ago · /, "").replace(/ · ms.*$/, ""));
    expect(lines).toEqual([
      "ask · ask money · result put-to-person", "question · ask money · state asked", "question · ask money · state never-shown",
      "ask · ask money · result put-to-person", "question · ask money · state asked", "question · ask money · state shown", "question · ask money · state timed-out",
      "ask · ask money · result put-to-person", "question · ask money · state asked", "question · ask money · state no",
      "ask · ask money · result put-to-person", "question · ask money · state asked", "question · ask money · state yes",
      "ask · ask money · result refused · why worker-timed-out"
    ]);
  });

  it("a page that asks in a loop can't make the browser write in one", () => {
    vi.useFakeTimers();
    try {
      const { s, log } = made();
      for (let i = 0; i < 500; i++) (log.began(`${i}`, "sign"), log.said({ t: "refused", id: `${i}` } as SignerReply));
      expect(s.setItem).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1000);
      expect(s.setItem).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(10_000);
      expect(s.setItem).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("two refusals in one second and then the frame closes: the second is kept too, and nothing is written twice", () => {
    vi.useFakeTimers();
    try {
      const { s, log } = made();
      const no = (id: string, why: "too-often" | "locked") => (log.began(id, "sign"), log.why(id, why), log.said({ t: "refused", id }));
      no("a", "too-often");
      no("b", "locked");
      expect(loadSignerLog(s)!.text).not.toContain("why locked");
      log.closing();
      expect(loadSignerLog(s)!.text).toContain("why locked");
      log.closing();
      vi.advanceTimersByTime(5000);
      expect(s.setItem).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the worker's failures are told apart by its client's own words, and a full store breaks nothing", () => {
    // The sentences are the client's (workerClient.ts): a change there must be made here.
    const client = readFileSync(new URL("../worker/workerClient.ts", import.meta.url), "utf8");
    expect(client).toContain("BitLogin's ${action} call timed out.");
    expect(workerWhy(new Error("BitLogin's signEvent call timed out."))).toBe("worker-timed-out");
    for (const words of ["The BitLogin crypto worker stopped unexpectedly.", "The BitLogin crypto worker sent an unreadable message."]) {
      expect(client).toContain(words);
      expect(workerWhy(new Error(words))).toBe("worker-stopped");
    }
    expect(workerWhy(new Error("anything else"))).toBe("worker-refused");
    const full = { setItem: () => { throw new Error("full"); } };
    const log = createSignerLog(full, "");
    log.began("a", "sign");
    expect(() => log.said({ t: "refused", id: "a" })).not.toThrow();
  });

  it("money is one word, a name it doesn't know is other, and only a certain device is named", () => {
    for (const t of ["wallet", "pay", "tip", "buy", "have", "walletSend"]) expect(askGroup(t)).toBe("money");
    expect(askGroup("constructor")).toBe("other");
    expect(deviceOf("Mozilla/5.0 (X11; Linux x86_64; Quest 3S) OculusBrowser/40 VR")).toBe("quest-3s");
    expect(deviceOf("Mozilla/5.0 (X11; Linux x86_64; Quest 3) OculusBrowser/40 VR")).toBeNull();
    expect(deviceOf("Mozilla/5.0 (Linux; Android 15) Mobile Safari")).toBe("phone");
  });
});
