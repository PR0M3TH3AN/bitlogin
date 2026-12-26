/**
 * BitLogin's own line to the person's computers (embedded/agents.ts holds the forms). It signs in to the relays as the
 * person, asks each computer for its sessions, sends a comment and hears what becomes of it. All of it is in the
 * worker: a world is told names, handles and steps, and sees no envelope, relay, key or challenge.
 *
 * Opened when a world first asks, and closed again a while after the last asking, at sign-out and at the lock.
 */
import type { NostrEvent, NostrFilter, PublishResult } from "@bitlogin/core/nostr";
import type { KeyValueStore } from "@bitlogin/core/storage";
import type { MessageKey } from "../embedded/messages.js";
import {
  AGENTS_LABEL, AGENTS_LIMITS, AGENTS_WRAP_KIND, BUILD_LIMITS, COMMENT_ID, commentCommand, commentFrom, forWorld, isAgentsWrap, listCommand, mayLetAgentsBuild, NOT_GONE, openAnswer, readBuild, readCommentStep, readComputerState, sealCommand, startName,
  type AgentMessage, type CommentStep, type Computer, type ComputerState, type LimitedWhy, type SessionsForWorld, type StartKind
} from "../embedded/agents.js";

/** A connection to one relay that signs in as the person where it is asked to, and asks again once it has. */
export interface AgentsConnection {
  subscribeLive(filter: NostrFilter, onEvent: (event: NostrEvent) => void): Promise<{ close: () => void }>;
  publish(event: NostrEvent, timeoutMs?: number): Promise<PublishResult>;
  close(): void;
}

export interface AgentsLineDeps {
  key: MessageKey;
  /** The person's computers, read afresh. Null where the list couldn't be read. */
  computers: () => Promise<Computer[] | null>;
  open: (url: string) => AgentsConnection;
  /** A key used once, let go of by `done`. */
  once: () => { key: MessageKey; done: () => void };
  random: (n: number) => Uint8Array;
  /** BitLogin's own name for a session, the same each time for one site, and no use to another. */
  handle: (site: string, computer: string, session: string) => string;
  store: KeyValueStore;
  /**
   * Which sites may start new chats; whether the person allowed it, by what is known (`known`) or read again; and one more, counted where it may.
   * Without it no site is told of new chats, and none can start one.
   */
  start?: { may: (site: string) => boolean; allowed: (site: string, known?: boolean) => Promise<boolean | null>; take: (site: string) => Promise<boolean> };
  /** Something a world was told has changed. */
  changed?: () => void;
  /** The line is closed: keys it was given can be wiped. */
  ended?: () => void;
  now?: () => number;
  /** How long a look waits for computers to answer afresh; what they said before is given then. */
  freshMs?: number;
}

/** A comment sent from one site: kept sealed, in this browser, for as long as a helper's answer lasts. */
interface SentComment {
  id: string;
  computer: string;
  /** The command's own id, which an older helper's "unknown verb" names. */
  command: string;
  at: number;
  step: CommentStep;
  again?: true;
  /** When its computer said that, by the answer's own time. */
  heard?: number;
  /** Only where the site gave an invitation to build: whether it went along, then whether its computer could use it. Never the invitation itself. */
  build?: boolean;
  /** The chat it started, by its computer's id. A site is told its handle. */
  session?: string;
  /** Only with `limited`. */
  why?: LimitedWhy;
}
export interface CommentState {
  id: string;
  step: CommentStep;
  again?: true;
  build?: boolean;
  /** The handle of the chat it started, once that stands in the list. */
  session?: string;
  /** Only with `limited`, and only where its computer gave a reason known here. */
  why?: LimitedWhy;
}
export type SendRefusal = "unreadable" | "slow" | "build" | "no-session" | "unread" | "not-allowed";

