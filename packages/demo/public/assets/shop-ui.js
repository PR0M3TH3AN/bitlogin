// Buying, and what was bought (docs/paying.md), on BitLogin's own sign-in page and panel. A site names a listing and
// nothing else. This page fetches the listing and checks it, asks the selling service for a quote as the buyer, shows
// what it is, whose it is and what each part costs, pays from the person's own ecash wallet on a press, keeps the
// receipt with the account, and hands the site the receipt. The site never signs as the buyer and never sees the wallet.
//
// Nothing a listing, a seller or a service says is ever put on the page as markup: every word is written as text.
const $ = (id) => document.getElementById(id);
const sats = (n) => `${Number(n).toLocaleString()} ${n === 1 ? "sat" : "sats"}`;
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const TOO_SOON_MS = 900;
/**
 * A local copy of BitLogin (on this machine, or a private network) may be tried against a selling service there.
 * The real address never is.
 */
const local = /^(?:localhost|127(?:\.[0-9]{1,3}){3}|10(?:\.[0-9]{1,3}){3}|192\.168(?:\.[0-9]{1,3}){2}|172\.(?:1[6-9]|2[0-9]|3[01])(?:\.[0-9]{1,3}){2})$/u.test(location.hostname);
const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};
const day = (seconds) => new Date(seconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
/** How long a number of seconds is, in the largest unit that says it plainly: "an hour", "3 days", "45 minutes". */
const span = (seconds) => {
  const say = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
  if (seconds >= 86_400 && seconds % 86_400 === 0) return say(seconds / 86_400, "a day", "days");
  if (seconds >= 3600 && seconds % 3600 === 0) return say(seconds / 3600, "an hour", "hours");
  if (seconds >= 172_800) return say(Math.round(seconds / 86_400), "a day", "days");
  if (seconds >= 7200) return say(Math.round(seconds / 3600), "an hour", "hours");
  return say(Math.max(1, Math.round(seconds / 60)), "a minute", "minutes");
};
/** A receipt's end, to the minute where it is within two days and to the day beyond that. */
const until = (seconds) => (seconds - Date.now() / 1000 < 172_800 ? new Date(seconds * 1000).toLocaleString(undefined, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }) : day(seconds));
const lasts = (receipt) => (receipt.expiresAt ? `Yours until ${until(receipt.expiresAt)}.` : "Yours to keep.");

import { keepShown, shownAt, syncShown } from "./shown.js";

let lib = null;
const load = async () => (lib ??= await import("../vendor/bitlogin/bitlogin-ecash.js"));
const servicesKnown = () => {
  const tried = local ? lib.localService(document.documentElement.dataset.unlockService) : null;
  return tried ? [...lib.UNLOCK_SERVICES, tried] : [...lib.UNLOCK_SERVICES];
};

/** Whether a world is told what was bought from it without a question each time. The person's own to turn off. */
const TELL_KEY = "bitlogin:tell-worlds:v1:";
export const tellsWorlds = (pubkey) => {
  try {
    return storage()?.getItem(TELL_KEY + pubkey) !== "0";
  } catch {
    return true;
  }
};
const setTellsWorlds = (pubkey, on) => {
  try {
    storage()?.setItem(TELL_KEY + pubkey, on ? "1" : "0");
  } catch {
    /* kept for this page only */
  }
};

/**
 * Whether this account is known, in this browser, to hold any receipt. Until it is, signing in to a site looks
 * nothing up: most people have bought nothing, and their sign-in is not made to wait on a relay.
 */
const HAS_KEY = "bitlogin:has-receipts:v1:";
const hasAny = (pubkey) => {
  try {
    return storage()?.getItem(HAS_KEY + pubkey) === "1";
  } catch {
    return false;
  }
};

/**
 * A test service's session (BitUnlock's sandbox), kept for as long as this page is: every buyer call carries its
 * id, and its token settles a pretend payment. Made only on a local copy of BitLogin, for a service named there.
 */
const sandboxSession = async (service) => {
  const at = `bitlogin:sandbox:v1:${service.endpoint}`;
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(at) ?? "null");
    if (kept?.sessionId && kept?.token) return kept;
  } catch {
    /* a new one is made */
  }
  const made = await lib.openSandboxSession(service);
  try {
    window.sessionStorage.setItem(at, JSON.stringify(made));
  } catch {
    /* it lasts as long as this purchase does */
  }
  return made;
};

