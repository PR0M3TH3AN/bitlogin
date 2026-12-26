// The sign-in address's list of the sites it allowed from this browser (docs/sign-in-window.md §SW18). A record,
// read from this origin's own storage. Everything a site supplied is written as text, never as markup.
import { AGENTS_WORDS, FOLDER_SERVER_LINE, FOLDER_UNREAD, FOLDER_WORDS, describeAllowed, describePermissions, forgetRefusals, inFamily, loadAllowed, loadRefusals, readTypedAddress, saveAllowed } from "../vendor/bitlogin/bitlogin-window.js";
import { readCachedSession } from "../vendor/bitlogin/bitlogin-session.js";
import { createHeadlessSigner } from "../vendor/bitlogin/bitlogin-headless.js";

const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const day = (seconds) => new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortKey = (hex) => `${hex.slice(0, 8)}…${hex.slice(-4)}`;

const me = await readCachedSession().catch(() => null);

/**
 * Who is signed in here: the name and picture from their own signed profile, and the whole key, so one account is
 * not mistaken for another. The key and the name this address knows are shown at once; the profile when relays
 * answer. Written as text; a picture that does not load gives way to a letter.
 */
const showMe = (profile) => {
  if (!me) return;
  const name = profile?.name || me.name || "";
  $("me").hidden = false;
  $("me-name").textContent = name || "An account with no name";
  $("me-key").textContent = me.npub;
  const pic = $("me-pic");
  const letter = () => pic.replaceChildren(document.createTextNode((name || "?").trim().slice(0, 1).toUpperCase()));
  letter();
  if (profile?.picture) {
    const img = new Image();
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.onload = () => pic.replaceChildren(img);
    img.onerror = letter;
    img.src = profile.picture;
  }
};
showMe(null);

const say = (text) => {
  $("said").textContent = text;
  $("said").hidden = !text;
};
/** Relays other than BitLogin's own list, where the page names them. The live page names none. */
const relayList = (value) => (value || "").split(",").map((url) => url.trim()).filter(Boolean);

/**
 * Publish the record that takes a site back, or every site (docs/take-back.md). It is signed in BitLogin's
 * worker, by the account signed in here. Resolves true only when enough relays accepted it to be found.
 */
const publish = async (what, pubkey) => {
  let session = null;
  try {
    session = await createHeadlessSigner({
      vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
      discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays)
    });
    const restored = await session.restore();
    if (!restored) {
      say("Sign in on your account page first, and unlock BitLogin if you have a lock on. Nothing was taken back.");
      return false;
    }
    if (pubkey && restored.pubkey !== pubkey) {
      say("That site was allowed as another account. Sign in as that account to take it back. Nothing was taken back.");
      return false;
    }
    const result = await session.takeBack(what.deviceKey ? { device: what.device } : what.vr ? { site: what.site, vr: true } : what);
    // Way 2: a headset holding its own key is signed out on the account's public list too, which worlds read.
    if (result.ok && what.deviceKey) {
      const listed = await session.signOutDevice(what.deviceKey);
      if (!listed.ok) {
        say(`Only ${listed.accepted} of ${listed.of} relays took the list of devices signed out. Try again, or sign out in the world itself.`);
        return false;
      }
    }
    if (!result.ok) {
      say(`Only ${result.accepted} of ${result.of} relays accepted it, which is not enough to rely on. Nothing was taken back. Try again, or open the site and sign out there.`);
      return false;
    }
    return true;
  } catch {
    say("That didn't work, and nothing was taken back. Open the site and sign out there.");
    return false;
  } finally {
    session?.destroy();
  }
};

