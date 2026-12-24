import { expect, it } from "vitest";
import { editedProfile, publicFields } from "./profileEdit.js";
import type { NostrEvent } from "@bitlogin/core/nostr";

const data = { name: "Alice", picture: "https://img.example/avatar", lud16: "a@example.test",
  nip05: "alice@example.test", extra: { nested: [1, false] } };
const current = { id:"old", kind:0, created_at:10, pubkey:"me", sig:"", tags:[["client","local"]], content:JSON.stringify(data) } as NostrEvent;

it("only changes reviewed public fields and preserves protected metadata and tags", () => {
  const draft = publicFields("me",current);
  Object.assign(draft.fields,{name:"Public", display_name:"Alice Example", about:"Hi", extra:null});
  const event = editedProfile("me",current,draft,11);
  expect(JSON.parse(event.content)).toEqual({...data,name:"Public",display_name:"Alice Example",about:"Hi"});
  expect(event.tags).toEqual(current.tags);
  expect(event.created_at).toBe(11);
});
// Changeable here since 2026-12-24 (the orchestrator, for tips): until then the address was one of the protected fields.
it("changes where tips go only to an address, takes the older kind out with it, and leaves both alone otherwise", () => {
  const event = { ...current, content: JSON.stringify({ ...data, lud06: "lnurl1old" }) } as NostrEvent;
  const written = (lud16: string, over: Record<string, unknown> = {}) => JSON.parse(editedProfile("me", event, { ...publicFields("me", event), fields: { ...publicFields("me", event).fields, lud16, ...over } }, 11).content);
  expect(publicFields("me", event)).toMatchObject({ older: true, fields: { lud16: "a@example.test" } });
  expect(publicFields("me", current).older).toBeUndefined();
  expect(written("me@wallet.example")).toEqual({ ...data, lud16: "me@wallet.example" });
  expect("lud16" in written("")).toBe(false);
  expect(written("a@example.test", { about: "Hi" })).toEqual({ ...data, lud06: "lnurl1old", about: "Hi" });
  for (const bad of ["changed", "Me@Wallet.example", " me@wallet.example", "me@127.0.0.1:3000", "lnurl1abc", "https://wallet.example/me"]) expect(() => written(bad)).toThrow();
  // A page from before the field was there sends none, and one an app wrote as something else than text stands.
  const { lud16: _gone, ...before } = publicFields("me", event).fields;
  expect(JSON.parse(editedProfile("me", event, { pubkey: "me", revision: "old", fields: { ...before, about: "Hi" } as never }, 11).content)).toMatchObject({ lud16: "a@example.test", lud06: "lnurl1old" });
  const odd = { ...current, content: JSON.stringify({ ...data, lud16: 42 }) } as NostrEvent;
  const draft = publicFields("me", odd);
  expect(draft.fields.lud16).toBe("");
  draft.fields.about = "Hi";
  expect(JSON.parse(editedProfile("me", odd, draft, 11).content).lud16).toBe(42);
});
it("rejects stale revisions, changed accounts, malformed records and clock conflicts", () => {
  const draft=publicFields("me",current);
  draft.fields.about="Hello";
  expect(()=>editedProfile("me",{...current,id:"new"},draft,11)).toThrow();
  expect(()=>editedProfile("other",current,draft,11)).toThrow();
  expect(()=>editedProfile("me",current,draft,10)).toThrow();
  expect(()=>editedProfile("me",undefined,draft,11)).toThrow();
  for(const content of ["[]","null","broken",'{"name":42}']) expect(()=>publicFields("me",{...current,content})).toThrow();
});
it("creates an initial profile explicitly and refuses hidden or silently truncated changes", () => {
  const draft=publicFields("me",undefined);
  for (const name of ["","a\u202eb"," spaced ","a".repeat(49)]) {
    draft.fields.name=name;
    expect(()=>editedProfile("me",undefined,draft,11)).toThrow();
  }
  draft.fields.name="Creator";
  expect(JSON.parse(editedProfile("me",undefined,draft,11).content)).toEqual({name:"Creator"});
});
it("never writes a name cut for showing: a longer one stays whole when something else is changed", () => {
  const long = "Ada Lovelace, Countess and Keeper of the Lamps of the Northern Lights";
  const event = { ...current, content: JSON.stringify({ ...data, name: long, display_name: long }) } as NostrEvent;
  const draft = publicFields("me", event);
  expect(draft.fields.name).toBe(long);
  draft.fields.about = "Hi";
  expect(JSON.parse(editedProfile("me", event, draft, 11).content)).toMatchObject({ name: long, display_name: long, about: "Hi" });
});
