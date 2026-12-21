/**
 * A person's files, as the file browser uses them (docs/files.md): the
 * index (tree.ts), the servers (blossom.ts) and where the index is kept
 * (worker/driveStore.ts), brought together. Runs on a page of BitLogin's own.
 */
import { BlossomError, checkUpload, deleteBlob, downloadBlob, listBlobs, openFile, readListed, sealFile, sha256Hex, uploadBlob, type BlossomSigner, type ListedBlob, type UploadCheck } from "./blossom.js";
import { cleanFileName, cleanServer, createDrive, DRIVE_LIMITS, DriveError, ROOT, SUGGESTED_SERVER, type Drive, type DriveFile, type DriveFolder } from "./tree.js";
import type { DriveSave, DriveState, RankedServer } from "../worker/driveStore.js";

export interface FilesStore {
  load(): Promise<DriveState>;
  save(changes: DriveSave): Promise<DriveState>;
  auth: BlossomSigner;
  servers(ranked?: boolean): Promise<{ mine: string[]; ranked: RankedServer[] }>;
  /** The browser's own copy, asking no relay. Optional. */
  peek?(): Promise<DriveState>;
  setServers(servers: string[]): Promise<string[]>;
  /** The account's key, for a server's list of what it holds (BUD-02). Optional: without it, "From other apps" is empty. */
  pubkey?(): Promise<string>;
  /** One page of BitRelay's list of this key's files (GET /v1/me/files), signed by the worker. Optional. */
  relayFiles?(cursor?: string): Promise<{ status: number; body: unknown }>;
}

