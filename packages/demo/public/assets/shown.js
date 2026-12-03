// The things a person said yes to showing at one site (`show`, the owner's decision 7, settled 2026-12-03): per thing,
// per exact site. Kept with the account, in its sealed settings record (worker/paySettings.ts), so it is asked once for
// a thing in a world on whatever device; this browser keeps a copy of it, read at once, and brought up to date from the
// account whenever BitLogin's page has a session. There is no "for everything here", by design.
const KEY = "bitlogin:shown:v1:";
const MOST = 200;
const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};
const read = (pubkey) => {
  try {
    const kept = JSON.parse(storage()?.getItem(KEY + pubkey) ?? "[]");
    return Array.isArray(kept) ? kept.filter((e) => e && typeof e.site === "string" && typeof e.listing === "string").slice(-MOST) : [];
  } catch {
    return [];
  }
};
const write = (pubkey, list) => {
  try {
    storage()?.setItem(KEY + pubkey, JSON.stringify(list.slice(-MOST)));
  } catch {
    /* this browser's copy only: the account's record stands */
  }
};
/** What this account said yes to showing at this exact site, from this browser's copy. */
export const shownAt = (pubkey, site) => read(pubkey).filter((e) => e.site === site);
/** This browser's copy made the account's, as its settings record says it. */
export const syncShown = (pubkey, settings) => {
  if (Array.isArray(settings?.shown)) write(pubkey, settings.shown);
};
/** Said yes to, once, for this thing at this site: kept with the account, then here. */
export const keepShown = async (worker, pubkey, site, listing, title = "") => {
  const settings = await worker.pay.keepShown({ site, listing, title: String(title).slice(0, 80) });
  syncShown(pubkey, settings);
};
/** Taken back: this thing at this site, or with no listing everything shown there. From the account, then here. */
export const forgetShown = async (worker, pubkey, site, listing) => {
  const settings = await worker.pay.dropShown({ site, ...(listing ? { listing } : {}) });
  syncShown(pubkey, settings);
};
