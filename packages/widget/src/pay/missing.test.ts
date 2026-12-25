import { afterEach, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { loadEcash, rollEcash, setEcashMints, type EcashRelays } from "../worker/ecashStore.js";
import { ecashFunding } from "../worker/ecashFunding.js";
import { ecashBegun } from "../worker/ecashBegun.js";
import { createEcashWallet, type EcashStore } from "../ecash/wallet.js";
import { startMockMint, type MockMint, type MockMintOptions } from "../ecash/mockMint.js";
import { changedWords, goesOn, guessCosts, lateWords, whatIsMissing } from "./missing.js";

const mints: MockMint[] = [];
afterEach(async () => {
  for (const mint of mints.splice(0)) await mint.close();
});
const aMint = async (options?: MockMintOptions) => {
  const mint = await startMockMint(options);
  mints.push(mint);
  return mint;
};

/** A wallet holding these many pretend sats at each of these mints. */
async function holding(...at: [MockMint, number][]) {
  const events = new Map<string, NostrEvent>();
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      if (event.kind === 5) for (const tag of event.tags) if (tag[0] === "e") events.delete(tag[1]!);
      events.set(event.id, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: true, message: "" } })) as RelayPublishOutcome[];
    }
  } as EcashRelays;
  const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays, newKey: () => "cd".repeat(32) };
  const store: EcashStore = { load: () => loadEcash(deps), setMints: (urls) => setEcashMints(deps, urls), roll: (roll) => rollEcash(deps, roll), begun: (change) => ecashBegun(deps, change), funding: (change) => ecashFunding(deps, change) };
  const wallet = createEcashWallet(store);
  await wallet.open();
  const add = async (mint: MockMint, sats: number) => {
    const funding = await wallet.fund(mint.url, sats);
    mint.payFunding(funding.quote);
    expect(await wallet.claim(funding)).toBe(true);
  };
  for (const [mint, sats] of at) {
    await wallet.addMint(mint.url);
    if (sats) await add(mint, sats);
  }
  return { wallet, add };
}
/** A thing for 1,000 sats, as a service asks for it: its fee, and the seller's part. */
const thousand = (mint: MockMint) => [10, 990].map((sats) => ({ invoice: mint.invoice(sats), sats }));

describe("what is missing before a purchase can be paid (docs/paying.md PY18)", () => {
  it.each([0, 100, 1000])("exactly 1,000 sats, and a thing for 1,000: adding what it says is enough to pay every part (a mint that takes %i thousandths a proof)", async (feePpk) => {
    const mint = await aMint({ feePpk });
    const { wallet, add } = await holding([mint, 1000]);
    const parts = thousand(mint);
    const need = await whatIsMissing(wallet, parts);
    expect(need).toMatchObject({ mint: mint.url, price: 1000, free: 1000, sure: true });
    // Routing at this mint: 2 for the first part and 10 for the second. A mint that takes nothing itself adds nothing.
    if (feePpk === 0) expect(need).toMatchObject({ costs: 12, sats: 12 });
    else expect(need.sats).toBeGreaterThan(12);
    await add(mint, need.sats);
    // Now there is enough by the purchase's own reckoning, and there is.
    expect(wallet.free(mint.url)).toBeGreaterThanOrEqual(1012 + (await wallet.mintFees(mint.url, [10, 990])));
    for (const part of parts) await wallet.pay(await wallet.quote(part.invoice));
    expect(mint.paid).toEqual(parts.map((part) => part.invoice));
    expect(wallet.balance()).toBeGreaterThanOrEqual(0);
    expect((await whatIsMissing(wallet, thousand(mint))).sure).toBe(true);
  });

  it("counts what the mint that pays holds, and not what is at another", async () => {
    const [a, b] = [await aMint(), await aMint()];
    const { wallet } = await holding([a, 700], [b, 600]);
    const parts = thousand(a);
    expect(await whatIsMissing(wallet, parts)).toMatchObject({ mint: a.url, free: 700, sats: 312 });
    // Another mint chosen: worked out for that one, which reads the same invoices.
    for (const part of parts) b.takes(part.invoice, part.sats);
    expect(await whatIsMissing(wallet, parts, b.url)).toMatchObject({ mint: b.url, free: 600, sats: 412, sure: true });
  });

  it("nothing is missing where there is enough", async () => {
    const mint = await aMint();
    const { wallet } = await holding([mint, 1012]);
    expect(await whatIsMissing(wallet, thousand(mint))).toMatchObject({ sats: 0, sure: true });
  });

  it("no wallet yet, or a mint that doesn't answer: a guess that is said to be one, and never too little here", async () => {
    const mint = await aMint();
    const { wallet, add } = await holding();
    const parts = thousand(mint);
    const guess = await whatIsMissing(wallet, parts);
    expect(guess).toMatchObject({ mint: "", price: 1000, free: 0, sure: false });
    expect(guess.sats % 10).toBe(0);
    await wallet.addMint(mint.url);
    expect(guess.sats).toBeGreaterThanOrEqual((await whatIsMissing(wallet, parts)).sats);
    await add(mint, 100);
    // The invoice is one this mint can't read: guessed again, with what is held taken off.
    const unread = await whatIsMissing(wallet, [{ invoice: "lnbc10000n1unread", sats: 1000 }], mint.url);
    expect(unread).toMatchObject({ sure: false, free: 100, costs: guessCosts([{ invoice: "", sats: 1000 }]) });
    expect(unread.sats).toBe(930);
  });
});

