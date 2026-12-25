/**
 * A site's own worlds in the person's files (docs/own-files.md): which sites may ask for it. Exact addresses, never a
 * family's: another address, or other words in the question, is a new question for the owner (2026-12-24, "Yes, use
 * those words", for the Forge alone).
 */
export const OWN_FOLDER_SITES: readonly string[] = ["https://forge.bitblocks.network"];
export const mayHaveOwnFolder = (site: unknown): site is string => typeof site === "string" && OWN_FOLDER_SITES.includes(site);
