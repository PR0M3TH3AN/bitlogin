# Phone sign-in, reliable everywhere: backlog

Steps that make "signed in once, signed in everywhere" hold in the browsers people use, BitBrowser first. Each step is
a PR into beta, and main is the owner's word, as always.

## K1. The lock-keeper in BitBrowser (asked 2026-12-15)

**What happens.** BitBrowser (Wolvic's Chromium, on the Quest) logs "Failed to fetch a worker script" two or three
times for each BitLogin frame load. It does this on every BitLogin page:
- the world's signer frame at bitlogin.network and login.bitportal.network;
- top-level `/headset/` and `/connect/` too.

The owner's Quest logs show it for days before 12-15. The crypto worker loads and signs: 3 passes asked, 3 signed, on
12-15 at 19:02. What fails is the **lock-keeper** (`worker/lockKeeper.ts`, `docs/storage-access.md` SA-D5):
- it's `cryptoWorker.js` itself, started as a `SharedWorker`;
- `{ type: "module", name: "bitlogin-lock-keeper", extendedLifetime: true }`.

Live serves the script as JavaScript (200), and the CSP allows `worker-src 'self'`.

**What it costs the person.** With the lock on, each frame keeps its own lock, so the PIN is typed once in each
world, and "Lock now" in one world doesn't lock the others. That runs against "signed in once, signed in
everywhere", in the browser the owner plays in. Without the lock, nothing is lost: a kept sign-in needs no keeper.

**Fallback today.** It's correct, but noisy:
- `keeperPort` catches a constructor that throws;
- a keeper that fails later leaves a dead port, which the crypto worker never waits on;
- the failure isn't listened for, so the page never knows.

### K1.0 What's known (12-15, from code and the live build)

**BitBrowser's side.** BitBrowser read its Chromium 150, code only:
- SharedWorker and SharedWorkerExtendedLifetime are on, and nothing disables them.
- "Failed to fetch a worker script." comes only from the renderer, after the worker was admitted and started. So the
  script, or one of its static imports, failed to load in the shared worker.

**BitLogin's side:**
- **Not only the Storage Access handle.**
  - On a top-level page (`/headset/`, `/connect/`) there is no handle (`storageAccessOffered()` is false when not
    framed). The keeper there is a plain `new SharedWorker(cryptoWorker.js, { type: "module", name, extendedLifetime })`,
    and it fails too: one error a load in the owner's logs.
  - In a frame with a handle, the frame's own worker is a SharedWorker too (`onHandle`), and `orElse` falls back to a
    dedicated worker. Signing goes on either way.
  - So falling back from the handle's SharedWorker to `new SharedWorker` wouldn't help.
- **The script and its imports load as a dedicated worker.**
  - `cryptoWorker.js` has 10 static imports of `bitlogin-shared-*.js` chunks. On live, all 12 chunks it reaches are
    200, `application/javascript`, `nosniff`, `cross-origin-resource-policy: same-origin`, from the same origin.
  - The same URL started as a dedicated module worker loads and signs.
  - So it's the shared worker's load that fails in BitBrowser, not the files.
  - The suspects left are on BitBrowser's side: how its embedding loads a shared worker's script and its imports
    (a module with static imports especially), or `extendedLifetime`.
  - K1.1's rows answer it. A module with a static import is BitBrowser's added row.
- **What K1.2 does for this.** The classic IIFE keeper has no imports at all, which removes the import suspect along
  with the module one.

### K1.1 Find what fails (BitBrowser tests, on the runner's build)

A test page at a BitLogin address starts each of these, top-level and in a frame under another site, and says which
answer a ping:

| | script | options |
|---|---|---|
| a | a ten-line classic script | `{ name }` |
| b | the same as a module | `{ type: "module", name }` |
| c | b with `extendedLifetime: true` | |
| d | `cryptoWorker.js`, as today | `{ type: "module", name, extendedLifetime: true }` |

The same page in desktop Chromium is the control. Each row says whether the `error` event fired, and what the console
said.

### K1.2 If a classic SharedWorker runs there (a works, b or d don't)

- Build the keeper as its own **classic** script: `lockKeeper.js`, a bundled IIFE with no imports. It's a separate
  entry in `vite.config.ts`, with the keeper's code only (`runKeeper`, `createKeeper`), never the crypto worker's.
- Start it with `{ name: LOCK_KEEPER_NAME }` and the same options on every call. Add `extendedLifetime` only where
  K1.1 shows it's harmless.
- The keeper's name changes, as `bitlogin-lock-keeper-2`. That way a page from before and a page after never meet
  under one name with different options, which Chromium refuses.
- **Quiet error:** `keeperPort` listens for the SharedWorker's own `error` event and drops the keeper. The frame page
  then tells its crypto worker "no keeper", and the worker stops pinging. The console line Chromium writes itself
  stays: no page can silence it.
- **Tests:**
  - unit tests: the keeper bundle has no `import` and no crypto worker code (a source check of the built file);
  - Chromium: two worlds share one PIN through the classic keeper, as `storage-access` tests do today;
  - a keeper that fails to load leaves each frame working on its own lock, with no ping sent to it.
- **Unchanged:** the keeper is still one per storage. Worlds share it where their frames are on BitLogin's own storage
  (SA), or under the same top-level site, as today.
- **Cost:** one more file in `release/` for BitPortal to vendor. The keeper also no longer carries the crypto
  worker's code, which is smaller and better.

#### K1.2 as built (12-16)

Built without waiting for K1.1's BitBrowser rows. Those need two https hosts the Quest trusts, which are new hosts and
the owner's word, so the orchestrator dropped them. Classic SharedWorker is on in BitBrowser's Chromium 150, and the
classic keeper with no imports removes both suspects. The proof is the owner's log after the release: no "Failed to
fetch a worker script", and one PIN across worlds.
- `worker/keeperWorker.ts`, built by `vite.keeper.config.ts` as `bitlogin-lock-keeper.js`: one IIFE of about 1 kB.
- Started from `new URL(KEEPER_FILE, workerUrl)` with `{ name: "bitlogin-lock-keeper-2", extendedLifetime: true }`.
  `extendedLifetime` is kept: it is what keeps the key five minutes past the last frame, it is on in BitBrowser's
  Chromium, and it has nothing to do with fetching the script.
- Its `error` event sends the worker `KEEPER_GONE`: the worker closes the port and stops pinging (`dropKeeper`).
- `cryptoWorker.js` still runs as the keeper when started under the old name, for a page from before.
- The vendored "widget" set names `bitlogin-lock-keeper.js`, as it names `cryptoWorker.js`.

### K1.3 If no SharedWorker runs there

Then nothing in a page can hold one opened key across worlds in BitBrowser. What could, and what each costs:

1. **BitBrowser holds the lock state, not the key.** A native bridge, or its trusted panel, keeps only "open until T"
   and "locked", per BitLogin address:
   - each frame's worker still needs the opened key, so this alone doesn't save the PIN;
   - it would only carry "Lock now" across worlds.
   - Cost: a BitBrowser API, and a trust question for little gain. Not recommended alone.
2. **BitBrowser holds the opened key, sealed.** The bridge keeps the lock's opened key for the lock's idle time,
   handed only to BitLogin's own origin, as the keeper does:
   - this saves the PIN across worlds;
   - but the key then lives in the browser's native memory, outside BitLogin's origin, and BitBrowser joins what has
     to be trusted with it.
   - Cost: a native API in BitBrowser, its own review, and the owner's yes on that trust (a privacy and security
     trade-off, so it goes to him with its cost).
3. **No PIN in BitBrowser at all:** no lock there, as today without the lock. A kept sign-in is shared by storage,
   not a keeper. The person chooses it, so it costs nothing to build, but the device is unprotected if someone else
   picks up the headset.
4. **One BitLogin frame for every world.** BitBrowser keeps a single BitLogin context alive across worlds. That's
   SA's step 2 as first designed (one worker across worlds), which SA-D5 replaced because the crypto worker holds one
   world's state. Cost: a large change to the worker. Not recommended.

The recommendation, if K1.1 finds no SharedWorker at all: 2, asked of the owner with its cost, or 3 until it's built.

### K1.4 Order

1. BitBrowser runs K1.1 and reports the grid. (Its BitBrowser rows were dropped on 12-16; the desktop Chromium rows
   still run.)
2. K1.2 (or the K1.3 choice put to the owner), with the quiet error. One PR into beta.
3. BitBrowser's trial: two worlds, the lock on, one PIN.
