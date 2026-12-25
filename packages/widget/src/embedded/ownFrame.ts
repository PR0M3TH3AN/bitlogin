/**
 * A site's own worlds in the person's files, as its page asks for them through the signer frame (docs/own-files.md; the
 * messages are NSWP's, protocol/10-identity.md "A site's own folder"). The worker holds the rest: the exact address, the
 * yes kept with the account, the count, the key, the server and the folder.
 *
 * The yes is given on BitLogin's own page, never on a card the site draws. This frame says how it stands, and learns
 * it from the account's record alone.
 */
import type { OwnPut, OwnRoom, OwnSaved, OwnStep, OwnVersion } from "../drive/ownFiles.js";
import type { OwnToday } from "../drive/ownPace.js";
import { FILE_ID, WORLD_KEY } from "../drive/ownVersions.js";
import type { OwnRefused } from "../worker/protocol.js";

export const OWN_FILES = "own-files";
/** A step is said again this often while it lasts, so that a site can tell a slow line from a lost one. */
export const OWN_SAYING_MS = 20_000;
/** How the yes stands is read at most this often. */
const LOOK_MS = 3000;
const BYTES_MOST = 50 * 1024 * 1024;

export type OwnRequest =
  | { t: "own-put"; id: string; ask: OwnPut }
  | { t: "own-list"; id: string; key?: string }
  | { t: "own-get"; id: string; file: string }
  | { t: "own-name"; id: string; file: string; name: string }
  | { t: "own-remove"; id: string; file: string };

export type OwnReply =
  | { t: "own-saving"; id: string; step: OwnStep }
  | ({ t: "own-saved"; id: string } & OwnSaved)
  | { t: "own-worlds"; id: string; worlds: { key: string; name: string; versions: number; size: number; at: number }[] }
  | { t: "own-versions"; id: string; key: string; name: string; versions: OwnVersion[]; newest?: string; room?: OwnRoom; today?: OwnToday }
  | { t: "own-done"; id: string; file: string }
  | { t: "file"; id: string; name: string; type: string; bytes: Uint8Array }
  | ({ t: "refused"; id: string; why?: Exclude<OwnRefused["refused"], null> | "signed-out" } & Omit<OwnRefused, "refused" | "said">);

/** Null for what isn't one of these, or isn't whole. What a world, a version or a name may be is the worker's to say. */
export function readOwnRequest(d: Record<string, unknown>, id: string): OwnRequest | null {
  const file = typeof d.file === "string" && FILE_ID.test(d.file) ? d.file : "";
  if (d.t === "own-list") return d.key === undefined ? { t: "own-list", id } : typeof d.key === "string" && WORLD_KEY.test(d.key) ? { t: "own-list", id, key: d.key } : null;
  if (d.t === "own-get" && file) return { t: "own-get", id, file };
  if (d.t === "own-remove" && file) return { t: "own-remove", id, file };
  if (d.t === "own-name" && file && typeof d.name === "string" && d.name.length <= 1000) return { t: "own-name", id, file, name: d.name };
  if (d.t !== "own-put") return null;
  const bytes = d.bytes instanceof Uint8Array ? d.bytes : d.bytes instanceof ArrayBuffer ? new Uint8Array(d.bytes) : null;
  const ids = (value: unknown): string[] | null => (value === undefined ? [] : Array.isArray(value) && value.length <= 100 && value.every((one) => typeof one === "string" && FILE_ID.test(one)) ? (value as string[]) : null);
  const uses = ids(d.uses);
  // One version is open in a page. Two tabs may each have their own, so a list is taken too.
  const open = ids(typeof d.open === "string" ? [d.open] : d.open);
  if (typeof d.key !== "string" || !WORLD_KEY.test(d.key) || typeof d.name !== "string" || !bytes?.length || bytes.length > BYTES_MOST || !uses || !open) return null;
  if ((d.base !== undefined && !(typeof d.base === "string" && FILE_ID.test(d.base))) || (d.checkpoint !== undefined && typeof d.checkpoint !== "string")) return null;
  return { t: "own-put", id, ask: { key: d.key, name: d.name, bytes, type: typeof d.type === "string" ? d.type : "", uses, open, ...(d.base ? { base: d.base as string } : {}), ...(d.checkpoint ? { checkpoint: d.checkpoint as string } : {}) } };
}

/** What of BitLogin's worker this uses. */
export interface OwnWorker {
  ownAllowed(fresh?: boolean): Promise<boolean | null>;
  ownPut(ask: OwnPut, step: (at: OwnStep) => void): Promise<OwnSaved | OwnRefused>;
  ownWorlds(): Promise<{ worlds: Extract<OwnReply, { t: "own-worlds" }>["worlds"] } | OwnRefused>;
  ownVersions(key: string): Promise<{ name: string; versions: OwnVersion[]; newest?: string; room?: OwnRoom; today?: OwnToday } | OwnRefused>;
  ownGet(file: string): Promise<{ name: string; type: string; bytes: Uint8Array } | OwnRefused>;
  ownName(file: string, name: string): Promise<{ done: true } | OwnRefused>;
  ownRemove(file: string): Promise<{ done: true } | OwnRefused>;
}

