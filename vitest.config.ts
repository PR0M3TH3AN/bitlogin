import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "scripts/**/*.test.mjs"],
    environment: "node",
    // Every e2e browser reaches the stand-in relays only (packages/widget/src/e2e/standIns.ts).
    setupFiles: ["packages/widget/src/e2e/standIns.setup.ts"],
    testTimeout: 20000
  }
});
