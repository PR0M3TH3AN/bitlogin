import { describe, expect, it } from "vitest";
import { cleanOwn, deviceDay, judge, makeRoom, mayDelete, newestOf, nextToFree, OWN_LIMITS, OWN_TYPE, ownFiles, versionsOf, type OwnFile, type OwnMark } from "./ownVersions.js";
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
  const day = (at: number) => String(Math.floor(at / DAY));
  /** `perDay` versions on each of `days` days, version 1 the oldest. */
  const over = (days: number, perDay: number) => Array.from({ length: days * perDay }, (_, i) => version(i + 1, {}, (100 + Math.floor(i / perDay)) * DAY + (i % perDay)));
  const stay = (files: OwnFile[], open: number[] = []) => {
    const out = makeRoom(files, WORLD, open.map(id), day);
    return ids(files).filter((n) => !out.includes(id(n)));
  };

  it("keeps the newest ten, and the last of each of the ten latest days that have none among them", () => {
    // 15 days of 4: the newest ten are days 15, 14 and half of 13. Then the last one of each of days 12 to 3.
    expect(stay(over(15, 4))).toEqual([12, 16, 20, 24, 28, 32, 36, 40, 44, 48, ...Array.from({ length: 10 }, (_, i) => 51 + i)]);
    expect(stay(over(1, 10))).toHaveLength(10);
  });
  it("after twenty saves in one evening the last of each earlier day is still there", () => {
    const evening = Array.from({ length: 20 }, (_, i) => version(13 + i, {}, 200 * DAY + i));
    expect(stay([...over(4, 3), ...evening])).toEqual([3, 6, 9, 12, ...Array.from({ length: 10 }, (_, i) => 23 + i)]);
  });
  it("goes by the person's own day, by this device", () => {
    // Two versions an hour apart, over midnight in one place and not in the other.
    const files = [version(1, {}, 10 * DAY - 1800), version(2, {}, 10 * DAY + 1800), ...Array.from({ length: 10 }, (_, i) => version(3 + i, {}, 50 * DAY + i))];
    expect(makeRoom(files, WORLD, [], day)).toEqual([]);
    expect(makeRoom(files, WORLD, [], (at) => day(at - 7200))).toEqual([id(1)]);
    expect(deviceDay(1_700_000_000)).toMatch(/^\d{4}-\d+-\d+$/u);
  });
  it("never takes one that was named, renamed, moved or is open, and they take no place from the others", () => {
    const files = over(1, 30).map((f, i) => (i === 0 ? { ...f, own: { ...f.own, checkpoint: "First" } } : i === 1 ? { ...f, own: { ...f.own, kept: true as const } } : f));
    expect(stay(files, [3])).toEqual([1, 2, 3, ...Array.from({ length: 10 }, (_, i) => 21 + i)]);
  });
  it("leaves other worlds alone", () => {
    expect(makeRoom([...over(1, 30), version(90, { key: OTHER, base: undefined }, 1)], WORLD, [], day)).not.toContain(id(90));
  });
});

