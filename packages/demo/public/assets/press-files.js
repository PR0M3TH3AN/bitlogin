// Files a world handed over to be saved at the person's one press (an item or a look, from the Forge): saved in
// public to the person's own file servers, in that world's folder, through the same engine as Files (docs/files.md).
// A server that charges is paid from the person's own ecash wallet, as Files pays one: without asking up to what they
// allowed there, and otherwise only on a yes to its own question, asked on this page (`confirmPay`).
let lib = null;

/** A save that couldn't happen: no server listed, or none took the file. */
export class NoHost extends Error {}

/** The person's files, opened for a press: their own server list read from relays. */
const openStore = async (session, confirmPay) => {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const payer = {
    async quote(invoice) {
      const ecash = await import("../vendor/bitlogin/bitlogin-ecash.js");
      const wallet = ecash.createEcashWallet(session.ecash);
      await wallet.open();
      const quoted = await wallet.quote(invoice);
      return { sats: quoted.amount + quoted.feeReserve, pay: async () => (await wallet.pay(quoted)).preimage };
    }
  };
  const store = lib.createFiles(session.drive, { payer, confirmPay });
  await store.open();
  return store;
};

/**
 * Whether the person has chosen no file server: their list was read, and is empty. Then BitBlocks' own server is offered
 * on the card, and added to their list by the same press. Its address, or "" where there is a list, or it couldn't be read.
 */
export async function serverToOffer(session) {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const store = await openStore(session, async () => false);
  return store.serversRead() && store.servers().length === 0 ? lib.SUGGESTED_SERVER : "";
}

/**
 * Save each file, once by its hash. Resolves to where each is, by hash; throws NoHost where the person has no server,
 * or no server took one. Nothing is signed here. `useOffered`: the card offered BitBlocks' server and the person pressed,
 * so with no list it is made theirs first (published as their server list, BUD-03).
 */
export async function saveForPress(session, site, files, confirmPay, useOffered = false) {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const store = await openStore(session, confirmPay);
  if (useOffered && store.serversRead() && store.servers().length === 0) {
    try {
      await store.setServers([lib.SUGGESTED_SERVER]);
    } catch {
      throw new NoHost("list not saved");
    }
  }
  if (!store.serversRead() || store.servers().length === 0) throw new NoHost("no server");
  const folder = (await store.worldFolder(site)).id;
  const saved = {};
  for (const file of files) {
    if (saved[file.sha256]) continue;
    let put;
    try {
      put = await store.put(folder, { name: file.name, type: file.type, bytes: file.bytes }, { private: false });
    } catch {
      throw new NoHost("not taken");
    }
    const url = store.link(put.id);
    if (!url || put.sha256 !== file.sha256) throw new NoHost("not as given");
    saved[file.sha256] = url;
  }
  return saved;
}

/**
 * One save's files at one press (docs/files.md F6d): the servers they go to, and whether BitBlocks' server is to be
 * offered (the person has none), for the summary. Read before the press; nothing is saved here.
 */
export async function batchServers(session) {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const store = await openStore(session, async () => false);
  const servers = store.servers();
  return { servers, offer: store.serversRead() && servers.length === 0 ? lib.SUGGESTED_SERVER : "" };
}

/** Why a file of a batch wasn't saved, in the word the world is told (embedded/batch.ts). */
const batchReason = (err) => {
  const code = err?.code;
  return code === "too-large" ? "too-big" : code === "quota" ? "full" : code === "payment" ? "payment-needed" : "server-refused";
};
/** The person's index is written once for this many files, not once for each: a big save is 175 of them. */
const KEEP_EVERY = 25;

/**
 * Saves a batch's files in order, in public, in a folder of their own under the world's. A file the Drive holds already
 * in public, by its hash, is answered as it is, with nothing uploaded. `onSaved(saved, done)` after each. Stops at the
 * first that can't be saved, and says why: what was saved before it stays saved.
 */
export async function saveBatch(session, site, title, files, confirmPay, useOffered, onSaved) {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const store = await openStore(session, confirmPay);
  if (useOffered && store.serversRead() && store.servers().length === 0) {
    try {
      await store.setServers([lib.SUGGESTED_SERVER]);
    } catch {
      return { files: [], partial: true, reason: "no-server" };
    }
  }
  if (!store.serversRead() || store.servers().length === 0) return { files: [], partial: true, reason: "no-server" };
  let folder = null;
  let room = 0;
  let unkept = 0;
  const out = [];
  let stopped = null;
  for (const file of files) {
    let saved = null;
    try {
      const sha256 = await lib.sha256Hex(file.bytes);
      const held = store.find(sha256);
      const url = held && !held.file.key ? store.link(held.file.id) : null;
      if (url) saved = { sha256, url, size: file.bytes.length, already: true };
      else {
        if (room === 0) {
          folder = await store.batchFolder(site, title);
          room = lib.DRIVE_LIMITS.filesPerFolder - folder.files.length;
        }
        const put = await store.put(folder.id, { name: file.name, type: file.type, bytes: file.bytes }, { private: false, keepLater: true });
        room--;
        if (++unkept >= KEEP_EVERY) {
          await store.keep();
          unkept = 0;
        }
        saved = { sha256: put.sha256, url: store.link(put.id), size: put.size };
      }
    } catch (err) {
      stopped = batchReason(err);
      break;
    }
    out.push(saved);
    onSaved(saved, out.length);
  }
  await store.keep();
  return stopped ? { files: out, partial: true, reason: stopped } : { files: out };
}
