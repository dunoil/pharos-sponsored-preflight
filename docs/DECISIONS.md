# Decisions

Why this tool is a submission and not a wrapper around the starter kit.

## What the kit already provides (not claimed as new work)

- `0x53` RLP encoder and signer (`lib/sponsored_tx.js`), including the
  sender digest, the EOA payer digest with the `0x00` domain separator, and
  the minimal-RLP `r`/`s` encoding rule.
- `./lab preflight`: live pool balances, account budgets, sponsor locked
  balance and gas-price cap, and how many `run(0)` calls each budget covers.
- `./lab warmup`, `./lab activate`, `./lab probe`, `./lab send`,
  `./lab inspect`, `./lab proof-pack`.
- Kata 01 (identity and call isolation) and kata 02 (revert and ledger
  forensics), including the invariants that declined attempts leave A
  budget exactly where it started.
- `checkPayment` preview, `remainingBudgetWei` reads, and the
  `QuotaReserved` event topic.
- ChallengeSponsor and ReferenceApp contracts, and the QuotaGuard sponsor
  template (Track 1).

## What this tool adds

1. **A ten-rule decision engine with named decisions.** The kit Track 2
   starter (`tracks/02-preflight-guard/preflight_guard.mjs`, in the
   downloaded kit release v0.20.0 used for this build) runs three checks:
   sender existence, pool watermark, and target simulation; the kit README
   describes it as the `SponsoredPreflightGuard` SDK "catching target
   reverts and `gasLimit` bloat before signing". This tool has ten rules
   (P01-P10) that produce `APPROVE`, `BLOCK_<rule>`, or `UNKNOWN`, with a
   plain-language reason for every decline, in the sponsor own Decision
   terms (`checkPayment` enum) where the sponsor publishes one. Note: a
   GitHub web directory listing read during the 11 Dec audit appeared to
   show only `01-policy-contract` under `tracks/`, so a reviewer should
   verify against the downloaded kit release, not the web listing.
2. **UNKNOWN is never a silent PASS.** The kit starter returns a boolean.
   This tool blocks a send while any rule is UNKNOWN unless the operator
   passes `--allow-unknown`, and records the override. A reviewer can see
   exactly which rule could not be proven.
3. **Gas sizing that protects quota.** Estimate with the sponsor cap as
   `gas`, apply the 1.20 buffer, then cap the auto-sized result at
   `maxGasLimitPerTx` and at `remainingBudgetWei / maxFeePerGas`, and
   report the reservation before signing. An explicit gas limit is not
   capped by the sizer; P03/P08 police it by blocking the send. The kit
   sizes with the same buffer but does not cap against the remaining
   budget.
4. **Quota burn forecasting.** From `remainingBudgetWei` before and after,
   and from the reservation per call, the tool reports how many `run(1)`
   and `run(0)` calls remain, and warns when the next planned batch would
   exhaust A or B. The kit reports how many `run(0)` calls a budget covers
   at preflight time only.
5. **Three-signal fee attribution.** The kit `inspect` gives the same three
   layers; this tool adds the classification and the plain-language verdict
   that separates sponsor-declined (sender paid, no quota spent) from
   sponsor-approved-and-reverted (payer paid, quota spent) from direct
   self-paid `willPay` (sender paid, budget untouched), and returns
   `SPONSORED_FEE_ATTRIBUTION_UNRESOLVED` when the signals disagree
   instead of guessing a payer.
6. **A pool monitor with burn-rate analysis.** Polls ChallengeSponsor and
   SponsorRegistry over time, records locked balance, gas-price cap,
   pending exit, and per-account budgets, and warns on low pool, paused
   sponsor, pending exit, or a burn rate that exhausts a budget.
7. **A concurrency probe with an honest adaptation.** No dedicated
   last-1-slot micro-pool sponsor was provided (`PHAROS_RACE_POOL_SPONSOR`
   is empty in the kit config), so a last-1-slot race cannot be run
   honestly. The probe pre-signs two envelopes offline, fires them
   concurrently, reconstructs in-block order from receipts, and labels the
   adaptation in its output instead of claiming a race that did not happen.
8. **Machine-readable output and exit codes** so a reviewer can run it in
   CI: `--json` everywhere, exit 0 pass, 1 preflight fail/blocked, 2 usage,
   3 RPC failure.
9. **Unit tests for every rule, including the UNKNOWN case**, and a
   secret scan that fails on key-shaped values and mnemonics.

## Decisions taken while building

- **TypeScript, ethers 6.17.0 only.** Same dependency as the kit, so a
  reviewer needs nothing new. No framework, no database, no server.
- **Re-implemented the encoder in TypeScript** rather than importing the
  kit `.mjs` files, because the kit is JavaScript and this repo is
  TypeScript, and because the encoder is the one piece a reviewer must be
  able to read in one place. The layout is byte-for-byte the kit layout,
  verified by the kit selfcheck semantics and by the round-trip and
  sender-recovery unit tests, and by live sends on Atlantic.
- **Chain ID pinned to 688689** in the signer. A wrong chainId throws
  before signing.
- **B control sent once and reused.** `verify` saves the clean B control
  in `evidence/b-control.json` and reuses it on later runs. The kit does
  the same in its kata; this tool does it in the verifier itself.
- **Forced broadcasts are explicit and logged.** Verification needs to
  prove on-chain that a transaction the preflight blocks is really
  declined. Those sends use `--force` inside the verifier, and the result
  records both the preflight decision and the on-chain outcome, so the
  prediction and the proof sit side by side.
- **No token symbol asserted in the README.** The guide says PROS, the
  explorer funding read says PHRS. CLI output labels amounts PROS because
  that is the guide label; the README states the conflict.
- **Track 2, not Track 1 or 3.** Track 1 needs about 400 locked at a
  20 gwei cap and a funding email with an unknown review timeline.
  Track 3 needs an allowlist email (batches about every 12 hours) and a
  wallet that signs the non-standard `0x53` type. Track 2 has no external
  gate and directly answers the challenge question: how a developer avoids
  burning sponsor quota on a transaction that was going to fail.

## What was deliberately not built

- No Track 1 policy contract (funding gate, see above).
- No Track 3 app (allowlist gate and wallet signing risk, see above).
- No relayer and no key custody. The tool signs locally with keys from
  `.env` only.
- No mainnet code path. The signer rejects any chain other than 688689.
