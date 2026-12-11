# pharos-sponsored-preflight

Preflight Guard, diagnostics, fee attribution, and pool monitor for native
sponsored type `0x53` transactions on Pharos Atlantic testnet (chain 688689).

Built for the **Build Gasless on Pharos** developer challenge, Track 2
(Preflight Guard, Diagnostics, or Pool Monitor). It answers one question
before a sponsored transaction is signed: **will this transaction be
declined, and if so, why, and how much quota would it have burned?**

## What it is not

- It is not a copy of the starter kit. The kit (`code-tsao/pharos-sponsored-tx-challenge-starter-kit`, Apache-2.0) already provides the `0x53` encoder, `lab preflight`, the two kata scripts, and `proof-pack`. This tool builds on the kit library and adds the decision engine, quota burn forecasting, and three-signal fee attribution described below. See `docs/DECISIONS.md` for the exact split between kit and new work.
- It is not a wallet and it does not hold funds. It signs with keys from a local `.env` that is never committed.

## Token naming, unresolved

The Step 2 guide and the starter kit call the Atlantic native token PROS.
The on-chain funding of the A/B/C wallets, as shown on the explorer, is
denominated PHRS. The organisers have not confirmed which symbol is
correct for the challenge. Amounts in this README are therefore written
without a symbol where possible; CLI output labels amounts "PROS" because
that is the label used by the Step 2 guide and the kit. Do not treat that
label as a confirmed token symbol.

## Quick start

```bash
git clone <repo-url>
cd pharos-sponsored-preflight
npm ci
cp .env.example .env        # fill in PHAROS_RPC_URL and PRIVATE_KEY_A/B/C
npm run build
npm run test:unit           # 26 unit tests, no network access
```

## Usage

```bash
# Dry-run preflight only: ten rules, plain-language decision, no broadcast.
node dist/src/cli.js check \
  --from 0xC05D29fCBFf82D090b972BaAcFB7937aD6251141 \
  --to 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 \
  --sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B

# Send a sponsored transaction (broadcasts only when every rule passes).
node dist/src/cli.js send \
  --from 0xC05D29fCBFf82D090b972BaAcFB7937aD6251141 \
  --to 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 \
  --sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B \
  --account B --broadcast

# Explain a receipt: who paid the gas, and why.
node dist/src/cli.js explain 0x<txhash>

# Watch the sponsor pool and per-account budgets.
node dist/src/cli.js monitor --accounts A,B,C --interval 15 --duration 60

# Step 1 warmup through FaucetSponsor (valid tx + rejected tx).
node dist/src/cli.js warmup --account A --broadcast

# Boundary verification (Section 5A / 5B) with on-chain evidence.
node dist/src/cli.js verify --suite 5a --broadcast
node dist/src/cli.js verify --suite 5b --broadcast

# Parallel-execution probe (Section 5C, adapted; see docs).
node dist/src/cli.js concurrency --broadcast

# Chain probe: sponsor code, balances, recent 0x53 transactions.
node dist/src/cli.js probe --scan-blocks 50
```

Add `--json` to any command for machine-readable output. Exit codes: `0`
pass/success, `1` preflight fail or blocked, `2` usage/config error,
`3` RPC/network failure.

## The ten preflight rules

| Rule | Name | What it checks |
|---|---|---|
| P01 | Activation | Sender exists on-chain (nonce or balance above zero) |
| P02 | Allowlist | Target and selector match the sponsor allowlist (via `checkPayment`) |
| P03 | Gas cap | Gas limit is at or below the sponsor `maxGasLimitPerTx` |
| P04 | Value zero | Transaction value is 0 (ChallengeSponsor sponsors zero-value calls only) |
| P05 | Payer identity | `payerData` does not claim to be another sender (spoof) |
| P06 | Voucher | `payerData` matches what this sponsor expects (empty for ChallengeSponsor) |
| P07 | Dry run | `eth_call` with payer/payerData predicts the target will not revert |
| P08 | Quota | `remainingBudgetWei` covers `gasLimit x maxFeePerGas` |
| P09 | Sponsor funded | SponsorRegistry locked balance is non-zero, no pending exit, fee cap covers the transaction (the water level itself is not computed: its block parameter is unpublished; see `docs/SPEC.md`) |
| P10 | Sponsor preview | `checkPayment` (or `willPay` preview) approves this exact context |