/** The account's receipts, each read and checked: only those a known service signed, for this account. */
const keptFrom = async (worker, pubkey, read) => {
  const services = servicesKnown();
  const state = await read;
  const receipts = [];
  for (const item of state.receipts) {
    const receipt = lib.readReceipt(item.event, services);
    if (receipt && receipt.buyer === pubkey) receipts.push({ receipt, title: item.title, via: item.via, proof: item.proof || "" });
  }
  try {
    if (receipts.length) storage()?.setItem(HAS_KEY + pubkey, "1");
  } catch {
    /* looked up again next time */
  }
  return { receipts, offline: state.offline, unsaved: state.unsaved };
};
const kept = (worker, pubkey) => keptFrom(worker, pubkey, worker.pay.receipts());

/**
 * What a world says of itself, for which receipts it is told of (pay/own.ts, the owner's decision 7): what its own
 * file says it sells, and its own signed announcement, for what it stocks. Never its seller's key. Where the
 * announcement can't be found, it stocks nothing.
 */
const worldSays = async (worker, site) => {
  const word = await lib.readWorld(site, { local });
  const found = word.world ? await worker.pay.listing(word.world, []).catch(() => ({ event: null })) : { event: null };
  return { site, sells: word.sells, announcement: found.event ? lib.readAnnouncement(found.event, word.world) : null };
};

/**
 * The receipts a site's signer is handed, so that it can answer "do they have this?" with no question: those the
 * world is told of by the four rules (pay/own.ts): it sells it, it stocks it, or it was bought there. The fourth, the
 * visitor's own press, is `show`. Never by the seller's key. None where the person turned that off.
 */
export async function receiptsFor(worker, pubkey, site, { always = false } = {}) {
  // At sign-in, an account not known to hold any receipt has nothing looked up. Where BitLogin's page is shown for
  // a site that is signed in already, they are always looked up: something bought on another device is found then.
  if (!tellsWorlds(pubkey) || (!always && !hasAny(pubkey))) return { receipts: [], proofs: {} };
  await load();
  const [mine, world, settings] = await Promise.all([kept(worker, pubkey), worldSays(worker, site), worker.pay.settings().catch(() => null)]);
  // What they said yes to showing here, as the account keeps it: asked once for a thing in a world, on any device.
  syncShown(pubkey, settings);
  const now = Date.now() / 1000;
  // And what they said yes to showing here, one thing at a time (`show`).
  const shown = new Set(shownAt(pubkey, site).map((e) => e.listing));
  const handed = mine.receipts.filter(({ receipt, via }) => (lib.isOwn(receipt.listing, world, via) || shown.has(receipt.listing)) && lib.receiptGood(receipt, { buyer: pubkey, listing: receipt.listing, now }));
  // Beside each, its short proof (pay/proof.ts): one kept without it is asked for once, as its holder, of the service
  // that signed it, and kept. Waited for a moment and no longer: the hand-over is not held up by a slow service. Not at
  // a sign-in, which hands over what is kept and is not held up at all: the next time BitLogin's page is shown there.
  if (always) await Promise.race([fetchProofs(worker, pubkey, handed), new Promise((done) => setTimeout(done, PROOF_WAIT_MS))]);
  const proofs = {};
  for (const item of handed) if (item.proof) proofs[item.receipt.event.id] = item.proof;
  return { receipts: handed.map(({ receipt }) => receipt.event), proofs };
}

const PROOF_WAIT_MS = 4000;
/** Receipts whose proof was asked for on this page already: not asked again until it is loaded again. */
const proofAsked = new Set();
/** Ask the services for the proofs of those kept without one, as their holder, and keep each found. Fills `proof` in place. */
const fetchProofs = async (worker, pubkey, items) => {
  const services = servicesKnown();
  const keys = { pubkey, auth: (req) => worker.pay.auth(req), open: (from, sealed) => worker.nip44Decrypt(from, sealed) };
  const wanting = items.filter((item) => !item.proof && !proofAsked.has(item.receipt.event.id)).slice(0, 10);
  await Promise.all(
    wanting.map(async (item) => {
      proofAsked.add(item.receipt.event.id);
      const service = services.find((s) => s.pubkey === item.receipt.service);
      const proof = service ? await lib.createUnlockClient(service, keys).proof(item.receipt).catch(() => null) : null;
      if (!proof) return;
      item.proof = proof;
      await worker.pay.keep([{ event: item.receipt.event, title: item.title, via: item.via, proof }]).catch(() => null);
    })
  );
};