const draw = () => {
  const now = Date.now() / 1000;
  const list = loadAllowed(now);
  $("empty").hidden = list.length > 0;
  $("sites").replaceChildren(
    ...list.map((entry) => {
      const words = describeAllowed(entry, now);
      const item = el("li", "", words.ended ? "sites-ended" : "");
      item.dataset.site = entry.site;
      if (words.family) {
        // A family (docs/site-family.md): every site under one domain, allowed at once.
        item.append(el("p", `Every site at ${words.family}`, "connect-site"));
        if (entry.members?.length) item.append(el("p", `Allowed from ${entry.members.join(", ")}. Others of its sites that signed you in since are not listed here.`, "connect-small"));
        if (words.known) item.append(el("p", `BitLogin knows this family: it is ${words.known}.`, "connect-small"));
      } else {
        item.append(el("p", entry.site, "connect-site"));
        if (words.known) item.append(el("p", `BitLogin knows this address: it is ${words.known}.`, "connect-small"));
      }
      if (entry.device) {
        // A headset signed in from this phone (docs/pair-a-headset.md): its own grant, signed out on its own.
        item.append(el("p", `A device${entry.deviceLabel ? ` (${entry.deviceLabel})` : ""}, signed in from this phone on ${new Date(entry.at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.`));
      }
      item.append(el("p", `As ${me && me.pubkey === entry.pubkey ? me.name || "the account signed in here" : `another account (${shortKey(entry.pubkey)})`}.`));
      if (entry.refused) {
        item.append(el("p", "It had been allowed more than any site may now have, so BitLogin ended it."));
        if (entry.hadNames?.length) item.append(el("p", `Data names it had been allowed: ${entry.hadNames.join(", ")}.`, "connect-small"));
      } else if (entry.wants) {
        const can = describePermissions(entry.wants, entry.site);
        const what = el("ul");
        for (const line of [...can.ordinary, ...can.sensitive]) what.append(el("li", line));
        item.append(el("p", "It may:"), what);
      } else {
        item.append(el("p", "It may post notes and reactions as you, and tell the others there who you are."));
      }
      item.append(el("p", `Allowed ${day(entry.at)}. ${words.ends === null ? "" : `Ends ${day(words.ends)} at the latest. `}${words.lasts}`, "connect-small"));
      const row = el("div", "", "cta-row");
      if (entry.vr && !words.ended) {
        // VR way, chosen at the pairing: turned off here, for every device, at the headset's next check.
        const off = el("button", "Turn off BitLogin inside VR", "btn secondary");
        off.type = "button";
        off.addEventListener("click", async () => {
          off.disabled = true;
          say("Turning off BitLogin inside VR.");
          if (!(await publish({ site: entry.site, vr: true }, entry.pubkey))) {
            off.disabled = false;
            return;
          }
          say("Turned off: BitLogin isn't drawn inside VR there any more. The device stops at its next check, usually the next time it opens there, or at once if you turn it off in the world.");
          saveAllowed(loadAllowed(Date.now() / 1000).map((other) => (other === entry || (other.site === entry.site && other.device === entry.device) ? (({ vr: _vr, ...rest }) => rest)(other) : other)));
          draw();
        });
        row.append(off);
      }
      if (entry.device && !words.ended) {
        item.append(el("p", "If you think someone has read this device's storage, sign it out, then make a new account: BitLogin can't change an account's key yet.", "connect-small"));
      }
      if (!words.ended && !words.family && !entry.device) {
        const open = el("a", "Open it to sign out", "btn secondary");
        // The address was read as an http(s) origin before it was ever kept. No link back to this page is given.
        open.href = entry.site;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        row.append(open);
      }
      const remove = el("button", words.ended ? "Remove from this list" : entry.device ? "Sign out this device" : "Take it back", "btn secondary");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (!words.ended) {
          remove.disabled = true;
          say(entry.device ? "Signing the device out." : "Taking it back.");
          if (!(await publish(entry.device ? { device: entry.device, ...(entry.deviceKey ? { deviceKey: entry.deviceKey } : {}) } : { site: entry.site }, entry.pubkey))) {
            remove.disabled = false;
            return;
          }
          say(
            entry.device
              ? "Signed out: that device, and no other. It stops when its signer next checks, usually the next time it opens a world, and at once if it is signed out in the world itself."
              : words.family
              ? `Taken back: every site at ${words.family}. Each stops when its signer next checks: the next time it loads, or within the hour if it is open now. To stop one this minute, open it and sign out there.`
              : `Taken back: ${entry.site}. It stops when its signer next checks: the next time it loads, or within the hour if it is open now. To stop it this minute, open it and sign out there.`
          );
        }
        // What the record now ends goes from the list with it: a family takes its sites' own grants with it, and a
        // site of a family takes the family's grant (docs/site-family.md SF6).
        // A headset's sign-out ends that headset alone.
        const ended = (other) =>
          entry.device ? other.device === entry.device :
          other.pubkey === entry.pubkey && (other.site === entry.site || (!words.ended && (inFamily(other.site, entry.site) || inFamily(entry.site, other.site))));
        saveAllowed(loadAllowed(Date.now() / 1000).filter((other) => !ended(other)));
        draw();
      });
      row.append(remove);
      item.append(row);
      return item;
    })
  );
};
draw();

