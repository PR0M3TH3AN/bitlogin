/**
 * Relays and browsers that take only so many connections (2026-12-22). Brave lets one site hold thirty, and frees a
 * place only once the relay has answered the close; some relays take one connection from a caller at a time. Neither
 * may be read as a relay without a copy, or cost a copy that is being sent.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { MockRelay } from "../test-support/mockRelay.js";
import { RelayConnection } from "../nostr/relay.js";
import { changePassword } from "./changePassword.js";
import { registerAccount, type RegisterAccountResult } from "./create.js";
import { checkReplicaHealth } from "./health.js";
import { generatePassphrase } from "./passphrase.js";
import { rebroadcastCapsules } from "./repair.js";

const RELAYS = 13;
const KEPT = 11;
const TIMEOUT = 60_000;

describe("where only so many connections are taken", () => {
  const Real = globalThis.WebSocket;
  let relays: MockRelay[] = [];
  let urls: string[] = [];
  let kept: RelayConnection[] = [];
  let refused = 0;
  let password = "";
  let made: RegisterAccountResult;

  /** Thirty at a time, as Brave: the next fails at once. A close takes a moment, as it does over a network. */
  function capped(most: number) {
    let open = 0;
    globalThis.WebSocket = class extends Real {
      constructor(url: string | URL) {
        const over = open >= most;
        super(over ? "ws://127.0.0.1:9" : url);
        if (over) {
          refused++;
          return;
        }
        open++;
        this.addEventListener("close", () => open--);
      }
      override close() {
        setTimeout(() => super.close(), 150);
      }
    } as typeof WebSocket;
  }

  beforeEach(async () => {
    relays = await Promise.all(Array.from({ length: RELAYS }, () => MockRelay.start()));
    urls = relays.map((r) => r.url);
    password = generatePassphrase().secret;
    made = await registerAccount({ loginName: "capped", password, vaultRelayUrls: urls });
    refused = 0;
    capped(30);
    // What a signed-in page keeps open.
    kept = urls.slice(0, KEPT).map((url) => new RelayConnection(url));
    await Promise.all(kept.map((conn) => conn.connect()));
  }, TIMEOUT);

  afterEach(async () => {
    for (const conn of kept) conn.close();
    await new Promise((resolve) => setTimeout(resolve, 400));
    globalThis.WebSocket = Real;
    await Promise.all(relays.map((r) => r.close()));
  });

  it("the backup check finds both copies on every relay that has them", async () => {
    const health = await checkReplicaHealth({ relayUrls: urls, credentialEvent: made.credentialEvent, recoveryEvent: made.recoveryEvent });
    expect(health.credentialCurrentCount).toBe(RELAYS);
    expect(health.recoveryCurrentCount).toBe(RELAYS);
    expect(refused).toBe(0);
  }, TIMEOUT);

  it("sending both copies again reaches every relay", async () => {
    for (const relay of relays) relay.wipeAllData();
    const sent = await rebroadcastCapsules({ relayUrls: urls, credentialEvent: made.credentialEvent, recoveryEvent: made.recoveryEvent });
    expect(sent.credentialAcknowledgedCount).toBe(RELAYS);
    expect(sent.recoveryAcknowledgedCount).toBe(RELAYS);
    expect(refused).toBe(0);
  }, TIMEOUT);

  it("a password changed while signed in is kept on every relay", async () => {
    const changed = await changePassword({ loginName: "capped", oldPassword: password, newPassword: generatePassphrase().secret, vaultRelayUrls: urls });
    const health = await checkReplicaHealth({ relayUrls: urls, credentialEvent: changed.newCredentialEvent, recoveryEvent: changed.recoveryCapsuleEvent });
    expect(health.credentialCurrentCount).toBe(RELAYS);
    expect(refused).toBe(0);
  }, TIMEOUT);

  it("with a second tab holding places too, the check still finds every copy", async () => {
    capped(30 - 2 * KEPT);
    refused = 0;
    const health = await checkReplicaHealth({ relayUrls: urls, credentialEvent: made.credentialEvent, recoveryEvent: made.recoveryEvent });
    expect(health.credentialCurrentCount).toBe(RELAYS);
    expect(health.recoveryCurrentCount).toBe(RELAYS);
    // Never more than a few at a time, those still closing included.
    expect(refused).toBe(0);
  }, TIMEOUT);

  it("a relay that refuses one connection is asked once more; one that refuses every time is said not to answer", async () => {
    const turnsAway: Server[] = [];
    /** A relay in front of `relays[i]`'s data that answers 503 to the first `times` connections. */
    const behind = async (times: number) => {
      let left = times;
      const server = createServer();
      const wss = new WebSocketServer({ noServer: true });
      server.on("upgrade", (req, socket, head) => {
        if (left-- > 0) return void socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        wss.handleUpgrade(req, socket, head, (ws) =>
          ws.on("message", (raw) => {
            const [type, id, filter] = JSON.parse(String(raw)) as [string, string, { authors: string[] }];
            if (type !== "REQ") return;
            for (const event of [made.credentialEvent, made.recoveryEvent]) if (filter.authors.includes(event.pubkey)) ws.send(JSON.stringify(["EVENT", id, event]));
            ws.send(JSON.stringify(["EOSE", id]));
          })
        );
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      turnsAway.push(server);
      return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    };
    const once = await behind(1);
    const always = await behind(Infinity);
    const health = await checkReplicaHealth({ relayUrls: [once, always], credentialEvent: made.credentialEvent, recoveryEvent: made.recoveryEvent });
    expect(health.relays[0]).toMatchObject({ credential: "current", recovery: "current" });
    expect(health.relays[1]).toMatchObject({ credential: "unreachable", recovery: "unreachable" });
    for (const server of turnsAway) (server.closeAllConnections(), server.close());
  }, TIMEOUT);
});
