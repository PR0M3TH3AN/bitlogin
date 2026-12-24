# Deploying: built here, sent to Vercel prebuilt

**Since 2026-12-15.** The owner: "We should always build the sites ourselves. And send vercel only the publish
version." Remote builds were 85% of the Vercel bill and tripped its spend cap, which paused every site for a while.

- **Vercel builds nothing.** `vercel.json` has `git.deploymentEnabled: false`: a push to any branch (main included)
  makes no deployment.
- **`scripts/deploy.sh`** builds on this machine and sends only the built files:

  | Command | From | To |
  |---|---|---|
  | `npm run deploy:preview` | the current branch, as pushed | a preview of the `bitlogin` project |
  | `npm run deploy:production` | `main`, as pushed (bitlogin-main) | bitlogin.network and its other addresses |
  | `npm run deploy:beta` | `beta`, as pushed | the beta site (`bitlogin-beta`) |

  Each one refuses unless the checkout is clean and equal to GitHub. Then it runs `npm ci`, `vercel pull`,
  `vercel build` (the build command in `vercel.json`, run here), and `vercel deploy --prebuilt`. Then it checks that
  the deployed widget is the one built, the signer's `frame-ancestors`, `/connect/`'s `X-Frame-Options: DENY`, and
  for beta its channel mark. A preview is read through `vercel curl`, which uses the project's existing
  automation bypass. It is never done by turning protection off.
- **Production is still the owner's word.** It is the release step in `docs/VENDOR-ROLLOUT.md`: merge, then
  `deploy:production` in bitlogin-main, then `npm run release` and the four checks.
- **Heavy:** run it through the machine's lock: `sh scripts/heavy.sh npm run deploy:production`.

## Proof that nothing served changed (2026-12-15, commit d19076f)

The same commit was deployed twice as a preview of the `bitlogin` project: once built by Vercel as before
(`bitlogin-fiqxad7ss…`), and once by `npm run deploy:preview` (`bitlogin-3prd9zbou…`).

- **Headers:** 15 paths were compared on status and every security and content header: `/`, `/index.html`,
  `/connect/`, `/connect/panel/`, `/signer/`, `/signer/index.html`, `/headset/`, `/pair/`, `/account.html` (307),
  `/.well-known/webauthn`, the widget, `build.json`, the manifest, `/docs.html`, and a 404. All 15 were identical.
  On five of them every non-volatile header was identical too (everything except date, age, ids and cache state).
  The ETag was the same.
- **Bytes:** the widget, `/assets/headset.js` and `build.json` were identical. `index.html` differed only in the
  feedback toolbar Vercel adds to every preview, which carries each deployment's own id. It is not in this repo's
  files and isn't added in production.
- **Locally:** the `.vercel/output/config.json` that `vercel build` writes carries `vercel.json`'s six header rules
  exactly, keys and values in order, plus its redirect. `.vercel/output/static` is byte-for-byte
  `npm run build:demo`'s `packages/demo/dist`.

## What a browser may keep

Files named after their content (`bitlogin-shared-<hash>.js`) may be kept for good: another content has another name.
`scripts/keep-hashed.mjs` names each such file of the build in `.vercel/output/config.json`, one rule for each. Never by a
pattern: that would also reach "not found", and a browser would keep missing a file that a rollback brings back. Everything
with a fixed name (pages, `build.json`, `sw.js`, the workers, `bitlogin.js`) is asked for again each time, as before.

A browser that keeps a file also keeps the headers it came with, so changed headers for these files need changed names.
That happens by itself: the headers `vercel.json` gives them are part of the hash in the name (`headersInNames` in
`packages/widget/vite.config.ts`). None of these files is ever started as a worker, where a file's own policy counts:
`cryptoWorker.js`, `bitlogin-lock-keeper.js` and `bitlogin-speed.js` have fixed names.

A rollback needs nothing more: the older deployment has its own files and its own rules, and its pages, never kept, name
its own files. The deploy checks one hashed file, the fixed names, and the answer for a file that isn't there.
