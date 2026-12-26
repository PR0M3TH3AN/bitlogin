import { describe, expect, it } from "vitest";
import { refusalWords } from "./refusalWords.js";
import { SUGGESTED_SERVER } from "./tree.js";

const bitRelay = (says: Parameters<typeof refusalWords>[1], size = 1000) => refusalWords(SUGGESTED_SERVER, says, size);

describe("why a file server didn't take a file", () => {
  it("full storage: more is offered only where there is more to get", () => {
    expect(bitRelay({ code: "room-full", room: { used: 4_900_000, of: 5_000_000 } })).toBe("Your BitRelay storage is full. Delete something, or get more storage for free in My account.");
    expect(bitRelay({ code: "room-full", room: { used: 25_000_000, of: 25_000_000 } })).toBe("Your BitRelay storage is full. Delete something, then try again.");
    expect(bitRelay({ code: "room-full" })).toBe("Your BitRelay storage is full. Delete something, then try again.");
    expect(refusalWords("https://files.example", { code: "room-full", room: { used: 1, of: 2 } }, 1000)).toBe("Your files.example storage is full. Delete something, then try again.");
  });

  it("a day used up: when it starts again, and that a small file may still go after a larger one was refused", () => {
    expect(bitRelay({ code: "daily-key", after: 5 * 3600 - 1 })).toBe("BitRelay takes no more files from you today. Try again in 5 hours.");
    expect(bitRelay({ code: "daily-key" })).toBe("BitRelay takes no more files from you today. Try again tomorrow.");
    expect(bitRelay({ code: "daily-key", after: 60 }, 100_001)).toBe("BitRelay takes no more files of this size from you today. Try again in an hour. A small file may still go now.");
    expect(bitRelay({ code: "daily-network", after: 7200 })).toBe("BitRelay takes no more files from your network today. Try again in 2 hours.");
    expect(bitRelay({ code: "daily-all" })).toBe("BitRelay takes no more files from anyone today. Try again tomorrow.");
  });

  it("too large, with the largest it takes", () => {
    expect(bitRelay({ code: "file-size", limit: 2_000_000 })).toBe("That file is too large for BitRelay, which takes files up to 2.0 MB.");
    expect(bitRelay({ code: "file-size" })).toBe("That file is too large for BitRelay.");
  });

  it("nothing of its own where the server gave no word, or one not known here", () => {
    expect(bitRelay({})).toBeNull();
    expect(bitRelay({ code: "something-new" })).toBeNull();
  });
});
