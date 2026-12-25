/**
 * Signer hand-off (docs/sign-in-window.md): moving the everyday key from one
 * BitLogin crypto worker to another on the SAME origin, without it ever
 * being in a page's own memory.
 *
 * Why it exists: a browser walls off a site's storage when that site is
 * embedded in another. A signer embedded in someone else's page therefore
 * starts with nothing, however signed in the user is at the origin itself.
 * A window of the origin (which has the session) hands the embedded frame
 * (which has not) the one thing it needs to sign.
 *
 * What moves is the everyday private key and nothing else: no vault root, no
 * capsule events, no recovery material. The receiving worker holds it as a
 * signer-only session, in memory, and never caches it (cryptoWorker.ts).
 *
 * It is sealed with NIP-44 between two throwaway keys, one made in each
 * worker. The pages in between carry a public key one way and ciphertext
 * the other. This is not what makes the hand-off safe against the embedding
 * page: that is the browser delivering the message only to a frame of this
 * origin, which is the caller's job to arrange. It is what keeps the key out
 * of the DOM thread on both sides (spec §22.4).
 */
import { NostrSigner } from "@bitlogin/core/account";
import { getPublicKeyHex } from "@bitlogin/core/crypto";
import { mayHold, readPermissions, type AppPermissions } from "../embedded/permissions.js";
import { readProfile, type Profile } from "../embedded/profile.js";
import { cleanRelays } from "../embedded/takeBack.js";
import { inFamily, knownFamily, readFamily } from "../embedded/family.js";
import { grantSite } from "./signerGrant.js";
import { cleanMore, type WorldMore } from "../embedded/follows.js";
import { checkDeviceGrant } from "../embedded/deviceGrant.js";
import { vrAllowedFor } from "../embedded/vrWay.js";
import type { NostrEvent } from "@bitlogin/core/nostr";

/**
 * What an application was approved for (docs/sign-in-window.md §SW9): the
 * site, and the permission set the user saw in the window. It travels inside
 * the seal, from one of BitLogin's workers to the other, so nothing between
 * them can widen it.
 */
export interface HandoffApp {
  site: string;
  permissions: AppPermissions;
}

export const HANDOFF_PURPOSE = "bitlogin:signer-handoff:v1";

/**
 * Everything a session that arrived by a hand-off may be asked. Not on the
 * list, and so refused: reading anything encrypted, exporting the key, the
 * vault, changing the account, and handing the key on again.
 */
/**
 * Way 2: what a headset holding its own key may ask, and nothing more. Passes (signed by its key, the account's grant
 * beside them), and keeping and checking its grant. Never a raw signature, a note, a save, a message or anything of the
 * wallet: those are the phone's ("Do this from your phone").
 */
export const DEVICE_ACTIONS: ReadonlySet<string> = new Set(["configure", "getPublicKey", "getSessionStatus", "logout", "handoffBegin", "handoffAccept", "roomPass", "signerCheck", "signerForget", "signerKeep", "signerRestore", "signerCount"]);

/**
 * VR way: what a signer frame may also ask where the person chose it at the pairing. The wallet's own records and the
 * files' (read and kept, as BitLogin's pages do), the read of their pay limit, and what buying takes. Never the
 * wallet's or the files' settings, the pay limit's, nor anything of the account: those stay on BitLogin's page.
 */
/**
 * Buying in VR: the listing and its seller's name read, the buyer's permission note for a selling service BitLogin
 * knows, the receipts read and kept, a purchase begun remembered, and what it delivers opened.
 */
export const VR_BUY_ACTIONS = ["payListing", "payProfile", "unlockAuth", "receiptsLoad", "receiptsKeep", "paySettingsSave", "nip44Decrypt"] as const;
/**
 * A note a world proposes, and a world owner's lists, put to the person in VR (the owner's "Yes to both"): their
 * profile as it is now read, for what would change; and their list for a world found and signed, built in the worker
 * from the world, which list, and who is on it. A profile or a relay list is signed by `signEvent`, held there to
 * the floors in embedded/vrPost.ts (`vrProposeCheck` says beforehand whether it would be). A deletion is signed only
 * by `vrDelete`, which fetches and checks every note it names.
 */
export const VR_POST_ACTIONS = ["profileContent", "guestListFind", "guestListSign", "vrProposeCheck", "vrDelete"] as const;
export const VR_ACTIONS: ReadonlySet<string> = new Set(["ecashLoad", "ecashPeek", "ecashRoll", "ecashBegun", "ecashFunding", "driveLoad", "drivePeek", "driveSave", "blossomAuth", "blossomServers", "paySettingsLoad", "vrOff", "vrNotice", ...VR_BUY_ACTIONS, ...VR_POST_ACTIONS]);

