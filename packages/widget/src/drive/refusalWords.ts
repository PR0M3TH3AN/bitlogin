import type { ServerSays } from "./blossom.js";
import { SUGGESTED_SERVER } from "./tree.js";

/** What a file server is called to a person. */
export const serverName = (server: string): string => (server === SUGGESTED_SERVER ? "BitRelay" : new URL(server).host);

/** What BitRelay keeps for somebody who has claimed its larger storage. With less than that, there is more to get. */
const CLAIMED_ROOM = 25_000_000;
/** Above this, a file counts towards a smaller number a day at BitRelay, and smaller ones may still be taken. */
const SMALL_FILE = 100_000;

/** A size as a person says it: "2 MB", "2.4 MB", "14 MB". */
function plainSize(bytes: number): string {
  const [unit, name] = bytes >= 1_000_000_000 ? [1_000_000_000, "GB"] : bytes >= 1_000_000 ? [1_000_000, "MB"] : bytes >= 1000 ? [1000, "KB"] : [1, "bytes"];
  const value = bytes / (unit as number);
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${name}`;
}

/** When a server's day starts again, where it says so: in minutes under an hour, else in hours, and never sooner than that. */
function again(after: number | undefined): string {
  if (after === undefined) return "Try again tomorrow.";
  const minutes = Math.max(1, Math.ceil(after / 60));
  if (minutes < 60) return `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  const hours = Math.ceil(after / 3600);
  return `Try again in ${hours} ${hours === 1 ? "hour" : "hours"}.`;
}

/**
 * Why a server didn't take a file, and what helps, from the word it gives for a program to read: its storage is full,
 * its day is used up, or the file is too large. Null where it gave none, or one not known here: then its own words are
 * shown. `more`: the person can get more storage there, for free.
 */
export function refusalWords(server: string, says: ServerSays, size: number): { words: string; more?: true } | null {
  const name = serverName(server);
  switch (says.code) {
    case "room-full":
      return server === SUGGESTED_SERVER && says.room && says.room.of < CLAIMED_ROOM
        ? { words: `Your ${name} storage is full. Get more for free in My account, or delete something.`, more: true }
        : { words: `Your ${name} storage is full. Delete something, then try again.` };
    case "file-size": {
      if (!says.limit) return { words: `This file is too large for ${name}.` };
      const [file, most] = [plainSize(size), plainSize(says.limit)];
      return { words: `This file is ${file === most ? "just over " : ""}${file}. ${name} takes files up to ${most}.` };
    }
    case "daily-key":
      return { words: size > SMALL_FILE ? `${name} takes no more large files from you today. ${again(says.after)} Files under 100 KB may still go.` : `${name} takes no more files from you today. ${again(says.after)}` };
    case "daily-network":
      return { words: `Too many files were saved from the network you're on today. ${again(says.after)}` };
    case "daily-all":
      return { words: `${name} takes no more files from anyone today. ${again(says.after)}` };
    case "pool-full":
      return { words: `${name} has no space for new files right now. Try again later.` };
    case "busy":
      return { words: `${name} is still busy with this file. Try again in a minute.` };
    default:
      return null;
  }
}
