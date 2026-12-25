/**
 * Signing in a headset from your phone (docs/pair-a-headset.md), over relays: both notes ephemeral (kind 27304),
 * which relays pass on to whoever is listening and keep for nobody. So each side listens live, and the headset says
 * its offer again while it waits.
 *
 * The headset: a one-time key, made here and never shown. Its offer names the code by hash, the site it is at and its
 * label; nothing in it is secret. It listens for notes to that key: the first phone's `found` (a number it shows),
 * then that phone's end or its answer, the sealed hand-off, opened once with the one-time key, which is then dropped.
 *
 * The phone: a throwaway key, so relays never link the person's own key to the headset. It finds offers by the code's
 * hash, sends `found` with a number, and then the end, or the answer.
 */
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, getPublicKeyHex, wipe } from "@bitlogin/core/crypto";
import { RelayConnection, RelayPool, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";
import { deriveArgon2idAt, hexToBytes } from "@bitlogin/core/crypto";
import { ANSWER_TTL_SEC, CREATE_WAIT_SEC, makeCode, makePairSalt, normalizeCode, PAIR_COST, PAIR_KIND, PAIR_TAG, PAIR_TRIED_MOST, PAIR_TTL_SEC, pairHint, pairNumber, pairSecret, readOffer, type PairOffer } from "../embedded/pair.js";
import { openAppHandoff, type SealedHandoff } from "./handoff.js";
import { QR_SETTLE_MS, QR_TAG, QR_TTL_SEC, makeQrSecret, qrNumber, qrTag, qrText } from "../embedded/pairQr.js";
import { readQrAnswer } from "../embedded/pair.js";
import type { AppPermissions } from "../embedded/permissions.js";

type Opened = ReturnType<typeof openAppHandoff>;

/**
 * What an offer names its code by: Argon2id over the code, salted with the offer's own 16 random bytes, in hex. Slow
 * on purpose (embedded/pair.ts): what is published can't be searched for the code while the code lasts. `key` is the
 * key the offer's note is signed with, so a copy of the offer under another key never fits. "" for what isn't a code,
 * a salt or a key.
 */
export async function pairTag(code: unknown, salt: string, key: string): Promise<string> {
  const secret = pairSecret(code);
  if (!secret || !/^[0-9a-f]{32}$/u.test(salt) || !/^[0-9a-f]{64}$/u.test(key)) return "";
  // Bound to the key the offer is signed with: the salt Argon2id runs under is SHA-256(the 16 bytes || that key).
  const bound = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array([...hexToBytes(salt), ...hexToBytes(key)])));
  return Array.from(await deriveArgon2idAt(secret, bound, PAIR_COST), (b) => b.toString(16).padStart(2, "0")).join("");
}
const now = (): number => Math.floor(Date.now() / 1000);

/**
 * How often a listener checks its sockets, and a phone says again what it said (2026-12-07). Notes here are ephemeral:
 * a relay passes one on to whoever is listening that moment and keeps none. A headset whose socket dropped (a Wi-Fi
 * blip, the headset asleep while the person used their phone) heard nothing more for the rest of the code's five
 * minutes, and showed no number: 0 of 4 such runs signed in. Now the socket is opened again, and the phone's note is
 * there to be heard when it is.
 */
export const PAIR_RETRY_MS = 2000;
/** How long a phone says a note again: "found" while the person reads the number and taps it; the answer, a while. */
const FOUND_REPEAT_MS = 90_000;
const ANSWER_REPEAT_MS = 30_000;

/** Listen live on every relay that will connect: each event once. Closed by what it returns. */
/** Closes what `listen` opened; `reached` is how many relays it was listening on when it returned. */
export type Listening = (() => void) & { reached: number };

/**
 * A relay that won't connect is asked again later each time, up to once a minute (2026-12-16: relay.mostr.pub answered
 * 301, nostr-pub.wellorder.net 503 and nostr.oxtr.dev 502, each asked again about once a second while a code was up).
 * Asked at its first chance once it connects again.
 */
