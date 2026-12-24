import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { headersInNames } from "../../scripts/keep-hashed.mjs";

export default defineConfig({
  // A browser keeps these files, and the headers they came with: changed headers in vercel.json make new names.
  plugins: [headersInNames(JSON.parse(readFileSync(resolve(__dirname, "../../vercel.json"), "utf8")))],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    lib: {
      // Independent entry points, each a self-contained ES module with a fixed,
      // non-hashed filename: bitlogin.js (main thread) and cryptoWorker.js (worker).
      // workerClient.ts resolves the worker's URL at runtime relative to its own
      // import.meta.url, so both files just need to be deployed side by side --
      // at any path, not necessarily the site root (see workerClient.ts comment).
      //
      // bitlogin-session.js is the lightweight, read-only identity reader
      // (session.ts): a few KB with no worker/wasm, for pages that only need to
      // show who is signed in. It is dependency-free by design so it does not
      // share a chunk with the widget.
      entry: {
        bitlogin: resolve(__dirname, "src/index.ts"),
        cryptoWorker: resolve(__dirname, "src/worker/cryptoWorker.ts"),
        "bitlogin-session": resolve(__dirname, "src/session.ts"),
        // Headless signer (restore + sign, no element/DOM). Loads cryptoWorker.js
        // at runtime like bitlogin.js, so deploy them together.
        "bitlogin-headless": resolve(__dirname, "src/headless.ts"),
        // The sign-in window's two halves (docs/sign-in-window.md): the embedded
        // signer, which is the whole of a page with no interface, and what the
        // window's page uses to find it and hand over.
        "bitlogin-signer": resolve(__dirname, "src/embedded/signer.ts"),
        "bitlogin-window": resolve(__dirname, "src/embedded/window.ts"),
        // For an application that signs in through the window (§SW8, §SW9): it
        // embeds the signer, says what it wants, and asks. It holds no key.
        "bitlogin-client": resolve(__dirname, "src/embedded/client.ts"),
        // The ecash wallet (docs/ecash.md), for BitLogin's own pages only. Apart, because it brings the Cashu
        // protocol with it: loaded when a wallet is opened, and by nothing an application vendors.
        "bitlogin-ecash": resolve(__dirname, "src/ecash/index.ts"),
        // The file browser's engine (docs/files.md), for BitLogin's own pages only.
        "bitlogin-files": resolve(__dirname, "src/drive/index.ts"),
        // What the panel's first screen doesn't need (lazy.ts): fetched at idle, and fixed names so that a fetch
        // that failed can be asked for again under a new address. bitlogin.js imports both by these names.
        "bitlogin-passphrase": resolve(__dirname, "src/passphraseEntry.ts"),
        "bitlogin-qr": resolve(__dirname, "src/qr.ts"),
        // The /speed/ page's worker (speedWorker.ts): times BitLogin's two slow hashes on this device. For BitLogin's
        // own page only; nothing an application vendors loads it.
        "bitlogin-speed": resolve(__dirname, "src/speedWorker.ts")
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`
    },
    rollupOptions: {
      output: {
        chunkFileNames: "bitlogin-shared-[hash].js"
      }
    }
  }
});