/**
 * A site asked to buy something.
 *   worker      the page's headless signer, with a full session
 *   pubkey      who is buying
 *   resize      tell a client the size this would like
 *   request     { site, listing }: the site that asked, and the listing's coordinate
 *   done        ({ receipt, delivery? } | null), once
 *   openWallet  called after a "no" where the person asked for their wallet, to add sats
 *   client      the page showing this panel, by address, where one is: the client that brought the buyer
 */
/**
 * A world asked to be shown that they have one thing (`show`, the owner's decision 7). Put once, for that thing at
 * that site; a yes is kept, listed on Sites you allowed, and taken back there. Where they don't have it, nothing is
 * asked and the world hears `none`, as it would from a no.
 *   request     { site, listing }
 *   done        ({ receipt } | null), once
 */
export async function openShow({ worker, pubkey, resize, request, done }) {
  const views = [...document.querySelectorAll("#shop [data-shop]")];
  let finished = false;
  const show = (name) => {
    for (const view of views) view.hidden = view.dataset.shop !== name;
    $("shop-error").hidden = true;
    $("shop-nav").hidden = name !== "done";
  };
  const finish = (result) => {
    if (finished) return;
    finished = true;
    $("shop").hidden = true;
    done(result);
  };
  $("shop-close").onclick = () => finish(null);
  $("shop-for").hidden = false;
  $("shop-site").textContent = request.site;
  $("shop").hidden = false;
  show("loading");
  resize("menu");
  try {
    await load();
    const mine = await kept(worker, pubkey);
    const held = lib.bestReceipt(mine.receipts.filter((item) => item.receipt.listing === request.listing).map((item) => item.receipt), { buyer: pubkey, listing: request.listing, now: Date.now() / 1000 });
    if (!held) {
      show("done");
      $("shop-done").textContent = "This world asked whether you have something you don't have, as far as this account knows. Nothing was shown.";
      return;
    }
    const item = mine.receipts.find((entry) => entry.receipt.event.id === held.event.id);
    const title = item?.title || held.listing.slice(71);
    $("shop-held-head").textContent = "Show that you have this here?";
    $("shop-held-title").textContent = title;
    $("shop-held-lasts").textContent = lasts(held);
    $("shop-held-words").textContent = "This world will see that you bought this. It is asked once, for this one thing here, and you can take it back on Sites you allowed.";
    $("shop-show").textContent = "Show it here";
    show("held");
    const askedAt = performance.now();
    $("shop-hide").onclick = () => finish(null);
    $("shop-show").onclick = async () => {
      if (performance.now() - askedAt < TOO_SOON_MS) return;
      // Kept with the account first: shown once, it is not asked again for this thing here, on any device. Where it
      // can't be kept, it is still shown this once, and asked again next time.
      await keepShown(worker, pubkey, request.site, request.listing, title).catch(() => {});
      await Promise.race([fetchProofs(worker, pubkey, item ? [item] : []), new Promise((done) => setTimeout(done, PROOF_WAIT_MS))]);
      finish({ receipt: held.event, ...(item?.proof ? { proof: item.proof } : {}) });
    };
  } catch {
    show("done");
    $("shop-done").textContent = "Your receipts couldn't be read just now. Nothing was shown.";
  }
}