export function createOwnFrame(o: {
  worker(): OwnWorker | null;
  /** Who is signed in here as themselves, on an address that may have a folder: null for a guest, and for nobody. */
  who(): string | null;
  say(reply: OwnReply): void;
  /** How things stand has changed: the site is told its state. */
  tell(): void;
}) {
  let held: { of: string; on: boolean; readAt: number } | null = null;
  let reading: Promise<boolean> | null = null;
  const on = (): boolean => held !== null && held.on && held.of === o.who();

  /** Read how the yes stands, and tell the site where that is new. True where it stands. */
  const read = (fresh: boolean): Promise<boolean> => {
    const of = o.who();
    const worker = o.worker();
    if (!of || !worker) return Promise.resolve(false);
    if (reading && !fresh) return reading;
    const was = on();
    const mine = worker.ownAllowed(fresh).catch(() => null).then((allowed) => {
      if (o.who() !== of) return false;
      // Not known now: what was known stands. A save asks the record again by itself.
      held = { of, on: allowed ?? was, readAt: Date.now() };
      if (held.on !== was) o.tell();
      return held.on;
    });
    reading = mine;
    void mine.finally(() => reading === mine && (reading = null));
    return mine;
  };

  const refuse = (id: string, no: OwnRefused): void => {
    const { refused, said: _said, ...more } = no;
    if (refused === "not-allowed" && held?.on) {
      // Said before the refusal, so that a site that hears the refusal knows it can't save.
      held = { ...held, on: false, readAt: Date.now() };
      o.tell();
    }
    o.say({ t: "refused", id, ...(refused ? { why: refused } : {}), ...more });
  };

  return {
    on,
    /** The site was told, or asks, how things stand: the yes may have been given on the phone, or taken back. */
    look(): void {
      if (o.who() && !reading && (held?.of !== o.who() || Date.now() - held.readAt > LOOK_MS)) void read(false);
    },
    /** Taken back on BitLogin's page in this browser: shut now, then read from the relays. */
    shut(): void {
      if (held) held = { ...held, on: false, readAt: Date.now() };
      o.tell();
      void read(true);
    },
    /** Whether a file request may go out now: a person here, whose yes stands. */
    open: async (): Promise<boolean> => (o.who() ? on() || (await read(false)) : false),
    /** After BitLogin's page answered: read from the relays, never taken from the page's word. */
    again: (): Promise<boolean> => read(true),
    async asked(ask: OwnRequest): Promise<void> {
      const { id } = ask;
      const worker = o.worker();
      const of = o.who();
      if (!of || !worker) return refuse(id, { refused: "not-allowed" });
      // Nobody hears of an account's files after it has gone, nor another account's.
      const say = (reply: OwnReply): void => (o.who() === of ? o.say(reply) : o.say({ t: "refused", id, why: "signed-out" }));
      let again: ReturnType<typeof setInterval> | undefined;
      try {
        if (ask.t === "own-put") {
          let step: OwnStep = "sending";
          const tell = (): void => void (o.who() === of && o.say({ t: "own-saving", id, step }));
          tell();
          again = setInterval(tell, OWN_SAYING_MS);
          const saved = await worker.ownPut(ask.ask, (at) => {
            if (at === step) return;
            step = at;
            tell();
          });
          return "refused" in saved ? refuse(id, saved) : say({ t: "own-saved", id, ...saved });
        }
        if (ask.t === "own-list" && ask.key === undefined) {
          const got = await worker.ownWorlds();
          return "refused" in got ? refuse(id, got) : say({ t: "own-worlds", id, worlds: got.worlds });
        }
        if (ask.t === "own-list") {
          const got = await worker.ownVersions(ask.key!);
          return "refused" in got ? refuse(id, got) : say({ t: "own-versions", id, key: ask.key!, ...got });
        }
        if (ask.t === "own-get") {
          const got = await worker.ownGet(ask.file);
          return "refused" in got ? refuse(id, got) : say({ t: "file", id, ...got });
        }
        const done = await (ask.t === "own-name" ? worker.ownName(ask.file, ask.name) : worker.ownRemove(ask.file));
        return "refused" in done ? refuse(id, done) : say({ t: "own-done", id, file: ask.file });
      } catch {
        // The worker went away, or took too long. A save may have gone through; nothing else changes a thing unseen.
        o.say({ t: "refused", id, why: o.who() !== of ? "signed-out" : ask.t === "own-put" || ask.t === "own-name" || ask.t === "own-remove" ? "unclear" : "unread" });
      } finally {
        clearInterval(again);
      }
    }
  };
}
