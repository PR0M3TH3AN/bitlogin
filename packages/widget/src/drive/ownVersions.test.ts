import { describe, expect, it } from "vitest";
import { cleanOwn, judge, makeRoom, mayDelete, newestOf, OWN_LIMITS, OWN_TYPE, ownFiles, versionsOf, type OwnFile, type OwnMark } from "./ownVersions.js";
import { cleanFolder, createDrive, ROOT, type DriveFile, type DriveFolder } from "./tree.js";

const SITE = "https://forge.bitblocks.network";
const WORLD = "a".repeat(24);
const OTHER = "b".repeat(24);
const DAY = 86_400;
const NOW = 2_000_000_000;
const id = (n: number) => n.toString(16).padStart(16, "0");
const sha = (n: number) => n.toString(16).padStart(64, "0");
/** Version `n`, made from the one before unless said otherwise. */
const version = (n: number, own: Partial<OwnMark> = {}, at = 1000 + n): OwnFile => ({
  id: id(n), name: `v${n}`, sha256: sha(900 + n), size: 10, type: OWN_TYPE, servers: ["https://files.example"], key: sha(500 + n), at,
  own: { site: SITE, key: WORLD, sha256: sha(n), size: 8, type: "application/octet-stream", uses: [], ...(n > 1 ? { base: id(n - 1) } : {}), ...own }
});
const line = (many: number) => Array.from({ length: many }, (_, i) => version(i + 1));
const folder = (files: DriveFile[], more: Partial<DriveFolder> = {}): DriveFolder => ({ id: id(0xf), name: "forge", parent: ROOT, world: SITE, files, at: 1, ...more });
const ask = (n: number, base?: number, uses: number[] = [], key = WORLD) => ({ key, sha256: sha(n), uses: uses.map(id), ...(base ? { base: id(base) } : {}) });
const ids = (files: readonly OwnFile[]) => files.map((f) => parseInt(f.id, 16));

describe("which version is the newest", () => {
  it("goes by what was made from what, not by a clock", () => {
    const files = [version(1), version(2, {}, 5000), version(3, {}, 2000)];
    expect(newestOf(files, WORLD)?.id).toBe(id(3));
    expect(ids(versionsOf(files, WORLD))).toEqual([3, 2, 1]);
  });
  it("is found through one that isn't listed any more, and doesn't hang on marks that go in a circle", () => {
    expect(newestOf([version(1, {}, 9000), version(2, { gone: 5 }), version(3)], WORLD)?.id).toBe(id(3));
    expect(newestOf([version(1, { base: id(2) }), version(2)], WORLD)).toBeNull();
    expect(ids(versionsOf([version(1, { base: id(2) }), version(2)], WORLD))).toEqual([2, 1]);
  });
  it("of two made side by side is the later one", () => {
    expect(newestOf([version(1), version(2), version(3, { base: id(1) }, 9000)], WORLD)?.id).toBe(id(3));
  });
  it("a name given to an earlier one changes nothing", () => {
    expect(newestOf([version(1, { checkpoint: "Before the roof" }), version(2)], WORLD)?.id).toBe(id(2));
  });
});

describe("whether a save becomes a version", () => {
  it("the first one does, and one made from the newest", () => {
    expect(judge([], ask(1))).toEqual({ take: true });
    expect(judge(line(3), ask(9, 3, [1, 3]))).toEqual({ take: true });
  });
  it("the same save again is that version, also when another was saved since", () => {
    const files = line(3);
    expect(judge(files, ask(2, 1))).toEqual({ already: files[1] });
    expect(judge(files, ask(3))).toEqual({ already: files[2] });
    // The same bytes as an old one, but made from the newest: the world was set back, and that's a version of its own.
    expect(judge(files, ask(1, 3))).toEqual({ take: true });
  });
  it("one made from an earlier version, from none, or from one nobody knows, hears which is newer", () => {
    for (const base of [2, undefined, 77]) expect(judge(line(3), ask(9, base))).toEqual({ why: "newer", files: [id(3)] });
  });
  it("one made from a version that was removed goes through, where nothing newer is listed", () => {
    expect(judge([version(1), version(2, { removed: 5 })], ask(9, 2))).toEqual({ take: true });
    expect(judge([version(1, { removed: 5 })], ask(9, 77))).toEqual({ take: true });
  });
  it("names every file it needs and that isn't there, and may need another world's of the same site", () => {
    const files = [...line(2), version(8, { key: OTHER, base: undefined })];
    expect(judge(files, ask(9, 2, [1, 8]))).toEqual({ take: true });
    expect(judge(files, ask(9, 2, [1, 70, 71]))).toEqual({ why: "missing", files: [id(70), id(71)] });
  });
});

