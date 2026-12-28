// Buying, and what was bought (docs/paying.md), on BitLogin's own sign-in page and panel. A site names a listing and
// nothing else. This page fetches the listing and checks it, asks the selling service for a quote as the buyer, shows
// what it is, whose it is and what each part costs, pays from the person's own ecash wallet on a press, keeps the
// receipt with the account, and hands the site the receipt. The site never signs as the buyer and never sees the wallet.
//
// Nothing a listing, a seller or a service says is ever put on the page as markup: every word is written as text.
import { openPurchasesPage, openWalletPage } from "./endings.js";
import { pressCounts, showHeld } from "./press-guard.js";

const $ = (id) => document.getElementById(id);
const sats = (n) => `${Number(n).toLocaleString()} ${n === 1 ? "sat" : "sats"}`;
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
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

const shortKey = (npub) => `${npub.slice(0, 11)}…${npub.slice(-6)}`;
/** A person's picture, from an https address alone; their first letter until it is here, and where it doesn't load. */
const drawPicture = (pic, { name, picture }) => {
  const letter = () => pic.replaceChildren(document.createTextNode((name || "?").trim().slice(0, 1).toUpperCase()));
  letter();
  if (typeof picture !== "string" || !/^https:\/\//u.test(picture)) return;
  const img = new Image();
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  img.onload = () => pic.replaceChildren(img);
  img.onerror = letter;
  img.src = picture;
};

/** Where the page begins to be free: under the panel's own bar, which stays at the top. */
const barBottom = () => (document.body.classList.contains("panel") ? (document.querySelector(".nav")?.getBoundingClientRect().bottom ?? 0) : 0);
/**
 * The foot of the question (docs/paying.md PY17) stays at the bottom of the frame while what is above it scrolls. Here:
 * - it says so while something is still under it (`more`);
 * - where little is left above it, the arrow that says so stands in the foot itself (`tight`);
 * - where the frame is too short for the whole of it, it doesn't stay, so that nothing of it is out of reach (`loose`).
 */
const fitFoot = () => {
  const foot = $("shop-foot");
  if (!foot || foot.offsetHeight === 0) return;
  foot.classList.toggle("loose", foot.offsetHeight > window.innerHeight - barBottom());
  // The fade above the foot is 2.6rem tall: under the bar, neither it nor its arrow could be seen.
  foot.classList.toggle("tight", foot.getBoundingClientRect().top - barBottom() < 2.6 * parseFloat(getComputedStyle(document.documentElement).fontSize));
  foot.classList.toggle("more", !foot.classList.contains("loose") && document.querySelector("main").getBoundingClientRect().bottom > foot.getBoundingClientRect().top + 4);
};
window.addEventListener("scroll", fitFoot, { passive: true });
window.addEventListener("resize", fitFoot);
if (typeof ResizeObserver === "function") for (const part of [$("shop-foot"), document.querySelector("main")]) if (part) new ResizeObserver(fitFoot).observe(part);
/** What for, how much, with the most the fees can add, to whom and from whom, all in the frame as it is drawn now. */
const sumInSight = () =>
  [$("shop-total"), $("shop-what"), $("shop-payee"), $("shop-payer")].every((part) => {
    const box = part.getBoundingClientRect();
    return box.height > 0 && box.top >= barBottom() - 1 && box.bottom <= window.innerHeight + 1 && box.left >= -1 && box.right <= window.innerWidth + 1;
  });

let lib = null;
let tries = 0;
/** What does the work here, fetched once: given up on after 20 seconds, and after a failure asked for anew (2026-12-22). */
const load = async () =>
  (lib ??= await Promise.race([
    import(tries++ === 0 ? "../vendor/bitlogin/bitlogin-ecash.js" : `../vendor/bitlogin/bitlogin-ecash.js?again=${tries}`),
    new Promise((_done, no) => setTimeout(() => no(new Error("Importing a module script failed: no answer in 20 s")), 20_000))
  ]));
const servicesKnown = () => {
  const tried = local ? lib.localService(document.documentElement.dataset.unlockService) : null;
  return tried ? [...lib.UNLOCK_SERVICES, tried] : [...lib.UNLOCK_SERVICES];
};

/** Where listings are looked for besides the relays a service names: on a local copy, a test relay. */
const testRelays = () => (local ? (document.documentElement.dataset.listingRelays ?? "").split(",").map((url) => url.trim()).filter(Boolean).slice(0, 3) : []);

/**
 * Whether a world is told what the person owns, wherever it was bought, without a question each time (2026-12-04,
 * the owner: what you bought goes with you; until then only what was bought from that world). On unless they turn it
 * off. A world is told only about listings it names (`have`), never the whole list.
 */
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

const noteHasAny = (pubkey) => {
  try {
    storage()?.setItem(HAS_KEY + pubkey, "1");
  } catch {
    /* noted when their receipts are next read */
  }
};
/** Keep a receipt, and note that this account holds one: the next site they sign in to is handed it at once. */
const keepBought = async (worker, pubkey, bought) => {
  const saved = await worker.pay.keep([bought]).catch(() => null);
  if (saved) noteHasAny(pubkey);
  return saved;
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
    if (receipt && receipt.buyer === pubkey) receipts.push({ receipt, title: item.title, via: item.via });
  }
  if (receipts.length) noteHasAny(pubkey);
  return { receipts, offline: state.offline, unsaved: state.unsaved, heard: state.heard ?? [] };
};
/**
 * What a service just said of closed purchases is kept beside the receipts, where it is news: one that is closed, or
 * one that was and no longer is. Its newest answer always takes the place of the one before.
 */
const hear = (worker, mine, heard) => {
  const news = heard.filter((one) => one.closed || mine.heard.some((had) => had.order === one.order && had.closed));
  return news.length ? worker.pay.keep([], news).catch(() => null) : Promise.resolve(null);
};
/** A refusal that said "closed", as it is kept: under the order it names, or the one that was asked about. */
const closedHeard = (err, { listing, order, title, paid = 0 }) => {
  const named = err.about.closed.order || order;
  // What was paid was paid on the order that was asked about, and on no other.
  return { order: named, listing, title: title ?? "", closed: err.about.closed, heard: Math.floor(Date.now() / 1000), ...(named === order && paid > 0 ? { paid } : {}) };
};
/** What is noted as paid on an order, in sats. */
const paidOn = (order) => (order?.paid ?? []).reduce((sum, part) => sum + part.sats, 0);
/**
 * An order that was asked about and is closed is let go, but only once it stands under Purchases as closed: it may have
 * money in it. Where that couldn't be kept, or the refusal named another order than this one, it stays as it is.
 * True where it was let go.
 */
const letGoClosed = async (worker, err, its) => {
  const state = await hear(worker, { heard: [] }, [closedHeard(err, its)]);
  if (err.about.closed.order && err.about.closed.order !== its.order) return false;
  if (!state?.heard?.some((one) => one.order === its.order && one.closed)) return false;
  await worker.pay.dropOrder(its.order).catch(() => null);
  return true;
};
/** How long the service is waited for before something held is said to be held: no longer than anybody notices. */
const HELD_WAIT_MS = 1200;
const kept = (worker, pubkey) => keptFrom(worker, pubkey, worker.pay.receipts());

/**
 * The receipts a site's signer is handed, so that it can answer "do they have this?" with no question: every good one
 * of this account's, wherever it was bought (2026-12-04), the newest first and at most 200. The signer answers a world
 * only for the listings it names. None where the person turned that off.
 */
export async function receiptsFor(worker, pubkey, site, { always = false } = {}) {
  // At sign-in, an account not known to hold any receipt has nothing looked up. Where BitLogin's page is shown for
  // a site that is signed in already, they are always looked up: something bought on another device is found then.
  if (!tellsWorlds(pubkey) || (!always && !hasAny(pubkey))) return [];
  await load();
  const mine = await kept(worker, pubkey);
  const now = Date.now() / 1000;
  return mine.receipts
    .filter(({ receipt }) => lib.receiptGood(receipt, { buyer: pubkey, listing: receipt.listing, now }) && !lib.receiptClosed(mine.heard, receipt))
    .sort((a, b) => b.receipt.issuedAt - a.receipt.issuedAt)
    .slice(0, 200)
    .map(({ receipt }) => receipt.event);
}

