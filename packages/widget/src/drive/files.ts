/**
 * A person's files, as the file browser uses them (docs/files.md): the
 * index (tree.ts), the servers (blossom.ts) and where the index is kept
 * (worker/driveStore.ts), brought together. Runs on a page of BitLogin's own.
 */
import { BlossomError, checkUpload, deleteBlob, downloadBlob, lacksBlob, openFile, sealFile, sha256Hex, uploadBlob, type BlossomSigner, type UploadCheck } from "./blossom.js";
import { serverName } from "./refusalWords.js";
import { cleanServer, createDrive, DRIVE_LIMITS, DriveError, ROOT, type Drive, type DriveFile, type DriveFolder } from "./tree.js";
import type { DriveSave, DriveState, RankedServer } from "../worker/driveStore.js";

export interface FilesStore {
  load(): Promise<DriveState>;
  save(changes: DriveSave): Promise<DriveState>;
  auth: BlossomSigner;
  servers(ranked?: boolean): Promise<{ mine: string[]; ranked: RankedServer[] }>;
  /** The browser's own copy, asking no relay. Optional. */
  peek?(): Promise<DriveState>;
  /** The account's public key: the pages of one browser take turns by it. Optional: without it each page is on its own. */
  pubkey?(): Promise<string>;
  setServers(servers: string[]): Promise<string[]>;
}

/** Paying a server that asks (BUD-07), from the person's own ecash wallet. */
export interface FilesPayer {
  /** What paying this invoice would cost at most, in sats, and a handle to pay it with. Null where it can't be paid at all. */
  quote(invoice: string): Promise<{ sats: number; pay(): Promise<string | null> } | null>;
}

export interface FilesOptions {
  payer?: FilesPayer;
  /** Asked where a server's price is over what the person said may be paid without asking. */
  confirmPay?: (sats: number, server: string) => Promise<boolean>;
}

/** How long a change waits for another tab's. One takes a reading of the relays and a save. */
const TURN_WAIT_MS = 45_000;
const TAKE_BACK_MS = 8_000;
export const BUSY = "Your files are being changed in another tab, so nothing was changed here. Try again in a moment.";
/** One change at a time among this browser's tabs, for one account: two that both read and then both save would lose one. */
export async function inTurn<T>(pubkey: string | undefined, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks || !pubkey) return work();
  let begun = false;
  const turn = locks.request(`bitlogin:drive:${pubkey}`, { signal: AbortSignal.timeout(TURN_WAIT_MS) }, () => ((begun = true), work()));
  return turn.catch((err: unknown) => {
    throw begun ? err : new DriveError(BUSY);
  }) as Promise<T>;
}

