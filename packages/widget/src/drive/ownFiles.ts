import { BlossomError, checkUpload, deleteBlob, downloadBlob, hasBlob, openFile, sealFile, sha256Hex, uploadBlob, type BlossomSigner, type ServerSays } from "./blossom.js";
import { BUSY, inTurn } from "./files.js";
import { deviceDay, FILE_ID, isListed, judge, makeRoom, mayDelete, newestOf, nextToFree, OWN_LIMITS, OWN_TYPE, ownFiles, versionsOf, WORLD_KEY, type OwnFile } from "./ownVersions.js";
import { cleanFileName, createDrive, DRIVE_LIMITS, DriveError, SUGGESTED_SERVER, type Drive } from "./tree.js";
import type { OwnPace, OwnToday } from "./ownPace.js";
import type { DriveSave, DriveState } from "../worker/driveStore.js";

/**
 * A site's own worlds, saved into the person's files (docs/own-files.md). One site, one account. The site names a world
 * and hands over bytes; which server, which folder, what is sealed with which key and what makes room is decided here.
 *
 * The order of a save: sent, read back and compared, written in the folder's record and taken by relays. Only then do
 * older versions make room. Where any step fails, nothing that was there before is touched.
 */
export interface OwnDeps {
  load(): Promise<DriveState>;
  save(changes: DriveSave): Promise<DriveState>;
  /** The person's own servers, most trusted first; empty where they chose none. Throws where their list can't be read. */
  servers(): Promise<string[]>;
  auth: BlossomSigner;
  pubkey: string;
  /** Asked before a file is sent, and before anything makes room for it: whether this site may send another now. */
  pace?: OwnPace;
  now?(): number;
  dayOf?(atSec: number): string;
}

export type OwnWhy = "no-server" | "no-fitting-server" | "unreachable" | "full" | "folders-full" | "too-many-today" | "too-big" | "server-refused" | "unread" | "slow" | "not-found" | "unclear" | "missing" | "newer";
/** What uses the storage of the server a save goes to, in bytes, by this account's own list. `rest`: what isn't on it. */
export interface OwnRoom {
  used: number;
  of: number;
  versions: number;
  checkpoints: number;
  others: number;
  rest: number;
}
export class OwnRefusal extends Error {
  constructor(
    readonly why: OwnWhy | null,
    readonly more: { files?: string[]; limit?: number; after?: number; room?: OwnRoom; said?: string } = {}
  ) {
    super(why ?? "refused");
    this.name = "OwnRefusal";
  }
}

/** A server that couldn't be reached is asked last for this long. */
const UNREACHED_SEC = 300;
/** Of several servers' refusals the one that helps most: what the person can do something about, or what passes. */
const HELPS: readonly OwnWhy[] = ["full", "too-many-today", "slow", "unreachable", "server-refused", "too-big", "no-fitting-server"];
const mostHelpful = (all: readonly OwnRefusal[]): OwnRefusal => {
  const rank = (e: OwnRefusal): number => (e.why && HELPS.includes(e.why) ? HELPS.indexOf(e.why) : HELPS.length);
  return [...all].sort((a, b) => rank(a) - rank(b))[0]!;
};

export interface OwnPut {
  key: string;
  name: string;
  bytes: Uint8Array;
  type: string;
  uses: string[];
  base?: string;
  /** Versions the site has open: they don't make room. */
  open?: string[];
  checkpoint?: string;
}
export type OwnStep = "sending" | "checking" | "listing";
export interface OwnSaved {
  file: string;
  sha256: string;
  size: number;
  at: number;
  listed: boolean;
  servers: string[];
  already?: true;
  room?: OwnRoom;
  today?: OwnToday;
}
export interface OwnVersion {
  file: string;
  sha256: string;
  size: number;
  at: number;
  /** Whether relays have the record that names it. */
  listed: boolean;
  uses: string[];
  base?: string;
  checkpoint?: string;
}

