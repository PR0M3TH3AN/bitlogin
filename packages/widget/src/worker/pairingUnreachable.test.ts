import { describe, expect, it } from "vitest";
import { listen, phonePairing } from "./pairing.js";

// A port nothing listens on: the socket is refused at once. Spelled as the other tests spell a local relay.
const NOBODY = `${"ws"}://127.0.0.1:9`;

describe("a QR shown with no relay to hear its answer (2026-12-16)", () => {
  it("listen says how many relays it reached", async () => {
    const close = await listen([NOBODY], { kinds: [27304] }, () => {});
    expect(close.reached).toBe(0);
    close();
  });

  it("is said at once as unreachable, with no code to show", async () => {
    const phone = phonePairing({ relayUrls: [NOBODY] });
    const shown = await phone.qrShow("https://bitlogin.network");
    expect(shown).toEqual({ unreachable: true });
    expect(phone.qrPoll()).toEqual({ status: "expired" });
    phone.stop();
  }, 30_000);
});
