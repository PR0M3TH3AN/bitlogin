/**
 * The BitLogin allowance on BitRelay (docs/bitrelay-enroll.md; BitRelay's docs/bitlogin-integration.md): one claim per
 * key, for 10 MB of saved records and 100 new records a day instead of the Public 2 MB and 20.
 *
 * Claimed only from BitLogin's own account page, top-level, by a BitLogin account: never from a world, a frame or a
 * signer-only session. Each call carries a NIP-98 proof (kind 27235) the worker signs with the everyday key for
 * exactly that URL, method and body (`relayProofTemplate`), and for nothing else (`BITRELAY_PATHS`).
 */

/** BitRelay's address, pinned by release. Its staging address is never in a build. */
export const BITRELAY = "https://relay.bitblocks.network";
/** The only calls a proof is signed for: the cheap check, the challenge, and the claim. */
export const BITRELAY_PATHS = { usage: "/v1/me/usage", challenge: "/v1/enrollment/challenge", claim: "/v1/enrollment/claim" } as const;
export type BitrelayPath = (typeof BITRELAY_PATHS)[keyof typeof BITRELAY_PATHS];
const PATHS: readonly string[] = Object.values(BITRELAY_PATHS);

/** The proof's event, before signing: exactly this URL and method, the body's hash for a POST, and a fresh nonce. */
export function relayProofTemplate(path: unknown, method: unknown, bodyHash: string | null, nonce: string, nowSeconds: number) {
  if (typeof path !== "string" || !PATHS.includes(path)) throw new Error("Not a BitRelay call BitLogin makes.");
  const post = path !== BITRELAY_PATHS.usage;
  const verb = post ? "POST" : "GET";
  if (method !== verb) throw new Error("Not a BitRelay call BitLogin makes.");
  if (post !== (bodyHash !== null) || (bodyHash !== null && !/^[0-9a-f]{64}$/u.test(bodyHash))) throw new Error("Not a BitRelay call BitLogin makes.");
  if (!/^[0-9a-f]{32}$/u.test(nonce)) throw new Error("Not a BitRelay call BitLogin makes.");
  return {
    kind: 27235,
    created_at: Math.floor(nowSeconds),
    content: "",
    tags: [["u", `${BITRELAY}${path}`], ["method", verb], ...(bodyHash !== null ? [["payload", bodyHash]] : []), ["nonce", nonce]] as string[][]
  };
}

/** Whether the claim's body is one BitLogin sends: the challenge's `{}`, or a claim naming a challenge and how the key came. */
export function claimBodyOk(path: BitrelayPath, body: string): boolean {
  if (path === BITRELAY_PATHS.challenge) return body === "{}";
  if (path !== BITRELAY_PATHS.claim) return false;
  try {
    const b = JSON.parse(body) as Record<string, unknown>;
    return Object.keys(b).length === 2 && typeof b.challenge === "string" && b.challenge.length > 0 && b.challenge.length <= 200 && (b.setup === "new" || b.setup === "imported") && body === JSON.stringify({ challenge: b.challenge, setup: b.setup });
  } catch {
    return false;
  }
}

/** The allowance, in words. */
export interface BitrelayPlan {
  label: string;
  liveBytes: number;
  dailyEvents: number;
}
export const planWords = (plan: BitrelayPlan): string => `${Math.round(plan.liveBytes / 1_000_000)} MB of saved records and ${plan.dailyEvents} new records a day on BitRelay`;

const readPlan = (p: unknown): BitrelayPlan | null => {
  const q = p as Partial<BitrelayPlan> | null;
  return q && typeof q.label === "string" && Number.isFinite(q.liveBytes) && Number.isFinite(q.dailyEvents) && q.liveBytes! > 0 && q.dailyEvents! > 0 ? { label: q.label.slice(0, 80), liveBytes: q.liveBytes!, dailyEvents: q.dailyEvents! } : null;
};

