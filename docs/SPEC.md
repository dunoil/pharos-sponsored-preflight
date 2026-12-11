# Specification

Sources: Step 2 guide (gist by code-tsao, read 11 Dec 2026), starter kit
release v0.20.0 commit 9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d, and
`skills/pharos-sponsored-tx/SKILL.md` (Atlantic v0.19.0). Every protocol
fact below is taken from those sources. Nothing is guessed. Where the
sources conflict, the conflict is stated, not resolved by guessing.

## Network

- Pharos Atlantic testnet, v0.19.0, chain ID 688689.
- Public RPC: https://atlantic.dplabs-internal.com (500 requests per 5 min,
  max 64 pending transactions per sender). The guide advises configuring a
  free ZAN or Alchemy endpoint first; the public RPC returned HTTP 403 from
  this VM on 8 Dec and timed out on 9 Dec, but worked for ethers calls on
  11 Dec.
- Explorer: https://atlantic.pharosscan.xyz
- Live gas price at read time: 10 gwei.

## Contracts

| Contract | Address |
|---|---|
| SponsorRegistry | 0x6971878d08a820dcd2ac83a879752788ade4f6c5 |
| FaucetSponsor (Step 1 warmup) | 0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356 |
| ChallengeSponsor (Step 2 quota exercises) | 0xfa219F1493D5ee63cEbC266327E40F0A299D431B |
| ReferenceApp | 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 |
| TargetedSponsor (own app, once allowlisted) | 0x78e4F60a08118F57b63f063bAC296cC38a4adA66 |

- ReferenceApp: `run(uint256 input)` returns input for input greater than 0,
  reverts with `ZeroInput()` for input 0. Selector `run(uint256)` =
  `0xa444f5e9`. `ping()` returns true.
- ChallengeSponsor: exactly one call, to `allowedTarget` (ReferenceApp),
  with `allowedSelector` (`0xa444f5e9`), zero value, `gasLimit` at most
  `maxGasLimitPerTx` (300000). Per-sender budget. Approval reserves
  `gasLimit x maxFeePerGas`. `checkPayment(PaymentContext)` returns a
  Decision enum with 11 outcomes; index 0 (Approved) is the only approval.
  Vault locked about 410, vault max gas price 20 gwei, paused false.
- FaucetSponsor: any activated wallet, small daily allowance (0.01 at the
  11 Dec read), window 86400 seconds.

## Accounts

| Wallet | Address | ChallengeSponsor budget | Use |
|---|---|---|---|
| A | 0x62dD96f93A398D608417D6EE9690fc292Ca27757 | 0.02 | Experiments, tampering, reverts |
| B | 0xC05D29fCBFf82D090b972BaAcFB7937aD6251141 | 0.01 | Clean success control, sent once and reused |
| C | 0xEfb7BCf1e49C30e2063e765E756b3Babb68772a8 | 0 | Rejection checks |

Each wallet was funded with 0.02 on 9 Dec 2026 at 18:34 WITA from
0x014de0228fbc3373add6c0d1c195a0e22495f4d5, then each sent one 0-value self
transaction at nonce 0 around 18:38 WITA. At the 11 Dec kit preflight read,
each balance was 0.019979 and each nonce was 1.

## Type 0x53 sponsored transaction

Envelope: `0x53 || rlp([chain_id, nonce, max_priority_fee_per_gas,
max_fee_per_gas, gas_limit, to, value, data, access_list, payer,
payer_data, y_parity, r, s])`.

Sender digest: `keccak256(0x53 || rlp([chain_id, nonce,
max_priority_fee_per_gas, max_fee_per_gas, gas_limit, to, value, data,
access_list, payer, payer_data]))`.

EOA payer digest: `keccak256(0x53 || 0x00 || rlp([chain_id, sender, nonce,
max_priority_fee_per_gas, max_fee_per_gas, gas_limit, to, value, data]))`.
The `0x00` is a domain separator.