export async function openShop({ worker, pubkey, resize, request, done, openWallet, client: shownBy = "" }, lookedAtService = false) {
  const views = [...document.querySelectorAll("#shop [data-shop]")];
  let finished = false;
  const show = (name) => {
    for (const view of views) view.hidden = view.dataset.shop !== name;
    $("shop-error").hidden = true;
    $("shop-nav").hidden = name !== "done";
  };
  const finish = (result) => {
    if (finished) return;
    finished = true;
    $("shop").hidden = true;
    done(result);
  };
  /** It can't go on: say why, and offer only Close. */
  const stop = (text) => {
    show("done");
    $("shop-done").textContent = text;
  };
  const working = (text) => {
    show("working");
    $("shop-working").textContent = text;
  };
  $("shop-close").onclick = () => finish(null);
  // Asked by a site, or opened from Purchases to finish something: then there is no site to name, or to answer.
  $("shop-for").hidden = !request.site;
  $("shop-site").textContent = request.site || "";
  $("shop").hidden = false;
  show("loading");
  resize("tall");

  let wallet;
  let listing;
  let client;
  try {
    await load();
    const services = servicesKnown();
    // Everything that needs a relay or a service is asked for at once, and waited for where it is used: the person is
    // not kept looking at "Looking up" for one slow answer after another.
    const keys = { pubkey, auth: (req) => worker.pay.auth(req), open: (from, sealed) => worker.nip44Decrypt(from, sealed) };
    const clients = services.map((service) => ({ service, client: lib.createUnlockClient(service, keys) }));
    const policiesSoon = Promise.all(clients.map(({ client: c }) => c.policy().catch(() => null)));
    const settingsSoon = worker.pay.settings().catch(() => ({ orders: [] }));
    const testRelays = local ? (document.documentElement.dataset.listingRelays ?? "").split(",").map((url) => url.trim()).filter(Boolean).slice(0, 3) : [];
    const foundSoon = policiesSoon.then((policies) => worker.pay.listing(request.listing, [...testRelays, ...policies.flatMap((policy) => policy?.relays ?? [])]));
    foundSoon.catch(() => null);
    const sellerSoon = worker.pay.profile(lib.sellerOf(request.listing)).catch(() => ({ name: "" }));
    // The receipts first: something already held is never charged for again.
    const mine = await kept(worker, pubkey);
    const held = lib.bestReceipt(mine.receipts.filter((item) => item.receipt.listing === request.listing).map((item) => item.receipt), { buyer: pubkey, listing: request.listing, now: Date.now() / 1000 });
    if (held) {
      const item = mine.receipts.find((entry) => entry.receipt.event.id === held.event.id);
      // A world's own, by the four rules, and the person lets worlds be told: the receipt is handed over as `have` would.
      if (!request.site || (tellsWorlds(pubkey) && lib.isOwn(held.listing, await worldSays(worker, request.site), item?.via))) {
        // Said for a moment, so a press isn't met with nothing.
        stop(`You already have this. ${lasts(held)} Nothing was charged.`);
        $("shop-nav").hidden = true;
        return void setTimeout(() => finish({ receipt: held.event, ...(item?.proof ? { proof: item.proof } : {}) }), 1300);
      }
      $("shop-held-head").textContent = "You already have this";
      $("shop-held-words").textContent = "Nothing will be charged. Show this site your receipt for it?";
      $("shop-show").textContent = "Show the receipt";
      $("shop-held-title").textContent = item?.title || held.listing.slice(71);
      $("shop-held-lasts").textContent = lasts(held);
      show("held");
      resize("menu");
      const askedAt = performance.now();
      $("shop-hide").onclick = () => finish(null);
      $("shop-show").onclick = () => performance.now() - askedAt >= TOO_SOON_MS && finish({ receipt: held.event, ...(item?.proof ? { proof: item.proof } : {}) });
      return;
    }

    // The listing, from the relays its service names (and, on a local copy, a test relay where test listings are
    // kept, so none need be put on a public one). Which service is not yet known: each one BitLogin knows was asked.
    const policies = await policiesSoon;
    const found = await foundSoon;
    listing = lib.readListing(found.event, request.listing, services);
    if (!listing) return stop(found.event ? "This site asked to sell something BitLogin can't check: its listing isn't signed by its seller, or names a service BitLogin doesn't buy from. Nothing was spent." : found.answered ? "This site asked to sell something no relay knows of. Nothing was spent." : "No relay answered just now, so what is for sale couldn't be looked up. Nothing was spent.");
    // Its price is divided between several people, which BitLogin can't yet do: it is not sold with that ignored.
    if (listing.shared && !lib.sharesOpenAt(location.origin)) return stop("This is sold with its price shared between several people, which isn't switched on yet. Nothing was spent.");
    if (listing.shared && !listing.shares) return stop("This is sold with its price shared between several people, and the shares its seller wrote don't add up. Nothing was spent.");
    // Nothing in a world is sold under the floor (owner, 2026-11-21): the service's fee would be too large a part of it.
    if (lib.underFloor(listing)) return stop(`This is listed at ${sats(listing.priceSats)}, under the ${sats(lib.LEAST_PRICE_SATS)} that is the least anything in a world is sold for. Nothing was spent.`);
    const at = clients.findIndex(({ service }) => service.pubkey === listing.service.pubkey);
    if (!policies[at]) return stop(`${host(listing.service.endpoint)}, which sells this, didn't answer. Nothing was spent.`);
    client = clients[at].client;
    // A test service, with pretend sats (BitUnlock's sandbox): tried only on a local copy of BitLogin. Its policy
    // says so itself. It is given a session of its own, and what it is owed is settled by a call and by no wallet.
    const pretend = policies[at].sandbox === true;
    if (pretend) {
      if (!local) return stop("This names a test service, which is tried only on a test copy of BitLogin. Nothing was spent.");
      client = lib.createUnlockClient(listing.service, keys, { sandbox: await sandboxSession(listing.service) });
    }

    // The service's own record of this account's receipts: one bought on another device is found here, and kept.
    const theirs = await client.receipts().catch(() => []);
    const already = lookedAtService ? null : theirs.find((row) => row.status === "active" && lib.receiptGood(row.receipt, { buyer: pubkey, listing: listing.coordinate, now: Date.now() / 1000 }));
    if (already) {
      // With its proof, asked for as its holder: what the site is handed beside it.
      const proof = await client.proof(already.receipt).catch(() => null);
      await worker.pay.keep([{ event: already.receipt.event, title: listing.title, via: "", ...(proof ? { proof } : {}) }]).catch(() => null);
      $("shop").hidden = true;
      return void openShop({ worker, pubkey, resize, request, done, openWallet, client: shownBy }, true);
    }

    if (!pretend) {
      wallet = lib.createEcashWallet(worker.ecash);
      await wallet.open();
    }
    // A purchase begun before is taken up again, by the order BitLogin kept the id of: never a second order beside
    // one that is open, and never a second charge for a part that was paid.
    const settings = await settingsSoon;
    let open = settings.orders.find((o) => o.listing === listing.coordinate && o.service === listing.service.endpoint) ?? null;
    let plan = null;
    try {
      plan = open ? await client.resume(listing, open.order) : null;
      // The order it kept is finished or gone: it is let go, and the service is asked whether it knows of another.
      if (open && !plan) {
        await worker.pay.dropOrder(open.order).catch(() => null);
        open = null;
      }
    } catch (err) {
      if (err?.code !== "withdrawn") throw err;
      // It can't be finished. Said plainly, with what went: nothing here pretends otherwise.
      if (open) await worker.pay.dropOrder(open.order).catch(() => null);
      return stop(`${open?.title || listing.title} was withdrawn by its seller, and can't be finished. Anything you paid toward it went to the seller or to ${host(listing.service.endpoint)}, and can't be taken back from here: ask the seller.`);
    }
    const key = open?.key ?? lib.newOrderKey();
    // Who the client is, for a listing that shares its price with one: the page showing this panel, by the key its
    // own /.well-known/nswp.json names. Never a world's word. Decided before the first quote, and kept with the order.
    const clientKey = !listing.shared ? "" : open ? open.client : shownBy ? (await lib.readWorld(shownBy, { local })).share : "";
    // The world it sold in (the place of a sale, switched off): the key in that world's own file, the world being the
    // one the browser says this question came from. Never the client's word about the world, nor the world's message.
    // The world's `share`, the field a client is paid at too. Never the buyer's own key.
    // With the world's own coordinate, from the same file: a key may publish several worlds. Neither without the other.
    // The world it sold in: the one world its own file says is at the address the browser names, paid at the key that
    // signs that world's announcement (the key in its coordinate). Never sent where that key is the buyer's own.
    const world = !listing.shared || !lib.PLACE_SHARE_OPEN ? "" : open ? open.placeWorld || "" : request.site ? (await lib.readWorld(request.site, { local })).world : "";
    const placeWorld = world && lib.placeKeyOf(world) !== pubkey ? world : "";
    const placeKey = lib.placeKeyOf(placeWorld);
    plan ??= await client.quote(listing, key, clientKey, placeWorld);
    // The plan is held to what the seller wrote: an ordinary listing has no shares in it, and a shared one is divided
    // here by the rule and must match. Anything else is refused before a word of it is shown.
    lib.holdToListing(plan, listing, { client: clientKey, place: placeKey, buyer: pubkey, fee: policies[at].fee });
    const shareNames = new Map();
    for (const leg of plan.legs) if (leg.role === "share") shareNames.set(leg.to, (await worker.pay.profile(leg.to).catch(() => ({ name: "" }))).name);
    const seller = await sellerSoon;

    // What each unpaid part costs to send, from the mint: before anything is spent.
    const due = plan.legs.filter((leg) => leg.status !== "settled");
    const quotes = new Map();
    let fees = 0;
    if (!pretend && wallet.state().mints.length > 0) {
      for (const leg of due) {
        const quoted = await wallet.quote(leg.invoice);
        if (quoted.amount !== leg.sats) return stop("The seller's service answered with a payment plan that doesn't match what was asked. Nothing was spent.");
        quotes.set(leg.hash, quoted);
        fees += quoted.feeReserve;
      }
    }
    const owed = due.reduce((sum, leg) => sum + leg.sats, 0);
    const have = pretend ? 0 : wallet.balance();
    const mint = quotes.size ? [...quotes.values()][0].mint : "";
    const line = (label, value) => {
      const row = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    };
    // A maker's own thing sold under a platform: said in words true whichever way the lawyer answers (the orchestrator,
    // 2026-12-03): "Made by <maker>. Sold through <platform>." Never "sold by" for either.
    const thing = lib.isThing(listing.coordinate);
    const platform = thing ? await worker.pay.profile(listing.seller).catch(() => ({ name: "" })) : null;
    const sellerWord = listing.shares?.find((share) => share.to === listing.seller)?.label;
    const who = {
      seller: thing ? `To ${platform?.name || "the platform"}, the platform it is sold through` : sellerWord && sellerWord !== "seller" ? `To the seller, for the ${sellerWord}` : "To the seller",
      service: `To ${host(listing.service.endpoint)}, its fee`
    };
    /** A share: the seller's word for it, the name in that person's own profile, and their key shortened beside it. */
    const shareLine = (leg) => `To ${shareNames.get(leg.to) || "an account with no name"} (${leg.to.slice(0, 8)}…${leg.to.slice(-4)}), for the ${leg.label}`;
    $("shop-title").textContent = listing.title;
    $("shop-by").textContent = thing ? "Made by" : "Sold by";
    $("shop-seller").textContent = `${seller.name || "an account with no name"}${thing ? "." : ""}`;
    $("shop-seller-key").textContent = thing ? listing.author : listing.seller;
    $("shop-through-line").hidden = !thing;
    $("shop-through-key").hidden = !thing;
    $("shop-through").textContent = thing ? platform?.name || "an account with no name" : "";
    $("shop-through-key").textContent = thing ? listing.seller : "";
    $("shop-price").textContent = plan.totalSats.toLocaleString();
    $("shop-lines").replaceChildren(
      ...plan.legs.map((leg) => line(`${leg.role === "share" ? shareLine(leg) : (who[leg.role] ?? "To another party")}${leg.status === "settled" ? " (paid already)" : ""}`, sats(leg.sats))),
      ...(pretend ? [line("Paid with", "pretend sats: a test service")] : quotes.size ? [line("Routing fees, at most", sats(fees)), line("From", host(mint)), line("You hold", sats(have))] : [])
    );
    $("shop-service").textContent = host(listing.service.endpoint);
    $("shop-lasts").textContent = listing.termSeconds ? `It lasts ${span(listing.termSeconds)}.` : "The receipt says how long it lasts.";
    const short = !pretend && (quotes.size === 0 || have < owed + fees);
    $("shop-short").hidden = !short;
    $("shop-short").textContent = !short ? "" : quotes.size === 0 ? "You have no ecash wallet yet. Open your wallet, add sats, then ask again." : `This needs up to ${sats(owed + fees)}, and you hold ${sats(have)}. Open your wallet, add sats, then ask again.`;
    $("shop-yes").hidden = short;
    $("shop-yes").disabled = false;
    $("shop-yes").textContent = owed === 0 ? "Finish, nothing more to pay" : owed < plan.totalSats ? `Pay the ${sats(owed)} that is left` : `Pay ${sats(owed)}`;
    $("shop-wallet").hidden = !short;
    show("confirm");
    resize("tall");
    const askedAt = performance.now();
    $("shop-no").onclick = () => finish(null);
    $("shop-wallet").onclick = () => {
      finish(null);
      openWallet?.();
    };
    $("shop-yes").onclick = async () => {
      if (performance.now() - askedAt < TOO_SOON_MS) return;
      $("shop-yes").disabled = true;
      working("Paying.");
      try {
        // The order is kept with the account before a sat moves: its id, and the key it was asked with. If that
        // can't be written down, nothing is paid.
        try {
          await worker.pay.keepOrder({ listing: listing.coordinate, order: plan.order, key, service: listing.service.endpoint, title: listing.title, via: request.site || "", client: clientKey, ...(placeWorld ? { placeWorld } : {}) });
        } catch {
          return stop("This purchase couldn't be written down first, so nothing was paid. Ask again.");
        }
        const bought = await lib.completePurchase({
          client,
          listing,
          plan,
          progress: (step) => working("paying" in step ? `Paying ${sats(step.paying.sats)} ${step.paying.role === "seller" ? "to the seller" : step.paying.role === "service" ? `to ${host(listing.service.endpoint)}` : step.paying.role === "share" ? `for the ${step.paying.label}` : "to another party"}.` : "Paid. Fetching your receipt."),
          pay: async (leg) => {
            if (pretend) return client.settle(leg.hash).then(() => ({}));
            const quoted = quotes.get(leg.hash) ?? (await wallet.quote(leg.invoice));
            if (quoted.amount !== leg.sats) throw new Error("A part of the payment plan changed. Nothing more was spent.");
            return wallet.pay(quoted);
          }
        });
        // Kept before the site hears of it: in this browser first, then on the account's relays.
        const saved = await worker.pay.keep([{ event: bought.receipt.event, title: listing.title, via: request.site || "", ...(bought.proof ? { proof: bought.proof } : {}) }]).catch(() => null);
        await worker.pay.dropOrder(plan.order).catch(() => null);
        stop(`Bought. ${lasts(bought.receipt)}${saved ? "" : " The receipt couldn't be kept just now: the seller's service holds it too, and it is fetched again when you next ask."}`);
        $("shop-nav").hidden = true;
        setTimeout(() => finish({ receipt: bought.receipt.event, ...(bought.delivery ? { delivery: bought.delivery } : {}), ...(bought.proof ? { proof: bought.proof } : {}) }), 1400);
      } catch (err) {
        // Stopped after money went: said plainly, with how much, that there is no receipt yet, and how it is finished.
        if (err?.name === "PartPaidError" && err.cause_?.code === "withdrawn") return stop(`${sats(err.paidSats)} of this was paid, and then its seller withdrew it, so it can't be finished. What was paid can't be taken back from here: ask the seller.`);
        if (err?.name === "PartPaidError") return stop(`${sats(err.paidSats)} of this was paid, and the rest didn't go. You have no receipt yet, and what was paid can't be taken back from here. It is kept under Purchases as not finished: finish it there, or ask again from the site. What was paid is counted, and never charged twice.`);
        // Paid in full, and no receipt yet: the order is kept, and finished from Purchases or by asking again.
        if (err?.code === "receipt" || err?.code === "delivery") return stop(`${err.message} It is kept under Purchases as not finished.`);
        // Nothing went, now or before: the order need not be remembered. One that money ever went into is kept.
        if (plan.legs.every((leg) => leg.status !== "settled")) await worker.pay.dropOrder(plan.order).catch(() => null);
        stop(err?.message || "That didn't work, and nothing was paid.");
      }
    };
  } catch (err) {
    stop(err?.code === "sold" || err?.code === "plan" || err?.code === "service" ? err.message : "That couldn't be set up. Nothing was spent.");
  }
}

