import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closedOn, endedAs } from "./openAsk.js";
import { handoffMessage, readHandoffMessage } from "./policy.js";

const PATH = "../../../demo/public/assets/endings.js";
interface Ending { tick: boolean; said: string; small: string; again: string; closeMs: number | null }
const { endingOf, heardAs, toldOf } = (await import(/* @vite-ignore */ PATH)) as { endingOf: (of: Record<string, unknown>) => Ending; toldOf: (what: string, how?: string) => { ended: string } | null; heardAs: (what: string | undefined, ok: boolean | null) => string };
const page = readFileSync(new URL("../../../demo/public/assets/connect.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../../../demo/public/connect/index.html", import.meta.url), "utf8");
const KINDS = ["signin", "agents", "files", "follow", "unfollow", "post", "remove", "look", "item", "guests", "sign", "wallet", "unseal", "save", "pick", "pay", "tip", "buy", "backlog", "bring"];

describe("how a question ends (docs/sign-in-window.md SW22)", () => {
  it("shows a tick for a yes that worked, and closes by itself: later in a headset, and after a payment", () => {
    for (const what of KINDS) {
      const end = endingOf({ what, how: "done" });
      expect(end).toMatchObject({ tick: true, again: "", closeMs: ["pay", "tip", "buy"].includes(what) ? 2500 : 1200 });
      expect(end.said, what).not.toMatch(/^Done/u);
      // A few words: the place they came from says the rest.
      if (!["look", "bring"].includes(what)) expect(end.said.split(" ").length, end.said).toBeLessThanOrEqual(3);
    }
    expect(endingOf({ what: "post", how: "done", headset: true }).closeMs).toBe(2000);
    expect(endingOf({ what: "pay", how: "done", headset: true, paid: 100, fee: 2 })).toMatchObject({ said: "Paid 100 sats, and 2 in fees.", closeMs: 3000 });
    expect(endingOf({ what: "signin", how: "done", name: "Ada" }).said).toBe("Signed in as Ada.");
    expect(endingOf({ what: "agents", how: "done" }).said).toBe("Allowed.");
    expect(endingOf({ what: "pay", how: "done", paid: 1 }).said).toBe("Paid 1 sat.");
    expect(endingOf({ what: "buy", how: "done", paid: 100, fee: 1 }).said).toBe("Paid 100 sats, and 1 in fees. It's yours.");
    expect(endingOf({ what: "buy", how: "done" }).said).toBe("It's yours.");
    expect(endingOf({ what: "buy", how: "done", longer: true, said: "You already have this.", small: "Nothing was charged." }).closeMs).toBe(4000);
  });
  it("says only that it was sent, and to whom, where the site is the one that publishes it", () => {
    for (const what of ["follow", "unfollow", "post", "remove", "guests", "backlog"]) {
      expect(endingOf({ what, how: "done", to: "BitPortal" }).said, what).toBe("Sent to BitPortal.");
      expect(endingOf({ what, how: "done" }).said, what).toBe("Sent.");
    }
    // By its address, never by what it calls itself.
    expect(page).toContain("to: siteName(question.site)");
  });
  it("never blames the site for what BitLogin has done itself, and says so however silent the site is", () => {
    for (const [what, said] of [
      ["look", "Your look is changed. This site doesn't know it yet."],
      ["item", "Published. This site doesn't know it yet."],
      ["save", "The file is in your files. This site didn't get it."]
    ]) for (const ok of [false, null]) expect(endingOf({ what, how: heardAs(what, ok) }).said).toBe(said);
    // Refused by the site's signer, a follow was never signed; and of one it said nothing about, nobody knows.
    expect(endingOf({ what: "follow", how: heardAs("follow", false) }).said).toBe("Nothing was changed. Try again from the site.");
    expect(heardAs("follow", null)).toBe("unsure");
    for (const what of ["pay", "tip", "buy"]) expect(heardAs(what, null)).toBe("untold");
    expect(heardAs("post", true)).toBe("done");
  });
  it("stays where the person still has something to do", () => {
    expect(endingOf({ what: "signin", how: "done", stays: true, small: "Look there." })).toMatchObject({ tick: true, small: "Look there.", closeMs: null });
  });
  it("never closes by itself, and shows no tick, where it didn't work or nobody knows", () => {
    for (const what of KINDS) for (const how of ["failed", "unheard", "unsure", "untold"]) for (const again of [true, false]) expect(endingOf({ what, how, again }), `${what} ${how}`).toMatchObject({ tick: false, closeMs: null });
  });
  it("offers to try again only where the page can, and never where it isn't certain or the site wasn't told", () => {
    for (const what of KINDS) {
      for (const how of ["unsure", "untold"]) expect(endingOf({ what, how, again: true }).again, `${what} ${how}`).toBe("");
      for (const how of ["failed", "unheard", "unsure", "untold"]) {
        const end = endingOf({ what, how, again: false });
        expect(end.again).toBe("");
        // Never a question with no button that answers it.
        expect(end.said, `${what} ${how}`).not.toMatch(/Try again(?! from the site)|\?$/u);
      }
    }
    expect(endingOf({ what: "post", how: "failed", again: true })).toMatchObject({ said: "It wasn't posted.", again: "Try again" });
    expect(endingOf({ what: "post", how: "unsure", again: true })).toMatchObject({ said: "We can't tell whether it was posted. Look at your posts first: it may be there.", again: "" });
    // Sent already: the very same thing goes again, and the button says so.
    for (const what of ["look", "item", "agents", "files"]) expect(endingOf({ what, how: "unheard", again: true }).again).toBe("Send again");
  });
  it("never says a payment didn't go where the site only couldn't be told of it", () => {
    for (const what of ["pay", "tip", "buy"]) expect(endingOf({ what, how: "untold", again: true })).toMatchObject({ said: "This was paid, but the site couldn't be told.", small: "Don't pay again: your wallet shows it.", again: "" });
  });
});

