import { cleanName } from "../embedded/policy.js";
import { cleanAbout, PROFILE_LIMITS } from "../embedded/profile.js";
import { cleanLightningAddress } from "../pay/lightning.js";
import type { NostrEvent } from "@bitlogin/core/nostr";

export type PublicFields = { name: string; display_name: string; about: string; /** Where tips to this person go (LUD-16). */ lud16: string };
export type ProfileDraft = { pubkey: string; revision: string; fields: PublicFields; /** The profile also names an older kind of payment address (LUD-06), which goes once the address is changed. */ older?: true };

function metadata(event: NostrEvent | undefined): Record<string, unknown> {
  if (!event) return {};
  if (event.content.length > PROFILE_LIMITS.contentChars) throw Error("Profile too large.");
  const value: unknown = JSON.parse(event.content);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Cannot read this profile.");
  return value as Record<string, unknown>;
}

export function publicFields(pubkey: string, current?: NostrEvent): ProfileDraft {
  const data = metadata(current);
  const read = (key: string): string => {
    const v = data[key];
    if (v === undefined) return "";
    if (typeof v !== "string") throw Error("Unexpected profile field.");
    return v;
  };
  return { pubkey, revision: current?.id ?? "", fields: {
    name: read("name"), display_name: read("display_name"), about: read("about"),
    // Written by any app, in any shape: one that isn't text is shown as none, and stays until it is changed.
    lud16: typeof data.lud16 === "string" ? data.lud16 : ""
  }, ...(data.lud06 ? { older: true as const } : {}) };
}

// Always rebuild from verified metadata. The caller cannot supply tags or a replacement document. The address for tips
// can be changed here since 2026-12-24, and only here: by the person, in a full session on BitLogin's own page.
// `local` is a local copy, whose stand-in address has a port.
export function editedProfile(pubkey: string, current: NostrEvent | undefined, draft: ProfileDraft, now: number, local = false) {
  if (draft.pubkey !== pubkey || draft.revision !== (current?.id ?? "") || (current && current.created_at >= now))
    throw Error("Your profile changed. Reload it before editing.");
  const data = metadata(current);
  const before = publicFields(pubkey,current).fields;
  let changed = false;
  for (const key of ["name","display_name","about"] as const) {
    const value = draft.fields[key];
    if (value === before[key]) continue;
    if (typeof value !== "string" || value !== (key === "about" ? cleanAbout(value) : cleanName(value)))
      throw Error("Use a single line without hidden characters or extra spaces.");
    if (value) data[key] = value;
    else delete data[key];
    changed = true;
  }
  const address = draft.fields.lud16;
  // Left out: a page from before the field was there, which changes nothing of it.
  if (address !== undefined && address !== before.lud16) {
    if (address !== "" && address !== cleanLightningAddress(address, { local })) throw Error("That is not a Lightning address.");
    if (address) data.lud16 = address;
    else delete data.lud16;
    // Some apps pay the older kind first: left standing, tips would still go to the old place.
    delete data.lud06;
    changed = true;
  }
  if (!changed || !cleanName(data.name)) throw Error("Enter a public name and change at least one field.");
  const content = JSON.stringify(data);
  if (content.length > PROFILE_LIMITS.contentChars) throw Error("Profile too large.");
  return { kind: 0, created_at: now, content, tags: current?.tags ?? [] };
}