export const RETRY_MOST_MS = 60_000;
/**
 * How long `listen` waits for the rest, once one relay is listening (2026-12-16): a relay that never answers holds
 * nothing up for its 8 s, and joins when it can. With none yet, every relay is waited for, so a QR with no relay to
 * hear it is said at once (`reached`).
 */
export const LISTEN_GRACE_MS = 1500;

export async function listen(urls: readonly string[], filter: NostrFilter, onEvent: (event: NostrEvent) => void, retryMs = PAIR_RETRY_MS, mostMs = RETRY_MOST_MS): Promise<Listening> {
  const seen = new Set<string>();
  const connections: RelayConnection[] = [];
  const subs: { close(): void }[] = [];
  let closed = false;
  /** Relays that failed: when each is asked again, and how long it waited last. */
  const later = new Map<RelayConnection, { at: number; wait: number }>();
  const failed = (connection: RelayConnection) => {
    const wait = Math.min((later.get(connection)?.wait ?? retryMs) * 2, mostMs);
    later.set(connection, { at: Date.now() + wait, wait });
  };
  // A socket that dropped is opened again: the connection asks for every subscription again as it opens. A no-op on
  // an open one. One that keeps failing is asked less and less often.
  const watch = setInterval(() => {
    const at = Date.now();
    for (const connection of connections) {
      const next = later.get(connection);
      if (next && at < next.at) continue;
      void connection.connect().then(
        () => later.delete(connection),
        () => failed(connection)
      );
    }
  }, retryMs);
  const opening = urls.map(async (url) => {
    const connection = new RelayConnection(url);
    connections.push(connection);
    try {
      const sub = await connection.subscribeLive(filter, (event) => {
        if (seen.has(event.id)) return;
        seen.add(event.id);
        onEvent(event);
      });
      if (closed) return void sub.close();
      subs.push(sub);
    } catch {
      /* a relay that won't connect is left out, and asked again later */
      failed(connection);
    }
  });
  await new Promise<void>((done) => {
    let grace: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (grace) clearTimeout(grace);
      done();
    };
    void Promise.all(opening).then(finish);
    for (const one of opening)
      void one.then(() => {
        if (subs.length && !grace) grace = setTimeout(finish, LISTEN_GRACE_MS);
      });
  });
  const close = () => {
    closed = true;
    clearInterval(watch);
    for (const sub of subs) sub.close();
    for (const connection of connections) connection.close();
  };
  return Object.assign(close, { reached: subs.length });
}

export const expired = (event: NostrEvent): boolean => {
  const until = Number(event.tags.find((t) => t[0] === "expiration")?.[1]);
  return !Number.isSafeInteger(until) || until <= now();
};

/** "picked": for a guest being secured, the phone typed the number this headset shows, and no other. */
export type HeadsetStatus = "waiting" | "found" | "picked" | "paired" | "ended" | "expired";
export interface HeadsetPairing {
  /** The code to show, as K7QF-3MPX. */
  readonly code: string;
  /** When it stops being offered, in seconds. */
  readonly expires: number;
  state(): { status: HeadsetStatus; number?: number; /** Ended by a phone that couldn't finish, after its person's yes. */ failed?: boolean; opened?: Opened; sealed?: SealedHandoff; /** The whole account, sealed to this page's own worker's key (W1), where the offer asked for it and the phone sent it. */ account?: SealedHandoff; /** Once picked: the phone's throwaway key, which the guest's phrase is sealed to. */ phone?: string };
  /** A note to the phone that typed the right number, and to no other: the guest's phrase, sealed to its key. */
  send(content: string): Promise<void>;
  /** Stop: the one-time key is dropped, and nothing more is heard. */
  cancel(): void;
  /**
   * Way 1, once paired: tell the phone whether the world took it (2026-12-07), so the phone says what happened, not
   * only that it sent. The one-time key is kept for this alone, a minute and a half at most, then dropped.
   */
  tell(signedIn: boolean): Promise<void>;
}