/** What BitRelay answered, read as BitLogin uses it. */
export type BitrelayAnswer =
  | { t: "enrolled" }
  | { t: "not-enrolled" }
  | { t: "challenge"; challenge: string; disclosure: string; policyVersion: string; plan: BitrelayPlan }
  | { t: "claimed"; plan: BitrelayPlan | null }
  | { t: "busy"; retryAfter: number }
  | { t: "stale-clock" }
  | { t: "replayed" }
  | { t: "challenge-invalid" }
  | { t: "unavailable" };

/** An answer from BitRelay, by its status and body. Anything not understood is "unavailable": the account is unaffected. */
/** Seconds to BitRelay's next day, 00:00 UTC, when its "try later" ends. */
export const toNextUtcDay = (nowMs: number): number => Math.max(60, Math.ceil((Math.floor(nowMs / 86_400_000 + 1) * 86_400_000 - nowMs) / 1000));

export function readAnswer(path: BitrelayPath, status: number, body: unknown, retryAfter: string | null, nowMs = Date.now()): BitrelayAnswer {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const code = (b.error as { code?: unknown } | undefined)?.code;
  if (status === 401 && code === "auth-stale") return { t: "stale-clock" };
  if (status === 401 && code === "auth-replayed") return { t: "replayed" };
  if (status === 409 && code === "challenge-invalid") return { t: "challenge-invalid" };
  if (status === 429) {
    const seconds = Number(retryAfter);
    // Its daily caps end at 00:00 UTC: where the header can't be read (not exposed across origins), that is when.
    return { t: "busy", retryAfter: retryAfter !== null && Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86_400) : toNextUtcDay(nowMs) };
  }
  const account = b.account as { enrolled?: unknown; plan?: unknown } | undefined;
  if (path === BITRELAY_PATHS.usage && status === 200) return account?.enrolled === true ? { t: "enrolled" } : account?.enrolled === false ? { t: "not-enrolled" } : { t: "unavailable" };
  if (path === BITRELAY_PATHS.challenge) {
    if (status === 200 && b.alreadyEnrolled === true) return { t: "enrolled" };
    const plan = readPlan(b.plan);
    if (status === 201 && typeof b.challenge === "string" && b.challenge && typeof b.disclosure === "string" && b.disclosure && plan) {
      return { t: "challenge", challenge: b.challenge.slice(0, 200), disclosure: b.disclosure.slice(0, 4000), policyVersion: String(b.policyVersion ?? ""), plan };
    }
  }
  if (path === BITRELAY_PATHS.claim && (status === 200 || status === 201) && (account?.enrolled === true || b.alreadyEnrolled === true)) return { t: "claimed", plan: readPlan(account?.plan) };
  return { t: "unavailable" };
}

/** What this device remembers for an account: so the one-time offer is made once, a "try later" yes isn't lost, and an
 *  account BitRelay already knows isn't asked about again. BitRelay itself is the record across devices (`/v1/me/usage`). */
export interface EnrollMemory {
  /** BitRelay said this key is enrolled. Nothing more is asked of it. */
  enrolled?: true;
  /** The one-time offer was shown. The account page's lasting row stays until enrolled. */
  offered?: true;
  /** They said yes and BitRelay said "try later": claimed again on a later visit, under this policy's disclosure. */
  pending?: { policyVersion: string; after: number };
}
const KEY = (pubkey: string) => `bitlogin:bitrelay-enroll:${pubkey}`;
export function readMemory(storage: Pick<Storage, "getItem"> | null, pubkey: string): EnrollMemory {
  try {
    const m = JSON.parse(storage?.getItem(KEY(pubkey)) ?? "{}") as EnrollMemory;
    if (m.enrolled === true) return { enrolled: true };
    const pending = m.pending && typeof m.pending.policyVersion === "string" && Number.isFinite(m.pending.after) ? { pending: { policyVersion: m.pending.policyVersion, after: m.pending.after } } : {};
    return { ...(m.offered === true ? { offered: true as const } : {}), ...pending };
  } catch {
    return {};
  }
}
export function writeMemory(storage: Pick<Storage, "setItem" | "removeItem"> | null, pubkey: string, memory: EnrollMemory): void {
  try {
    if (!memory.enrolled && !memory.offered && !memory.pending) storage?.removeItem(KEY(pubkey));
    else storage?.setItem(KEY(pubkey), JSON.stringify(memory.enrolled ? { enrolled: true } : memory));
  } catch {
    /* nothing kept: offered again, which is harmless */
  }
}

