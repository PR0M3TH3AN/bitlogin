/**
 * BitRelay taking connections and answering nothing (found by BitRelay's session, 2026-12-22). It is one more copy, so
 * nothing may hang on it: not a new account, a sign-in, a password change or a recovery. Nothing is written there then,
 * as it may hold an account. A relay that is counted still stops all of them.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockRelay } from "../test-support/mockRelay.js";
import { UNCOUNTED_VAULT_RELAYS } from "../nostr/bootstrap.js";
import { generatePassphrase } from "./passphrase.js";
import { registerAccount } from "./create.js";
import { loginWithPassword } from "./login.js";
import { changePassword } from "./changePassword.js";
import { completeRecoveryWithNewCredentials, recoverWithPhrase } from "./recover.js";

const timeoutMs = 1500;

describe("a stalled relay", () => {
  let relays: MockRelay[] = [];
  let vaultRelayUrls: string[] = [];
  const list = UNCOUNTED_VAULT_RELAYS as string[];
  beforeEach(async () => {
    relays = await Promise.all([1, 2, 3, 4].map(() => MockRelay.start()));
    vaultRelayUrls = relays.map((r) => r.url);
    relays[0]!.stalled = true;
  });
  afterEach(async () => {
    list.splice(1);
    await Promise.all(relays.map((r) => r.close()));
  });

  it("that is one more copy stops nothing", async () => {
    // The stand-in for BitRelay, in the list the pages use.
    list.push(relays[0]!.url);
    const loginName = "stalled-extra";
    const [first, second, third] = [generatePassphrase().secret, generatePassphrase().secret, generatePassphrase().secret];
    const made = await registerAccount({ loginName, password: first, vaultRelayUrls, timeoutMs });
    await changePassword({ loginName, oldPassword: first, newPassword: second, vaultRelayUrls, timeoutMs });
    await expect(loginWithPassword({ loginName, password: first, vaultRelayUrls: vaultRelayUrls.slice(1), timeoutMs })).rejects.toThrow();
    expect((await loginWithPassword({ loginName, password: second, vaultRelayUrls, timeoutMs })).everydayPublicKey).toBe(made.everydayPublicKey);
    const recovered = await recoverWithPhrase({ phrase: made.recoveryPhrase, vaultRelayUrls, discoveryRelayUrls: vaultRelayUrls, timeoutMs });
    await completeRecoveryWithNewCredentials({ recovered, newLoginName: loginName, newPassword: third, vaultRelayUrls, timeoutMs });
    expect((await loginWithPassword({ loginName, password: third, vaultRelayUrls, timeoutMs })).everydayPublicKey).toBe(made.everydayPublicKey);
  }, 120_000);

  it("that is one more copy costs a sign-in a moment, and two cost no more than one", async () => {
    list.push(relays[0]!.url, relays[1]!.url);
    const password = generatePassphrase().secret;
    await registerAccount({ loginName: "stalled-wait", password, vaultRelayUrls: vaultRelayUrls.slice(2) });
    const took = async () => {
      const at = Date.now();
      await loginWithPassword({ loginName: "stalled-wait", password, vaultRelayUrls });
      return Date.now() - at;
    };
    // The usual wait for a relay is 8 s.
    expect(await took()).toBeLessThan(5000);
    relays[1]!.stalled = true;
    expect(await took()).toBeLessThan(5000);
  }, 90_000);

  it("where only it has the account, it is given its time", async () => {
    list.push(relays[0]!.url);
    relays[0]!.stalled = false;
    const password = generatePassphrase().secret;
    const made = await registerAccount({ loginName: "stalled-only", password, vaultRelayUrls });
    for (const relay of relays.slice(1)) relay.wipeAllData();
    relays[0]!.eoseDelayMs = 4000;
    expect((await loginWithPassword({ loginName: "stalled-only", password, vaultRelayUrls })).everydayPublicKey).toBe(made.everydayPublicKey);
  }, 90_000);

  it("of one's own stops no password change", async () => {
    const loginName = "stalled-own";
    const [first, second] = [generatePassphrase().secret, generatePassphrase().secret];
    await registerAccount({ loginName, password: first, vaultRelayUrls: vaultRelayUrls.slice(1), timeoutMs });
    await changePassword({ loginName, oldPassword: first, newPassword: second, vaultRelayUrls, uncounted: [relays[0]!.url], timeoutMs });
    await loginWithPassword({ loginName, password: second, vaultRelayUrls: vaultRelayUrls.slice(1), timeoutMs });
  }, 90_000);

  it("that is counted still stops a new account: it may hold one", async () => {
    await expect(registerAccount({ loginName: "stalled-counted", password: generatePassphrase().secret, vaultRelayUrls, timeoutMs })).rejects.toThrow(/didn't finish answering/u);
  }, 90_000);
});