Encoding pitfalls (from the skill): encode envelope `r` and `s` as minimal
RLP integers with leading zero bytes stripped (about 1 in 128 transactions
is otherwise rejected with `TX_DECODE_FAILED`); the 65-byte EOA
`payer_data` is fixed-length and keeps its zeros; `y_parity` is 0 or 1, not
27 or 28; for contract creation `to` is the empty string `0x`.

## willPay and PaymentContext

Selector `0x1e0cf379`. Signature:
`willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))`.

PaymentContext, 8 fields in order: chainId (uint256), sender (address),
nonce (uint64), gasLimit (uint64), maxFeePerGas (uint256),
effectivePriorityFeePerGas (uint256), calls (Call[] of (address to, uint256
value, bytes data)), payerData (bytes).

Rules: `msg.sender` is the real sender during sponsorship and must equal
`ctx.sender`; `msg.value` is always 0; return canonical 32-byte `true`
(31 zero bytes followed by `0x01`); decline by returning `false`, not by
reverting; `willPay` gas comes from the transaction, within the per-frame
limit of at most 20,000,000; `willPay` writes persist only when it returns
canonical `true`.

## Quota accounting and the revert rule

`willPay` runs before the target call. If it returns true and the target
later reverts (status `0x0`), quota still decrements and the payer still
pays `gasUsed x effectiveGasPrice`. A false return, revert, or out-of-gas
inside `willPay` rolls back everything `willPay` wrote. A sponsor decline
does not drop the transaction: a well-formed sponsored transaction is
included with status `0x0`, consumes the sender nonce, and charges the
sender for the gas used up to the decline.

Quota arithmetic at 10 gwei (guide and runbook): a successful `run(1)`
reserves about 0.000535; a `run(0)` probe about 0.0015. So A at 0.02 covers
about 37 successful `run(1)` calls or about 13 `run(0)` probes; B at 0.01
covers about 18 successful `run(1)` calls.

## SponsorRegistry and the water level

Functions: `lock()`, `lockFor(address)`, `setMaxGasPrice(uint256)`,
`withdraw(uint256)`, `claim()`, `lockedBalanceOf(address)`,
`maxGasPriceOf(address)`, `withdrawalOf(address)`, `getWithdrawDelayBlocks()`.

Water level = max transactions per block x max gas limit per transaction x
payer maxGasPrice. At 10 gwei a cap needs about 200 locked; at 20 gwei
about 400. Exit is all or nothing: `withdraw(amount)` requires the entire
locked balance; after `getWithdrawDelayBlocks()` blocks (256 on Atlantic,
about 6 minutes) call `claim()`; while an exit is pending the payer
sponsors nothing new.

Note on this tool: P09 does not compute the water level, because the
chain's max-transactions-per-block parameter is unpublished (the kit
skill says to ask the chain team for the exact block parameters). P09
checks that the locked balance is non-zero, no exit is pending, and the
fee cap covers the transaction, and says so in its message. The
`checkPayment` preview in P10 is the admission test that would catch a
below-water-level sponsor for the exact transaction being sent.

Pre-inclusion rejection codes: `TX_SPONSOR_BELOW_WATER_LEVEL` (159),
`TX_SPONSOR_GASPRICE_TOO_HIGH` (160), `TX_SPONSOR_WITHDRAW_PENDING` (161),
`TX_GAS_PAYER_AUTH_NULL` (104), `TX_DECODE_FAILED`, `TX_TYPE_NOT_SUPPORT`.

## Parallelism

Atlantic schedules transactions in parallel and detects conflicts by
contract address and storage slot. Every slot `willPay` writes joins the
transaction write set. A shared global slot serialises every transaction
through that payer. ChallengeSponsor writes only the sender own
`remainingBudgetWei` slot. A declined call still leaves its slots in the
write set even though the writes roll back.

## Submission rules (Step 2 guide)

- Build one reusable deliverable (Track 1, 2, or 3).
- Show two boundaries relevant to the work. At least one needs on-chain
  evidence (transaction receipt, or sponsor `remainingBudgetWei` read at
  stated block heights before and after). The other can be a reproducible
  preflight decision with inputs, decision, and reason.
- Include one successful control transaction from B. It does not count as
  a boundary.