/** How long a paired headset keeps its one-time key to tell the phone how it ended. */
export const TELL_WITHIN_MS = 90_000;

export async function startHeadsetPairing(opts: {
  relayUrls: readonly string[];
  site: string;
  device: string;
  /** How often the offer is said again while it waits. */
  republishMs?: number;
  /** How long the code lasts, in seconds: five minutes, unless a test says less. */
  ttlSec?: number;
  /** For tests only: a code to use, as someone who saw another's would. */
  code?: string;
  /**
   * Way 1: the world's signer's one-time hand-off key. The offer names it, the phone seals to it, and what arrives is
   * kept sealed, unopened, for BitLogin's page to pass to that signer.
   */
  to?: string;
  /**
   * Securing a guest: the number is made here and shown on this headset only, never sent. The phone types it
   * (`pick`), once. Only then is anything sealed to that phone, and only then is its answer heard.
   */
  create?: boolean;
  /** Way 1: what the world's application asks for, for the phone to show and allow in its one Allow. Already read. */
  wants?: AppPermissions;
  /** Way 1: the world asks for a folder of its own in the person's files. Said on the phone, in the same Allow. */
  own?: boolean;
  /**
   * The whole account (W1): this page's own worker's one-time key, and this page's address. With `to`, the phone sends
   * both the world's grant and the account; without, the account alone (BitLogin's own account page).
   */
  account?: { key: string; page: string };
  /**
   * The phone showed the code, and this page read it (docs/phone-shows-the-code.md Q3): the phone's throwaway key and
   * the pairing's secret. Then nothing is offered: the answer is published, sealed to the phone, under the secret's
   * tag, and the number is worked out from the phone's `n` (Q4). Never with `create` (create stays on the typed code).
   */
  qr?: { phoneKey: string; secret: string };
}): Promise<HeadsetPairing> {
  if (opts.qr && opts.create) throw new Error("An account is made from a typed code only.");
  const key = generatePrivateKey();
  const me = getPublicKeyHex(key);
  const signer = new NostrSigner(key.slice());
  const code = opts.qr ? "" : normalizeCode(opts.code) || makeCode();
  const salt = makePairSalt();
  const hash = opts.qr ? "" : await pairTag(code, salt, me);
  const hint = opts.qr ? "" : pairHint(code, salt, me);
  const qrTagged = opts.qr ? await qrTag(opts.qr.secret) : "";
  const expires = now() + Math.min(opts.ttlSec ?? (opts.qr ? QR_TTL_SEC : PAIR_TTL_SEC), opts.qr ? QR_TTL_SEC : PAIR_TTL_SEC);
  const pool = new RelayPool([...opts.relayUrls]);
  let status: HeadsetStatus = "waiting";
  let number: number | undefined;
  /** Ended by a phone that said it couldn't finish. */
  let failed = false;
  let opened: Opened | undefined;
  let kept: SealedHandoff | undefined;
  let keptAccount: SealedHandoff | undefined;
  /** The phone that found it first: the only one heard after. */
  let phone: string | null = null;
  let stopListening: () => void = () => {};
  let timer: ReturnType<typeof setInterval> | null = null;
  let ending: ReturnType<typeof setTimeout> | null = null;

  let dropped = false;
  let telling: ReturnType<typeof setTimeout> | null = null;
  const drop = () => {
    if (dropped) return;
    dropped = true;
    if (telling) clearTimeout(telling);
    pool.closeAll();
    signer.destroy?.();
    wipe(key);
  };
  const stop = (to: HeadsetStatus) => {
    if (status === "paired" || status === "ended" || status === "expired") return;
    status = to;
    if (timer) clearInterval(timer);
    if (ending) clearTimeout(ending);
    stopListening();
    // Paired on BitLogin's own page, with a phone to tell: the key is kept to tell it how it ended, and no longer.
    if (to === "paired" && (opts.to || opts.account) && phone) telling = setTimeout(drop, TELL_WITHIN_MS);
    else drop();
  };
  const offer = () => {
    if (status !== "waiting" && status !== "found") return;
    if (opts.qr) {
      // The answer (Q3), said again while it waits: sealed to the phone, with the secret inside to show the QR was read.
      if (status !== "waiting") return;
      const content = signer.nip44Encrypt(
        opts.qr.phoneKey,
        JSON.stringify({ s: opts.qr.secret, site: opts.site, device: opts.device, ...(opts.to ? { to: opts.to } : {}), ...(opts.wants && opts.to ? { wants: opts.wants } : {}), ...(opts.own && opts.to ? { own: true } : {}), ...(opts.account ? { account: opts.account.key, page: opts.account.page } : {}) })
      );
      void pool.publishAll(signer.signEvent({ kind: PAIR_KIND, created_at: now(), tags: [[QR_TAG, qrTagged], ["expiration", String(expires)]], content }), 4000).catch(() => []);
      return;
    }
    const event = signer.signEvent({
      kind: PAIR_KIND,
      created_at: now(),
      tags: [[PAIR_TAG, hash], ["nswp:origin", opts.site], ["expiration", String(expires)]],
      content: JSON.stringify({ device: opts.device, salt, hint, ...(opts.to ? { to: opts.to } : {}), ...(opts.create ? { create: true } : {}), ...(opts.wants && opts.to ? { wants: opts.wants } : {}), ...(opts.own && opts.to ? { own: true } : {}), ...(opts.account && !opts.create ? { account: opts.account.key, page: opts.account.page } : {}) })
    });
    void pool.publishAll(event, 4000).catch(() => []);
  };

  /** Working out the number from the phone's `n`: one at a time, and only the first is taken. */
  let numbering = false;
  stopListening = await listen(opts.relayUrls, { kinds: [PAIR_KIND], "#p": [me], since: now() - 10 }, (event) => {
    if ((status !== "waiting" && status !== "found" && status !== "picked") || expired(event)) return;
    // Read from the phone whose QR this is, and from no other key.
    if (opts.qr && event.pubkey !== opts.qr.phoneKey) return;
    // The answer: a sealed hand-off, as the window's Allow sends, from the phone that found this.
    let sealed: SealedHandoff | null = null;
    let account: SealedHandoff | null = null;
    try {
      const parsed = JSON.parse(event.content) as Partial<SealedHandoff> & { account?: Partial<SealedHandoff> };
      if (typeof parsed.senderPublicKey === "string" && typeof parsed.payload === "string") sealed = { senderPublicKey: parsed.senderPublicKey, payload: parsed.payload };
      const a = parsed.account;
      if (opts.account && a && typeof a === "object" && typeof a.senderPublicKey === "string" && typeof a.payload === "string") account = { senderPublicKey: a.senderPublicKey, payload: a.payload };
    } catch {
      sealed = null;
    }
    // The whole account alone, for BitLogin's own account page: kept sealed, for this page's worker to open (W5).
    if (!sealed && account && !opts.to) {
      if (status !== "found" || event.pubkey !== phone) return;
      keptAccount = account;
      stop("paired");
      return;
    }
    if (sealed) {
      // For a guest being secured, only after the right number was typed: a phone can't skip it.
      if (status !== (opts.create ? "picked" : "found") || event.pubkey !== phone) return;
      if (opts.to) {
        // Not this page's to open: kept as it came, for the signer it was sealed to. The account beside it, where the
        // phone's account is a whole one, is this page's own (one scan does both, 2026-12-15).
        kept = sealed;
        if (account) keptAccount = account;
        stop("paired");
        return;
      }
      try {
        opened = openAppHandoff(sealed, key);
      } catch {
        return;
      }
      stop("paired");
      return;
    }
    let said: { found?: unknown; end?: unknown; code?: unknown; pick?: unknown };
    try {
      said = JSON.parse(signer.nip44Decrypt(event.pubkey, event.content)) as { found?: unknown; end?: unknown; code?: unknown; pick?: unknown };
    } catch {
      return;
    }
    const qr = opts.qr;
    if (qr && status === "waiting" && !numbering && typeof (said as { n?: unknown }).n === "string" && /^[0-9a-f]{32}$/u.test((said as { n: string }).n)) {
      // Q4: the number from both keys, the signer's key and the phone's `n`, chosen after those were fixed.
      numbering = true;
      void qrNumber(qr.secret, qr.phoneKey, me, opts.to ?? opts.account?.key ?? "", (said as { n: string }).n).then((n) => {
        if (status !== "waiting") return;
        phone = qr.phoneKey;
        number = n;
        status = "found";
      });
      return;
    }
    if (qr && said.end === true && status === "waiting") return stop("ended");
    if (!qr && status === "waiting" && Number.isSafeInteger(said.found) && (said.found as number) >= 10 && (said.found as number) <= 99) {
      // Only a phone that knows the code this headset shows (2026-11-30): the offer is public, and anyone listening
      // could otherwise be "the first phone", and sign this headset in as an account of their own. One that doesn't
      // is not heard: nothing ends and nothing is shown, so it costs the real phone nothing.
      if (normalizeCode(said.code) !== code) return;
      phone = event.pubkey;
      // Securing a guest: the number is this headset's own, and what the phone sent is not used.
      number = opts.create ? pairNumber() : (said.found as number);
      status = "found";
      return;
    }
    if (opts.create && status === "found" && event.pubkey === phone && said.pick !== undefined) {
      // One try. A wrong number ends it: a phone that can't see this headset's screen gets nowhere.
      if (said.pick !== number) return stop("ended");
      status = "picked";
      if (ending) clearTimeout(ending);
      ending = setTimeout(() => stop("expired"), CREATE_WAIT_SEC * 1000);
      return;
    }
    if (said.end === true && event.pubkey === phone) {
      if ((said as { failed?: unknown }).failed === true && (status === "found" || status === "picked")) failed = true;
      stop("ended");
    }
  });
  offer();
  timer = setInterval(offer, opts.republishMs ?? 2000);
  ending = setTimeout(() => stop("expired"), Math.max(0, expires - now()) * 1000);

  return {
    code,
    expires,
    state: () => ({ status, ...(number !== undefined ? { number } : {}), ...(failed ? { failed: true } : {}), ...(opened ? { opened } : {}), ...(kept ? { sealed: kept } : {}), ...(keptAccount ? { account: keptAccount } : {}), ...(status === "picked" && phone ? { phone } : {}) }),
    async send(content) {
      if (status !== "picked" || !phone) throw new Error("No phone typed this headset's number.");
      const event = signer.signEvent({ kind: PAIR_KIND, created_at: now(), tags: [["p", phone], ["expiration", String(now() + ANSWER_TTL_SEC)]], content });
      await pool.publishAll(event, 6000);
    },
    cancel: () => {
      stop("ended");
      drop();
    },
    async tell(signedIn) {
      if (status !== "paired" || dropped || !phone) return;
      try {
        // Sealed to the phone's throwaway key: relays see only that a note passed.
        const content = signer.nip44Encrypt(phone, JSON.stringify({ signedIn }));
        await pool.publishAll(signer.signEvent({ kind: PAIR_KIND, created_at: now(), tags: [["p", phone], ["expiration", String(now() + ANSWER_TTL_SEC)]], content }), 6000);
      } finally {
        drop();
      }
    }
  };
}

