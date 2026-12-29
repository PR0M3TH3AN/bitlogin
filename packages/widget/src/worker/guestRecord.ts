/**
 * A guest account (docs/guest-accounts.md): an account BitLogin makes, with no press, for a visitor who arrives
 * signed out at a site of a family it knows. Made from a recovery phrase of its own, exactly as a new account's
 * everyday key is (§11.6), so that securing it later is an ordinary account whose phrase rebuilds it.
 *
 * Kept where the family's grant would be: the embedded signer's own storage, sealed with the same non-extractable
 * device key, filed under the family. One per family, in this browser: while one is kept, it is the one used, and
 * no other is made. Nothing of it is anywhere else: a browser whose data for the site is cleared has lost it.
 */
import type { KeyValueStore } from "@bitlogin/core/storage";
import { deriveEverydayPrivateKey } from "@bitlogin/core/account";
import { entropyToRecoveryPhrase, getPublicKeyHex, isValidRecoveryPhrase, randomEntropy128, recoveryPhraseToSeed, wipe } from "@bitlogin/core/crypto";
import { readFamily } from "../embedded/family.js";

type GuestStore = KeyValueStore & Partial<{ getOrCreateDeviceKey(key: string): Promise<CryptoKey> }>;
const GUEST_PREFIX = "bitlogin:signer-guest:v1:";
/** The same device key the signer's grants are sealed with. */
const GUEST_DEVICE_KEY = "bitlogin:signer-grant-device-key:v1";

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

export interface Guest {
  key: Uint8Array;
  /** The recovery phrase it was made from: shown only when the person secures the account. */
  phrase: string;
}

async function fromPhrase(phrase: string): Promise<Uint8Array> {
  const seed = await recoveryPhraseToSeed(phrase);
  try {
    return deriveEverydayPrivateKey(seed);
  } finally {
    wipe(seed);
  }
}

/** The guest kept for a family, or null: none, unreadable, or no storage. */
export async function loadGuest(store: GuestStore, familyInput: string): Promise<Guest | null> {
  const family = readFamily(familyInput);
  if (!family || typeof store.getOrCreateDeviceKey !== "function") return null;
  try {
    const raw = await store.get(GUEST_PREFIX + family);
    if (!raw) return null;
    const sealed = JSON.parse(raw) as { v?: unknown; iv?: unknown; ciphertext?: unknown };
    if (sealed.v !== 1 || typeof sealed.iv !== "string" || typeof sealed.ciphertext !== "string") return null;
    const deviceKey = await store.getOrCreateDeviceKey(GUEST_DEVICE_KEY);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buffer(fromBase64(sealed.iv)) }, deviceKey, buffer(fromBase64(sealed.ciphertext)));
    const p = JSON.parse(new TextDecoder().decode(plain)) as { family?: unknown; phrase?: unknown };
    if (p.family !== family || typeof p.phrase !== "string") return null;
    return { key: await fromPhrase(p.phrase), phrase: p.phrase };
  } catch {
    return null;
  }
}

/**
 * Families that are one place for a guest: the same owner's (the owner, 2026-12-09: "can we make sure that guests keep
 * the same identity from world to world until they clear their browser cache or login?"; BitPortal's worlds are under
 * both). A world of one that finds no guest of its own, where this store keeps the other's, is that same guest. So
 * the same guest key is shown to both domains' worlds.
 */
export const ONE_GUEST_FAMILIES: readonly (readonly string[])[] = [["https://*.bitblocks.network", "https://*.bitportal.network"]];

/** The other families whose guest is this family's, where it has none of its own. */
export const guestSiblings = (family: string): readonly string[] => ONE_GUEST_FAMILIES.find((group) => group.includes(family))?.filter((f) => f !== family) ?? [];

