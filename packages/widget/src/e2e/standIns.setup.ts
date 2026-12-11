/**
 * Vitest setup for every test file (vitest.config.ts): an e2e file's browsers reach the stand-in relays only, and a
 * test that reached any other fails. See e2e/standIns.ts. Unit test files are left alone: Playwright isn't loaded.
 */
import { afterEach, beforeAll, expect } from "vitest";
import { guardPlaywright, takeOutside } from "./standIns.js";

const isE2e = () => /\.e2e\.test\.ts$/u.test(expect.getState().testPath ?? "");

beforeAll(async () => {
  if (isE2e()) await guardPlaywright();
});

afterEach(() => {
  if (!isE2e()) return;
  expect(takeOutside(), "relays reached outside the stand-ins (e2e/standIns.ts)").toEqual([]);
});
