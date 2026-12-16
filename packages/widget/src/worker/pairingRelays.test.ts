/**
 * Relays that are down never slow a code (2026-12-16). In BitLogin's list, relay.mostr.pub answered 301,
 * nostr-pub.wellorder.net 503 and nostr.oxtr.dev 502, and each was asked again about once a second while a code was up.
 */
import { createServer as createHttpServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LISTEN_GRACE_MS, listen } from "./pairing.js";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  vi.unstubAllGlobals();
});

/**
 * A socket refused at its handshake, as a browser has it: "error", then "close". Node's own fires "error" alone, and the
 * relay's connection is then never asked again, which no browser does.
 */
const asBrowsersDo = () => {
  const NodeWebSocket = globalThis.WebSocket;
  class BrowserWebSocket extends NodeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener("error", () => queueMicrotask(() => this.dispatchEvent(new Event("close"))));
    }
  }
  vi.stubGlobal("WebSocket", BrowserWebSocket);
};

const portOf = (server: Server) => (server.address() as { port: number }).port;

describe("relays that are down never slow a code", () => {
  it("one that answers 503 is asked again less and less often, not every few seconds", async () => {
    let asked = 0;
    const down = createHttpServer((_req, res) => {
      asked++;
      res.writeHead(503).end();
    });
    down.on("upgrade", (_req, socket: Socket) => {
      asked++;
      socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    });
    await new Promise<void>((done) => down.listen(0, "127.0.0.1", () => done()));
    closing.push(() => new Promise((done) => down.close(() => done(undefined))));
    asBrowsersDo();
    // Asked every 50 ms with no back-off, about 40 times in two seconds; backing off to 400 ms at most, under ten.
    const close = await listen([`${"ws"}://127.0.0.1:${portOf(down)}`], { kinds: [27304] }, () => {}, 50, 400);
    closing.push(close);
    expect(close.reached).toBe(0);
    await new Promise((done) => setTimeout(done, 2000));
    expect(asked).toBeGreaterThan(1);
    expect(asked).toBeLessThan(10);
  }, 20_000);

  it("one that never answers holds nothing up once another is listening", async () => {
    // Two relays stood in: one opens at once; the other never answers, as a relay that drops the handshake.
    class StandInSocket extends EventTarget {
      readyState = 0;
      constructor(readonly url: string) {
        super();
        if (url.includes("answers")) setTimeout(() => ((this.readyState = 1), this.dispatchEvent(new Event("open"))), 10);
      }
      send(): void {}
      close(): void {}
    }
    vi.stubGlobal("WebSocket", StandInSocket);
    const started = Date.now();
    const close = await listen(["wss://answers.relay.test", "wss://silent.relay.test"], { kinds: [27304] }, () => {});
    closing.push(close);
    const took = Date.now() - started;
    expect(close.reached).toBe(1);
    // The silent relay's own limit is 8 s: the listener is back well before it.
    expect(took).toBeLessThan(LISTEN_GRACE_MS + 2000);
  }, 20_000);
});