/**
 * Of those, the two a VR session may ask only narrowly (cryptoWorker.ts holds them to this): the pay settings are
 * written only to remember a purchase begun, what was tried and paid of it, or let one go, never the limit; and a sealed message is opened only from a
 * selling service BitLogin knows, which is what a purchase delivers.
 */
export function vrNarrow(action: string, payload: unknown, knownService: (pubkey: string) => boolean): boolean {
  const p = (payload ?? {}) as Record<string, unknown>;
  if (action === "paySettingsSave") return !("limitSats" in p) && ["addOrder", "removeOrder", "paidPart", "triedPart"].filter((change) => change in p).length === 1;
  if (action === "nip44Decrypt") return typeof p.peerPublicKey === "string" && knownService(p.peerPublicKey);
  return true;
}

export const SIGNER_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "configure",
  "getPublicKey",
  "signEvent",
  "getSessionStatus",
  "logout",
  "handoffBegin",
  "handoffAccept",
  // A headset signed in from a phone (docs/pair-a-headset.md): begun, heard and cancelled in its signer frame, which
  // may be a guest's. What arrives is opened as a hand-off is.
  "pairBegin",
  "pairPoll",
  "pairCancel",
  // A guest's phrase sealed to the phone that will secure it ("Create an account using Phone"): only a guest's
  // session, only for its own family's guest, and the page that asks never reads it.
  "guestSeal",
  // The receipts BitLogin's page handed this site's signer, kept beside its grant (docs/paying.md; owner, 2026-11-21).
  "signerHold",
  "signerHeld",
  // What an approved application may ask beyond signing (§SW9.5). Each is refused unless the session carries a
  // permission set, and then held to it (cryptoWorker.ts).
  "appEncrypt",
  "appDecrypt",
  "appDecryptEvent",
  // Whether a note a site wants put to the person has a sealed text in it (worker/sealedText.ts). Signs nothing.
  "sealedInside",
  // A room pass for the site the hand-off was sealed for, built whole in the worker (§SW16).
  "roomPass",
  // What a world keeps for its visitor (NSWP-12): written, found and opened for the site the session serves.
  "worldSave",
  // One of those, or another record signed for the site a moment ago, sent to BitRelay alone, signed in there as the
  // person (worldSends.ts). The world gets no sign-in.
  "relayPublish",
  "worldFind",
  "worldOpen",
  // One person followed or unfollowed, for a world the user let do that (NSWP-14; embedded/follows.ts).
  "worldFollow",
  // One thing a world offers, put in its visitor's bag (embedded/bag.ts).
  "worldBagAdd",
  // A score on one of a world's boards, built whole in the worker (embedded/scores.ts).
  "worldScore",
  // An achievement held in a world, built whole in the worker (embedded/achievements.ts).
  "worldAchieve",
  // Private messages sealed and opened, and where they reach the user, for a world let do that (embedded/messages.ts).
  "worldSeal",
  "worldUnwrap",
  "worldReach",
  // A relay that asked Messages to sign in (docs/message-relay-sign-in.md): built whole, for a world let do messages.
  "messagesAuth",
  // Your sessions relay (docs/sessions-relay.md): only for a world at the relay's own address, which the worker checks
  // against the setting kept with the account; a message only to a session heard, and only those opened.
  "sessionsAuth",
  "sessionsSeal",
  "sessionsOpen",
  // A comment straight to the person's own agents (embedded/agents.ts): only at the yes kept with the account for this
  // very address, which a signer reads and can never give. The worker seals and sends it; the verb is fixed there.
  "agentsSessions",
  "agentsComment",
  "agentsComments",
  "agentsAllowed",
  // The site's own worlds in the person's files (docs/own-files.md): one exact address, at a yes kept with the account,
  // and only the files it made. The key of a file, its server and its folder never leave the worker.
  "ownAllowed",
  "ownPut",
  "ownWorlds",
  "ownVersions",
  "ownGet",
  "ownName",
  "ownRemove",
  // Asking the user's relays whether this site was taken back (docs/take-back.md). It reads one record and the
  // user's relay list, and can only end the grant or leave it be.
  "signerCheck",
  // Listening, while its page is visible, for a take-back made elsewhere (2026-12-04): its own grant's relays only.
  "signerWatch",
  // Carrying a guest from BitPortal's old address to its new one (embedded/carry.ts), between BitLogin's own frames.
  "carryReady",
  "carrySeal",
  "carryOpen",
  // Remembering a site, so the user is not asked on every page load (signerGrant.ts).
  "signerKeep",
  "signerRestore",
  // Allow in VR (docs/vr-way.md): held whole in the worker: a family whose code is ours, and either the pairing's own
  // grant with the VR way chosen, or the family's own guest. Not on VR_ACTIONS, as a guest has no VR way.
  "vrAllowMore",
  "vrAllowApp",
  "signerCount",
  "signerForget",
  // A yes or no about its own site, for BitLogin's window: signed out here by the person's own press, or not.
  "signedOutOf",
  // "Don't ask again in this world" (docs/no-allow.md NA2), for the world's own site and account only.
  "noAskSet"
]);