describe("back at a purchase whose sum changed", () => {
  it("goes on with the order quoted before only at the price asked now", () => {
    const before = { order: "order_1", asked: 1000 };
    expect(goesOn(before, 1000)).toBe(before);
    for (const now of [999, 1001]) expect(goesOn(before, now)).toBeNull();
    expect(goesOn(null, 1000)).toBeNull();
  });

  it("once the site has stopped waiting: what to do, and that the sats are here only where some came", () => {
    expect(lateWords(true)).toBe("Your sats are here. The site has stopped waiting, so go back to it and press Buy again.");
    expect(lateWords(false)).toBe("The site has stopped waiting, so nothing was paid just now. Go back to it and press Buy again.");
  });

  it("once the site has stopped waiting, and something was paid before: that it counts, and never to buy it again", () => {
    const whole = "You've already paid for this. The site has stopped waiting, so go back to it and press Buy to finish. You won't pay again.";
    expect([lateWords(false, { before: 500, left: 0 }), lateWords(true, { before: 500, left: 0 })]).toEqual([whole, whole]);
    expect(lateWords(false, { before: 100, left: 400 })).toBe("The site has stopped waiting. What you paid before still counts: go back to it and press Buy to pay the rest.");
    expect(lateWords(true, { before: 100, left: 400 })).toBe("Your sats are here, and the site has stopped waiting. What you paid before still counts: go back to it and press Buy to pay the rest.");
    expect(lateWords(false, { before: 0, left: 500 })).toBe(lateWords(false));
  });

  it("says both sums, and says nothing where there is nothing to say", () => {
    const was = { price: 1000, most: 1012 };
    expect(changedWords(null, was)).toBe("");
    expect(changedWords(was, { ...was })).toBe("");
    expect(changedWords(was, { price: 1000, most: 1010 })).toBe("");
    // The first time there was no wallet, so what sending costs wasn't known.
    expect(changedWords({ price: 1000, most: null }, was)).toBe("");
    expect(changedWords(was, { price: 1200, most: 1214 })).toBe("The price changed while you were away: it was 1,000 sats, and is 1,200 sats now.");
    expect(changedWords(was, { price: 1000, most: 1020 })).toBe("The fees changed while you were away: with them it was up to 1,012 sats, and is up to 1,020 sats now.");
  });
});
