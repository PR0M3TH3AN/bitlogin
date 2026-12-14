/**
 * The one-time key a signer frame gives BitLogin's window for its hello (docs/pair-a-headset.md, 2026-12-07 and
 * 2026-12-14).
 *
 * A window says hello every 350 ms until it hears back, and keeps the first answer: every hello with one word gets the
 * one key, so a grant is never sealed to a key let go between two hellos. And a key lives in the frame's worker. When
 * that worker goes (the frame reloads what it holds: its world said its application's set after the hello, it signed
 * out, it was locked), the key goes with it, and is forgotten here: the next hello gets a fresh one, which the window
 * seals to, never the one that can no longer be opened.
 */
export interface HelloKeys {
  /** The key for this window's word: the one begun for it, or a new one. */
  for(nonce: string, from: unknown): Promise<string>;
  /** The worker the keys lived in is gone: none is given again. */
  forget(): void;
}

export function createHelloKeys(begin: () => Promise<string>): HelloKeys {
  let begun: { nonce: string; from: unknown; key: Promise<string> } | null = null;
  return {
    for(nonce, from) {
      if (!begun || begun.nonce !== nonce || begun.from !== from) {
        const key = begin();
        const mine = { nonce, from, key };
        begun = mine;
        // A key that couldn't be begun is begun again at the next hello.
        key.catch(() => {
          if (begun === mine) begun = null;
        });
      }
      return begun.key;
    },
    forget() {
      begun = null;
    }
  };
}
