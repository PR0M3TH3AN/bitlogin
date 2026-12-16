/**
 * A family of sites (docs/site-family.md): every site under one registrable
 * domain, over https, written `https://*.bitblocks.network`. One Allow can
 * cover a family; what it may do is less than a site's own grant (SF5).
 *
 * This file holds the parts that need no Public Suffix List: reading a family
 * as it is kept or sent, and whether a site is in one. Which family a site
 * belongs to is publicSuffix.ts's question, asked only where a family is
 * offered and accepted (the sign-in window and the embedded signer).
 */
import { isPublicRelayHost } from "./takeBack.js";

export const FAMILY_PREFIX = "https://*.";

/**
 * Families BitLogin knows, by domain. Until 2026-12-04 a grant for one was
 * kept thirty days and for any other family seven; now none has an end. It
 * still decides where a family is offered at a first sign-in (SF4a), and guest
 * accounts. Any domain may be a family (SF9.1). An entry here assumes
 * every name under the domain is run by the same owner (SF9.3); if a world
 * run by someone else is ever hosted under one, its entry is reviewed in the
 * same release. Changed only by a reviewed release.
 */
export const KNOWN_FAMILIES: readonly string[] = [
  "bitblocks.network",
  // BitPortal's worlds' new home (the owner, 2026-12-04/05): <world>.bitportal.network, run by the same owner.
  "bitportal.network"
];

/** A family as it may be kept or sent: exactly `https://*.` and a public name in lower case. "" for anything else. */
export function readFamily(input: unknown): string {
  if (typeof input !== "string" || input.length > 260 || !input.startsWith(FAMILY_PREFIX)) return "";
  const domain = input.slice(FAMILY_PREFIX.length);
  if (domain !== domain.toLowerCase() || domain.endsWith(".") || !isPublicRelayHost(domain)) return "";
  return input;
}

/** The domain a family is of, or "". */
export const familyDomain = (family: string): string => (readFamily(family) ? family.slice(FAMILY_PREFIX.length) : "");

/** Whether a site (an exact origin) is in a family: https, no port of its own, and its name is the domain or ends with "." and the domain. */
export function inFamily(site: unknown, family: string): boolean {
  const domain = familyDomain(family);
  if (!domain || typeof site !== "string") return false;
  try {
    const u = new URL(site);
    // A public name: so never a family's own spelling ("*" is no label), an IP, or a private name.
    if (u.protocol !== "https:" || u.port || u.origin !== site || !isPublicRelayHost(u.hostname)) return false;
    return u.hostname === domain || u.hostname.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

export const knownFamily = (family: string): boolean => KNOWN_FAMILIES.includes(familyDomain(family));

/**
 * The families whose worlds may be told `allowInVr` (docs/vr-way.md, "Allow in VR"; the orchestrator, 2026-12-09):
 * only worlds whose code is ours. In VR the world's own page draws BitLogin's Allow card and delivers the press, so a
 * page that skipped the kit could press Allow itself. Both are the owner's own domains (bitportal.network is the
 * planned home of all his worlds, his word 2026-12-05). Kept apart from KNOWN_FAMILIES on purpose: a family known for
 * one Allow is not by that a family whose page may answer the Allow. Every other site's Allow goes to the window.
 */
export const ALLOW_IN_VR_FAMILIES: readonly string[] = ["bitblocks.network", "bitportal.network"];

/**
 * The families whose own applications get "signed in means signed in" with their set (docs/no-allow.md NA9; the
 * orchestrator for the owner, 2026-12-16): BitBlocks' own apps, BitRelay first. A signed-in visitor holds such an app's
 * declared set with no Allow; only NIP-60 money records ask, each time they are opened, and deletions ask as `propose`
 * always does. Every other application keeps its one Allow. Changed only by a reviewed release.
 */
export const NO_ALLOW_APP_FAMILIES: readonly string[] = ["bitblocks.network"];
/** Whether a site (an exact origin) is one of those families' own: https, a public name in the family. */
export const noAllowApp = (site: unknown): boolean => NO_ALLOW_APP_FAMILIES.some((domain) => inFamily(site, `${FAMILY_PREFIX}${domain}`));
export const allowsInVr = (family: unknown): boolean => typeof family === "string" && ALLOW_IN_VR_FAMILIES.includes(familyDomain(family));
