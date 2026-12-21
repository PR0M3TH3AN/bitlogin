// Every name and field BitLogin's debug logs can hold. Two logs, because the
// two sides see different things: the signer knows why it refused, and only the
// page knows that no answer came. The page still hears only "refused".
import type { Schema } from "./log.js";

const ms = 600_000;
/** What was asked, in groups. Everything to do with money is one word. */
const ask = [
  "state",
  "want",
  "allow",
  "sign",
  "encrypt",
  "decrypt",
  "read",
  "pass",
  "pair",
  "change", // a post, profile, look, item, list or follow put to the person
  "file",
  "world", // saves, scores, the bag
  "messages",
  "sessions",
  "agents",
  "money",
  "other",
] as const;

/** Kept by BitLogin's own frame, in BitLogin's own storage. */
export const bitlogin = {
  app: "bitlogin",
  causes: [],
  events: {
    worker: {
      state: ["ready", "slow", "swapped", "stopped", "unreadable", "ended"],
      ms,
    },
    // What the frame found when it opened.
    found: {
      who: ["nobody", "known", "guest", "visitor", "allowed", "failed"],
      ms,
    },
    allow: {
      by: ["window", "vr", "phone"],
      result: [
        "ok",
        "this-visit",
        "said-no",
        "other-site",
        "worker-failed",
        "late",
      ],
      ms,
    },
    // `since`: how many requests since Allow, so a later one can be told apart.
    ask: {
      ask,
      result: ["answered", "put-to-person", "refused"],
      why: [
        "signed-out",
        "locked",
        "not-allowed",
        "not-here",
        "bad-request",
        "too-often",
        "one-at-a-time",
        "person-said-no",
        "person-no-answer",
        "guest",
        "headset-key",
        "vr-off",
        "account-changed",
        "worker-timed-out",
        "worker-stopped",
        "worker-refused",
        "other",
      ],
      ms,
      since: 9999,
    },
    // A request that needs the person, from asked to answered. "never-shown"
    // means BitLogin's page or panel never came to collect it.
    question: {
      ask,
      state: [
        "asked",
        "shown",
        "yes",
        "no",
        "timed-out",
        "never-shown",
        "replaced",
      ],
      ms,
      since: 9999,
    },
    // Why someone is no longer signed in here.
    ended: {
      why: [
        "signed-out",
        "ran-out",
        "taken-back",
        "unchecked",
        "data-cleared",
        "bad-hand-off",
        "changed-elsewhere",
      ],
    },
  },
} as const satisfies Schema;

/** Kept by BitLogin's client, in the page that uses it. */
export const bitloginPage = {
  app: "bitlogin-page",
  causes: [],
  events: {
    signer: { state: ["loading", "ready", "loaded-only"], ms },
    window: { state: ["opened", "blocked", "closed"], ms },
    ask: {
      ask,
      result: ["answered", "refused", "no-answer", "not-as-asked"],
      ms,
      since: 9999,
    },
  },
} as const satisfies Schema;