/**
 * What a world may do for good: send comments to the person's own agents (embedded/agents.ts), or keep its worlds in a
 * folder of its own in their files (embedded/ownFolder.ts). The yes is kept with the account, given or taken back here
 * for every device, so a headset that was signed in before needs no sign-in again.
 */
const YESES = {
  // Only for someone with a computer for agents, or who said something on this before: to anyone else it means nothing.
  agents: { words: AGENTS_WORDS, sites: (list) => list.sites, means: (list) => list.computers === true },
  // Only for someone who allowed the site itself, or its family, from this browser, or who said something on this before.
  folder: { words: FOLDER_WORDS, sites: (list) => list.files, means: (list) => loadAllowed().some((a) => a.pubkey === me?.pubkey && list.files.some((f) => a.site === f.site || inFamily(f.site, a.site))), what: "files" }
};
const sayYes = (id, text) => {
  $(`${id}-said`).textContent = text;
  $(`${id}-said`).hidden = !text;
  $("folder-files").hidden = id !== "folder" || text !== FOLDER_UNREAD;
};
const withAccount = async (work) => {
  let session = null;
  try {
    session = await createHeadlessSigner({
      vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
      discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays)
    });
    if ((await session.restore())?.pubkey !== me?.pubkey) return null;
    // Their relay list: the yes is read and kept there too.
    await session.loadProfile().catch(() => {});
    return await work(session);
  } catch {
    return null;
  } finally {
    session?.destroy();
  }
};
const drawYes = (id, list) => {
  const { words, means, what } = YESES[id];
  const sites = YESES[id].sites(list);
  if (!sites.length || (!means(list) && !sites.some((s) => s.at > 0))) return;
  const saying = (text) => sayYes(id, text);
  $(`${id}-title`).textContent = words.line;
  // A yes to the first line goes on for what that one named: it is shown as it was, and what was added since is offered beside it.
  const some = id === "agents" && sites.some((s) => s.on && s.starts === false);
  $(`${id}-small`).textContent = some ? words.first : words.small;
  $(id).hidden = false;
  if (!list.read) saying("Your relays can't be read right now, so this may not be the latest.");
  $(`${id}-list`).replaceChildren(
    ...sites.map(({ site, on, at, starts }) => {
      const item = el("li");
      item.dataset.site = site;
      item.append(el("p", site, "connect-site"));
      item.append(el("p", on ? `Allowed ${day(at)}, on all your devices.` : "Not allowed.", "connect-small"));
      const press = el("button", on ? "Take it back" : "Allow", "btn secondary");
      press.type = "button";
      // Whether they read here that BitRelay goes on their empty list of file servers: only then does it.
      let told = false;
      const say = async (press, yes) => {
        press.disabled = true;
        saying(yes ? "Keeping this with your account." : "Taking it back.");
        const next = await withAccount(async (session) => {
          const kept = await session.siteYesSet(site, yes, what, told, words.version);
          return { kept, list: kept.ok ? await session.siteYesList().catch(() => null) : null };
        });
        press.disabled = false;
        if (!next || next.kept.unsure) return saying("Your relays haven't confirmed it, so it may or may not count. Try again.");
        if (next.kept.servers === "unread") return saying(FOLDER_UNREAD);
        if (next.kept.servers === "none") {
          told = true;
          return saying(`${FOLDER_SERVER_LINE} Press Allow again to go on.`);
        }
        if (!next.kept.ok) return saying("Your relays didn't take it, so nothing changed. Try again.");
        // As it was said just now, where the list couldn't be read again.
        const at = Math.floor(Date.now() / 1000);
        drawYes(id, next.list?.read ? next.list : { ...list, read: true, [what === "files" ? "files" : "sites"]: sites.map((s) => (s.site === site ? { site, on: yes, at } : s)) });
        const few = next.kept.accepted < 2 && next.kept.of > 1;
        saying(
          few
            ? yes
              ? "Allowed, but only one of your relays confirmed it. Another device may not see it yet. Open this page again later, and BitLogin passes it on."
              : "Taken back, but only one of your relays confirmed it. A device that can't reach that one may go on for now. Open this page again later, and BitLogin passes it on."
            : yes
              ? "Allowed. A device that is already signed in there can use it in a few seconds."
              : "Taken back. It stops on every device within five minutes."
        );
      };
      press.addEventListener("click", () => void say(press, !on));
      const row = el("div", "", "cta-row");
      row.append(press);
      if (on && starts === false) {
        item.append(el("p", words.notYet, "connect-small"));
        const too = el("button", "Allow this too", "btn secondary");
        too.type = "button";
        too.addEventListener("click", () => void say(too, true));
        row.append(too);
      }
      item.append(row);
      return item;
    })
  );
};
const drawYeses = async () => {
  if (!me) return;
  const list = await withAccount((session) => session.siteYesList());
  if (list) for (const id of Object.keys(YESES)) drawYes(id, list);
};
void drawYeses();

