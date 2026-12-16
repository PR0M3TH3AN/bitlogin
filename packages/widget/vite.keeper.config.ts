import { defineConfig } from "vite";
import { resolve } from "node:path";

// The lock-keeper (src/worker/keeperWorker.ts) as its own classic script: one IIFE with no imports, so a browser that
// can't load a module SharedWorker, or its chunks, still runs it (docs/backlog/phone-sign-in-reliable.md K1.2).
// Built after vite.config.ts, into the same dist/, which it doesn't empty.
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2022",
    lib: {
      entry: resolve(__dirname, "src/worker/keeperWorker.ts"),
      name: "bitloginLockKeeper",
      formats: ["iife"],
      fileName: () => "bitlogin-lock-keeper.js"
    }
  }
});