/** One lock per name, across every frame, tab and worker that shares this storage: `navigator.locks`. */
export type GuestLocks = { request<T>(name: string, options: { signal: AbortSignal }, work: () => Promise<T>): Promise<T> };
const browserLocks = (): GuestLocks | null => (globalThis as { navigator?: { locks?: GuestLocks } }).navigator?.locks ?? null;
/** How long a frame waits for its turn. A turn takes well under a second; a frame the browser put to sleep can hold one. */
const TURN_WAIT_MS = 5_000;
/** With no lock, how long after writing the record is read again: whoever wrote in the same moment has written by then. */
const SETTLE_MS = 150;
/** A look at the record that took longer than this was slept through: another frame may have kept a guest since. */
const LOOK_MS = 1_000;

/**
 * One at a time where a guest is made, kept or forgotten: a page and the frames in it may all ask in the same moment.
 * Families that are one place for a guest share a turn. In a browser with no locks, or where the turn doesn't come,
 * the work is done without one (`alone` is false), so that a visitor is not left without a guest for it.
 */
async function inGuestTurn<T>(family: string, locks: GuestLocks | null, waitMs: number, work: (alone: boolean) => Promise<T>): Promise<T> {
  if (typeof locks?.request !== "function") return work(false);
  const place = [family, ...guestSiblings(family)].sort()[0]!;
  let begun = false;
  try {
    return await locks.request(`bitlogin:guest:${place}`, { signal: AbortSignal.timeout(waitMs) }, () => {
      begun = true;
      return work(true);
    });
  } catch (err) {
    if (begun) throw err;
    return work(false);
  }
}

/**
 * Keep a phrase as the family's guest, where none is kept, and return the guest that is kept then: this one, or one
 * another frame kept first. Never written over one that is kept, nor where the store doesn't answer.
 */
async function keepWhereNone(store: GuestStore, family: string, phrase: string, alone: boolean): Promise<Guest> {
  const name = GUEST_PREFIX + family;
  const sealed = await sealHere(store, { family, phrase });
  for (let look = 0; look < 5; look++) {
    const began = Date.now();
    // Read at the last moment, and not by `loadGuest` alone: to that, a store that fails is one with no guest.
    if ((await store.get(name)) !== undefined) {
      const theirs = await loadGuest(store, family);
      if (theirs) return theirs;
    }
    // A frame put to sleep in between, its turn long given up on by the others, looks again before it writes.
    if (Date.now() - began < LOOK_MS) break;
  }
  await store.set(name, sealed);
  if (!alone) await new Promise((done) => setTimeout(done, SETTLE_MS));
  // Read back: what is used is what is kept.
  const kept = await loadGuest(store, family);
  if (!kept) throw new Error("The guest could not be kept here.");
  return kept;
}

/**
 * The family's guest: the one kept, or, where none is, the one kept for a family that is one place with it (kept
 * under this family too, from then on), or a new one made and kept. Never a second while one is kept, however many
 * frames ask at once. Throws where it can't be kept (no storage here): a guest that would vanish with the page is not
 * made.
 */
export async function makeGuest(store: GuestStore, familyInput: string, locks: GuestLocks | null = browserLocks(), waitMs = TURN_WAIT_MS): Promise<Guest> {
  const family = readFamily(familyInput);
  if (!family) throw new Error("A guest is made only for a family.");
  // One that is kept is taken up at once: only making one needs a turn.
  const kept = await loadGuest(store, family);
  if (kept) return kept;
  if (typeof store.getOrCreateDeviceKey !== "function") throw new Error("No storage here to keep a guest in.");
  return inGuestTurn(family, locks, waitMs, async (alone) => {
    // Another frame may have kept one while this one waited.
    const first = await loadGuest(store, family);
    if (first) return first;
    for (const sibling of guestSiblings(family)) {
      // A store that doesn't answer throws here, and is not taken for one with no guest.
      if ((await store.get(GUEST_PREFIX + sibling)) === undefined) continue;
      const theirs = await loadGuest(store, sibling);
      if (!theirs) continue;
      wipe(theirs.key);
      return keepWhereNone(store, family, theirs.phrase, alone);
    }
    return keepWhereNone(store, family, entropyToRecoveryPhrase(randomEntropy128()), alone);
  });
}