/** What the account page shows. */
export type EnrollView =
  | { t: "hidden" }
  | { t: "offer"; once: boolean }
  | { t: "working" }
  | { t: "confirm"; disclosure: string; plan: BitrelayPlan; keySaved: boolean }
  | { t: "done"; words: string }
  | { t: "later" }
  | { t: "clock" }
  | { t: "unavailable" };

export interface EnrollDeps {
  /** The worker's `bitrelayProof`: a signed proof for this call, and how this account's key came. */
  proof(p: { path: BitrelayPath; method: "GET" | "POST"; body?: string }): Promise<{ authorization: string; setup: "new" | "imported" }>;
  fetch: typeof fetch;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now(): number;
  /** Called whenever the view changes. */
  changed(): void;
}

/**
 * The claim, for one account on the account page (docs/bitrelay-enroll.md). It asks BitRelay nothing until the page
 * is shown, asks only `/v1/me/usage` then, and asks for a challenge only when the person presses to see what the
 * claim means. A "try later" yes is kept and claimed on a later visit, under the same disclosure.
 */
export class BitrelayEnroll {
  view: EnrollView = { t: "hidden" };
  private challenge: { challenge: string; policyVersion: string; plan: BitrelayPlan } | null = null;
  private setup: "new" | "imported" | null = null;
  private busy = false;
  constructor(readonly pubkey: string, private readonly deps: EnrollDeps) {}

  private show(view: EnrollView): void {
    this.view = view;
    this.deps.changed();
  }
  private get memory(): EnrollMemory {
    return readMemory(this.deps.storage, this.pubkey);
  }
  private remember(memory: EnrollMemory): void {
    writeMemory(this.deps.storage, this.pubkey, memory);
  }

