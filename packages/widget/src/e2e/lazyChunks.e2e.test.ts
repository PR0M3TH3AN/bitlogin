[
  {
    "name": "vendoring BitLogin into an app > reads every relative file a built file loads, in each form a build writes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/scripts/vendor-lib.test.mjs",
    "location": {
      "line": 21,
      "column": 3
    }
  },
  {
    "name": "vendoring BitLogin into an app > takes every file for 'all', and only what the widget loads for 'widget'",
    "file": "/home/user/Documents/GitHub/bitlogin-open/scripts/vendor-lib.test.mjs",
    "location": {
      "line": 26,
      "column": 3
    }
  },
  {
    "name": "vendoring BitLogin into an app > refuses a set with a hole in it, and a set it does not know",
    "file": "/home/user/Documents/GitHub/bitlogin-open/scripts/vendor-lib.test.mjs",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "vendoring BitLogin into an app > touches only BitLogin's own files in an app's folder",
    "file": "/home/user/Documents/GitHub/bitlogin-open/scripts/vendor-lib.test.mjs",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "vendoring BitLogin into an app > writes the record the apps already check, and finds every way a folder can differ from it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/scripts/vendor-lib.test.mjs",
    "location": {
      "line": 43,
      "column": 3
    }
  },
  {
    "name": "global session registry > returns null when nobody is signed in",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/globalSession.test.ts",
    "location": {
      "line": 15,
      "column": 3
    }
  },
  {
    "name": "global session registry > records and returns the session, as a copy",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/globalSession.test.ts",
    "location": {
      "line": 19,
      "column": 3
    }
  },
  {
    "name": "global session registry > only the owning element can clear its session",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/globalSession.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "global session registry > the most recent sign-in wins across elements",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/globalSession.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "element wiring > every login dispatch records the session; every teardown clears it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/globalSession.test.ts",
    "location": {
      "line": 53,
      "column": 3
    }
  },
  {
    "name": "createHeadlessSigner > restores a cached session and exposes the identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/headless.test.ts",
    "location": {
      "line": 47,
      "column": 3
    }
  },
  {
    "name": "createHeadlessSigner > signs an event once a session is present",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/headless.test.ts",
    "location": {
      "line": 54,
      "column": 3
    }
  },
  {
    "name": "createHeadlessSigner > encrypts/decrypts via nip44 after restore",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/headless.test.ts",
    "location": {
      "line": 62,
      "column": 3
    }
  },
  {
    "name": "createHeadlessSigner > falls back to getSessionStatus when getPublicKey is called before restore",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/headless.test.ts",
    "location": {
      "line": 69,
      "column": 3
    }
  },
  {
    "name": "createHeadlessSigner > returns null from restore and rejects signing when no session is cached",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/headless.test.ts",
    "location": {
      "line": 75,
      "column": 3
    }
  },
  {
    "name": "createHeadlessSigner > destroy() terminates the worker",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/headless.test.ts",
    "location": {
      "line": 84,
      "column": 3
    }
  },
  {
    "name": "deriveCredentialFromPrf — COMPATIBILITY CONTRACT > derives the frozen v1 vectors",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 16,
      "column": 3
    }
  },
  {
    "name": "deriveCredentialFromPrf — COMPATIBILITY CONTRACT > the PRF evaluation salt is the frozen v1 constant",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "deriveCredentialFromPrf — COMPATIBILITY CONTRACT > is deterministic and input-sensitive",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "deriveCredentialFromPrf — COMPATIBILITY CONTRACT > produces a valid login name shape and a full-entropy password",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "deriveCredentialFromPrf — COMPATIBILITY CONTRACT > rejects PRF outputs that are not 32 bytes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "ceremony options > sign-in options: discoverable, user-verified, PRF evaluated with the v1 salt",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "ceremony options > create options: resident key required, both alg families, opaque random user id",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "ceremony options > honors an explicit rpId in both ceremonies",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 74,
      "column": 3
    }
  },
  {
    "name": "ceremony options > pins the assertion to one credential when given (audit BL-17)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 79,
      "column": 3
    }
  },
  {
    "name": "ceremony options > labels each created passkey distinguishably (audit follow-up)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 87,
      "column": 3
    }
  },
  {
    "name": "extractPrfOutput > returns the 32-byte PRF result from ArrayBuffer or view",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 102,
      "column": 3
    }
  },
  {
    "name": "extractPrfOutput > returns null when PRF is absent or wrong-sized (unsupported authenticator)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 108,
      "column": 3
    }
  },
  {
    "name": "passkeySupported > detects the WebAuthn entry point",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/passkey.test.ts",
    "location": {
      "line": 116,
      "column": 3
    }
  },
  {
    "name": "public session record > round-trips the public identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "public session record > stores only public data -- never key material",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 33,
      "column": 3
    }
  },
  {
    "name": "public session record > omits name when the widget doesn't know one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 43,
      "column": 3
    }
  },
  {
    "name": "public session record > returns null when nothing is stored",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "public session record > clear removes the record so 'signed in' can't outlive logout",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "public session record > parsePublicSession > accepts a well-formed record",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 64,
      "column": 5
    }
  },
  {
    "name": "public session record > parsePublicSession > treats corrupt or partial records as no session, not an error",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 68,
      "column": 5
    }
  },
  {
    "name": "public session record > parsePublicSession > drops an empty name rather than surfacing a blank identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/publicSession.test.ts",
    "location": {
      "line": 77,
      "column": 5
    }
  },
  {
    "name": "renderQrSvg > renders a complete standalone SVG with backing, eyes, and dots",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/qr.test.ts",
    "location": {
      "line": 11,
      "column": 3
    }
  },
  {
    "name": "renderQrSvg > draws exactly the dark data modules the encoder produced, minus finder zones",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/qr.test.ts",
    "location": {
      "line": 21,
      "column": 3
    }
  },
  {
    "name": "renderQrSvg > keeps the quiet zone: no dot within four modules of the edge",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/qr.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "renderQrSvg > escapes nothing it shouldn't: the payload never appears in the markup",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/qr.test.ts",
    "location": {
      "line": 54,
      "column": 3
    }
  },
  {
    "name": "where some relays didn't answer > every sign-in and recovery path takes RelaysSlowError to Try again before anything else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/relaysSlow.test.ts",
    "location": {
      "line": 14,
      "column": 3
    }
  },
  {
    "name": "where some relays didn't answer > a passkey's new account and a recovery's rebuild are only a second press, in plain words",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/relaysSlow.test.ts",
    "location": {
      "line": 18,
      "column": 3
    }
  },
  {
    "name": "summarizeReplicaHealth > is healthy only when every relay holds both capsules",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "summarizeReplicaHealth > is degraded when a relay lacks a copy but two still hold each",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 41,
      "column": 3
    }
  },
  {
    "name": "summarizeReplicaHealth > is at risk when either capsule is down to one relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 53,
      "column": 3
    }
  },
  {
    "name": "summarizeReplicaHealth > says which sign-in path is gone when a capsule is on no relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 65,
      "column": 3
    }
  },
  {
    "name": "summarizeReplicaHealth > does not offer repair to a session a password change left behind",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 87,
      "column": 3
    }
  },
  {
    "name": "summarizeReplicaHealth > claims nothing when no relay answered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 99,
      "column": 3
    }
  },
  {
    "name": "replicaStatusLabel > has a label for every status",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "buildKeyBackupText > carries both keys and never a recovery phrase",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 119,
      "column": 3
    }
  },
  {
    "name": "relayProblemNotes > says nothing about a relay that holds both capsules",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 136,
      "column": 3
    }
  },
  {
    "name": "relayProblemNotes > quotes the relay's refusal for the capsule it refused",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 146,
      "column": 3
    }
  },
  {
    "name": "relayProblemNotes > calls out a relay that accepts a capsule and then does not serve it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 161,
      "column": 3
    }
  },
  {
    "name": "relayProblemNotes > falls back to the connection error for a relay that did not answer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 167,
      "column": 3
    }
  },
  {
    "name": "relayProblemNotes > flattens and caps whatever a relay sends",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/replicaHealth.test.ts",
    "location": {
      "line": 181,
      "column": 3
    }
  },
  {
    "name": "reading a file that Export identity made > knows the recovery export, exactly as it was downloaded",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/restoreFile.test.ts",
    "location": {
      "line": 15,
      "column": 3
    }
  },
  {
    "name": "reading a file that Export identity made > knows the key file, exactly as it was downloaded, and takes the key out whole",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/restoreFile.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "reading a file that Export identity made > refuses a recovery export that was altered, and says why",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/restoreFile.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "reading a file that Export identity made > takes no key from a file that holds none, a cut one, or more than one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/restoreFile.test.ts",
    "location": {
      "line": 41,
      "column": 3
    }
  },
  {
    "name": "reading a file that Export identity made > does not read what is not a file of text, or one too large to be an export",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/restoreFile.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "widget security policy > does not expose manual-password creation, recovery, or rotation controls",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "widget security policy > keeps username/password primary; the extension method is a secondary affordance",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "widget security policy > keeps every alternative method inside the collapsed options menu",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "widget security policy > passkey registration cannot grant a session before the recovery ceremony",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 74,
      "column": 3
    }
  },
  {
    "name": "widget security policy > an imported key gets no session before its private key is acknowledged as saved",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 89,
      "column": 3
    }
  },
  {
    "name": "widget security policy > a phrase rebuild publishes nothing until the user confirms the identity shown",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 122,
      "column": 3
    }
  },
  {
    "name": "widget security policy > the signed relay list never delays sign-in and never overrides a host's own relays",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 138,
      "column": 3
    }
  },
  {
    "name": "widget security policy > checks relay health only when the user asks",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 153,
      "column": 3
    }
  },
  {
    "name": "widget security policy > the passkey row lives inside the menu with an honest custody label",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 167,
      "column": 3
    }
  },
  {
    "name": "widget security policy > keeps all network I/O out of the element",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 182,
      "column": 3
    }
  },
  {
    "name": "widget security policy > treats the bunker URI as a secret and keeps the element storage-free",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 191,
      "column": 3
    }
  },
  {
    "name": "widget security policy > extension sessions never claim window.nostr and never persist",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 202,
      "column": 3
    }
  },
  {
    "name": "widget security policy > renders vault integrity warnings on the management screen",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 218,
      "column": 3
    }
  },
  {
    "name": "widget security policy > documents only same-origin self-hosting, never a remote demo embed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 223,
      "column": 3
    }
  },
  {
    "name": "widget security policy > pins the deployment CSP and baseline browser headers",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 240,
      "column": 3
    }
  },
  {
    "name": "widget security policy > lets other sites frame the embedded signer, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 279,
      "column": 3
    }
  },
  {
    "name": "widget security policy > serves the workers, the signer frame's too, under the general rule: no https from a worker",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 326,
      "column": 3
    }
  },
  {
    "name": "widget security policy > lets the sign-in window keep its link to the page that opened it, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 334,
      "column": 3
    }
  },
  {
    "name": "widget security policy > lets the headset page keep its link to the world that opened it, and is otherwise every page (2026-12-07)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 353,
      "column": 3
    }
  },
  {
    "name": "widget security policy > gives the e2e servers the live site's headers, path by path, as Vercel matches them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 375,
      "column": 3
    }
  },
  {
    "name": "widget security policy > lets only the clients BitLogin lists frame the sign-in panel, and changes nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 385,
      "column": 3
    }
  },
  {
    "name": "widget security policy > sends the old Try it page to the account page, and nothing else anywhere (docs/account-at-its-own-address.md)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 407,
      "column": 3
    }
  },
  {
    "name": "widget security policy > keeps demo pages free of inline scripts and remote font dependencies",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/securityPolicy.test.ts",
    "location": {
      "line": 415,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > create -> publish -> clean-device password login produces the identical everyday pubkey",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 60,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > import an existing nsec -> clean-device login and phrase recovery both reproduce the imported npub (§SF10)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 88,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > login and password change both surface the embedded recovery capsule event (recovery export must work without a fresh phrase-recovery)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 138,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > rejects malformed keys on import (§SF10)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 185,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > wrong password on a real account is indistinguishable from a nonexistent account (§16.3)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 192,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > recover -> establish new credentials -> clean-device login with the new password works, same everyday identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 217,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > recovery collision refusal does not advance the recovery chain or overwrite the occupied credential",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 275,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > a rejected recovery refresh publishes neither a new credential nor a new recovery generation",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 329,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > a credential-write failure advances pending recovery state so retry cannot fork the recovery chain",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 379,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > recovery export file lets recovery succeed even when every configured relay is unreachable (§19.5)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 437,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > known-password change tombstones the old locator and a stale replay of the old capsule does not win",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 486,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > relay loss -> replica repair restores both capsules, including keyless recovery-event rebroadcast",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 526,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > a device that has seen a higher generation refuses a lower one by default, unless explicitly acknowledged (§16.2 step 6)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 563,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > old password rotated away on another device still fails closed even when a holdout relay never received the tombstone (§16.2 step 6, §18.1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 600,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > relays disagreeing about the latest capsule for the same address are detected (§16.2 step 8)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 661,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > registering again with a login name + password that's already taken refuses to overwrite the existing account (§15.6)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 710,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > a rejected registration recovery write never publishes the credential capsule",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 741,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > a rotation that cannot publish the new capsule leaves the OLD password working (§18.1 ordering)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 764,
      "column": 3
    }
  },
  {
    "name": "BitLogin Phase 0 end-to-end scenarios (§32) > rotating to a new password that collides with another account under the same login name is refused (§18.1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/account.e2e.test.ts",
    "location": {
      "line": 794,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > registers against the live list's shape, and writes only where it was answered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > refuses where the slow relay holds an account the others don't: found when it is asked again",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > says it couldn't check where a relay that connected never finishes, and writes nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 79,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > registers where the only relay holding an account is down, writes nothing there, and repair never writes over it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 96,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > says it couldn't check where too few relays answer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 120,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > refuses a password change onto an address another account holds on the slow relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 129,
      "column": 3
    }
  },
  {
    "name": "an account address is free only when the relays that could hold one say so > refuses a recovery onto a login name and password another account holds on the slow relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/freeCheck.e2e.test.ts",
    "location": {
      "line": 149,
      "column": 3
    }
  },
  {
    "name": "an account made from a guest's own recovery phrase > has the key that phrase makes, recorded as derived, and refuses a phrase that isn't one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/guestPhrase.e2e.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > reports every relay as current right after registration",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > tells a relay that dropped the capsules apart from one that is down",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 60,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > every relay dropped the account: the check sees it, and repair from a live session brings both sign-in paths back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 93,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > rebroadcastCapsules tops up a relay that dropped the account and reports what was accepted",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 153,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > does not count a copy whose signature fails to verify",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 187,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > flags a session left behind by a password change on another device",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 215,
      "column": 3
    }
  },
  {
    "name": "replica health check (§24.4) > refuses to check against an event that is not a valid capsule",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/health.e2e.test.ts",
    "location": {
      "line": 242,
      "column": 3
    }
  },
  {
    "name": "passwords created before manual entry was removed still work > registers and signs back in with a hand-typed password",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/legacyPassword.e2e.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "passwords created before manual entry was removed still work > still refuses the wrong password for such an account",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/legacyPassword.e2e.test.ts",
    "location": {
      "line": 73,
      "column": 3
    }
  },
  {
    "name": "passwords created before manual entry was removed still work > lets a legacy-password account rotate onto a generated one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/legacyPassword.e2e.test.ts",
    "location": {
      "line": 90,
      "column": 3
    }
  },
  {
    "name": "passwords created before manual entry was removed still work > derives keys from every legacy password shape without inspecting it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/legacyPassword.e2e.test.ts",
    "location": {
      "line": 120,
      "column": 3
    }
  },
  {
    "name": "publishInitialProfile (§15.8, §28.1) > publishes default profile and relay lists for a genuinely new identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/profileEvents.test.ts",
    "location": {
      "line": 21,
      "column": 3
    }
  },
  {
    "name": "publishInitialProfile (§15.8, §28.1) > never overwrites an existing profile when the everyday identity is an imported nsec (§28.1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/profileEvents.test.ts",
    "location": {
      "line": 46,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > a generated account's identity is the one its phrase derives, and its capsules say so",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > an imported key is never reported as derived, at login or at recovery",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 103,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > every relay dropped the account: the phrase alone rebuilds the same identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 140,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > the preview reports public traces of the derived identity when they survive",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 214,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > refuses a rebuild while the capsule still exists, or when relays did not answer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 248,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > for an imported key, the preview shows a different identity than the account's own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 284,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > an account fits its fixed-size capsule however long the relay list gets",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 309,
      "column": 3
    }
  },
  {
    "name": "seed-derived everyday identity (§11.6) and rebuild from phrase (§17.6) > the real built-in relay addresses leave room in the credential capsule",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/seedDerived.e2e.test.ts",
    "location": {
      "line": 350,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 conversation key + encrypt/decrypt round trip > derives the same conversation key from both directions (ECDH symmetry)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 8,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 conversation key + encrypt/decrypt round trip > round-trips plaintext of varying lengths",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 16,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 conversation key + encrypt/decrypt round trip > fails MAC verification when the payload is tampered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 26,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 conversation key + encrypt/decrypt round trip > fails to decrypt with the wrong conversation key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 33,
      "column": 3
    }
  },
  {
    "name": "NostrSigner (NIP-07-shaped API, §26.2) > exposes the correct public key and signs a valid event",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "NostrSigner (NIP-07-shaped API, §26.2) > encrypts and decrypts NIP-44 messages between two signers",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 52,
      "column": 3
    }
  },
  {
    "name": "NostrSigner (NIP-07-shaped API, §26.2) > encrypts and decrypts legacy NIP-04 messages between two signers",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 59,
      "column": 3
    }
  },
  {
    "name": "NostrSigner (NIP-07-shaped API, §26.2) > refuses to sign after destroy() (§21.4 logout)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/signer.test.ts",
    "location": {
      "line": 66,
      "column": 3
    }
  },
  {
    "name": "sign-in and recovery where the relays holding the account are slow or unreached > signs in on the second ask where the three holders answer after the first ask's time",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/slowRelays.e2e.test.ts",
    "location": {
      "line": 37,
      "column": 3
    }
  },
  {
    "name": "sign-in and recovery where the relays holding the account are slow or unreached > says not found only where every listed relay was reached and answered empty",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/slowRelays.e2e.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "sign-in and recovery where the relays holding the account are slow or unreached > says try again, never not found, where the holders connected and never answered, even when asked again",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/slowRelays.e2e.test.ts",
    "location": {
      "line": 56,
      "column": 3
    }
  },
  {
    "name": "sign-in and recovery where the relays holding the account are slow or unreached > says try again, never not found, where the holders couldn't be reached at all and the rest answered empty",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/slowRelays.e2e.test.ts",
    "location": {
      "line": 70,
      "column": 3
    }
  },
  {
    "name": "sign-in and recovery where the relays holding the account are slow or unreached > holds recovery to the same: an unreached holder is try again, never not found (so never the rebuild)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/account/slowRelays.e2e.test.ts",
    "location": {
      "line": 85,
      "column": 3
    }
  },
  {
    "name": "Recovery capsule round trip (§14, §12.3) > requires TLS except for explicit loopback development relays",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 39,
      "column": 3
    }
  },
  {
    "name": "Recovery capsule round trip (§14, §12.3) > builds, signs, decrypts, and validates a recovery capsule",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 59,
      "column": 3
    }
  },
  {
    "name": "Recovery capsule round trip (§14, §12.3) > rejects decryption with the wrong key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 96,
      "column": 3
    }
  },
  {
    "name": "Recovery capsule round trip (§14, §12.3) > detects a broken previous_recovery_event_id hash chain (§12.4.9)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 126,
      "column": 3
    }
  },
  {
    "name": "Recovery capsule round trip (§14, §12.3) > accepts a valid hash chain",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 142,
      "column": 3
    }
  },
  {
    "name": "Credential capsule round trip (§13, §12.1, §12.2) > builds, signs, decrypts, and validates a credential capsule embedding the signed recovery event",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 160,
      "column": 3
    }
  },
  {
    "name": "Credential capsule round trip (§13, §12.1, §12.2) > rejects a credential payload whose embedded recovery event author does not match recovery_public_key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 216,
      "column": 3
    }
  },
  {
    "name": "Credential capsule round trip (§13, §12.1, §12.2) > produces a signed tombstone with empty content for the old locator (§18.1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/capsules/capsules.test.ts",
    "location": {
      "line": 263,
      "column": 3
    }
  },
  {
    "name": "a recovery phrase as a person types it > is the same phrase with capitals, with extra spaces, and across lines",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/bip39.test.ts",
    "location": {
      "line": 9,
      "column": 3
    }
  },
  {
    "name": "a recovery phrase as a person types it > is still refused when a word is wrong, missing or out of order",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/bip39.test.ts",
    "location": {
      "line": 26,
      "column": 3
    }
  },
  {
    "name": "ScalarExpand (§11.4 test vector) > derives a stable, valid scalar for fixed input on counter 0",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 18,
      "column": 3
    }
  },
  {
    "name": "ScalarExpand (§11.4 test vector) > different info labels from the same PRK yield different, independent scalars",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "ScalarExpand (§11.4 test vector) > forced counter increment: a crafted PRK/info pair that fails candidate 0x00 recovers on a later counter",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "RFC 8785 JCS canonicalization (§11.9) > sorts object keys and removes insignificant whitespace",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 59,
      "column": 3
    }
  },
  {
    "name": "RFC 8785 JCS canonicalization (§11.9) > produces identical output regardless of input key order",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "Padding buckets (§11.8) > pads small payloads to the 1024-byte bucket",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 72,
      "column": 3
    }
  },
  {
    "name": "Padding buckets (§11.8) > selects the next bucket up when the payload does not fit the smaller one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 79,
      "column": 3
    }
  },
  {
    "name": "Padding buckets (§11.8) > rejects a payload larger than every bucket",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 86,
      "column": 3
    }
  },
  {
    "name": "Padding buckets (§11.8) > rejects corrupted (non-zero) padding tail on unpad",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "Padding buckets (§11.8) > only uses the three specified bucket sizes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 98,
      "column": 3
    }
  },
  {
    "name": "Argon2id bitlogin-argon2id-v1 profile (§11.2) > derives a deterministic 32-byte key from password + salt",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 104,
      "column": 3
    }
  },
  {
    "name": "Argon2id bitlogin-argon2id-v1 profile (§11.2) > produces different output for different passwords",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 113,
      "column": 3
    }
  },
  {
    "name": "BIP-39 recovery phrase (§10, §11.5) > encodes 128 bits of entropy into a valid 12-word mnemonic",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 122,
      "column": 3
    }
  },
  {
    "name": "BIP-39 recovery phrase (§10, §11.5) > rejects an invalid mnemonic",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 129,
      "column": 3
    }
  },
  {
    "name": "BIP-39 recovery phrase (§10, §11.5) > derives a 64-byte seed deterministically with an empty BIP-39 passphrase",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 133,
      "column": 3
    }
  },
  {
    "name": "secp256k1 Schnorr (§11.1, §11.6) > generates a valid private key and matching public key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 144,
      "column": 3
    }
  },
  {
    "name": "secp256k1 Schnorr (§11.1, §11.6) > signs and verifies a message hash",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 151,
      "column": 3
    }
  },
  {
    "name": "AES-256-GCM (§11.7) > round-trips plaintext with matching associated data",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 163,
      "column": 3
    }
  },
  {
    "name": "AES-256-GCM (§11.7) > fails authentication when associated data does not match",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 172,
      "column": 3
    }
  },
  {
    "name": "AES-256-GCM (§11.7) > fails authentication when ciphertext is tampered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 179,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > derives the same conversation key from either side of the ECDH exchange",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 190,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > round-trips a %i-byte plaintext",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 198,
      "column": 62
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > rejects a plaintext of zero bytes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 205,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > validates conversation-key and nonce lengths before cryptographic use",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 210,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > rejects unsupported encodings and undersized payloads before parsing fields",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 218,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > new Uint8Array(98)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 223,
      "column": 12
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > new Uint8Array(98)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 224,
      "column": 36
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > enforces the documented browser cap before base64 decoding",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 227,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > fails to decrypt with the wrong conversation key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 234,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > fails to decrypt a tampered payload",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 241,
      "column": 3
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > encrypted",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 244,
      "column": 19
    }
  },
  {
    "name": "NIP-44 v2 (window.nostr.nip44 provider surface) > bytes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 246,
      "column": 36
    }
  },
  {
    "name": "NIP-04 (window.nostr.nip04 provider surface) > round-trips a %i-byte plaintext",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 251,
      "column": 41
    }
  },
  {
    "name": "NIP-04 (window.nostr.nip04 provider surface) > produces the documented \"<ciphertext>?iv=<iv>\" payload shape",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 261,
      "column": 3
    }
  },
  {
    "name": "NIP-04 (window.nostr.nip04 provider surface) > fails to decrypt with the wrong private key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 268,
      "column": 3
    }
  },
  {
    "name": "NIP-04 (window.nostr.nip04 provider surface) > rejects a payload missing the \"?iv=\" suffix",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 287,
      "column": 3
    }
  },
  {
    "name": "Nonce/IV control stays off the package surface (§11.1) > does not re-export the nonce/IV-taking helpers from crypto/index",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 310,
      "column": 3
    }
  },
  {
    "name": "Nonce/IV control stays off the package surface (§11.1) > public encrypt functions take no nonce/IV argument",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 320,
      "column": 3
    }
  },
  {
    "name": "Nonce/IV control stays off the package surface (§11.1) > public encrypt functions produce a fresh nonce every call",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 326,
      "column": 3
    }
  },
  {
    "name": "Nonce/IV control stays off the package surface (§11.1) > the test-only entry points still round-trip and pin their length checks",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 339,
      "column": 3
    }
  },
  {
    "name": "RNG fails closed (§11.1, §11.6) > throws when no crypto object exists at all",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 380,
      "column": 3
    }
  },
  {
    "name": "RNG fails closed (§11.1, §11.6) > throws when crypto exists but getRandomValues does not",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 386,
      "column": 3
    }
  },
  {
    "name": "RNG fails closed (§11.1, §11.6) > throws when getRandomValues is not callable",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 392,
      "column": 3
    }
  },
  {
    "name": "RNG fails closed (§11.1, §11.6) > aborts key and entropy generation rather than substituting a value",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 398,
      "column": 3
    }
  },
  {
    "name": "RNG fails closed (§11.1, §11.6) > recovers normally once a secure source is available again",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 408,
      "column": 3
    }
  },
  {
    "name": "randomUniformInt is unbiased (§9.2) > stays uniform across a modulus that does not divide 256",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 422,
      "column": 3
    }
  },
  {
    "name": "randomUniformInt is unbiased (§9.2) > covers the full range of the EFF wordlist modulus",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 436,
      "column": 3
    }
  },
  {
    "name": "randomUniformInt is unbiased (§9.2) > rejects invalid bounds instead of returning something",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 442,
      "column": 3
    }
  },
  {
    "name": "randomUniformInt is unbiased (§9.2) > always returns 0 for a modulus of 1",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 448,
      "column": 3
    }
  },
  {
    "name": "Encoding helpers > hex round-trips",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 454,
      "column": 3
    }
  },
  {
    "name": "Encoding helpers > base64url round-trips across all length remainders",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 459,
      "column": 3
    }
  },
  {
    "name": "Encoding helpers > base64url output contains no padding or unsafe characters",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/crypto.test.ts",
    "location": {
      "line": 466,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > HKDF-Extract is unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 45,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > HKDF-Expand is unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 52,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > ScalarExpand yields the same scalar, counter, and public key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 59,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > BIP-39 phrase and seed derivation are unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 73,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > BIP-39 seed bytes are unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 82,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > recovery signing key and capsule key for a phrase are unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > everyday identity derived from a phrase is unchanged (spec §11.6)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 107,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > base64url encoding is unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 123,
      "column": 3
    }
  },
  {
    "name": "derivation chain known answers (account compatibility) > JCS canonicalisation ordering is unchanged",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/crypto/knownAnswer.test.ts",
    "location": {
      "line": 129,
      "column": 3
    }
  },
  {
    "name": "parseBunkerUri > parses signer pubkey, relays, and secret",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "parseBunkerUri > accepts an uppercase pubkey and omitted secret",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "parseBunkerUri > caps and deduplicates relays from a crafted URI (audit BL-21)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "parseBunkerUri > bounds the URI, secret, and per-relay lengths (audit round 3)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 45,
      "column": 3
    }
  },
  {
    "name": "parseBunkerUri > rejects wrong schemes, bad pubkeys, and relay-less URIs",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 59,
      "column": 3
    }
  },
  {
    "name": "buildNostrconnectUri > round-trips through URL parsing with relays, secret, and name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 70,
      "column": 3
    }
  },
  {
    "name": "sanitizeAuthUrl > passes https and loopback-http, normalized",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 86,
      "column": 3
    }
  },
  {
    "name": "sanitizeAuthUrl > rejects every active or non-https scheme and garbage",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 93,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > connects with the secret, fetches the user pubkey, and signs a verifying event",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 231,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > rejects a wrong connect secret with the signer's error",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 251,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > surfaces auth_url once and still resolves the eventual answer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 258,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > drops a hostile-scheme auth_url without consuming the surfacing slot",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 284,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > rejects a signed event whose fields differ from the request",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 312,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > close() rejects in-flight requests immediately -- nothing resolves after logout begins (audit BL-26)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 340,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > times out with a typed error when the signer never answers",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 360,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > rejects a signed event from the wrong identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 368,
      "column": 3
    }
  },
  {
    "name": "Nip46Client against a fake bunker > passes nip44 encryption RPCs through",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 397,
      "column": 3
    }
  },
  {
    "name": "listenForNostrconnect > resolves the signer pubkey when the secret is echoed, ignoring wrong secrets",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 417,
      "column": 3
    }
  },
  {
    "name": "listenForNostrconnect > times out when no signer connects",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 440,
      "column": 3
    }
  },
  {
    "name": "listenForNostrconnect > an AbortSignal cancels the listen promptly (audit BL-22)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 451,
      "column": 3
    }
  },
  {
    "name": "courtesy logout > sends the protocol logout to the signer on teardown (audit BL-24)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nip46.test.ts",
    "location": {
      "line": 468,
      "column": 3
    }
  },
  {
    "name": "NIP-01 event id/sign/verify > signs an event and verifies it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "NIP-01 event id/sign/verify > rejects a tampered event",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "NIP-01 event id/sign/verify > totally rejects malformed runtime input without throwing: %j",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 103,
      "column": 4
    }
  },
  {
    "name": "NIP-01 event id/sign/verify > uses NIP-01 replacement ordering: newer timestamp, then lower id",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 111,
      "column": 3
    }
  },
  {
    "name": "NIP-01 local subscription-filter enforcement > accepts an event matching every requested dimension",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 163,
      "column": 3
    }
  },
  {
    "name": "NIP-01 local subscription-filter enforcement > rejects a valid signed event with the wrong %s",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 175,
      "column": 43
    }
  },
  {
    "name": "relay transport policy > rejects a non-WebSocket NIP-11 target before fetch",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 184,
      "column": 3
    }
  },
  {
    "name": "RelayConnection + MockRelay > publishes and reads back an addressable kind-30078 event",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 204,
      "column": 3
    }
  },
  {
    "name": "RelayConnection + MockRelay > replaces an addressable event only with a newer created_at (NIP-01 replacement)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 232,
      "column": 3
    }
  },
  {
    "name": "RelayConnection + MockRelay > drops malformed and valid-but-out-of-filter EVENT frames from a malicious relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 269,
      "column": 3
    }
  },
  {
    "name": "signed bootstrap relay updates > is explicitly disabled when no real maintainer key is pinned",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 335,
      "column": 3
    }
  },
  {
    "name": "signed bootstrap relay updates > validates relay URLs, field shapes, and monotonic versions",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 350,
      "column": 3
    }
  },
  {
    "name": "signed bootstrap relay updates > never lets a signed update remove a pinned built-in relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 386,
      "column": 3
    }
  },
  {
    "name": "signed bootstrap relay updates > never lets a signed list add enough relays to form a read quorum on its own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 408,
      "column": 3
    }
  },
  {
    "name": "signed relay list over relays (§19.1) > returns the highest version any relay holds, and nothing from another signer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 453,
      "column": 3
    }
  },
  {
    "name": "signed relay list over relays (§19.1) > refuses a list that is not newer than the one this device already accepted",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 466,
      "column": 3
    }
  },
  {
    "name": "signed relay list over relays (§19.1) > refreshes, remembers the list, and cannot be rolled back by a relay serving an old one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 472,
      "column": 3
    }
  },
  {
    "name": "signed relay list over relays (§19.1) > ignores a cached list that does not verify against the pinned key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 493,
      "column": 3
    }
  },
  {
    "name": "signed relay list over relays (§19.1) > refuses to sign a list a client would reject",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 505,
      "column": 3
    }
  },
  {
    "name": "RelayPool quorum > reports quorum met when a majority of relays respond",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 520,
      "column": 3
    }
  },
  {
    "name": "built-in relay lists > keeps write-hostile relays out of the vault (publish) list",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 563,
      "column": 3
    }
  },
  {
    "name": "built-in relay lists > leaves enough margin over the publish floor to lose relays",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 572,
      "column": 3
    }
  },
  {
    "name": "built-in relay lists > ships no duplicates and only secure websocket URLs",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/nostr.test.ts",
    "location": {
      "line": 580,
      "column": 3
    }
  },
  {
    "name": "RelayPool.publishEnough > stops waiting a moment after two relays took it, and says the silent one didn't",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/pool.test.ts",
    "location": {
      "line": 33,
      "column": 3
    }
  },
  {
    "name": "RelayPool.publishEnough > waits the whole timeout when fewer than two take it: nothing is called taken out of impatience",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/pool.test.ts",
    "location": {
      "line": 45,
      "column": 3
    }
  },
  {
    "name": "RelayPool.publishEnough > RelayPool with kept connections and relays not waited for > asks nothing of a relay not waited for, still sends it the record, and leaves kept connections open",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/pool.test.ts",
    "location": {
      "line": 67,
      "column": 3
    }
  },
  {
    "name": "RelayPool.publishEnough > RelayPool with kept connections and relays not waited for > asks every relay when every one is not waited for: never nobody",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/pool.test.ts",
    "location": {
      "line": 92,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-18: a relay that dies mid-query still settles the promise",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-19: replayed duplicates are dropped and filter.limit is enforced locally",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 45,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-19: duplicates collapse even without an explicit limit",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 58,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-21: oversized frames are dropped before parsing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 68,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-21: replayed copies cost one verification, not one each",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 80,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-21: distinct invalid events exhaust the verification budget, not the CPU",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 96,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-25: live subscriptions dedupe replayed events -- one delivery, ever",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 119,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-25: live subscriptions rate-limit verification of distinct events per window",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 135,
      "column": 3
    }
  },
  {
    "name": "relay hardening > BL-19: distinct events beyond the requested limit are not buffered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/nostr/relayHardening.test.ts",
    "location": {
      "line": 152,
      "column": 3
    }
  },
  {
    "name": "legacy Connection Vault migration material > is deterministic so concurrent migrations cannot mint split roots",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/migration.test.ts",
    "location": {
      "line": 9,
      "column": 3
    }
  },
  {
    "name": "legacy Connection Vault migration material > domain-separates accounts and does not consume the caller's recovery key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/migration.test.ts",
    "location": {
      "line": 18,
      "column": 3
    }
  },
  {
    "name": "legacy Connection Vault migration material > rejects malformed secret and account-id inputs",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/migration.test.ts",
    "location": {
      "line": 29,
      "column": 3
    }
  },
  {
    "name": "authenticated Connection Vault high-water marks > hides the vault inventory and authenticates the stored value",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/recordHighWaterMark.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "authenticated Connection Vault high-water marks > migrates a valid plaintext v1 marker and deletes the inventory-revealing key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/recordHighWaterMark.test.ts",
    "location": {
      "line": 40,
      "column": 3
    }
  },
  {
    "name": "authenticated Connection Vault high-water marks > uses the NIP-01 lower-id tie break",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/recordHighWaterMark.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "Connection Vault end-to-end > registration mints the roots; records survive a clean-device login; sign-in restores the wallet",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.e2e.test.ts",
    "location": {
      "line": 75,
      "column": 3
    }
  },
  {
    "name": "Connection Vault end-to-end > password change carries the roots; phrase recovery restores them on a clean device",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.e2e.test.ts",
    "location": {
      "line": 145,
      "column": 3
    }
  },
  {
    "name": "Connection Vault end-to-end > a legacy account (no roots) migrates via the phrase ceremony, idempotently",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.e2e.test.ts",
    "location": {
      "line": 215,
      "column": 3
    }
  },
  {
    "name": "Connection Vault end-to-end > a stale replica cannot silently resurrect an old record (§CV9)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.e2e.test.ts",
    "location": {
      "line": 350,
      "column": 3
    }
  },
  {
    "name": "Connection Vault end-to-end > chooses the canonical lower-id sibling at equal timestamps in either relay arrival order",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.e2e.test.ts",
    "location": {
      "line": 411,
      "column": 3
    }
  },
  {
    "name": "§CV6 derivation vectors (compatibility contract — never update, only revert) > vault PRK",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 78,
      "column": 3
    }
  },
  {
    "name": "§CV6 derivation vectors (compatibility contract — never update, only revert) > vault signing identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 83,
      "column": 3
    }
  },
  {
    "name": "§CV6 derivation vectors (compatibility contract — never update, only revert) > connectable record key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 88,
      "column": 3
    }
  },
  {
    "name": "§CV6 derivation vectors (compatibility contract — never update, only revert) > personal PRK and record key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 93,
      "column": 3
    }
  },
  {
    "name": "§CV6 derivation vectors (compatibility contract — never update, only revert) > rejects roots of the wrong size",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 102,
      "column": 3
    }
  },
  {
    "name": "§CV7 connection identifiers > generates 16-byte opaque ids that round-trip through the d tag",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 109,
      "column": 3
    }
  },
  {
    "name": "§CV7 connection identifiers > refuses malformed ids and foreign d tags",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 114,
      "column": 3
    }
  },
  {
    "name": "§CV5.2 capsule vault fields > accepts both-present and both-absent, rejects one-without-the-other",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 125,
      "column": 3
    }
  },
  {
    "name": "§CV5.2 capsule vault fields > rejects wrong-size and non-base64url values",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 140,
      "column": 3
    }
  },
  {
    "name": "§CV5.2 capsule vault fields > allows a credential to carry the session root without the phrase-gated sudo key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 154,
      "column": 3
    }
  },
  {
    "name": "NWC profile (nwc-connections.md §5-§6) > parses, keeps every relay in order, lowercases hex, retains unknown params",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 178,
      "column": 3
    }
  },
  {
    "name": "NWC profile (nwc-connections.md §5-§6) > round-trips losslessly through export and re-parse",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 187,
      "column": 3
    }
  },
  {
    "name": "NWC profile (nwc-connections.md §5-§6) > identity of a connection is wallet + secret, not relays or labels",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 192,
      "column": 3
    }
  },
  {
    "name": "NWC profile (nwc-connections.md §5-§6) > refuses missing relay, missing secret, bad pubkey, and non-websocket relays",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 200,
      "column": 3
    }
  },
  {
    "name": "§CV8 record events > encrypts, signs with the vault identity, and round-trips",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 239,
      "column": 3
    }
  },
  {
    "name": "§CV8 record events > a different vault's key cannot read or even attribute the record",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 253,
      "column": 3
    }
  },
  {
    "name": "§CV8 record events > personal-tier records are INVISIBLE (null) without the personal prk, readable with it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 266,
      "column": 3
    }
  },
  {
    "name": "§CV8 record events > rejects a record whose ciphertext id disagrees with the d tag",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 283,
      "column": 3
    }
  },
  {
    "name": "§CV8 record events > tombstones wipe the credential to its bare schema (§CV11)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 303,
      "column": 3
    }
  },
  {
    "name": "§CV8 record events > validates record shape strictly",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 314,
      "column": 3
    }
  },
  {
    "name": "VaultSession sudo-window policy > personal-tier work requires an open window, and endSudo closes it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 327,
      "column": 3
    }
  },
  {
    "name": "VaultSession sudo-window policy > enableSudo consumes (wipes) the caller's key copy",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 359,
      "column": 3
    }
  },
  {
    "name": "VaultSession sudo-window policy > updates keep tier and id immutable and stay monotonic within a second",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/core/src/vault/vault.test.ts",
    "location": {
      "line": 366,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > seals a private file so its server holds nothing readable, and opens it again",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 61,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > saves a public file as it is and a private one sealed, and reads both back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 73,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > is still there on another device, private key and all",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 90,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > moves, copies and deletes like a file browser, and deletes the bytes only with the last name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 102,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > keeps a second copy on a second server, and reads from it when the first has lost the file",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 124,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > says when a server is full, closed or too small, in the server's own words, and keeps no entry for a file that was not saved",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 138,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > keeps a private file on a server that takes any file, where the first takes pictures and video only",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 154,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > pays a server that asks, without asking the person, only up to what they allowed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 172,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > gives a permission note that works for one file at one server and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 199,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > makes a site's folder the first time, and saves there unless told otherwise",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 215,
      "column": 3
    }
  },
  {
    "name": "a person's files on Blossom servers (docs/files.md) > never replaces a server list it couldn't read: silence is not \"no servers\"",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/files.test.ts",
    "location": {
      "line": 223,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > keeps names a person can read and a file system can't be tricked by",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 11,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > makes folders, adds files, and never lets two things here share a name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > moves and renames, and won't put a folder inside itself",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > copies without uploading again, and deletes the bytes only when no name is left for them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 52,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > removes a folder with everything in it, and says which bytes nothing names any more",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 69,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > keeps one folder for each site, found by its address whatever it is called",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 86,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > says which folders changed, once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 96,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > holds 200 files in a folder and no more, and reads a folder's record whole or not at all",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 110,
      "column": 3
    }
  },
  {
    "name": "a person's files and folders (docs/files.md) > says a size the way a person reads one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/drive/tree.test.ts",
    "location": {
      "line": 126,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > finds the offer by its code, matches the number, and opens the hand-off once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > hears the phone after its sockets drop, and the phone says each note again until it is heard (2026-12-07)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 68,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > carries the world's application set to the phone, read again there, and only a set the site may hold (2026-12-07)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > on BitLogin's own page (Way 1): the offer names the world's signer, and the hand-off is kept sealed for it, unopened",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 115,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > tells the phone, once paired, whether the world took it, and the phone says so (2026-12-07)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 141,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > leaves the phone with no word where the headset never tells it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 162,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > ends on a wrong tap, on both sides, and takes nothing after",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 180,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > hears only the phone that found it first",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 198,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > is not answered by someone who only overheard the offer: without the code their `found` is not heard, and their hand-off is not taken (2026-11-30)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 244,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > names its code by a slow hash under a salt of its own, with an 8-bit hint: nothing fixed, and nothing a fast hash finds",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 278,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > is still found where twenty made-up offers, newer than it, are said beside it: only those whose hint fits are tried",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 308,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > is not taken in by its offer copied word for word under another key: the copy fits nothing, and is never sent the code",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 343,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > never tells a headset the code unless that headset's offer was found to fit it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 375,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > finds two offers where two devices show one code, so the phone refuses both",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 389,
      "column": 3
    }
  },
  {
    "name": "pairing a headset from a phone > is offered no more once its five minutes are up",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairing.e2e.test.ts",
    "location": {
      "line": 402,
      "column": 3
    }
  },
  {
    "name": "securing a headset's guest from a phone: the pairing > says it asks for an account only in an offer from BitLogin's own page, which names the world's signer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairingCreate.e2e.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "securing a headset's guest from a phone: the pairing > hands the guest's phrase only to the phone that typed the headset's own number, and hears its answer only then",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairingCreate.e2e.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "securing a headset's guest from a phone: the pairing > ends at one wrong number, with nothing sent",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairingCreate.e2e.test.ts",
    "location": {
      "line": 81,
      "column": 3
    }
  },
  {
    "name": "securing a headset's guest from a phone: the pairing > listens to the first phone only: another that knows the number gets nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairingCreate.e2e.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "the guest's phrase, kept on the phone for the sign-up > is kept sealed, read back for twenty minutes, and forgotten",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/e2e/pairingCreate.e2e.test.ts",
    "location": {
      "line": 113,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > keeps its counters out of every lane's reach",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 39,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > is passed by a mint that refuses an output it signed before, and costs nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 44,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > is failed by a mint that leaves the proof off the trial's own signature: a seeded mint is one known to give them (fourth review 1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 56,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > is tried at a mint that lists NUT-09 and NUT-12 but not NUT-13, as cdk does: 13 is the wallet's own (testnut run, 2026-11-25)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > is failed by a mint that signs again, at the cost of exactly one sat",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 69,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > isn't tried, and nothing is spent, on a mint that doesn't say it can restore",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 78,
      "column": 3
    }
  },
  {
    "name": "the trial of a mint, at a press > isn't tried on a mint that charges for each swap, or with anything but a 1-sat proof",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mintTrial.test.ts",
    "location": {
      "line": 87,
      "column": 3
    }
  },
  {
    "name": "which mints people recommend (NIP-87) > counts one voice per account, and the people the user follows first",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mints.test.ts",
    "location": {
      "line": 7,
      "column": 3
    }
  },
  {
    "name": "which mints people recommend (NIP-87) > takes only Cashu mints named by an https address",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mints.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "which mints people recommend (NIP-87) > does not let one account fill the list, or the list run on",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mints.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "the mock mint, for seeded wallets > restores what it signed, from the seed alone",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mockMint.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "the mock mint, for seeded wallets > refuses an output it has signed before, whole, and nothing is lost: the paid invoice is claimed again",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mockMint.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "the mock mint, for seeded wallets > a mint that signs again loses the whole second operation: the proofs are ones already held",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/mockMint.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "an ecash wallet's records (NIP-60) > keeps a mint's address only where it is one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/nip60.test.ts",
    "location": {
      "line": 8,
      "column": 3
    }
  },
  {
    "name": "an ecash wallet's records (NIP-60) > writes and reads the wallet record, and never one without its key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/nip60.test.ts",
    "location": {
      "line": 15,
      "column": 3
    }
  },
  {
    "name": "an ecash wallet's records (NIP-60) > reads a token whole or not at all",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/nip60.test.ts",
    "location": {
      "line": 25,
      "column": 3
    }
  },
  {
    "name": "an ecash wallet's records (NIP-60) > counts only the records that were not replaced or deleted, and no proof twice",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/nip60.test.ts",
    "location": {
      "line": 37,
      "column": 3
    }
  },
  {
    "name": "an ecash wallet's records (NIP-60) > writes a line of history, and knows an invoice from anything else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/nip60.test.ts",
    "location": {
      "line": 52,
      "column": 3
    }
  },
  {
    "name": "the seed's lanes and counters > split the counter space into 32 lanes that never overlap and stay below 2³¹",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedLanes.test.ts",
    "location": {
      "line": 6,
      "column": 3
    }
  },
  {
    "name": "the seed's lanes and counters > reserve exactly what is asked, and only ever go forward",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedLanes.test.ts",
    "location": {
      "line": 16,
      "column": 3
    }
  },
  {
    "name": "the seed's lanes and counters > use a kept state only when it is what it says",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedLanes.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "the seed's lanes and counters > draw only lanes the mint shows empty, each at most once, and none when all are used",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedLanes.test.ts",
    "location": {
      "line": 33,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > brings back what two browsers in two lanes added, with every relay gone",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > finds what lies beyond two crashes in a row",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 82,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > goes as far as the relay copy names, where a gap is wider than restore steps over",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 94,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > brings back a keyset with more than a thousand signed outputs (fault 2)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 108,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > skips a signature its mint gave no proof for, says how many, and restores the rest (third review 3)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 125,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > keeps only what the mint says is unspent",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 138,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > asks the mint again, once, where its answer on what is unspent was lost to a dropped connection (after the testnut release)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 151,
      "column": 3
    }
  },
  {
    "name": "restore from the mints, from the key alone > says so where the mint drops that answer twice: restore doesn't guess what is unspent",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seedRestore.test.ts",
    "location": {
      "line": 160,
      "column": 3
    }
  },
  {
    "name": "two browsers of one account, adding sats from one seed > in different lanes, with no relay at all, lose nothing (${signsAgain ? \"a mint that signs again\" : \"a refusing mint\"})",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 62,
      "column": 5
    }
  },
  {
    "name": "two browsers of one account, adding sats from one seed > never draw a lane the mint shows as used",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 80,
      "column": 3
    }
  },
  {
    "name": "two browsers of one account, adding sats from one seed > never draw a lane whose first counters were burned and whose later ones are used (finding 7)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 94,
      "column": 3
    }
  },
  {
    "name": "two browsers of one account, adding sats from one seed > in the same lane, on a refusing mint, have the clash refused whole and retried: nothing lost",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 108,
      "column": 3
    }
  },
  {
    "name": "two browsers of one account, adding sats from one seed > in the same lane, on a mint that signs again, one after the other: the check first saves them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 124,
      "column": 3
    }
  },
  {
    "name": "two browsers of one account, adding sats from one seed > in the same lane, on a mint that signs again, in the same moment: one operation's sats are lost, which is why such a mint is kept off the seed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 137,
      "column": 3
    }
  },
  {
    "name": "two tabs of one browser, on one store > with no lock, adding at once on a mint that signs again, hand both tabs the same counters: the loss the lock is for",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 201,
      "column": 3
    }
  },
  {
    "name": "two tabs of one browser, on one store > under the lock, adding at once, even on a mint that signs again, are handed different counters: nothing lost",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 211,
      "column": 3
    }
  },
  {
    "name": "a browser with no navigator.locks > doesn't add by the seed at all, and says why",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 224,
      "column": 3
    }
  },
  {
    "name": "a browser with no navigator.locks > on a mint that refuses with a code it makes up after signing, move the lane past what it signed and finish on the same paid quote",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 241,
      "column": 3
    }
  },
  {
    "name": "a browser with no navigator.locks > on a mint that refuses with a code it makes up without signing, keep its error and move nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/seededMint.test.ts",
    "location": {
      "line": 252,
      "column": 3
    }
  },
  {
    "name": "a stand-in server, closed while a page holds a connection to it > the stand-in mint closes at once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/standInClose.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "a stand-in server, closed while a page holds a connection to it > the stand-in unlock service closes at once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/standInClose.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "a stand-in server, closed while a page holds a connection to it > the stand-in file server closes at once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/standInClose.test.ts",
    "location": {
      "line": 41,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > adds sats by Lightning, and a second device sees them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 52,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > pays an invoice: the sats leave, the change comes back, and the rest is still spendable",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 61,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > will not pay more than it holds, and spends nothing trying",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 81,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > keeps the sats when the mint refuses to pay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 89,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > when the mint takes the ecash and its answer never comes, counts only what the mint says is unspent",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 102,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > never shows as held what was spent on another device, whether that device wrote it to relays or not",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 115,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > says a mint's balance is unconfirmed where the mint didn't answer, and only until it does",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 137,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > asks the mint once at an opening, however many records hold its proofs",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 168,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > takes in a token from a mint it trusts, makes it its own, and refuses one from a mint it does not know",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 185,
      "column": 3
    }
  },
  {
    "name": "the ecash wallet at a mint (docs/ecash.md) > adds only an address that answers as a mint",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/wallet.test.ts",
    "location": {
      "line": 202,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > adds as before at a mint not yet tried, and opening the wallet tries nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 85,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > passes a refusing mint at a press, keeps the sat, and from then adds what the key alone brings back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 100,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > fails a mint that signs again, at the cost of exactly one sat, and goes on adding as before",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 127,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > doesn't try a mint that can't restore, and spends nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 145,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > adds as before, even after a passed trial, in a browser that can't keep two tabs apart",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 159,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > restores from the mints with the key alone, every relay emptied, and never twice",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 178,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > says why the seed isn't used here",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 207,
      "column": 3
    }
  },
  {
    "name": "the wallet adds by the seed only at a mint that passed the trial > never seeds where the store has no seed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeed.test.ts",
    "location": {
      "line": 213,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 1: restore finds what was added under a keyset the mint has since rotated away from",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 100,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 2 and 5: restore goes past a gap the wallet record covers, and into the trial's counters",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 115,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 4: the trial's sat is kept when its second swap fails for another reason",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 129,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 4 and 5: a trial whose first answer was lost is found again by restore",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 142,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 4: a mint that spends the inputs before refusing the outputs doesn't pass",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 154,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 6: a proof restored in one tab while another tab holds it unsent is counted once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 165,
      "column": 3
    }
  },
  {
    "name": "the review's findings, each failing before its mend > 9: a trial whose relay write failed is kept, and sent again at the next opening",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 183,
      "column": 3
    }
  },
  {
    "name": "the second review's findings, each failing before its mend > 1: a mint that doesn't prove its signatures (no DLEQ) is neither tried nor restored from, and says so",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 204,
      "column": 3
    }
  },
  {
    "name": "the second review's findings, each failing before its mend > a failed trial whose sat the mint left unspent keeps it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 219,
      "column": 3
    }
  },
  {
    "name": "the second review's findings, each failing before its mend > a record whose every proof another record holds is deleted, not left hidden",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 231,
      "column": 3
    }
  },
  {
    "name": "the second review's findings, each failing before its mend > a seeded add on a device with an older mint list doesn't send that list over a newer one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 248,
      "column": 3
    }
  },
  {
    "name": "the third review's findings, each failing before its mend > 4: two tabs rolling over at once on one browser's storage keep what each wrote",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 277,
      "column": 3
    }
  },
  {
    "name": "the third review's findings, each failing before its mend > 5a: a record is deleted as a duplicate only where the relays holding it also hold the record that covers it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 296,
      "column": 3
    }
  },
  {
    "name": "the third review's findings, each failing before its mend > 1: a lane the wallet record names as used is not drawn, though the mint shows its start empty",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 329,
      "column": 3
    }
  },
  {
    "name": "the third review's findings, each failing before its mend > fourth review 2: a claim at a mint whose keys aren't the pinned ones asks it to sign nothing seeded, keeps the sats, and the owner re-pins",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 341,
      "column": 3
    }
  },
  {
    "name": "the third review's findings, each failing before its mend > testnut run: a mint listing NUT-09 and NUT-12 but not NUT-13 can seed, is tried at a press, and passes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/ecash/walletSeedMend.test.ts",
    "location": {
      "line": 363,
      "column": 3
    }
  },
  {
    "name": "an achievement held in a world (NSWP-16) > builds the achievement NSWP's vector has, mark and all",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/achievements.test.ts",
    "location": {
      "line": 13,
      "column": 3
    }
  },
  {
    "name": "an achievement held in a world (NSWP-16) > makes the title one plain line of at most 60 characters",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/achievements.test.ts",
    "location": {
      "line": 18,
      "column": 3
    }
  },
  {
    "name": "an achievement held in a world (NSWP-16) > builds nothing from a world, a name or a title that isn't one, and marks it with the signer's own word for the site",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/achievements.test.ts",
    "location": {
      "line": 25,
      "column": 3
    }
  },
  {
    "name": "an achievement held in a world (NSWP-16) > reads the message, tidied, and nothing malformed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/achievements.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "an achievement held in a world (NSWP-16) > can't be had any other way: `sign` refuses the kind for a world",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/achievements.test.ts",
    "location": {
      "line": 44,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > reads back only what is an entry, newest first",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 11,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > lists a site allowed any name, or one of BitLogin's, as ended by BitLogin, with the names it had",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > drops an entry thirty days after it ended, and keeps no more than its limit",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 49,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > replaces a site allowed again as the same account, and keeps another account's apart",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > says what an entry is",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 66,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > says a remembered site has no end, and gives no date it ends by (2026-12-04)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 72,
      "column": 3
    }
  },
  {
    "name": "the sign-in address's record of sites allowed (§SW18) > is kept in the storage it is given, and never fails for want of one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 81,
      "column": 3
    }
  },
  {
    "name": "remembering a site (§SW11): decided in the worker that seals the hand-off > remembers a site only where the tick was left on, known to BitLogin or not",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 101,
      "column": 3
    }
  },
  {
    "name": "remembering a site (§SW11): decided in the worker that seals the hand-off > remembers nothing while the lock is on, whatever is ticked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "remembering a site (§SW11): decided in the worker that seals the hand-off > holds a world to three notes a minute and twenty an hour, two passes and ten, and a visit to twelve hours",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/allowed.test.ts",
    "location": {
      "line": 118,
      "column": 3
    }
  },
  {
    "name": "a bag, read (NSWP-17) > reads what NSWP's vectors say is in one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "a bag, read (NSWP-17) > takes an item's coordinate only in its one shape",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "a bag, read (NSWP-17) > believes a bag only as far as its signature goes, and only one that is theirs",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "a bag, read (NSWP-17) > takes the newest of theirs among what relays and a world gave",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 43,
      "column": 3
    }
  },
  {
    "name": "whether enough relays answered to add to a bag > wants two, or the one where only one could be asked, and never none",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 54,
      "column": 3
    }
  },
  {
    "name": "whether enough relays answered to add to a bag > wants one of the person's own write relays among them, where they have any",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 61,
      "column": 3
    }
  },
  {
    "name": "one item put in a bag for a world > makes exactly what NSWP's changeBag makes for each add in its vectors",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 70,
      "column": 3
    }
  },
  {
    "name": "one item put in a bag for a world > puts it last, keeps everything else in its order, and moves the time on",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 80,
      "column": 3
    }
  },
  {
    "name": "one item put in a bag for a world > signs nothing for one that is there, never drops one from a full bag, and starts a first bag",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 88,
      "column": 3
    }
  },
  {
    "name": "the item itself, and the world's word that it offers it > is its maker's own signed note under that name, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 100,
      "column": 3
    }
  },
  {
    "name": "the item itself, and the world's word that it offers it > reads a world's file for the items it offers: the first 60, each good one once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "an offered item written as an naddr, with where its note is kept > names the same item, and carries three relay hints at most",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 120,
      "column": 3
    }
  },
  {
    "name": "an offered item written as an naddr, with where its note is kept > is nothing where it names something that isn't an item, or isn't an naddr whole",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 133,
      "column": 3
    }
  },
  {
    "name": "how often, and how it is asked > lets one world add twenty times in a day",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 143,
      "column": 3
    }
  },
  {
    "name": "how often, and how it is asked > is asked with one item, and a bag to weigh where the world has one; nothing else is read",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 151,
      "column": 3
    }
  },
  {
    "name": "how often, and how it is asked > is let by name, as following is",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/bag.test.ts",
    "location": {
      "line": 161,
      "column": 3
    }
  },
  {
    "name": "what a site may put to the person (sign-in-window.md §SW20) > is a profile, a deletion or a relay list, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/careful.test.ts",
    "location": {
      "line": 11,
      "column": 3
    }
  },
  {
    "name": "what a site may put to the person (sign-in-window.md §SW20) > reads the two requests, and the answer BitLogin's own page brings back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/careful.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "what a site may put to the person (sign-in-window.md §SW20) > says a profile in words, field by field, and that it replaces the whole of it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/careful.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "what a site may put to the person (sign-in-window.md §SW20) > says what a new profile would change, against the one relays hold now",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/careful.test.ts",
    "location": {
      "line": 68,
      "column": 3
    }
  },
  {
    "name": "what a site may put to the person (sign-in-window.md §SW20) > says a deletion and a relay list in words",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/careful.test.ts",
    "location": {
      "line": 92,
      "column": 3
    }
  },
  {
    "name": "what a site may put to the person (sign-in-window.md §SW20) > lets only BitLogin's own addresses, and local copies, name the site a wallet is for",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/careful.test.ts",
    "location": {
      "line": 102,
      "column": 3
    }
  },
  {
    "name": "a device grant (kind 27305) > is built behind a switch that is off, with the names given",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/deviceGrant.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "a device grant (kind 27305) > names the device, the site or family, an expiry and a label, and says nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/deviceGrant.test.ts",
    "location": {
      "line": 41,
      "column": 3
    }
  },
  {
    "name": "a device grant (kind 27305) > is believed only for its device, at its site or in its family, in date, for 30 days at most, signed by the identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/deviceGrant.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "the list of devices signed out (kind 37312) > names each device and when, is replaceable by its d, and is joined onto the newest list, never shrunk",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/deviceGrant.test.ts",
    "location": {
      "line": 68,
      "column": 3
    }
  },
  {
    "name": "a headset holding its own key, in the worker > asks for passes and its grant's own keeping and checks, and nothing else: refused in words, before anything is done",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/deviceGrant.test.ts",
    "location": {
      "line": 88,
      "column": 3
    }
  },
  {
    "name": "a headset holding its own key, in the worker > is refused in words by the signer page for anything but a pass",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/deviceGrant.test.ts",
    "location": {
      "line": 108,
      "column": 3
    }
  },
  {
    "name": "which family a site is in, by the Public Suffix List (docs/site-family.md SF3) > ships the whole list, in ASCII",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 17,
      "column": 3
    }
  },
  {
    "name": "which family a site is in, by the Public Suffix List (docs/site-family.md SF3) > finds the registrable domain as the list's own test cases have it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "which family a site is in, by the Public Suffix List (docs/site-family.md SF3) > offers a family for a site on a domain of its own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 70,
      "column": 3
    }
  },
  {
    "name": "which family a site is in, by the Public Suffix List (docs/site-family.md SF3) > offers none where each name under the suffix is someone else's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 78,
      "column": 3
    }
  },
  {
    "name": "which family a site is in, by the Public Suffix List (docs/site-family.md SF3) > offers none for anything that is not an https site at a public name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 88,
      "column": 3
    }
  },
  {
    "name": "a family, as it is kept and sent > reads only `https://*.` and a public name in lower case",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 113,
      "column": 3
    }
  },
  {
    "name": "a family, as it is kept and sent > holds the domain and every name under it, over https, and nothing that only looks like it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 137,
      "column": 3
    }
  },
  {
    "name": "a family, as it is kept and sent > knows bitblocks.network and bitportal.network, and no other",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 156,
      "column": 3
    }
  },
  {
    "name": "a grant kept for a family > is kept under the family, and found by the family's name only",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 190,
      "column": 3
    }
  },
  {
    "name": "a grant kept for a family > has no end for a family BitLogin does not know either",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 204,
      "column": 3
    }
  },
  {
    "name": "a grant kept for a family > never holds an application's permissions",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 210,
      "column": 3
    }
  },
  {
    "name": "a grant kept for a family > is not a site: a hand-off and an application's set name an exact origin",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 217,
      "column": 3
    }
  },
  {
    "name": "a hand-off for a family > carries the family with the site, when it is remembered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 230,
      "column": 3
    }
  },
  {
    "name": "a hand-off for a family > is refused whole where the family is not the site's, is not remembered, or is for an application",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 236,
      "column": 3
    }
  },
  {
    "name": "a hand-off for a family > carries an application's own set and a family it knows together, the set for its own address only (SF5a)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 249,
      "column": 3
    }
  },
  {
    "name": "a hand-off for a family > keeps two grants from one such hand-off: the application's kinds at its own address, the family's note and reaction (SF5a)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 260,
      "column": 3
    }
  },
  {
    "name": "taking a family back (docs/site-family.md SF6) > a family taken back ends the family's grant and each of its sites' own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 277,
      "column": 3
    }
  },
  {
    "name": "taking a family back (docs/site-family.md SF6) > one site of a family taken back ends the family's grant, and not its other sites' own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 291,
      "column": 3
    }
  },
  {
    "name": "taking a family back (docs/site-family.md SF6) > survives being written and read, and a family that does not read as one is dropped",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 299,
      "column": 3
    }
  },
  {
    "name": "the family question, and the list (SF4, SF6) > is asked only where another site of the family was allowed before, remembered, as the same account",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 310,
      "column": 3
    }
  },
  {
    "name": "the family question, and the list (SF4, SF6) > keeps a family as one entry, with the sites it was allowed from",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 324,
      "column": 3
    }
  },
  {
    "name": "the family question, and the list (SF4, SF6) > is not asked again for thirty days after \"Just this one\"",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/family.test.ts",
    "location": {
      "line": 340,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > signs and refuses exactly what NSWP's vectors say",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > changes one line and keeps the rest as it was, in its order",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 31,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > is never older than the list it replaces",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > refuses anything that is not one real change to their own list",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 47,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > reads a list of thousands, and none past its limits",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 65,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > believes a world about a list only as far as the user's own relays allow",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 72,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > reads what a world asks, by name, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 85,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > is handed over only for one world by its own address: never with a family or an application",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 103,
      "column": 3
    }
  },
  {
    "name": "following from inside a world (NSWP-14) > can't be had any other way: a world's `sign` still refuses a follow list",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 117,
      "column": 3
    }
  },
  {
    "name": "what the sign-in window has words and room for > lets an application that may sign follow lists sign a long one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/follows.test.ts",
    "location": {
      "line": 123,
      "column": 3
    }
  },
  {
    "name": "a guest account > is asked for with the family, and only as `guest: true`",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "a guest account > may have its bag written with no press, and nothing else beyond a note and a reaction",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 49,
      "column": 3
    }
  },
  {
    "name": "a guest account > has its bag signed whole only at BitPortal's own address: a world puts one thing in with bagAdd",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 60,
      "column": 3
    }
  },
  {
    "name": "a guest account > is said on the room pass a world gets",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 74,
      "column": 3
    }
  },
  {
    "name": "a guest account > is made from a recovery phrase of its own, kept sealed, one for each family",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 83,
      "column": 3
    }
  },
  {
    "name": "a guest account > a room pass: for a world or a guest, and for an application only where its approved set signs the pass's kind",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 105,
      "column": 3
    }
  },
  {
    "name": "a guest account > a site asks for a pass with its session key alone: it can't add or take away what the pass says",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guest.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "a world owner's lists, by BitGate's vectors > reads one: ${c.name}",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 13,
      "column": 5
    }
  },
  {
    "name": "a world owner's lists, by BitGate's vectors > finds the one that stands: ${c.name}",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 23,
      "column": 5
    }
  },
  {
    "name": "the one change, and what BitLogin writes > writes a list the readers take, with the keeper as root",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 37,
      "column": 3
    }
  },
  {
    "name": "the one change, and what BitLogin writes > makes one change, and nothing where it changes nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 46,
      "column": 3
    }
  },
  {
    "name": "the one change, and what BitLogin writes > passes a signed list to the world only if it is exactly the list handed over with the one change",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "who keeps a world's lists, by its own manifest > is the publishers that list it, unless its entry names keepers",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 78,
      "column": 3
    }
  },
  {
    "name": "who keeps a world's lists, by its own manifest > answers only for a world that is the site asking",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 85,
      "column": 3
    }
  },
  {
    "name": "writing a list from one change, by NSWP's vectors > writes: ${v.name}",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/guests.test.ts",
    "location": {
      "line": 100,
      "column": 5
    }
  },
  {
    "name": "have, for any listing a world names > answers for what is named, whoever sold it, and tells nothing of anything else held",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/have.test.ts",
    "location": {
      "line": 43,
      "column": 3
    }
  },
  {
    "name": "have, for any listing a world names > holds nothing run out, another account's, or not signed by a known service",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/have.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "have, for any listing a world names > is asked for one listing or for several, and never for more than its limit or anything that isn't a listing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/have.test.ts",
    "location": {
      "line": 62,
      "column": 3
    }
  },
  {
    "name": "the parts a world may pass, pinned against NSWP's vectors > knows every value NSWP's looks use, and the eye's and chest's lists exactly",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 17,
      "column": 3
    }
  },
  {
    "name": "the parts a world may pass, pinned against NSWP's vectors > writes a note exactly as NSWP's vectors have it: the same tags, in NSWP-05's order, with alt",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 24,
      "column": 3
    }
  },
  {
    "name": "the parts a world may pass, pinned against NSWP's vectors > reads a model by NSWP-05's rules, and is stricter only where a world is asking",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "what a world's look asks > takes known parts on their lists, drops unknown keys unseen, and refuses a known part off its list",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 56,
      "column": 3
    }
  },
  {
    "name": "what a world's look asks > takes one emoji for the eye or the chest, and nothing more",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 66,
      "column": 3
    }
  },
  {
    "name": "what a world's look asks > takes a model only by its rules: https, a public host, a hash, a format, a height in range",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 73,
      "column": 6
    }
  },
  {
    "name": "the note, and the floor that signs only it > is BitLogin's own building: d, parts in order, model, height, alt; empty content; no site mark",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 92,
      "column": 6
    }
  },
  {
    "name": "the note, and the floor that signs only it > refuses anything that isn't exactly such a note: a mark, another order, words, another kind",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 103,
      "column": 6
    }
  },
  {
    "name": "the words the person reads > says what changes against their look, every colour exactly, an emoji with its code points",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 114,
      "column": 6
    }
  },
  {
    "name": "the words the person reads > says a model plainly, by its host and height, and that this page fetches none of it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/look.test.ts",
    "location": {
      "line": 125,
      "column": 6
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > holds the keys NSWP's vectors name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > opens and refuses exactly what NSWP's vectors say",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 31,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > writes the message NSWP's vectors have, and seals that same text to its reader and its writer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > goes round: sealed here, wrapped by a world, opened here by its reader and by its writer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 56,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > writes nothing to oneself, to no one, or with no words",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 74,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > opens nothing that is not a wrap for this reader with a real signature",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 84,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > lists where messages reach someone: a few public wss relays, each once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 98,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > reads the three messages, and what a world asks by name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > is handed over only for one world by its own address: never with a family or an application",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 129,
      "column": 3
    }
  },
  {
    "name": "private messages from inside a world (NSWP-14) > can't be had any other way: a world's `sign` still refuses every kind a message is made of",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/messages.test.ts",
    "location": {
      "line": 140,
      "column": 3
    }
  },
  {
    "name": "a pairing code > is eight characters a person can read out, in two groups, from an alphabet with nothing to confuse",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 14,
      "column": 3
    }
  },
  {
    "name": "a pairing code > is found by an offer that says nothing secret, read only while it is in date",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 44,
      "column": 3
    }
  },
  {
    "name": "a pairing code > names the headset's browser, and offers three numbers, the right one among them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 75,
      "column": 3
    }
  },
  {
    "name": "a take-back for one device > ends that device's grant, and no other's, and is kept when records are joined",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 89,
      "column": 3
    }
  },
  {
    "name": "what a site may ask the signer about pairing > is to begin one and to cancel it, by id, and nothing more is read from it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 104,
      "column": 3
    }
  },
  {
    "name": "a headset on the phone's list of sites > is kept apart from the phone's own grant for the same site, with its label, and removed alone",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 115,
      "column": 3
    }
  },
  {
    "name": "pairing, paused (the owner's \"Yes, pause it now\", 2026-11-25) > is paused, and says so in words, with a code of its own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 133,
      "column": 3
    }
  },
  {
    "name": "pairing, paused (the owner's \"Yes, pause it now\", 2026-11-25) > refuses in the worker: an in-world pairBegin before anything else is read, and pairAnswer for any offer not from BitLogin's own page",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 144,
      "column": 3
    }
  },
  {
    "name": "pairing, paused (the owner's \"Yes, pause it now\", 2026-11-25) > is answered at once in the signer, before a code is made",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/pair.test.ts",
    "location": {
      "line": 160,
      "column": 3
    }
  },
  {
    "name": "the sign-in panel (sign-in-window.md §SW19) > is shown only by a client BitLogin lists, by exact origin",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 7,
      "column": 3
    }
  },
  {
    "name": "the sign-in panel (sign-in-window.md §SW19) > lets a local copy be tried against a local client, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 29,
      "column": 3
    }
  },
  {
    "name": "the sign-in panel (sign-in-window.md §SW19) > reads a client's hello, and nothing that is not exactly one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 40,
      "column": 3
    }
  },
  {
    "name": "the sign-in panel (sign-in-window.md §SW19) > says only that it is ready, what size it would like, that it is done, and that the account here is gone",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 62,
      "column": 3
    }
  },
  {
    "name": "the sign-in panel (sign-in-window.md §SW19) > looks in the client's frames and theirs, two levels and no deeper, and never at itself",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 80,
      "column": 3
    }
  },
  {
    "name": "the panel, opened for what a person has bought (docs/paying.md) > takes the mode, with no world",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 93,
      "column": 3
    }
  },
  {
    "name": "a panel the client keeps, shown again and hidden (sign-in-window.md §SW19.8) > reads show, with a mode and a world as a hello has them, and hide",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/panel.test.ts",
    "location": {
      "line": 100,
      "column": 3
    }
  },
  {
    "name": "readPermissions > reads a well-formed set, tidied",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "readPermissions > refuses a set that names anything on the never list, whole",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "readPermissions > refuses BitLogin's own names under application data, and any prefix that would cover them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "readPermissions > refuses a world owner's guest and block lists as application data, and any prefix that covers them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "readPermissions > grants only a name a site could call its own: eight characters or more, ending in / or :",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 61,
      "column": 3
    }
  },
  {
    "name": "readPermissions > refuses any name for reading or writing: a set asking for \"*\" is refused whole",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 66,
      "column": 3
    }
  },
  {
    "name": "readPermissions > refuses anything malformed rather than approving part of it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 72,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > signs an approved kind, marked with the site that asked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 102,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > refuses a kind that was not approved, and a never kind even if a set somehow held one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 107,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > holds application data to the approved prefixes, and never to BitLogin's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 114,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > what BitLogin keeps for the person is never written or opened for a site, whatever it was allowed > a site granted any name can't read the folders' note or replace the payment settings",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 135,
      "column": 5
    }
  },
  {
    "name": "prepareForApp > what BitLogin keeps for the person is never written or opened for a site, whatever it was allowed > a site granted bitlogin-drive: can't read the folders' note or replace the payment settings",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 147,
      "column": 5
    }
  },
  {
    "name": "prepareForApp > what BitLogin keeps for the person is never written or opened for a site, whatever it was allowed > a world owner's guest list can't be rewritten or opened for a site",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 153,
      "column": 5
    }
  },
  {
    "name": "prepareForApp > what BitLogin keeps for the person is never written or opened for a site, whatever it was allowed > names what is reserved, and only that",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 161,
      "column": 5
    }
  },
  {
    "name": "prepareForApp > keeps BitPortal's own data name for BitPortal: no other site may ask for it, or have it written or opened",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 168,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > takes the agents playground's request as it is, and holds it to its own name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 188,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > binds a web-request proof to the asking site or an origin the user was shown",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 201,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > keeps a seal free of tags and of the mark",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 214,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > takes the site's time only when it is close to the signer's own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 220,
      "column": 3
    }
  },
  {
    "name": "prepareForApp > refuses what is too large or not an event",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 229,
      "column": 3
    }
  },
  {
    "name": "kinds reserved to a named address > lets only the named address hold a set with a reserved kind",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 243,
      "column": 3
    }
  },
  {
    "name": "kinds reserved to a named address > signs a reserved kind only for the address it is reserved to, even from a set that names it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 254,
      "column": 3
    }
  },
  {
    "name": "kinds reserved to a named address > knows an application by its address, never by what it calls itself",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 261,
      "column": 3
    }
  },
  {
    "name": "kinds reserved to a named address > says in the window what a pass or a grant is, with the sensitive ones",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 275,
      "column": 3
    }
  },
  {
    "name": "encrypting and reading > encrypts to the user's own key or one they were shown, and decrypts raw only against the latter",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 287,
      "column": 3
    }
  },
  {
    "name": "encrypting and reading > reads only the kinds approved, against the right key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 298,
      "column": 3
    }
  },
  {
    "name": "encrypting and reading > tries the user's own key too, for a note of their own that names somebody",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 306,
      "column": 3
    }
  },
  {
    "name": "encrypting and reading > approval to read one kind is not approval to read another",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 316,
      "column": 3
    }
  },
  {
    "name": "a world grant keeps the world it is for (NSWP kind 27303) > is signed with its one nswp:world, which is the grant's subject and not the signer's mark",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 333,
      "column": 3
    }
  },
  {
    "name": "a world grant keeps the world it is for (NSWP kind 27303) > is refused whole where that tag is not exactly one origin",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 340,
      "column": 3
    }
  },
  {
    "name": "a world grant keeps the world it is for (NSWP kind 27303) > is still the signer's to write in every other kind, and the grant only at the address it is reserved to",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 352,
      "column": 3
    }
  },
  {
    "name": "reserved kinds at a local address (a developer's own copy of BitLogin) > knows this machine and this network from the internet, whatever a name is made to look like",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 369,
      "column": 3
    }
  },
  {
    "name": "reserved kinds at a local address (a developer's own copy of BitLogin) > at BitLogin's real address they are the named site's and nobody else's, local or not",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 394,
      "column": 3
    }
  },
  {
    "name": "reserved kinds at a local address (a developer's own copy of BitLogin) > at a local copy, a local site may hold them, and a site on the internet still may not",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 403,
      "column": 3
    }
  },
  {
    "name": "reserved kinds at a local address (a developer's own copy of BitLogin) > where this code runs with no address of its own, as here, nothing local is assumed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 412,
      "column": 3
    }
  },
  {
    "name": "limits > counts what applications sign on timers apart from what the world sees",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 420,
      "column": 3
    }
  },
  {
    "name": "describePermissions > has plain words for everything BitPortal asks at home, and warns only about what deserves it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 437,
      "column": 3
    }
  },
  {
    "name": "describePermissions > has words for a score and an achievement, should an application ask to sign them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 447,
      "column": 3
    }
  },
  {
    "name": "describePermissions > has words for a rating of a world, as an ordinary thing to sign",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 453,
      "column": 3
    }
  },
  {
    "name": "describePermissions > puts a set into words, the ones that deserve a second look apart",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 460,
      "column": 3
    }
  },
  {
    "name": "describePermissions > names what it may save and read, in its own words",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 481,
      "column": 3
    }
  },
  {
    "name": "describePermissions > never shows a site's own text beyond its cleaned name and prefixes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 486,
      "column": 3
    }
  },
  {
    "name": "where buying is open (docs/paying.md PY11) > is the test address and a local copy, and not yet BitLogin's real address",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/permissions.test.ts",
    "location": {
      "line": 495,
      "column": 3
    }
  },
  {
    "name": "which kinds a site may have signed > is a note and a reaction, once the user has said yes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 24,
      "column": 3
    }
  },
  {
    "name": "which kinds a site may have signed > is never what proves who they are, reads their messages, moves their money, or holds an account",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 29,
      "column": 3
    }
  },
  {
    "name": "which kinds a site may have signed > is with their say each time for what rewrites what they have, and for anything unnamed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 37,
      "column": 3
    }
  },
  {
    "name": "an event as it is signed for a site > is marked with the site that asked, and dated by the signer",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 43,
      "column": 3
    }
  },
  {
    "name": "an event as it is signed for a site > drops a mark of the site's own making",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "an event as it is signed for a site > is nothing for a kind that isn't ordinary, or for anything misshapen or too large",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 52,
      "column": 3
    }
  },
  {
    "name": "how much is signed for one site > is a few in a minute, and so many in an hour",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 67,
      "column": 3
    }
  },
  {
    "name": "how much is signed for one site > carries on counting across a page load",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 78,
      "column": 3
    }
  },
  {
    "name": "names and addresses, as they may be shown > an address is an origin and nothing more",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "names and addresses, as they may be shown > a name is one line with nothing that hides or reorders it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 96,
      "column": 3
    }
  },
  {
    "name": "the messages > a site's request is read back as sent, and nothing else is read",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 105,
      "column": 3
    }
  },
  {
    "name": "the messages > a world's ask for its family is read as that, and only a family written as BitLogin writes one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 116,
      "column": 3
    }
  },
  {
    "name": "the messages > the window's and the signer's are read back as sent, and nothing misshapen is read",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 129,
      "column": 3
    }
  },
  {
    "name": "the embedded signer and the window, as written > the signer never restores this origin's own session, and reaches storage only through the worker",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 144,
      "column": 3
    }
  },
  {
    "name": "the embedded signer and the window, as written > the signer answers the site only at the address the browser gave, and the window only at its own origin",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 165,
      "column": 3
    }
  },
  {
    "name": "the embedded signer and the window, as written > the signer takes a grant only from the window that said hello, with its word, for the site it is in",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 173,
      "column": 3
    }
  },
  {
    "name": "tips, purchases and receipts, as a site and the signer say them (docs/paying.md) > reads a tip: an amount, and a person or nobody. Never an invoice or an address",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 184,
      "column": 3
    }
  },
  {
    "name": "tips, purchases and receipts, as a site and the signer say them (docs/paying.md) > reads buy and have: a listing's coordinate, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 192,
      "column": 3
    }
  },
  {
    "name": "tips, purchases and receipts, as a site and the signer say them (docs/paying.md) > reads what BitLogin's page answered: one thing, and a tip or a receipt as such",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 201,
      "column": 3
    }
  },
  {
    "name": "tips, purchases and receipts, as a site and the signer say them (docs/paying.md) > a signer holds only receipts a known service signed, for the account signed in",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/policy.test.ts",
    "location": {
      "line": 226,
      "column": 3
    }
  },
  {
    "name": "who someone is (§SW16) > takes a picture only from an https address with no credentials in it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 14,
      "column": 3
    }
  },
  {
    "name": "who someone is (§SW16) > makes what someone wrote about themselves one plain line of at most 280 characters",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 21,
      "column": 3
    }
  },
  {
    "name": "who someone is (§SW16) > reads a profile part by part, and is nothing when nothing is left",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "who someone is (§SW16) > believes a profile only as far as its signature goes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "who someone is (§SW16) > takes the newest profile their own key signed, even when that one says nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "a room pass (§SW16) > is the signer's own in every part but the session key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "a room pass (§SW16) > cleans a profile again as it goes in, and leaves out what there is none of",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 81,
      "column": 3
    }
  },
  {
    "name": "a room pass (§SW16) > carries the banner by the picture's rules, after the picture, and never for a guest",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 87,
      "column": 3
    }
  },
  {
    "name": "a room pass (§SW16) > is not made without a site, for something that is no key, or for the identity key itself",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 104,
      "column": 3
    }
  },
  {
    "name": "a room pass (§SW16) > is asked for with a session key and nothing else, and never through sign",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "the site and the profile inside a sealed hand-off (§SW16) > carries both, read again on each side",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 130,
      "column": 3
    }
  },
  {
    "name": "the site and the profile inside a sealed hand-off (§SW16) > carries a banner with the picture, cleaned on each side",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 138,
      "column": 3
    }
  },
  {
    "name": "the site and the profile inside a sealed hand-off (§SW16) > names no site and no profile when given none",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 146,
      "column": 3
    }
  },
  {
    "name": "the site and the profile inside a sealed hand-off (§SW16) > will not seal for something that is no site, or for a site other than the application's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/profile.test.ts",
    "location": {
      "line": 152,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > makes the conversation key NSWP's vectors name",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > works out every address in NSWP's vectors",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > seals a save as NSWP's vectors have it: the same note, and the same words inside",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 31,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > opens and refuses exactly what NSWP's vectors say",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > uses a fresh nonce each time, and opens what it sealed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 49,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > holds a save to its limits",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > reads the three messages, and nothing malformed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 78,
      "column": 3
    }
  },
  {
    "name": "what a world keeps for its visitor (NSWP-12) > can't be had any other way: not signed for a world, and not signed or read for an application",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/saves.test.ts",
    "location": {
      "line": 90,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > builds the scores NSWP's vectors have, mark and all: with a title and a format, and with neither",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 15,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > carries what the board is called and how it counts only where the world gives them, tidied",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > marks it with the site the signer names, whatever page of it asked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 31,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > builds nothing from a world, a board or a number that isn't one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 38,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > reads the message, tidied, and nothing malformed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > can't be had any other way: `sign` refuses the kind for a world",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 60,
      "column": 3
    }
  },
  {
    "name": "a score in a world (NSWP-15) > an application that may sign scores has them marked as its own site's, never as a world's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/scores.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > ends a grant made at or before the moment its site was taken back, and none made after",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > ends every grant made before 'sign out of every site'",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 48,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > never gives a site back when two records are joined",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > drops only what can end nothing: covered by 'everything'; a site's entry never by age, as a grant has no end",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 70,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > fails closed when full: the oldest go, and 'everything before' rises to the newest of them (2026-12-04)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 84,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > keeps one entry per site, the latest take-back of it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 101,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > holds a browser that writes from a stale copy to the line another one raised",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 106,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > reads back only what is a record, entry by entry",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 118,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > believes only the newest record their own key signed, and none dated far ahead",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 132,
      "column": 3
    }
  },
  {
    "name": "the take-back record (docs/take-back.md) > is a kind no site can ever have signed, and a name no application can write under",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 152,
      "column": 3
    }
  },
  {
    "name": "where a signer looks (NIP-65) > takes their write relays from the newest list their own key signed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 168,
      "column": 3
    }
  },
  {
    "name": "where a signer looks (NIP-65) > carries only addresses a signer may be handed, and no more than four",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 179,
      "column": 3
    }
  },
  {
    "name": "which addresses a signer will dial > is never sent to this machine or a private network on a relay list's say",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 206,
      "column": 3
    }
  },
  {
    "name": "which addresses a signer will dial > has no way to be told an address by the site it is embedded in",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 240,
      "column": 3
    }
  },
  {
    "name": "what counts as having checked > needs two relays to answer, or the only one asked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 255,
      "column": 3
    }
  },
  {
    "name": "what counts as having checked > does not take 'no record' for an answer once one has been seen",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 263,
      "column": 3
    }
  },
  {
    "name": "what counts as having checked > learns nothing from a record it cannot read",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 272,
      "column": 3
    }
  },
  {
    "name": "when a kept grant is checked > is asked about on every page load, and locked after three days of silence",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 279,
      "column": 3
    }
  },
  {
    "name": "when a kept grant is checked > shares one relay round, for ten seconds from its start, between every frame keeping grants in one storage",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 292,
      "column": 3
    }
  },
  {
    "name": "when a kept grant is checked > asks a visible page's relays for new take-back records by this account only",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 308,
      "column": 3
    }
  },
  {
    "name": "when a kept grant is checked > travels with the key: when it was allowed, and where they write, inside the seal",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 313,
      "column": 3
    }
  },
  {
    "name": "when a kept grant is checked > is something a handed-over key may ask, and publishing a take-back is not",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/takeBack.test.ts",
    "location": {
      "line": 325,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > buys only at the press on its own confirm: the price as BitLogin read it, the order written first, the receipt kept, the phone told",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 151,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > a no buys nothing, and with the switch off a world can't find out what was bought elsewhere: it is asked as if not held, and the press buys and shows nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 188,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > on, shows a receipt bought elsewhere as a screen does: handed over with no question, no notice and no count (2026-12-04)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 220,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > on, but the person told BitLogin's page not to tell worlds (so this frame was handed nothing): asked as if not held",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 239,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > refuses in words what it can't check or can't pay for, with nothing spent",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 253,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > holds a world's `pay` to the person's limit, and pays under it only at the press",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 271,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > puts a note the world proposes in BitLogin's own words, and signs it only at the press, exactly as put",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 291,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > puts a deletion as the notes the worker found, signs only those, and never takes an `a` target",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 313,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > changes a world owner's list only for the account the world's own file says keeps it, at the press",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 329,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > reaches a selling service only where it is one BitLogin knows, in a VR session",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 372,
      "column": 3
    }
  },
  {
    "name": "buying in VR, and the wallet's careful asks drawn there > opens to a VR session what buying takes, and two of those only narrowly: never the pay limit, nothing opened but a known service's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrBuy.test.ts",
    "location": {
      "line": 390,
      "column": 3
    }
  },
  {
    "name": "the notice on the phone > says the amount and the site, in the words given, then the way to turn VR off",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrNotice.test.ts",
    "location": {
      "line": 13,
      "column": 3
    }
  },
  {
    "name": "the notice on the phone > is a message from the account to itself, sealed and wrapped, opened only with the account's key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrNotice.test.ts",
    "location": {
      "line": 21,
      "column": 3
    }
  },
  {
    "name": "the wallet's own history of a payment made in VR > carries the site inside its encrypted content, read back for \"Payments made in VR\", and nothing more",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrNotice.test.ts",
    "location": {
      "line": 45,
      "column": 3
    }
  },
  {
    "name": "where the notice and the history's site come from > is sent after a payment made in VR, by the worker, for the session's own site; a page names no site",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrNotice.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "a profile changed in VR > keeps where money and the verified name point exactly as they are, added, changed or removed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 18,
      "column": 3
    }
  },
  {
    "name": "a relay list changed in VR > may add relays, and keeps every relay the present list has, for what it was for",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 37,
      "column": 3
    }
  },
  {
    "name": "a relay list changed in VR > keeps the present relays first and in their order, so a world can't put its own in front or bury them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 54,
      "column": 3
    }
  },
  {
    "name": "a deletion in VR > names only `e` targets, never an `a`, and not too many",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 82,
      "column": 3
    }
  },
  {
    "name": "a deletion in VR > takes only this person's own note, of a kind a world may post, posted through this world or its family",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "a deletion in VR > is built from what was checked: the ids, their kinds, this site's mark, and a reason in one line",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 107,
      "column": 3
    }
  },
  {
    "name": "the notice on the phone for each, and the lists' own switch > says what was changed and where, with the off line",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 120,
      "column": 3
    }
  },
  {
    "name": "the notice on the phone for each, and the lists' own switch > says of a receipt shown, where that is on at all, which world saw what",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 126,
      "column": 3
    }
  },
  {
    "name": "the notice on the phone for each, and the lists' own switch > draws a world owner's lists in VR, on the owner's yes to the one address they need",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrPost.test.ts",
    "location": {
      "line": 131,
      "column": 3
    }
  },
  {
    "name": "VR way > is on (2026-11-30), with the words given for the choice",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 10,
      "column": 3
    }
  },
  {
    "name": "VR way > is offered only for a family, or a site BitLogin knows",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 19,
      "column": 3
    }
  },
  {
    "name": "the signer frame's guard on what it reaches over https > lets through only the person's own mints and file servers, in a session with VR way on",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "the signer frame's guard on what it reaches over https > lets a person's own local mint through only where BitLogin itself runs at a local address",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "the signer frame's guard on what it reaches over https > refuses everything when VR way is off, and with no session",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 53,
      "column": 3
    }
  },
  {
    "name": "the signer frame's guard on what it reaches over https > wraps fetch so a refused address is never asked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 62,
      "column": 3
    }
  },
  {
    "name": "a confirm the kit draws > is answered once, for its own id, after the press guard and within the minute",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 84,
      "column": 3
    }
  },
  {
    "name": "VR way turned off from BitLogin's page: the take-back's vr scope > ends VR way for that site or family, and leaves the sign-in standing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 106,
      "column": 3
    }
  },
  {
    "name": "VR way in the hand-off and the worker > is sealed only with the account's own key, for a family or a site BitLogin knows, never for an application",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 120,
      "column": 3
    }
  },
  {
    "name": "VR way in the hand-off and the worker > opens to a signer frame only the wallet's and files' own actions, never their settings or the account's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 139,
      "column": 3
    }
  },
  {
    "name": "every other way under connect-src (the review of 63684d9) > refuses XMLHttpRequest, EventSource, WebSocket, WebTransport and sendBeacon outright in the frame",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 157,
      "column": 3
    }
  },
  {
    "name": "every other way under connect-src (the review of 63684d9) > guards the worker's own fetch: its own address, and over https nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 178,
      "column": 3
    }
  },
  {
    "name": "the frame's guard, where an allowed address answers by sending the request on (the orchestrator's review of e4661ae) > follows no redirect from a mint, a selling service or the world's file, nor a file server's for anything but a plain GET of a blob, which is checked by its hash",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 198,
      "column": 3
    }
  },
  {
    "name": "the world's own file, read outside VR way too (docs/bag-add.md) > reads exactly that file of exactly the frame's world: a GET with nothing of the person in it, never sent on",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 261,
      "column": 3
    }
  },
  {
    "name": "the world's own file, read outside VR way too (docs/bag-add.md) > is nothing for a site that isn't a plain https origin, an answer that isn't the file, or one too long",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/embedded/vrWay.test.ts",
    "location": {
      "line": 271,
      "column": 3
    }
  },
  {
    "name": "a tip, and the limit on a payment with no receipt (docs/paying.md) > reads how many sats an invoice asks for, and refuses what is not a whole number of them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "a tip, and the limit on a payment with no receipt (docs/paying.md) > takes a lightning address for one, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 53,
      "column": 3
    }
  },
  {
    "name": "a tip, and the limit on a payment with no receipt (docs/paying.md) > asks an address for an invoice of exactly the amount, and pays no other",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 66,
      "column": 3
    }
  },
  {
    "name": "a tip, and the limit on a payment with no receipt (docs/paying.md) > reads a world's own word for its tip address and its publishers, from that world's address only",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 81,
      "column": 3
    }
  },
  {
    "name": "a tip, and the limit on a payment with no receipt (docs/paying.md) > holds a payment with no receipt to a limit that is one of a few steps",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 94,
      "column": 3
    }
  },
  {
    "name": "a tip, and the limit on a payment with no receipt (docs/paying.md) > sends a note with a tip only where the address takes one, and no longer than it takes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 104,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > pins the real service by its key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 128,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > reads a listing only if its seller signed it, for a service BitLogin knows",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 136,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > buys: a quote, each part paid once, the unlock, a receipt a world can check",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 157,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > takes up a purchase that stopped half way, and never pays a part twice",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 204,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > believes a payment plan only as far as it matches what was asked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 252,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > says which listings are a world's own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 273,
      "column": 3
    }
  },
  {
    "name": "a listing, and a receipt (docs/paying.md) > keeps the same order when asked again with the same key, gives a run-out part a new invoice, and says when it was withdrawn",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 282,
      "column": 3
    }
  },
  {
    "name": "a price shared between several people (docs/paying.md PY14) > is paid as the seller wrote: the service first, the shares smallest first, the seller last",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 321,
      "column": 3
    }
  },
  {
    "name": "a price shared between several people (docs/paying.md PY14) > refuses any plan that isn't one of the two the seller's listing allows",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 347,
      "column": 3
    }
  },
  {
    "name": "paid in full, and the service gives no receipt (docs/paying.md PY11) > is said as that, never as a failure: the order stands, and is unlocked when asked again with nothing more paid",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 377,
      "column": 3
    }
  },
  {
    "name": "a test service with pretend sats, as BitUnlock's sandbox is (docs/paying.md PY12) > is bought from with a session and a settle call, and no wallet",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 397,
      "column": 3
    }
  },
  {
    "name": "a test service with pretend sats, as BitUnlock's sandbox is (docs/paying.md PY12) > { d: \"season pass\", priceSats: 500, tags: [[\"nswp:term\", \"86400\"]], termSeconds: 86400 }",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 402,
      "column": 20
    }
  },
  {
    "name": "a test service with pretend sats, as BitUnlock's sandbox is (docs/paying.md PY12) > is refused outright anywhere a test service is not being tried: a pretend request never reaches a wallet",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/pay.test.ts",
    "location": {
      "line": 432,
      "column": 3
    }
  },
  {
    "name": "a price divided between several people, by NSWP's own vectors (docs/paying.md PY14) > has the limits the vectors were written to",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/shares.test.ts",
    "location": {
      "line": 10,
      "column": 3
    }
  },
  {
    "name": "a price divided between several people, by NSWP's own vectors (docs/paying.md PY14) > reads a listing's shares: ${v.name}",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/shares.test.ts",
    "location": {
      "line": 15,
      "column": 5
    }
  },
  {
    "name": "a price divided between several people, by NSWP's own vectors (docs/paying.md PY14) > divides a price: ${v.name}",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/shares.test.ts",
    "location": {
      "line": 21,
      "column": 5
    }
  },
  {
    "name": "a price divided between several people, by NSWP's own vectors (docs/paying.md PY14) > takes a share's word trimmed, and not one that hides or rearranges",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/shares.test.ts",
    "location": {
      "line": 26,
      "column": 3
    }
  },
  {
    "name": "BitUnlock's published vectors, read by BitLogin's buyer side (docs/paying.md) > reads the product listing: its seller's signature, its price, and the real service by its pinned key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/vectors.test.ts",
    "location": {
      "line": 10,
      "column": 3
    }
  },
  {
    "name": "BitUnlock's published vectors, read by BitLogin's buyer side (docs/paying.md) > reads the receipt's words, once a service has signed them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/pay/vectors.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "detectForeignNip07Provider > returns null when window.nostr is empty",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "detectForeignNip07Provider > never mistakes BitLogin's own provider (this or another widget instance) for an extension",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "detectForeignNip07Provider > rejects occupants missing the two mandatory NIP-07 calls",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 41,
      "column": 3
    }
  },
  {
    "name": "detectForeignNip07Provider > returns the same reference it was given for a real extension provider",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 47,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer capability probing > reports full capabilities for a complete provider",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 54,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer capability probing > reports honestly when nip44 or nip04 is missing or partial",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 60,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer capability probing > rejects unsupported calls with a typed error instead of a TypeError",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 69,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer delegation > returns the extension's public key, lowercased",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 77,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer delegation > rejects a malformed public key instead of passing it downstream",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 82,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer delegation > normalizes the unsigned event: fills created_at and tags, preserves them when given",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 87,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer delegation > rejects a returned event whose fields differ from the request",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 106,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer delegation > rejects an event signed by a different identity than the session's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 118,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer delegation > passes nip44/nip04 calls through and surfaces the extension's own rejections",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 132,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer deadlines (no silent hangs) > times out getPublicKey with a typed, retryable error",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 147,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer deadlines (no silent hangs) > times out signEvent and encryption calls too",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 152,
      "column": 3
    }
  },
  {
    "name": "Nip07Signer deadlines (no silent hangs) > does not time out a call that answers in time",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip07.test.ts",
    "location": {
      "line": 164,
      "column": 3
    }
  },
  {
    "name": "Nip46Signer > answers getPublicKey locally with the connect-time identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip46.test.ts",
    "location": {
      "line": 24,
      "column": 3
    }
  },
  {
    "name": "Nip46Signer > reports the full RPC capability surface",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip46.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "Nip46Signer > delegates signing and encryption to the worker-held client, mapping fields",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/signers/nip46.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > keeps one connection while it lives",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 116,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > opens again after the browser closes it, and reads what is there now",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 125,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > opens again when its connection is found closed before the browser said so",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 136,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > does not keep a failed open",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 147,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > tries a failed open once more within the same action",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 157,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > lets its connection go when a newer version asks",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 165,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > says when the browser closed it under the store, and only then",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 174,
      "column": 3
    }
  },
  {
    "name": "IndexedDbKeyValueStore's connection > the device key: made once, kept across a reopened connection",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/storage/indexedDbStore.test.ts",
    "location": {
      "line": 198,
      "column": 3
    }
  },
  {
    "name": "buildVaultIntegrityWarnings > surfaces rollback, quorum, truncation, and unreadable-record evidence",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/vault/integrityWarnings.test.ts",
    "location": {
      "line": 5,
      "column": 3
    }
  },
  {
    "name": "buildVaultIntegrityWarnings > stays empty for a complete, readable result",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/vault/integrityWarnings.test.ts",
    "location": {
      "line": 24,
      "column": 3
    }
  },
  {
    "name": "keptPart > passes the keep alone: nothing on relays is deleted, no history is written",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/clearedKeep.test.ts",
    "location": {
      "line": 9,
      "column": 3
    }
  },
  {
    "name": "keptPart > refuses a roll with nothing to keep: a deletion, a line of history, or nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/clearedKeep.test.ts",
    "location": {
      "line": 15,
      "column": 3
    }
  },
  {
    "name": "keptPart > says the amount where no relay took it, and never that it was saved",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/clearedKeep.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "where a person's file index is kept (docs/files.md) > keeps folders on relays, sealed, one record each, and another device reads them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/driveStore.test.ts",
    "location": {
      "line": 39,
      "column": 3
    }
  },
  {
    "name": "where a person's file index is kept (docs/files.md) > loses nothing when relays are down, and sends it when they are back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/driveStore.test.ts",
    "location": {
      "line": 61,
      "column": 3
    }
  },
  {
    "name": "where a person's file index is kept (docs/files.md) > takes the newer record for a folder, and a removal made on another device",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/driveStore.test.ts",
    "location": {
      "line": 82,
      "column": 3
    }
  },
  {
    "name": "where a person's file index is kept (docs/files.md) > keeps the most a server may be paid without asking, and refuses what is not a folder",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/driveStore.test.ts",
    "location": {
      "line": 104,
      "column": 3
    }
  },
  {
    "name": "where a person's file index is kept (docs/files.md) > signs a permission note for one file at one server, and nothing wider",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/driveStore.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "where a person's file index is kept (docs/files.md) > ranks servers by who uses them, one voice each, the user's follows first",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/driveStore.test.ts",
    "location": {
      "line": 127,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes > are kept sealed, read back, and only ever go forward",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashLanes.test.ts",
    "location": {
      "line": 14,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes > are another account's own, and refuse what isn't a keyset or a lane",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashLanes.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes > and the seed's outputs, can't be asked by a handed-over session, and so by no site",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashLanes.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "the wallet's seed, made in the worker > is fixed for an account's key, different for another, and equal to nothing else made from that key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeed.test.ts",
    "location": {
      "line": 23,
      "column": 3
    }
  },
  {
    "name": "the wallet's seed, made in the worker > makes exactly the library's own seeded outputs, and hands out nothing of the seed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeed.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "the wallet's seed, made in the worker > makes the library's own secret and blinding factor, for older and newer keyset ids",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeed.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "the wallet's seed, made in the worker > hands out blinded messages at any counter, and nothing that unblinds them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeed.test.ts",
    "location": {
      "line": 62,
      "column": 3
    }
  },
  {
    "name": "the wallet's seed, made in the worker > unblinds a mint's signatures into the library's own proofs, in the worker",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeed.test.ts",
    "location": {
      "line": 72,
      "column": 3
    }
  },
  {
    "name": "the wallet's seed, made in the worker > outputs made by the worker and signed by a mint come back from the seed alone",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeed.test.ts",
    "location": {
      "line": 91,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > has no call that makes outputs, or moves a lane, at counters the page names",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > hands out outputs only at counters it reserves from this browser's lane, written down first, never twice",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 40,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > moves a lane forward under the lock, never back (findings 8 and 10)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > makes nothing from the seed where there is no lock to keep tabs apart",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 66,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > hands out each trial counter once, in order from the start of the trial range",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 74,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > unblinds only a signature its mint proved (DLEQ), for the keyset its keys make: no oracle for r·K (fault 1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 81,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > does nothing with the seed where there is no lock: not even blinded messages or a lane read (fault 1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 103,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > hands out no secret and no blinding factor before the mint has signed: reserve and the trial give blinded messages (third review 1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 111,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > pins a keyset's keys the first time they are used, and refuses other keys under that id after (third review 2)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 120,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > finishes nothing the mint didn't prove, however fresh the counter: no exception for one just reserved (fourth review 1)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 132,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > checks keys against the id before it pins them, and before it makes any output the mint is asked to sign (fourth review 2)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 149,
      "column": 3
    }
  },
  {
    "name": "the seed's outputs stay with the worker > lets the owner put a pin on the keys the mint now gives, checked against the id, and the newer pin goes to every device (fourth review 2)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashSeedActions.test.ts",
    "location": {
      "line": 165,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > reads only the records that stand, where relays keep every record and deletion ever written",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > is not told a record is gone by a deletion someone else signed",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 83,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > makes a wallet, keeps tokens on relays sealed to the account, and reads them back on another device",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 93,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > rolls a spent record over: the new one names the old, and the old is deleted",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > loses nothing when relays are down: the browser's copy is written first, and sent when they are back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 127,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > opens in one sending, however many records wait in this browser and however slowly relays answer (2026-11-24)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 153,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > keeps a saved record that the relays which answered didn't return, until a mint says it is spent (2026-11-24)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 178,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > still drops a record the relays say was deleted or replaced, though they didn't return it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 196,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > does not delete the old record until what replaces it is on a relay",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 208,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > writes many proofs as several small records, each one any NIP-60 wallet can read",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 219,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > refuses what is not ecash, and a wallet with no mint",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 236,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > says the sats are sealed in this browser before any relay is asked, and sends their history beside them",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 243,
      "column": 3
    }
  },
  {
    "name": "where an ecash wallet is kept (docs/ecash.md) > takes the line of history back when the record it names wasn't taken",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 260,
      "column": 3
    }
  },
  {
    "name": "a mint's trial, kept with the wallet record (docs/ecash-seed-counter.md, rule 4) > is kept here and on relays, read back on another device, and survives a change of mints",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 275,
      "column": 3
    }
  },
  {
    "name": "a mint's trial, kept with the wallet record (docs/ecash-seed-counter.md, rule 4) > refuses what isn't a trial, or a mint not in the wallet",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 293,
      "column": 3
    }
  },
  {
    "name": "a wallet record that replaces another (2026-11-24) > is dated after it, even in the same second, so it can't lose to it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 304,
      "column": 3
    }
  },
  {
    "name": "a wallet record that replaces another (2026-11-24) > read from relays, two of the same second: every device takes the one with the lower id",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 316,
      "column": 3
    }
  },
  {
    "name": "the wallet record, sent while another tab keeps a claim (fourth review 3) > keeps what another tab sealed while the mints were being sent: setEcashMints",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 350,
      "column": 3
    }
  },
  {
    "name": "the wallet record, sent while another tab keeps a claim (fourth review 3) > keeps what another tab sealed while a trial was being sent: keepEcashTrial",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/ecashStore.test.ts",
    "location": {
      "line": 365,
      "column": 3
    }
  },
  {
    "name": "carrying a guest to BitPortal's new address > arrives as the same guest, and the old one is kept",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/guestCarry.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "carrying a guest to BitPortal's new address > uses the one-time key once, and not after ten minutes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/guestCarry.test.ts",
    "location": {
      "line": 53,
      "column": 3
    }
  },
  {
    "name": "carrying a guest to BitPortal's new address > never writes over a guest kept on the new side, and keeps only a real phrase",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/guestCarry.test.ts",
    "location": {
      "line": 65,
      "column": 3
    }
  },
  {
    "name": "carrying a guest to BitPortal's new address > seals at most once a minute from one browser's old side",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/guestCarry.test.ts",
    "location": {
      "line": 76,
      "column": 3
    }
  },
  {
    "name": "carrying a guest to BitPortal's new address > is answered only at the exact addresses, and reads only a box and a key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/guestCarry.test.ts",
    "location": {
      "line": 83,
      "column": 3
    }
  },
  {
    "name": "signer hand-off > carries the everyday key from one worker's throwaway key to the other's, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 10,
      "column": 3
    }
  },
  {
    "name": "signer hand-off > is sealed afresh each time",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 26,
      "column": 3
    }
  },
  {
    "name": "signer hand-off > opens only for the key it was sealed to",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 35,
      "column": 3
    }
  },
  {
    "name": "signer hand-off > refuses anything that is not exactly a hand-off",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 40,
      "column": 3
    }
  },
  {
    "name": "signer hand-off > will not seal to something that is not a key, or without an identity",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 55,
      "column": 3
    }
  },
  {
    "name": "a session that arrived by a hand-off > can sign and say who it is, and is refused everything else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 62,
      "column": 3
    }
  },
  {
    "name": "a session that arrived by a hand-off > is gated before anything else runs, and is never cached",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 75,
      "column": 3
    }
  },
  {
    "name": "a session that arrived by a hand-off > carries what an application was approved for inside the seal, read again on both sides",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 100,
      "column": 3
    }
  },
  {
    "name": "a session that arrived by a hand-off > hands an application the profile, as a world: picture and about (2026-12-04, the owner)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 113,
      "column": 3
    }
  },
  {
    "name": "a session that arrived by a hand-off > refuses to seal, or to open, a set an application may not be given",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 127,
      "column": 3
    }
  },
  {
    "name": "a session that arrived by a hand-off > lets a handed-over session ask for nothing beyond signing, the grant, and what an application was approved for",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 158,
      "column": 3
    }
  },
  {
    "name": "a hand-off with a device grant (Way 2: the headset's own key) > carries the device key and its grant, opened only where the grant is for that key and that site",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/handoff.test.ts",
    "location": {
      "line": 182,
      "column": 3
    }
  },
  {
    "name": "the list of accounts kept on a device (docs/account-switching.md) > keeps the one most lately used first, and each once",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 13,
      "column": 3
    }
  },
  {
    "name": "the list of accounts kept on a device (docs/account-switching.md) > holds eight at most, and says which fell off so their slots can go",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 24,
      "column": 3
    }
  },
  {
    "name": "the list of accounts kept on a device (docs/account-switching.md) > calls an account what its own profile does, tidied, and never trusts a stored npub",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 37,
      "column": 3
    }
  },
  {
    "name": "the list of accounts kept on a device (docs/account-switching.md) > is stored as a list with no key material in it, and removed when empty",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 47,
      "column": 3
    }
  },
  {
    "name": "the list of accounts kept on a device (docs/account-switching.md) > is never something a session that arrived by a hand-off may ask about",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 57,
      "column": 3
    }
  },
  {
    "name": "a kept account's own slot > is apart from the active slot and from every other account's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 83,
      "column": 3
    }
  },
  {
    "name": "a kept account's own slot > is sealed under the lock where the lock is on, and opens with nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/keptAccounts.test.ts",
    "location": {
      "line": 99,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes (2026-12-08) > puts signing and the key's sums in a line of their own",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lanes.test.ts",
    "location": {
      "line": 24,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes (2026-12-08) > answers a sign request at once while a wallet, drive or receipts read of slow relays is in the queue",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lanes.test.ts",
    "location": {
      "line": 31,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes (2026-12-08) > still signs nothing until a sign-out that came first is done, and nothing after one that came before it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lanes.test.ts",
    "location": {
      "line": 44,
      "column": 3
    }
  },
  {
    "name": "the worker's lanes (2026-12-08) > signs in order, one at a time",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lanes.test.ts",
    "location": {
      "line": 60,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > takes a PIN of six to sixty-four characters, and nothing else",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 40,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > opens with the PIN it was made with, and keeps nothing of the PIN or the key in the clear",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 51,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > counts wrong tries, forgives them on a right one, and removes itself after the last",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 64,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > counts a try before it is made, so one cut short is still a try",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 80,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > opens with the device where one was added, with the same key, and the PIN still works",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 93,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > is no lock at all when the record does not read as one",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 114,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > seals the cached session a second time, and leaves it be without the key",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 122,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > is never something a handed-over key may be asked",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 143,
      "column": 3
    }
  },
  {
    "name": "the optional lock (§SW12) > asks the device for exactly its own passkey, with a salt that is not the passkey account's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/lock.test.ts",
    "location": {
      "line": 149,
      "column": 3
    }
  },
  {
    "name": "the limit on a payment with no receipt, kept with the account (docs/paying.md) > starts at a thousand sats, and follows the account to another device",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/paySettings.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "the limit on a payment with no receipt, kept with the account (docs/paying.md) > stands on the browser's copy with no relay, and sends it when one answers",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/paySettings.test.ts",
    "location": {
      "line": 40,
      "column": 3
    }
  },
  {
    "name": "the limit on a payment with no receipt, kept with the account (docs/paying.md) > keeps only one of the steps",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/paySettings.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "the limit on a payment with no receipt, kept with the account (docs/paying.md) > keeps a purchase begun, before anything is paid, and lets it go when it is finished",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/paySettings.test.ts",
    "location": {
      "line": 56,
      "column": 3
    }
  },
  {
    "name": "relays asked together, and not waited on to the last one (docs/paying.md PY13) > is finished a moment after two have answered, whatever the slow ones do",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/quickRelays.test.ts",
    "location": {
      "line": 18,
      "column": 3
    }
  },
  {
    "name": "relays asked together, and not waited on to the last one (docs/paying.md PY13) > takes a relay that answers within the moment",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/quickRelays.test.ts",
    "location": {
      "line": 33,
      "column": 3
    }
  },
  {
    "name": "relays asked together, and not waited on to the last one (docs/paying.md PY13) > waits the whole time where fewer than two answer, and says how many did: never 'none' because it was impatient",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/quickRelays.test.ts",
    "location": {
      "line": 39,
      "column": 3
    }
  },
  {
    "name": "where a person's receipts are kept (docs/paying.md) > keeps a receipt in the browser first, then sealed on relays, and another device reads it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/receiptStore.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "where a person's receipts are kept (docs/paying.md) > holds a receipt no relay took, says so, and sends it again later",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/receiptStore.test.ts",
    "location": {
      "line": 49,
      "column": 3
    }
  },
  {
    "name": "where a person's receipts are kept (docs/paying.md) > keeps only this account's own receipts, and only real ones",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/receiptStore.test.ts",
    "location": {
      "line": 65,
      "column": 3
    }
  },
  {
    "name": "RelayKeeper > keeps one connection to a relay between actions",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/relayKeeper.test.ts",
    "location": {
      "line": 14,
      "column": 3
    }
  },
  {
    "name": "RelayKeeper > remembers a relay that failed, for the memory's time and no longer, and drops its connection",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/relayKeeper.test.ts",
    "location": {
      "line": 20,
      "column": 3
    }
  },
  {
    "name": "RelayKeeper > forgets a failure once the relay answers, and never remembers one that wasn't tried",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/relayKeeper.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "RelayKeeper > closes everything, and forgets everything, when the session goes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/relayKeeper.test.ts",
    "location": {
      "line": 44,
      "column": 3
    }
  },
  {
    "name": "SerialQueue > does not let logout be overwritten by an earlier async login",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/serialQueue.test.ts",
    "location": {
      "line": 5,
      "column": 3
    }
  },
  {
    "name": "SerialQueue > continues after a failed request",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/serialQueue.test.ts",
    "location": {
      "line": 28,
      "column": 3
    }
  },
  {
    "name": "LaneQueue > runs different stores side by side, and one store's work in order",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/serialQueue.test.ts",
    "location": {
      "line": 43,
      "column": 3
    }
  },
  {
    "name": "LaneQueue > runs work outside every line alone: after what came before, and before what comes after",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/serialQueue.test.ts",
    "location": {
      "line": 58,
      "column": 3
    }
  },
  {
    "name": "LaneQueue > goes on after a failure, in a line and alone",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/serialQueue.test.ts",
    "location": {
      "line": 72,
      "column": 3
    }
  },
  {
    "name": "encrypted session cache > restores seamlessly without storing the everyday private key in plaintext",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/sessionCache.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "encrypted session cache > says why a cached session couldn't be read: the error's name, nothing else (2026-12-03)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/sessionCache.test.ts",
    "location": {
      "line": 45,
      "column": 3
    }
  },
  {
    "name": "encrypted session cache > deletes a legacy plaintext session instead of restoring it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/sessionCache.test.ts",
    "location": {
      "line": 65,
      "column": 3
    }
  },
  {
    "name": "encrypted session cache > clears both encrypted data and its browser-bound key on logout",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/sessionCache.test.ts",
    "location": {
      "line": 76,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > comes back as it was kept, and is never in the store in the clear",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 27,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > is for one site: another site, or another address of the same site, finds nothing",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 42,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > stops at its date, and is removed then, where it keeps one (a site let read private messages)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 53,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > has no end once remembered, known site or not, until it is taken back (2026-12-04, the owner)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 61,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > asks again after seven days where the site may read private messages (the owner, 2026-11-20)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 75,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > judges a grant kept before 2026-12-04 once, by when this version first ran here: alive then, no end; past, ended",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 83,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > writes the line again as now where it can't be read, so a lost marker brings nothing back",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 104,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > keeps the count of room passes apart, across a page load",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 112,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > keeps nothing that isn't a grant, or where it couldn't be kept encrypted",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 122,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > reads anything unreadable as nothing kept",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 133,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > is forgotten when asked, and only that site's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 141,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > counts the last signatures, and no more than it needs",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 150,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > a site is exactly an origin",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 158,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > keeps what an application was approved for with the grant, and its sensitive count apart",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 163,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > ends a grant whose permission set no longer reads as one, instead of restoring part of it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 180,
      "column": 3
    }
  },
  {
    "name": "what the embedded signer remembers for a site > ends a grant kept with a name no site may now hold, at once: any name, or one of BitLogin's",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 190,
      "column": 3
    }
  },
  {
    "name": "which grant a signer frame takes up at an application's address (the rule per frame, 2026-11-30) > gives an application's set only to a frame whose page declared a set",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 211,
      "column": 3
    }
  },
  {
    "name": "which grant a signer frame takes up at an application's address (the rule per frame, 2026-11-30) > is held by the worker where it restores, keeps and forgets, and by the frame where it declares",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/signerGrant.test.ts",
    "location": {
      "line": 228,
      "column": 3
    }
  },
  {
    "name": "stillHere > a full session: kept in its own slot",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 14,
      "column": 3
    }
  },
  {
    "name": "stillHere > a full session: in the active slot, while the public record names it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 20,
      "column": 3
    }
  },
  {
    "name": "stillHere > a full session: the site's data cleared",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 30,
      "column": 3
    }
  },
  {
    "name": "stillHere > a signer's session: by its own site's witness, gone only with the site's data",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 34,
      "column": 3
    }
  },
  {
    "name": "stillHere > a store that can't be read says nothing, and nothing is signed out",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 46,
      "column": 3
    }
  },
  {
    "name": "stillHereOnceKnown: after a clear, asked until the store answers (2026-12-07) > a store unreadable for longer than the old 2.4 s, then answering: the session is found gone, and signed out",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 76,
      "column": 3
    }
  },
  {
    "name": "stillHereOnceKnown: after a clear, asked until the store answers (2026-12-07) > a failed read is never taken as gone: still kept, once readable, carries on",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 89,
      "column": 3
    }
  },
  {
    "name": "stillHereOnceKnown: after a clear, asked until the store answers (2026-12-07) > stops asking once the session is no longer the one asked about",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/stillHere.test.ts",
    "location": {
      "line": 98,
      "column": 3
    }
  },
  {
    "name": "demo service-worker generation > changes the cache version when any release artifact changes",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/swBuild.test.ts",
    "location": {
      "line": 11,
      "column": 3
    }
  },
  {
    "name": "demo service-worker generation > includes the complete artifact graph in deterministic order",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/swBuild.test.ts",
    "location": {
      "line": 22,
      "column": 3
    }
  },
  {
    "name": "demo service-worker generation > keeps active clients on one release until the complete successor can activate",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/swBuild.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "WorkerClient's loads > shares a load asked again while the first is still on its way, and asks anew once it is answered",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/workerClient.loads.test.ts",
    "location": {
      "line": 32,
      "column": 3
    }
  },
  {
    "name": "WorkerClient's loads > never hands a load asked after a change the answer from before it",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/workerClient.loads.test.ts",
    "location": {
      "line": 46,
      "column": 3
    }
  },
  {
    "name": "WorkerClient teardown > rejects an in-flight call with the teardown reason instead of hanging",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/workerClient.test.ts",
    "location": {
      "line": 36,
      "column": 3
    }
  },
  {
    "name": "WorkerClient teardown > rejects calls made after teardown immediately, with the same reason",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/workerClient.test.ts",
    "location": {
      "line": 44,
      "column": 3
    }
  },
  {
    "name": "WorkerClient teardown > falls back to a clear default reason when terminate() is given none",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/workerClient.test.ts",
    "location": {
      "line": 50,
      "column": 3
    }
  },
  {
    "name": "an error from the worker > reaches the caller with its code, as the worker sends it (fault 3)",
    "file": "/home/user/Documents/GitHub/bitlogin-open/packages/widget/src/worker/workerClient.test.ts",
    "location": {
      "line": 67,
      "column": 3
    }
  }
]