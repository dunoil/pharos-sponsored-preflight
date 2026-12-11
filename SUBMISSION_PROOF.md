# SUBMISSION_PROOF.md (draft)

Track 2, Preflight Guard, Diagnostics, or Pool Monitor.
Build Gasless on Pharos, Atlantic testnet, chain 688689.
Builder: Duan, solo, GitHub @dunoil.
Status: submitted 11 Dec 2026 at 14:26 WITA, confirmation "Jawaban Anda telah direkam.", no receipt number from Google Forms. Public repo: https://github.com/dunoil/pharos-sponsored-preflight, commit 82d387cdf15edab15b0b030b743f2befad9a52e4, branch main.

## Deliverable

`pharos-sponsored-preflight`: a TypeScript CLI plus SDK that decides, before
signing, whether a native sponsored type `0x53` transaction will be
declined, why, and how much quota it would have burned. Ten preflight
rules (P01-P10), gas sizing that protects quota, quota burn forecasting,
three-signal fee attribution, a pool monitor, a warmup runner, and
Section 5A/5B/5C verification runners. See `README.md` and
`docs/DECISIONS.md` for what is new versus the starter kit.

## Control transaction (B)

One successful control transaction from assigned Account B. It does not
count as a boundary.

- Hash: 0x70e26feec07f09f21c91cbf3351b01ea0507204e9a798d4fceeae1ea947d1327
- Explorer: https://atlantic.pharosscan.xyz/tx/0x70e26feec07f09f21c91cbf3351b01ea0507204e9a798d4fceeae1ea947d1327
- Block: 34384962, status 0x1, type 0x53
- Sender: B 0xC05D29fCBFf82D090b972BaAcFB7937aD6251141
- Payer: ChallengeSponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B
- Target: ReferenceApp 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983, run(1)
- Gas used 34266, actual fee 0.000034266 paid by the sponsor
- Sender balance delta 0, quota spent 0.00053477
- B quota before 0.00946523, after 0.00893046
- Saved in `evidence/b-control.json`, reused by later runs, never re-sent

## Boundary 1 (on-chain): identity and call isolation

A transaction that claims to be another sender is declined, and a
transaction that tampers with the call value is declined. Both declines
charge the sender, spend no quota, and leave A budget intact.

- C spoofs A in payerData:
  0xd64fc1bd0c6b1ea81ab9c6b7ab4a551760ba45f295f0d060310623fe138fb40e,
  block 34384917, included 0x0, SPONSOR_DECLINED_AT_EXECUTION.
  Preflight decision before signing: BLOCK_P05.
  Explorer: https://atlantic.pharosscan.xyz/tx/0xd64fc1bd0c6b1ea81ab9c6b7ab4a551760ba45f295f0d060310623fe138fb40e
- A tampers, value 1 wei:
  0xb9deef2db388d1c04df42c5e1fc8b987760a8d12a249dc07e7a4203c69907eb1,
  block 34384933, included 0x0, SPONSOR_DECLINED_AT_EXECUTION.
  Preflight decision before signing: BLOCK_P04.
  Explorer: https://atlantic.pharosscan.xyz/tx/0xb9deef2db388d1c04df42c5e1fc8b987760a8d12a249dc07e7a4203c69907eb1
- A budget 0.0185 before and after both declines: intact.
- Full JSON: `evidence/2026-12-11T05-05-51-738Z-boundary-5a.json`

## Boundary 2 (on-chain): approved revert still burns quota, direct willPay does not

A sponsored call the sponsor approves but whose target reverts still
spends quota and still charges the payer, while a direct self-paid call to
`willPay` charges only the sender and touches no budget.

- A approved run(0) revert:
  0x4a435f6f3fffebf99d9da96b38d743659ef5766d20c79875d2bcdc3f932e92b9,
  block 34385012, included 0x0, SPONSORED_EXECUTION_REVERTED.
  Preflight decision before signing: BLOCK_P07 (predicted revert).
  QuotaReserved log present, A quota 0.017 to 0.0155, spent exactly the
  0.0015 reservation, sender balance delta 0.
  Explorer: https://atlantic.pharosscan.xyz/tx/0x4a435f6f3fffebf99d9da96b38d743659ef5766d20c79875d2bcdc3f932e92b9
