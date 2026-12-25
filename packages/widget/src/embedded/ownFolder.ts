/**
 * A site's own worlds in the person's files (docs/own-files.md): which sites may ask for it. Exact addresses, never a
 * family's: another address, or other words in the question, is a new question for the owner (2026-12-24, "Yes, use
 * those words", for the Forge alone).
 */
export const OWN_FOLDER_SITES: readonly string[] = ["https://forge.bitblocks.network"];
export const mayHaveOwnFolder = (site: unknown): site is string => typeof site === "string" && OWN_FOLDER_SITES.includes(site);

/** The one permission, in the owner's own words (2026-12-24): everywhere it is asked, listed or taken back. */
export const FOLDER_WORDS = {
  line: "Save your worlds in your files, in a folder of their own",
  small: "For this it sees only the files it made. It can save by itself while its page is open. It can't make them public or pay for storage."
} as const;

/** Below them, only to somebody whose list of file servers was read and is empty: BitRelay goes on it with their Allow, and with nothing else. */
export const FOLDER_SERVER_LINE = "Your files are kept on BitRelay. You can choose another place under Files.";
export const FOLDER_UNREAD = "Your list of servers couldn't be read. Try again, or choose a place yourself under Files.";