/** What the person has bought, opened on its own from the account page. */
export async function openLibrary({ worker, pubkey, resize, done }) {
  $("library").hidden = false;
  $("library-list").replaceChildren();
  $("library-open").replaceChildren();
  $("library-open-row").hidden = true;
  $("library-empty").hidden = true;
  $("library-note").textContent = "Opening your receipts.";
  $("library-tell").checked = tellsWorlds(pubkey);
  $("library-tell").onchange = () => setTellsWorlds(pubkey, $("library-tell").checked);
  $("library-back").onclick = () => {
    $("library").hidden = true;
    done();
  };
  resize("tall");
  /** The list of what was bought, drawn from `mine`, with what each service says of each (`status`). */
  const drawList = (mine, status, asked, checking) => {
      const now = Date.now() / 1000;
      $("library-note").textContent = checking
        ? "Checking with your relays. These are the receipts this browser held last time."
        : mine.offline
        ? "No relay answered, so this is the copy kept in this browser."
        : mine.unsaved
          ? "Kept in this browser. Your relays didn't take the latest receipt yet: it is sent again next time."
          : asked
            ? "Kept with your account, sealed so only you can read them."
            : "Kept with your account. The selling service didn't answer just now, so whether any was taken back isn't known.";
      $("library-empty").hidden = mine.receipts.length > 0;
      $("library-list").replaceChildren(
        ...mine.receipts.map(({ receipt, title, via }) => {
          const row = document.createElement("li");
          const what = document.createElement("span");
          what.className = "library-what";
          const name = document.createElement("strong");
          name.textContent = title || receipt.listing.slice(71);
          const where = document.createElement("small");
          where.textContent = `${via ? `Bought at ${host(via)}, ` : "Bought "}${day(receipt.issuedAt)}`;
          what.append(name, where);
          const state = document.createElement("span");
          const gone = status.get(receipt.event.id) === "revoked" ? "Taken back" : receipt.expiresAt && receipt.expiresAt <= now ? "Ran out" : "";
          state.className = `library-state${gone ? " gone" : ""}`;
          state.textContent = gone || (receipt.expiresAt ? `Until ${until(receipt.expiresAt)}` : "Yours to keep");
          row.append(what, state);
          return row;
        })
      );
  };
  try {
    await load();
    // What this browser held is on screen at once, marked as being checked (docs/panel-speed-2026-11-23.md).
    const peeked = await keptFrom(worker, pubkey, worker.pay.receiptsPeek()).catch(() => null);
    if (peeked && peeked.receipts.length > 0) drawList(peeked, new Map(), true, true);
    const mineRead = kept(worker, pubkey);
    // Then the purchases not finished, behind the receipts.
    const settingsRead = worker.pay.settings().catch(() => ({ orders: [] }));
    let mine = await mineRead;
    // Drawn as soon as relays have answered; what each selling service says of them is added when it answers.
    drawList(mine, new Map(), true, false);
    // What each service says of them now: a receipt bought on another device is kept here, and one taken back is said to be.
    const status = new Map();
    const keys = { pubkey, auth: (req) => worker.pay.auth(req), open: (from, sealed) => worker.nip44Decrypt(from, sealed) };
    let asked = true;
    for (const service of servicesKnown()) {
      const rows = await lib.createUnlockClient(service, keys).receipts().catch(() => null);
      if (!rows) {
        asked = false;
        continue;
      }
      const fresh = rows.filter((row) => !mine.receipts.some((item) => item.receipt.event.id === row.receipt.event.id));
      if (fresh.length) {
        mine = await worker.pay
          .keep(fresh.map((row) => ({ event: row.receipt.event, title: "", via: "" })))
          .then(() => kept(worker, pubkey))
          .catch(() => mine);
      }
      for (const row of rows) status.set(row.receipt.event.id, row.status);
    }
    // Purchases begun and not finished: shown as that, each with one press to finish it. Never as bought.
    const settings = await settingsRead;
    $("library-open-row").hidden = settings.orders.length === 0;
    $("library-open").replaceChildren(
      ...settings.orders.map((order) => {
        const row = document.createElement("li");
        const what = document.createElement("span");
        what.className = "library-what";
        const name = document.createElement("strong");
        name.textContent = order.title || order.listing.slice(71);
        const where = document.createElement("small");
        where.textContent = `Not finished. ${order.via ? `Begun at ${host(order.via)}, ` : "Begun "}${day(order.at)}.`;
        what.append(name, where);
        const go = document.createElement("button");
        go.type = "button";
        go.className = "btn secondary";
        go.textContent = "Finish";
        go.onclick = () => {
          $("library").hidden = true;
          void openShop({ worker, pubkey, resize, request: { site: "", listing: order.listing }, done: () => void openLibrary({ worker, pubkey, resize, done }) });
        };
        row.append(what, go);
        return row;
      })
    );
    drawList(mine, status, asked, false);
  } catch (err) {
    console.error("bitlogin: purchases couldn't be opened:", err);
    $("library-note").textContent = "Your receipts couldn't be opened just now. Nothing was changed.";
  }
}
