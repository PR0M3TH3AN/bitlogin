/**
 * BitLogin's passkey window (docs/one-site-login.md, "Firefox: the passkey window"): which pages use it, what an ask
 * may name, and how the window answers, with a stand-in for the window and its opener.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { passkeyWindowAt, readPasskeyAnswer, relatedOriginsSaid, PASSKEY_KIND } from "./passkeyWindowAsk.js";
import { passkeyStoresLine } from "./passkey.js";
import { passkeyAskerFor, passkeyAskLine, readPasskeyAsk, servePasskeyWindow, type PasskeyWindowView } from "./passkeyWindowAnswer.js";

const NEW = "https://login.bitportal.network";
const OLD = "https://bitlogin.network";
const PRF = "A".repeat(43);

describe("which pages ask BitLogin's passkey window", () => {
  it("login.bitportal.network asks bitlogin.network, and bitlogin.network itself never uses a window", () => {
    expect(passkeyWindowAt(NEW)).toBe(OLD);
    expect(passkeyWindowAt(OLD)).toBe("");
    expect(passkeyWindowAt("https://bitportal.network")).toBe("");
    expect(passkeyWindowAt("https://evil.example")).toBe("");
    // A page naming a window is heard only at a local copy, naming another local address.
    expect(passkeyWindowAt("https://evil.example", "http://127.0.0.1:5")).toBe("");
    expect(passkeyWindowAt(OLD, "http://127.0.0.1:5")).toBe("");
    expect(passkeyWindowAt("http://127.0.0.1:4", "https://evil.example")).toBe("");
    expect(passkeyWindowAt("http://127.0.0.1:4", "http://127.0.0.1:4")).toBe("");
    expect(passkeyWindowAt("http://127.0.0.1:4", "http://127.0.0.1:5/x")).toBe("http://127.0.0.1:5");
  });

  it("the browser's own word that it can use another address's passkeys is the only way past the window", () => {
    expect(relatedOriginsSaid({ relatedOrigins: true })).toBe(true);
    expect(relatedOriginsSaid({ relatedOrigins: "true" })).toBe(false);
    expect(relatedOriginsSaid({ relatedOrigins: false })).toBe(false);
    expect(relatedOriginsSaid({})).toBe(false);
    expect(relatedOriginsSaid(null)).toBe(false);
  });
});

describe("what an ask may name, and what an answer may carry", () => {
  it("one of four by name; a salt, an rpId or a challenge sent with it is never read", () => {
    expect(readPasskeyAsk({ ask: "sign-in", salt: "x", rpId: "evil.example", challenge: "y", publicKey: {} })).toEqual({ ask: "sign-in" });
    expect(readPasskeyAsk({ ask: "sign-up" })).toEqual({ ask: "sign-up" });
    expect(readPasskeyAsk({ ask: "lock-add", id: "ignored-here-0000" })).toEqual({ ask: "lock-add" });
    expect(readPasskeyAsk({ ask: "lock-open", id: "AbCdEfGhIjKlMnOp" })).toEqual({ ask: "lock-open", id: "AbCdEfGhIjKlMnOp" });
    // The lock's prompt only for one passkey, named.
    expect(readPasskeyAsk({ ask: "lock-open" })).toBeNull();
    expect(readPasskeyAsk({ ask: "lock-open", id: "not base64url!" })).toBeNull();
    expect(readPasskeyAsk({ ask: "sign" })).toBeNull();
    expect(readPasskeyAsk({ ask: "get" })).toBeNull();
    expect(readPasskeyAsk(null)).toBeNull();
  });

  it("an answer is 32 bytes of PRF output, and for a new lock passkey its id", () => {
    expect(readPasskeyAnswer({ prf: PRF })).toEqual({ prf: PRF });
    expect(readPasskeyAnswer({ prf: PRF, credentialId: "AbCdEfGhIjKlMnOp" })).toEqual({ prf: PRF, credentialId: "AbCdEfGhIjKlMnOp" });
    expect(readPasskeyAnswer({ prf: "A".repeat(42) })).toBeNull();
    expect(readPasskeyAnswer({ prf: PRF, credentialId: "x" })).toBeNull();
    expect(readPasskeyAnswer({ prf: 5 })).toBeNull();
  });

  it("says who asked and for what, in one line", () => {
    expect(passkeyAskLine(NEW, "sign-in")).toBe("BitPortal (login.bitportal.network) is asking to use your BitLogin passkey to sign you in.");
    expect(passkeyAskLine(NEW, "lock-open")).toBe("BitPortal (login.bitportal.network) is asking to use your BitLogin passkey to open your BitLogin lock.");
    expect(passkeyAskLine(NEW, "lock-add")).toBe("BitPortal (login.bitportal.network) is asking to use your BitLogin passkey to add this device's unlock to your BitLogin lock.");
    expect(passkeyAskLine("http://127.0.0.1:4", "sign-up")).toBe("127.0.0.1:4 is asking to use your BitLogin passkey to make your BitLogin account with a new passkey.");
  });
});

describe("the window's answer", () => {
  type Posted = { message: Record<string, unknown>; to: string };
  let listener: ((e: MessageEvent) => void) | null;
  let posted: Posted[];
  let opener: { closed: boolean; postMessage: (m: Record<string, unknown>, to: string) => void };
  let win: Record<string, unknown>;
  let view: PasskeyWindowView & { lines: string[]; closed: number; press: (() => void) | null };

  beforeEach(() => {
    vi.useFakeTimers();
    listener = null;
    posted = [];
    opener = { closed: false, postMessage: (message, to) => void posted.push({ message, to }) };
    win = { opener, location: { origin: OLD }, addEventListener: (_t: string, fn: (e: MessageEvent) => void) => void (listener = fn) };
    win.parent = win;
    view = { lines: [], closed: 0, press: null, say: (t) => void view.lines.push(t), needPress: (go) => void (view.press = go), close: () => void view.closed++ };
  });
  afterEach(() => vi.useRealTimers());

  const ask = (from: string, data: Record<string, unknown>, source: unknown = opener) => listener!({ source, origin: from, data: { bitlogin: PASSKEY_KIND, t: "ask", ...data } } as unknown as MessageEvent);
  const answers = () => posted.filter((p) => p.message.t !== "ready");

  it("answers login.bitportal.network's ask, with BitLogin's own prompt, to that address only", async () => {
    const run = vi.fn(async () => ({ prf: PRF }));
    servePasskeyWindow(view, win as unknown as Window, run);
    expect(posted[0]).toEqual({ message: { bitlogin: PASSKEY_KIND, t: "ready" }, to: NEW });
    ask(NEW, { ask: "sign-in", salt: "ignored" });
    await vi.runAllTimersAsync();
    expect(run).toHaveBeenCalledWith("sign-in", undefined);
    expect(answers()).toEqual([{ message: { bitlogin: PASSKEY_KIND, t: "done", prf: PRF }, to: NEW }]);
    expect(view.lines[0]).toBe("BitPortal (login.bitportal.network) is asking to use your BitLogin passkey to sign you in.");
    expect(view.closed).toBe(1);
    // One prompt: a second ask is not heard.
    ask(NEW, { ask: "sign-in" });
    await vi.runAllTimersAsync();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("says nothing to any other address: every message goes to login.bitportal.network, and another's ask gets no answer and no prompt", async () => {
    const run = vi.fn(async () => ({ prf: PRF }));
    servePasskeyWindow(view, win as unknown as Window, run);
    ask("https://evil.example", { ask: "sign-in" });
    ask(OLD, { ask: "sign-in" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(run).not.toHaveBeenCalled();
    expect(answers()).toEqual([]);
    expect(posted.length).toBeGreaterThan(1);
    expect(posted.every((p) => p.to === NEW)).toBe(true);
    expect(view.lines.some((line) => line.includes("is asking"))).toBe(false);
    // Still waiting for its own asker, which is then answered.
    ask(NEW, { ask: "sign-in" });
    await vi.runAllTimersAsync();
    expect(answers()).toEqual([{ message: { bitlogin: PASSKEY_KIND, t: "done", prf: PRF }, to: NEW }]);
  });

  it("a window anywhere but bitlogin.network, or a local copy naming another, answers nobody", () => {
    expect(passkeyAskerFor(OLD)).toBe(NEW);
    expect(passkeyAskerFor(OLD, "https://evil.example")).toBe(NEW);
    expect(passkeyAskerFor(NEW)).toBe("");
    expect(passkeyAskerFor("https://evil.example", "https://evil.example")).toBe("");
    expect(passkeyAskerFor("http://localhost:4", "https://evil.example")).toBe("");
    expect(passkeyAskerFor("http://localhost:4", "http://localhost:4")).toBe("");
    expect(passkeyAskerFor("http://localhost:4", "http://localhost:5")).toBe("http://localhost:5");
    const elsewhere: Record<string, unknown> = { ...win, location: { origin: NEW } };
    elsewhere.parent = elsewhere;
    servePasskeyWindow(view, elsewhere as unknown as Window, vi.fn());
    expect(posted).toEqual([]);
    expect(listener).toBeNull();
  });

  it("hears only its opener, never a parent or another window", async () => {
    const run = vi.fn(async () => ({ prf: PRF }));
    servePasskeyWindow(view, win as unknown as Window, run);
    ask(NEW, { ask: "sign-in" }, { closed: false });
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).not.toHaveBeenCalled();
    // Framed, it does nothing at all.
    const framed = { ...win, parent: {} };
    listener = null;
    servePasskeyWindow(view, framed as unknown as Window, run);
    expect(listener).toBeNull();
    // With no opener, nothing either.
    servePasskeyWindow(view, { ...win, opener: null, parent: undefined } as unknown as Window, run);
    expect(run).not.toHaveBeenCalled();
  });

  it("posts nothing where the opener went away during the prompt, and closes", async () => {
    let finish!: (v: { prf: string }) => void;
    const run = vi.fn(() => new Promise<{ prf: string }>((done) => (finish = done)));
    servePasskeyWindow(view, win as unknown as Window, run);
    ask(NEW, { ask: "sign-in" });
    opener.closed = true;
    finish({ prf: PRF });
    await vi.runAllTimersAsync();
    expect(answers()).toEqual([]);
    expect(view.closed).toBe(1);
  });

  it("closes where the opener went away before it asked", async () => {
    servePasskeyWindow(view, win as unknown as Window, vi.fn());
    opener.closed = true;
    await vi.advanceTimersByTimeAsync(400);
    expect(view.closed).toBe(1);
  });

  it("shows one button where the browser refuses a prompt without a press; a cancel is said as a cancel", async () => {
    const refused = Object.assign(new Error("needs a press"), { name: "NotAllowedError" });
    const run = vi.fn().mockRejectedValueOnce(refused).mockResolvedValueOnce({ prf: PRF });
    servePasskeyWindow(view, win as unknown as Window, run);
    ask(NEW, { ask: "lock-open", id: "AbCdEfGhIjKlMnOp" });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.press).not.toBeNull();
    expect(answers()).toEqual([]);
    view.press!();
    await vi.runAllTimersAsync();
    expect(run).toHaveBeenLastCalledWith("lock-open", "AbCdEfGhIjKlMnOp");
    expect(answers()).toEqual([{ message: { bitlogin: PASSKEY_KIND, t: "done", prf: PRF }, to: NEW }]);
  });

  it("a person's cancel, after a while, is said and not offered again", async () => {
    const run = vi.fn(async () => {
      await new Promise((done) => setTimeout(done, 2000));
      throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" });
    });
    servePasskeyWindow(view, win as unknown as Window, run);
    ask(NEW, { ask: "sign-in" });
    await vi.runAllTimersAsync();
    expect(view.press).toBeNull();
    expect(answers()).toEqual([{ message: expect.objectContaining({ t: "failed", name: "NotAllowedError" }), to: NEW }]);
    expect(view.closed).toBe(1);
  });
});

describe("which passkey stores work, said where a passkey failed", () => {
  it("on a Linux desktop names Bitwarden's extension and a security key, and says KeePassXC can't yet; elsewhere nothing", () => {
    const line = passkeyStoresLine("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
    expect(line).toContain("Bitwarden");
    expect(line).toContain("YubiKey");
    expect(line).toContain("KeePassXC's passkeys can't be used yet");
    expect(passkeyStoresLine("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0")).toBe(line);
    expect(passkeyStoresLine("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36")).toBe("");
    expect(passkeyStoresLine("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36")).toBe("");
    expect(passkeyStoresLine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15")).toBe("");
  });
});