const serverName = (server: string): string => (server === SUGGESTED_SERVER ? "BitRelay" : new URL(server).host);

export function createOwnFiles(deps: OwnDeps, site: string) {
  const now = (): number => (deps.now ? deps.now() : Math.floor(Date.now() / 1000));
  const dayOf = deps.dayOf ?? deviceDay;

  /** What a server last said of its storage, while this page is open. */
  let lastSaid: { server: string; says: ServerSays } | null = null;
  let seen: { at: number; state: DriveState } | null = null;
  /** The folders as relays hold them now. A copy kept here alone is no ground for a change. */
  const read = async (): Promise<DriveState> => {
    const state = await deps.load().catch(() => null);
    if (!state || state.offline) throw new OwnRefusal("unread");
    seen = { at: now(), state };
    return state;
  };
  /** One change, made on folders read afresh, in this browser's turn. `handed` is told right before it is saved. */
  const change = <T>(make: (drive: Drive, state: DriveState) => T, handed?: () => void): Promise<{ made: T; state: DriveState }> =>
    inTurn(deps.pubkey, async () => {
      const state = await read();
      const drive = createDrive(state.folders, now);
      const made = make(drive, state);
      const changes = drive.takeChanges();
      if (changes.save.length === 0 && changes.remove.length === 0) return { made, state };
      handed?.();
      return { made, state: await deps.save(changes) };
    }).catch((err: unknown) => {
      throw err instanceof DriveError && err.message === BUSY ? new OwnRefusal("slow", { after: 10 }) : err;
    });
  const forget = async (file: { sha256: string; servers: string[] }): Promise<boolean> => (await Promise.all(file.servers.map((server) => deleteBlob(server, file.sha256, deps.auth)))).every(Boolean);

  const roomOf = (state: DriveState, says: ServerSays, server: string, key: string): OwnRoom | undefined => {
    if (!says.room) return undefined;
    const sum = (files: readonly OwnFile[]): number => files.filter((f) => f.servers.includes(server)).reduce((n, f) => n + f.size, 0);
    const mine = ownFiles(state.folders, site);
    const [versions, checkpoints, others] = [sum(mine.filter((f) => f.own.key === key && !f.own.checkpoint)), sum(mine.filter((f) => f.own.key === key && !!f.own.checkpoint)), sum(mine.filter((f) => f.own.key !== key))];
    return { ...says.room, versions, checkpoints, others, rest: Math.max(0, says.room.used - versions - checkpoints - others) };
  };

  /** A refusal of the server's, as the site hears it. A code nobody knows here is a refusal, with the server's own words. */
  const refused = (says: ServerSays, said: string): OwnRefusal => {
    if (says.code === "file-size") return new OwnRefusal("too-big", says.limit ? { limit: says.limit } : {});
    if (says.code === "daily-key" || says.code === "daily-network" || says.code === "daily-all") return new OwnRefusal("too-many-today", says.after ? { after: says.after } : {});
    // This same file is still arriving there, or going: neither full nor saved. The site keeps it and asks again.
    if (says.code === "busy") return new OwnRefusal("slow", { after: says.after ?? 60 });
    // With a word of its own it is this server's state. With none, it doesn't take such files, or not from them.
    return new OwnRefusal(says.code ? "server-refused" : "no-fitting-server", said ? { said } : {});
  };
  /** What went wrong at one server, as a refusal: whether it can't be reached, won't now, or doesn't take these files. */
  const why = (err: unknown): OwnRefusal => {
    if (err instanceof OwnRefusal) return err;
    if (!(err instanceof BlossomError) || err.code === "network") return new OwnRefusal("unreachable");
    if (err.code === "quota" && !err.says.code) return new OwnRefusal("too-many-today", err.says.after ? { after: err.says.after } : {});
    if (err.code === "too-large" && !err.says.code) return new OwnRefusal("too-big");
    if (err.failed && !err.says.code) return new OwnRefusal("server-refused", err.reason ? { said: err.reason } : {});
    return refused(err.says, err.reason);
  };
  /**
   * Servers asked last, and until when, so that not every save goes there first: one that couldn't be reached or said
   * nothing for five minutes, one that took a file and couldn't hand it back for as long as this page is open.
   */
  const unfit = new Map<string, number>();
  const askedLast = (server: string): boolean => (unfit.get(server) ?? 0) > now();

  /**
   * The server is full: what made room already and is waiting out its day goes, one file at a time, and the server is
   * asked again after each. Nothing that is listed does. Before the first one, the server itself says that it has the newest five.
   */
  const freeUp = async (server: string, ask: OwnPut, fits: () => Promise<{ ok: boolean; says: ServerSays }>): Promise<void> => {
    // Nor what the new version itself needs, which nothing here names yet.
    const open = [...(ask.open ?? []), ...ask.uses, ...(ask.base ? [ask.base] : [])];
    let state = await read();
    const full = (says: ServerSays): OwnRefusal => ((room) => new OwnRefusal("full", room ? { room } : {}))(roomOf(state, says, server, ask.key));
    let last = await fits();
    if (last.ok) return;
    // With the day's uploads used up, room wouldn't help.
    if (last.says.today && last.says.today.used >= last.says.today.of) throw refused({ ...last.says, code: "daily-key" }, "");
    const newest = versionsOf(ownFiles(state.folders, site), ask.key).slice(0, OWN_LIMITS.sure);
    const there = await Promise.all(newest.map((f) => (f.servers.includes(server) ? hasBlob(server, f.sha256, deps.auth) : Promise.resolve(false))));
    if (!there.every(Boolean)) throw full(last.says);
    for (let n = 0; n < DRIVE_LIMITS.filesPerFolder; n++) {
      const next = state.partly ? null : nextToFree(state.folders, site, open);
      if (!next) throw full(last.says);
      // Off the list first, and taken by relays; its bytes after that. The other way round could leave a name with nothing behind it.
      const { made, state: after } = await change((drive, fresh) => {
        const still = fresh.partly ? null : nextToFree(fresh.folders, site, open);
        if (still?.id !== next.id) return null;
        return drive.deleteFile(still.id);
      });
      state = after;
      if (after.unsaved) throw full(last.says);
      if (made) await forget(made);
      last = await fits();
      if (last.ok) return;
      if (last.says.code !== "room-full") throw refused(last.says, "");
    }
  };

  /** After a save that relays took: what makes room leaves the list, and what nothing has needed for a day is deleted. */
  const tidy = async (key: string, open: readonly string[]): Promise<void> => {
    const { made, state } = await change((drive, fresh) => {
      if (fresh.partly) return [];
      const out = makeRoom(ownFiles(drive.folders(), site), key, open, dayOf);
      for (const id of out) drive.markOwn(id, { gone: now() });
      return mayDelete(drive.folders(), site, now(), true).filter((f) => !open.includes(f.id)).flatMap((f) => drive.deleteFile(f.id) ?? []);
    });
    if (!state.unsaved) await Promise.all(made.map(forget));
  };

  const shown = (f: OwnFile, listed: boolean): OwnVersion => ({ file: f.id, sha256: f.own.sha256, size: f.own.size, at: f.at, listed, uses: f.own.uses, ...(f.own.base ? { base: f.own.base } : {}), ...(f.own.checkpoint ? { checkpoint: f.own.checkpoint } : {}) });
  const mustList = (drive: Drive, id: string): OwnFile => {
    const file = ownFiles(drive.folders(), site).find((f) => f.id === id);
    if (!file || !isListed(file)) throw new OwnRefusal("not-found");
    return file;
  };

  const put = async (ask: OwnPut, step: (at: OwnStep) => void): Promise<OwnSaved> => {
    const checkpoint = ask.checkpoint === undefined ? "" : cleanFileName(ask.checkpoint);
    if (!WORLD_KEY.test(ask.key) || !cleanFileName(ask.name) || ask.uses.length > OWN_LIMITS.uses || ![...ask.uses, ...(ask.open ?? []), ...(ask.base ? [ask.base] : [])].every((id) => FILE_ID.test(id))) throw new OwnRefusal(null);
    if (ask.bytes.length > DRIVE_LIMITS.fileBytes) throw new OwnRefusal("too-big", { limit: DRIVE_LIMITS.fileBytes });
    step("sending");
    const sha256 = await sha256Hex(ask.bytes);
    const wanted = { key: ask.key, sha256, uses: ask.uses, ...(ask.base ? { base: ask.base } : {}) };
    const first = await read();
    const verdict = judge(ownFiles(first.folders, site), wanted);
    const same = (file: OwnFile, state: DriveState): OwnSaved => ({ file: file.id, sha256, size: ask.bytes.length, at: file.at, listed: !state.unsaved, servers: file.servers.map(serverName), already: true });
    // A read sends what no relay had yet, so a save that wasn't listed is tried again by asking for it again.
    if ("already" in verdict) return same(verdict.already, first);
    if ("why" in verdict) throw new OwnRefusal(verdict.why, { files: verdict.files });

    let chosen: string[];
    try {
      chosen = await deps.servers();
    } catch {
      // Not the same as having chosen none: it isn't guessed where the person keeps their files.
      throw new OwnRefusal("unread");
    }
    const { sealed, key } = await sealFile(ask.bytes);
    const blob = { sha256: await sha256Hex(sealed), size: sealed.length, type: "application/octet-stream" };
    const makeWay = (at: string): Promise<void> =>
      freeUp(at, ask, async () => ((again) => ({ ok: again.state === "free" || (again.state === "unknown" && !again.says?.code), says: again.says ?? {} }))(await checkUpload(at, blob, deps.auth)));
    // BitRelay goes on an empty list with the person's Allow alone. Emptied since, it isn't chosen for them here.
    if (chosen.length === 0) throw new OwnRefusal("no-server");

    /** Sent to one server and read back from it, or why not. Nothing of it is left there then. */
    const sendTo = async (server: string): Promise<ServerSays> => {
      const check = await checkUpload(server, blob, deps.auth);
      if (check.state === "unreachable") throw new OwnRefusal("unreachable");
      const asked = check.says ?? {};
      if (check.state === "paid") throw new OwnRefusal("no-fitting-server", check.reason ? { said: check.reason } : {});
      if (check.state === "too-large" && !asked.code) throw new OwnRefusal("too-big");
      if (asked.code !== "room-full" && (asked.code || check.state === "closed" || check.state === "media-only")) throw refused(asked, check.reason);
      const wait = await deps.pace?.take(server, asked.today);
      if (wait) throw new OwnRefusal(wait.why, { after: wait.after });
      if (asked.code === "room-full") {
        await makeWay(server).catch(async (err: unknown) => {
          await deps.pace?.back(server);
          throw err;
        });
      }
      let there = false;
      try {
        const upload = async (): Promise<ServerSays> => (await uploadBlob(server, sealed, blob.type, blob.sha256, deps.auth)).says;
        const says = await upload().catch(async (err: unknown) => {
          // There was room when it was asked, and something else took it since: room is made once, and it is sent once more.
          if (!(err instanceof BlossomError) || err.says.code !== "room-full") throw err;
          await makeWay(server);
          return upload();
        });
        there = true;
        step("checking");
        const back = await downloadBlob(server, blob.sha256, deps.auth);
        if ((await sha256Hex(await openFile(back, key))) !== sha256) throw new BlossomError("mismatch", "");
        unfit.delete(server);
        return says;
      } catch (err) {
        // Full, or still busy with this very file: the server says so before it takes anything.
        if ((err instanceof OwnRefusal && err.why === "full") || (err instanceof BlossomError && (err.says.code === "room-full" || err.says.code === "busy"))) await deps.pace?.back(server);
        if (there && !(err instanceof BlossomError && err.code === "network")) unfit.set(server, Infinity);
        // Bytes just sealed are nobody else's.
        await forget({ sha256: blob.sha256, servers: [server] });
        if (err instanceof BlossomError && err.says.code === "room-full") {
          const room = roomOf(await read(), err.says, server, ask.key);
          throw new OwnRefusal("full", room ? { room } : {});
        }
        throw err instanceof OwnRefusal || err instanceof BlossomError ? err : new OwnRefusal("unreachable");
      }
    };
    let server = "";
    let says: ServerSays = {};
    const no: OwnRefusal[] = [];
    // Each of the person's servers in their order, until one has it whole. Only where none has, the save is refused.
    for (const one of [...chosen.filter((s) => !askedLast(s)), ...chosen.filter(askedLast)]) {
      if (no.length) step("sending");
      try {
        says = await sendTo(one);
        server = one;
        break;
      } catch (err) {
        // The folders couldn't be read or written: that is no server's doing, and the next one wouldn't help.
        if (!(err instanceof OwnRefusal) && !(err instanceof BlossomError)) throw err;
        if (err instanceof OwnRefusal && (err.why === "unread" || err.why === null)) throw err;
        const said = why(err);
        if (said.why === "unreachable") unfit.set(one, Math.max(unfit.get(one) ?? 0, now() + UNREACHED_SEC));
        no.push(said);
      }
    }
    if (!server) throw mostHelpful(no);

    const sent = { sha256: blob.sha256, servers: [server] };
    let handed = false;
    try {
      step("listing");
      const { made, state } = await change(
        (drive) => {
          // Another device may have saved meanwhile: judged again on what is there now.
          const again = judge(ownFiles(drive.folders(), site), wanted);
          if ("already" in again) return { other: again.already };
          if ("why" in again) throw new OwnRefusal(again.why, { files: again.files });
          const world = drive.ownFolder(site, ask.key, ask.name);
          const to = checkpoint ? drive.checkpoints(world) : world;
          if (to.files.length >= DRIVE_LIMITS.filesPerFolder) throw new OwnRefusal("folders-full");
          const file = drive.addFile(to.id, { name: checkpoint || world.name, sha256: blob.sha256, size: blob.size, type: OWN_TYPE, servers: [server], key, own: { site, key: ask.key, sha256, size: ask.bytes.length, type: ask.type, uses: [...new Set(ask.uses)], ...(ask.base ? { base: ask.base } : {}), ...(checkpoint ? { checkpoint } : {}) } });
          if (!file.own) throw new OwnRefusal(null);
          return { file: file as OwnFile };
        },
        () => (handed = true)
      );
      if ("other" in made) {
        await forget(sent);
        return same(made.other!, state);
      }
      const saved = made.file!;
      const listed = !state.unsaved;
      if (listed) await tidy(ask.key, [...(ask.open ?? []), saved.id]).catch(() => {});
      const room = roomOf(state, says, server, ask.key);
      if (says.room) lastSaid = { server, says };
      const today = await deps.pace?.today();
      return { file: saved.id, sha256, size: ask.bytes.length, at: saved.at, listed, servers: [serverName(server)], ...(room ? { room } : {}), ...(today ? { today } : {}) };
    } catch (err) {
      // Bytes just sealed are nobody else's. Once the record was handed over it may stand, and then they stay.
      if (!handed) await forget(sent);
      if (err instanceof OwnRefusal) throw err;
      throw new OwnRefusal(handed ? "unclear" : err instanceof DriveError ? "folders-full" : "unread");
    }
  };
  let last: Promise<unknown> = Promise.resolve();

  return {
    /** One after another: a second save of a world is judged on what the first one made. */
    put(ask: OwnPut, step: (at: OwnStep) => void = () => {}): Promise<OwnSaved> {
      const mine = last.then(() => put(ask, step));
      last = mine.catch(() => {});
      return mine;
    },
    async worlds(): Promise<{ key: string; name: string; versions: number; size: number; at: number }[]> {
      const { folders } = await read();
      const files = ownFiles(folders, site);
      return [...new Set(files.filter(isListed).map((f) => f.own.key))]
        .map((key) => {
          const listed = versionsOf(files, key);
          const folder = folders.find((f) => f.own?.site === site && f.own.key === key && !f.own.part) ?? folders.find((f) => f.files.includes(listed[0]!));
          return { key, name: folder?.name ?? "World", versions: listed.length, size: files.filter((f) => f.own.key === key).reduce((n, f) => n + f.own.size, 0), at: listed[0]!.at };
        })
        .sort((a, b) => b.at - a.at);
    },
    async versions(key: string): Promise<{ name: string; versions: OwnVersion[]; newest?: string; room?: OwnRoom; today?: OwnToday }> {
      const state = await read();
      const { folders } = state;
      const room = lastSaid ? roomOf(state, lastSaid.says, lastSaid.server, key) : undefined;
      const today = await deps.pace?.today();
      const files = ownFiles(folders, site);
      const newest = newestOf(files, key)?.id;
      return { name: folders.find((f) => f.own?.site === site && f.own.key === key && !f.own.part)?.name ?? "", versions: versionsOf(files, key).map((f) => shown(f, !state.unsaved)), ...(newest ? { newest } : {}), ...(room ? { room } : {}), ...(today ? { today } : {}) };
    },
    /** One of its files, whole. One that made room or was removed is handed over only while a listed version needs it. */
    async get(id: string): Promise<{ name: string; type: string; bytes: Uint8Array }> {
      // A world is opened from many files at once: one reading of the folders does for all of them.
      const known = seen && now() - seen.at < 60 ? ownFiles(seen.state.folders, site) : [];
      const files = known.some((f) => f.id === id) ? known : ownFiles((await read()).folders, site);
      const file = files.find((f) => f.id === id);
      if (!file?.key || (!isListed(file) && !files.some((g) => isListed(g) && g.own.uses.includes(id)))) throw new OwnRefusal("not-found");
      let gone = 0;
      for (const server of file.servers) {
        try {
          const bytes = await openFile(await downloadBlob(server, file.sha256, deps.auth), file.key);
          if ((await sha256Hex(bytes)) === file.own.sha256) return { name: file.own.checkpoint ?? file.name, type: file.own.type, bytes };
        } catch (err) {
          if (err instanceof BlossomError && err.code === "not-found") gone++;
        }
      }
      throw new OwnRefusal(gone === file.servers.length ? "not-found" : "unreachable");
    },
    /** Give a version a name, so that it never makes room by itself; or take the name off again. */
    async name(id: string, name: string): Promise<void> {
      const checkpoint = cleanFileName(name);
      const { state } = await change((drive) => {
        const file = mustList(drive, id);
        const world = drive.ownFolder(site, file.own.key, drive.folders().find((f) => f.own?.site === site && f.own.key === file.own.key && !f.own.part)?.own?.name ?? "World");
        // One the person moved or renamed stays where they put it, under their name.
        const to = file.own.kept ? undefined : checkpoint ? { folder: drive.checkpoints(world).id, name: checkpoint } : { folder: world.id, name: world.name };
        drive.markOwn(id, { checkpoint: checkpoint || undefined }, to);
      });
      if (state.unsaved) throw new OwnRefusal("unclear");
    },
    /** Off the site's list. Its bytes stay, and the person's own Files is where it can go for good. */
    async remove(id: string): Promise<void> {
      const { state } = await change((drive) => drive.markOwn(mustList(drive, id).id, { removed: now() }));
      if (state.unsaved) throw new OwnRefusal("unclear");
    }
  };
}

export type OwnFiles = ReturnType<typeof createOwnFiles>;
