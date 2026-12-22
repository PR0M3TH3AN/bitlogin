/**
 * BitLogin's own storage in a frame (docs/storage-access.md SA4a): taken up only in a Chromium-based browser, only
 * framed, wherever the browser grants it with no prompt (the owner, 2026-12-09: "No press"); asked only from a press.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

type Fake = {
  framed?: boolean;
  chromium?: boolean;
  api?: boolean;
  has?: boolean;
  permission?: "granted" | "prompt" | "denied";
  /** What requestStorageAccess does: give a handle, or refuse. */
  gives?: boolean;
};

function setUp(f: Fake) {
  const handle = { SharedWorker: vi.fn() };
  const request = vi.fn(async () => {
    if (!f.gives) throw new DOMException("Refused.", "NotAllowedError");
    return handle;
  });
  const top = {};
  vi.stubGlobal("window", f.framed === false ? Object.assign(top, { top }) : { top });
  if (f.framed === false) (globalThis.window as unknown as { top: unknown }).top = globalThis.window;
  vi.stubGlobal("document", { ...(f.api === false ? {} : { requestStorageAccess: request }), hasStorageAccess: async () => f.has === true });
  vi.stubGlobal("navigator", {
    ...(f.chromium === false ? {} : { userAgentData: { brands: [] } }),
    permissions: { query: async () => ({ state: f.permission ?? "prompt" }) }
  });
  return { request };
}

const fresh = async () => {
  vi.resetModules();
  return import("./storageAccess.js");
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("taking up BitLogin's own storage in a frame", () => {
  it("is taken up with no press where the browser grants it with no prompt (Chrome as it ships)", async () => {
    setUp({ has: true, gives: true });
    const sa = await fresh();
    expect(await sa.grantedStorageHandle()).not.toBeNull();
    expect(await sa.storageAccessState()).toBe("granted");
  });

  it("never asks the browser where it hasn't granted it already: no prompt on arrival, and the button is offered", async () => {
    const { request } = setUp({ has: false, permission: "prompt", gives: true });
    const sa = await fresh();
    expect(await sa.grantedStorageHandle()).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(await sa.storageAccessState()).toBe("ask");
  });

  it("offers no press where the browser says there is access already and gives no handle (Brave)", async () => {
    setUp({ has: true, gives: false });
    const sa = await fresh();
    expect(await sa.grantedStorageHandle()).toBeNull();
    expect(await sa.storageAccessState()).toBe("none");
  });

  it("takes up a permission the browser already holds for this frame", async () => {
    setUp({ has: false, permission: "granted", gives: true });
    const sa = await fresh();
    expect(await sa.grantedStorageHandle()).not.toBeNull();
  });

  it("is never offered outside a frame, outside a Chromium-based browser, or without the API (Safari, Firefox)", async () => {
    for (const f of [{ framed: false }, { chromium: false }, { api: false }] as Fake[]) {
      const { request } = setUp({ has: true, gives: true, ...f });
      const sa = await fresh();
      expect(sa.storageAccessOffered(), JSON.stringify(f)).toBe(false);
      expect(await sa.grantedStorageHandle()).toBeNull();
      expect(await sa.askStorageAccess()).toBe(false);
      expect(await sa.storageAccessState()).toBe("none");
      expect(request).not.toHaveBeenCalled();
    }
  });

  it("the press asks the browser, and is given the handle or not", async () => {
    const { request } = setUp({ has: false, gives: true });
    const sa = await fresh();
    expect(await sa.askStorageHandle()).not.toBeNull();
    expect(request).toHaveBeenCalledWith({ all: true });
    setUp({ has: false, gives: false });
    const refused = await fresh();
    expect(await refused.askStorageAccess()).toBe(false);
  });
});
