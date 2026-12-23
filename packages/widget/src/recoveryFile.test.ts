import { describe, expect, it } from "vitest";
import { buildRecoveryPhraseText, phraseInFile, phraseTyped } from "./recoveryFile.js";
import { readRestoreFile, readWordsFile } from "./restoreFile.js";

const words = ["abandon", "ability", "able", "about", "above", "absent", "absorb", "abstract", "absurd", "abuse", "access", "accident"];
const npub = `npub1${"q".repeat(58)}`;
const text = (more: Partial<Parameters<typeof buildRecoveryPhraseText>[0]> = {}) =>
  buildRecoveryPhraseText({ phrase: words.join(" "), npub, loginName: "ada", imported: false, savedOn: new Date(2026, 11, 3), ...more });
const flat = (t: string) => t.replace(/\s+/gu, " ");

describe("the recovery phrase's file", () => {
  it("holds the twelve words, numbered, in order, each once as a word of its own line", () => {
    const listed = [...text().matchAll(/^\s*(\d+)\. ([a-z]+)\r$/gmu)].map((m) => [Number(m[1]), m[2]]);
    expect(listed).toEqual(words.map((word, i) => [i + 1, word]));
  });

  it("reads the same everywhere: plain characters, Windows line ends, short lines", () => {
    for (const t of [text(), text({ loginName: "" }), text({ imported: true }), text({ imported: true, loginName: "" })]) {
      expect(t).toMatch(/^[\r\n\x20-\x7e]+$/u);
      expect(t.replace(/\r\n/gu, "")).not.toMatch(/[\r\n]/u);
      for (const line of t.split("\r\n")) expect(line.length, line).toBeLessThanOrEqual(65);
    }
  });

  it("says whose it is, when it was saved, what it is for and how it is used", () => {
    const t = flat(text());
    expect(t).toContain("Login name: ada");
    expect(t).toContain(npub);
    expect(t).toContain("Saved on: 2026-12-03");
    expect(t).toContain("the only way back into your BitLogin account if you forget your login name or password, or if every relay loses your account");
    expect(t).toContain('Press "Sign in", then "Forgot password?"');
    expect(t).toContain("saved wallet connections don't come back");
  });

  it("goes back in as it stands: its lines pasted into a field that drops the line ends", () => {
    const all = text().split("\r\n");
    const from = all.findIndex((line) => line.startsWith(" 1. "));
    const lines = all.slice(from, from + 12);
    expect(phraseTyped(lines.join(""))).toBe(words.join(" "));
    expect(phraseTyped(lines.join("\r\n"))).toBe(words.join(" "));
    // As typed before, and as a phone's keyboard may leave it.
    for (const typed of [words.join(" "), `  ${words.join("  ")} `, words.join(", "), words.join("\u00a0")]) expect(phraseTyped(typed)).toBe(words.join(" "));
    // Never a word made out of two, nor one lost.
    expect(phraseTyped("abandon1ability")).toBe("abandon ability");
  });

  it("chosen where an export file is asked for, its words are read, and only when all 12 stand there in order", () => {
    const phrase = words.join(" ");
    for (const file of [text(), text({ loginName: "" }), text({ imported: true })]) {
      expect(readRestoreFile(file)).toEqual({ kind: "phrase", phrase });
      // Saved again by another program: other line ends, a mark at its start, spaces left at the ends of lines.
      expect(readRestoreFile(file.replaceAll("\r\n", "\n"))).toEqual({ kind: "phrase", phrase });
      expect(readRestoreFile(`\ufeff${file.replaceAll("\r\n", "  \r\n")}`)).toEqual({ kind: "phrase", phrase });
    }
    // A word gone, two changed round, or two on a line: nothing is guessed, and it says where to type them.
    const lines = text().split("\r\n");
    const at = lines.findIndex((line) => /^ *3\. /u.test(line));
    const gone = lines.filter((_line, i) => i !== at);
    const round = lines.map((line, i) => (i === at ? lines[at + 1]! : i === at + 1 ? lines[at]! : line));
    const two = lines.map((line, i) => (i === at ? `${line} ${words[0]}` : line));
    for (const broken of [gone, round, two]) {
      expect(phraseInFile(broken.join("\r\n"))).toBeNull();
      expect(readRestoreFile(broken.join("\r\n"))).toMatchObject({ kind: "unknown", why: expect.stringContaining("Forgot password?") });
    }
    // Chosen where the words are typed, the same.
    expect(readWordsFile(text())).toEqual({ phrase });
    expect(readWordsFile(gone.join("\r\n"))).toEqual({ why: expect.stringContaining("type them here") });
    // Another file that only quotes the title is not one.
    expect(phraseInFile(`Notes\n${text()}`)).toBeNull();
  });

  it("names the passkey where one signs in, and no login name nobody chose", () => {
    const t = flat(text({ loginName: "" }));
    expect(t).toContain("You sign in with: a passkey");
    expect(t).toContain("if you lose your passkey, or if every relay loses your account");
    expect(t).not.toContain("Login name:");
  });

  it("never calls the words the only way back where the key was brought along", () => {
    const t = flat(text({ imported: true }));
    expect(t).not.toContain("the only way back");
    expect(t).toContain("these words don't contain it. If every relay loses your account, only that private key brings it back");
  });
});