A decision is `APPROVE`, `BLOCK_<rule>`, or `UNKNOWN`. `UNKNOWN` is never a
silent PASS: a send is blocked while any rule is UNKNOWN unless
`--allow-unknown` is passed, and the override is recorded in the result.
`--force` overrides FAIL rules and is also recorded; it is used only by the
verification runners to prove on-chain that a blocked transaction is
really declined.

## Gas sizing and quota burn forecast

Gas is sized from `eth_estimateGas` called with the payer and payerData so
the estimate includes `willPay`, plus a 20 percent buffer, capped at the
sponsor `maxGasLimitPerTx` and at `remainingBudgetWei / maxFeePerGas`.
Sponsors reserve `gasLimit x maxFeePerGas` upfront, so an oversized limit
burns quota even when the unused gas is refunded. The cap applies to the
auto-sized limit; an explicit `--gas-limit` is never capped by the sizer,
and is instead policed by P03 and P08, which block the send. `verify` reports, for
each account, how many successful `run(1)` calls and how many `run(0)`
probes the remaining budget still covers.

## Fee attribution

A receipt is explained from three independent signals, never from a shared
vault balance delta alone:

1. Receipt type `0x53`, status, and `gasUsed x effectiveGasPrice`.
2. Sender balance delta at the adjacent blocks.
3. ChallengeSponsor `QuotaReserved` log plus `remainingBudgetWei` before
   and after, at stated block heights.

That separates the three cases that look identical on a failed receipt:
sponsor declined (sender paid, no quota spent), sponsor approved and the
target reverted (payer paid, quota spent), and a direct self-paid `willPay`
call (sender paid, budget untouched). When the signals disagree, the
verdict is `SPONSORED_FEE_ATTRIBUTION_UNRESOLVED`, not a guessed payer.

## Evidence

Every live run writes timestamped JSON into `evidence/`. The B control is
saved once in `evidence/b-control.json` and reused, never re-sent.
`docs/EVIDENCE.md` lists every transaction hash, receipt, and before/after
balance with explorer links.

## Development

```bash
npm run build          # TypeScript -> dist/
npm run test:unit      # unit tests (offline)
npm run secret-scan    # fail on key-shaped values or mnemonics in the repo
npm run lint           # alias for secret-scan
```

## Safety

- Never commit `.env`. `npm run secret-scan` fails on 64-hex private keys,
  `PRIVATE_KEY_*` assignments, and 12+ word BIP39 runs.
- Keys are read only from `.env` in the working directory or the repo root.
- Chain ID is pinned to 688689 (Atlantic testnet). No mainnet, no real funds.
- Quota discipline: A is for experiments and reverts, B only for the clean
  control (sent once, reused), C for rejection checks.

## Attribution

- Starter kit: `code-tsao/pharos-sponsored-tx-challenge-starter-kit`
  (Apache-2.0), including `lib/sponsored_tx.js`, `lib/forensics.mjs`,
  `lib/gas_sizer.mjs`, `lib/sponsored_step.mjs`, and
  `skills/pharos-sponsored-tx/SKILL.md`. The `0x53` envelope, digests,
  `PaymentContext` layout, and `willPay` selector `0x1e0cf379` are taken
  from those sources, not guessed.
- ChallengeSponsor and ReferenceApp contracts: starter kit, Apache-2.0
  and MIT respectively.
- This tool: MIT, (c) 2026 Duan (@dunoil).

## Challenge

Build Gasless on Pharos, Track 2. Submissions close 19 Dec 2026, 23:59
WITA (15:59 UTC). Reward pool 1,500 PROS for the best five submissions
(500/400/300/200/100), per the Step 2 guide. Winners announced around
26 Dec 2026. See `docs/SPEC.md` for the full specification and
`SUBMISSION_PROOF.md` for the evidence summary.