export interface SealedHandoff {
  /** The throwaway public key the sending worker sealed with. */
  senderPublicKey: string;
  /** NIP-44 ciphertext. */
  payload: string;
}

const HEX64 = /^[0-9a-f]{64}$/;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
}

/** Seal the everyday key to the receiving worker's throwaway key. */
/** A device id: 16 random bytes, in hex. */
const DEVICE = /^[0-9a-f]{32}$/u;

export function sealHandoff(
  everydayPrivateKey: Uint8Array,
  recipientPublicKey: string,
  senderPrivateKey: Uint8Array,
  app?: { site: unknown; permissions: unknown },
  /** The site the hand-off is for, as the window was told by the signer, and the person's own profile. */
  also: { site?: unknown; profile?: unknown; /** The user ticked "remember" in the window. */ remember?: unknown; /** The lock is on: nothing is kept for any site. */ visitOnly?: boolean; /** When Allow was pressed, in seconds, by the sealing worker's clock. */ at?: number; /** The user's own write relays (NIP-65). */ relays?: unknown; /** The user allowed every site of this family (docs/site-family.md). */ family?: unknown; /** What the user let this world do beyond a note and a reaction, by name. */ more?: unknown; /** A device signed in from a phone (docs/pair-a-headset.md): a random id, so it can be signed out alone. */ device?: unknown; /** Way 2: the key handed over is the headset's own, D, and this is the account's grant for it (kind 27305). */ deviceGrant?: unknown; /** VR way: the person chose, at the pairing, to have their wallet and files drawn in VR here. */ vr?: unknown; /** With VR way, for a family: the set the application at this site was allowed in the same press. Kept as a grant of its own, never in this session. */ beside?: unknown } = {}
): SealedHandoff {
  if (!HEX64.test(recipientPublicKey)) throw new Error("The hand-off has no usable recipient key.");
  if (everydayPrivateKey.length !== 32) throw new Error("No identity is unlocked in this session.");
  // An application's set is read again here, in the worker that holds the key: what is sealed is what
  // readPermissions made of it, never what a page passed in.
  let sealedApp: HandoffApp | null = null;
  if (app !== undefined) {
    const site = grantSite(app.site);
    const permissions = readPermissions(app.permissions);
    if (!site || !permissions || !mayHold(site, permissions)) throw new Error("That is not a permission set an application may be given.");
    sealedApp = { site, permissions };
  }
  // The site a plain hand-off is for is sealed too, so the worker that opens it knows which site it serves.
  const forSite = also.site === undefined ? "" : grantSite(also.site);
  if (also.site !== undefined && (!forSite || (sealedApp && sealedApp.site !== forSite))) throw new Error("The hand-off names no usable site.");
  const profile = readProfile(also.profile);
  // Remembered across page loads (§SW11) only where the user left "remember" ticked in the window, and never
  // while the lock is on. How long is decided where it is kept, from the site's address (signerGrant.ts).
  const remember = !!forSite && also.visitOnly !== true && also.remember === true;
  // A family is for a site, remembered, and in that family; for an application too where the family is one BitLogin
  // knows (docs/site-family.md SF5a), carried beside its own set, which stays its own. Anything else is refused whole,
  // never sealed as the narrower "this site only": the user chose the family, and would not get what they chose.
  const family = also.family === undefined ? "" : readFamily(also.family);
  if (also.family !== undefined && (!family || (sealedApp && !knownFamily(family)) || !remember || !inFamily(forSite, family))) throw new Error("That is not a family this site may be allowed as.");
  // More than a note and a reaction is for one world, by its own address: never for an application (held to its
  // set), and never for a family (sites the user has not seen). Refused whole, never sealed as less.
  const more = cleanMore(also.more);
  if (also.more !== undefined && (more.length === 0 || !forSite || sealedApp || family)) throw new Error("That is not something this site may be let do.");
  // VR way: only with the account's own key (never a device key), never for an application, and only for a family
  // or a site BitLogin knows. Refused whole, never sealed as less.
  if (also.vr !== undefined && (also.vr !== true || also.deviceGrant !== undefined || sealedApp || !forSite || !vrAllowedFor(forSite, family || undefined))) throw new Error("VR way isn't offered for this.");
  // The application's set allowed in the same press as VR way (docs/vr-way.md): never this session's own, but a grant
  // the receiving worker keeps beside the family's. Only with VR way, for a family that is kept, and read again here.
  const beside = also.beside === undefined ? null : readPermissions(also.beside);
  if (also.beside !== undefined && (!beside || also.vr !== true || !family || !mayHold(forSite, beside))) throw new Error("That is not a permission set an application may be given.");
  // Way 2: the key is the headset's own, and the grant must be for it and for this site, or nothing is sealed.
  if (also.deviceGrant !== undefined && !checkDeviceGrant(also.deviceGrant, { device: getPublicKeyHex(everydayPrivateKey), site: forSite, now: Date.now() / 1000 }).ok) throw new Error("That device grant isn't for this key and this site.");
  // A signer wipes the key it was given when it is destroyed. It is given a copy: the caller's is the caller's to wipe.
  const sender = new NostrSigner(senderPrivateKey.slice());
  try {
    const plaintext = JSON.stringify({ v: 1, purpose: HANDOFF_PURPOSE, key: toHex(everydayPrivateKey), ...(sealedApp ? { app: sealedApp } : {}), ...(forSite ? { site: forSite } : {}), ...(profile ? { profile } : {}), ...(remember ? { remember: true } : {}), ...(typeof also.at === "number" && Number.isFinite(also.at) ? { at: Math.floor(also.at) } : {}), ...(cleanRelays(also.relays).length ? { relays: cleanRelays(also.relays) } : {}), ...(family ? { family } : {}), ...(more.length ? { more } : {}), ...(typeof also.device === "string" && DEVICE.test(also.device) ? { device: also.device } : {}), ...(also.deviceGrant !== undefined ? { deviceGrant: also.deviceGrant } : {}), ...(also.vr === true ? { vr: true } : {}), ...(beside ? { beside } : {}) });
    return { senderPublicKey: sender.getPublicKey(), payload: sender.nip44Encrypt(recipientPublicKey, plaintext) };
  } finally {
    sender.destroy();
  }
}

