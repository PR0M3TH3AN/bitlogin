import { describe, expect, it } from "vitest";
import { describeItem, fillStandins, SCRIPT_MOST, readItemAsk, readLookBytes, savedFiles, savedUrlFor, standinsFilled, UPLOAD_STANDIN } from "./itemAsk.js";
import { readSignerRequest, SIGNER_PROTOCOL } from "./policy.js";
import vectors from "./item.vectors.json";

const NOW = 1_800_000_000;
const glb = (extra = 0): Uint8Array => {
  const b = new Uint8Array(20 + extra);
  b.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
  return b;
};
const png = (): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const ogg = (): Uint8Array => new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
const hex = async (b: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource))].map((x) => x.toString(16).padStart(2, "0")).join("");
const A = "a".repeat(64);
const mug = { d: "tin-mug", title: "Tin mug", size: [0.1, 0.1, 0.1] };

describe("the item ask (the Forge)", () => {
  it("builds the item with a stand-in for each file given as bytes, and names the files", async () => {
    const model = glb();
    const read = await readItemAsk(mug, { bytes: model }, { bytes: png() }, NOW);
    if ("why" in read) throw new Error(read.why);
    const sha = await hex(model);
    expect(read.event.kind).toBe(37303);
    expect(read.event.tags.find((t) => t[0] === "model")).toEqual(["model", `${UPLOAD_STANDIN}${sha}`, "glb", sha]);
    expect(read.files.map((f) => f.slot)).toEqual(["model", "thumb"]);
    expect(read.files[0]!.type).toBe("model/gltf-binary");
  });
  it("keeps a file given as an address as it is", async () => {
    const read = await readItemAsk(mug, { url: `https://files.example/${A}.glb`, sha256: A }, undefined, NOW);
    if ("why" in read) throw new Error(read.why);
    expect(read.files).toEqual([]);
    expect(read.event.tags.find((t) => t[0] === "model")?.[1]).toBe(`https://files.example/${A}.glb`);
  });
  it("takes a script as one more file, and says it on the page", async () => {
    const script = new TextEncoder().encode("item.on('use', () => item.play('Flare'));");
    const read = await readItemAsk({ ...mug, script: { bytes: script } }, { bytes: glb() }, undefined, NOW);
    if ("why" in read) throw new Error(read.why);
    const sha = await hex(script);
    expect(read.event.tags.find((t) => t[0] === "script")).toEqual(["script", `${UPLOAD_STANDIN}${sha}`, sha]);
    expect(read.files.find((f) => f.slot === "script")).toMatchObject({ type: "text/javascript", sha256: sha });
    const words = describeItem(read.event.tags, read.files);
    expect(words.lines.find((l) => l.startsWith("It has its own script (1 KB). It runs only for whoever carries it, shut away"))).toBeTruthy();
  });
  it("refuses a script longer than a world's box runs (NSWP SCRIPT_LIMITS.bytes, 64 000), measured as the box does", async () => {
    expect(SCRIPT_MOST).toBe(64_000);
    const at = new TextEncoder().encode("x".repeat(SCRIPT_MOST));
    const over = new TextEncoder().encode("x".repeat(SCRIPT_MOST + 1));
    expect("why" in (await readItemAsk({ ...mug, script: { bytes: at } }, { bytes: glb() }, undefined, NOW))).toBe(false);
    expect(await readItemAsk({ ...mug, script: { bytes: over } }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "files" });
    // Its text length, not its bytes: 40 000 two-byte letters are 80 000 bytes and still run.
    expect("why" in (await readItemAsk({ ...mug, script: { bytes: new TextEncoder().encode("é".repeat(40_000)) } }, { bytes: glb() }, undefined, NOW))).toBe(false);
  });
  it("refuses a script that isn't text", async () => {
    expect(await readItemAsk({ ...mug, script: { bytes: new Uint8Array([0x66, 0, 0x6f]) } }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "files" });
    expect(await readItemAsk({ ...mug, script: { bytes: new Uint8Array([0xff, 0xfe, 0x41]) } }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "files" });
  });
  it("signs the vectors' lantern, script and all (NSWP 65320b4)", async () => {
    const lantern = vectors.building.find((c) => c.name === "the_lantern")!;
    const { model, thumb, ...item } = lantern.input as Record<string, unknown>;
    const read = await readItemAsk(item, model, thumb, NOW);
    if ("why" in read) throw new Error(read.why);
    expect(read.files).toEqual([]);
    expect(read.event.tags).toEqual(lantern.expect);
  });
  it("refuses a sale, and a model or picture put inside the item", async () => {
    for (const extra of [{ sale: { price: 10 } }, { model: { bytes: glb() } }, { thumb: {} }]) {
      expect(await readItemAsk({ ...mug, ...extra }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "item" });
    }
  });
  it("refuses bytes that aren't what their place takes, too many, or none", async () => {
    expect(await readItemAsk(mug, { bytes: png() }, undefined, NOW)).toEqual({ why: "files" });
    expect(await readItemAsk(mug, { bytes: glb() }, { bytes: glb() }, NOW)).toEqual({ why: "files" });
    expect(await readItemAsk(mug, { bytes: new Uint8Array(0) }, undefined, NOW)).toEqual({ why: "files" });
    expect(await readItemAsk(mug, { bytes: glb(25 * 1024 * 1024) }, undefined, NOW)).toEqual({ why: "files" });
    expect(await readItemAsk(mug, undefined, undefined, NOW)).toEqual({ why: "files" });
  });
  it("never takes the stand-in's own address from a world", async () => {
    expect(await readItemAsk(mug, { url: `${UPLOAD_STANDIN}${A}`, sha256: A }, undefined, NOW)).toEqual({ why: "files" });
  });
  it("refuses a behaviour or a place NSWP doesn't know, never dropping it", async () => {
    expect(await readItemAsk({ ...mug, behaviors: ["grab"] }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "item" });
    expect(await readItemAsk({ ...mug, fits: ["right-hand"] }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "item" });
  });
  it("refuses a description that doesn't build", async () => {
    expect(await readItemAsk({ ...mug, d: "Not A Name" }, { bytes: glb() }, undefined, NOW)).toEqual({ why: "item" });
  });
  it("saves a sound given as bytes, and the same bytes once", async () => {
    const sound = ogg();
    const read = await readItemAsk({ ...mug, sounds: { use: { bytes: sound, type: "audio/ogg" }, hit: { bytes: sound, type: "audio/ogg" } } }, { bytes: glb() }, undefined, NOW);
    if ("why" in read) throw new Error(read.why);
    expect(read.files.map((f) => f.slot)).toEqual(["model", "sound use"]);
  });
});

