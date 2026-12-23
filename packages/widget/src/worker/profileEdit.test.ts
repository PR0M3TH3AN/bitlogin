import { expect, it } from "vitest";
import { editedProfile, publicFields } from "./profileEdit.js";
import type { NostrEvent } from "@bitlogin/core/nostr";

const data = { name: "Alice", picture: "https://img.example/avatar", lud16: "a@example.test",
  nip05: "alice@example.test", extra: { nested: [1, false] } };
const current = { id:"old", kind:0, created_at:10, pubkey:"me", sig:"", tags:[["client","local"]], content:JSON.stringify(data) } as NostrEvent;

it("only changes reviewed public fields and preserves protected metadata and tags", () => {
  const draft = publicFields("me",current);
  Object.assign(draft.fields,{name:"Public", display_name:"Alice Example", about:"Hi", lud16:"changed", extra:null});
  const event = editedProfile("me",current,draft,11);
  expect(JSON.parse(event.content)).toEqual({...data,name:"Public",display_name:"Alice Example",about:"Hi"});
  expect(event.tags).toEqual(current.tags);
  expect(event.created_at).toBe(11);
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