- Submit source, `SUBMISSION_PROOF.md`, and evidence files. No private keys.
- An unchanged copy of the kit reference contracts is an example, not a
  submission.
- Earlier submissions count as warmup or track work, but boundaries must be
  re-proved against ChallengeSponsor or your own funded sponsor.
- Deadlines (WITA): email requests close Wed 16 Dec 2026 23:59; last
  allowlist batch and funding decisions Thu 17 Dec; last quota top-ups Fri
  18 Dec; submissions close Sat 19 Dec 2026 23:59 (15:59 UTC); winners
  announced around Sat 26 Dec 2026.
- Prize: 1,500 for the best five submissions, split 500/400/300/200/100.
  No payout method, KYC step, or payout timeline is named in the guide,
  kit, or Notion brief.

## Submission form fields (confirmed 11 Dec 2026)

The submission form requires: Assigned Account B public address, track
choice, public GitHub repo URL and commit hash, a 2 to 3 sentence
description, on-chain proof with the B control transaction hash plus at
least 2 boundaries or a SUBMISSION_PROOF.md link, and two checkboxes:
the repo contains zero private keys or `.env` files, and Pharos may merge
accepted code into PharosNetwork/examples with credit.

## Email discrepancy, flagged

The Step 2 guide says email requests to code@pharos.xyz. The 9 Dec
Builders Harbor announcement says builders@pharosnetwork.xyz. The two
addresses conflict and have not been reconciled. Track 2 needs no email,
so no email was sent. Confirm the correct address before any email.

## Cohort quota check, 11 Dec 2026 13:09 WITA

Participant James (cohort_109) reported on 10 Dec 14:19 that his A and B
showed quota 0 and granted=false, with no organiser answer. He quoted
sponsor address 0xfa219F5d6b6c7e3ebF0B97b8A7c09A9c0E09F4D0.

Verified live, read-only: that address has a bad EIP-55 checksum (the
correct checksum of those bytes is
0xFa219f5D6B6C7e3ebf0B97B8a7c09a9c0E09f4d0) and holds no code and balance 0.
It is not a contract and not a different deployment; his quota-0 reading
came from querying an empty address. Our A/B/C on the guide
ChallengeSponsor at block 34385199: A 0.0155 granted true, B 0.00893046
granted true, C 0 granted false, paused false. The announced quotas are
live for our cohort.

## FaucetSponsor finding, 11 Dec 2026

FaucetSponsor does not decline an over-allowance gas limit the way the
guide and kit describe. Both this tool and the kit own warmup predicted a
decline for a 1.5M gas limit (reserve 0.015 at 10 gwei maxFee, above the
0.01 daily allowance), but the faucet approved in preview and on-chain
(status 0x1). Its own log shows it reserved 0.0015, which is 1.5M gas at
the 1 gwei effective price, inside the allowance. A faucet decline was not
reproduced. The ChallengeSponsor declines in Section 5A are the proved
rejection evidence for this entry. A value tamper is also not a faucet
rejection: the faucet does not check value, so it approves and the target
reverts on the non-payable run() instead, with the faucet paying the
revert gas (proved at 0xa9c3893318aec29affa3d3f52a140b58f4acd238b5c377ad61cfaf4956db6c35).

## Conflicts, stated not resolved

- Token name: guide and kit say PROS; Notion brief (v18.0) and the
  explorer funding read say PHRS. The guide is Atlantic v0.19.0, the
  Notion brief v18.0.
- Prize: a Telegram pinned post calls the same challenge a HackQuest
  hackathon with a $5,000 prize pool and a 26 Dec 2026 deadline. The Step 2
  guide (1,500, split above, close 19 Dec) is treated as authoritative for
  this entry; the $5,000 figure is not used.
- Deadline: Notion shows campaign 07/12/26 to 17/12/26. The Step 2 guide
  close of 19 Dec 2026 23:59 WITA is treated as authoritative.
- No published judging weights, named judges, or rubric were found. The
  Notion brief gives qualitative criteria only: practical engineering
  value, boundary verification, reproducibility.