/**
 * A site asked to buy something.
 *   worker      the page's headless signer, with a full session
 *   pubkey      who is buying
 *   resize      tell a client the size this would like
 *   request     { site, listing }: the site that asked, and the listing's coordinate
 *   done        ({ receipt, delivery? } | null), once
 *   openWallet  (back, { title, parts? }) => void: the person asked for their wallet, to add what is missing for these
 *               parts. The site isn't answered: `back` brings them to this purchase again, asked afresh, and `done` is
 *               still called once, at its end
 *   again       () => void: "Try again" was pressed. Without it, the same worker is asked again
 *   active      () => boolean: whether this purchase is still the one on screen. Not: it writes nothing there
 *   paying      (on, order?) => void: money is about to go, for this order; then that it is over, with the order again
 *               where some of it went or may have
 *   payBy       until when a payment may begin, by Date.now(): from then on the site has stopped waiting, and none is offered
 *   settling    (work) => work: each payment the wallet makes, so that it is seen through after this stops waiting
 *   client      the page showing this panel, by address, where one is: the client that brought the buyer
 */
export async function openShop({ worker, pubkey, resize, request, me, done, openWallet, again, paidBefore, active = () => true, paying = () => {}, hold = async () => true, begin = async () => "stands", payBy = Infinity, settling = (work) => work, client: shownBy = "" }, lookedAtService = false, fromWallet = false, /** Whether sats arrived there. */ added = false, /** { order, key, client, asked, came }: what this purchase was quoted before the person went to their wallet. */ quotedBefore = null) {
  const views = [...document.querySelectorAll("#shop [data-shop]")];
  let finished = false;
  const show = (name) => {
    if (!active()) return;
    for (const view of views) view.hidden = view.dataset.shop !== name;
    $("shop-error").hidden = true;
    $("shop-nav").hidden = name !== "done";
  };
  const finish = (result, how) => {
    if (finished) return;
    finished = true;
    if (active()) $("shop").hidden = true;
    done(result, how);
  };
  /** It can't go on: say why, and offer Close, and "Try again" only where nothing was spent and trying may help. */
  const stop = (text, mayRetry = false, unsure = false) => {
    if (!active()) return;
    show("done");
    $("shop-done").textContent = text;
    $("shop-again").hidden = !mayRetry;
    // Nobody knows whether it was paid: the wallet will, and nothing is offered there to be paid again.
    $("shop-look").hidden = !unsure || !request.site;
    $("shop-see").hidden = true;
  };
  /**
   * They had it, and it can't be opened any more: why, and that it can't be bought again. Whom to ask stands under
   * Purchases. `mayHavePaid`: a part of a new order may have been paid, so it isn't said that nothing was charged.
   * `again` false: whether it can be bought again isn't known, and nothing is said of it.
   */
  const sayClosed = (closed, mayHavePaid = false, again = true) => {
    stop(!again ? lib.closedWords(closed) : `${lib.closedWords(closed)} ${mayHavePaid ? "This account can't buy it again, so don't pay again. If you paid part of a new order, contact the seller." : "This account can't buy it again. Nothing was charged for this new try."}`);
    if (mayHavePaid) paidBefore?.();
    if (active()) $("shop-see").hidden = !request.site;
  };
  $("shop-see").onclick = openPurchasesPage;
  /** Money went toward this: however the card is closed, the site hears that and the order, never the person's own no. */
  const moneyWent = (order, paidSats, unsure = false) => {
    moneyMoved = { order, paidSats, ...(unsure ? { unsure: true } : {}) };
    if (request.site) paying(false, moneyMoved);
  };
  $("shop-look").onclick = openWalletPage;
  /** When what stands there changed by itself, under somebody's finger: a press too soon after is not for it. */
  let changedAt = null;
  const nowSays = (text) => {
    if (!active()) return;
    stop(text, true);
    changedAt = performance.now();
    showHeld(changedAt, $("shop-again"));
  };
  $("shop-again").onclick = () => {
    if (finished || (changedAt !== null && !pressCounts(changedAt))) return;
    // This view ends without an answer: the site keeps waiting, and hears from the next one.
    finished = true;
    $("shop").hidden = true;
    if (again) again();
    else void openShop({ worker, pubkey, resize, request, me, done, openWallet, paidBefore, active, paying, hold, begin, payBy, settling, client: shownBy }, lookedAtService);
  };
  const working = (text) => {
    if (!active()) return;
    show("working");
    $("shop-working").textContent = text;
  };
  /** Money went and there is no receipt: the order and how much, so the site is told "paid, not confirmed", never "no" (PY16). */
  let moneyMoved = null;
  $("shop-close").onclick = () => finish(moneyMoved ? { unconfirmed: moneyMoved } : null);
  // Asked by a site, or opened from Purchases to finish something: then there is no site to name, or to answer.
  $("shop-for").hidden = !request.site;
  $("shop-site").textContent = request.site || "";
  $("shop").hidden = false;
  show("loading");
  resize("tall");
  /**
   * The site has stopped waiting: Pay could do nothing any more, so it goes, and what to do instead is said (2026-12-24).
   * "Try again" isn't offered: here it would only find the same. The computer may have slept, so the clock is read again
   * and again and no single timer is trusted.
   */
  let paidSoFar = quotedBefore?.paid;
  const late = () => Date.now() >= payBy && (stop(lib.lateWords(added, paidSoFar)), true);
  const watchTime = () => {
    const question = views.find((view) => view.dataset.shop === "confirm");
    const watch = setInterval(() => {
      if (finished || !active() || question.hidden) return clearInterval(watch);
      // Pressed, and the site is being asked: its answer says how it stands.
      if (!$("shop-yes").disabled && late()) clearInterval(watch);
    }, 1000);
  };
  // Back from the wallet too late: said before the seller is asked for anything.
  if (fromWallet && late()) return;

  /**
   * A purchase begun through another site than the one that asks now, or where this browser doesn't know where: what
   * it delivers goes to the one that asks, so that is said before the press. Begun here, or finished from Purchases,
   * there is nothing to say.
   */
  const begunAway = (via) => !!request.site && via !== request.site;
  const whereWords = (via) => `${via ? `You started this at ${host(via)}.` : "This was started somewhere else."} If you finish it here, ${host(request.site)} gets what you bought, too.`;
  /** "Finish it without …": the site that asks is handed the receipt, and not what was delivered. */
  let apart = false;
  const offerApart = (button, offered) => {
    button.hidden = !offered;
    button.textContent = offered ? `Finish it without ${host(request.site)}` : "";
  };

  /** Bought: kept before the site hears of it, in this browser first, then on the account's relays. */
  const handOver = async (bought, order, title, via, paid = {}) => {
    const saved = await keepBought(worker, pubkey, { event: bought.receipt.event, title, via });
    await worker.pay.dropOrder(order).catch(() => null);
    const words = `${lasts(bought.receipt)}${saved ? "" : " The receipt couldn't be kept just now: the seller's service holds it too, and it is fetched again when you next ask."}`;
    stop(`Bought. ${words}`);
    if (active()) $("shop-nav").hidden = true;
    const result = { receipt: bought.receipt.event, ...(bought.delivery && !apart ? { delivery: bought.delivery } : {}) };
    // A site's question ends as every other does, with the tick. Finished from Purchases, there is none.
    if (request.site) finish(result, { small: words, stays: !saved, ...paid });
    else setTimeout(() => finish(result), 1400);
  };
  /** Every part is paid: say what finishing does, and finish it at a press. */
  const askToCollect = (its, begun, paid) => {
    if (!active()) return;
    $("shop-collect-title").textContent = begun.title || begun.listing.slice(71);
    $("shop-collect-paid").textContent = `${sats(paid.sats)} paid. Begun ${day(begun.at)}.`;
    $("shop-collect-words").textContent = lib.finishWords(paid.finishing, begun.at);
    const other = begunAway(begun.via);
    $("shop-collect-where").hidden = !other;
    $("shop-collect-where").textContent = other ? whereWords(begun.via) : "";
    offerApart($("shop-collect-apart"), other);
    $("shop-collect-yes").disabled = false;
    show("collect");
    resize("menu");
    const askedAt = performance.now();
    const went = { order: begun.order, paidSats: paid.sats };
    // Paid already, so a site is told that, never "no".
    moneyWent(went.order, went.paidSats);
    $("shop-collect-stays").hidden = !request.site;
    showHeld(askedAt, $("shop-collect-yes"), $("shop-collect-apart"));
    $("shop-collect-no").onclick = () => finish({ unconfirmed: went });
    const go = async (without) => {
      if (!pressCounts(askedAt) || $("shop-collect-yes").disabled) return;
      apart = without;
      $("shop-collect-yes").disabled = true;
      working("Getting what you bought.");
      if (!(await hold())) return stop("You're signing out, so this wasn't finished. It stays under Purchases.", true);
      paying(true, went);
      try {
        const bought = await lib.unlockPaid(its, begun.listing, begun.order);
        moneyMoved = null;
        await handOver(bought, begun.order, begun.title, begun.via || (apart ? "" : request.site) || "", { paid: paid.sats });
      } catch (err) {
        if (err?.code === "closed") {
          // Behind what is said: relays are slow, and the order stays until it is kept as closed.
          void letGoClosed(worker, err, { listing: begun.listing, order: begun.order, title: begun.title, paid: paid.sats });
          return stop(lib.paidAndOver(err, paid.sats, begun.order, sats));
        }
        stop(`${err?.message || "It couldn't be finished just now. Nothing more is owed."} It is kept under Purchases as not finished.`);
      } finally {
        paying(false, moneyMoved);
      }
    };
    $("shop-collect-yes").onclick = () => go(false);
    $("shop-collect-apart").onclick = () => go(true);
  };

  let wallet;
  let listing;
  let client;
  let begunBefore = false;
  let begunOrder = "";
  let begunPaid = 0;
  /** One of this listing last heard to be closed, while its service says nothing now: said where nothing else can be. */
  let closedBefore = null;
  let sellerSoon = null;
  try {
    await load();
    const services = servicesKnown();
    // Everything that needs a relay or a service is asked for at once, and waited for where it is used: the person is
    // not kept looking at "Looking up" for one slow answer after another.
    const keys = { pubkey, auth: (req) => worker.pay.auth(req), open: (from, sealed) => worker.nip44Decrypt(from, sealed) };
    const clients = services.map((service) => ({ service, client: lib.createUnlockClient(service, keys) }));
    const policiesSoon = Promise.all(clients.map(({ client: c }) => c.policy().catch(() => null)));
    // What was begun, and what a mint was asked to pay of it. Unread, nothing is sold: it could be paid for twice.
    const settingsSoon = worker.pay.settings();
    settingsSoon.catch(() => null);
    const foundSoon = policiesSoon.then((policies) => worker.pay.listing(request.listing, [...testRelays(), ...policies.flatMap((policy) => policy?.relays ?? [])]));
    foundSoon.catch(() => null);
    sellerSoon = worker.pay.profile(lib.sellerOf(request.listing)).catch(() => ({ name: "" }));
    // The receipts first: something already held is never charged for again.
    const mine = await kept(worker, pubkey);
    // With the one just found at the service, also where this browser couldn't keep it.
    const theirReceipts = [...mine.receipts.map((item) => item.receipt), ...(lookedAtService?.event ? [lookedAtService] : [])];
    const best = (heard) => lib.bestReceipt(theirReceipts.filter((receipt) => receipt.listing === request.listing && !lib.receiptClosed(heard, receipt)), { buyer: pubkey, listing: request.listing, now: Date.now() / 1000 });
    const holds = best([]);
    // Something held, or last heard to be closed: the service that gave it is asked first, for a moment. What it says now
    // stands, both ways. With no answer in time it stays as it was.
    closedBefore = lib.closedFor(mine.heard, request.listing);
    const said = holds || closedBefore ? await lib.seenSoon(Promise.any(clients.filter(({ service }) => !holds || service.pubkey === holds.service).map(({ client: c }) => c.bought(request.listing))), HELD_WAIT_MS) : null;
    if (said) void hear(worker, mine, said.heard);
    if (said?.closed) return sayClosed(said.closed, !!lib.begunOf((await settingsSoon.catch(() => ({ orders: [] }))).orders, request.listing)?.paid?.length);
    // By its own order: something for a time may have been closed once and bought again since.
    const heardNow = said ? [...said.heard, ...mine.heard.filter((had) => !said.heard.some((one) => one.order === had.order))] : mine.heard;
    closedBefore = lib.closedFor(heardNow, request.listing);
    const held = best(heardNow);
    const itAlone = () => ({ receipt: held.event });
    // To the very site it was bought through, what it delivers goes along: that may never have reached it. The service
    // gives it again for the asking and nothing is paid; where it doesn't answer soon, the receipt goes alone. Any other
    // site may name any listing, so it gets the receipt alone, also after "Show it". Being the seller's own site isn't
    // enough: a site's file says that of itself. Nor is it where this browser doesn't know where it was bought.
    const itAgain = async (via) => {
      if (!request.site || via !== request.site) return itAlone();
      const its = clients.find(({ service }) => service.pubkey === held.service)?.client;
      const given = its ? await lib.seenSoon(its.unlock({ coordinate: held.listing }, held.order)) : null;
      return { ...itAlone(), ...(given?.delivery ? { delivery: given.delivery } : {}) };
    };
    if (held) {
      const item = mine.receipts.find((entry) => entry.receipt.event.id === held.event.id);
      // Held, wherever it was bought, and the person lets worlds be told: the receipt is handed over as `have` would
      // hand it (2026-12-04). Turned off, they are asked first.
      if (!request.site || tellsWorlds(pubkey)) {
        if (request.site) return void finish(await itAgain(item?.via), { said: "You already have this.", small: `${lasts(held)} Nothing was charged.`, longer: true });
        // Said for a moment, so a press isn't met with nothing.
        stop(`You already have this. ${lasts(held)} Nothing was charged.`);
        $("shop-nav").hidden = true;
        return void setTimeout(() => finish({ receipt: held.event }), 1300);
      }
      if (!active()) return;
      $("shop-held-title").textContent = item?.title || held.listing.slice(71);
      $("shop-held-lasts").textContent = lasts(held);
      show("held");
      resize("menu");
      const askedAt = performance.now();
      showHeld(askedAt, $("shop-show"));
      $("shop-hide").onclick = () => finish(null);
      $("shop-show").onclick = async () => {
        if (!pressCounts(askedAt)) return;
        $("shop-show").disabled = true;
        finish(await itAgain(item?.via));
        $("shop-show").disabled = false;
      };
      return;
    }

    // One of theirs whose every part is paid is finished whatever its listing says by now, or if it is gone: only
    // paying needs a listing. No wallet is opened for it.
    const begunHere = lib.begunOf((await settingsSoon).orders, request.listing);
    let notAsked = false;
    if (begunHere) {
      begunOrder = begunHere.order;
      begunPaid = paidOn(begunHere);
      const its = clients.find(({ service }) => service.endpoint === begunHere.service)?.client;
      const paid = its ? await lib.seenSoon(foundSoon.then((seen) => seen?.event)).then((event) => lib.paidOrder(its, begunHere, event)).catch((err) => {
        if (err?.code === "amount" || err?.code === "closed") throw err;
        notAsked = true;
        return null;
      }) : null;
      if (paid) return askToCollect(its, begunHere, paid);
    }

    // The listing, from the relays its service names (and, on a local copy, a test relay where test listings are
    // kept, so none need be put on a public one). Which service is not yet known: each one BitLogin knows was asked.
    const policies = await policiesSoon;
    const found = await foundSoon;
    // One its seller has stopped selling is taken too, for an order with money in it: `quote` refuses it.
    listing = lib.readListing(found.event, request.listing, services, true);
    if (notAsked && (!listing || lib.underFloor(listing))) {
      const went = (begunHere.paid ?? []).reduce((sum, part) => sum + part.sats, 0);
      if (went) moneyWent(begunHere.order, went);
      return stop(`${host(begunHere.service)} didn't answer, so this couldn't be finished just now. Anything you paid still counts, and it stays under Purchases.`, true);
    }
    if (!listing && !found.event && begunHere?.paid?.length) {
      moneyWent(begunHere.order, begunHere.paid.reduce((sum, part) => sum + part.sats, 0));
      return stop("BitLogin couldn't look this up right now, so you can't go on here. What you paid still counts, and it stays under Purchases.", true);
    }
    if (!listing && closedBefore) return sayClosed(closedBefore, false, false);
    if (!listing) return stop(found.event ? "This site asked to sell something BitLogin can't check: its listing isn't signed by its seller, or names a service BitLogin doesn't buy from. Nothing was spent." : found.answered ? "This site asked to sell something no relay knows of. Nothing was spent." : "No relay answered just now, so what is for sale couldn't be looked up. Nothing was spent.", !found.event && !found.answered);
    // Its price is divided between several people, which BitLogin can't yet do: it is not sold with that ignored.
    if (listing.shared && !lib.sharesOpenAt(location.origin)) return stop("This is sold with its price shared between several people, which isn't switched on yet. Nothing was spent.");
    if (listing.shared && !listing.shares) return stop("This is sold with its price shared between several people, and the shares its seller wrote don't add up. Nothing was spent.");
    // Nothing in a world is sold under the floor (owner, 2026-11-21): the service's fee would be too large a part of it.
    if (lib.underFloor(listing)) return stop(`This is listed at ${sats(listing.priceSats)}, under the ${sats(lib.LEAST_PRICE_SATS)} that is the least anything in a world is sold for. Nothing was spent.`);
    const at = clients.findIndex(({ service }) => service.pubkey === listing.service.pubkey);
    if (!policies[at] && closedBefore) return sayClosed(closedBefore, false, false);
    if (!policies[at]) return stop(`${host(listing.service.endpoint)}, which sells this, didn't answer. Nothing was spent.`, true);
    client = clients[at].client;
    // A test service, with pretend sats (BitUnlock's sandbox): tried only on a local copy of BitLogin. Its policy
    // says so itself. It is given a session of its own, and what it is owed is settled by a call and by no wallet.
    const pretend = policies[at].sandbox === true;
    if (pretend) {
      if (!local) return stop("This names a test service, which is tried only on a test copy of BitLogin. Nothing was spent.");
      client = lib.createUnlockClient(listing.service, keys, { sandbox: await sandboxSession(listing.service) });
    }

    // The service's own record of this account's receipts: one bought on another device is found here, and kept.
    // Where it can't be asked, that is said and nothing is sold: something already bought isn't charged for again.
    const { rows: theirs, heard, closed: gone } = await client.bought(listing.coordinate);
    void hear(worker, mine, heard);
    if (gone) return sayClosed(gone, !!begunHere?.paid?.length);
    const already = lookedAtService ? null : theirs.find((row) => row.status === "active" && lib.receiptGood(row.receipt, { buyer: pubkey, listing: listing.coordinate, now: Date.now() / 1000 }));
    if (already) {
      await keepBought(worker, pubkey, { event: already.receipt.event, title: listing.title, via: "" });
      if (!active()) return;
      $("shop").hidden = true;
      return void openShop({ worker, pubkey, resize, request, me, done, openWallet, again, paidBefore, active, paying, hold, begin, payBy, settling, client: shownBy }, already.receipt);
    }

    if (!pretend) {
      wallet = lib.createEcashWallet(worker.ecash);
      await wallet.open();
      // Back from the wallet: sats paid for there may still be on their way in. Waited for a moment, and no longer.
      if (fromWallet) await Promise.race([wallet.mended().catch(() => {}), new Promise((ready) => setTimeout(ready, 4000))]);
    }
    // A purchase begun before is taken up again, by the order BitLogin kept the id of: never a second order beside
    // one that is open, and never a second charge for a part that was paid.
    const settings = await settingsSoon;
    let open = lib.begunOf(settings.orders, listing.coordinate, listing.service.endpoint);
    begunBefore = !!open;
    let plan = null;
    const before = lib.goesOn(quotedBefore, listing.priceSats);
    let known = { paid: [], open: [] };
    try {
      if (open) {
        begunOrder = open.order;
        // What became of a payment nobody knew the end of is asked of the mint before the service is asked to look
        // again: its look may put a new invoice in the place of one whose payment is still on its way.
        known = await lib.whatBecame(open, { ask: (mint, quote) => (wallet ? wallet.ended(mint, quote) : Promise.resolve({ state: "unknown" })), notePaid: (part) => worker.pay.notePaid(begunOrder, part) });
        begunPaid = Math.max(begunPaid, paidOn(known));
        plan = await client.resume(listing, begunOrder, known);
      }
      // The order it kept is finished or gone: it is let go, and the service is asked whether it knows of another.
      if (open && !plan) {
        await worker.pay.dropOrder(open.order).catch(() => null);
        open = null;
        begunBefore = false;
      }
      // One begun elsewhere, with money in it, is finished here and never paid for twice.
      plan ??= await client.resume(listing, undefined, undefined, before?.order);
      // Back from the wallet: the order this purchase was quoted before goes on, with new invoices where the old ran
      // out. A seller sees each order that was ever quoted, so no second one is made. Nothing was paid on it: an order
      // is kept with the account before that. Where it can't go on, there is a new one.
      plan ??= before && !listing.stopped ? await client.goOn(listing, before.order) : null;
      // Stopped by its seller: only what has money in it goes on. (A payment that may be on its way stopped it above.)
      if (listing.stopped && plan?.legs.every((leg) => leg.status !== "settled")) plan = null;
    } catch (err) {
      if (err?.code !== "withdrawn") throw err;
      // It can't be finished. Said plainly, with what went: nothing here pretends otherwise. An order that money went
      // into is kept. One whose payment may still be on its way never comes here: `resume` stops before that.
      const went = Math.max(known.paid.reduce((sum, part) => sum + part.sats, 0), err.about.arrived ?? 0);
      if (went > 0) {
        moneyWent(open?.order ?? begunOrder, went);
        return stop(lib.paidAndOver(err, went, open?.order ?? "", sats));
      }
      if (open) await worker.pay.dropOrder(open.order).catch(() => null);
      if (err.about.byService) return stop(`${open?.title || listing.title}: ${err.message} If you paid part of it somewhere else, ask the seller.`);
      return stop(`${open?.title || listing.title} was withdrawn by its seller, and can't be finished. Anything you paid toward it went to the seller or to ${host(listing.service.endpoint)}, and can't be taken back from here: ask the seller.`);
    }
    const same = !open && !!plan && plan.order === before?.order;
    const key = open?.key ?? (same ? before.key : lib.newOrderKey());
    // Who the client is, for a listing that shares its price with one: the page showing this panel, by the key its
    // own /.well-known/nswp.json names. Never a world's word. Decided before the first quote, and kept with the order.
    const clientKey = !listing.shared ? "" : open ? open.client : same ? before.client : shownBy ? (await lib.readWorld(shownBy, { local })).share : "";
    plan ??= await client.quote(listing, key, clientKey);
    // The plan is held to what the seller wrote: an ordinary listing has no shares in it, and a shared one is divided
    // here by the rule and must match. Anything else is refused before a word of it is shown.
    lib.holdToListing(plan, listing, { client: clientKey, buyer: pubkey, fee: policies[at].fee });
    const shareNames = new Map();
    for (const leg of plan.legs) if (leg.role === "share") shareNames.set(leg.to, (await worker.pay.profile(leg.to).catch(() => ({ name: "" }))).name);
    const seller = await sellerSoon;

    // What each unpaid part costs to send, from the mint: before anything is spent.
    const due = plan.legs.filter((leg) => leg.status !== "settled");
    const quotes = new Map();
    let fees = 0;
    if (!pretend && wallet.state().mints.length > 0) {
      for (const leg of due) {
        // Every part from one mint: the one the first is quoted at.
        const quoted = await wallet.quote(leg.invoice, [...quotes.values()][0]?.mint);
        if (quoted.amount !== leg.sats) return stop("The seller's service answered with a payment plan that doesn't match what was asked. Nothing was spent.");
        quotes.set(leg.hash, quoted);
        fees += quoted.feeReserve;
      }
    }
    const owed = due.reduce((sum, leg) => sum + leg.sats, 0);
    const mint = quotes.size ? [...quotes.values()][0].mint : "";
    // What the mint takes for itself, where it does: a part is paid only if that is there too.
    const mintFees = mint ? await wallet.mintFees(mint, due.map((leg) => leg.sats)) : 0;
    const routing = fees;
    fees += mintFees;
    // Of the mint that pays, and of no other: sats at another one can't be used for it.
    const have = mint ? wallet.balance(mint) : 0;
    const waits = mint ? wallet.waiting(mint) : 0;
    const elsewhere = pretend ? 0 : wallet.balance() - have;
    const line = (label, value) => {
      const row = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    };
    const sellerWord = listing.shares?.find((share) => share.to === listing.seller)?.label;
    const who = { seller: sellerWord && sellerWord !== "seller" ? `To the seller, for the ${sellerWord}` : "To the seller", service: `To ${host(listing.service.endpoint)}, its fee` };
    /** A share: the seller's word for it, the name in that person's own profile, and their key shortened beside it. */
    const shareLine = (leg) => `To ${shareNames.get(leg.to) || "an account with no name"} (${leg.to.slice(0, 8)}…${leg.to.slice(-4)}), for the ${leg.label}`;
    // Put away while it was being looked up.
    if (!active()) return;
    $("shop-title").textContent = listing.title;
    // The seller as every site shows a person (the owner's rule): picture and name, the npub shortened below, and the
    // short npub as the name where they have no profile.
    const npub = lib.encodeNpub(listing.seller);
    const shortNpub = shortKey(npub);
    $("shop-seller").textContent = seller.name || shortNpub;
    $("shop-seller-key").textContent = shortNpub;
    $("shop-seller-key").title = npub;
    // Said once where they have no name: the name line is the key then.
    $("shop-seller-key").hidden = !seller.name;
    drawPicture($("shop-seller-pic"), seller);
    // Below, always in sight: what for, to whom, and from whom.
    $("shop-item").textContent = listing.title || "An item with no name";
    $("shop-item").title = listing.title;
    $("shop-to").textContent = seller.name || shortNpub;
    $("shop-to").title = npub;
    const others = plan.legs.filter((leg) => leg.role === "share").length;
    $("shop-to-more").hidden = others === 0;
    $("shop-to-more").textContent = others === 1 ? "and one other" : `and ${others} others`;
    const drawPayer = () => {
      const mine = me?.now() ?? { npub: lib.encodeNpub(pubkey), name: "", picture: "" };
      $("shop-me").textContent = mine.name;
      $("shop-me").hidden = !mine.name;
      $("shop-me-key").textContent = shortKey(mine.npub);
      $("shop-payer").title = mine.npub;
      drawPicture($("shop-me-pic"), mine);
    };
    drawPayer();
    // Their profile may still be on its way from a relay.
    void me?.changed().then(() => !finished && active() && drawPayer()).catch(() => {});
    // In large, what leaves the wallet now: of a purchase begun before, only what is left of it (PY17).
    $("shop-price").textContent = owed === 0 ? "Paid already" : owed.toLocaleString();
    $("shop-unit").hidden = owed === 0;
    $("shop-unit").textContent = owed === 1 ? " sat" : " sats";
    $("shop-paid").hidden = owed === 0 || owed === plan.totalSats;
    $("shop-paid").textContent = `of ${plan.totalSats.toLocaleString()}, ${(plan.totalSats - owed).toLocaleString()} paid already`;
    // Said before the rest is paid. That it can't be made right now comes first: with all three, the last lines are scrolled to.
    const toKnow = [
      plan.stopped || listing.stopped ? "The seller has stopped selling this. You've already paid part of it, so you can still finish." : "",
      plan.paused ? "It can't be made right now. You've already paid part of this, and it still counts. You can pay the rest now and open it under Purchases once it can be made again, or wait and pay the rest then." : "",
      plan.agreed ? `You started at ${sats(plan.totalSats)}, and that price stays for you. It's ${listing.priceSats.toLocaleString()} now.` : "",
      // Part of it paid, or all of it, and not through this site.
      owed < plan.totalSats && begunAway(open?.via) ? whereWords(open?.via) : ""
    ].filter(Boolean);
    offerApart($("shop-apart"), owed === 0 && begunAway(open?.via));
    $("shop-known").hidden = toKnow.length === 0;
    $("shop-known").textContent = toKnow.join(" ");
    // First of the list too: in a frame of its full height the foot, which has the sum beside Pay, lies far below.
    const pays = line(plan.agreed ? "Left" : "You pay", sats(owed));
    pays.id = "shop-you-pay";
    $("shop-lines").replaceChildren(
      ...(plan.agreed ? [line("Paid", sats(plan.totalSats - owed))] : []),
      ...(owed === 0 ? [] : [pays]),
      ...plan.legs.map((leg) => line(`${leg.role === "share" ? shareLine(leg) : (who[leg.role] ?? "To another party")}${leg.status === "settled" ? " (paid already)" : ""}`, sats(leg.sats))),
      ...(pretend ? [line("Paid with", "pretend sats: a test service")] : quotes.size ? [line("Sending fees, at most", sats(routing)), ...(mintFees ? [line("The mint's own fees, at most", sats(mintFees))] : []), line("From", host(mint)), line(elsewhere ? "You hold there" : "You hold", sats(have))] : [])
    );
    $("shop-fees").hidden = pretend || fees === 0;
    $("shop-fees").textContent = `and at most ${fees.toLocaleString()} in fees`;
    $("shop-service").textContent = host(listing.service.endpoint);
    $("shop-lasts").textContent = listing.termSeconds ? `It lasts ${span(listing.termSeconds)}.` : "The receipt says how long it lasts.";
    // With every part paid there is nothing to quote and nothing to hold: it is only finished.
    const short = !pretend && owed > 0 && (quotes.size === 0 || have - waits < owed + fees);
    // Back from the wallet, and it isn't the sum they went for: said, whether or not they hold enough for it.
    const came = { price: plan.totalSats, most: quotes.size ? owed + fees : null };
    const changed = lib.changedWords(quotedBefore?.came, came);
    $("shop-short").hidden = !short && !changed;
    // Enough is there, and some of it waits on an earlier payment: adding more isn't what is needed.
    const onlyWaits = short && quotes.size > 0 && have >= owed + fees;
    // What is missing, in numbers, and first: in a small frame the longest words don't all fit. "Add sats" opens with it filled in, worked out again there from the mint's own answer.
    const parts = due.map((leg) => ({ invoice: leg.invoice, sats: leg.sats }));
    const missing = !short || onlyWaits ? null : quotes.size ? owed + fees - (have - waits) : null;
    $("shop-short").textContent = !short
      ? changed
      : onlyWaits
        ? `This needs up to ${sats(owed + fees)}. Of the ${have.toLocaleString()} you hold${elsewhere ? " there" : ""}, ${waits.toLocaleString()} wait on an earlier payment. Ask again once that is settled.`
        : missing === null
          ? // No mint, so what sending costs isn't known: no sum is guessed here that the next page then changes.
            `You have no ecash wallet yet. Press "Add sats" to start one. This needs ${sats(owed)} and a little more for fees, and the exact sum is filled in there. Then you come back here.`
          : `${missing === 1 ? "1 sat is" : `${missing.toLocaleString()} sats are`} missing. With fees this needs up to ${sats(owed + fees)}, and you hold ${sats(have)}${elsewhere ? ` at ${host(mint)}` : ""}.${waits ? ` ${waits.toLocaleString()} of them wait on an earlier payment.` : ""}${changed ? ` ${changed}` : ""}`;
    // Paid in full, and begun elsewhere: how long ago isn't known here. Words for a press only, so the listing's is enough.
    const tagged = lib.deliveryModeOf(found.event, listing.coordinate);
    $("shop-finish-words").hidden = owed > 0;
    $("shop-finish-words").textContent = owed > 0 ? "" : lib.finishWords(lib.finishing(tagged, tagged), Date.now() / 1000);
    $("shop-stays").hidden = owed > 0 || !request.site;
    $("shop-yes").hidden = short;
    $("shop-yes").disabled = false;
    $("shop-no").disabled = false;
    $("shop-yes").textContent = owed === 0 ? "Finish, nothing more to pay" : owed < plan.totalSats ? `Pay the ${sats(owed)} that is left` : `Pay ${sats(owed)}`;
    // Nothing can be un-bought once every part is paid.
    $("shop-no").textContent = owed === 0 ? "Not now" : "Don't pay";
    $("shop-wallet").hidden = !short;
    $("shop-wallet").textContent = onlyWaits ? "Open my wallet" : "Add sats";
    paidSoFar = { before: plan.totalSats - owed, left: owed };
    if (late()) return;
    show("confirm");
    resize("tall");
    fitFoot();
    watchTime();
    const askedAt = performance.now();
    showHeld(askedAt, $("shop-yes"));
    // "Declined" says that nothing was paid: never where some of it was, here or in another browser.
    const partGone = begunBefore || owed < plan.totalSats;
    if (partGone) paidBefore?.();
    $("shop-no").onclick = () => finish(partGone ? null : { declined: true });
    $("shop-wallet").onclick = () => {
      if (!openWallet) return void finish(null);
      // This view ends here without an answer: the purchase goes on once they are back from the wallet, where the
      // plan and what they hold are read again.
      finished = true;
      $("shop").hidden = true;
      openWallet((arrived = false) => void openShop({ worker, pubkey, resize, request, me, done, openWallet, again, paidBefore, active, paying, hold, begin, payBy, settling, client: shownBy }, lookedAtService, true, added || arrived, { order: plan.order, key, client: clientKey, asked: listing.priceSats, came, paid: paidSoFar }), { title: listing.title, ...(onlyWaits ? {} : { parts }) });
    };
    const say = (text) => {
      $("shop-short").textContent = text;
      $("shop-short").hidden = !text;
      fitFoot();
      // In a short frame the words themselves can leave no room for the rest: they go again, or nobody could pay there.
      if (!text || !$("shop-foot").classList.contains("loose")) return;
      $("shop-short").scrollIntoView({ block: "nearest" });
      setTimeout(() => !finished && $("shop-short").textContent === text && say(""), 10_000);
    };
    showHeld(askedAt, $("shop-apart"));
    $("shop-yes").onclick = () => go(false);
    $("shop-apart").onclick = () => go(true);
    // Where it was bought: here, by the press that pays. With nothing left to pay it stays where it was begun, if known.
    const via = () => (owed > 0 && request.site) || open?.via || (!apart && request.site) || "";
    const go = async (without) => {
      if (!pressCounts(askedAt) || $("shop-yes").disabled) return;
      apart = without;
      if (late()) return;
      // Nobody pays without what for, how much, to whom and from whom in sight at that moment (PY17).
      if (!sumInSight()) return say("Nothing was paid just now. Make this window larger, then press again.");
      $("shop-yes").disabled = true;
      // One answer: once Pay is pressed the other button is out of reach, until this says that nothing was paid.
      $("shop-no").disabled = true;
      // The page that asked still waits for it, and puts nothing else in its place from here on. A page that answers does
      // so at once: only where it is slow is anything said meanwhile.
      const slow = setTimeout(() => say("Asking the site whether it still waits."), 1500);
      const site = await begin();
      clearTimeout(slow);
      if (finished || !active()) return;
      if (site === "silent") {
        $("shop-yes").disabled = false;
        $("shop-no").disabled = false;
        return say("We couldn't reach the site, so nothing was paid just now. Go back to it, then press again here.");
      }
      say("");
      working("Paying.");
      if (site !== "stands") return stop("The site isn't waiting for this any more, so nothing was paid just now. Go back to it and ask again.");
      // A sign-out waits for a payment, and lets no new one begin.
      if (!(await hold())) return stop("You're signing out, so nothing was paid just now. Sign in again to pay.", true);
      if (finished || !active()) return paying(false);
      try {
        // The order is kept with the account before a sat moves: its id, and the key it was asked with. If that
        // can't be written down, nothing is paid.
        try {
          await worker.pay.keepOrder({ listing: listing.coordinate, order: plan.order, key, service: listing.service.endpoint, title: listing.title, via: (owed > 0 && request.site) || open?.via || "", client: clientKey });
        } catch {
          paying(false);
          return stop("This purchase couldn't be written down first, so nothing was paid just now.", true);
        }
        // Put away since the press, and its site told so: nothing is paid after that.
        if (finished || !active()) {
          if (!begunBefore) await worker.pay.dropOrder(plan.order).catch(() => null);
          return paying(false);
        }
        // Put away from here on, nobody can say yet whether it went.
        paying(true, { order: plan.order, paidSats: owed || plan.totalSats, ...(owed === plan.totalSats ? { unsure: true } : {}) });
        let feesPaid = 0;
        const proofs = known.paid.map((part) => part.proof).filter(Boolean);
        const sent = new Set();
        /** Not known when this said so, and known now: while it is still on screen, it says how it ended. */
        const follow = async (went) => {
          const still = () => !finished && active();
          if (!still()) return;
          const before = plan.totalSats - owed + plan.legs.filter((leg) => sent.has(leg.hash)).reduce((sum, leg) => sum + leg.sats, 0);
          if (!went) {
            if (before === 0) {
              moneyMoved = null;
              paying(false);
              // The order is kept: "Try again" looks at it once more, and never begins a second one beside it.
              return nowSays("This wasn't paid after all. Nothing was charged.");
            }
            moneyMoved = { order: plan.order, paidSats: before };
            paying(false, moneyMoved);
            return nowSays(`The rest wasn't paid after all. The ${sats(before)} you paid still count.`);
          }
          moneyMoved = { order: plan.order, paidSats: before };
          paying(false, moneyMoved);
          let rested = false;
          // It says that it waits, with Close beside it and nothing to pay again.
          const resting = () => {
            rested = true;
            stop(`${sats(before)} of this was paid. The seller's service has been asked very often just now, so BitLogin waits a minute and then asks again by itself. Don't pay again. You can close this: the purchase is kept under Purchases as not finished.`, false, true);
          };
          const now = await lib.followPaid({ client, listing, order: plan.order, proofs, sent, still, resting }).catch(() => null);
          if (!still()) return;
          if (!now) return rested ? stop(`${sats(before)} of this was paid, but the seller's service hasn't counted it yet. Don't pay for it again now. The purchase is kept under Purchases as not finished: look there in a few minutes.`, false, true) : undefined;
          if (now.over) return stop(lib.paidAndOver(now.over, before, plan.order, sats));
          if (now.bought) return handOver(now.bought, plan.order, listing.title, via(), { paid: plan.totalSats, fee: feesPaid });
          nowSays(`${sats(now.counted)} of this was paid, and it still counts. The rest isn't paid yet.`);
        };
        const bought = await lib.completePurchase({
          client,
          listing,
          plan,
          paid: known.paid,
          notePaid: (part) => {
            sent.add(part.hash);
            if (part.proof) proofs.push(part.proof);
            return worker.pay.notePaid(plan.order, part);
          },
          late: (went) => void follow(went),
          progress: (step) => working("paying" in step ? `Paying ${sats(step.paying.sats)} ${step.paying.role === "seller" ? "to the seller" : step.paying.role === "service" ? `to ${host(listing.service.endpoint)}` : step.paying.role === "share" ? `for the ${step.paying.label}` : "to another party"}.` : "Paid. Fetching your receipt."),
          pay: async (leg) => {
            if (pretend) return client.settle(leg.hash).then(() => ({}));
            const quoted = quotes.get(leg.hash) ?? (await wallet.quote(leg.invoice));
            if (quoted.amount !== leg.sats) throw new lib.PurchaseError("plan", "A part of the payment plan changed. Nothing more was spent.");
            // Which mint, and its own id for the payment: written down before it is asked, or it isn't asked at all.
            await worker.pay.noteTried(plan.order, lib.triedPart(leg, quoted)).catch(() => {
              throw new lib.PurchaseError("plan", "This payment couldn't be written down first, so it wasn't made.");
            });
            const went = await settling(wallet.pay(quoted));
            feesPaid += went.fee ?? 0;
            return went;
          }
        });
        await handOver(bought, plan.order, listing.title, via(), { paid: plan.totalSats, fee: feesPaid });
      } catch (err) {
        // What was noted as paid goes to the account's relays now, for another device.
        void worker.pay.settings().catch(() => null);
        try {
          // Stopped after money went: said plainly, with how much, that there is no receipt yet, and how it is finished.
          if (err?.name === "PartPaidError") moneyMoved = { order: plan.order, paidSats: err.paidSats };
          else if (err?.code === "receipt" || err?.code === "delivery") moneyMoved = { order: plan.order, paidSats: plan.totalSats };
          // With what was paid of it before this.
          const allPaid = plan.totalSats - owed + (err?.name === "PartPaidError" ? err.paidSats : 0);
          const over = err?.name === "PartPaidError" ? lib.paidAndOver(err.cause_, allPaid, plan.order, sats) : null;
          const shut = err?.name === "PartPaidError" ? err.cause_ : err;
          if (shut?.code === "closed") void letGoClosed(worker, shut, { listing: listing.coordinate, order: plan.order, title: listing.title, paid: allPaid });
          if (over) return stop(over);
          // Every part was paid before, and nothing just now.
          if (shut?.code === "closed") return stop(lib.paidAndOver(shut, allPaid, plan.order, sats) ?? shut.message);
          if (err?.name === "PartPaidError" && err.cause_?.code === "unclear") return stop(lib.restUnclear(sats(err.paidSats)), false, true);
          if (err?.name === "PartPaidError") return stop(`${sats(err.paidSats)} of this was paid, and the rest didn't go. You have no receipt yet, and what was paid can't be taken back from here. It is kept under Purchases as not finished: finish it there, or ask again from the site. What was paid is counted, and never charged twice.`);
          // Paid in full, and no receipt yet: the order is kept, and finished from Purchases or by asking again.
          if (err?.code === "receipt" || err?.code === "delivery") return stop(`${err.message} It is kept under Purchases as not finished.`);
          // Not known to be paid, and not known not to be: the order is kept, and the site is told so, never "no".
          if (err?.code === "unclear") {
            moneyMoved = { order: plan.order, paidSats: owed, ...(err.unsure && owed === plan.totalSats ? { unsure: true } : {}) };
            return stop(err.message, false, true);
          }
          // Nothing went, now or before: the order need not be remembered. One that money ever went into is kept, and so
          // is one kept from an earlier try: what became of that payment may still not be known.
          if (!begunBefore && plan.legs.every((leg) => leg.status !== "settled")) await worker.pay.dropOrder(plan.order).catch(() => null);
          stop(err?.message || "That didn't work, and nothing was paid just now.");
        } finally {
          paying(false, moneyMoved);
        }
      }
    };
  } catch (err) {
    if (err?.code === "closed") {
      void hear(worker, { heard: [] }, [closedHeard(err, { listing: request.listing, order: begunOrder, title: listing?.title, paid: begunPaid })]);
      return sayClosed(err.about.closed, begunBefore || begunPaid > 0);
    }
    if (err?.code === "amount") {
      // How much came in isn't said. The site hears only the order, and that it isn't confirmed.
      if (err.order) moneyWent(err.order, listing?.priceSats || 1);
      else paidBefore?.();
      return stop(err.message);
    }
    if (err?.code === "uncounted") {
      // Money went toward it, or may have: the site hears that, never "no". And there is somebody to turn to.
      moneyWent(begunOrder, err.sats, err.unsure);
      const npub = lib.encodeNpub(lib.sellerOf(request.listing));
      const seller = (await sellerSoon)?.name || `${npub.slice(0, 11)}…${npub.slice(-6)}`;
      return stop(`${err.message} If it stays like this, write to the seller, ${seller}.`, true);
    }
    if (begunBefore) paidBefore?.();
    const known = err?.code === "sold" || err?.code === "plan" || err?.code === "service";
    stop(known ? err.message : begunBefore ? "The purchase couldn't be opened. Nothing was spent just now, and anything you paid before still counts." : "The purchase couldn't be opened. Nothing was spent.", !known || err.code === "service");
  }
}