export interface PhonePairing {
  /** The offers showing this code, in date: one, or more where another device copied it (refuse them all), or none. */
  find(code: string, opts?: { waitMs?: number; settleMs?: number }): Promise<PairOffer[]>;
  /** Tell the headset a number to show, with the code it shows (sealed to its key), and say the number here: the person taps the same. */
  found(offer: PairOffer): Promise<number>;
  /** A wrong tap, or "Not this one": the headset stops. `failed`: the person said yes, and this phone couldn't do it. */
  end(offer: PairOffer, failed?: boolean): Promise<void>;
  /** The sealed hand-off, to the headset's one-time key; and the whole account, sealed to its page's own key (W1). */
  answer(offer: PairOffer, sealed: SealedHandoff | null, account?: SealedHandoff): Promise<void>;
  /**
   * Securing a guest: send the number the person typed, and wait for what the headset seals to this phone if it was
   * right. Null where nothing came: the number was wrong (the headset stopped), or it didn't answer.
   */
  pick(offer: PairOffer, number: number, opts?: { waitMs?: number }): Promise<string | null>;
  /** Stop saying the last note again, and stop listening for answers to a QR: the pairing is over here. */
  stop(): void;
  /**
   * The phone shows the code (docs/phone-shows-the-code.md Q1): a new secret, the QR's text for this phone's address,
   * and listening for answers to it, for three minutes. A QR shown before is no longer answered.
   */
  /** The QR's text and when it ends; or, where no relay could be reached to hear its answer, `unreachable` (12-16). */
  qrShow(phoneAt: string): Promise<{ text: string; expires: number } | { unreachable: true }>;
  /**
   * What answered the QR shown (Q3): nothing yet, one device, two or more (all refused), or nothing in time. Once one
   * or more answered and 2 s passed, listening stops.
   */
  qrPoll(): { status: "waiting" | "found" | "two" | "expired"; offers?: PairOffer[] };
  /**
   * What the headset said once it had the answer (2026-12-07): true, the world took it and is signed in; false, it
   * didn't; null, nothing came within `waitMs`. Heard from the moment the answer was sent.
   */
  outcome(offer: PairOffer, opts?: { waitMs?: number }): Promise<boolean | null>;
}

