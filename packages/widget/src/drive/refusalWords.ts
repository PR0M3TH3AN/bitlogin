import type { ServerSays } from "./blossom.js";
import { sizeWords, SUGGESTED_SERVER } from "./tree.js";

/** What a file server is called to a person. */
export const serverName = (server: string): string => (server === SUGGESTED_SERVER ? "BitRelay" : new URL(server).host);

/** What BitRelay keeps for somebody who has claimed its larger storage. With less than that, there is more to get. */
const CLAIMED_ROOM = 25_000_000;
/** Above this, a file counts towards a smaller number a day at BitRelay, and smaller ones may still be taken. */
const SMALL_FILE = 100_000;

/** How long until a server's day starts again, where it says so. */
const again = (after: number | undefined): string => {
  if (!after) return "Try again tomorrow.";
  const hours = Math.ceil(after / 3600);
  return hours <= 1 ? "Try again in an hour." : `Try again in ${hours} hours.`;
};

/**
 * Why a server didn't take a file, and what helps, from the word it gives for a program to read: its storage is full,
 * its day is used up, or the file is too large. Null where it gave none, or one not known here: then its own words are
 * shown.
 */
export function refusalWords(server: string, says: ServerSays, size: number): string | null {
  const name = serverName(server);
  switch (says.code) {
    case "room-full":
      return server === SUGGESTED_SERVER && says.room && says.room.of < CLAIMED_ROOM
        ? `Your ${name} storage is full. Delete something, or get more storage for free in My account.`
        : `Your ${name} storage is full. Delete something, then try again.`;
    case "file-size":
      return says.limit ? `That file is too large for ${name}, which takes files up to ${sizeWords(says.limit)}.` : `That file is too large for ${name}.`;
    case "daily-key":
      return size > SMALL_FILE
        ? `${name} takes no more files of this size from you today. ${again(says.after)} A small file may still go now.`
        : `${name} takes no more files from you today. ${again(says.after)}`;
    case "daily-network":
      return `${name} takes no more files from your network today. ${again(says.after)}`;
    case "daily-all":
      return `${name} takes no more files from anyone today. ${again(says.after)}`;
    case "pool-full":
      return `${name} has no space for new files right now. Try again later.`;
    case "busy":
      return `${name} is still busy with this file. Try again in a minute.`;
    default:
      return null;
  }
}