- A direct self-paid willPay (type 0x02):
  0x376359b4288a0a794c9c6e2e4111f2c7344f08302591d6de9a3426f120b19e34,
  block 34385021, SELF_PAID_STANDARD_TX, sender A paid 0.00002995,
  A quota unchanged.
  Explorer: https://atlantic.pharosscan.xyz/tx/0x376359b4288a0a794c9c6e2e4111f2c7344f08302591d6de9a3426f120b19e34
- B budget independent of A: 0.00946523 before and after the A steps.
- Full JSON: `evidence/2026-12-11T05-06-52-524Z-boundary-5b.json`

## Boundary 3 (on-chain, bonus): parallel execution

Two pre-signed sponsored run(1) calls, one from A and one from B, fired
concurrently, were both approved in the same block 34385230 (B index 0, A
index 1). Per-sender quota slots did not serialise the pair.

- A: 0xcdac1a591653f2b85770ce2df4f0194495e771a239c391b9bd551b2db04742ff
- B: 0x17431ecb0fd336cb546cffb888a9ac61179b1000aecb4e86e8eb82dda85e3550
- Full JSON: `evidence/2026-12-11T05-11-00-263Z-concurrency-5c.json`
- Adaptation, stated plainly: no dedicated last-1-slot micro-pool sponsor
  was provided (`PHAROS_RACE_POOL_SPONSOR` empty in the kit config), so
  this is a parallel-execution probe, not a last-1-slot race.

## Reproduction

```bash
git clone <public repo URL>
cd pharos-sponsored-preflight
npm ci
cp .env.example .env        # fill in PHAROS_RPC_URL and PRIVATE_KEY_A/B/C
npm run build
npm run test:unit           # 26 unit tests, no network access
node dist/src/cli.js check --from <B address> --to 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 --sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B
node dist/src/cli.js verify --suite 5a --broadcast
node dist/src/cli.js verify --suite 5b --broadcast
node dist/src/cli.js concurrency --broadcast
```

A reviewer with fresh A/B/C accounts can reproduce the two boundaries and
the B control from the README alone. The B control in this proof is saved
in `evidence/b-control.json` and is reused, not re-sent.

## Quotas used

A: 0.02 to 0.01496523 (spent 0.00503477: three run(0) reverts at 0.0015,
one concurrency run(1) at 0.00053477). B: 0.01 to 0.00839569 (spent
0.00160431: three run(1) controls at 0.00053477). C: 0, unchanged.

## Open findings (not hidden)

1. FaucetSponsor decline not reproduced: neither this tool nor the kit own
   warmup could get FaucetSponsor to decline an over-allowance gas limit.
   The faucet reserves at the 1 gwei effective price, not at maxFeePerGas,
   so a 1.5M gas limit reserves only 0.0015, inside the 0.01 daily
   allowance. Its willPay preview returns true for the same context.
   See `docs/EVIDENCE.md`, Warmup.
2. Token naming unresolved: the Step 2 guide and kit call the native token
   PROS; the explorer funding read shows PHRS. No symbol is asserted in
   the README.
3. Email discrepancy (for the parent agent to confirm before any email):
   the Step 2 guide says requests go to code@pharos.xyz, while the 9 Dec
   Builders Harbor announcement says builders@pharosnetwork.xyz. Track 2
   needs no email, so no email was sent.
4. Cohort quota scare, 10 Dec: participant James (cohort_109) reported A/B
   quota 0, granted false. Verified 11 Dec 13:09 WITA: the address he
   quoted has a bad EIP-55 checksum and holds no code at all; his reading
   came from querying an empty address. Our A/B/C on the guide sponsor
   are live (A 0.0155, B 0.00893046, C 0, all granted as announced).

## No private keys

This repository contains zero private keys and zero `.env` files.
`npm run secret-scan` fails on key-shaped values and mnemonics.
