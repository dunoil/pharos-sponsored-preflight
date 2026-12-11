# Evidence

All transactions are on Pharos Atlantic testnet, chain 688689, explorer
https://atlantic.pharosscan.xyz/tx/0x... . Every hash below was read from
a live receipt. No hash is fabricated. Files in `evidence/` hold the full
JSON for each run, with before/after balances and quotas at stated block
heights.

## Quotas

| Wallet | Start (11 Dec, kit preflight) | End (11 Dec, monitor 05:11 WITA) | Spent |
|---|---|---|---|
| A 0x62dD96f93A398D608417D6EE9690fc292Ca27757 | 0.02 | 0.01496523 | 0.00503477 |
| B 0xC05D29fCBFf82D090b972BaAcFB7937aD6251141 | 0.01 | 0.00839569 | 0.00160431 |
| C 0xEfb7BCf1e49C30e2063e765E756b3Babb68772a8 | 0 | 0 | 0 |

A spent: 3 x run(0) revert at 0.0015 each (kit kata 02, our 5B first run,
our 5B rerun) = 0.0045, plus 1 x run(1) at 0.00053477 (concurrency racer
A). Total 0.00503477. Correct.
B spent: kit kata 01 control 0.00053477, our verify 5A control 0.00053477,
concurrency racer B 0.00053477. Total 0.00160431. Correct.

## B control (one successful control transaction, sent once and reused)

Our tool B control, saved in `evidence/b-control.json`:

- Hash: 0x70e26feec07f09f21c91cbf3351b01ea0507204e9a798d4fceeae1ea947d1327
- Block: 34384962, status 0x1, type 0x53
- Sender B, payer ChallengeSponsor, target ReferenceApp run(1)
- Gas used 34266, actual fee 0.000034266 paid by the sponsor
- Sender balance delta 0, quota spent 0.00053477 (gasLimit 53477 x 10 gwei)
- B quota before 0.00946523, after 0.00893046

Kit reference B control (same call, kit kata 01):

- Hash: 0x6aae255bc5d0f751743c291cdc41ec460948ebf04c7da82487c9ee043486bdc4
- Block: 34384837, status 0x1, gas used 34266, sender delta 0
- B quota before 0.01, after 0.00946523

## Boundary 5A: identity and call isolation

Kit kata 01, all passed, evidence in the kit run
(`/tmp/pharos-kit/evidence/challenge-01-isolation.json`):

| Case | Hash | Block | Result |
|---|---|---|---|
| C spoofs A in payerData | 0x5d6ac52ce12e5547717787dbe5402a820d2540de54a08f613af17f089179db01 | 34384813 | Included 0x0, SPONSOR_DECLINED, sender C paid 0.00002912 |
| A tampers, value 1 wei | 0xf05428e79b80a3b5a6b5f18d4b90d4e3c15a1020f6965e356474d6f6100bec4c | 34384826 | Included 0x0, SPONSOR_DECLINED, sender A paid 0.000027399 |
| B control | 0x6aae255bc5d0f751743c291cdc41ec460948ebf04c7da82487c9ee043486bdc4 | 34384837 | Success, sponsor paid, sender delta 0 |

Our tool verify 5A, all passed,
`evidence/2026-12-11T05-05-51-738Z-boundary-5a.json`:

| Case | Hash | Block | Preflight | Result |
|---|---|---|---|---|
| C spoofs A in payerData | 0xd64fc1bd0c6b1ea81ab9c6b7ab4a551760ba45f295f0d060310623fe138fb40e | 34384917 | BLOCK_P05 | Included 0x0, SPONSOR_DECLINED |
| A tampers, value 1 wei | 0xb9deef2db388d1c04df42c5e1fc8b987760a8d12a249dc07e7a4203c69907eb1 | 34384933 | BLOCK_P04 | Included 0x0, SPONSOR_DECLINED |
| B control | 0x70e26feec07f09f21c91cbf3351b01ea0507204e9a798d4fceeae1ea947d1327 | 34384962 | APPROVE | Success, sponsor paid |
| A budget intact | 0.0185 before and after 5A | | | |