/** How many things with no name are looked up at one opening of Purchases. The rest are at the next. */
const NAMES_MOST = 12;
/** Paid orders asked for by themselves since this page was loaded: each once. After that it is the person's press. */
const askedAlone = new Set();
/** Which opening of Purchases is on screen: an earlier one draws nothing. */
let libraryTurn = 0;
/** What the person has bought, opened on its own from the account page. */
export async function openLibrary({ worker, pubkey, resize, me, done, active, paying, hold, settling, openWallet }) {
  const turn = ++libraryTurn;
  const here = () => turn === libraryTurn && (!active || active());
  $("library").hidden = false;
  $("library-list").replaceChildren();
  $("library-open").replaceChildren();
  $("library-open-row").hidden = true;
  $("library-empty").hidden = true;
  $("library-note").textContent = "Opening your receipts.";
  $("library-tell").checked = tellsWorlds(pubkey);
  $("library-tell").onchange = () => setTellsWorlds(pubkey, $("library-tell").checked);
  $("library-back").onclick = () => {
    libraryTurn++;
    $("library").hidden = true;
    done();
  };
  resize("tall");
  /** One that can't be opened any more: why, whom to ask about it, and a quiet way to look whether that still stands. */
  const closedRow = ({ order, listing, closed, paid }, title, bought) => {
    const row = document.createElement("li");
    row.className = "library-closed";
    const what = document.createElement("span");
    what.className = "library-what";
    const add = (tag, text, more = {}) => {
      const one = Object.assign(document.createElement(tag), more);
      one.textContent = text;
      return one;
    };
    what.append(add("strong", title), ...(bought ? [add("small", bought)] : []), add("span", `${paid ? `You paid ${sats(paid)} toward this. ` : ""}${lib.closedWords(closed)}`));
    const copy = (words, text) => {
      const button = add("button", words, { type: "button", className: "btn secondary" });
      button.onclick = () => navigator.clipboard.writeText(text).then(() => (button.textContent = "Copied"), () => (button.textContent = text));
      return button;
    };
    // Whoever is asked about it needs this, a shop or BitUnlock.
    const number = add("span", "", { className: "library-order" });
    number.append(add("small", "Order number"), add("span", order, { className: "connect-key" }), copy("Copy order number", order));
    what.append(number);
    if (closed.by === "seller") {
      const ask = add("small", "Didn't get your money back? Ask the seller: ");
      ask.append(add("a", "Open the seller's Nostr profile", { href: `https://njump.me/${lib.encodeNpub(lib.sellerOf(listing))}`, target: "_blank", rel: "noopener noreferrer" }));
      what.append(ask);
    }
    if (closed.askUs) {
      const more = document.createElement("details");
      more.append(add("summary", closed.by === "seller" ? "I didn't get my money back" : "I think this is a mistake"), add("p", "Write a private message to BitUnlock on Nostr, with your order number. BitUnlock holds no sats and can't send any back, but it can look into it."), copy("Copy BitUnlock's Nostr address", lib.encodeNpub(closed.askUs)));
      what.append(more);
    }
    const again = add("button", "Look again", { type: "button", className: "library-again" });
    again.onclick = async () => {
      again.disabled = true;
      again.textContent = "Looking.";
      const words = await lookAgain(order);
      // Changed, the list is drawn anew. Else it is said here.
      again.textContent = words;
      setTimeout(() => ((again.disabled = false), (again.textContent = "Look again")), 4000);
    };
    what.append(again);
    row.append(what);
    return row;
  };
  /** What this browser holds now, just after something was kept in it. How the relays answered stays as it was heard. */
  const asKept = async (mine) => {
    const now = await keptFrom(worker, pubkey, worker.pay.receiptsPeek()).catch(() => null);
    return now ? { ...now, offline: mine.offline, unsaved: mine.unsaved } : mine;
  };
  /** The orders begun and not finished, once they are read: one closed may still be among them, with what was paid. */
  let begunHere = [];
  let lookAgain = async () => "Not yet. Try again in a moment.";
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
      const shut = mine.heard.filter((one) => one.closed).map((one) => ({ ...one, paid: one.paid || paidOn(begunHere.find((order) => order.order === one.order)) }));
      // One whose receipt isn't here is listed too: it never goes from Purchases without a word.
      const alone = shut.filter((one) => !mine.receipts.some((item) => item.receipt.order === one.order));
      $("library-empty").hidden = mine.receipts.length + alone.length > 0;
      $("library-list").replaceChildren(
        ...alone.map((one) => closedRow(one, one.title || one.listing.slice(71), "")),
        ...mine.receipts.map(({ receipt, title, via }) => {
          const closed = shut.find((one) => one.order === receipt.order);
          if (closed) return closedRow(closed, title || closed.title || receipt.listing.slice(71), `${via ? `Bought at ${host(via)}, ` : "Bought "}${day(receipt.issuedAt)}`);
          const row = document.createElement("li");
          const what = document.createElement("span");
          what.className = "library-what";
          const name = document.createElement("strong");
          name.textContent = title || receipt.listing.slice(71);
          const where = document.createElement("small");
          where.textContent = `${via ? `Bought at ${host(via)}, ` : "Bought "}${day(receipt.issuedAt)}`;
          what.append(name, where);
          const state = document.createElement("span");
          const back = status.get(receipt.event.id) === "revoked";
          // Cancelled, and the service says itself that it isn't closed: it still opens.
          const still = back && mine.said?.some((one) => one.order === receipt.order && !one.closed);
          const gone = still ? "This was cancelled. You can still open it." : back ? "Taken back" : receipt.expiresAt && receipt.expiresAt <= now ? "Ran out" : "";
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
    const said = [];
    for (const service of servicesKnown()) {
      const theirs = await lib.createUnlockClient(service, keys).bought().catch(() => null);
      if (!theirs) {
        asked = false;
        continue;
      }
      const { rows } = theirs;
      said.push(...theirs.heard);
      if (await hear(worker, mine, theirs.heard)) mine = await asKept(mine);
      const fresh = rows.filter((row) => !mine.receipts.some((item) => item.receipt.event.id === row.receipt.event.id));
      if (fresh.length) {
        // One begun here is named as it was when it was begun.
        const begun = (await settingsRead).orders;
        const named = (row) => begun.find((order) => order.order === row.receipt.order);
        mine = await worker.pay
          .keep(fresh.map((row) => ({ event: row.receipt.event, title: named(row)?.title ?? "", via: named(row)?.via ?? "" })))
          .then(() => kept(worker, pubkey))
          .catch(() => mine);
      }
      for (const row of rows) status.set(row.receipt.event.id, row.status);
    }
    // Purchases begun and not finished: shown as that, each with one press to finish it. Never as bought.
    const settings = await settingsRead;
    begunHere = settings.orders;
    // One whose own receipt is here was finished after all (locked, or closed, before its receipt was kept): let go.
    const over = settings.orders.filter((order) => mine.receipts.some((item) => item.receipt.order === order.order));
    const open = settings.orders.filter((order) => !over.includes(order));
    void (async () => {
      for (const order of over) await worker.pay.dropOrder(order.order).catch(() => null);
    })();
    const drawOpen = (open) => {
      $("library-open-row").hidden = open.length === 0;
      $("library-open").replaceChildren(...open.map(openRow));
    };
    const openRow = (order) => {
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
        libraryTurn++;
        $("library").hidden = true;
        void openShop({ worker, pubkey, resize, request: { site: "", listing: order.listing }, me, active, paying, hold, settling, openWallet, done: () => {
          paying?.(false);
          if (active && !active()) return;
          void openLibrary({ worker, pubkey, resize, me, done, active, paying, hold, settling, openWallet });
        } });
      };
      row.append(what, go);
      return row;
    };
    const draw = () => drawList({ ...mine, said }, status, asked, false);
    // By a press only: asked once, and what the service says now is kept and shown.
    lookAgain = async (order) => {
      const answers = (await Promise.all(servicesKnown().map((service) => lib.createUnlockClient(service, keys).bought().catch(() => null)))).filter(Boolean);
      const now = answers.flatMap((one) => one.heard).filter((one) => one.order === order);
      if (!now.length) return "No answer just now. Nothing was changed.";
      if (now.some((one) => one.closed)) return "It's still closed.";
      await hear(worker, mine, now);
      const back = answers.flatMap((one) => one.rows).filter(({ receipt }) => receipt.order === order && !mine.receipts.some((item) => item.receipt.event.id === receipt.event.id));
      if (back.length) await worker.pay.keep(back.map(({ receipt }) => ({ event: receipt.event, title: "", via: "" }))).catch(() => null);
      mine = await asKept(mine);
      said.push(...now);
      for (const { rows } of answers) for (const row of rows) status.set(row.receipt.event.id, row.status);
      if (here()) draw();
      return "It can be opened again.";
    };
    drawOpen(open);
    draw();
    // One paid in full whose receipt never came is collected now, where that only hands over what is ready
    // (pay/collect.ts). Nothing here can pay. One it can't collect stays as it is, for a press.
    let left = open;
    for (const order of open) {
      const service = servicesKnown().find((one) => one.endpoint === order.service);
      if (!service || askedAlone.has(order.order)) continue;
      if (!here()) return;
      askedAlone.add(order.order);
      const client = lib.createUnlockClient(service, keys);
      const note = async () => (await worker.pay.listing(order.listing, [...testRelays(), ...((await client.policy().catch(() => null))?.relays ?? [])])).event;
      const bought = await lib.collectAlone(client, order, note, here).catch(async (err) => {
        // It can't be opened any more: it stands in the list as that, and isn't tried again.
        if (await letGoClosed(worker, err, { listing: order.listing, order: order.order, title: order.title, paid: paidOn(order) })) left = left.filter((one) => one !== order);
        mine = await asKept(mine);
        if (here()) (drawOpen(left), draw());
        return null;
      });
      if (!bought || (active && !active())) continue;
      if (!(await keepBought(worker, pubkey, { event: bought.receipt.event, title: order.title, via: order.via }))) continue;
      await worker.pay.dropOrder(order.order).catch(() => null);
      left = left.filter((one) => one !== order);
      mine = await kept(worker, pubkey).catch(() => mine);
      if (!here()) continue;
      drawOpen(left);
      draw();
    }
    // Something bought elsewhere is found with no name: its seller's own listing is asked for one, and it is kept with it.
    const relays = new Map();
    for (const { receipt, via } of mine.receipts.filter((item) => !item.title).slice(0, NAMES_MOST)) {
      if (!here()) return;
      const service = servicesKnown().find((one) => one.pubkey === receipt.service);
      if (service && !relays.has(service)) relays.set(service, (await lib.createUnlockClient(service, keys).policy().catch(() => null))?.relays ?? []);
      const found = await worker.pay.listing(receipt.listing, [...testRelays(), ...(relays.get(service) ?? [])]).catch(() => null);
      const title = lib.nameOfListing(found?.event, receipt.listing);
      if (!title || !(await worker.pay.keep([{ event: receipt.event, title, via }]).catch(() => null))) continue;
      mine = await asKept(mine);
      if (here()) draw();
    }
  } catch (err) {
    console.error("bitlogin: purchases couldn't be opened:", err);
    $("library-note").textContent = "Your receipts couldn't be opened just now. Nothing was changed.";
  }
}