export function phonePairing(opts: { relayUrls: readonly string[] }): PhonePairing {
  // A throwaway key for this pairing alone: relays never see the person's own key beside the headset's.
  const signer = new NostrSigner(generatePrivateKey());
  /** The code the person gave, for the offers it was found to fit: sent only to those, sealed to their own key. */
  const codes = new Map<string, string>();
  /** What each headset said after its answer, listened for before the answer went. */
  const outcomes = new Map<string, { said: boolean | null; heard: Promise<void>; close: () => void; hear: () => void }>();
  const listenForOutcome = async (offer: PairOffer) => {
    if (outcomes.has(offer.id)) return;
    let hear = () => {};
    const entry = { said: null as boolean | null, heard: new Promise<void>((done) => (hear = done)), close: () => {}, hear: () => hear() };
    outcomes.set(offer.id, entry);
    entry.close = await listen(opts.relayUrls, { kinds: [PAIR_KIND], "#p": [signer.getPublicKey()], since: now() - 10 }, (event) => {
      if (event.pubkey !== offer.key || expired(event)) return;
      try {
        const said = JSON.parse(signer.nip44Decrypt(offer.key, event.content)) as { signedIn?: unknown };
        if (typeof said.signedIn !== "boolean") return;
        entry.said = said.signedIn;
        entry.hear();
      } catch {
        /* not that note */
      }
    });
  };
  /** The QR this phone shows, and what answered it. */
  let shown: { secret: string; expires: number; heard: Map<string, PairOffer>; settled: boolean; close: () => void; settle: ReturnType<typeof setTimeout> | null } | null = null;
  const unshow = () => {
    if (!shown) return;
    shown.close();
    if (shown.settle) clearTimeout(shown.settle);
  };
  /** The note being said again, one at a time: the next note to the headset replaces it. */
  let repeating: (() => void) | null = null;
  const quiet = () => {
    repeating?.();
    repeating = null;
  };
  const note = async (offer: PairOffer, content: string, repeatForMs = 0) => {
    quiet();
    const pool = new RelayPool([...opts.relayUrls]);
    // Signed afresh each time it is said: a relay may pass on an event id once only.
    const send = () => pool.publishAll(signer.signEvent({ kind: PAIR_KIND, created_at: now(), tags: [["p", offer.key], ["e", offer.id], ["expiration", String(now() + ANSWER_TTL_SEC)]], content }), 6000);
    try {
      await send();
    } catch (err) {
      pool.closeAll();
      throw err;
    }
    if (repeatForMs <= 0) return pool.closeAll();
    // Said again until the next note, or for a while: a headset that heard it once ignores it after (it is by the
    // same key, and the headset has moved on), and one whose socket dropped hears it once it is back.
    const timer = setInterval(() => void send().catch(() => []), PAIR_RETRY_MS);
    const ending = setTimeout(quiet, repeatForMs);
    repeating = () => {
      clearInterval(timer);
      clearTimeout(ending);
      pool.closeAll();
    };
  };
  return {
    async find(input, { waitMs = 6000, settleMs = 2000 } = {}) {
      const code = normalizeCode(input);
      if (!code) return [];
      // Every offer whose hint fits this code, the newest note of each headset. Most made-up offers fall here, at the
      // cost of one fast hash each.
      const fits = new Map<string, PairOffer>();
      await new Promise<void>((done) => {
        let finish: ReturnType<typeof setTimeout> | null = null;
        let stop: () => void = () => {};
        const end = () => {
          stop();
          done();
        };
        const overall = setTimeout(end, waitMs);
        void listen(opts.relayUrls, { kinds: [PAIR_KIND], since: now() - PAIR_TTL_SEC }, (event) => {
          const offer = readOffer(event, now());
          // Against the key that signed this note, never one it names: a copy under another key fits nothing.
          if (!offer || offer.hint !== pairHint(code, offer.salt, offer.key)) return;
          const before = fits.get(offer.key);
          if (!before || before.at <= offer.at) fits.set(offer.key, offer);
          // Once one fits, a moment more for any other device showing the same code.
          if (!finish) {
            finish = setTimeout(() => {
              clearTimeout(overall);
              end();
            }, settleMs);
          }
        }).then((close) => (stop = close));
      });
      // Then the slow hash, on the newest of those and no more than a few: the offer is this code's only if it fits.
      const offers: PairOffer[] = [];
      for (const offer of [...fits.values()].sort((a, b) => b.at - a.at).slice(0, PAIR_TRIED_MOST)) {
        if ((await pairTag(code, offer.salt, offer.key)) !== offer.hash) continue;
        codes.set(offer.key, code);
        offers.push(offer);
      }
      return offers;
    },
    async found(offer) {
      if (offer.qr) {
        // Q4: `n`, chosen now, after the answer fixed both keys; the number is worked out from it on both sides.
        if (!shown || !shown.heard.has(offer.id)) throw new Error("That device didn't answer this phone's code.");
        const n = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
        const number = await qrNumber(shown.secret, signer.getPublicKey(), offer.key, offer.to ?? offer.account ?? "", n);
        await note(offer, signer.nip44Encrypt(offer.key, JSON.stringify({ n })), FOUND_REPEAT_MS);
        return number;
      }
      // The code goes only to an offer it was found to fit, sealed to that headset's key: never to one that merely
      // asked, which would be told the code and could use it on the real headset.
      const code = codes.get(offer.key);
      if (!code) throw new Error("That headset wasn't found by its code here.");
      const n = pairNumber();
      await note(offer, signer.nip44Encrypt(offer.key, JSON.stringify({ found: n, code })), FOUND_REPEAT_MS);
      return n;
    },
    async end(offer, failed = false) {
      await note(offer, signer.nip44Encrypt(offer.key, JSON.stringify({ end: true, ...(failed ? { failed: true } : {}) })));
    },
    async answer(offer, sealed, account) {
      await listenForOutcome(offer).catch(() => {});
      await note(offer, JSON.stringify({ ...(sealed ?? {}), ...(account ? { account } : {}) }), ANSWER_REPEAT_MS);
    },
    async outcome(offer, { waitMs = 45_000 } = {}) {
      const entry = outcomes.get(offer.id);
      if (!entry) return null;
      await Promise.race([entry.heard, new Promise((done) => setTimeout(done, waitMs))]);
      entry.close();
      outcomes.delete(offer.id);
      // Heard: the answer need not be said again.
      if (entry.said !== null) quiet();
      return entry.said;
    },
    stop: () => {
      quiet();
      unshow();
    },
    async qrShow(phoneAt) {
      unshow();
      const secret = makeQrSecret();
      const tag = await qrTag(secret);
      const expires = now() + QR_TTL_SEC;
      const mine: NonNullable<typeof shown> = { secret, expires, heard: new Map(), settled: false, close: () => {}, settle: null };
      shown = mine;
      const close = await listen(opts.relayUrls, { kinds: [PAIR_KIND], since: now() - 10 }, (event) => {
        if (shown !== mine || mine.settled || expired(event) || event.tags.find((t) => t[0] === QR_TAG)?.[1] !== tag) return;
        let plain: string;
        try {
          plain = signer.nip44Decrypt(event.pubkey, event.content);
        } catch {
          return;
        }
        // Only an answer that carries this QR's secret, sealed: one copied from a relay has none (Q8).
        const offer = readQrAnswer(event, plain, secret, now());
        if (!offer) return;
        mine.heard.set(offer.id, offer);
        // After the first, a moment more for a second: two answers to one QR are both refused (Q3).
        mine.settle ??= setTimeout(() => {
          mine.settled = true;
          mine.close();
        }, QR_SETTLE_MS);
      });
      if (shown !== mine) close();
      else mine.close = close;
      // No relay to hear its answer: said at once, not when the code runs out three minutes later.
      if (close.reached === 0) {
        if (shown === mine) {
          unshow();
          shown = null;
        }
        return { unreachable: true };
      }
      return { text: qrText(phoneAt, signer.getPublicKey(), secret), expires };
    },
    qrPoll() {
      if (!shown) return { status: "expired" };
      // By device: the same device's answer said again is one answer.
      const devices = new Map<string, PairOffer>();
      for (const offer of shown.heard.values()) devices.set(offer.key, offer);
      if (shown.settled) return devices.size === 1 ? { status: "found", offers: [...devices.values()] } : { status: "two", offers: [...devices.values()] };
      if (now() >= shown.expires) {
        unshow();
        return { status: "expired" };
      }
      return { status: "waiting" };
    },
    async pick(offer, number, { waitMs = 25_000 } = {}) {
      const me = signer.getPublicKey();
      return new Promise<string | null>((done) => {
        let stop: () => void = () => {};
        let over = false;
        const end = (found: string | null) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          stop();
          done(found);
        };
        const timer = setTimeout(() => end(null), waitMs);
        // Listening before the number is sent: the headset's note is passed on by relays, and kept by none.
        void listen(opts.relayUrls, { kinds: [PAIR_KIND], "#p": [me], since: now() - 10 }, (event) => {
          if (event.pubkey !== offer.key || expired(event)) return;
          try {
            const sealed = (JSON.parse(event.content) as { phrase?: { senderPublicKey?: unknown; payload?: unknown } }).phrase;
            if (!sealed || typeof sealed.senderPublicKey !== "string" || typeof sealed.payload !== "string") return;
            const opened = JSON.parse(signer.nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as { phrase?: unknown };
            if (typeof opened.phrase === "string") end(opened.phrase);
          } catch {
            /* not for this phone */
          }
        }).then((close) => {
          stop = close;
          if (over) return close();
          void note(offer, signer.nip44Encrypt(offer.key, JSON.stringify({ pick: number }))).catch(() => end(null));
        });
      });
    }
  };
}
