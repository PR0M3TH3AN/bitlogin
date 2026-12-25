import { describe, expect, it } from "vitest";
import { createOwnPace, OWN_PACE } from "./ownPace.js";
import { SUGGESTED_SERVER } from "./tree.js";

const START = Date.UTC(2026, 11, 25, 9);
function browser() {
  const box = new Map<string, string>();
  const how = { now: START, broken: false };
  const store = {
    get: async (key: string) => box.get(key),
    set: async (key: string, value: string) => {
      if (how.broken) throw new Error("full");
      box.set(key, value);
    }
  };
  return { box, how, page: () => createOwnPace({ store, key: "k", now: () => how.now }) };
}
/** As fast as it is allowed to: ten, then a minute's wait. */
const many = async (b: ReturnType<typeof browser>, pace: ReturnType<ReturnType<typeof browser>["page"]>, says?: { used: number; of: number }, server = SUGGESTED_SERVER) => {
  for (let sent = 0; ; ) {
    const wait = await pace.take(server, says);
    if (!wait) sent++;
    else if (wait.why === "slow") b.how.now += 61_000;
    else return { sent, wait };
  }
};

describe("how often a site's own files go", () => {
  it("is ten a minute, also after the page is loaded again", async () => {
    const b = browser();
    const first = b.page();
    for (let i = 0; i < 6; i++) expect(await first.take("https://files.example")).toBeNull();
    const again = b.page();
    for (let i = 0; i < 4; i++) expect(await again.take("https://files.example")).toBeNull();
    expect(await again.take("https://files.example")).toEqual({ why: "slow", after: 60 });
    // What was turned away isn't counted for the day.
    expect(await again.today()).toEqual({ used: 10, of: OWN_PACE.unsaid.other });
    b.how.now += 61_000;
    expect(await again.take("https://files.example")).toBeNull();
  });

  it("is a share of what the server takes in a day, and starts again at midnight UTC", async () => {
    const b = browser();
    const { sent, wait } = await many(b, b.page(), { used: 3, of: 100 });
    expect(sent).toBe(60);
    expect(b.how.now + wait.after * 1000).toBe(Date.UTC(2026, 11, 26));
    expect(await b.page().take(SUGGESTED_SERVER, { used: 3, of: 100 })).toMatchObject({ why: "too-many-today" });
    b.how.now += wait.after * 1000;
    expect(await b.page().today()).toBeUndefined();
    expect(await b.page().take(SUGGESTED_SERVER, { used: 0, of: 100 })).toBeNull();
  });

  it("is the smaller share at BitRelay where it says nothing", async () => {
    const b = browser();
    expect((await many(b, b.page())).sent).toBe(12);
    // Said since, as after the allowance was claimed: the rest of the larger share is there at once.
    expect((await many(b, b.page(), { used: 12, of: 100 })).sent).toBe(48);
  });

  it("still counts where the browser keeps nothing", async () => {
    const b = browser();
    b.how.broken = true;
    const pace = b.page();
    expect((await many(b, pace)).sent).toBe(12);
    expect(b.box.size).toBe(0);
  });

  it("counts each server by itself, so going to and fro between two gives neither a new day", async () => {
    const b = browser();
    expect((await many(b, b.page())).sent).toBe(12);
    b.how.now += 61_000;
    expect(await b.page().take("https://files.example")).toBeNull();
    expect(await b.page().today()).toEqual({ used: 1, of: OWN_PACE.unsaid.other });
    expect(await b.page().take(SUGGESTED_SERVER)).toMatchObject({ why: "too-many-today" });
    await b.page().back(SUGGESTED_SERVER);
    expect(await b.page().take(SUGGESTED_SERVER)).toBeNull();
  });
});