const SENT_PREFIX = "bitlogin:agent-comments:v1:";
const SENT_MOST = 60;
const ASK_AGAIN_SEC = 15;
const LIST_SEC = 60;
/** Sent, and no word on it for this long: nobody knows whether it arrived, and a press may send it again. */
const NO_WORD_SEC = 30;
/** How far ahead a computer's clock may be for its own times to be believed. */
const CLOCK_SEC = 5;
const IDLE_MS = 10 * 60_000;
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export class AgentsLine {
  private computers: Computer[] = [];
  private readAt = 0;
  private readonly connections = new Map<string, AgentsConnection>();
  private readonly states = new Map<string, ComputerState>();
  /** When each computer was last asked for its list, and by which command. */
  private readonly asked = new Map<string, { at: number; command: string }>();
  /**
   * When a computer was last there for certain. For its list, when it was asked, by this clock. For its word on a comment,
   * the time inside that word, never when it was read: a relay repeats it for days. One dated ahead of this clock proves nothing.
   */
  private readonly answered = new Map<string, number>();
  private readonly waiting = new Set<() => void>();
  private readonly opened = new Set<string>();
  private readonly sent = new Map<string, Map<string, SentComment>>();
  private readonly reading = new Map<string, Promise<Map<string, SentComment>>>();
  private turn: Promise<unknown> = Promise.resolve();
  private idle: ReturnType<typeof setTimeout> | null = null;
  /** A computer to be asked for its list as soon as it may be asked again. */
  private readonly soon = new Map<string, ReturnType<typeof setTimeout>>();
  private closed = false;

  constructor(private readonly deps: AgentsLineDeps) {}

  private now = (): number => (this.deps.now ?? Date.now)() / 1000;

  close(): void {
    this.closed = true;
    if (this.idle) clearTimeout(this.idle);
    this.letGo();
    for (const done of [...this.waiting]) done();
    this.deps.ended?.();
  }

  private letGo(): void {
    for (const c of this.connections.values()) c.close();
    this.connections.clear();
    for (const timer of this.soon.values()) clearTimeout(timer);
    this.soon.clear();
    this.asked.clear();
  }

  private stayOpen(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.letGo(), IDLE_MS);
  }

  /** The computers and a connection to each relay they are at. False where the list couldn't be read and none is held. */
  private async ready(): Promise<boolean> {
    this.stayOpen();
    if (this.now() - this.readAt > LIST_SEC) {
      const read = await this.deps.computers().catch(() => null);
      if (this.closed) return false;
      if (read) {
        this.computers = read;
        this.readAt = this.now();
        for (const known of [...this.states.keys()]) if (!read.some((c) => c.pubkey === known)) this.states.delete(known);
      } else if (!this.readAt) return false;
    }
    const wanted = new Set(this.computers.flatMap((c) => c.relays));
    for (const [url, c] of this.connections) if (!wanted.has(url)) (c.close(), this.connections.delete(url));
    await Promise.all([...wanted].filter((url) => !this.connections.has(url)).map((url) => this.listen(url)));
    return !this.closed;
  }

  private async listen(url: string): Promise<void> {
    let c: AgentsConnection;
    try {
      c = this.deps.open(url);
    } catch {
      return;
    }
    this.connections.set(url, c);
    // Envelopes are dated back by up to two days, and an answer to a comment is kept for seven.
    const since = Math.floor(this.now()) - AGENTS_LIMITS.commentSec - AGENTS_LIMITS.backdateSec;
    const filter: NostrFilter = { kinds: [AGENTS_WRAP_KIND], "#p": [this.deps.key.getPublicKey()], "#L": [AGENTS_LABEL], since, limit: 500 };
    try {
      await c.subscribeLive(filter, (wrap) => this.heard(wrap));
    } catch {
      // Not reached: tried afresh at the next asking.
      c.close();
      if (this.connections.get(url) === c) this.connections.delete(url);
    }
  }

  private heard(wrap: NostrEvent): void {
    if (this.closed || this.opened.has(wrap.id) || !isAgentsWrap(wrap, this.deps.key.getPublicKey())) return;
    if (this.opened.size > 4000) this.opened.clear();
    this.opened.add(wrap.id);
    const answer = openAnswer(this.deps.key, this.computers.map((c) => c.pubkey), wrap);
    if (!answer) return;
    if (answer.verb === "state") {
      const state = readComputerState(answer.content);
      if (!state) return;
      const asked = this.asked.get(answer.from);
      if (asked?.command && asked.command === answer.answers) this.answered.set(answer.from, asked.at);
      // By the message's own time, never a content's alone: the newest is the one that stands.
      state.at = answer.at;
      if (state.at >= (this.states.get(answer.from)?.at ?? 0)) this.states.set(answer.from, state);
      else if (asked?.command !== answer.answers) return;
      for (const done of [...this.waiting]) done();
      this.deps.changed?.();
      return;
    }
    const said = readCommentStep(answer.content);
    if (said) void this.inTurn(() => this.took(answer.from, answer.answers, answer.at, said)).catch(() => {});
  }

  /** One at a time: what is kept for a site is read, changed and written whole. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => {});
    return next;
  }

  private async took(from: string, command: string, at: number, said: NonNullable<ReturnType<typeof readCommentStep>>): Promise<void> {
    for (const [site, kept] of this.sent) {
      for (const one of kept.values()) {
        // Only the computer it went to has a say on it.
        if (one.computer !== from || ("old" in said ? one.command !== command : one.id !== said.comment)) continue;
        const step: CommentStep = "old" in said ? "old" : said.step;
        if (at <= this.now() + CLOCK_SEC) this.answered.set(from, Math.max(at, this.answered.get(from) ?? 0));
        // Answers come from several relays and out of order: an older word never replaces a newer one, and what a
        // session has isn't waiting again. "Nothing went" is about the one sending it answers, never a later one.
        if (at < (one.heard ?? 0) || (NOT_GONE.includes(step) && one.command !== command)) continue;
        // About the invitation only its computer knows; where nothing went, that didn't either.
        const build = one.build === undefined ? undefined : NOT_GONE.includes(step) ? false : "build" in said ? said.build : undefined;
        // Times are whole seconds: said in the same one, waiting came first, and what a session has stays.
        // The same word again can bring the new chat's id, which the first didn't have yet.
        if (!one.session && "session" in said && said.session) {
          one.session = said.session;
          const at = this.computers.find((c) => c.pubkey === from);
          if (at && !this.startedBy(site, one)) this.askSoon(at);
          await this.keep(site, kept);
          this.deps.changed?.();
        }
        const why = "why" in said ? said.why : undefined;
        if ((one.step === step && one.why === why) || (at === one.heard && (step === "waiting" || one.step === "given"))) continue;
        one.heard = at;
        one.step = step;
        if (why) one.why = why;
        else delete one.why;
        if ("again" in said && said.again) one.again = true;
        if (build !== undefined) one.build = build;
        await this.keep(site, kept);
        this.deps.changed?.();
      }
    }
  }

  private slot = (site: string): string => `${SENT_PREFIX}${this.deps.key.getPublicKey()}:${site}`;

  /** What a site sent, read once: everybody who asks at the same moment gets the same list. */
  private sentFrom(site: string): Promise<Map<string, SentComment>> {
    let reading = this.reading.get(site);
    if (!reading) {
      reading = this.readKept(site).then((kept) => (this.sent.set(site, kept), kept));
      this.reading.set(site, reading);
    }
    return reading;
  }

  private async readKept(site: string): Promise<Map<string, SentComment>> {
    const kept = new Map<string, SentComment>();
    try {
      const sealed = await this.deps.store.get(this.slot(site));
      const list = sealed ? (JSON.parse(this.deps.key.nip44Decrypt(this.deps.key.getPublicKey(), sealed)) as SentComment[]) : [];
      for (const one of Array.isArray(list) ? list : []) if (COMMENT_ID.test(one?.id) && one.at > this.now() - AGENTS_LIMITS.commentSec) kept.set(one.id, one);
    } catch {
      // Nothing of it can be read: a comment sent before is unknown here, and its computer still knows its id.
    }
    return kept;
  }

  /** Written whole, with what another tab of the same site wrote meanwhile. */
  private async keep(site: string, kept: Map<string, SentComment>): Promise<void> {
    for (const [id, one] of await this.readKept(site)) if (!kept.has(id)) kept.set(id, one);
    const list = [...kept.values()].sort((a, b) => b.at - a.at).slice(0, SENT_MOST);
    const me = this.deps.key.getPublicKey();
    await this.deps.store.set(this.slot(site), this.deps.key.nip44Encrypt(me, JSON.stringify(list))).catch(() => {});
  }

  /** Sealed once, and the same envelope to every relay of that computer: true as soon as one has it. */
  private async send(computer: Computer, message: AgentMessage, lifeSec: number, words: boolean): Promise<boolean> {
    // Signed out or locked meanwhile: nothing more is sealed or sent.
    if (this.closed) return false;
    const once = this.deps.once();
    let wrap: NostrEvent | null;
    try {
      const r = this.deps.random(4);
      const back = ((r[0]! << 16) | (r[1]! << 8) | r[2]!) % AGENTS_LIMITS.backdateSec;
      wrap = sealCommand(this.deps.key, once.key, message, { nowSeconds: this.now(), untilSeconds: this.now() + lifeSec, back, words });
    } finally {
      once.done();
    }
    if (!wrap) return false;
    const tries = computer.relays.flatMap((url) => {
      const c = this.connections.get(url);
      return c ? [c.publish(wrap, 8000).then((said) => said.ok || Promise.reject(new Error(said.message)))] : [];
    });
    return tries.length ? Promise.any(tries).then(() => true, () => false) : false;
  }

  private ask(computer: Computer): void {
    const at = this.now();
    if (at - (this.asked.get(computer.pubkey)?.at ?? 0) < ASK_AGAIN_SEC) return;
    const message = listCommand({ from: this.deps.key.getPublicKey(), to: computer.pubkey, nonce: hex(this.deps.random(16)), nowSeconds: at });
    this.asked.set(computer.pubkey, { at, command: message?.id ?? "" });
    if (message) void this.send(computer, message, AGENTS_LIMITS.askSec, false).catch(() => {});
  }

  /** Asked for its list now, or as soon as that isn't too often: its answer is what a site is waiting for. */
  private askSoon(computer: Computer): void {
    if (this.closed || this.soon.has(computer.pubkey)) return;
    const wait = (this.asked.get(computer.pubkey)?.at ?? 0) + ASK_AGAIN_SEC - this.now();
    if (wait <= 0) return this.ask(computer);
    this.soon.set(computer.pubkey, setTimeout(() => (this.soon.delete(computer.pubkey), this.ask(computer)), Math.min(wait, ASK_AGAIN_SEC) * 1000 + 50));
  }

  /** The person's computers and their sessions: as fresh as they answer within a moment, else as they last were. Null where the list couldn't be read. */
  async sessions(site: string): Promise<SessionsForWorld | null> {
    // First what was sent from here: the line, once open, hears what became of it.
    await this.sentFrom(site);
    if (!(await this.ready())) return null;
    const from = this.now();
    for (const c of this.computers) this.ask(c);
    // A clock some seconds behind ours still counts as an answer to this asking.
    const fresh = () => this.computers.every((c) => (this.states.get(c.pubkey)?.at ?? 0) >= from - ASK_AGAIN_SEC);
    await this.until(fresh);
    const starting = !this.mayStart(site) ? "" : (await this.deps.start!.allowed(site, true)) ? "allowed" : "ask";
    return this.closed ? null : forWorld(this.computers, this.states, (c, s) => this.deps.handle(site, c, s), this.now(), mayLetAgentsBuild(site) ? site : "", starting);
  }

  /** Wait for computers' answers until it is so, a moment at most. */
  private async until(so: () => boolean): Promise<void> {
    if (so()) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        if (!this.closed && !so()) return;
        clearTimeout(timer);
        this.waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(() => (this.waiting.delete(done), resolve()), this.deps.freshMs ?? 2500);
      this.waiting.add(done);
    });
  }

  /** Whether a computer answered within the last minute, asked again where it hasn't: leave to build is for now, and never waits for one that is off. */
  private async isThere(computer: Computer): Promise<boolean> {
    const there = () => this.now() - (this.answered.get(computer.pubkey) ?? 0) <= BUILD_LIMITS.answeredSec;
    if (there()) return true;
    this.ask(computer);
    await this.until(there);
    return !this.closed && there();
  }

  private mayStart = (site: string): boolean => mayLetAgentsBuild(site) && (this.deps.start?.may(site) ?? false);

  /** The session or new chat a handle names, among those known; asked for where none are known yet (a page just loaded). */
  private async find(site: string, handle: string): Promise<{ computer: Computer; session: string | { start: StartKind } } | null> {
    const look = () => {
      if (this.mayStart(site)) for (const computer of this.computers) for (const start of this.states.get(computer.pubkey)?.starts ?? []) if (this.deps.handle(site, computer.pubkey, startName(start)) === handle) return { computer, session: { start } };
      for (const computer of this.computers) for (const s of this.states.get(computer.pubkey)?.sessions ?? []) if (this.deps.handle(site, computer.pubkey, s.id) === handle) return { computer, session: s.id };
      return null;
    };
    return look() ?? ((await this.sessions(site)) ? look() : null);
  }

  /**
   * Send one comment, and say where it stands. The id belongs to the comment, not to the press: the same id is one
   * comment, however often it is pressed. It goes again where nothing went the first time; and where there was no word
   * on it, to the same computer only, which knows the id and never gives it twice. Another wouldn't know it. Written down before it goes, so a page that is closed in the middle finds it again.
   *
   * An invitation to build goes along only to a computer that is there now. To any other the comment goes without it,
   * and the answer says so. One that can't be read, or whose time is over, stops the comment too: the person meant both.
   */
  async comment(site: string, o: { to: string; comment: unknown; points?: unknown; build?: unknown }): Promise<CommentState | { refused: SendRefusal }> {
    const comment = commentFrom(site, o.comment);
    if (!comment) return { refused: "unreadable" };
    const build = o.build === undefined ? null : readBuild(o.build, this.now());
    if (o.build !== undefined && (!build || !mayLetAgentsBuild(site))) return { refused: "build" };
    // Pressed again where nothing goes now: this invitation is with it only if one went along before.
    const stands = (was: SentComment): CommentState => ({ ...this.tell(site, was), ...(build ? { build: was.build === true } : {}) });
    const kept = await this.sentFrom(site);
    if (!(await this.ready())) return { refused: "unread" };
    const before = kept.get(comment.id);
    const mayGo = (was: SentComment): boolean => NOT_GONE.includes(was.step) || (was.step === "sent" && this.now() - was.at >= NO_WORD_SEC);
    if (before && !mayGo(before)) return stands(before);
    const to = await this.find(site, o.to);
    if (!to) return { refused: "no-session" };
    const stays = (was: SentComment): boolean => !mayGo(was) || (was.step === "sent" && was.computer !== to.computer.pubkey);
    const starting = typeof to.session !== "string";
    // A yes to comments alone starts nothing: the person is asked first, at a press.
    const allowed = starting ? await this.deps.start!.allowed(site) : true;
    if (!allowed) return { refused: allowed === null ? "unread" : "not-allowed" };
    const there = (build || starting) && (await this.isThere(to.computer));
    const along = !!build && there;
    // Its time may have ended while its computer was asked.
    if (build && !readBuild(build, this.now())) return { refused: "build" };
    // A new chat starts now or not at all: nothing is sent to a computer that isn't there. What was sent before stays as it stands.
    if (starting && !there) return before?.step === "sent" ? stands(before) : { id: comment.id, step: "unreached", ...(build ? { build: false } : {}) };
    if (starting && !(await this.deps.start?.take(site))) return { refused: "slow" };
    const message = commentCommand({
      from: this.deps.key.getPublicKey(), to: to.computer.pubkey, session: to.session, site, comment, ...(o.points !== undefined ? { points: o.points } : {}), ...(build && along ? { build } : {}), nonce: hex(this.deps.random(16)), nowSeconds: this.now()
    });
    if (!message) return { refused: "unreadable" };
    const one: SentComment = { id: comment.id, computer: to.computer.pubkey, command: message.id, at: Math.floor(this.now()), step: "sent", ...(build ? { build: along } : {}) };
    // The first may have arrived: then one that reaches no relay now says nothing about it.
    let maybeThere = false;
    const again = await this.inTurn(async () => {
      const there = kept.get(comment.id);
      if (there && stays(there)) return there;
      maybeThere = there?.step === "sent";
      // One that may have arrived with an invitation may still be taken up with it.
      if (maybeThere && there?.build) one.build = true;
      kept.set(comment.id, one);
      await this.keep(site, kept);
      return null;
    });
    if (again) return stands(again);
    const went = await this.send(to.computer, message, starting ? AGENTS_LIMITS.startSec : AGENTS_LIMITS.commentSec, true).catch(() => false);
    // Its computer may have answered already: only what still stands as sent is said to have gone nowhere.
    if (!went && !maybeThere && one.step === "sent") {
      one.step = "unreached";
      if (one.build) one.build = false;
      await this.inTurn(() => this.keep(site, kept));
    }
    return this.tell(site, one);
  }

  /** The new chat's handle is told once it can be sent to. */
  private startedBy = (site: string, one: SentComment): string => (one.session && this.states.get(one.computer)?.sessions.some((s) => s.id === one.session) ? this.deps.handle(site, one.computer, one.session) : "");

  private tell = (site: string, one: SentComment): CommentState => ({ id: one.id, step: one.step, ...(one.why ? { why: one.why } : {}), ...(one.again ? { again: true as const } : {}), ...(one.build !== undefined ? { build: one.build } : {}), ...(this.startedBy(site, one) ? { session: this.startedBy(site, one) } : {}) });

  /** Where comments stand, among those this site sent from this browser. Another site's, or an unknown one, isn't in it. */
  async comments(site: string, ids: readonly string[]): Promise<CommentState[]> {
    const kept = await this.sentFrom(site);
    const mine = ids.slice(0, AGENTS_LIMITS.asked).flatMap((id) => kept.get(id) ?? []);
    // Their computers' answers are heard on the line: opened again where a page was loaded since.
    if (mine.some((one) => one.step === "sent" || one.step === "waiting")) await this.ready();
    // A chat that was started is told of once its computer lists it: asked for that here, without waiting.
    const unlisted = new Set(mine.flatMap((one) => (one.session && !this.startedBy(site, one) ? [one.computer] : [])));
    if (unlisted.size && (await this.ready())) for (const c of this.computers) if (unlisted.has(c.pubkey)) this.askSoon(c);
    return mine.map((one) => this.tell(site, one));
  }
}
