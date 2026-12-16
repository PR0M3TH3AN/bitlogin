# Your BitLogin decisions, on one page (2026-12-08)

These are the open questions that are yours: keys, money, pairing, and the protocol's public life.
- Each is a few plain lines: what it is, what we recommend, and what a visitor gains or loses either way.
- The details are in `docs/TODO.md`, under "On hold: the owner's decisions", and in the documents named there.

## Decided 2026-12-09: yes to all eighteen, as recommended

Your words, on 2026-12-09, after the list of what waited on you, which included "BitLogin's 18 decisions… Each has
one recommendation, and 'yes to all' is fine": "and also yes to all your recommendations".

So each of the eighteen below is decided as its **Recommend** line says. Three of them still leave a part to you:
- **4, the daily cap in VR:** the default figure is yours.
- **7 and 13, the two hash costs:** kept as they are. Each is decided again once you time it on your Quest and phone
  at `/speed/`.

Anything that would change main still waits on your word for that release. The npub at the end is still asked.

## Decided 2026-12-16: no per-world Allow for a signed-in visitor

Your words: "if logged in it should do what you asked without any login prompt. It can still ask, "are you sure?" but
if the user is logged in with bitbrowser and its clear that they are acting as themselved in the world then no extra
login should be needed. We can always add this back in later if we need to".
- Built as docs/no-allow.md says: no Allow; chat, DMs, reactions and a world's saves don't ask; posting, profile,
  follows and files ask, with "Don't ask again in this world"; paying always asks. Changed 2026-12-16 (the owner's
  rule, sensitive permissions asked once, on first use, per world): the first yes to a post or follow in a world
  stands for both there, with no box (docs/no-allow.md NA10).
- What it costs: any site with BitLogin's frame can send chat and DM lines and reactions as a signed-in visitor.
- It can be put back by one switch.

## Money and the wallet

1. **The wallet's quicker opening.**
   - Today the wallet asks the mint about every token, one at a time, so it slows with every payment (about 1 s by
     the tenth purchase).
   - **Recommend: yes, build it.**
   - Yes: the visitor's wallet and buying stay quick. No money is at risk, since a token is still dropped only on
     the mint's word.
   - No: every purchase makes the next opening slower.
2. **Mints that charge a fee.**
   - Such a mint is skipped by the test that makes its sats restorable from the key alone.
   - **Recommend: offer the test at a button that names the cost.** That is up to about 3 sats at a mint like
     testnut.
   - Yes: the visitor pays those few sats once, and those sats can be recovered if relays lose them.
   - No: they can't be recovered that way.
3. **Turn shared prices on.**
   - A price split between up to four people (maker, seller, client page) is built and switched off.
   - **Recommend: open it on beta first, then on main once a real split has paid out.**
   - Yes: those listings become buyable. Each share pays its own sending fee, so a 10-sat share loses about a fifth
     of itself.
   - No: they stay unsellable.
4. **A daily spending cap in VR.**
   - Today one payment without a receipt is capped at 1,000 sats, purchases aren't capped, and there is no daily
     limit.
   - **Recommend: yes, a daily cap the visitor can change. The default figure is yours.**
   - Yes: a hostile world can't drain a wallet through many small payments. A visitor who spends a lot in one day
     may meet the cap and raise it on their phone.
5. **A restore asks each mint about some 3,300 outputs** (about 20 s per keyset).
   - **Recommend: accept it.** It runs only when the visitor asks to restore.
   - Narrowing it would make a restore quicker, at the risk of missing sats: one test found 5 of 12 without the
     relays' copy.
6. **Other NIP-60 wallets see BitLogin's sats but can't restore them from BitLogin's seed.**
   - **Recommend: accept it for now, and align if a shared standard appears.**
   - It matters only if relays lose the records. Then only BitLogin can bring those sats back.

## Keys and signing in

