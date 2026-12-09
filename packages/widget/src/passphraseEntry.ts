/**
 * The passphrase maker on its own, built as bitlogin-passphrase.js (vite.config.ts): a fixed name, so that after a
 * failed fetch lazy.ts can ask for it again under a new address (see `again` there).
 */
export { generatePassphrase } from "@bitlogin/core/account/passphrase";
