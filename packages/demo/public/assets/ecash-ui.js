// The ecash wallet's screens (docs/ecash.md), on BitLogin's own sign-in page and panel. This draws; the wallet itself
// is bitlogin-ecash.js, loaded only when a wallet is opened, and the worker keeps what it holds.
//
// Nothing a mint, a token or an invoice says is ever put on the page as markup: every word is written as text.
import { openWalletPage } from "./endings.js";
import { pressCounts, showHeld } from "./press-guard.js";

const $ = (id) => document.getElementById(id);
const sats = (n) => `${Number(n).toLocaleString()} ${n === 1 ? "sat" : "sats"}`;
const host = (url) => {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return url;
  }
};
/** How long the mint is waited for on one payment, as a purchase waits (pay/unlock.ts): past it, it isn't known. */
const PAY_WAIT_MS = 90_000;
const answersWithin = (work, ms) =>
  new Promise((done, failed) => {
    const timer = setTimeout(() => failed(new Error("The mint took too long to answer.")), ms);
    work.then(done, failed).finally(() => clearTimeout(timer));
  });

let lib = null;
/** How often the wallet's code has been asked for: after a failure, under a new address (see `opening`). */
let tries = 0;
let wallet = null;

/**
 * Open the wallet's screens.
 *   worker   the page's headless signer, with a full session
 *   resize   tell a client the size this would like
 *   name     the name in their own profile, for the note that goes with a tip, where they have one
 *   request  where a site asked to be paid: { site, invoice }, or to send a tip: { site, tip: { to?, sats } }.
 *            Then `done` is called once, with the answer.
 *   buying   { title, parts? }: something is being bought, and closing the wallet goes back to it. With `parts`, what is
 *            still to be paid, the wallet opens on "Add sats" with what is missing filled in, and goes back by itself
 *            once it has arrived
 *   closed   () => void: a request is put away with nothing said, since whether it was paid isn't known
 *   prove    () => Promise<boolean>: the person says who they are, before the limit is raised
 *   setUpLock  () => void, or null: the screen where BitLogin's lock is turned on
 *   done     ({ invoice, preimage? } | null) for a request; () for the wallet opened on its own, when Back is pressed at home
 */
