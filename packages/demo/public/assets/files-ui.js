// The file browser (docs/files.md), on BitLogin's own sign-in page and panel. This draws; the engine is
// bitlogin-files.js, loaded only when the browser is opened, and the worker keeps the index and signs each
// permission note, for one file at one server.
//
// Nothing a file, a folder, a server or a site says is ever put on the page as markup: every word is written as text.

import { sendingUntil, typedWhile } from "./holds.js";
import { createSteps } from "./menu-steps.js";

const $ = (id) => document.getElementById(id);
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

let lib = null;
let tries = 0;
/**
 * A file chosen here that no server took, with the account it was chosen in: kept while this page is open, also over a
 * look at My account, so that trying again needs no choosing again.
 */
let unsaved = null;
/** The steps of the opening before this one: they end when Files is opened anew. */
let lastSteps = null;

/**
 * Open the file browser.
 *   worker   the page's headless signer, with a full session
 *   resize   tell a client the size this would like
 *   request  where a site asked: { site, save: { name, type, bytes, private } } or { site, pick: true }
 *   pays     told of a payment to a file server, until the wallet is done with it
 *   inMenu   inside BitBrowser's menu: folders beside the list, and Back goes one step back
 *   largest  every file in one list, the largest first: where a full storage sent the person here to make room
 *   done     for a request, called once with the answer or null; otherwise called when Back is pressed at the top
 */
