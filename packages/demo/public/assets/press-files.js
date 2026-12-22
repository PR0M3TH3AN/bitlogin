// Files a world handed over to be saved at the person's one press (an item or a look, from the Forge): saved in
// public to the person's own file servers, in that world's folder, through the same engine as Files (docs/files.md).
// A server that charges is paid from the person's own ecash wallet, as Files pays one: without asking up to what they
// allowed there, and otherwise only on a yes to its own question, asked on this page (`confirmPay`).
let lib = null;

/** A save that couldn't happen: no server listed, or none took the file. */
export class NoHost extends Error {}

/**
 * A file server paid from the person's own ecash wallet, waited for as any payment is (ecash-ui.js).
 *   paying     () => void: money is about to go. The save it is for says when that is over
 *   settling   (work) => work: the payment, seen through after this stops waiting
 */
export const walletPayer = (session, { paying = () => {}, settling = (work) => work } = {}) => ({
  async quote(invoice) {
    const ecash = await import("../vendor/bitlogin/bitlogin-ecash.js");
    const { answersWithin, PAY_WAIT_MS } = await import("./ecash-ui.js");
    const wallet = ecash.createEcashWallet(session.ecash);
    await wallet.open();
    const quoted = await wallet.quote(invoice);
    return {
      sats: quoted.amount + quoted.feeReserve,
      pay: async () => {
        paying();
        return (await answersWithin(settling(wallet.pay(quoted)), PAY_WAIT_MS)).preimage;
      }
    };
  }
});
/** Whether a save stopped after money went, or may have: what it says is for the person to read. */
export const moneyInIt = (err) => err?.code === "paid" || err?.code === "unclear";

/** The person's files, opened for a press: their own server list read from relays. */
const openStore = async (session, confirmPay, money) => {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const store = lib.createFiles(session.drive, { payer: walletPayer(session, money), confirmPay });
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
 * or no server took one, and the save's own error where money went or may have (`moneyInIt`). Nothing is signed here.
 * `useOffered`: the card offered BitBlocks' server and the person pressed, so with no list it is made theirs first (published as their server list, BUD-03).
 */
export async function saveForPress(session, site, files, confirmPay, useOffered = false, money = {}) {
  lib ??= await import("../vendor/bitlogin/bitlogin-files.js");
  const store = await openStore(session, confirmPay, money);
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
    } catch (err) {
      if (moneyInIt(err)) throw err;
      throw new NoHost("not taken");
    }
    const url = store.link(put.id);
    if (!url || put.sha256 !== file.sha256) throw new NoHost("not as given");
    saved[file.sha256] = url;
  }
  return saved;
}
