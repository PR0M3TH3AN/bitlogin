// The things a person said yes to showing at one site (`show`, the owner's decision 7, settled 2026-12-03): per thing,
// per exact site, kept in this sign-in address's own storage beside the other choices made here, listed on Sites you
// allowed and taken back there. There is no "for everything here", by design: it would tell a world every purchase.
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
    /* not kept: asked again next time */
  }
};
/** What this account said yes to showing at this exact site, by listing. */
export const shownAt = (pubkey, site) => read(pubkey).filter((e) => e.site === site);
/** Said yes to, once, for this thing at this site. */
export const keepShown = (pubkey, site, listing, title = "") => write(pubkey, [...read(pubkey).filter((e) => !(e.site === site && e.listing === listing)), { site, listing, title: String(title).slice(0, 80), at: Math.floor(Date.now() / 1000) }]);
/** Taken back: this thing at this site, or everything shown there with `listing` left out. */
export const forgetShown = (pubkey, site, listing) => write(pubkey, read(pubkey).filter((e) => !(e.site === site && (listing === undefined || e.listing === listing))));