/**
 * Open a sealed hand-off with the receiving worker's throwaway key. Returns
 * the everyday private key. Throws on anything that is not exactly a v1
 * hand-off carrying a usable key: there is no partial acceptance.
 */
export function openHandoff(sealed: SealedHandoff, recipientPrivateKey: Uint8Array): Uint8Array {
  return openAppHandoff(sealed, recipientPrivateKey).key;
}

/**
 * The same, with what the hand-off says an application was approved for.
 * `app` is null for a hand-off that carries none: the session it makes can
 * sign a note and a reaction and nothing else. A hand-off that carries a set
 * which does not read as one is refused whole.
 */
export function openAppHandoff(
  sealed: SealedHandoff,
  recipientPrivateKey: Uint8Array
): { key: Uint8Array; app: HandoffApp | null; /** The site it was sealed for, or null where it names none. */ site: string | null; profile: Profile | null; /** Whether it may be kept across page loads. */ remember: boolean; /** When it was allowed, in seconds, or null where it does not say. */ at: number | null; /** The user's own write relays, cleaned. */ relays: string[]; /** The family of sites it is kept for, or null for this site alone. */ family: string | null; /** What this world was let do beyond a note and a reaction. */ more: WorldMore[]; /** The device it signs in, where a phone paired one. */ device?: string; /** Way 2: the account's grant for the key handed over, which is the headset's own. */ deviceGrant?: NostrEvent; /** VR way, chosen at the pairing. */ vr?: true; /** The set an application at this site was allowed beside it: for a grant of its own, never this session's. */ beside?: AppPermissions } {
  if (!sealed || !HEX64.test(sealed.senderPublicKey) || typeof sealed.payload !== "string") {
    throw new Error("That is not a signer hand-off.");
  }
  const recipient = new NostrSigner(recipientPrivateKey.slice());
  let plaintext: string;
  try {
    plaintext = recipient.nip44Decrypt(sealed.senderPublicKey, sealed.payload);
  } catch {
    throw new Error("The hand-off could not be opened.");
  } finally {
    recipient.destroy();
  }
  let parsed: { v?: unknown; purpose?: unknown; key?: unknown; app?: unknown; site?: unknown; profile?: unknown; remember?: unknown; at?: unknown; relays?: unknown; family?: unknown; more?: unknown; device?: unknown; deviceGrant?: unknown; vr?: unknown; beside?: unknown };
  try {
    parsed = JSON.parse(plaintext) as typeof parsed;
  } catch {
    throw new Error("The hand-off could not be read.");
  }
  if (parsed.v !== 1 || parsed.purpose !== HANDOFF_PURPOSE || typeof parsed.key !== "string" || !HEX64.test(parsed.key)) {
    throw new Error("That is not a signer hand-off.");
  }
  const key = fromHex(parsed.key);
  try {
    // A key that is not a valid scalar has no public key: refuse it here, not at the first signature.
    getPublicKeyHex(key);
  } catch {
    key.fill(0);
    throw new Error("The hand-off carried an unusable key.");
  }
  // A site that does not read as one is refused whole, like a set that does not.
  const named = parsed.site === undefined ? null : grantSite(parsed.site);
  if (named === "") {
    key.fill(0);
    throw new Error("The hand-off names no usable site.");
  }
  const profile = readProfile(parsed.profile);
  const remember = parsed.remember === true && !!named;
  const at = typeof parsed.at === "number" && Number.isFinite(parsed.at) && parsed.at > 0 ? Math.floor(parsed.at) : null;
  const relays = cleanRelays(parsed.relays);
  // A family that does not read as one, is not remembered, is for an application, or does not hold the site: refused whole.
  const family = parsed.family === undefined ? null : readFamily(parsed.family);
  if (family === "" || (family && ((parsed.app !== undefined && !knownFamily(family)) || !remember || !inFamily(named, family)))) {
    key.fill(0);
    throw new Error("The hand-off names a family it cannot be kept for.");
  }
  // More than a note and a reaction: for one world, named, and never with a family or an application.
  const more = cleanMore(parsed.more);
  if (parsed.more !== undefined && (more.length === 0 || !named || family || parsed.app !== undefined)) {
    key.fill(0);
    throw new Error("The hand-off carries something this site may not be let do.");
  }
  const device: { device?: string; deviceGrant?: NostrEvent; vr?: true; beside?: AppPermissions } = typeof parsed.device === "string" && DEVICE.test(parsed.device) ? { device: parsed.device } : {};
  // Way 2: a grant that isn't for this key and this site is refused whole, the key with it.
  if (parsed.deviceGrant !== undefined) {
    // Not for an application, and for exactly what the hand-off is kept as: its family where it has one, else its site.
    const checked = named ? checkDeviceGrant(parsed.deviceGrant, { device: getPublicKeyHex(key), site: named, now: Date.now() / 1000 }) : null;
    if (!checked?.ok || parsed.app !== undefined || checked.origin !== (family || named)) {
      key.fill(0);
      throw new Error("The hand-off's device grant isn't for this key and this site.");
    }
    device.deviceGrant = parsed.deviceGrant as NostrEvent;
  }
  // VR way: as it was sealed, or refused whole.
  if (parsed.vr !== undefined) {
    if (parsed.vr !== true || parsed.deviceGrant !== undefined || parsed.app !== undefined || !named || !vrAllowedFor(named, family || undefined)) {
      key.fill(0);
      throw new Error("The hand-off asks for VR way where it isn't offered.");
    }
    device.vr = true;
  }
  // The set kept beside it: only with VR way and a family, and one this site may hold, or refused whole.
  if (parsed.beside !== undefined) {
    const beside = readPermissions(parsed.beside);
    if (!beside || !device.vr || !named || !family || !mayHold(named, beside)) {
      key.fill(0);
      throw new Error("The hand-off carried a permission set that cannot be read.");
    }
    device.beside = beside;
  }
  if (parsed.app === undefined) return { key, app: null, site: named, profile, remember, at, relays, family, more, ...device };
  const a = parsed.app as { site?: unknown; permissions?: unknown } | null;
  const site = a && typeof a === "object" ? grantSite(a.site) : "";
  const permissions = a && typeof a === "object" ? readPermissions(a.permissions) : null;
  if (!site || !permissions || !mayHold(site, permissions) || (named && named !== site)) {
    key.fill(0);
    throw new Error("The hand-off carried a permission set that cannot be read.");
  }
  return { key, app: { site, permissions }, site, profile, remember, at, relays, family, more: [], ...device };
}
