import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { PUBLIC_SESSION_KEY, clearPublicSession, loadPublicSession, savePublicSession } from "./publicSession.js";

const PAGE = "../../demo/public/assets/words-box.js";
type Look = (() => Promise<void>) & { away(): void };
const { wordsBox } = (await import(/* @vite-ignore */ PAGE)) as { wordsBox: (box: { hidden: boolean }, read: () => Promise<unknown>) => Look };

/**
 * The box on My account about the 12 words ("BitLogin showed your 12 words when you made this account"): true only for
 * an account BitLogin keeps. It has a public record here; a guest and an extension's or a remote signer's key have none.
 */
describe("the box about the 12 words, on My account", () => {
  const kept = new Map<string, string>();
  const store = {
    get: (key: string) => Promise.resolve(kept.get(key)),
    set: (key: string, value: string) => Promise.resolve(void kept.set(key, value)),
    delete: (key: string) => Promise.resolve(void kept.delete(key))
  } as unknown as Parameters<typeof loadPublicSession>[0];
  const account = { pubkey: "a".repeat(64), npub: "npub1a" };
  const page = () => {
    const box = { hidden: true };
    return { box, look: wordsBox(box, () => loadPublicSession(store)) };
  };

  it("is hidden for a guest", async () => {
    kept.clear();
    kept.set("bitlogin:guest:v1:bitblocks.network", "a guest's own record");
    const { box, look } = page();
    await look();
    expect(box.hidden).toBe(true);
  });

  it("is shown for an account, and not before it is known who is there", async () => {
    kept.clear();
    await savePublicSession(store, account);
    const { box, look } = page();
    const looked = look();
    expect(box.hidden).toBe(true);
    await looked;
    expect(box.hidden).toBe(false);
  });

  it("is hidden for somebody signed in with a key BitLogin doesn't keep, and after signing out", async () => {
    kept.clear();
    await savePublicSession(store, account);
    const { box, look } = page();
    await look();
    // An extension's key or a remote signer's leaves no record of its own (publicSession.ts).
    await clearPublicSession(store);
    await look();
    expect(kept.has(PUBLIC_SESSION_KEY)).toBe(false);
    expect(box.hidden).toBe(true);
  });

  it("stays hidden where they signed out while it was looking, or nothing could be read", async () => {
    let answer: (who: unknown) => void = () => {};
    const box = { hidden: true };
    const look = wordsBox(box, () => new Promise((done) => (answer = done)));
    const first = look();
    look.away();
    answer(account);
    await first;
    expect(box.hidden).toBe(true);
    const failed = wordsBox(box, vi.fn().mockRejectedValue(new Error("no storage")));
    await failed();
    expect(box.hidden).toBe(true);
  });

  it("is hidden in the page as it is sent, and looked at at each opening, sign-in and sign-out", () => {
    const at = (path: string) => readFileSync(new URL(`../../demo/public/${path}`, import.meta.url), "utf8");
    expect(at("connect/index.html")).toMatch(/<div id="words-said" class="connect-warning" hidden>\s*<p>BitLogin showed your 12 words/u);
    const script = at("assets/connect.js");
    const open = script.slice(script.indexOf("const showAccount = () => {"), script.indexOf("let wantedOwn"));
    expect(open.match(/void lookAtWords\(\);/gu)).toHaveLength(2);
    expect(open.match(/lookAtWords\.away\(\);/gu)).toHaveLength(1);
  });
});