/**
 * Worlds told "Don't ask again in this world" (docs/no-allow.md NA2): kept in BitLogin's own storage, read through its
 * worker. "Ask again" takes a world off, for that account; it asks before the next post or follow.
 */
const drawNoAsk = async () => {
  let session = null;
  try {
    session = await createHeadlessSigner({});
    const list = await session.noAskList();
    $("no-ask").hidden = list.length === 0;
    $("no-ask-list").replaceChildren(
      ...list.map((entry) => {
        const item = el("li");
        item.dataset.site = entry.site;
        item.append(el("p", entry.site, "connect-site"));
        item.append(el("p", `As ${me && me.pubkey === entry.pubkey ? me.name || "the account signed in here" : `another account (${shortKey(entry.pubkey)})`}, since ${day(entry.at)}.`, "connect-small"));
        const again = el("button", "Ask again", "btn secondary");
        again.type = "button";
        again.addEventListener("click", async () => {
          again.disabled = true;
          let forget = null;
          try {
            forget = await createHeadlessSigner({});
            await forget.noAskForget(entry.site, entry.pubkey);
            say(`${entry.site} asks again before it posts or changes who you follow.`);
          } catch {
            again.disabled = false;
            say("That didn't work. Try again.");
            return;
          } finally {
            forget?.destroy();
          }
          void drawNoAsk();
        });
        const row = el("div", "", "cta-row");
        row.append(again);
        item.append(row);
        return item;
      })
    );
  } catch {
    $("no-ask").hidden = true;
  } finally {
    session?.destroy();
  }
};
void drawNoAsk();

// From a notice on the phone (…/sites/#vr-off): brought to the presses that turn VR way off, and nothing is pressed.
// A link alone never acts here, so someone who sends it gets nothing.
if (location.hash === "#vr-off") {
  history.replaceState(null, "", location.pathname + location.search);
  const off = [...document.querySelectorAll("#sites button")].find((b) => b.textContent === "Turn off BitLogin inside VR");
  if (off) {
    off.scrollIntoView({ block: "center" });
    off.focus({ preventScroll: true });
    say("These are the worlds where you use BitLogin inside VR. Press Turn off BitLogin inside VR for any of them.");
  } else say("BitLogin isn't on inside VR anywhere from this browser.");
}

// An address this list doesn't show (docs/take-back.md TB11.2, D-T2): an app's own widget, at its own address. Cleaned
// to an origin, refused in plain words where it isn't one, and published like any other take-back.
$("other-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const read = readTypedAddress($("other").value);
  if ("refused" in read) return say(read.refused);
  $("other-go").disabled = true;
  say(`Taking back ${read.site}.`);
  if (await publish({ site: read.site })) {
    $("other").value = "";
    say(`Taken back: ${read.site}, on every device, for the account signed in here. It signs out the next time it loads, or within seconds if it is open.`);
  }
  $("other-go").disabled = false;
});

$("all").addEventListener("click", async () => {
  $("all").disabled = true;
  say("Signing out of every site.");
  if (await publish({ all: true })) {
    // Everything on the list was allowed before now, so all of it is taken back.
    saveAllowed([]);
    draw();
    say("Every site is taken back, on every device. Each stops when its signer next checks: the next time it loads, or within the hour if it is open now.");
  }
  $("all").disabled = false;
});