/** Forget a family's guest: only when the person secures it, or chooses to. One being made meanwhile is forgotten too. */
export async function forgetGuest(store: GuestStore, familyInput: string, locks: GuestLocks | null = browserLocks(), waitMs = TURN_WAIT_MS): Promise<void> {
  const family = readFamily(familyInput);
  if (family) await inGuestTurn(family, locks, waitMs, () => store.delete(GUEST_PREFIX + family));
}

/**
 * A guest's phrase, come from a headset to this phone to be secured there ("Create an account using Phone"): kept for
 * the few minutes the sign-up takes, sealed with this browser's own non-extractable key, so the page that received it
 * and the sign-up that uses it need not be one worker. It is never shown to a page before the account is made, and it
 * is forgotten once it is, or after twenty minutes.
 */
const PAIRED_KEY = "bitlogin:paired-guest:v1";
const PAIRED_TTL_SEC = 1200;
/** Keeps it, and says the public key its account will have: the answer to the headset is held to that account. */
export async function keepPairedPhrase(store: GuestStore, phrase: string, nowSeconds: number): Promise<string> {
  if (typeof store.getOrCreateDeviceKey !== "function") throw new Error("No storage here to keep it in.");
  const key = await fromPhrase(phrase);
  let pubkey: string;
  try {
    pubkey = getPublicKeyHex(key);
  } finally {
    wipe(key);
  }
  const deviceKey = await store.getOrCreateDeviceKey(GUEST_DEVICE_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, deviceKey, new TextEncoder().encode(JSON.stringify({ phrase, at: Math.floor(nowSeconds) })));
  await store.set(PAIRED_KEY, JSON.stringify({ v: 1, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) }));
  return pubkey;
}
export async function loadPairedPhrase(store: GuestStore, nowSeconds: number): Promise<string | null> {
  if (typeof store.getOrCreateDeviceKey !== "function") return null;
  try {
    const raw = await store.get(PAIRED_KEY);
    if (!raw) return null;
    const sealed = JSON.parse(raw) as { v?: unknown; iv?: unknown; ciphertext?: unknown };
    if (sealed.v !== 1 || typeof sealed.iv !== "string" || typeof sealed.ciphertext !== "string") return null;
    const deviceKey = await store.getOrCreateDeviceKey(GUEST_DEVICE_KEY);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buffer(fromBase64(sealed.iv)) }, deviceKey, buffer(fromBase64(sealed.ciphertext)));
    const p = JSON.parse(new TextDecoder().decode(plain)) as { phrase?: unknown; at?: unknown };
    if (typeof p.phrase !== "string" || typeof p.at !== "number" || nowSeconds - p.at > PAIRED_TTL_SEC || nowSeconds < p.at - 60) {
      await store.delete(PAIRED_KEY);
      return null;
    }
    return p.phrase;
  } catch {
    return null;
  }
}
export async function forgetPairedPhrase(store: GuestStore): Promise<void> {
  await store.delete(PAIRED_KEY);
}

/**
 * Carrying a guest to BitPortal's new address (2026-12-07; the owner's "bitportal.network is the main one going
 * forward", and the orchestrator's yes to this design). A browser keeps this frame's storage by the top site, so the
 * guest kept under the old portal is not here under the new one. BitLogin's frame under the new site makes a one-time
 * key; the frame under the old site seals the guest's phrase to it; the new one opens it and keeps the guest. BitPortal's
 * pages only carry the public key and the sealed box between them. See docs/site-family.md for the limit.
 */
const CARRY_KEY = "bitlogin:carry-key:v1";
const CARRY_SEALED_AT = "bitlogin:carry-sealed:v1";
/** How long the one-time key may wait to be used, in seconds. */
export const CARRY_TTL_SEC = 600;
/** The least time between two seals of a guest from one browser's old side, in seconds. */
export const CARRY_SEAL_EVERY_SEC = 60;

