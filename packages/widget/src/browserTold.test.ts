import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeNpub } from "@bitlogin/core/nostr";
import { CODE_TITLE, codeOnScreen, tellBrowser } from "./browserTold.js";

const KEY = "a".repeat(64);

/** A top-level page at `origin`, with BitBrowser's call where `call` is given. */
function page(origin: string, call?: (who: unknown) => Promise<unknown>) {
  const self: Record<string, unknown> = { location: { origin } };
  self.top = self;
  if (call) self.nswp = { signedIn: call };
  vi.stubGlobal("window", self);
  vi.stubGlobal("location", { origin });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("BitBrowser told who is signed in (nswp.signedIn, chromium 0034)", () => {
  it("is told the npub, and a name trimmed to the browser's 64 characters", () => {
    const heard: unknown[] = [];
    page("https://bitlogin.network", async (who) => void heard.push(who));
    tellBrowser(KEY, { name: `  ${"n".repeat(80)}  ` });
    tellBrowser(KEY);
    expect(heard).toEqual([{ npub: encodeNpub(KEY), name: "n".repeat(64) }, { npub: encodeNpub(KEY) }]);
  });

  it("is told the profile's picture, only as an https address with no credentials in it", () => {
    const heard: unknown[] = [];
    page("https://bitlogin.network", async (who) => void heard.push(who));
    tellBrowser(KEY, { name: "Ada", picture: "https://pics.example/ada.png" });
    tellBrowser(KEY, { picture: "http://pics.example/ada.png" });
    tellBrowser(KEY, { picture: "https://me:secret@pics.example/ada.png" });
    tellBrowser(KEY, { picture: "javascript:alert(1)" });
    expect(heard).toEqual([{ npub: encodeNpub(KEY), name: "Ada", picture: "https://pics.example/ada.png" }, { npub: encodeNpub(KEY) }, { npub: encodeNpub(KEY) }, { npub: encodeNpub(KEY) }]);
  });

  it("is told no one, as null", () => {
    const heard: unknown[] = [];
    page("https://bitlogin.network", async (who) => void heard.push(who));
    tellBrowser(null);
    expect(heard).toEqual([null]);
  });

  it("tells nothing for what isn't a public key, nor where the call is missing, nor from someone else's page", () => {
    const heard: unknown[] = [];
    page("https://bitlogin.network", async (who) => void heard.push(who));
    tellBrowser("npub1notahexkey");
    expect(heard).toEqual([]);
    page("https://bitlogin.network");
    expect(() => tellBrowser(KEY)).not.toThrow();
    page("https://world.example", async (who) => void heard.push(who));
    tellBrowser(KEY);
    expect(heard).toEqual([]);
  });

  it("is never told from a framed page", () => {
    const heard: unknown[] = [];
    page("https://bitlogin.network", async (who) => void heard.push(who));
    (globalThis.window as unknown as { top: unknown }).top = {};
    tellBrowser(KEY);
    expect(heard).toEqual([]);
  });

  it("a call that throws or refuses breaks nothing", async () => {
    page("https://bitlogin.network", () => {
      throw new Error("refused");
    });
    expect(() => tellBrowser(KEY)).not.toThrow();
    page("https://bitlogin.network", async () => Promise.reject(new Error("refused")));
    expect(() => tellBrowser(KEY)).not.toThrow();
    await new Promise((done) => setTimeout(done, 0));
  });
});

describe("BitBrowser told that a code for the phone is on screen, by the title (2026-12-23)", () => {
  const titled = (origin: string, title: string) => {
    page(origin);
    const doc = { title };
    vi.stubGlobal("document", doc);
    return doc;
  };

  it("is the agreed title while it shows, and the page's own again after", () => {
    expect(CODE_TITLE).toBe("Code for your phone · BitLogin");
    const doc = titled("https://login.bitportal.network", "BitLogin — My account");
    codeOnScreen(false);
    expect(doc.title).toBe("BitLogin — My account");
    codeOnScreen(true);
    codeOnScreen(true);
    expect(doc.title).toBe(CODE_TITLE);
    codeOnScreen(false);
    expect(doc.title).toBe("BitLogin — My account");
  });

  it("leaves a title the page gave itself meanwhile", () => {
    const doc = titled("https://bitlogin.network", "before");
    codeOnScreen(true);
    doc.title = "You're signed in";
    codeOnScreen(false);
    expect(doc.title).toBe("You're signed in");
  });

  it("never touches a site's title, nor a framed page's", () => {
    const doc = titled("https://world.example", "A world");
    codeOnScreen(true);
    expect(doc.title).toBe("A world");
    const framed = titled("https://bitlogin.network", "panel");
    (globalThis.window as unknown as { top: unknown }).top = {};
    codeOnScreen(true);
    expect(framed.title).toBe("panel");
  });
});