export async function openEcash({ worker, prove = async () => false, setUpLock = null, name = "", resize, request, buying, done, closed = () => {}, active = () => true, paying = () => {}, hold = async () => true, begin = async () => "stands", settling = (work) => work }) {
  if (request) request = { ...request };
  /** A local copy of BitLogin may ask a lightning address on this machine. The real address never does. */
  const local = /^(?:localhost|127(?:\.[0-9]{1,3}){3}|10(?:\.[0-9]{1,3}){3}|192\.168(?:\.[0-9]{1,3}){2}|172\.(?:1[6-9]|2[0-9]|3[01])(?:\.[0-9]{1,3}){2})$/u.test(location.hostname);
  /** The most a site may ask for at once with no receipt, kept with the account. 0: no limit. Read when the wallet opens. */
  let limitSats = 1000;
  const limit = () => limitSats;
  const over = (asked) => lib.overPayLimit(asked, limit());
  const limitWords = () => (limit() === 0 ? "no limit" : sats(limit()));
  /** Whom a tip is for, once found: the name in their own profile, and the lightning address it goes to. */
  let tipTo = null;
  const ownName = name;
  const views = [...document.querySelectorAll("#ecash [data-ecash]")];
  let funding = null;
  let polling = null;
  let finished = false;
  const stopPolling = () => {
    clearInterval(polling);
    polling = null;
    funding = null;
  };
  let current = "loading";
  const error = (text) => {
    $("ecash-error").textContent = text || "";
    $("ecash-error").hidden = !text;
    // On a low window it stands below what is in sight, and the buttons lie over the foot of the page.
    if (text && current === "confirm") $("ecash-error").scrollIntoView({ block: "center" });
  };
  /** The screens that lead back to a purchase in one press. */
  const LEAVES = buying?.parts ? ["home", "setup", "fund"] : ["home", "setup"];
  /** When the person last pressed to go to another screen of the wallet: an add finishing behind leaves them there. */
  let movedAt = 0;
  document.addEventListener(
    "click",
    (e) => {
      if (e.target instanceof Element && e.target.closest('[id^="ecash-go-"], #ecash-back, #ecash-mints button')) movedAt = performance.now();
    },
    true
  );
  /** Why the last opening failed, while the browser's copy is on screen: nothing that spends is offered meanwhile. */
  let trouble = "";
  /**
   * What ended behind the screen, said on the wallet's first screen until the person moves on: sats that arrived for an
   * invoice left open here, and an earlier payment that went through after all. Each is said once.
   */
  let arrivedLine = "";
  let told = { came: 0, went: 0 };
  const sayArrived = () => {
    const came = (wallet?.arrived?.() ?? 0) - told.came;
    const went = (wallet?.settled?.() ?? 0) - told.went;
    if ((!came && !went) || finished || !active()) return;
    arrivedLine = [came ? `${sats(came)} arrived.` : "", went ? `An earlier payment went through: ${sats(went)}.` : ""].filter(Boolean).join(" ");
    if (current === "home") home();
  };
  let asksAgain = false;
  /** Sats still wait on an earlier payment: their mint is asked how it ended. Once for each look, and never on a timer. */
  const askWaiting = async () => {
    if (asksAgain || request || checking || trouble || current !== "home" || !wallet.waiting()) return;
    asksAgain = true;
    try {
      await wallet.check();
      if (current === "home" && active() && !finished) home();
      sayArrived();
    } catch {
      /* it is asked at the next look, and at every opening */
    } finally {
      asksAgain = false;
    }
  };
  /** Back on this page, from another app say: what was paid meanwhile is taken at once. */
  const cameBack = () => {
    if (document.visibilityState !== "visible" || finished || !active() || !wallet?.collect) return;
    void wallet.collect().then(sayArrived).catch(() => {});
    void askWaiting();
  };
  document.addEventListener("visibilitychange", cameBack);
  const show = (name) => {
    if (current === "home" && name !== "home") {
      if (arrivedLine) told = { came: wallet?.arrived?.() ?? 0, went: wallet?.settled?.() ?? 0 };
      arrivedLine = "";
    }
    // On the screen that asks, a warning stands between the amount and the buttons, where nobody misses it.
    if (name === "confirm") $("ecash-short").after($("ecash-error"));
    else $("ecash-nav").before($("ecash-error"));
    current = name;
    for (const view of views) view.hidden = view.dataset.ecash !== name;
    error("");
    if (name === "setup") void loadPicks();
    $("ecash-nav").hidden = name === "loading" || name === "confirm" || name === "done" || (name === "home" && !!request) || (name === "setup" && !!request);
    $("ecash-back").textContent = buying && LEAVES.includes(name) ? "Back to what you're buying" : name === "home" || name === "setup" ? "Back to your account" : "Back to the wallet";
    if (name !== "fund") stopPolling();
    $("ecash-retry").hidden = !trouble;
    if (trouble) $("ecash-nav").hidden = false;
  };
  const fail = (err) => error(err?.message || "That didn't work. Nothing was spent.");
  const busy = (form, on) => {
    for (const el of form.querySelectorAll("button, input, select, textarea")) el.disabled = on;
  };
  const finish = (result, how) => {
    if (finished) return;
    finished = true;
    document.removeEventListener("visibilitychange", cameBack);
    stopPolling();
    if (active()) $("ecash").hidden = true;
    done(result, how);
  };

  $("ecash-for").hidden = !request;
  if (request) $("ecash-site").textContent = request.site;
  $("ecash").hidden = false;
  show("loading");
  resize("tall");

  /**
   * While the browser's own copy is on screen and relays are being asked (docs/panel-speed-2026-11-23.md): it is
   * shown, marked so, and nothing that spends, receives or changes is offered until the fresh answer is in.
   */
  let checking = false;
  /** The account's limit is still being read: its form waits for it. */
  let limiting = false;
  const holdWhileChecking = () => {
    for (const id of ["ecash-go-fund", "ecash-go-pay", "ecash-go-receive", "ecash-go-mint"]) $(id).disabled = checking || !!trouble;
    for (const el of $("ecash-limit-form").querySelectorAll("button, select")) el.disabled = checking || limiting || !!trouble;
  };
  /** The sats no relay has confirmed yet: held in this browser's copy alone (2026-11-24). */
  const onlyHere = () =>
    wallet
      .state()
      .tokens.filter((token) => token.event.startsWith("local:"))
      .reduce((sum, token) => sum + token.proofs.reduce((n, proof) => n + proof.amount, 0), 0);
  const drawFundMints = () => {
    const { mints } = wallet.state();
    $("ecash-fund-mint").replaceChildren(
      ...mints.map((mint) => {
        const option = document.createElement("option");
        option.value = mint;
        option.textContent = host(mint);
        return option;
      })
    );
    $("ecash-fund-mint").hidden = mints.length < 2;
    document.querySelector('label[for="ecash-fund-mint"]').hidden = mints.length < 2;
    seedWords();
  };
  /**
   * The lock, offered once on a device without one, the first time the wallet holds more than this. After "Not now" it is where it always was, on the account page.
   */
  const LOCK_OFFERED = "bitlogin:lock-offered:v1";
  let lockOff = null;
  const offerLock = () => {
    const box = $("ecash-lock");
    const wanted = !!setUpLock && !request && !checking && !trouble && wallet.balance() > 5000;
    let asked = true;
    try {
      asked = localStorage.getItem(LOCK_OFFERED) !== null;
    } catch {
      /* nowhere to remember a "Not now": then it isn't asked */
    }
    if (!wanted || asked) return void (box.hidden = true);
    if (lockOff === null) {
      box.hidden = true;
      lockOff = false;
      void worker
        .lockStatus()
        .then((lock) => {
          lockOff = lock.on === false;
          if (lockOff && current === "home" && !finished) offerLock();
        })
        .catch(() => {});
      return;
    }
    box.hidden = !lockOff;
    $("ecash-lock-no").onclick = () => {
      try {
        localStorage.setItem(LOCK_OFFERED, "1");
      } catch {
        /* asked again next time */
      }
      box.hidden = true;
    };
    // Not yet an answer: turned on, the lock itself says so, and gone back from there it is offered again.
    $("ecash-lock-yes").onclick = () => setUpLock();
  };
  const home = () => {
    const state = wallet.state();
    if (state.mints.length === 0 && !checking) return show("setup");
    $("ecash-total").textContent = wallet.balance().toLocaleString();
    const waits = wallet.waiting();
    $("ecash-waiting").hidden = waits === 0;
    $("ecash-waiting").textContent = waits === 0 ? "" : `${sats(waits)} of these ${waits === 1 ? "waits" : "wait"} on an earlier payment. ${waits === 1 ? "It comes free, or counts" : "They come free, or count"} as spent, once the mint knows how it ended.`;
    holdWhileChecking();
    offerLock();
    // A line of its own: beside the next one it read as if the payment were what is kept.
    $("ecash-arrived").hidden = !arrivedLine;
    $("ecash-arrived").textContent = arrivedLine;
    $("ecash-note").textContent = trouble
      ? troubleNote()
      : checking
      ? "Checking with your relays. This is what this browser held last time."
      : onlyHere() > 0
        ? `${sats(onlyHere())} ${onlyHere() === 1 ? "is" : "are"} kept only in this browser so far. No relay has confirmed ${onlyHere() === 1 ? "it" : "them"} yet. ${onlyHere() === 1 ? "It is" : "They are"} sent again each time the wallet opens. Until then, don't clear this site's data in this browser.${state.offline ? " No relay answered just now; this is the copy kept here, still yours to spend." : ""}`
        : state.offline
          ? "No relay answered, so this is the copy kept in this browser. It is still yours to spend."
          : "Kept with your account, sealed so only you can read it.";
    $("ecash-mints").replaceChildren(
      ...wallet.balances().map(({ mint, sats: held }) => {
        const row = document.createElement("li");
        const name = document.createElement("span");
        name.className = "mint";
        name.textContent = host(mint);
        const where = document.createElement("div");
        where.className = "where";
        where.append(name, ...seedLine(mint));
        // The mint didn't answer when it was last asked (2026-12-03): its number may still hold sats spent elsewhere.
        if (wallet.unconfirmed?.().includes(mint)) {
          const unsure = document.createElement("span");
          unsure.className = "seed";
          unsure.textContent = "Not checked with the mint just now: some of this may already be spent. It is checked again next time.";
          where.append(unsure);
        }
        const amount = document.createElement("span");
        amount.className = "sats";
        amount.textContent = held.toLocaleString();
        const unit = document.createElement("small");
        unit.textContent = held === 1 ? " sat" : " sats";
        amount.append(unit);
        row.append(where, amount);
        return row;
      })
    );
    drawFundMints();
    $("ecash-limit").value = String(limit());
    // Whether the seed is used here at all (docs/ecash-seed-counter.md, rule 3a), and restore, at a press only.
    const here = wallet.seedHere();
    $("ecash-seed-note").hidden = here !== "no-locks";
    $("ecash-seed-note").textContent = here === "no-locks" ? lib.NO_SEED_HERE : "";
    $("ecash-go-restore").hidden = here === "no-seed";
    $("ecash-go-restore").disabled = checking || !!trouble;
    show("home");
  };

  /**
   * Which of the wallet's mints the seed is used for (rule 4): asked of each mint's current keyset once the wallet
   * is open, behind the balance. Until known, a mint is named as relay-kept.
   */
  let seeded = new Set();
  /** Mints that don't say they prove what they sign (NUT-12): never tried, never restored from. */
  let unproven = new Set();
  /** Mints your key isn't used for: said at the mint, and before sats are added there. */
  let kept = new Set();
  const seedWords = () => {
    const mint = $("ecash-fund-mint").value || wallet.state().mints[0];
    $("ecash-fund-seed").hidden = !kept.has(mint);
    $("ecash-fund-seed").textContent = kept.has(mint) ? lib.SHARES_PART : "";
  };
  $("ecash-fund-mint").addEventListener("change", seedWords);
  const learnSeeded = async () => {
    const found = new Set();
    const shared = new Set();
    const cant = new Set();
    await wallet.noteMints().catch(() => {});
    for (const mint of wallet.state().mints) {
      if (await wallet.seedSharedAt(mint).catch(() => false)) shared.add(mint);
      if (await wallet.seededMint(mint).catch(() => false)) found.add(mint);
      else if (!(await wallet.mintCanSeed(mint).catch(() => false))) cant.add(mint);
    }
    seeded = found;
    unproven = cant;
    kept = shared;
    seedWords();
    if (current === "home") home();
  };
  /** The words under a mint: restorable from the key, or relay-kept, and the trial where it can be pressed. */
  const seedLine = (mint) => {
    const here = wallet.seedHere();
    if (here === "no-seed") return [];
    const line = document.createElement("span");
    line.className = "seed";
    if (wallet.keysChanged(mint)) {
      // The fourth review's 2: the keys this mint gives now aren't the ones pinned for its keyset. Re-pinned only at the
      // owner's press, said in words first, and a moment after the words are shown.
      line.textContent = "This mint's keys aren't the ones it was first used with here, so sats added now are kept on relays. A mint may change its keys; someone may also be passing other keys off as this mint's.";
      const repin = document.createElement("button");
      repin.type = "button";
      repin.className = "connect-link";
      repin.textContent = "I trust this mint: use its keys now";
      let shownAt = performance.now();
      repin.onclick = async () => {
        if (!pressCounts(shownAt)) return;
        repin.disabled = true;
        try {
          await wallet.repinMint(mint);
          $("ecash-note").textContent = "This mint's keys are pinned again. Sats added here from now on can be restored from your key.";
          home();
        } catch (err) {
          repin.disabled = false;
          shownAt = performance.now();
          fail(err);
        }
      };
      return [line, repin];
    }
    if (seeded.has(mint)) {
      line.classList.add("kept");
      line.textContent = here === "yes" ? "Sats added here can be restored from your key." : "Passed the trial. Not used with your key in this browser.";
      return [line];
    }
    if (kept.has(mint)) {
      line.textContent = lib.SHARES_PART;
      return [line];
    }
    if (unproven.has(mint)) {
      line.textContent = "This mint doesn't prove what it signs, so your key can't restore sats here. They are kept on relays.";
      return [line];
    }
    const failed = (wallet.state().trials ?? []).some((t) => t.mint === mint && t.outcome === "failed");
    line.textContent = failed ? "Failed its trial, so it stays relay-kept." : "Relay-kept: your key alone can't restore sats here.";
    if (failed || here !== "yes") return [line];
    const testIt = document.createElement("button");
    testIt.type = "button";
    testIt.className = "connect-link";
    testIt.textContent = "Test this mint";
    testIt.disabled = checking || !!trouble;
    testIt.onclick = () => {
      trialMint = mint;
      $("ecash-trial-mint").textContent = host(mint);
      $("ecash-trial-yes").disabled = false;
      $("ecash-trial-yes").textContent = "Test this mint";
      show("trial");
      trialAt = performance.now();
      showHeld(trialAt, $("ecash-trial-yes"));
    };
    return [line, testIt];
  };
  let trialMint = "";
  let trialAt = 0;
  $("ecash-trial-yes").onclick = async () => {
    if (!trialMint || !pressCounts(trialAt)) return;
    $("ecash-trial-yes").disabled = true;
    $("ecash-trial-yes").textContent = "Testing…";
    let begun = false;
    try {
      if (!(await hold())) {
        $("ecash-trial-yes").textContent = "Test this mint";
        return error("You're signing out, so nothing was tested. Sign in again to test it.");
      }
      begun = true;
      paying(true);
      const result = await wallet.tryMint(trialMint);
      if (result.outcome === "passed") seeded.add(trialMint);
      home();
      $("ecash-note").textContent =
        result.outcome === "passed"
          ? "Passed: nothing spent. Sats you add at this mint from now on can be restored from your key."
          : result.outcome === "failed"
            ? `${result.why ?? "This mint signed the same thing twice."} ${sats(result.cost)} was spent finding out, and this mint stays relay-kept.`
            : `Not tested: ${result.why} Nothing was spent.`;
    } catch (err) {
      $("ecash-trial-yes").disabled = false;
      $("ecash-trial-yes").textContent = "Test this mint";
      fail(err);
    } finally {
      if (begun) paying(false);
    }
  };
  $("ecash-go-restore").onclick = () => {
    $("ecash-restore-gap").textContent = lib.RESTORE_GAP;
    $("ecash-restore-status").hidden = true;
    $("ecash-restore-yes").disabled = false;
    $("ecash-restore-yes").textContent = "Restore";
    $("ecash-restore-rest").hidden = $("ecash-restore-apart").hidden = true;
    show("restore");
  };
  /** Mints that can't be told apart: neither was asked. One goes, and the other is asked at once. */
  const alike = (mints, without) => {
    // Two at one host are named by their whole address.
    const named = (mint) => (mints.filter((m) => host(m) === host(mint)).length > 1 ? mint.replace(/^https?:\/\//u, "") : host(mint));
    $("ecash-restore-apart").hidden = mints.length === 0;
    $("ecash-restore-alike").textContent = `BitLogin can't tell ${mints.map(named).join(" and ")} apart, so it didn't ask them for everything. Remove the one you don't trust.`;
    const shownAt = performance.now();
    $("ecash-restore-mints").replaceChildren(
      ...mints.map((mint) => {
        const row = document.createElement("li");
        const where = document.createElement("span");
        where.className = "where";
        const name = document.createElement("span");
        name.className = "mint";
        name.textContent = named(mint);
        const holds = document.createElement("span");
        holds.className = "seed";
        const there = wallet.balance(mint);
        holds.textContent = there > 0 ? `Holds ${sats(there)}. Pay an invoice with them first, then remove it.` : "Holds nothing.";
        where.append(name, holds);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "connect-link";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", `Remove ${named(mint)}`);
        remove.disabled = there > 0;
        remove.onclick = async () => {
          if (!pressCounts(shownAt)) return;
          for (const button of $("ecash-restore-mints").querySelectorAll("button")) button.disabled = true;
          try {
            await wallet.removeMint(mint);
          } catch (err) {
            alike(mints, without);
            return fail(err);
          }
          void restore(without);
        };
        row.append(where, remove);
        return row;
      })
    );
  };
  const restore = async (without) => {
    $("ecash-restore-yes").disabled = true;
    $("ecash-restore-rest").hidden = $("ecash-restore-apart").hidden = true;
    error("");
    $("ecash-restore-status").hidden = false;
    $("ecash-restore-status").textContent = "Asking your mints.";
    try {
      const restored = await wallet.restore({ without });
      const neither = restored.mints.filter((m) => m.shares === "neither").map((m) => m.mint);
      alike(neither, without);
      if (restored.waitsFor) {
        // A mint that doesn't answer and was never seen: the others wait for it, and the person can go on.
        const names = restored.waitsFor.map(host);
        const one = names.length === 1;
        $("ecash-restore-status").textContent = `${restored.found > 0 ? `Restored ${sats(restored.found)}. ` : ""}Some sats wait until ${names.join(" and ")} ${one ? "answers" : "answer"}.`;
        $("ecash-restore-risk").textContent = `${names.join(" and ")} ${one ? "isn't" : "aren't"} answering, so BitLogin can't check your other mints against ${one ? "it" : "them"}. If one of them is dishonest, going on now could let it take the sats you have at ${names.join(" or ")}.`;
        $("ecash-restore-without").textContent = one ? "Go on without it" : "Go on without them";
        $("ecash-restore-rest").hidden = false;
        $("ecash-restore-yes").textContent = "Try again";
        $("ecash-restore-yes").disabled = false;
        return;
      }
      if (neither.length) {
        $("ecash-restore-status").textContent = restored.found > 0 ? `Restored ${sats(restored.found)}.` : "";
        $("ecash-restore-status").hidden = !restored.found;
        $("ecash-restore-yes").disabled = false;
        $("ecash-restore-yes").textContent = "Try again";
        return;
      }
      home();
      // Each mint that couldn't be restored from, and why: one that didn't answer, or one that doesn't prove what it signs.
      const troubled = restored.mints.filter((m) => m.trouble).map((m) => `${host(m.mint)}: ${/doesn't prove what it signs/u.test(m.trouble) ? "it doesn't prove what it signs, so it isn't restored from" : "it didn't answer"}`);
      // Mints your key isn't used for.
      const other = restored.mints.filter((m) => m.shares === "other").map((m) => host(m.mint));
      const apart = other.length ? ` Your key can't bring back sats at ${other.join(", ")}.` : "";
      // Signatures a mint gave no proof for are left, and said: they may be sats this wallet can't bring back.
      const unproved = restored.mints.reduce((n, m) => n + (m.skipped ?? 0), 0);
      $("ecash-note").textContent = `${restored.found > 0 ? `Restored ${sats(restored.found)}.` : "Nothing more was found at your mints."}${troubled.length ? ` Not restored from: ${troubled.join("; ")}.` : ""}${apart}${unproved ? ` ${unproved} ${unproved === 1 ? "signature" : "signatures"} came without the mint's proof, so ${unproved === 1 ? "it was" : "they were"} left.` : ""}`;
    } catch (err) {
      $("ecash-restore-yes").disabled = false;
      $("ecash-restore-status").hidden = true;
      fail(err);
    }
  };
  $("ecash-restore-yes").onclick = () => restore(false);
  $("ecash-restore-without").onclick = () => restore(true);

  /** The site's question can't go on: say why, and offer only Close. Nothing was spent. */
  const stop = (text) => {
    show("done");
    $("ecash-done-text").textContent = text;
    $("ecash-nav").hidden = false;
    $("ecash-back").textContent = "Close";
  };
  const overLimit = (asked) =>
    stop(`This site asked for ${sats(asked)}, with no receipt. The most you allow for that is ${limitWords()}, so nothing was spent. You can change that limit in your wallet, then ask again from the site.`);
  /**
   * A tip (docs/paying.md): the site named who and how much, and nothing else. The lightning address is found here,
   * from that person's own signed profile, or for the site itself from its own /.well-known/nswp.json, and an
   * invoice for exactly that amount is asked of it.
   */
  const startTip = async () => {
    const { to, sats: asked } = request.tip;
    if (over(asked)) return overLimit(asked);
    if (wallet.state().mints.length === 0) return show("setup");
    try {
      let name = "";
      let address = "";
      if (to) {
        const found = await worker.pay.profile(to);
        if (!found.address) return stop(found.answered ? "That person's profile names no lightning address, so a tip can't reach them. Nothing was spent." : "No relay answered about that person just now, so a tip can't be sent. Nothing was spent.");
        ({ name, address } = found);
      } else {
        address = (await lib.readWorld(request.site, { local })).tip;
        if (!address) return stop("This site names no lightning address for tips. Nothing was spent.");
      }
      // The person tipped is told who, and in which world, by a note with the payment, where their address takes
      // one. The tipper may leave their name off: then the invoice is asked for again, with the shorter note.
      tipTo = { name, address, person: !!to, note: "", named: tipTo ? tipTo.named : true };
      const got = await lib.invoiceFromAddress(address, asked, { local, note: lib.tipNote(tipTo.named ? ownName : "", request.site) });
      tipTo.note = got.note;
      request.invoice = got.invoice;
    } catch (err) {
      return stop(err?.message || "That tip couldn't be set up. Nothing was spent.");
    }
    await review(request.invoice);
  };
  /** What a site's request goes on with, whenever the wallet is ready for it. */
  const goOn = () => (request.tip && !request.invoice ? startTip() : review(request.invoice));

  /** What it costs, before anything is spent: for a site's request, or an invoice pasted here. */
  let quoted = null;
  let askedAt = 0;
  /** What "Don't pay" does once the payment has ended without the person hearing it was paid: it is "Close" then. */
  let closing = null;
  /** What is held at that mint, and how much of it waits on an earlier payment. */
  const sayHeld = (mint) => {
    const waits = wallet.waiting(mint);
    $("ecash-pay-have").textContent = `${sats(wallet.balance(mint))}${waits ? `, ${waits.toLocaleString()} waiting` : ""}`;
  };
  const review = async (invoice) => {
    try {
      quoted = await wallet.quote(invoice);
    } catch (err) {
      if (request && err?.code === "no-wallet") return show("setup");
      if (request) return stop(err?.message || "That invoice can't be paid from here.");
      return fail(err);
    }
    // A payment a site asked for leaves no receipt, so it is held to the person's own limit. A tip is also held to
    // the amount the site named: the mint's reading of the invoice has to agree.
    if (request && over(quoted.amount)) return overLimit(quoted.amount);
    if (request?.tip && quoted.amount !== request.tip.sats) return stop("That lightning address answered with an invoice for a different amount. Nothing was spent.");
    // What the mint takes for itself, where it does: it leaves the wallet too.
    const mintFee = await wallet.mintFees(quoted.mint, [quoted.amount]).catch(() => 0);
    // Put away while it was being looked up.
    if (!active()) return;
    closing = null;
    const need = quoted.amount + quoted.feeReserve + mintFee;
    const have = wallet.balance(quoted.mint);
    $("ecash-confirm-title").textContent = request?.tip ? "Send this tip?" : request ? "Pay this site?" : "Pay this invoice?";
    // Who it is for, in BitLogin's words. A name is anyone's to claim, so the address it goes to is shown beside it.
    $("ecash-pay-what").hidden = !request;
    $("ecash-pay-what").textContent = !request ? "" : !tipTo ? "A payment to this site." : tipTo.person ? `A tip to ${tipTo.name || "an account with no name"}, at this lightning address:` : "A tip to this site, at the lightning address it names:";
    $("ecash-pay-to").hidden = !tipTo;
    $("ecash-pay-to").textContent = tipTo?.address ?? "";
    $("ecash-no-receipt").hidden = !request;
    $("ecash-note-row").hidden = !tipTo?.note;
    $("ecash-note-text").textContent = tipTo?.note ?? "";
    $("ecash-note-name-row").hidden = !ownName;
    $("ecash-note-name").checked = tipTo?.named !== false;
    $("ecash-note-name").disabled = false;
    $("ecash-pay-no").textContent = "Don't pay";
    $("ecash-pay-no").disabled = false;
    $("ecash-pay-amount").textContent = quoted.amount.toLocaleString();
    $("ecash-pay-fee").textContent = sats(quoted.feeReserve + mintFee);
    $("ecash-pay-mint").textContent = host(quoted.mint);
    sayHeld(quoted.mint);
    const waits = wallet.waiting(quoted.mint);
    const short = have - waits < need;
    $("ecash-short").hidden = !short;
    $("ecash-short").textContent = short ? lib.shortWords(need, have, waits) : "";
    $("ecash-pay-yes").hidden = short;
    $("ecash-pay-yes").disabled = false;
    $("ecash-pay-yes").textContent = `${request?.tip ? "Send" : "Pay"} ${sats(quoted.amount)}`;
    $("ecash-pay-fund").hidden = !short;
    $("ecash-look").hidden = true;
    show("confirm");
    resize("menu");
    askedAt = performance.now();
    showHeld(askedAt, $("ecash-pay-yes"));
  };

  $("ecash-pay-yes").onclick = async () => {
    if (!quoted || !pressCounts(askedAt)) return;
    $("ecash-pay-yes").disabled = true;
    $("ecash-pay-yes").textContent = "Paying…";
    // Not refused, and no other invoice asked for, from here on.
    $("ecash-pay-no").disabled = true;
    $("ecash-note-name").disabled = true;
    const mine = quoted;
    // The page that asked still waits for it, and puts nothing else in its place from here on.
    const site = request ? await begin() : "stands";
    if (site !== "stands") {
      $("ecash-pay-no").disabled = false;
      if (site === "silent") {
        $("ecash-pay-yes").textContent = `${request.tip ? "Send" : "Pay"} ${sats(mine.amount)}`;
        $("ecash-pay-yes").disabled = false;
        $("ecash-note-name").disabled = false;
        return error("We couldn't reach the site, so nothing was paid. Go back to it, then press again here.");
      }
      $("ecash-pay-yes").hidden = true;
      return error("The site isn't waiting for this any more, so nothing was paid. Go back to it and ask again.");
    }
    // A sign-out waits for a payment, and lets no new one begin.
    if (!(await hold())) {
      $("ecash-pay-no").disabled = false;
      $("ecash-pay-yes").hidden = true;
      return error("You're signing out, so nothing was paid. Sign in again to pay.");
    }
    // Put away since the press, and its site told so: nothing is paid after that.
    if (request && !active()) return paying(false);
    error("");
    paying(true);
    const work = settling(wallet.pay(mine));
    const answer = (result) => ({ invoice: mine.invoice, ...(result.preimage ? { preimage: result.preimage } : {}) });
    const showPaid = (result) => {
      show("done");
      $("ecash-done-text").textContent = `Paid ${sats(result.paid)}${result.fee > 0 ? `, and ${sats(result.fee)} in fees` : ""}. You have ${sats(wallet.balance())} left.`;
      // A site's question ends as every other does: the tick, and what it came to.
      if (request) return finish(answer(result), { paid: result.paid, fee: result.fee });
      $("ecash-nav").hidden = false;
    };
    /** Over, with nothing left to press but Close. */
    const ended = (title, words, close, unsure = false) => {
      // Only to look: nothing is offered there to be paid again. In the wallet itself, Close leads to it.
      $("ecash-look").hidden = !unsure || !request;
      $("ecash-confirm-title").textContent = title;
      sayHeld(mine.mint);
      $("ecash-pay-yes").hidden = true;
      $("ecash-pay-no").textContent = "Close";
      $("ecash-pay-no").disabled = false;
      closing = close;
      error(words);
    };
    /** Paid, and only the wallet's own copy couldn't be written: its site hears so whether or not Close is pressed. */
    const paidUnsaved = (err) => {
      ended("It was paid", err.message, request ? () => finish(answer({})) : home);
      if (request) setTimeout(() => finish(answer({})), 6000);
    };
    /** The mint was never asked, or says itself that it took nothing. */
    const never = (err) => ["no-wallet", "not-enough", "bad-input", "refused"].includes(err?.code);
    /** Known after all, once the screen had stopped waiting: put on that screen if it is still up, and its site told. */
    const late = (result, err) => {
      const paid = !!result || err?.code === "unsaved";
      if (!paid && !never(err)) return;
      const told = paid ? answer(result ?? {}) : null;
      if (finished) return void (request && done(told));
      if (!active()) return void (request && finish(told));
      // The person's own payment, closed: the wallet is on another of its screens.
      if (!closing || current !== "confirm") return void (current === "home" && home());
      closing = null;
      if (result) return void showPaid(result);
      if (paid) return paidUnsaved(err);
      ended("It wasn't paid", err.message, () => (request ? finish(null) : home()));
    };
    try {
      const result = await answersWithin(work, PAY_WAIT_MS);
      if (!request) paying(false);
      // Put away meanwhile: its site is told, and nothing is drawn.
      if (!active()) return void (request && finish(answer(result)));
      showPaid(result);
    } catch (err) {
      const paid = err?.code === "unsaved";
      if (request && !active() && (paid || never(err))) return finish(paid ? answer({}) : null);
      if (!paid || !request) paying(false, !paid && !never(err));
      if (paid) return void (active() && paidUnsaved(err));
      if (never(err)) {
        if (!active()) return;
        $("ecash-pay-no").disabled = false;
        $("ecash-pay-yes").textContent = `${request?.tip ? "Send" : "Pay"} ${sats(mine.amount)}`;
        $("ecash-pay-yes").disabled = false;
        $("ecash-note-name").disabled = false;
        sayHeld(mine.mint);
        return fail(err);
      }
      // Not known. Nothing here is refused or tried again now: sent again, a tip has a new invoice, and both could be paid.
      if (active())
        ended(
          request?.tip ? "This tip may have been sent" : "This may have been paid",
          `Your mint didn't say whether it was paid. Check your wallet in a few minutes before you ${request?.tip ? "send it" : "pay"} again.`,
          !request
            ? home
            : () => {
                if (finished) return;
                finished = true;
                $("ecash").hidden = true;
                closed();
              },
          true
        );
      work.then((result) => late(result), (after) => late(null, after));
    }
  };
  $("ecash-look").onclick = openWalletPage;
  $("ecash-pay-no").onclick = () => (closing ? closing() : request ? finish({ declined: true }) : home());

  /** Add a mint, once it has answered as one, and go on to what the person came for. */
  const useMint = async (address, controls) => {
    for (const el of controls) el.disabled = true;
    error("");
    try {
      await wallet.addMint(address);
      $("ecash-mint").value = "";
      await carryOn();
      // What the new mint can be (seeded, relay-kept, or never restorable), learned behind the screen as at opening.
      if (!request) void learnSeeded().catch(() => {});
    } catch (err) {
      fail(err);
    } finally {
      for (const el of controls) el.disabled = false;
    }
  };
  $("ecash-mint-form").onsubmit = (e) => {
    e.preventDefault();
    void useMint($("ecash-mint").value, [...e.target.querySelectorAll("button, input"), ...$("ecash-picks").querySelectorAll("button")]);
  };
  /**
   * The mints people recommend on Nostr (NIP-87), the person's own follows first. A count is all it is: anyone can
   * publish a recommendation, and the screen says so.
   */
  let picksLoaded = false;
  const loadPicks = async () => {
    if (picksLoaded) return;
    picksLoaded = true;
    let picks = [];
    try {
      picks = (await worker.ecash.recommended()).filter((pick) => !wallet.state().mints.includes(pick.mint));
    } catch {
      picks = [];
    }
    $("ecash-picks-note").textContent = picks.length
      ? "Counted from recommendations on Nostr, people you follow first. Anyone can publish one, so treat a count as a hint and not a guarantee."
      : "No recommendations were found just now. Enter a mint's address below.";
    $("ecash-picks").replaceChildren(
      ...picks.map((pick) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ecash-pick";
        button.dataset.mint = pick.mint;
        const name = document.createElement("span");
        name.className = "mint";
        name.textContent = host(pick.mint);
        const why = document.createElement("span");
        why.className = "why";
        const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
        why.textContent = pick.byFollowed > 0 ? `${people(pick.byFollowed)} you follow${pick.by > pick.byFollowed ? `, ${pick.by} in all` : ""}` : `${pick.by} ${pick.by === 1 ? "account" : "accounts"}`;
        button.append(name, why);
        button.onclick = () => void useMint(pick.mint, [...$("ecash-picks").querySelectorAll("button"), ...$("ecash-mint-form").querySelectorAll("button, input")]);
        const item = document.createElement("li");
        item.append(button);
        return item;
      })
    );
  };

  $("ecash-fund-form").onsubmit = async (e) => {
    e.preventDefault();
    busy(e.target, true);
    error("");
    try {
      funding = await wallet.fund($("ecash-fund-mint").value || wallet.state().mints[0], Number($("ecash-fund-amount").value));
      // In capitals and in solid squares, so that a camera has fewer and bigger squares to read; wallets take both.
      const svg = new DOMParser().parseFromString(lib.renderQrSvg(`LIGHTNING:${funding.invoice.toUpperCase()}`, "The invoice, as a code to scan", { solid: true }), "image/svg+xml").documentElement;
      $("ecash-qr").replaceChildren(document.importNode(svg, true));
      $("ecash-invoice-text").textContent = funding.invoice;
      // On a phone the wallet is mostly on the same phone, which can't scan its own screen. Not in a headset, which
      // has no wallet to open.
      const open = $("ecash-invoice-open");
      open.href = `lightning:${funding.invoice}`;
      open.hidden = document.documentElement.classList.contains("headset") || !matchMedia("(hover: none) and (pointer: coarse)").matches;
      $("ecash-fund-status").textContent = "Waiting for the payment.";
      e.target.hidden = true;
      $("ecash-invoice").hidden = false;
      const mine = funding;
      const shownAt = performance.now();
      // Asked once a second while the invoice waits, one ask at a time; stopped once it is paid or runs out.
      let asking = false;
      polling = setInterval(async () => {
        if (funding !== mine || asking) return;
        // A panel its client has hidden checks nothing: the next look, once it is shown again, will.
        if (document.documentElement.dataset.panelHidden) return;
        asking = true;
        /** The mint said it is paid, and is being asked for the sats. */
        let begun = false;
        try {
          // "Added" is said once the mint has issued the sats and they are sealed in this browser: from then on they
          // are kept, whatever relays do. Until two relays have them, the note says they are still being sent.
          // Unless the person pressed to go somewhere else since this invoice was shown (Restore, say): that press is
          // theirs, and is not undone when the relays answer (2026-11-25: the claim's second redraw took Restore away).
          const stillHere = () => movedAt < shownAt;
          const added = () => {
            if (request || funding !== mine || !stillHere()) return;
            if (buying?.parts) return void ($("ecash-fund-status").textContent = `Added ${sats(mine.amount)}. Going back to what you're buying.`);
            home();
            $("ecash-note").textContent = `Added ${sats(mine.amount)}. Sending to your relays.`;
          };
          // Paid already: it is added even where a sign-out is waiting, which waits for this too where it can.
          const begins = async () => {
            begun = true;
            await hold();
            paying(true);
            return () => paying(false);
          };
          const claimed = await wallet.claimed(mine, added, begins);
          // Being taken this moment, by another tab or by this page's own look on coming back: asked again, and nothing
          // is said of it. Once it is taken, that is what the next asking hears.
          if (claimed === "busy") return;
          if (claimed === "unpaid") {
            if (funding !== mine) return;
            // Said only once the mint has: a page that slept past the end may have been paid meanwhile.
            if (mine.expiresAt && Date.now() / 1000 > mine.expiresAt) {
              stopPolling();
              $("ecash-invoice-open").hidden = true;
              $("ecash-fund-status").textContent = "This invoice ran out without being paid. Nothing was added.";
            } else $("ecash-fund-status").textContent = "Waiting for the payment.";
            return;
          }
          stopPolling();
          if (request) return void goOn();
          if (!stillHere()) return;
          // Back to the purchase, which reads what is held afresh. Nothing is paid there without a press.
          if (buying?.parts) return finish({ added: true });
          // Said below, as added: not a second time as arrived.
          wallet.arrived();
          arrivedLine = "";
          home();
          // Signed out here because this browser's BitLogin data was cleared, after the invoice was shown (2026-12-03):
          // these sats were sealed to the account and kept on its relays, never in this browser.
          $("ecash-note").textContent = wallet.state().signedOut
            ? `Added ${sats(mine.amount)}. Sats received just now were saved to your account.`
            : wallet.state().unsaved
              ? `Added ${sats(mine.amount)}. Kept in this browser: your relays didn't take it yet, and it is sent again next time.`
              : `Added ${sats(mine.amount)}.`;
        } catch (err) {
          // Signed out here because this browser's BitLogin data was cleared, and too long ago for what the mint issues
          // to be kept (2026-12-03): the mint wasn't asked. The invoice stays on screen and is asked about again, so
          // signing in again claims it.
          if (err?.code === "signed-out") return void ($("ecash-fund-status").textContent = err.message);
          // No answer about the invoice, as when a phone wakes before its network does: it is asked again.
          if (!begun) return void (funding === mine && ($("ecash-fund-status").textContent = "Your mint isn't answering just now. It is asked again."));
          stopPolling();
          fail(err);
        } finally {
          asking = false;
        }
      }, 1000);
    } catch (err) {
      fail(err);
    } finally {
      busy(e.target, false);
    }
  };
  $("ecash-invoice-copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(funding?.invoice ?? "");
      $("ecash-invoice-copy").textContent = "Copied";
    } catch {
      $("ecash-invoice-copy").textContent = "Select the text above to copy it";
    }
  };

  $("ecash-receive-form").onsubmit = async (e) => {
    e.preventDefault();
    busy(e.target, true);
    error("");
    let begun = false;
    try {
      // A sign-out waits for this, as for a payment, and lets no new one begin.
      if (!(await hold())) return error("You're signing out, so nothing was taken from the token. Sign in again to receive it.");
      begun = true;
      paying(true);
      const got = await wallet.receive($("ecash-token").value);
      $("ecash-token").value = "";
      home();
      $("ecash-note").textContent = `Received ${sats(got.sats)}.`;
    } catch (err) {
      fail(err);
    } finally {
      if (begun) paying(false);
      busy(e.target, false);
    }
  };

  $("ecash-pay-form").onsubmit = async (e) => {
    e.preventDefault();
    busy(e.target, true);
    error("");
    await review($("ecash-pay-invoice").value);
    busy(e.target, false);
  };

  /** Which working out of the missing sum is the newest: an earlier one writes nothing. */
  let summing = 0;
  /**
   * Fill in what is missing for `parts`, from the mint's own answer, and say how it comes to that. A number the person
   * typed stays. Another mint chosen: worked out again for that one.
   */
  const fillMissing = async (parts, title, at) => {
    const turn = ++summing;
    const why = $("ecash-fund-why");
    why.hidden = false;
    why.textContent = "Working out how many sats are missing.";
    const need = await lib.whatIsMissing(wallet, parts, at);
    if (turn !== summing || current !== "fund" || funding) return;
    if (need.mint) $("ecash-fund-mint").value = need.mint;
    const what = title || "This payment";
    const costs = `${need.price.toLocaleString()} and ${need.sure ? "up to" : "about"} ${need.costs.toLocaleString()} for sending`;
    if (!typed) $("ecash-fund-amount").value = need.sats ? String(need.sats) : "";
    why.textContent = !need.sats
      ? `You hold enough for ${title || "this payment"} now.`
      : `${what} needs ${costs}. ${need.free ? `You hold ${need.free.toLocaleString()} there, so ` : ""}${need.free ? "" : "So "}${need.sure ? "" : "about "}${sats(need.sats)} ${need.sats === 1 ? "is" : "are"} missing. You can change the sum. What is left over stays yours.`;
  };
  let typed = false;
  const openFund = (parts, title) => {
    summing++;
    typed = false;
    drawFundMints();
    $("ecash-fund-why").hidden = true;
    $("ecash-fund-amount").oninput = () => (typed = $("ecash-fund-amount").value !== "");
    $("ecash-fund-mint").onchange = parts ? () => void fillMissing(parts, title, $("ecash-fund-mint").value) : null;
    $("ecash-fund-form").hidden = false;
    $("ecash-invoice").hidden = true;
    $("ecash-fund-amount").value = "";
    $("ecash-invoice-copy").textContent = "Copy invoice";
    show("fund");
    if (parts) void fillMissing(parts, title);
  };
  $("ecash-go-fund").onclick = () => openFund(buying?.parts, buying?.title);
  $("ecash-pay-fund").onclick = () => openFund(quoted ? [{ invoice: quoted.invoice, sats: quoted.amount }] : undefined);
  /** What the wallet was opened for, once it is ready: a site's request, what is missing for a purchase, or itself. */
  const carryOn = async () => {
    if (request) return goOn();
    if (buying?.parts && wallet.state().mints.length > 0) return openFund(buying.parts, buying.title);
    home();
  };
  $("ecash-go-receive").onclick = () => show("receive");
  $("ecash-go-pay").onclick = () => {
    $("ecash-pay-invoice").value = "";
    show("invoice");
  };
  $("ecash-go-mint").onclick = () => show("setup");
  $("ecash-back").onclick = () => {
    if (current === "done" && request) return finish(null);
    // The wallet couldn't be opened: Close leaves it.
    if (current === "done" && trouble) return finish(undefined);
    if (current === "home" || (current === "setup" && wallet.state().mints.length === 0)) return finish(request ? null : undefined);
    if (buying && LEAVES.includes(current)) return finish();
    if (request) return void goOn();
    home();
  };
  $("ecash-limit-form").onsubmit = async (e) => {
    e.preventDefault();
    // Not before the limit is read: what is saved is written on it.
    if (checking || limiting) return;
    busy(e.target, true);
    try {
      const to = Number($("ecash-limit").value);
      const kept = await worker.pay.setLimit(to).catch(async (err) => {
        if (err?.name !== "ProofNeededError") throw err;
        return (await prove()) ? worker.pay.setLimit(to) : null;
      });
      if (!kept) {
        $("ecash-limit").value = String(limit());
        $("ecash-limit-note").textContent = `Nothing changed. A site can ask you for ${limit() === 0 ? "any amount" : `at most ${sats(limit())}`} at once with no receipt.`;
        return busy(e.target, false);
      }
      limitSats = kept.limitSats;
      $("ecash-limit-note").textContent = `Saved${kept.unsaved ? " in this browser. Your relays didn't take it yet: it is sent again next time" : ""}. ${limit() === 0 ? "A site can ask you for any amount at once with no receipt. You still see it and press before anything is paid." : `A site can ask you for at most ${sats(limit())} at once with no receipt.`}`;
    } catch {
      $("ecash-limit-note").textContent = "That couldn't be saved, so the limit is as it was.";
    }
    $("ecash-limit").value = String(limit());
    busy(e.target, false);
  };
  // Their name left off the note, or put back: the invoice is asked for again, since the note is part of it.
  $("ecash-note-name").onchange = async () => {
    if (!tipTo || !request?.tip) return;
    tipTo.named = $("ecash-note-name").checked;
    $("ecash-note-name").disabled = true;
    $("ecash-pay-yes").disabled = true;
    request.invoice = "";
    await startTip();
  };

  /**
   * Why the wallet couldn't be opened, in words a person can act on (2026-11-24: the screen used to say only that it
   * couldn't). The whole reason is on the console too.
   */
  const whyNot = (err) => {
    const said = `${err?.name ?? ""}: ${err?.message ?? String(err ?? "")}`;
    if (/timed out/iu.test(said)) return "Your relays took too long to answer.";
    if (/No identity is unlocked|can only sign/iu.test(said)) return "BitLogin is locked or signed out on this page. Sign in again, then open the wallet.";
    if (/dynamically imported module|Importing a module script failed|error loading dynamically imported/iu.test(said))
      return "Part of BitLogin's page couldn't be loaded, perhaps because BitLogin was just updated. Try again, or reload the page.";
    if (/quota|indexeddb|storage|copy of your wallet/iu.test(said)) return "This browser wouldn't let BitLogin read or keep its copy of your wallet.";
    return `Something went wrong: ${err?.message || "no reason was given"}.`;
  };
  const troubleNote = () => `${trouble} This is what this browser held last time, and it is still yours. Nothing was changed.`;

  /** Open the wallet. Throws where it can't be: the caller says why, and offers to try again. */
  const opening = async () => {
    // A module that failed to load is remembered by its address, failed: tried again, it is asked for anew.
    // One that never comes is given up on after 20 seconds (2026-12-22), said as one that failed.
    lib ??= await Promise.race([
      import(tries++ === 0 ? "../vendor/bitlogin/bitlogin-ecash.js" : `../vendor/bitlogin/bitlogin-ecash.js?again=${tries}`),
      new Promise((_done, no) => setTimeout(() => no(new Error("Importing a module script failed: no answer in 20 s")), 20_000))
    ]);
    wallet = lib.createEcashWallet(worker.ecash);
    // The limit is the account's. Where it can't be read, the default stands: never "no limit" by accident.
    const readLimit = () =>
      worker.pay
        .settings()
        .then((kept) => lib.cleanPayLimit(kept.limitSats))
        .catch(() => lib.PAY_LIMIT.default);
    if (request) {
      const limitRead = readLimit();
      // A site is asking to be paid: nothing is shown until the wallet and the limit are both read, as before.
      await wallet.open();
      limitSats = await limitRead;
    } else {
      // The wallet opened by the person: what this browser held is on screen at once, marked as being checked.
      // A read on this device: not waited for past five seconds, so one that hangs doesn't hold up the wallet itself,
      // which has a minute of its own (2026-12-22: the two together were two minutes of "Opening your wallet.").
      // Not where it opens on what is missing for a purchase: that is worked out once the wallet is read.
      const peeked = buying?.parts ? null : await Promise.race([wallet.peek().catch(() => null), new Promise((done) => setTimeout(() => done(null), 5000))]);
      if (peeked && peeked.mints.length > 0) {
        checking = true;
        home();
        resize("tall");
      }
      await wallet.open({ check: false });
      checking = false;
      // The limit, for its own form, behind the balance: the form waits for it.
      limiting = true;
      // Read here, as on its own: a failed read leaves the form held, as a change is written on what was read.
      void worker.pay
        .settings()
        .then((kept) => {
          limitSats = lib.cleanPayLimit(kept.limitSats);
          limiting = false;
          if (current === "home") home();
        })
        .catch(() => {});
      void wallet.mended().then(sayArrived).catch(() => {});
      // Then each mint is asked whether what is held is unspent, behind the balance, which is redrawn if it changed.
      void wallet
        .check()
        .then(() => current === "home" && home())
        .then(sayArrived)
        .catch(() => {})
        .then(learnSeeded)
        .catch(() => {});
    }
  };
  /** Open it, and where it can't be, say why and offer to try again. The balance already on screen stays there. */
  const opened = async () => {
    try {
      await opening();
      trouble = "";
      return true;
    } catch (err) {
      // Its name said first (2026-12-03): an error from the worker is named after it is made, so its own text says only
      // "Error", and a dead storage connection ("InvalidStateError") couldn't be told apart.
      // The first argument a constant: nothing the error says can act as a format specifier (semgrep's
      // unsafe-formatstring). The console joins the arguments, so it still reads "… opened (InvalidStateError): …".
      console.error("bitlogin: the wallet couldn't be opened", `(${/^[A-Za-z]{1,40}$/u.test(String(err?.name ?? "")) ? err.name : "Error"}):`, err);
      const fromBrowser = checking;
      checking = false;
      trouble = whyNot(err);
      if (fromBrowser && !request) home();
      else {
        show("done");
        $("ecash-done-text").textContent = `Your wallet couldn't be opened. ${trouble} Nothing was changed.`;
        $("ecash-back").textContent = "Close";
      }
      $("ecash-nav").hidden = false;
      $("ecash-retry").hidden = false;
      return false;
    }
  };
  $("ecash-retry").onclick = async () => {
    $("ecash-retry").hidden = true;
    const onScreen = current === "home";
    trouble = "";
    if (onScreen) {
      // The browser's copy stays on screen, marked as being checked, while relays are asked again.
      checking = true;
      home();
    } else show("loading");
    if (await opened()) await carryOn();
  };

  if (await opened()) await carryOn();
}
