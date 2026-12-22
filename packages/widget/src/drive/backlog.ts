import { backlogSite, readBacklog, type BacklogRequest, type BacklogResult } from "../embedded/backlog.js";
import { createFiles, type FilesStore } from "./files.js";
import { DRIVE_LIMITS, SUGGESTED_SERVER } from "./tree.js";

type Export = Extract<BacklogRequest, { op: "export" }>;
/** Only the account page holds this store. Never use the wallet or a caller-supplied destination. */
export async function prepareBacklogExport(session: { drive: FilesStore; getPublicKey(): Promise<string> }, site: string, request: Export) {
  const req = readBacklog(structuredClone(request));
  if (!backlogSite(site) || req?.op !== "export" || req.owner !== (await session.getPublicKey())) throw new Error("Wrong account or site.");
  const servers = [...(await session.drive.servers()).mine];
  if (!servers.length) throw new Error("Choose a Blossom server in Files first.");
  if (servers.every((server) => server === SUGGESTED_SERVER) && req.bytes.length + 28 > 2_000_000)
    throw new Error("Split this export into files of at most 1,999,972 bytes for BitRelay.");
  let used = false;
  return {
    servers: [...servers],
    async save(): Promise<BacklogResult> {
      if (used) throw new Error("Review expired.");
      used = true;
      if (req.owner !== (await session.getPublicKey())) throw new Error("Account changed.");
      const files = createFiles(session.drive);
      const state = await files.open();
      if (state.offline || state.unsaved || JSON.stringify(files.servers()) !== JSON.stringify(servers))
        throw new Error("Check your Drive and review the export again.");
      let agents = "";
      const file = await files.put(
        // The folders are made in memory, and the index is saved together with the file only after a successful upload.
        (drive) => {
          const parent = drive.worldFolder(site);
          const folder = drive.children(parent.id).find((f) => f.name === "Agents" && !f.world) ?? drive.createFolder(parent.id, "Agents");
          if (folder.name !== "Agents" || folder.files.length >= DRIVE_LIMITS.filesPerFolder) throw new Error("Check your Agents folder.");
          return (agents = folder.id);
        },
        { name: req.name, type: req.name === "backlog.json" ? "application/json" : "text/markdown", bytes: req.bytes },
        { private: true }
      );
      const saved = files.state();
      if (
        saved.unsaved ||
        saved.offline ||
        !file.key ||
        !saved.folders.some((f) => f.id === agents && f.files.some((x) => x.id === file.id && x.key === file.key && x.sha256 === file.sha256))
      )
        throw new Error("Drive sync incomplete. Check Files before retrying.");
      return { saved: { name: file.name, size: req.bytes.length, private: true } };
    }
  };
}