async function sealHere(store: GuestStore, value: unknown): Promise<string> {
  const deviceKey = await store.getOrCreateDeviceKey!(GUEST_DEVICE_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, deviceKey, new TextEncoder().encode(JSON.stringify(value)));
  return JSON.stringify({ v: 1, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) });
}
async function openHere(store: GuestStore, raw: string | undefined): Promise<unknown> {
  if (!raw || typeof store.getOrCreateDeviceKey !== "function") return null;
  const sealed = JSON.parse(raw) as { v?: unknown; iv?: unknown; ciphertext?: unknown };
  if (sealed.v !== 1 || typeof sealed.iv !== "string" || typeof sealed.ciphertext !== "string") return null;
  const deviceKey = await store.getOrCreateDeviceKey(GUEST_DEVICE_KEY);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buffer(fromBase64(sealed.iv)) }, deviceKey, buffer(fromBase64(sealed.ciphertext)));
  return JSON.parse(new TextDecoder().decode(plain)) as unknown;
}

/** The new side: a one-time key, kept sealed here for ten minutes. Returns its public half. A newer one replaces it. */
export async function keepCarryKey(store: GuestStore, nowSeconds: number): Promise<string> {
  if (typeof store.getOrCreateDeviceKey !== "function") throw new Error("No storage here to keep a guest in.");
  const secret = crypto.getRandomValues(new Uint8Array(32));
  try {
    const hex = Array.from(secret, (b) => b.toString(16).padStart(2, "0")).join("");
    const pubkey = getPublicKeyHex(secret);
    await store.set(CARRY_KEY, await sealHere(store, { key: hex, at: Math.floor(nowSeconds) }));
    return pubkey;
  } finally {
    wipe(secret);
  }
}

/** The new side: the one-time key, taken once. Gone after this call whatever it finds, and null after ten minutes. */
export async function takeCarryKey(store: GuestStore, nowSeconds: number): Promise<Uint8Array | null> {
  try {
    const p = (await openHere(store, await store.get(CARRY_KEY))) as { key?: unknown; at?: unknown } | null;
    if (!p || typeof p.key !== "string" || !/^[0-9a-f]{64}$/u.test(p.key) || typeof p.at !== "number") return null;
    if (nowSeconds - p.at > CARRY_TTL_SEC || nowSeconds < p.at - 60) return null;
    return Uint8Array.from(p.key.match(/.{2}/gu)!, (pair) => Number.parseInt(pair, 16));
  } catch {
    return null;
  } finally {
    await store.delete(CARRY_KEY).catch(() => {});
  }
}

/** The old side: whether a seal may be made now (at most once a minute), and if so, counted. */
export async function takeCarrySeal(store: GuestStore, nowSeconds: number): Promise<boolean> {
  const last = Number(await store.get(CARRY_SEALED_AT).catch(() => undefined));
  if (Number.isFinite(last) && nowSeconds - last < CARRY_SEAL_EVERY_SEC && nowSeconds >= last) return false;
  await store.set(CARRY_SEALED_AT, String(Math.floor(nowSeconds)));
  return true;
}

/**
 * The new side: keep a carried guest's phrase as this family's guest. Never over a guest already kept here: throws,
 * and nothing is written. (Whether an account is signed in here is the caller's to check.) Returns its public key.
 */
export async function keepCarriedGuest(store: GuestStore, familyInput: string, phrase: string, locks: GuestLocks | null = browserLocks()): Promise<string> {
  const family = readFamily(familyInput);
  if (!family || typeof store.getOrCreateDeviceKey !== "function") throw new Error("A guest is kept only for a family.");
  if (await loadGuest(store, family)) throw new Error("A guest is kept here already.");
  // A phrase that isn't one (twelve words with their checksum) is refused before anything is written.
  if (typeof phrase !== "string" || !isValidRecoveryPhrase(phrase)) throw new Error("That isn't a guest's phrase.");
  const key = await fromPhrase(phrase);
  let pubkey: string;
  try {
    pubkey = getPublicKeyHex(key);
  } finally {
    wipe(key);
  }
  const kept = await inGuestTurn(family, locks, TURN_WAIT_MS, (alone) => keepWhereNone(store, family, phrase, alone));
  const same = getPublicKeyHex(kept.key) === pubkey;
  wipe(kept.key);
  if (!same) throw new Error("A guest is kept here already.");
  return pubkey;
}

/** Where a second guest for a family is kept apart, named by its key, so nothing is lost (docs/storage-access.md SA6). */
const APART_PREFIX = "bitlogin:signer-guest-apart:v1:";