7. **The password hash's memory** (Argon2id, 64 MiB, 3 passes).
   - **Recommend: keep it, and time it on your Quest at the desk visit first,** at `bitlogin.network/speed/` once
     that page is released (it types nothing and sends nothing).
   - Keep: a downloaded account file stays as hard to guess as it is.
   - Lower: sign-in is quicker on a headset, and guessing gets cheaper. Every account would need moving to the new
     setting, and old copies stay crackable at the old cost.
8. **Rotate an identity after a suspected compromise.** That means a new key, a signed move notice, and contacts
   told; it covers a lost headset too.
   - **Recommend: design it before the public beta,** as the spec says.
   - Without it, a visitor whose key leaks has no way out: a Nostr key can't be revoked.
9. **Make a new recovery phrase, behind the password.**
   - **Recommend: no; build rotation (8) instead.**
   - A new phrase would still open the same key, and the old phrase still would too. So it doesn't help after a
     phrase is seen.
   - The visitor would also lose the rebuild from the phrase alone if every relay dropped their account.
10. **Phone-approval sign-in and backup codes.**
    - **Recommend: hold phone approval until rotation (8) is built. Don't build backup codes.**
    - Phone approval: a stolen password alone can't open the account, and the phone's prompt warns of a break-in.
      Its cost is a round trip at every sign-in, and older copies of the account file are still guessable with the
      password.
    - Backup codes: each is a full key to the account, and the recovery phrase already covers them.
11. **A passkey's part: a second factor, a full recovery path, or a limited one.**
    - **Recommend: a second factor first.** It can ship on its own.
    - It makes breaking in harder, though it doesn't help someone who forgot their password.
    - Full recovery by passkey would put the account behind Apple's or Google's account, and needs a second
      recovery system built.
12. **Device keys for a paired headset** (`DEVICE_KEYS`).
    - The headset would get a key of its own, on a 30-day grant from the phone, instead of the account's key.
    - **Recommend: turn it on once BitPortal's kit checks grants, as a third pairing choice for a lent or shared
      headset.**
    - Yes: a borrowed headset never holds the account's key. On it, the wallet and files say "do this from your
      phone".
    - Turned on before the kit checks grants, a visitor would arrive in worlds as a guest.
13. **The pairing code's hash cost.**
    - It is set at 19 MiB and 2 passes, at about 121 ms per guess on a laptop.
    - **Recommend: keep it until it is timed on your Quest and phone at the desk visit (`/speed/`), then decide.**
    - Lower: pairing is quicker, and the five-minute code is cheaper to guess. Higher: the reverse.
14. **The careful read's wait for a silent relay.**
    - It is 2.5 s, and the proposal is 1.5 s.
    - **Recommend: keep 2.5 s.** With kept connections it is paid about once per panel.
    - Cut: about 1 s saved when a relay is silent. A slow but honest relay holding the newest copy could be missed.

## The protocol and BitLogin's own services

15. **Whether BitLogin runs its own vault relay.**
    - **Recommend: yes, one relay among several, never the only one.**
    - Yes: there is always one relay that keeps accounts. On 2026-11-18 every relay dropped your own. The cost is
      hosting, and BitLogin becomes one operator a visitor relies on a little.
    - No: accounts depend wholly on public relays.
16. **Propose the protocol as a public NIP, and independent audits.**
    - **Recommend: an outside audit of the account file, the key derivation and the random numbers first, then
      the NIP.**
    - The audit is a gate before telling anyone to use BitLogin for real. It costs time and money; there is no quote
      yet.
17. **Portable app state's first step.** This is where apps keep their settings, encrypted, in your account.
    - **Recommend: hidden record names keyed by the account, and a root kept apart from the connection vault's.**
      The root must survive a rebuild from the phrase.
    - With it, a visitor's app settings follow them to every device, and no one watching relays can tell which apps
      they use.
18. **The AI key vault design.**
    - **Recommend: keep it waiting,** as you agreed on 2026-12-02. The tools for world builders come first.
    - Until then, a world's AI can't spend on the visitor's own key.

## One thing to give, not decide

- **Your bitlogin.network account's public key (npub),** if it differs from your official one. A read-only check
  of BitLogin's relays found nothing stored under BitLogin's own record names for your official key. It can look
  for the other key once we have it.
