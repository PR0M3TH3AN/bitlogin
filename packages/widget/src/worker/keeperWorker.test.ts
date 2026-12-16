import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dropKeeper, hasKeeper, takeKeeperPort } from "./keeperLink.js";
import { KEEPER_FILE, LEGACY_KEEPER_NAME, LOCK_IDLE_SEC, LOCK_KEEPER_NAME, PING_MS } from "./lockKeeper.js";
import { LOCK_LIMITS } from "./lock.js";

const here = (name: string) => readFileSync(join(__dirname, name), "utf8");
const importsOf = (source: string) => [...source.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gmu)].map((m) => m[1]);

/** The lock-keeper as its own classic script (docs/backlog/phone-sign-in-reliable.md K1.2). */
describe("the lock-keeper's own script", () => {
  it("is built as one classic script with nothing but the keeper: no module, no imports, no crypto worker", () => {
    // The script imports the keeper alone, and the keeper imports nothing: the bundle can hold nothing else.
    expect(importsOf(here("keeperWorker.ts"))).toEqual(["./lockKeeper.js"]);
    expect(importsOf(here("lockKeeper.ts"))).toEqual([]);
    const config = readFileSync(join(__dirname, "..", "..", "vite.keeper.config.ts"), "utf8");
    expect(config).toMatch(/formats:\s*\["iife"\]/u);
    expect(config).toContain('"bitlogin-lock-keeper.js"');
    expect(config).toMatch(/emptyOutDir:\s*false/u);
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8")) as { scripts: { build: string } };
    expect(pkg.scripts.build).toContain("vite build -c vite.keeper.config.ts");
    expect(KEEPER_FILE).toBe("bitlogin-lock-keeper.js");
  });

  it("is started under a new name, never the crypto worker's old one, and keeps the lock's idle time", () => {
    expect(LOCK_KEEPER_NAME).not.toBe(LEGACY_KEEPER_NAME);
    expect(LOCK_IDLE_SEC).toBe(LOCK_LIMITS.idleSec);
    const client = here("workerClient.ts");
    // Classic: started with no `type`, from its own file, and its error listened for.
    const start = client.slice(client.indexOf("function keeperPort"), client.indexOf("const ownPage"));
    expect(start).toContain("new URL(KEEPER_FILE, workerUrl)");
    expect(start).not.toContain('type: "module"');
    expect(start).toMatch(/addEventListener\("error", gone/u);
  });
});

describe("a keeper that never loaded", () => {
  afterEach(() => {
    dropKeeper();
    vi.useRealTimers();
  });

  it("is dropped: its port closed, no more pings, and the frame keeps its own lock", () => {
    vi.useFakeTimers();
    const sent: unknown[] = [];
    let closed = false;
    const port = { postMessage: (m: unknown) => sent.push(m), addEventListener: () => {}, start: () => {}, close: () => (closed = true) } as unknown as MessagePort;
    takeKeeperPort(port);
    expect(hasKeeper()).toBe(true);
    vi.advanceTimersByTime(PING_MS);
    expect(sent).toEqual([{ t: "ping" }, { t: "ping" }]);
    dropKeeper();
    expect(closed).toBe(true);
    expect(hasKeeper()).toBe(false);
    vi.advanceTimersByTime(PING_MS * 5);
    expect(sent).toHaveLength(2);
  });
});