describe("making room", () => {
  it("takes the oldest without a name, never the newest, an open one or a named one", () => {
    const files = line(25).map((f, i) => (i === 0 ? version(1, { checkpoint: "First" }) : f));
    expect(makeRoom(files, WORLD).sort()).toEqual([2, 3, 4, 5].map(id));
    expect(makeRoom(files, WORLD, [id(3)]).sort()).toEqual([2, 4, 5].map(id));
    expect(makeRoom(line(3), WORLD, [], 0)).not.toContain(id(3));
    expect(makeRoom(line(OWN_LIMITS.unnamed), WORLD)).toEqual([]);
  });
});

describe("what may be deleted for good", () => {
  const gone = NOW - 2 * DAY;
  it("only what made room, that nothing needs, a day later", () => {
    expect(ids(mayDelete([folder([version(1, { gone }), version(2, { gone: NOW - 60 }), version(3)])], SITE, NOW, true))).toEqual([1]);
  });
  it("nothing that another version needs: listed, named, removed by the person, or in another world or folder", () => {
    for (const other of [version(2, { uses: [id(1)] }), version(2, { uses: [id(1)], checkpoint: "Kept" }), version(2, { uses: [id(1)], removed: gone }), version(2, { uses: [id(1)], key: OTHER })]) {
      expect(mayDelete([folder([version(1, { gone })]), folder([other], { id: id(0xe), world: undefined })], SITE, NOW, true), JSON.stringify(other.own)).toEqual([]);
    }
  });
  it("one needed until less than a day ago stays for that day", () => {
    const at = (needed: number) => ids(mayDelete([folder([version(1, { gone }), version(2, { uses: [id(1)], gone: needed })])], SITE, NOW, true));
    expect(at(NOW - DAY + 5)).toEqual([]);
    expect(at(NOW - DAY - 5)).toEqual([1, 2]);
  });
  it("never what the person removed, and nothing at all where a mark is lost or the folders weren't read", () => {
    expect(mayDelete([folder([version(1, { removed: gone }), version(2, { removed: gone, gone })])], SITE, NOW, true)).toEqual([]);
    const { own: _own, ...bare } = version(5);
    expect(mayDelete([folder([version(1, { gone })]), folder([bare], { id: id(0xe) })], SITE, NOW, true)).toEqual([]);
    expect(mayDelete([folder([version(1, { gone })])], SITE, NOW, false)).toEqual([]);
  });
});

describe("the marks in a folder's record", () => {
  it("are read back as they were written", () => {
    const file = version(2, { uses: [id(1)], checkpoint: "Roof", gone: 5, removed: 6 });
    expect(cleanFolder(JSON.parse(JSON.stringify(folder([file]))))?.files).toEqual([file]);
  });
  it("one that doesn't read costs neither the file nor the folder, and stops deleting", () => {
    for (const bad of [{ key: "x" }, { uses: ["x"] }, { uses: Array(41).fill(id(1)) }, { site: "https://a.example/path" }, { site: "nonsense" }, { size: -1 }, { base: "x" }, { checkpoint: "" }, { gone: -1 }, { removed: "soon" }, { type: "no" }]) {
      expect(cleanOwn({ ...version(1).own, ...bad }), JSON.stringify(bad)).toBeNull();
      const read = cleanFolder(folder([{ ...version(1), own: { ...version(1).own, ...bad } as OwnMark }, version(2, { gone: 5 })]))!;
      expect(read.files).toHaveLength(2);
      expect(mayDelete([read], SITE, NOW, true)).toEqual([]);
    }
  });
  it("go with a file that is moved or renamed, and not with a copy, which is the person's own", () => {
    const drive = createDrive([folder([version(1)])], () => NOW);
    const mine = drive.createFolder(ROOT, "Mine");
    const copy = drive.copyFile(id(1), mine.id);
    expect(copy).toMatchObject({ type: "application/octet-stream", sha256: sha(901) });
    expect(copy).not.toHaveProperty("own");
    drive.moveFile(id(1), mine.id);
    drive.renameFile(id(1), "My world");
    expect(ids(ownFiles(drive.folders(), SITE))).toEqual([1]);
  });
});