// Apps signed in to with the widget inside them, from the person's own record (docs/take-back.md TB11.2, D-T2): on every
// device, each with a take-back. Written as text.
const drawApps = (apps) => {
  $("apps-card").hidden = apps.length === 0;
  $("apps").replaceChildren(
    ...apps.map((app) => {
      const item = el("li");
      item.dataset.app = app.site;
      item.append(el("p", app.site, "connect-site"));
      item.append(el("p", `First signed in ${day(app.at)}.`, "connect-small"));
      if (app.takenBackAt) item.append(el("p", `Taken back ${day(app.takenBackAt)}. If you signed in there again since, it is signed in again.`, "connect-small"));
      const row = el("div", "", "cta-row");
      const button = el("button", app.takenBackAt ? "Take it back again" : "Take it back", "btn secondary");
      button.type = "button";
      button.addEventListener("click", async () => {
        button.disabled = true;
        say(`Taking back ${app.site}.`);
        if (await publish({ site: app.site })) {
          drawApps(apps.map((a) => (a.site === app.site ? { ...a, takenBackAt: Math.floor(Date.now() / 1000) } : a)));
          say(`Taken back: ${app.site}, on every device. It signs out the next time it loads, or within seconds if it is open.`);
        } else button.disabled = false;
      });
      row.append(button);
      item.append(row);
      return item;
    })
  );
};
if (me) {
  let session = null;
  try {
    session = await createHeadlessSigner({
      vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
      discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays)
    });
    const restored = await session.restore();
    if (restored && restored.pubkey === me.pubkey) drawApps(await session.signedInList());
  } catch {
    // Relays gone: the list waits for the next visit.
  } finally {
    session?.destroy();
  }
}

// "Payments made in VR", from the wallet's own history, behind everything else.
if (me) {
  let session = null;
  try {
    session = await createHeadlessSigner({
      vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
      discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays)
    });
    const restored = await session.restore();
    const payments = restored && restored.pubkey === me.pubkey ? await session.vrPayments() : [];
    if (payments.length) {
      $("vr-payments-list").replaceChildren(...payments.map((p) => el("li", `${p.sats.toLocaleString()} sats in ${new URL(p.site).host}, ${day(p.at)}`)));
      $("vr-payments").hidden = false;
    }
  } catch {
    /* no relay answered, or the lock is on: nothing is listed */
  } finally {
    session?.destroy();
  }
}

// Their profile, behind everything else: read by BitLogin's worker and believed only as far as its signature goes.
if (me) {
  let session = null;
  try {
    session = await createHeadlessSigner({
      vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
      discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays)
    });
    const restored = await session.restore();
    if (restored && restored.pubkey === me.pubkey) showMe(await session.loadProfile());
  } catch {
    /* no relay answered, or the lock is on: the key and the name stay as they are */
  } finally {
    session?.destroy();
  }
}

// What BitLogin refused lately, and why (errors with context, the owner 2026-12-17). The site heard only "refused";
// the reason, and the one thing that fixes it, are shown here. Each line is BitLogin's own words and the site's address.
const FIXES = {
  unlock: { label: "Unlock BitLogin", href: "../connect/" },
  "sign-in": { label: "Sign in to BitLogin", href: "../connect/" },
  site: { label: "Copy this for the site", copy: true },
  wait: {},
};
const showRefused = () => {
  const list = loadRefusals();
  $("refused").hidden = list.length === 0;
  $("refused-list").replaceChildren(
    ...list.map((r) => {
      const item = el("li", "", "sites-item");
      let host = r.site;
      try {
        host = new URL(r.site).host;
      } catch {
        /* shown as it was kept */
      }
      item.append(el("strong", host), el("p", r.why, "connect-small"), el("p", `At ${new Date(r.at).toLocaleTimeString(undefined, { timeStyle: "short" })}`, "connect-small"));
      const fix = FIXES[r.fix];
      if (fix.href) {
        const a = el("a", fix.label, "btn secondary");
        a.href = fix.href;
        item.append(a);
      } else if (fix.copy) {
        const b = el("button", fix.label, "btn secondary");
        b.type = "button";
        b.onclick = () => void navigator.clipboard?.writeText(`BitLogin refused ${r.site} at ${new Date(r.at).toISOString()}: ${r.why}`).then(() => (b.textContent = "Copied"), () => (b.textContent = "Couldn't copy"));
        item.append(b);
      } else item.append(el("p", "Nothing to press: BitLogin lets this site ask again after a short while.", "connect-small"));
      return item;
    }),
  );
};
$("refused-clear").onclick = () => {
  forgetRefusals();
  showRefused();
};
showRefused();
addEventListener("storage", (e) => {
  if (e.key === null || e.key === "bitlogin:refused") showRefused();
});