describe("filling the stand-ins at the press", () => {
  const built = [["d", "tin-mug"], ["model", `${UPLOAD_STANDIN}${A}`, "glb", A], ["size", "0.1 0.1 0.1"]];
  const saved = `https://blossom.example.net/${A}.glb`;
  it("takes only an address on a server as Files keeps one, that names the same hash", () => {
    expect(savedUrlFor(saved, A)).toBe(true);
    expect(savedUrlFor(`https://blossom.example.net/${A}`, A)).toBe(true);
    expect(savedUrlFor(`https://blossom.example.net/${"b".repeat(64)}`, A)).toBe(false);
    expect(savedUrlFor(`http://blossom.example.net/${A}`, A)).toBe(false);
    // http only on this machine, for a server under test, as Files keeps servers.
    expect(savedUrlFor(`http://127.0.0.1:4100/${A}`, A)).toBe(true);
    expect(savedUrlFor(`http://10.0.0.1/${A}`, A)).toBe(false);
    expect(savedUrlFor(`https://user:pw@blossom.example.net/${A}`, A)).toBe(false);
    expect(savedUrlFor(`https://blossom.example.net/${A}?x=1`, A)).toBe(false);
    expect(savedUrlFor(`${UPLOAD_STANDIN}${A}`, A)).toBe(false);
  });
  it("fills each stand-in, and refuses where one wasn't saved", () => {
    const filled = fillStandins(built, { [A]: saved });
    expect(filled?.[1]).toEqual(["model", saved, "glb", A]);
    expect(fillStandins(built, {})).toBeNull();
  });
  it("passes on only the tags built, with every stand-in filled", () => {
    const filled = fillStandins(built, { [A]: saved })!;
    expect(standinsFilled(built, filled)).toBe(true);
    expect(standinsFilled(built, built)).toBe(false);
    expect(standinsFilled(built, [...filled, ["t", "extra"]])).toBe(false);
    expect(standinsFilled(built, [filled[0], filled[1], ["size", "9 9 9"]])).toBe(false);
    expect(standinsFilled(built, [filled[0], ["model", saved, "vrm", A], filled[2]])).toBe(false);
    expect(savedFiles([{ slot: "model", name: "m", type: "model/gltf-binary", bytes: new Uint8Array(), sha256: A }], built, filled)).toEqual({ model: { url: saved, sha256: A } });
  });
});

describe("a look with its model's bytes", () => {
  it("builds the look with stand-ins for the model and its picture", async () => {
    const model = glb();
    const read = await readLookBytes({ color: "#112233" }, { bytes: model, format: "vrm", height: 1.7, thumb: { bytes: png() } }, NOW);
    if ("why" in read) throw new Error(read.why);
    const sha = await hex(model);
    expect(read.event.tags.find((t) => t[0] === "model")).toEqual(["model", `${UPLOAD_STANDIN}${sha}`, "vrm", sha]);
    expect(read.files.map((f) => f.slot)).toEqual(["model", "thumb"]);
  });
  it("refuses bytes that aren't a model, and a format it doesn't know", async () => {
    expect(await readLookBytes({}, { bytes: png(), format: "glb" }, NOW)).toEqual({ why: "files" });
    expect(await readLookBytes({}, { bytes: glb(), format: "fbx" }, NOW)).toEqual({ why: "model" });
  });
});

describe("the item ask as a site sends it", () => {
  it("reads an item, its bytes apart from the 64 KB its description may take", () => {
    const read = readSignerRequest({ nswp: SIGNER_PROTOCOL, v: 1, t: "item", id: "abc12345", item: mug, model: { bytes: glb(100_000) } });
    expect(read).toMatchObject({ t: "item", id: "abc12345", item: mug });
  });
  it("words an item for the page", () => {
    const words = describeItem([["d", "tin-mug"], ["title", "Tin mug"], ["summary", "Holds tea"], ["size", "0.1 0.1 0.1"], ["behavior", "holdable"], ["fits", "hand-right", "place"]], []);
    expect(words.title).toBe("Tin mug");
    expect(words.lines).toContain(`"Holds tea"`);
    expect(words.lines).toContain("It goes: in the right hand, placed in a room.");
  });
});