describe("making room where the server is full", () => {
  const free = (files: OwnFile[], open: number[] = []) => {
    const out: number[] = [];
    let left = files;
    for (let next = nextToFree([folder(left)], SITE, WORLD, open.map(id)); next; next = nextToFree([folder(left)], SITE, WORLD, open.map(id))) {
      out.push(parseInt(next.id, 16));
      left = left.filter((f) => f.id !== next!.id);
    }
    return out;
  };
  it("goes one at a time from the oldest nobody named, down to the newest five", () => {
    expect(free(line(8))).toEqual([1, 2, 3]);
    expect(free(line(5))).toEqual([]);
    expect(free([version(1, { checkpoint: "A" }), version(2, { kept: true }), ...line(12).slice(2)], [3])).toEqual([4, 5, 6, 7]);
  });
  it("takes one that made room already first, and none whose bytes are still needed", () => {
    expect(free([version(1), version(2, { gone: 5 }), ...line(8).slice(2)])).toEqual([2, 1, 3]);
    expect(free([version(1), version(2, { gone: 5 }), ...line(7).slice(2), version(8, { uses: [id(1), id(2)] })])).toEqual([3]);
  });
  it("takes nothing of another world, nothing removed, and nothing at all where a mark is lost", () => {
    expect(free([...line(5), version(60, { key: OTHER, base: undefined }, 1), version(61, { removed: 5 }, 1)])).toEqual([]);
    const { own: _own, ...bare } = version(70);
    expect(nextToFree([folder([...line(8), bare])], SITE, WORLD)).toBeNull();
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
  it("those that made room first go at once where a world has more files than its record can hold", () => {
    const files = Array.from({ length: OWN_LIMITS.entries + 3 }, (_, i) => version(i + 1, i < 50 ? { gone: NOW - 100 + i } : {}));
    expect(ids(mayDelete([folder(files)], SITE, NOW, true))).toEqual([1, 2, 3]);
  });
  it("a world's record stays small enough for a relay after a busy day", () => {
    const uses = Array.from({ length: 12 }, (_, i) => id(i + 1));
    const files = Array.from({ length: OWN_LIMITS.entries }, (_, i) => ({ ...version(i + 1, { uses, gone: NOW, type: "application/octet-stream" }), name: "The long name of a world (123)", at: NOW }));
    // Sealed, it grows by an eighth at most and then by a third; 128 KB is what BitRelay takes.
    expect((JSON.stringify({ v: 1, folder: folder(files) }).length * 9) / 8 / 3 * 4).toBeLessThan(128 * 1024 - 1000);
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
    expect(drive.find(id(1)).file.own?.kept).toBe(true);
  });
  it("a version deleted by the person leaves the bytes others need, off every list, and the order of the rest", () => {
    const files = [version(1, {}, 9000), version(2), version(3, { uses: [id(1)] })];
    const drive = createDrive([folder(files)], () => NOW);
    expect(drive.deleteFile(id(1))).toBeNull();
    expect(drive.shown(id(0xf)).map((f) => f.id)).toEqual([id(2), id(3)]);
    expect(drive.deleteFile(id(2))?.id).toBe(id(2));
    expect(newestOf(ownFiles(drive.folders(), SITE), WORLD)?.id).toBe(id(3));
    expect(drive.find(id(3)).file.own).toMatchObject({ base: id(2), from: id(1) });
  });
  it("a folder deleted by the person leaves what a version they moved out of it needs", () => {
    const drive = createDrive([folder([version(1), version(2), version(3, { uses: [id(1)] })])], () => NOW);
    const mine = drive.createFolder(ROOT, "Mine");
    drive.moveFile(id(3), mine.id);
    expect(drive.deleteFolder(id(0xf)).map((f) => f.id)).toEqual([id(2)]);
    expect(drive.shown(mine.id).map((f) => f.id)).toEqual([id(3)]);
    expect(drive.find(id(1)).in.id).toBe(mine.id);
  });
});

describe("a world its site removed", () => {
  const gone = { removed: 5 };
  /** One world removed whole, whose third needs a part that made room; another one still listed; and a plain file. */
  const drive = () => createDrive([
    folder([version(1, { gone: 4 }), version(2, gone), version(3, { ...gone, uses: [id(1), id(2)] })], { name: "Castle", own: { site: SITE, key: WORLD, name: "Castle" } }),
    folder([version(7, { key: OTHER, base: undefined }), { ...version(8), type: "image/png", own: undefined }], { id: id(0xe), name: "Garden", own: { site: SITE, key: OTHER, name: "Garden" } })
  ], () => NOW);

  it("is still found, with its size, and everything a server holds is in a size the person sees", () => {
    const d = drive();
    expect(d.shown(id(0xf))).toEqual([]);
    expect(d.removedWorlds()).toEqual([{ site: SITE, key: WORLD, name: "Castle", versions: 2, bytes: 20 }]);
    expect([d.ownSize(id(0xf)), d.hiddenSize(id(0xf)), d.ownSize(id(0xe)), d.hiddenSize(id(0xe))]).toEqual([10, 10, 20, 0]);
    expect(d.ownSize(ROOT)! + d.removedWorlds()[0]!.bytes).toBe(d.usage()[0]!.bytes);
    expect(createDrive([folder([{ ...version(8), type: "image/png", own: undefined }])]).ownSize(id(0xf))).toBeNull();
  });
  it("comes back whole, and nothing else changes", () => {
    const d = drive();
    d.restoreWorld(SITE, WORLD);
    expect(d.removedWorlds()).toEqual([]);
    expect(d.shown(id(0xf)).map((f) => f.id)).toEqual([id(2), id(3)]);
    expect(newestOf(ownFiles(d.folders(), SITE), WORLD)?.id).toBe(id(3));
    expect(d.find(id(1)).file.own!.gone).toBe(4);
    expect(d.takeChanges().save.map((f) => f.id)).toEqual([id(0xf)]);
  });
  it("goes for good with the parts only it needed, and no other world's", () => {
    const d = drive();
    expect(d.deleteRemovedWorld(SITE, WORLD).map((f) => f.id).sort()).toEqual([id(1), id(2), id(3)]);
    expect(ownFiles(d.folders(), SITE).map((f) => f.id)).toEqual([id(7)]);
    expect(d.removedWorlds()).toEqual([]);
  });
  it("leaves what a listed version needs, counted where it lies, and parts a device may still be saving on", () => {
    const d = createDrive([folder([version(1, { gone: 4 }), version(2, gone), version(3, gone), version(4, { uses: [id(2)] })])], () => NOW);
    expect(d.deleteRemovedWorld(SITE, WORLD).map((f) => f.id)).toEqual([id(3)]);
    expect(d.find(id(2)).file.own).toMatchObject({ gone: NOW });
    expect([d.hiddenSize(id(0xf)), d.ownSize(id(0xf)), d.usage()[0]!.bytes]).toEqual([20, 30, 30]);
  });
  it("isn't deleted while any version's mark is lost: it may need them", () => {
    const d = createDrive([folder([version(2, gone), { ...version(3), own: undefined }])], () => NOW);
    expect(() => d.deleteRemovedWorld(SITE, WORLD)).toThrow("nothing was deleted");
    expect(d.removedWorlds()).toHaveLength(1);
  });
});