Two further preflight-only boundaries (no broadcast, no quota spent):
wrong target (TargetedSponsor address as target) blocked by P02, and gas
limit 300001 blocked by P03.

## Boundary 5B: revert and ledger forensics

Kit kata 02, all passed,
`/tmp/pharos-kit/evidence/challenge-02-ledger-forensics.json`:

| Case | Hash | Block | Result |
|---|---|---|---|
| A approved run(0) revert | 0x0bcfb774c0131f1cde6cee31e159f40ddc6d10b974c9a43e7dbb74ecbbf260a5 | 34384869 | Included 0x0, SPONSORED_EXECUTION_REVERTED, payer paid, sender delta 0, A quota 0.02 to 0.0185 (spent 0.0015) |
| A direct self-paid willPay (0x02) | 0xc9d6b52894873ec0373cb089bd98dbddecdc94623f215a842a3d133c7d72daff | 34384880 | Success, SELF_PAID_STANDARD_TX, sender A paid 0.00002995, A quota unchanged 0.0185 |
| B budget independence | B 0.00946523 before and after the A steps | | |

Our tool verify 5B (rerun with fixed verdict checks), all passed,
`evidence/2026-12-11T05-06-52-524Z-boundary-5b.json`:

| Case | Hash | Block | Preflight | Result |
|---|---|---|---|---|
| A approved run(0) revert | 0x4a435f6f3fffebf99d9da96b38d743659ef5766d20c79875d2bcdc3f932e92b9 | 34385012 | BLOCK_P07 | Included 0x0, SPONSORED_EXECUTION_REVERTED, payer paid, sender delta 0, A quota 0.017 to 0.0155 (spent exactly the 0.0015 reservation) |
| A direct self-paid willPay (0x02) | 0x376359b4288a0a794c9c6e2e4111f2c7344f08302591d6de9a3426f120b19e34 | 34385021 | n/a | Success, SELF_PAID_STANDARD_TX, sender A paid 0.00002995, A quota unchanged |
| B control intact | 0x70e26feec07f09f21c91cbf3351b01ea0507204e9a798d4fceeae1ea947d1327 rechecked | | | Success, B quota independent of A |

First 5B run (before the verdict-check fix) also produced a valid A run(0)
revert, 0x9755726d5036b141a6af0bb027bbdac3e4f1f24476d24defe152dc9ffff0c887,
block 34384975, and a direct willPay,
0x131c2d222a0d6ea265dda4d506091159ca5ce672caa520cef4811e42b1c04cf9, block
34384984. Both are real and are kept in
`evidence/2026-12-11T05-06-12-419Z-boundary-5b.json`.

## Boundary 5C: concurrency probe (adapted)

No dedicated last-1-slot micro-pool sponsor was provided
(`PHAROS_RACE_POOL_SPONSOR` empty in the kit config), so a last-1-slot race
cannot be run honestly. The probe pre-signs two run(1) envelopes offline,
fires them concurrently, and reconstructs in-block order from receipts.
Evidence `evidence/2026-12-11T05-11-00-263Z-concurrency-5c.json`:

| Racer | Hash | Block | Index | Result |
|---|---|---|---|---|
| B | 0x17431ecb0fd336cb546cffb888a9ac61179b1000aecb4e86e8eb82dda85e3550 | 34385230 | 0 | Success, sponsor paid, sender delta 0 |
| A | 0xcdac1a591653f2b85770ce2df4f0194495e771a239c391b9bd551b2db04742ff | 34385230 | 1 | Success, sponsor paid, sender delta 0 |

Both approved in the same block: per-sender quota slots did not serialise
the pair. Gas limit sized to 53477 per racer (reserve 0.00053477 each).

## Warmup (Step 1, FaucetSponsor)

Evidence `evidence/2026-12-11T05-07-19-298Z-warmup.json` and
`evidence/2026-12-11T05-08-44-245Z-warmup.json`:

| Case | Hash | Block | Result |
|---|---|---|---|
| Valid run(1) via faucet, A | 0x9cf628097fa6d1ab154c73dd4e4a07444ab30ad3b86f966203b2cefc7c2aca18 | 34385036 | Success, sponsor paid, sender delta 0 |
| Valid run(1) via faucet, A | 0x2312b5f995ca8ec416df85a3eb3ec48d82604d63f600d2f055bbfad3eae16f75 | 34385107 | Success, sponsor paid, sender delta 0 |
| Value tamper via faucet, A | 0xa9c3893318aec29affa3d3f52a140b58f4acd238b5c377ad61cfaf4956db6c35 | 34385046 | Included 0x0, but the faucet APPROVED and the target reverted (run() is non-payable, value 1 wei). The faucet paid the revert gas; A balance unchanged. P04 is ChallengeSponsor-specific, not a universal rule. |
| Over-allowance gas limit (1.5M gas) via faucet, A | 0xf836d4e2dbc1b22e4f9275e2d87be6b949f1d82b379ce3ed16d56d417abae4c7 | 34385118 | Included 0x1, sponsor approved. The faucet reserves at the 1 gwei effective price, not at maxFeePerGas, so 1.5M gas reserves only 0.0015, inside the 0.01 daily allowance. Preflight P08 (reserve at 10 gwei maxFee) predicted BLOCK, the chain disagreed. Note: this probe calls the FaucetSponsor directly (its data is the `currentPeriod()` selector), not a sponsored ReferenceApp call; it tests the faucet allowance against an oversized PaymentContext gas limit, not a gasless app call. |

The kit own warmup (`/tmp/pharos-kit/reports/2026-12-11T05-09-34-551Z-warmup.json`)
reproduced the same result and ended with "Sponsor decline unconfirmed":
its over-quota step was also approved, with the faucet log showing
upfrontReserved 0.0015 and remainingAllowance 0.00663185. A faucet decline
was therefore NOT reproduced by this tool or by the kit. This is recorded
as an open finding, not hidden. The ChallengeSponsor declines in 5A are
the proved rejection evidence for this entry.

## Cohort quota check, 11 Dec 2026 13:09 WITA

A participant (James, cohort_109) reported on 10 Dec 14:19 that his A and
B showed quota 0 and granted=false, with no organiser answer. He quoted
sponsor address 0xfa219F5d6b6c7e3ebF0B97b8A7c09A9c0E09F4D0.

Verified live, read-only, 11 Dec 2026 about 13:09 WITA:

- The address James quoted has a bad EIP-55 checksum. The correct checksum
  of those bytes is 0xFa219f5D6B6C7e3ebf0B97B8a7c09a9c0E09f4d0. His casing is
  a transcription error.
- At those bytes there is NO code and balance 0. It is not a contract, not
  a different deployment. His quota-0 reading comes from querying an empty
  address, not from the guide sponsor.
- Our A/B/C on the guide ChallengeSponsor
  0xfa219F1493D5ee63cEbC266327E40F0A299D431B at block 34385199: A
  0.0155 granted true, B 0.00893046 granted true, C 0 granted false.
  Paused false, allowedTarget ReferenceApp, allowedSelector 0xa444f5e9,
  maxGasLimitPerTx 300000, owner 0x281bB93bCC7D529d792aC557F4FE3f36813F2dD7.
  The announced quotas are live for our cohort.

## Dry-run preflight (no broadcast)

- B run(1): APPROVE, all ten rules PASS, gas limit 53477, reserve
  0.00053477, checkPayment Approved.
- C spoof (payerData names A): BLOCK_P05.
- A tamper value 1 wei: BLOCK_P04.
- A run(0): BLOCK_P07, predicted revert (ZeroInput, 0xaf458c07).
- Faucet over-allowance 15M gas limit: BLOCK_P08, but willPay preview
  returned true (see warmup finding above).

## Unit tests

26 unit tests, all passing, no network access: `npm run test:unit`.
Secret scan passing: `npm run secret-scan` (35 files, no key-shaped
values; 6 doc warnings, all kit kata transaction hashes cited in this
file and verified live on-chain, none of them in evidence/).