export function createFiles(store: FilesStore, options: FilesOptions = {}) {
  let state: DriveState = { folders: [], settings: { autoPaySats: 0 }, offline: false, unsaved: false };
  /** How often `open` has begun: a `peek` that answers after one began is let go. */
  let opens = 0;
  let drive: Drive = createDrive([]);
  let servers: string[] = [];
  /** Whether the account's own server list was read from a relay that answered. Until it is, it is never replaced. */
  let serversRead = false;
  let ranked: RankedServer[] = [];
  /** Whether a relay has answered for the folders here. Until one has, a top folder that isn't known isn't taken for an empty one. */
  let answered = false;
  /** How often the folders were read before a change, with a relay answering. */
  let reads = 0;
  const UNREAD = "Your folders couldn't be read from your relays, so nothing was changed. Try again when they answer.";

  /** The folders as they are now, before a change: another tab or device may have changed them since. */
  const reread = async (): Promise<void> => {
    const known = drive.folders().filter((f) => f.at > 0);
    const read = await store.load();
    // No relay answered, and the browser's own copy lacks a folder shown here: a change made on it would leave that out.
    if (read.offline && known.some((f) => !read.folders.some((held) => held.id === f.id))) throw new DriveError(UNREAD);
    opens++;
    state = read;
    answered ||= !state.offline;
    if (!state.offline) reads++;
    drive = createDrive(state.folders);
  };
  const persist = async (): Promise<void> => {
    const changes = drive.takeChanges();
    if (changes.save.length === 0 && changes.remove.length === 0) return;
    state = await store.save({ save: changes.save, remove: changes.remove });
  };
  let last: Promise<unknown> = Promise.resolve();
  /** One after another: here, and among this browser's tabs. */
  const queue = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(async () => inTurn(await store.pubkey?.(), work));
    last = mine.catch(() => {});
    return mine;
  };
  /** A change to a top folder that was never read would be made on an empty one. */
  const topFolderRead = (): void => {
    if (!answered && !state.folders.some((f) => f.id === ROOT) && drive.folder(ROOT).at > 0) throw new DriveError(UNREAD);
  };
  /** Make a change on the folders as they are now, and save it: a save carries whole folders. `saving` is told right before. */
  const apply = async <T>(make: () => T, saving?: () => void): Promise<T> => {
    await reread();
    try {
      const made = make();
      topFolderRead();
      saving?.();
      await persist();
      return made;
    } catch (err) {
      // What wasn't saved isn't shown as if it were.
      drive = createDrive(state.folders);
      throw err;
    }
  };
  const change = <T>(make: () => T): Promise<T> => queue(() => apply(make));
  /** What is being sent from this page, or was sent and isn't named yet, by its hash. */
  const sending = new Map<string, number>();
  /**
   * Send bytes, then make the change that names them. The change is tried first, so that one that would be refused is
   * refused before anything is sent or paid. Where it is refused afterwards all the same, what was sent is deleted
   * again, and only what is certainly nobody else's: no file in the folders names it, nothing else here is sending it,
   * and the change was never handed over to be saved, as then it may have been. Bytes just sealed are always new; others
   * must have been missing from that server before, and the folders read with a relay answering since.
   */
  const sendAndName = async <T>(sha256: string, sealed: boolean, send: () => Promise<string[]>, make: (servers: string[]) => T): Promise<T> => {
    await queue(async () => {
      await reread();
      try {
        make([servers[0]!]);
        topFolderRead();
      } finally {
        drive = createDrive(state.folders);
      }
    });
    sending.set(sha256, (sending.get(sha256) ?? 0) + 1);
    const fresh = sealed ? servers : (await Promise.all(servers.map(async (server) => ((await lacksBlob(server, sha256)) ? server : "")))).filter(Boolean);
    const since = reads;
    let sent: string[] = [];
    let handedOver = false;
    const takeBack = async (): Promise<void> => {
      if (handedOver || !(sealed || reads > since) || sending.get(sha256)! > 1 || drive.names(sha256)) return;
      const deleted = Promise.all(sent.filter((server) => fresh.includes(server)).map((server) => deleteBlob(server, sha256, store.auth)));
      // A server that doesn't answer keeps no other change waiting.
      await Promise.race([deleted, new Promise((resolve) => setTimeout(resolve, TAKE_BACK_MS))]);
    };
    try {
      sent = await send();
      let begun = false;
      return await queue(async () => {
        begun = true;
        try {
          return await apply(() => make(sent), () => void (handedOver = true));
        } catch (err) {
          // Still in turn: no other tab names the same bytes meanwhile.
          await takeBack();
          throw err;
        }
      }).catch(async (err: unknown) => {
        if (!begun) await takeBack();
        throw err;
      });
    } finally {
      const others = sending.get(sha256)! - 1;
      if (others) sending.set(sha256, others);
      else sending.delete(sha256);
    }
  };
  /** Pay a server's invoice, within what the person allowed, or ask them. The proof of payment, or null. */
  const pay = (server: string) => async (invoice: string): Promise<string | null> => {
    const quoted = await options.payer?.quote(invoice).catch(() => null);
    if (!quoted) return null;
    const within = quoted.sats <= state.settings.autoPaySats;
    if (!within && !(await options.confirmPay?.(quoted.sats, server))) return null;
    return quoted.pay();
  };
  /** Delete bytes nothing names any more from every server that holds them. Best effort: a server may refuse. */
  const forget = async (blobs: readonly DriveFile[]): Promise<void> => {
    await Promise.all(blobs.flatMap((blob) => blob.servers.map((server) => deleteBlob(server, blob.sha256, store.auth))));
  };

  return {
    /**
     * Read the folders. The account's own server list is read by `loadServers`, which a page may ask for behind them;
     * the servers people use by `rank`, where one is chosen.
     */
    async open(o: { servers?: boolean } = {}): Promise<DriveState> {
      opens++;
      state = await store.load();
      answered ||= !state.offline;
      drive = createDrive(state.folders);
      if (o.servers !== false) await this.loadServers();
      return state;
    },
    /** The account's own server list. Until it is read, nothing is uploaded. */
    async loadServers(): Promise<string[]> {
      try {
        servers = (await store.servers()).mine;
        serversRead = true;
      } catch {
        // No relay answered: what is known stays, and nothing is written over a list that couldn't be read.
      }
      return servers;
    },
    /** The account's own server list was read, so it may be changed. */
    serversRead: (): boolean => serversRead,
    /** What the browser holds, shown at once while `open` reads relays. Nothing is written from it. */
    async peek(): Promise<DriveState | null> {
      if (!store.peek) return null;
      // One that answers late (2026-12-22) changes nothing: once `open` has begun, or anything else put its own state
      // here, this older copy would come over it. Null then, as where nothing is held.
      const [before, began] = [state, opens];
      const held = await store.peek();
      if (state !== before || opens !== began) return null;
      state = held;
      drive = createDrive(state.folders);
      return state;
    },
    /** The servers people use, for the screen where a server is chosen. */
    async rank(): Promise<RankedServer[]> {
      const found = await store.servers(true).catch(() => ({ mine: servers, ranked: [] as RankedServer[] }));
      ranked = found.ranked;
      return ranked.filter((pick) => !servers.includes(pick.server));
    },
    state: (): DriveState => state,
    drive: (): Drive => drive,
    servers: (): string[] => [...servers],
    ranked: (): RankedServer[] => ranked.filter((pick) => !servers.includes(pick.server)),

    /** Whether a server would take a file from this account, and whether it wants paying: asked with a small pretend file. */
    async check(server: string): Promise<UploadCheck> {
      const clean = cleanServer(server);
      if (!clean) return { state: "unreachable", reason: "" };
      return checkUpload(clean, { sha256: await sha256Hex(new TextEncoder().encode(`bitlogin-check:${clean}`)), size: 1024, type: "application/octet-stream" }, store.auth);
    },
    /** Use these servers, most trusted first: published as the account's server list (BUD-03). */
    async setServers(next: string[]): Promise<string[]> {
      const clean = [...new Set(next.map(cleanServer).filter(Boolean))].slice(0, DRIVE_LIMITS.servers);
      if (clean.length === 0) throw new DriveError("Choose at least one file server.");
      // A new list replaces the old one on relays: it is built only on the one read from them.
      if (!serversRead) throw new DriveError("Your server list couldn't be read from your relays, so it can't be changed now. Try again when they answer.");
      servers = await store.setServers(clean);
      return servers;
    },
    async setAutoPay(sats: number): Promise<void> {
      state = await store.save({ settings: { autoPaySats: sats } });
    },

    /**
     * Save a file into a folder: sealed first if private, uploaded to the first server, and to a second where there is
     * one. The folder by its id, or found (or made) in the Drive as it is when the file is added: asked before the
     * upload too, so that one that can't be used is refused first.
     */
    async put(into: string | ((drive: Drive) => string), file: { name: string; type: string; bytes: Uint8Array }, how: { private: boolean; /** Told where a server said no while another took the file: which have it, which doesn't, and why. `more`: there is more storage to get there. */ missed?: (at: { held: string[]; server: string; why: string; more?: true }) => void }): Promise<DriveFile> {
      if (servers.length === 0) throw new DriveError("Choose a file server first.");
      if (file.bytes.length > DRIVE_LIMITS.fileBytes) throw new DriveError("That file is larger than 50 MB, which is the most this can save.");
      const folderIn = (): string => (typeof into === "string" ? into : into(drive));
      drive.folder(folderIn());
      const sealed = how.private ? await sealFile(file.bytes) : null;
      const body = sealed ? sealed.sealed : file.bytes;
      const sha256 = await sha256Hex(body);
      // To a server a private file is bytes of no kind: its type would say what it is.
      const sentAs = sealed ? "application/octet-stream" : file.type || "application/octet-stream";
      const missed: { held: string[]; server: string; why: string; more?: true }[] = [];
      const send = async (): Promise<string[]> => {
        const held: string[] = [];
        let last: unknown = null;
        let no = "";
        for (const server of servers) {
          if (held.length >= 2) break;
          try {
            await uploadBlob(server, body, sentAs, sha256, store.auth, pay(server));
            held.push(server);
          } catch (err) {
            // One server is enough: a second copy is a kindness. Where none takes it, the one that said what helps is told.
            if (last instanceof BlossomError && last.told) continue;
            last = err;
            no = server;
          }
        }
        if (held.length === 0) throw last instanceof Error ? last : new BlossomError("refused", "No server would take the file.");
        if (last instanceof BlossomError && last.told) missed.push({ held: held.map(serverName), server: serverName(no), why: last.message, ...(last.more ? { more: true } : {}) });
        return held;
      };
      const saved = await sendAndName(sha256, !!sealed, send, (held) => drive.addFile(folderIn(), { name: file.name, sha256, size: body.length, type: file.type || "application/octet-stream", servers: held, ...(sealed ? { key: sealed.key } : {}) }));
      if (missed[0]) how.missed?.(missed[0]);
      return saved;
    },
    /** A file's bytes, as its owner saved them: fetched from whichever of its servers still has it, checked, and opened. */
    async get(fileId: string): Promise<{ name: string; type: string; bytes: Uint8Array }> {
      const { file } = drive.find(fileId);
      let last: unknown = null;
      for (const server of file.servers) {
        try {
          const body = await downloadBlob(server, file.sha256, store.auth);
          return { name: file.name, type: file.type, bytes: file.key ? await openFile(body, file.key) : body };
        } catch (err) {
          last = err;
        }
      }
      throw last instanceof Error ? last : new BlossomError("not-found", "No server has that file any more.");
    },
    /** Where anyone can fetch a public file. Null for a private one: its bytes mean nothing without its key. */
    link(fileId: string): string | null {
      const { file } = drive.find(fileId);
      return file.key ? null : `${file.servers[0]}/${file.sha256}`;
    },
    async newFolder(parent: string, name: string): Promise<DriveFolder> {
      return change(() => drive.createFolder(parent, name));
    },
    async worldFolder(origin: string): Promise<DriveFolder> {
      return change(() => drive.worldFolder(origin));
    },
    async rename(target: { file: string } | { folder: string }, name: string): Promise<void> {
      await change(() => ("file" in target ? drive.renameFile(target.file, name) : drive.renameFolder(target.folder, name)));
    },
    async move(target: { file: string } | { folder: string }, to: string): Promise<void> {
      await change(() => ("file" in target ? drive.moveFile(target.file, to) : drive.moveFolder(target.folder, to)));
    },
    async copy(fileId: string, to: string): Promise<DriveFile> {
      return change(() => drive.copyFile(fileId, to));
    },
    /** Remove a file or a folder. The index first, so it is gone for the person; then the bytes, from their servers. */
    async remove(target: { file: string } | { folder: string }): Promise<void> {
      const blobs = await change(() => ("file" in target ? [drive.deleteFile(target.file)].filter((blob): blob is DriveFile => !!blob) : drive.deleteFolder(target.folder)));
      await forget(blobs);
    },
    /** What a site took off its list of one of its worlds: back on it, or gone for good. */
    async restoreWorld(world: { site: string; key: string }): Promise<void> {
      await change(() => drive.restoreWorld(world.site, world.key));
    },
    async deleteRemovedWorld(world: { site: string; key: string }): Promise<void> {
      await forget(await change(() => drive.deleteRemovedWorld(world.site, world.key)));
    },
    usage: () => drive.usage(),
    ROOT
  };
}

export type Files = ReturnType<typeof createFiles>;