/**
 * Keep a guest apart: a family's guest carried from a world's own store into BitLogin's own, where BitLogin's own
 * storage has another guest for that family already. The two are two identities; neither is merged or deleted.
 * Returns its public key.
 */
export async function keepGuestApart(store: GuestStore, familyInput: string, phrase: string): Promise<string> {
  const family = readFamily(familyInput);
  if (!family || typeof store.getOrCreateDeviceKey !== "function") throw new Error("A guest is kept only for a family.");
  if (typeof phrase !== "string" || !isValidRecoveryPhrase(phrase)) throw new Error("That isn't a guest's phrase.");
  const key = await fromPhrase(phrase);
  let pubkey: string;
  try {
    pubkey = getPublicKeyHex(key);
  } finally {
    wipe(key);
  }
  await store.set(`${APART_PREFIX}${family}:${pubkey}`, await sealHere(store, { family, phrase }));
  return pubkey;
}

/**
 * What BitLogin's own storage does with the guest a world's store kept (docs/storage-access.md SA6): keeps it as the
 * family's where there is none ("kept"), or apart where there is another ("apart"). "same" where it is the one kept
 * here already: nothing is written, and the world's store must not let it go, since in a browser that doesn't split
 * storage by site the two stores are one. Null where it could not be kept.
 */
export async function takeLiftedGuest(store: GuestStore, family: string, phrase: string, locks: GuestLocks | null = browserLocks()): Promise<"kept" | "apart" | "same" | null> {
  if (!isValidRecoveryPhrase(phrase)) return null;
  const theirs = await fromPhrase(phrase);
  const name = getPublicKeyHex(theirs);
  wipe(theirs);
  if (!(await loadGuest(store, family)) && (await keepCarriedGuest(store, family, phrase, locks).catch(() => null)) === name) return "kept";
  const mine = await loadGuest(store, family);
  if (!mine) return null;
  const same = getPublicKeyHex(mine.key) === name;
  wipe(mine.key);
  if (same) return "same";
  return (await keepGuestApart(store, family, phrase).catch(() => null)) === name ? "apart" : null;
}

/**
 * BitLogin's own sign-in window, opened by a world whose visitor is its family's guest (2026-12-10, a headset in
 * BitBrowser): a one-time key of the window's own, kept ten minutes, for the world's BitLogin frame to seal the guest's
 * phrase to (guestSeal). The window's storage is not the frame's, so this is how the guest reaches the sign-up there.
 */
const WINDOW_GUEST_KEY = "bitlogin:window-guest-key:v1";
export async function keepWindowGuestKey(store: GuestStore, nowSeconds: number): Promise<string> {
  if (typeof store.getOrCreateDeviceKey !== "function") throw new Error("No storage here to keep a guest in.");
  const secret = crypto.getRandomValues(new Uint8Array(32));
  try {
    const hex = Array.from(secret, (b) => b.toString(16).padStart(2, "0")).join("");
    const pubkey = getPublicKeyHex(secret);
    await store.set(WINDOW_GUEST_KEY, await sealHere(store, { key: hex, at: Math.floor(nowSeconds) }));
    return pubkey;
  } finally {
    wipe(secret);
  }
}
/** The one-time key, taken once: gone after this call whatever it finds, and null after ten minutes. */
export async function takeWindowGuestKey(store: GuestStore, nowSeconds: number): Promise<Uint8Array | null> {
  try {
    const p = (await openHere(store, await store.get(WINDOW_GUEST_KEY))) as { key?: unknown; at?: unknown } | null;
    if (!p || typeof p.key !== "string" || !/^[0-9a-f]{64}$/u.test(p.key) || typeof p.at !== "number") return null;
    if (nowSeconds - p.at > CARRY_TTL_SEC || nowSeconds < p.at - 60) return null;
    return Uint8Array.from(p.key.match(/.{2}/gu)!, (pair) => Number.parseInt(pair, 16));
  } catch {
    return null;
  } finally {
    await store.delete(WINDOW_GUEST_KEY).catch(() => {});
  }
}
