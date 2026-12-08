/**
 * What a page needs from accounts without making or opening one (2026-12-08): checking a login name and reading a
 * recovery export. Nothing here derives a key, so a page that imports only this brings no Argon2id and no wordlist.
 * Everything here is also exported by the account entry.
 */
export { isValidLoginName, LoginNameError, normalizeLoginName } from "./loginName.js";
export { parseRecoveryExport, RecoveryExportParseError } from "./exportImport.js";
export type { RecoveryExportFile } from "./exportImport.js";
export type { ReplicaHealthResult } from "./health.js";