/** A file on one of the person's servers that their Drive doesn't name: put there by another app. */
export interface OtherFile extends ListedBlob {
  server: string;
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

export function createFiles(store: FilesStore, options: FilesOptions = {}) {
  let state: DriveState = { folders: [], settings: { autoPaySats: 0 }, offline: false, unsaved: false };
  let drive: Drive = createDrive([]);
  let servers: string[] = [];
  /** Whether the account's own server list was read from a relay that answered. Until it is, it is never replaced. */
  let serversRead = false;
  /** When the list was last asked for, whether or not a relay answered. */
  let serversAskedAt = 0;
  let ranked: RankedServer[] = [];

  const persist = async (): Promise<void> => {
    const changes = drive.takeChanges();
    if (changes.save.length === 0 && changes.remove.length === 0) return;
    state = await store.save({ save: changes.save, remove: changes.remove });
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
      state = await store.load();
      drive = createDrive(state.folders);
      if (o.servers !== false) await this.loadServers();
      return state;
    },
    /** The account's own server list. Until it is read, nothing is uploaded. */
    async loadServers(): Promise<string[]> {
      serversAskedAt = Date.now();
      try {
        servers = (await store.servers()).mine;
        serversRead = true;
      } catch {
        // No relay answered: what is known stays, and nothing is written over a list that couldn't be read.
      }
      return servers;
    },
    /**
     * The list read again where it may have changed elsewhere: none is known, or it was last asked for longer ago than
     * `maxAgeMs`. For a Drive held open between requests.
     */
    async freshServers(maxAgeMs: number): Promise<void> {
      if (servers.length === 0 || Date.now() - serversAskedAt > maxAgeMs) await this.loadServers();
    },
    /** Every address the Drive has cause to reach: the person's own list, and the servers that hold their files now. */
    reaches: (): string[] => [...new Set([...servers, ...drive.folders().flatMap((folder) => folder.files.flatMap((file) => file.servers))])],
    /** The account's own server list was read, so it may be changed. */
    serversRead: (): boolean => serversRead,
    /** What the browser holds, shown at once while `open` reads relays. Nothing is written from it. */
    async peek(): Promise<DriveState | null> {
      if (!store.peek) return null;
      state = await store.peek();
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

    /** Save a file into a folder: sealed first if private, uploaded to the first server, and to a second where there is one. */
    async put(folderId: string, file: { name: string; type: string; bytes: Uint8Array }, how: { private: boolean; /** Many at once: the index is written by `keep`, not after each file. */ keepLater?: boolean }): Promise<DriveFile> {
      if (servers.length === 0) throw new DriveError("Choose a file server first.");
      if (file.bytes.length > DRIVE_LIMITS.fileBytes) throw new DriveError("That file is larger than 50 MB, which is the most this can save.");
      drive.folder(folderId);
      const sealed = how.private ? await sealFile(file.bytes) : null;
      const body = sealed ? sealed.sealed : file.bytes;
      const sha256 = await sha256Hex(body);
      // To a server a private file is bytes of no kind: its type would say what it is.
      const sentAs = sealed ? "application/octet-stream" : file.type || "application/octet-stream";
      const held: string[] = [];
      let last: unknown = null;
      for (const server of servers) {
        if (held.length >= 2) break;
        try {
          await uploadBlob(server, body, sentAs, sha256, store.auth, pay(server));
          held.push(server);
        } catch (err) {
          last = err;
          // The first server is the one that must have it. A second copy is a kindness.
          if (held.length === 0 && server === servers[servers.length - 1]) throw err;
        }
      }
      if (held.length === 0) throw last instanceof Error ? last : new BlossomError("refused", "No server would take the file.");
      const added = drive.addFile(folderId, { name: file.name, sha256, size: body.length, type: file.type || "application/octet-stream", servers: held, ...(sealed ? { key: sealed.key } : {}) });
      if (!how.keepLater) await persist();
      return added;
    },
    /** Writes what `keepLater` left unwritten. */
    keep: (): Promise<void> => persist(),
    /**
     * A folder for one save of many files (docs/files.md F6d): under the site's own, by the name given. A folder holds
     * so many files and no more (DRIVE_LIMITS), so the next is "Name 2", then on; one with room is used again.
     */
    async batchFolder(origin: string, name: string): Promise<DriveFolder> {
      const under = drive.worldFolder(origin).id;
      const clean = cleanFileName(name) || "Files";
      for (let n = 1; ; n++) {
        const called = n === 1 ? clean : `${[...clean].slice(0, DRIVE_LIMITS.nameChars - 5).join("")} ${n}`;
        const had = drive.children(under).find((f) => f.name === called);
        if (had && had.files.length >= DRIVE_LIMITS.filesPerFolder) continue;
        const folder = had ?? drive.createFolder(under, called);
        await persist();
        return folder;
      }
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
      const made = drive.createFolder(parent, name);
      await persist();
      return made;
    },
    async worldFolder(origin: string): Promise<DriveFolder> {
      const found = drive.worldFolder(origin);
      await persist();
      return found;
    },
    async rename(target: { file: string } | { folder: string }, name: string): Promise<void> {
      "file" in target ? drive.renameFile(target.file, name) : drive.renameFolder(target.folder, name);
      await persist();
    },
    async move(target: { file: string } | { folder: string }, to: string): Promise<void> {
      "file" in target ? drive.moveFile(target.file, to) : drive.moveFolder(target.folder, to);
      await persist();
    },
    async copy(fileId: string, to: string): Promise<DriveFile> {
      const copy = drive.copyFile(fileId, to);
      await persist();
      return copy;
    },
    /** Remove a file or a folder. The index first, so it is gone for the person; then the bytes, from their servers. */
    async remove(target: { file: string } | { folder: string }): Promise<void> {
      const blobs = "file" in target ? [drive.deleteFile(target.file)].filter((blob): blob is DriveFile => !!blob) : drive.deleteFolder(target.folder);
      await persist();
      await forget(blobs);
    },
    /**
     * "From other apps" (the Drive everywhere, 2026-12-17): what the person's servers hold for their key that the Drive
     * doesn't name. BitRelay's own list for blossom.bitblocks.network, BUD-02 elsewhere. A server that won't say is
     * left out, and named in `unlisted`.
     */
    async others(): Promise<{ files: OtherFile[]; unlisted: string[] }> {
      const named = new Set<string>();
      for (const folder of drive.folders()) for (const file of folder.files) named.add(file.sha256);
      const files: OtherFile[] = [];
      const unlisted: string[] = [];
      for (const server of servers) {
        try {
          let listed: ListedBlob[] = [];
          if (server === SUGGESTED_SERVER && store.relayFiles) {
            let cursor: string | undefined;
            for (let page = 0; page < 50; page++) {
              const got = await store.relayFiles(cursor);
              if (got.status !== 200 || !got.body || typeof got.body !== "object") throw new Error("not listed");
              const body = got.body as { items?: unknown; nextCursor?: unknown };
              listed.push(...readListed(body.items, server));
              cursor = typeof body.nextCursor === "string" && body.nextCursor ? body.nextCursor : undefined;
              if (!cursor) break;
            }
          } else if (store.pubkey) listed = await listBlobs(server, await store.pubkey(), store.auth);
          for (const blob of listed) if (!named.has(blob.sha256) && !files.some((f) => f.sha256 === blob.sha256)) files.push({ ...blob, server });
        } catch {
          unlisted.push(server);
        }
      }
      return { files: files.sort((a, b) => b.uploaded - a.uploaded), unlisted };
    },
    /** Takes a file from another app into the Drive, in a folder, under a name: public, as it already is. */
    async adopt(other: OtherFile, folderId: string, name: string): Promise<DriveFile> {
      drive.folder(folderId);
      const added = drive.addFile(folderId, { name, sha256: other.sha256, size: other.size, type: other.type || "application/octet-stream", servers: [other.server] });
      await persist();
      return added;
    },
    /** A private copy of another app's file, sealed and saved in a folder. The original stays where it was. */
    async sealCopy(other: OtherFile, folderId: string, name: string): Promise<DriveFile> {
      const bytes = await downloadBlob(other.server, other.sha256, store.auth);
      return this.put(folderId, { name, type: other.type, bytes }, { private: true });
    },
    /** Deletes another app's file from its server (BUD-12). */
    async removeOther(other: OtherFile): Promise<boolean> {
      return deleteBlob(other.server, other.sha256, store.auth);
    },
    /**
     * Makes a private file public where it is (the Drive API's share): opened, saved again as plain bytes on its first
     * server, and the sealed bytes deleted. The link anyone can fetch it at. A public file just gives its link.
     */
    async share(fileId: string): Promise<string> {
      const { file } = drive.find(fileId);
      if (file.key) {
        const { bytes, type } = await this.get(fileId);
        const sha256 = await sha256Hex(bytes);
        const server = file.servers[0]!;
        await uploadBlob(server, bytes, type || "application/octet-stream", sha256, store.auth, pay(server));
        const old = drive.replaceBlob(fileId, { sha256, size: bytes.length, servers: [server] });
        await persist();
        if (old) await forget([old]);
      }
      return this.link(fileId)!;
    },
    /** Makes a public file private where it is: sealed, saved on its first server, and the plain bytes deleted. */
    async unshare(fileId: string): Promise<void> {
      const { file } = drive.find(fileId);
      if (file.key) return;
      const { bytes } = await this.get(fileId);
      const sealed = await sealFile(bytes);
      const sha256 = await sha256Hex(sealed.sealed);
      const server = file.servers[0]!;
      await uploadBlob(server, sealed.sealed, "application/octet-stream", sha256, store.auth, pay(server));
      const old = drive.replaceBlob(fileId, { sha256, size: sealed.sealed.length, servers: [server], key: sealed.key });
      await persist();
      if (old) await forget([old]);
    },
    /** Where a server's bytes are named in the Drive, by their hash: the file and the folders down to it. */
    find: (sha256: string) => drive.findBlob(sha256),
    usage: () => drive.usage(),
    ROOT
  };
}

export type Files = ReturnType<typeof createFiles>;
