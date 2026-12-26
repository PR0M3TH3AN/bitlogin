import { describe, expect, it } from "vitest";
import { refusalWords } from "./refusalWords.js";
import { SUGGESTED_SERVER } from "./tree.js";

const bitRelay = (says: Parameters<typeof refusalWords>[1], size = 1000) => refusalWords(SUGGESTED_SERVER, says, size)?.words;

describe("why a file server didn't take a file", () => {
  it("full storage: more is offered only where there is more to get", () => {
    expect(refusalWords(SUGGESTED_SERVER, { code: "room-full", room: { used: 4_900_000, of: 5_000_000 } }, 1000)).toEqual({ words: "Your BitRelay storage is full. Get more for free in My account, or delete something.", more: true });
    for (const says of [{ code: "room-full", room: { used: 25_000_000, of: 25_000_000 } }, { code: "room-full" }]) expect(refusalWords(SUGGESTED_SERVER, says, 1000)).toEqual({ words: "Your BitRelay storage is full. Delete something, then try again." });
    expect(refusalWords("https://files.example", { code: "room-full", room: { used: 1, of: 2 } }, 1000)).toEqual({ words: "Your files.example storage is full. Delete something, then try again." });
  });

  it("a day used up: when it starts again, and that a small file may still go after a larger one was refused", () => {
    expect(bitRelay({ code: "daily-key", after: 5 * 3600 - 1 })).toBe("BitRelay takes no more files from you today. Try again in 5 hours.");
    expect(bitRelay({ code: "daily-key" })).toBe("BitRelay takes no more files from you today. Try again tomorrow.");
    expect(bitRelay({ code: "daily-key", after: 5 * 3600 }, 100_001)).toBe("BitRelay takes no more large files from you today. Try again in 5 hours. Files under 100 KB may still go.");
    expect(bitRelay({ code: "daily-network", after: 7200 })).toBe("Too many files were saved from the network you're on today. Try again in 2 hours.");
    expect(bitRelay({ code: "daily-network" })).toBe("Too many files were saved from the network you're on today. Try again tomorrow.");
    expect(bitRelay({ code: "daily-all", after: 3600 })).toBe("BitRelay takes no more files from anyone today. Try again in 1 hour.");
  });

  it("minutes under an hour, and never none", () => {
    const at = (after: number) => /Try again in (.*)\./u.exec(bitRelay({ code: "daily-key", after })!)![1];
    expect([0, 1, 60, 61, 3540, 3541, 3600, 3601].map(at)).toEqual(["1 minute", "1 minute", "1 minute", "2 minutes", "59 minutes", "1 hour", "1 hour", "2 hours"]);
  });

  it("too large: the file's size and the largest it takes, never the same for both", () => {
    expect(bitRelay({ code: "file-size", limit: 2_000_000 }, 14_300_000)).toBe("This file is 14 MB. BitRelay takes files up to 2 MB.");
    expect(bitRelay({ code: "file-size", limit: 2_000_000 }, 2_400_000)).toBe("This file is 2.4 MB. BitRelay takes files up to 2 MB.");
    expect(bitRelay({ code: "file-size", limit: 2_000_000 }, 2_000_028)).toBe("This file is just over 2 MB. BitRelay takes files up to 2 MB.");
    expect(bitRelay({ code: "file-size" })).toBe("This file is too large for BitRelay.");
  });

  it("nothing of its own where the server gave no word, or one not known here", () => {
    expect(refusalWords(SUGGESTED_SERVER, {}, 1000)).toBeNull();
    expect(refusalWords(SUGGESTED_SERVER, { code: "something-new" }, 1000)).toBeNull();
  });
});