export async function openFiles({ worker, resize, request, done, prove = async () => false, framedBySite = false, menu = null, pays = (work) => work, inMenu = false, largest = false }) {
  // Only a standalone Files view gets a menu. A picker's open button would send the file.
  if (request || framedBySite) {
    menu?.draw(null);
    menu = null;
  }
  if (request) largest = false;
  /** So many of the largest are drawn at once: enough to make room with, and quick on a phone. */
  const LARGEST_MOST = 100;
  const views = [...document.querySelectorAll("#files [data-files]")];
  let files = null;
  let at = "root";
  let opened = "";
  /** A file or folder picked up to be moved or copied: carried until it is put down somewhere. */
  let carrying = null;
  let finished = false;
  let view = "loading";
  /** Ends the open form with an answer; null while none is open. */
  let endAsk = null;
  let working = 0;
  const inOwnMenu = inMenu && !request && !framedBySite;
  lastSteps?.end();
  const steps = (lastSteps = inOwnMenu
    ? createSteps({
        busy: () => working > 0 || !files || view === "loading",
        form: () => endAsk?.(null, true),
        show(step) {
          if (step.view === "servers") return void drawServers();
          at = step.at;
          opened = "";
          show("browse");
          draw();
        }
      })
    : null);
  if (steps) at = steps.here().at;
  const askTyped = () => endAsk !== null && !$("files-ask-input").hidden && $("files-ask-input").value !== $("files-ask-input").defaultValue;
  typedWhile(() => !finished && !$("files").hidden && (askTyped() || $("files-server").value !== "" || (view === "servers" && $("files-autopay").value !== String(files?.state().settings.autoPaySats))));

  const error = (text) => {
    $("files-error").textContent = text || "";
    $("files-error").hidden = !text;
  };
  const busy = (text) => {
    menu?.invalidate();
    $("files-busy").textContent = text || "";
    $("files-busy").hidden = !text;
    for (const control of document.querySelectorAll("#files button, #files input")) control.disabled = !!text;
  };
  /** Whose files these are: a file in hand is shown only to the account it was chosen in. */
  let me = "";
  /** The file in hand that isn't saved, why, and what can be done about it. Never within a site's question. */
  const drawUnsaved = () => {
    $("files-unsaved").hidden = !unsaved || unsaved.key !== me || !!request || view === "loading";
    if ($("files-unsaved").hidden) return;
    $("files-unsaved-what").textContent = `${unsaved.file.name} wasn't saved. It's still on this device.`;
    $("files-unsaved-why").textContent = unsaved.why;
    $("files-unsaved-again").hidden = !unsaved.again;
    // In BitBrowser's menu there is no account page to go to.
    $("files-unsaved-more").hidden = !unsaved.more || inOwnMenu;
  };
  const partly = (text) => {
    $("files-partly").textContent = text;
    $("files-partly").hidden = !text;
  };
  /** Where there is more storage to get. In BitBrowser's menu there is no account page to go to: said where it is. */
  const whereMore = (why, more) => {
    if (!more || !inOwnMenu) return why;
    return "Your BitRelay storage is full. Delete something, or get more for free at bitlogin.network.";
  };
  const wordsOf = (err) => [err?.message || "That didn't work.", err?.reason && !err.told ? `The server said: ${err.reason}` : ""].filter(Boolean).join(" ");
  const fail = (err) => error(wordsOf(err));
  /** Do something that takes a moment: say what, and say plainly if it didn't work. */
  const doing = async (text, work, failed = fail) => {
    error("");
    partly("");
    working++;
    busy(text);
    try {
      return await sendingUntil(work());
    } catch (err) {
      failed(err);
      return undefined;
    } finally {
      working--;
      busy("");
      if (view === "browse") draw();
    }
  };
  const finish = (result) => {
    if (finished) return;
    finished = true;
    steps?.end();
    menu?.draw(null);
    $("files").hidden = true;
    done(result);
  };
  /** The browser's copy is on screen while relays are asked: read-only until they answer. */
  let checking = false;
  /** Said on the servers screen where the relays didn't answer for the list. */
  let unreadWords = "";
  /** The servers people use, asked for once in an opening, where a server is chosen. */
  let rankedOnce = null;
  const show = (name) => {
    menu?.draw(null);
    view = name;
    for (const section of views) section.hidden = section.dataset.files !== name;
    error("");
    partly("");
    drawUnsaved();
    $("files-nav").hidden = name === "loading" || (!!request && name === "browse");
    $("files-back").textContent = name === "servers" && files?.servers().length ? "Back to your files" : "Back to your account";
    // In BitBrowser's menu there is no account page behind this one.
    if (inOwnMenu) $("files-nav").hidden = name !== "servers" || !files?.servers().length;
  };

  /** One line to type, or a yes and a no, in the page itself: a framed page may not use the browser's own prompts. */
  /**
   * Shown inside another site's page (framedBySite: the owner, 2026-12-17, "yes for bitrelay blossom files"), that
   * page could cover this one and steer a press. So a yes to something that can't be taken back, or that shows a
   * file to everyone, names the file and isn't taken until it has been on screen a moment.
   */
  const CAREFUL_MS = 1000;
  const ask = (label, value, careful = false) =>
    new Promise((resolve) => {
      menu?.invalidate();
      const shownAt = performance.now();
      const form = $("files-ask");
      const input = $("files-ask-input");
      $("files-ask-label").textContent = label;
      input.hidden = value === undefined;
      input.value = input.defaultValue = value ?? "";
      form.hidden = false;
      if (value !== undefined) {
        input.focus();
        input.select();
      }
      // A form of its own, or a question in the middle of some work: only the first is a step to go back from.
      if (!working) steps?.openForm();
      const end = async (answer, wentBack = false) => {
        if (endAsk !== end) return;
        endAsk = null;
        form.hidden = true;
        form.onsubmit = null;
        if (!wentBack) await steps?.closeForm();
        resolve(answer);
      };
      endAsk = end;
      form.onsubmit = (e) => {
        e.preventDefault();
        if (careful && framedBySite && performance.now() - shownAt < CAREFUL_MS) return;
        end(value === undefined ? true : input.value);
      };
      $("files-ask-no").onclick = () => end(null);
    });

  const sizeOf = (bytes) => lib.sizeWords(bytes);

  /** What stands beside a name: on a narrow page, one line under it (files.css). */
  const beside = (...parts) => el("span", { className: "files-beside" }, ...parts);

  /** Hand a file to the person's device, as a browser saves any download. */
  const download = ({ name, type, bytes }) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: type || "application/octet-stream" }));
    const link = el("a", { href: url, download: name, hidden: true });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const actsFor = (target, isFolder, file) => {
    const act = (label, run, danger = false) => el("button", { type: "button", className: danger ? "danger" : "", onclick: run }, label);
    const acts = [];
    if (!isFolder) {
      acts.push(act("Download", () => void doing(`Fetching ${file.name}.`, async () => download(await files.get(file.id)))));
      if (!file.key) {
        acts.push(
          act("Copy link", async (e) => {
            try {
              await navigator.clipboard.writeText(files.link(file.id));
              e.target.textContent = "Link copied";
            } catch {
              error(`Its link is ${files.link(file.id)}`);
            }
          })
        );
      }
    }
    acts.push(
      act("Rename", async () => {
        const name = await ask("New name", isFolder ? target.name : file.name);
        if (name) await doing("Renaming.", () => files.rename(isFolder ? { folder: target.id } : { file: file.id }, name));
      })
    );
    acts.push(act("Move", () => carry({ how: "move", ...(isFolder ? { folder: target.id } : { file: file.id }), name: isFolder ? target.name : file.name })));
    if (!isFolder) acts.push(act("Copy", () => carry({ how: "copy", file: file.id, name: file.name })));
    acts.push(
      act(
        "Delete",
        async () => {
          const what = isFolder ? `Delete the folder "${target.name}" and everything in it? This can't be undone.` : `Delete "${file.name}"? This can't be undone.`;
          if (await ask(what, undefined, true)) await doing("Deleting.", () => files.remove(isFolder ? { folder: target.id } : { file: file.id }));
        },
        true
      )
    );
    return el("div", { className: "files-acts" }, ...acts);
  };

  const carry = (what) => {
    // Put down in a folder: the folders are shown for it.
    if (what) largest = false;
    carrying = what;
    opened = "";
    draw();
  };

  const focus = (index) => {
    const button = index === undefined ? $("files-path").querySelector('[aria-current="page"]')
      : $("files-list").children[index]?.querySelector(".files-open");
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "center" });
  };
  const draw = () => {
    const drive = files.drive();
    try {
      drive.folder(at);
    } catch {
      at = "root";
    }
    const here = drive.folder(at);
    const picking = !!request?.pick;
    /** Every file in every folder, with where it is, the largest first. */
    const all = [];
    if (largest) {
      const within = (folder, where) => {
        for (const file of drive.shown(folder.id)) all.push({ file, where });
        for (const child of drive.children(folder.id)) within(child, [...where, child.name]);
      };
      within(drive.folder("root"), []);
      all.sort((a, b) => b.file.size - a.file.size || a.file.name.localeCompare(b.file.name));
    }
    // The path, each step a way back.
    const path = drive.path(at);
    $("files-path").replaceChildren(
      ...path.flatMap((folder, i) => [
        ...(i ? [el("span", { className: "sep", ariaHidden: "true" }, "›")] : []),
        el("button", { type: "button", ariaCurrent: !largest && i === path.length - 1 ? "page" : "false", onclick: () => go(folder.id) }, folder.name)
      ]),
      ...(largest ? [el("span", { className: "sep", ariaHidden: "true" }, "›"), el("button", { type: "button", ariaCurrent: "page" }, "Largest first")] : [])
    );
    const state = files.state();
    $("files-note").textContent = checking
      ? "Checking with your relays. This is what this browser held last time: nothing can be changed until they answer."
      : state.offline
      ? "No relay answered, so this is the list kept in this browser."
      : state.unsaved
        ? "Kept in this browser. Your relays didn't take the latest change yet: it is sent again next time."
        : "";
    $("files-note").hidden = !$("files-note").textContent;

    if (all.length > LARGEST_MOST && !$("files-note").textContent) {
      $("files-note").textContent = `The ${LARGEST_MOST} largest of ${all.length} files.`;
      $("files-note").hidden = false;
    }

    const rows = [];
    const entries = [];
    for (const folder of largest ? [] : drive.children(at)) {
      const id = `d:${folder.id}`;
      const count = drive.shown(folder.id).length + drive.children(folder.id).length;
      const row = el(
        "div",
        { className: "files-row" },
        el("button", { type: "button", className: "files-open", onclick: () => go(folder.id) }, el("span", { className: "files-icon folder", ariaHidden: "true" }), el("span", { className: "files-name" }, folder.name)),
        beside(el("span", { className: "files-meta" }, (count === 1 ? "1 thing" : `${count} things`) + (drive.ownSize(folder.id) === null ? "" : ` · ${sizeOf(drive.ownSize(folder.id))}`)))
      );
      if (!request && !carrying && folder.id !== "root") {
        row.append(el("button", { type: "button", className: "files-more", ariaExpanded: String(opened === id), onclick: () => ((opened = opened === id ? "" : id), draw()) }, "More"));
      }
      rows.push(el("li", {}, row, ...(opened === id ? [actsFor(folder, true)] : [])));
      rows[rows.length - 1].dataset.folder = folder.name;
      if (menu) entries.push({ title: folder.name, detail: "Folder · " + (count === 1 ? "1 item" : count + " items"), open: () => goFromMenu(folder.id) });
    }
    const listed = largest ? all.slice(0, LARGEST_MOST) : drive.shown(here.id).sort((a, b) => a.name.localeCompare(b.name)).map((file) => ({ file }));
    for (const { file, where } of listed) {
      const id = `f:${file.id}`;
      const row = el(
        "div",
        { className: "files-row" },
        el(
          "button",
          { type: "button", className: "files-open", onclick: () => (picking ? void send(file) : ((opened = opened === id ? "" : id), draw())) },
          el("span", { className: "files-icon file", ariaHidden: "true" }),
          el("span", { className: "files-name" }, file.name, ...(where?.length ? [el("small", {}, where.join(" › "))] : []))
        ),
        beside(
          el("span", { className: `files-seal ${file.key ? "private" : ""}` }, file.key ? "Private" : "Public"),
          el("span", { className: "files-meta" }, sizeOf(file.size)),
          ...(where?.length ? [el("span", { className: "files-where" }, where.join(" › "))] : [])
        )
      );
      if (picking) row.append(el("button", { type: "button", className: "files-more", onclick: () => void send(file) }, "Send this"));
      else if (!request && !carrying) row.append(el("button", { type: "button", className: "files-more", ariaExpanded: String(opened === id), onclick: () => ((opened = opened === id ? "" : id), draw()) }, "More"));
      const item = el("li", {}, row, ...(opened === id && !picking ? [actsFor(here, false, file)] : []));
      item.dataset.file = file.name;
      const index = rows.length;
      rows.push(item);
      if (menu) entries.push({
        title: file.name,
        detail: (file.key ? "Private" : "Public") + " file · " + sizeOf(file.size),
        open() {
          opened = id;
          draw();
          focus(index);
        }
      });
    }
    $("files-list").replaceChildren(...rows);
    $("files-empty").hidden = rows.length > 0;
    // A menu beside the page goes through the folders: there is none for this list.
    if (menu && largest) menu.draw(null);
    else if (menu) {
      const list = $("files-list");
      const crumb = $("files-path").lastElementChild;
      const pathLabel = $("files-path").textContent;
      const labels = rows.map(row => row.querySelector(".files-row").textContent);
      const parent = path.at(-2);
      menu.draw({
        folder: { id: here.id, name: here.name },
        parent: parent && { id: parent.id, name: parent.name },
        entries, focus, go: goFromMenu, back: () => finish(),
        watch(revoke) {
          const observer = new MutationObserver(revoke);
          observer.observe($("files"), { attributes: true, attributeFilter: ["hidden", "class"] });
          for (const node of [list, $("files-path")]) {
            observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true,
              attributeFilter: ["disabled", "hidden", "class"] });
          }
          return () => observer.disconnect();
        },
        visible: () => !document.hidden && !finished && view === "browse" && !checking && !carrying &&
          $("files-ask").hidden && $("files-busy").hidden && !$("files").hidden &&
          crumb === $("files-path").lastElementChild && crumb.getClientRects().length > 0 &&
          $("files-path").textContent === pathLabel &&
          list.children.length === rows.length && rows.every((row, i) => {
            const button = row.querySelector(".files-open");
            return row === list.children[i] && button && !button.disabled && button.getClientRects().length > 0 &&
              row.querySelector(".files-row")?.textContent === labels[i];
          })
      });
    }

    $("files-carry").hidden = !carrying;
    if (carrying) $("files-carry-what").textContent = `${carrying.how === "copy" ? "Copying" : "Moving"} "${carrying.name}". Go to where it should be, then put it here.`;
    $("files-tools").hidden = !!carrying || !!request?.pick || largest;
    $("files-upload").hidden = !!request;
    $("files-private").closest("label").hidden = !!request;
    $("files-save").hidden = !request?.save;
    $("files-pick").hidden = !request?.pick;

    // What is kept and stands on no list: the rows and these together come to what the servers count.
    const under = (id) => [id, ...drive.children(id).flatMap((child) => under(child.id))];
    const hidden = (largest ? under("root") : [here.id]).reduce((sum, id) => sum + drive.hiddenSize(id), 0);
    $("files-hidden").hidden = !hidden || !!request;
    $("files-hidden").textContent = `Parts of earlier saves, kept while newer ones need them: ${sizeOf(hidden)}.`;
    const gone = request || carrying || at !== "root" ? [] : drive.removedWorlds();
    $("files-removed").hidden = gone.length === 0;
    $("files-removed-list").replaceChildren(...gone.map((world) => {
      const by = lib.nameOfAddress(world.site) ?? host(world.site);
      const versions = `${world.versions} ${world.versions === 1 ? "version" : "versions"}`;
      return el(
        "li",
        {},
        el("div", { className: "files-row" }, el("span", { className: "files-name" }, world.name), beside(el("span", { className: "files-meta" }, `${versions} · ${sizeOf(world.bytes)}`))),
        el("p", { className: "ecash-quiet" }, `Removed by ${by === "Forge" ? "the Forge" : by}`),
        el(
          "div",
          { className: "files-acts" },
          el("button", { type: "button", onclick: () => void doing("Bringing it back.", () => files.restoreWorld(world)) }, "Bring back"),
          el("button", { type: "button", className: "danger", onclick: async () => {
            if (await ask(`Delete "${world.name}" for good? ${versions}, ${sizeOf(world.bytes)}. This can't be undone.`, undefined, true)) await doing("Deleting.", () => files.deleteRemovedWorld(world));
          } }, "Delete now")
        )
      );
    }));

    const usage = files.usage();
    $("files-usage").textContent = usage.length ? `You keep ${usage.map((u) => `${sizeOf(u.bytes)} in ${u.files} ${u.files === 1 ? "file" : "files"} on ${host(u.server)}`).join(", and ")}.` : "You keep nothing on any server yet.";
    // A server counts all of an account's files: nobody should think some are lost.
    $("files-usage-note").hidden = usage.length === 0;
    $("files-go-servers").hidden = !!request;
    drawRail();
    resize("tall");
  };
  const go = async (id) => {
    if (steps) {
      if (steps.moving()) return;
      if (endAsk && !working) await endAsk(null);
      if (view !== "browse") show("browse");
      else if (id === at) return void ((largest = false), (opened = ""), draw());
      steps.to({ at: id });
    }
    largest = false;
    at = id;
    opened = "";
    draw();
  };
  /** The folders at the top, and the servers, beside the list. A press on one goes there as a press in the list does. */
  const drawRail = () => {
    if (!inOwnMenu) return;
    const drive = files.drive();
    const inside = view === "browse" && !largest ? drive.path(at).map((folder) => folder.id) : [];
    const step = (label, icon, current, run) => {
      const button = el("button", { type: "button", onclick: run }, el("span", { className: `files-icon ${icon}`, ariaHidden: "true" }), el("span", { className: "files-name" }, label));
      if (current) button.setAttribute("aria-current", "page");
      return button;
    };
    const root = drive.folder("root");
    $("files-rail").replaceChildren(
      step(root.name, "folder", inside.length === 1, () => void go("root")),
      ...drive.children("root").map((folder) => step(folder.name, "folder", inside[1] === folder.id, () => void go(folder.id))),
      step("Servers and storage", "server", view === "servers", () => void toServers())
    );
    $("files-rail").hidden = false;
  };
  const toServers = async () => {
    if (steps?.moving()) return;
    if (steps && endAsk && !working) await endAsk(null);
    if (steps && view !== "servers") steps.to({ at, view: "servers" });
    void drawServers();
  };

  const goFromMenu = async (id) => {
    await go(id);
    focus();
  };

  $("files-carry-cancel").onclick = () => carry(null);
  $("files-carry-here").onclick = async () => {
    const what = carrying;
    carrying = null;
    await doing(what.how === "copy" ? "Copying." : "Moving.", () => (what.how === "copy" ? files.copy(what.file, at) : files.move(what.folder ? { folder: what.folder } : { file: what.file }, at)));
  };
  $("files-new-folder").onclick = async () => {
    const name = await ask("Name the new folder", "New folder");
    if (name) await doing("Making the folder.", () => files.newFolder(at, name));
  };
  $("files-upload").onclick = () => $("files-input").click();
  $("files-input").onchange = async () => {
    const chosen = $("files-input").files?.[0];
    $("files-input").value = "";
    if (!chosen) return;
    const keepPrivate = $("files-private").checked;
    // Public, inside another site's page: said by name, and pressed only after a moment (see `ask`).
    if (!keepPrivate && framedBySite && !(await ask(`Make "${chosen.name}" public? Anyone with its link will be able to open it.`, undefined, true))) return;
    await saveChosen(chosen, at, keepPrivate);
  };
  const saveChosen = async (file, folder, keepPrivate) => {
    let missed = null;
    const saved = await doing(
      `Saving ${file.name}${keepPrivate ? ", sealed" : ""}.`,
      async () => files.put(folder, { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, { private: keepPrivate, missed: (at) => (missed = at) }),
      (err) => {
        // Only a server's no, or its silence: anything else says for itself what became of the file. Never after a payment,
        // which trying again could make twice.
        if (err?.name !== "BlossomError" || err.code === "payment") return fail(err);
        unsaved = { key: me, file, folder, private: keepPrivate, why: whereMore(wordsOf(err), err.more), again: err.code !== "too-large" && err.code !== "kind", more: err.more === true };
        drawUnsaved();
        $("files-unsaved").scrollIntoView({ block: "nearest" });
      }
    );
    if (!saved) return;
    if (unsaved?.file === file) unsaved = null;
    drawUnsaved();
    if (missed) partly(`${file.name} is saved on ${missed.held.join(" and ")}, but not on ${missed.server}. ${whereMore(missed.why, missed.more)}`);
  };
  $("files-unsaved-again").onclick = () => {
    const { file, folder, private: keepPrivate } = unsaved;
    let into = at;
    try {
      into = files.drive().folder(folder).id;
    } catch {
      /* deleted since: into the one on screen */
    }
    return saveChosen(file, into, keepPrivate);
  };
  $("files-unsaved-more").onclick = () => finish(undefined);
  $("files-unsaved-drop").onclick = () => {
    unsaved = null;
    drawUnsaved();
  };

  /** A site offered a file: saved where the person is now, under the name they see, public or private as they choose. */
  $("files-save").onsubmit = async (e) => {
    e.preventDefault();
    const keepPrivate = $("files-save-private").checked;
    const saved = await doing(
      `Saving ${$("files-save-name").value}${keepPrivate ? ", sealed" : ""}.`,
      () => files.put(at, { name: $("files-save-name").value, type: request.save.type, bytes: request.save.bytes }, { private: keepPrivate }),
      (err) => error(`${wordsOf(err)}${err?.told ? " This file wasn't saved." : ""}`)
    );
    if (saved) finish({ saved: { name: saved.name, size: request.save.bytes.length, private: keepPrivate, ...(keepPrivate ? {} : { url: files.link(saved.id) }) } });
  };
  $("files-save-no").onclick = () => finish(null);
  $("files-pick-no").onclick = () => finish(null);
  /** The person chose a file for a site: it is fetched, opened if private, and handed over. That one file, and no other. */
  const send = async (file) => {
    const sure = await ask(`Send "${file.name}" to ${host(request.site)}?${file.key ? " It is private: the site will be able to read it." : ""}`);
    if (!sure) return;
    const got = await doing(`Fetching ${file.name}.`, () => files.get(file.id));
    if (got) finish({ file: { name: got.name, type: got.type, bytes: got.bytes, ...(file.key ? {} : { url: files.link(file.id) }) } });
  };

  // ---- Servers and storage.
  const drawServers = async () => {
    show("servers");
    resize("tall");
    drawRail();
    const mine = files.servers();
    const usage = new Map(files.usage().map((u) => [u.server, u]));
    // Until the relays have answered, the list isn't known: not "none chosen", and nothing is suggested in its place.
    const known = files.serversRead();
    $("files-mine-empty").textContent = known ? "You haven't chosen one yet." : unreadWords || "Checking with your relays for the servers you chose.";
    $("files-mine-empty").hidden = known && mine.length > 0;
    // Nobody's servers yet: what there is to press comes first, and what there is to read after it.
    const none = known && mine.length === 0;
    $("files-choose").hidden = !none;
    $("files-yours").hidden = none;
    $("files-others").textContent = none ? "Other servers" : "Servers people use";
    if (none) $("files-pay-form").after($("files-about"));
    else $("files-choose").after($("files-about"));
    $("files-autopay").value = String(files.state().settings.autoPaySats);
    const tag = (state) => {
      const words = { free: "Free, any file", paid: "Charges", closed: "Not open to you", "too-large": "Free, any file", "media-only": "Pictures and video only", unknown: "Didn't say", unreachable: "Didn't answer" }[state] ?? "";
      return el("span", { className: `files-tag ${state === "paid" ? "paid" : state === "free" || state === "too-large" ? "free" : ""}` }, words);
    };
    $("files-mine").replaceChildren(
      ...mine.map((server, i) => {
        const kept = usage.get(server);
        const name = el("span", { className: "mint" }, host(server));
        void files.check(server).then((check) => name.append(tag(check.state)));
        const row = el("li", {}, name, el("span", { className: "sats" }, kept ? sizeOf(kept.bytes) : "0 B", el("small", {}, kept ? ` in ${kept.files} ${kept.files === 1 ? "file" : "files"}` : "")));
        if (mine.length > 1) {
          row.append(el("button", { type: "button", className: "files-more", onclick: () => void doing("Saving your server list.", async () => (await files.setServers(mine.filter((s) => s !== server)), void drawServers())) }, "Stop using"));
          if (i > 0) row.append(el("button", { type: "button", className: "files-more", onclick: () => void doing("Saving your server list.", async () => (await files.setServers([server, ...mine.filter((s) => s !== server)]), void drawServers())) }, "Make first"));
        }
        row.dataset.server = server;
        return row;
      })
    );
    // The servers people use are asked for here, where one is chosen, and once for this opening.
    // BitBlocks' own server, offered first where it isn't chosen yet: added only by this press.
    const suggested = lib.SUGGESTED_SERVER;
    $("files-suggested-box").hidden = !known || mine.includes(suggested);
    if (!mine.includes(suggested)) {
      const name = el("span", { className: "mint" }, host(suggested));
      void files.check(suggested).then((check) => name.append(tag(check.state)));
      const button = el("button", { type: "button", className: "ecash-pick", onclick: () => void use(suggested) }, name, el("span", { className: "why" }, "BitBlocks: a BitRelay plan includes room here"));
      button.dataset.server = suggested;
      $("files-suggested").replaceChildren(el("li", {}, button));
    }
    rankedOnce ??= files.rank().catch(() => files.ranked());
    const picks = (await rankedOnce).filter((pick) => !files.servers().includes(pick.server) && pick.server !== suggested);
    if (finished || view !== "servers") return;
    $("files-picks-note").textContent = picks.length
      ? "Counted from the server lists people publish on Nostr, people you follow first. A count is a hint, not a promise that a server will keep your files."
      : "No server lists were found just now. Enter a server's address below.";
    $("files-picks").replaceChildren(
      ...picks.map((pick) => {
        const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
        const name = el("span", { className: "mint" }, host(pick.server));
        // Whether it would take a file from this account, and whether it charges: asked of the server itself.
        void files.check(pick.server).then((check) => name.append(tag(check.state)));
        const button = el(
          "button",
          { type: "button", className: "ecash-pick", onclick: () => void use(pick.server) },
          name,
          el("span", { className: "why" }, pick.byFollowed > 0 ? `${people(pick.byFollowed)} you follow${pick.by > pick.byFollowed ? `, ${pick.by} in all` : ""}` : `${pick.by} accounts`)
        );
        button.dataset.server = pick.server;
        return el("li", {}, button);
      })
    );
  };
  const use = async (address) => {
    const server = lib.cleanServer(address);
    if (!server) return error("That is not a server's address. It starts with https://.");
    await doing(`Asking ${host(server)}.`, async () => {
      const check = await files.check(server);
      if (check.state === "closed") throw Object.assign(new Error("That server doesn't take files from this account."), { reason: check.reason });
      if (check.state === "unreachable") throw new Error("Nothing answered at that address.");
      await files.setServers([...files.servers(), server]);
      $("files-server").value = "";
    });
    if (files.servers().includes(server)) request ? (show("browse"), draw()) : void drawServers();
  };
  $("files-server-form").onsubmit = (e) => {
    e.preventDefault();
    void use($("files-server").value);
  };
  $("files-pay-form").onsubmit = async (e) => {
    e.preventDefault();
    const most = Math.max(0, Math.floor(Number($("files-autopay").value) || 0));
    const save = () =>
      files.setAutoPay(most).then(
        () => true,
        (err) => {
          if (err?.name === "ProofNeededError") return false;
          throw err;
        }
      );
    // Raised only by the person whose account it is. Left as it was where they don't say so.
    if ((await doing("Saving.", save)) === false) {
      if (await prove()) await doing("Saving.", save);
      else $("files-autopay").value = String(files.state().settings.autoPaySats);
    }
  };
  $("files-go-servers").onclick = () => void toServers();
  $("files-back").onclick = () => {
    if (view === "servers" && files.servers().length) {
      // One step back, where there is one: the same as the browser's own Back.
      if (steps?.here().view === "servers" && steps.here().n > 0) return steps.back();
      steps?.instead({ at });
      return void (show("browse"), draw());
    }
    if (inOwnMenu) return location.reload();
    finish(request ? null : undefined);
  };

  // ---- Open.
  $("files-for").hidden = !request;
  if (request) {
    $("files-site").textContent = request.site;
    $("files-for-what").textContent = request.save ? "Wants to save a file to your files" : "Asks you for a file";
  }
  $("files").hidden = false;
  show("loading");
  resize("tall");
  void worker.getPublicKey().then(
    (key) => {
      if (unsaved && unsaved.key !== key) unsaved = null;
      if (finished) return;
      me = key;
      drawUnsaved();
    },
    () => undefined
  );
  try {
    // Given up on after 20 seconds, and after a failure asked for anew (2026-12-22).
    lib ??= await Promise.race([
      import(tries++ === 0 ? "../vendor/bitlogin/bitlogin-files.js" : `../vendor/bitlogin/bitlogin-files.js?again=${tries}`),
      new Promise((_done, no) => setTimeout(() => no(new Error("Importing a module script failed: no answer in 20 s")), 20_000))
    ]);
    // A server that charges is paid from the person's own ecash wallet: without asking up to what they allowed, and
    // otherwise only on a yes, here.
    const payer = {
      async quote(invoice) {
        const ecash = await import("../vendor/bitlogin/bitlogin-ecash.js");
        const wallet = ecash.createEcashWallet(worker.ecash);
        await wallet.open();
        const quoted = await wallet.quote(invoice);
        return { sats: quoted.amount + quoted.feeReserve, pay: async () => (await pays(wallet.pay(quoted))).preimage };
      }
    };
    files = lib.createFiles(worker.drive, { payer, confirmPay: (sats, server) => ask(`${host(server)} charges up to ${sats} sats to keep this file. Pay it from your ecash wallet?`).then((yes) => !!yes) });
    // Opened by the person, with folders kept in this browser: those are on screen at once, marked as being checked,
    // and nothing can be changed until the relays have answered (docs/panel-speed-2026-11-23.md).
    if (!request) {
      const peeked = await files.peek().catch(() => null);
      if (finished) return;
      if (peeked && peeked.folders.length > 0) {
        checking = true;
        $("files").classList.add("files-checking");
        show("browse");
        draw();
      }
    }
    if (request) await files.open();
    else {
      // The folders, then the account's own server list behind them: the folders are shown as soon as they are read,
      // and nothing is changed or uploaded until the server list is in too.
      await files.open({ servers: false });
      if (finished) return;
      // The cached folders already let someone open Servers. Keep their choice while the list loads.
      if (view !== "servers") {
        checking = true;
        $("files").classList.add("files-checking");
        show("browse");
        draw();
      }
      await files.loadServers();
    }
    if (finished) return;
    if (files.serversRead()) {
      checking = false;
      $("files").classList.remove("files-checking");
    }
    // Otherwise the folders are read, but not the server list: they stay on screen, read-only (said below).
  } catch {
    if (finished) return;
    show("browse");
    $("files-tools").hidden = true;
    error("Your files couldn't be opened. Nothing was changed.");
    $("files-nav").hidden = false;
    if (inOwnMenu) $("files-back").textContent = "Try again";
    return;
  }
  if (request?.save) {
    // A site's file goes to that site's own folder unless the person goes somewhere else first.
    at = (await files.worldFolder(request.site)).id;
    $("files-save-name").value = lib.cleanFileName(request.save.name) || "file";
    $("files-save-size").textContent = `${sizeOf(request.save.bytes.length)}. It is saved in the folder shown above: go to another to save it there.`;
    $("files-save-private").checked = request.save.private !== false;
  }
  // Where the person went to their servers while the list was being read, they stay there, drawn again with the list.
  const chose = view === "servers";
  if (!files.serversRead()) {
    unreadWords = "Your relays didn't answer for your server list. Open Files again to try again.";
    if (chose) void drawServers();
    else (show("browse"), draw());
    $("files-note").textContent = "Your relays didn't answer for your server list, so nothing can be uploaded or changed now. Open Files again to try again.";
    return;
  }
  unreadWords = "";
  if (files.servers().length === 0 || chose) return void drawServers();
  show("browse");
  draw();
}
