import { cleanName } from "../embedded/policy.js";
import { cleanAbout, PROFILE_LIMITS } from "../embedded/profile.js";
import type { NostrEvent } from "@bitlogin/core/nostr";

export type PublicFields = { name: string; display_name: string; about: string };
export type ProfileDraft = { pubkey: string; revision: string; fields: PublicFields };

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
    name: read("name"), display_name: read("display_name"), about: read("about")
  }};
}

// Always rebuild from verified metadata. The caller cannot supply tags, payment addresses or a replacement document.
export function editedProfile(pubkey: string, current: NostrEvent | undefined, draft: ProfileDraft, now: number) {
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
  if (!changed || !cleanName(data.name)) throw Error("Enter a public name and change at least one field.");
  const content = JSON.stringify(data);
  if (content.length > PROFILE_LIMITS.contentChars) throw Error("Profile too large.");
  return { kind: 0, created_at: now, content, tags: current?.tags ?? [] };
}