describe("what the site hears where a yes came to nothing", () => {
  it("is that it failed, or that nobody knows: never their own no, and never either of money", () => {
    expect(toldOf("post")).toEqual({ ended: "failed" });
    for (const how of ["unheard", "unsure"]) expect(toldOf("look", how)).toEqual({ ended: "unsure" });
    for (const what of ["pay", "tip", "buy"] as const) {
      expect(toldOf(what)).toBeNull();
      expect(endedAs(what, "failed")).toEqual({});
    }
    expect(endedAs("post", "failed")).toEqual({ why: "failed" });
    expect(endedAs("post", "unsure")).toEqual({ why: "unclear" });
    expect(endedAs("post")).toEqual({});
  });
  it("is read from the page only in those two words, and never beside a no", () => {
    const say = (more: object) => readHandoffMessage(handoffMessage({ t: "answer", nonce: "ab".repeat(16), world: "https://world.example", ...more } as never));
    expect(say({ ended: "failed" })).toMatchObject({ t: "answer", ended: "failed" });
    expect(say({ ended: "perhaps" })).not.toHaveProperty("ended");
    expect(say({ declined: true, ended: "failed" })).not.toHaveProperty("ended");
  });
});

describe("the page ends every question there", () => {
  it("closes itself in one place, and leaves no question with a line and no button", () => {
    expect(page.match(/setTimeout\(\(\) => leave/gu)).toBeNull();
    expect(page).not.toMatch(/Close this \$\{here\}|status\(["`]Done\./u);
  });
  it("has no second card after a purchase nobody is sure of, once its own card was read and closed", () => {
    const from = page.indexOf("if (result.unconfirmed) {");
    expect(from).toBeGreaterThan(page.indexOf("const answerTo = async"));
    const part = page.slice(from, page.indexOf("const ok = await giving;", from));
    // The site is given its time to take it; then the window closes, whatever the site said.
    expect(part.indexOf("await giving;")).toBeGreaterThan(0);
    expect(part.indexOf("leave(false)")).toBeGreaterThan(part.indexOf("await giving;"));
    expect(part).not.toContain("showEnd(");
    expect(page).not.toContain("The site knows this was paid");
  });
  it("never tells the site of a no once money went, by whichever way its card is closed", () => {
    const shop = readFileSync(new URL("../../../demo/public/assets/shop-ui.js", import.meta.url), "utf8");
    expect(page).toContain("if (instead?.ended || instead?.unconfirmed) return void answerTo(found, instead);");
    // Paid in full and not finished, not counted, a sum that differs, and a service that doesn't answer. Since
    // 2026-12-28 also a part-paid order whose listing can't be looked up, and one whose sale was stopped: with a part
    // paid, and with one that may still be on its way.
    expect(shop.match(/moneyWent\(/gu)).toHaveLength(7);
    // Closed, with a part of a newer order paid.
    expect(shop).toContain("if (mayHavePaid) paidBefore?.();");
    expect(shop).toContain("if (request.site) paying(false, moneyMoved);");
    expect(html.match(/hidden>Not now\? It stays under Purchases\.</gu)).toHaveLength(2);
  });
  it("sends the same signed note again, never a new one", () => {
    for (const save of ["lookSave", "itemSave"]) expect(page).toContain(`if ((await session.${save}(signed)).accepted)`);
  });
  it("has one word for the way out, but for money", () => {
    expect(html).not.toMatch(/>(?:No|Don't allow|Don't sign|Don't save|Don't share a wallet|Don't send a file|Leave the limit as it is)</u);
    expect(html).toMatch(/id="close"[^>]*>Close</u);
    for (const id of ["close", "deny", "deny-2", "deny-3", "deny-app"]) expect(page).toContain(`$("${id}").addEventListener("click", notNow)`);
  });
});

describe("a window closed on its question", () => {
  const q = { what: "post" as const, at: 0, ownWindow: true, seenOpen: true, shownIn: { closed: true } };
  it("is a no, once it is seen closed a second time", () => {
    expect(closedOn(q, false)).toBe("look again");
    expect(closedOn(q, true)).toBe("no");
  });
  it("is nothing where that window never read as open: a browser may show it some other way, and the question stands", () => {
    for (const seenOpen of [false, undefined]) for (const before of [false, true]) expect(closedOn({ ...q, seenOpen }, before)).toBeNull();
  });
  it("is nothing while it is open, was never shown, or something was pressed that may move money", () => {
    expect(closedOn(null, true)).toBeNull();
    expect(closedOn({ ...q, shownIn: { closed: false } }, true)).toBeNull();
    expect(closedOn({ what: "post", at: 0 }, true)).toBeNull();
    expect(closedOn({ ...q, begun: true }, true)).toBeNull();
    // A site's own folder: the question stands, and the next press puts it again without counting it.
    expect(closedOn({ ...q, what: "files" }, true)).toBeNull();
    // A panel its client took out of the page.
    expect(closedOn({ ...q, ownWindow: false }, true)).toBeNull();
  });
});