  /** One call, with a fresh proof; a replayed proof is signed again once. Anything that isn't an answer is "unavailable". */
  private async call(path: BitrelayPath, body?: string, again = true): Promise<BitrelayAnswer> {
    const method = path === BITRELAY_PATHS.usage ? "GET" : "POST";
    let answer: BitrelayAnswer;
    try {
      const { authorization, setup } = await this.deps.proof({ path, method, ...(body !== undefined ? { body } : {}) });
      this.setup = setup;
      const response = await this.deps.fetch(`${BITRELAY}${path}`, {
        method,
        headers: { Authorization: authorization, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        ...(body !== undefined ? { body } : {}),
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer"
      });
      const parsed = await response.json().catch(() => null);
      answer = readAnswer(path, response.status, parsed, response.headers.get("Retry-After"), this.deps.now());
    } catch {
      answer = { t: "unavailable" };
    }
    return answer.t === "replayed" && again ? this.call(path, body, false) : answer;
  }

  /** The account page was shown: is there anything to offer? */
  async check(): Promise<void> {
    const memory = this.memory;
    if (memory.enrolled || this.busy || this.view.t !== "hidden") return;
    this.busy = true;
    try {
      const answer = await this.call(BITRELAY_PATHS.usage);
      if (answer.t === "enrolled") return this.remember({ enrolled: true });
      if (answer.t !== "not-enrolled") return; // quietly: the account is unaffected, and asked again on a later visit
      if (memory.pending && this.deps.now() >= memory.pending.after) return await this.resume(memory.pending.policyVersion);
      this.show({ t: "offer", once: !memory.offered });
    } finally {
      this.busy = false;
    }
  }

  /** "Not now" on the one-time offer: the lasting row stays. */
  notNow(): void {
    this.remember({ ...this.memory, offered: true });
    this.show({ t: "offer", once: false });
  }

  /** Pressed: what the claim means, in BitRelay's own words. */
  async begin(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.remember({ ...this.memory, offered: true });
    this.show({ t: "working" });
    try {
      await this.ask();
    } finally {
      this.busy = false;
    }
  }

  private async ask(): Promise<void> {
    const answer = await this.call(BITRELAY_PATHS.challenge, "{}");
    if (answer.t === "enrolled") return this.finish(null);
    if (answer.t === "challenge") {
      this.challenge = { challenge: answer.challenge, policyVersion: answer.policyVersion, plan: answer.plan };
      return this.show({ t: "confirm", disclosure: answer.disclosure, plan: answer.plan, keySaved: this.setup === "imported" });
    }
    this.fallBack(answer);
  }

  /** Confirmed. For an imported key, only with its private key saved somewhere separate. */
  async claim(keySaved: boolean): Promise<void> {
    if (this.busy || !this.challenge || this.view.t !== "confirm") return;
    if (this.view.keySaved && !keySaved) return;
    this.busy = true;
    const { policyVersion } = this.challenge;
    this.show({ t: "working" });
    try {
      await this.send(policyVersion, true);
    } finally {
      this.busy = false;
    }
  }

  private async send(policyVersion: string, retry: boolean): Promise<void> {
    const challenge = this.challenge!;
    const answer = await this.call(BITRELAY_PATHS.claim, JSON.stringify({ challenge: challenge.challenge, setup: this.setup ?? "new" }));
    if (answer.t === "claimed") return this.finish(answer.plan ?? challenge.plan);
    if (answer.t === "busy") {
      // Their yes is kept, and claimed on a visit after BitRelay's day turns. Nothing is lost.
      this.remember({ ...this.memory, offered: true, pending: { policyVersion, after: this.deps.now() + answer.retryAfter * 1000 } });
      return this.show({ t: "later" });
    }
    if (answer.t === "challenge-invalid" && retry) return this.resume(policyVersion);
    // It may or may not have happened: the same claim again, once, is safe (201 or 200).
    if (answer.t === "unavailable" && retry) return this.send(policyVersion, false);
    this.fallBack(answer);
  }

  /** A yes already given, under this policy: a new challenge, and the claim, with the disclosure shown again only if it changed. */
  private async resume(policyVersion: string): Promise<void> {
    const answer = await this.call(BITRELAY_PATHS.challenge, "{}");
    if (answer.t === "enrolled") return this.finish(null);
    if (answer.t === "challenge") {
      this.challenge = { challenge: answer.challenge, policyVersion: answer.policyVersion, plan: answer.plan };
      if (answer.policyVersion === policyVersion) return this.send(policyVersion, false);
      return this.show({ t: "confirm", disclosure: answer.disclosure, plan: answer.plan, keySaved: this.setup === "imported" });
    }
    this.fallBack(answer);
  }

  private finish(plan: BitrelayPlan | null): void {
    this.remember({ enrolled: true });
    this.challenge = null;
    this.show({ t: "done", words: plan ? planWords(plan) : "the BitLogin allowance on BitRelay" });
  }

  private fallBack(answer: BitrelayAnswer): void {
    if (answer.t === "busy") return this.show({ t: "later" });
    if (answer.t === "stale-clock") return this.show({ t: "clock" });
    this.show({ t: "unavailable" });
  }

  /** Closed: the row, as before. */
  close(): void {
    this.challenge = null;
    this.show(this.memory.enrolled ? { t: "hidden" } : { t: "offer", once: false });
  }
}
