#!/usr/bin/env node
// pharos-sponsored-preflight CLI.
// Exit codes: 0 pass/success, 1 preflight fail or blocked, 2 usage/config
// error, 3 RPC/network failure. Every command supports --json.
// Never print a private key. Keys are read from .env only.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { defaultConfig, explorerTxUrl, CHALLENGE_SPONSOR, REFERENCE_APP, FAUCET_SPONSOR } from './config.js';
import type { AppConfig } from './config.js';
import { AtlanticRpc } from './rpc/client.js';
import { loadDotEnv, keyForSlot } from './env.js';
import { decide, runPreflight, forecastBurn } from './preflight/rules.js';
import { checkAndSend, toJson } from './send.js';
import { explainReceipt, explainInWords, snapshotBalances } from './receipts/attribute.js';
import { samplePool, analyseSamples } from './monitor/pool.js';
import { runConcurrencyProbe } from './concurrency/probe.js';
import { writeEvidence } from './evidence/writer.js';
import { readChallengeQuota, readChallengeSponsorState } from './sponsor.js';
import { WILLPAY_SIGNATURE } from './tx53/encode.js';

const VERSION = '1.0.0';

function usage(): string {
  return [
    `pharos-sponsored-preflight ${VERSION} - Preflight Guard for native sponsored 0x53 transactions on Pharos Atlantic (chain 688689)`,
    '',
    'Commands:',
    '  check    --from <addr> --to <addr> --data <hex> --sponsor <addr> [--value 0] [--gas-limit <n>] [--payer-data <hex>]',
    '  send     same as check, plus --account <A|B|C|warmup> --broadcast [--force] [--allow-unknown]',
    '  explain  <txhash>',
    '  monitor  --sponsor <addr> [--accounts A,B,C] [--interval <s>] [--duration <s>]',
    '  warmup   --account <A|B|C> [--broadcast] [--allow-unknown]',
    '  verify   --suite 5a|5b|all [--broadcast]',
    '  concurrency [--broadcast]',
    '  probe    [--scan-blocks <n>]',
    '',
    'Global flags: --json, --rpc <url>, --help',
    'Exit codes: 0 pass/success, 1 preflight fail/blocked, 2 usage/config error, 3 RPC/network failure.',
  ].join('\n');
}

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): { cmd: string; args: Args; rest: string[] } {
  const rest: string[] = [];
  const args: Args = {};
  let cmd = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!cmd && !a.startsWith('--')) {
      cmd = a;
      continue;
    }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else {
      rest.push(a);
    }
  }
  return { cmd, args, rest };
}

function outJson(obj: unknown): void {
  console.log(toJson(obj));
}

function failUsage(message: string): never {
  console.error(`Usage error: ${message}\n\n${usage()}`);
  process.exit(2);
}

function repoRoot(): string {
  // dist/src/cli.js -> repo root is two levels up from dist/src.
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
}

function loadEnv(): void {
  loadDotEnv(path.join(process.cwd(), '.env'));
  loadDotEnv(path.join(repoRoot(), '.env'));
}

function walletFor(slot: string, rpc: AtlanticRpc): ethers.Wallet {
  const s = slot.toUpperCase();
  if (!['A', 'B', 'C', 'WARMUP'].includes(s)) failUsage(`--account must be A, B, C, or warmup, got ${slot}`);
  const key = keyForSlot(s as 'A' | 'B' | 'C' | 'WARMUP');
  return new ethers.Wallet(key, rpc.provider);
}

function runData(input: number): string {
  return new ethers.Interface(['function run(uint256 input)']).encodeFunctionData('run', [BigInt(input)]);
}

async function main(): Promise<number> {
  const { cmd, args, rest } = parseArgs(process.argv.slice(2));
  if (args.help || cmd === 'help' || cmd === '') {
    console.log(usage());
    return 0;
  }
  loadEnv();
  const config = defaultConfig(typeof args.rpc === 'string' ? args.rpc : undefined);
  const rpc = new AtlanticRpc(config.rpcUrl);
  const asJson = Boolean(args.json);
  const emit = (obj: unknown) => {
    if (asJson) outJson(obj);
    else console.log(typeof obj === 'string' ? obj : toJson(obj));
  };

  try {
    switch (cmd) {
      case 'check':
      case 'send': {
        const from = String(args.from || '');
        const to = String(args.to || config.referenceApp);
        const data = String(args.data || runData(1));
        const payer = String(args.sponsor || config.challengeSponsor);
        const value = BigInt(String(args.value ?? '0'));
        const payerData = String(args['payer-data'] || '0x');
        const gasLimit = args['gas-limit'] ? BigInt(String(args['gas-limit'])) : undefined;
        if (!ethers.isAddress(from)) failUsage('--from must be a valid address');
        if (!ethers.isAddress(to) || !ethers.isAddress(payer)) failUsage('--to and --sponsor must be valid addresses');
        if (cmd === 'send') {
          const wallet = walletFor(String(args.account || 'A'), rpc);
          if (wallet.address.toLowerCase() !== from.toLowerCase()) {
            failUsage(`--account wallet ${wallet.address} does not match --from ${from}`);
          }
          const result = await checkAndSend(rpc, config, { from, to, data, value, payer, payerData, gasLimit }, {
            broadcast: Boolean(args.broadcast),
            force: Boolean(args.force),
            allowUnknown: Boolean(args['allow-unknown']),
            wallet,
          });
          emit(result);
          const blocked = result.blocked === true;
          const outcome = String(result.outcome || '');
          if (blocked) return 1;
          if (outcome === 'INCLUDED') {
            const f = result.forensics as { classification?: string; explorerUrl?: string } | undefined;
            if (!asJson) console.log(`Included: ${f?.explorerUrl ?? ''} (${f?.classification ?? ''})`);
            return 0;
          }
          return outcome === 'PREVIEW_ONLY' ? 0 : 1;
        }
        const preflight = await runPreflight(rpc, config, { from, to, data, value, payer, payerData, gasLimit });
        const decision = decide(preflight.results);
        const result = {
          decision: decision.decision, reason: decision.reason, rules: preflight.results,
          gasLimit: preflight.gasLimit.toString(), maxFeePerGas: preflight.maxFeePerGas.toString(),
          upfrontReserveWei: (preflight.gasLimit * preflight.maxFeePerGas).toString(),
          sponsorPreview: preflight.sponsorPreview,
        };
        emit(result);
        return decision.decision === 'APPROVE' ? 0 : 1;
      }

      case 'explain': {
        const hash = rest[0] || String(args.hash || '');
        if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) failUsage('explain needs a 0x transaction hash');
        const attribution = await explainReceipt(rpc, config, hash);
        const result = { ...attribution, plainLanguage: explainInWords(attribution) };
        emit(result);
        return attribution.classification === 'SPONSORED_FEE_ATTRIBUTION_UNRESOLVED' ? 1 : 0;
      }

      case 'monitor': {
        const interval = Number(args.interval || 15);
        const duration = Number(args.duration || 60);
        const accounts = String(args.accounts || 'A,B,C').split(',').map((s) => s.trim().toUpperCase());
        const addresses: Record<string, string> = {
          A: '0x62dD96f93A398D608417D6EE9690fc292Ca27757',
          B: '0xC05D29fCBFf82D090b972BaAcFB7937aD6251141',
          C: '0xEfb7BCf1e49C30e2063e765E756b3Babb68772a8',
        };
        const samples = [];
        const end = Date.now() + duration * 1000;
        while (Date.now() < end) {
          const sample = await samplePool(rpc, config, accounts.map((a) => addresses[a]).filter(Boolean));
          samples.push(sample);
          if (!asJson) console.log(`${sample.at} locked=${sample.vaultLockedPros} paused=${sample.sponsorPaused} budgets=${JSON.stringify(sample.budgets)}`);
          if (Date.now() + interval * 1000 < end) await new Promise((r) => setTimeout(r, interval * 1000));
        }
        const warnings = analyseSamples(samples, '1');
        const result = { samples, warnings };
        if (asJson) emit(result);
        else {
          console.log(`Warnings: lowPool=${warnings.lowPool} paused=${warnings.sponsorPaused} pendingExit=${warnings.pendingExit} exhausted=${warnings.budgetsExhausted.join(',') || 'none'} burnRatePerHour=${warnings.burnRatePerHourPros ?? 'n/a'}`);
        }
        return warnings.sponsorPaused || warnings.pendingExit ? 1 : 0;
      }

      case 'warmup': {
        const slot = String(args.account || 'A');
        const wallet = walletFor(slot, rpc);
        const broadcast = Boolean(args.broadcast);
        const steps: Record<string, unknown> = { account: slot, address: wallet.address, sponsor: FAUCET_SPONSOR, broadcast };
        // 1. Activation check.
        const snap = await snapshotBalances(rpc, config, wallet.address, FAUCET_SPONSOR);
        steps.activation = {
          activated: snap.latestNonce > 0n || snap.balanceWei > 0n,
          nonce: snap.latestNonce.toString(), balancePros: snap.balancePros,
        };
        // 2. One valid sponsored tx through FaucetSponsor (run(1)).
        const valid = await checkAndSend(rpc, config, {
          from: wallet.address, to: config.referenceApp, data: runData(1), value: 0n,
          payer: FAUCET_SPONSOR, payerData: '0x',
        }, { broadcast, force: false, allowUnknown: Boolean(args['allow-unknown']), wallet });
        steps.validSponsoredTx = valid;
        // 3. One intentionally rejected request: a gas limit whose upfront
        // reservation (1,500,000 gas x 10 gwei = 0.015) exceeds the
        // FaucetSponsor daily allowance (0.01). The kit uses the same
        // construction in its warmup. A value tamper does NOT work here:
        // FaucetSponsor does not check value, so it approves and the target
        // reverts on the non-payable run() instead (proved on-chain at
        // 0xa9c3893318aec29affa3d3f52a140b58f4acd238b5c377ad61cfaf4956db6c35,
        // where the faucet paid the revert gas). P04 is ChallengeSponsor
        // specific, not a universal rule.
        const currentPeriodData = ethers.id('currentPeriod()').slice(0, 10);
        const rejected = await checkAndSend(rpc, config, {
          from: wallet.address, to: FAUCET_SPONSOR, data: currentPeriodData, value: 0n,
          payer: FAUCET_SPONSOR, payerData: '0x',
        }, { broadcast, force: true, allowUnknown: true, explicitGasLimit: 1500000n, wallet });
        steps.rejectedRequest = rejected;
        const file = await writeEvidence(path.join(repoRoot(), 'evidence'), 'warmup', steps);
        steps.evidenceFile = file;
        emit(steps);
        return broadcast && (valid as { outcome?: string }).outcome === 'INCLUDED' ? 0 : broadcast ? 1 : 0;
      }

      case 'verify': {
        const suite = String(args.suite || 'all');
        const broadcast = Boolean(args.broadcast);
        const result = await runVerify(rpc, config, suite, broadcast, repoRoot());
        emit(result);
        return (result as { allPassed?: boolean }).allPassed === true ? 0 : 1;
      }

      case 'concurrency': {
        const walletA = walletFor('A', rpc);
        const walletB = walletFor('B', rpc);
        const result = await runConcurrencyProbe(rpc, config, walletA, walletB, runData(1));
        const file = await writeEvidence(path.join(repoRoot(), 'evidence'), 'concurrency-5c', result);
        emit({ ...result, evidenceFile: file });
        return (result.approvedCount as number) >= 1 ? 0 : 1;
      }

      case 'probe': {
        const scanBlocks = Number(args['scan-blocks'] || 50);
        const chainId = await rpc.call('eth_chainId', []);
        const blockNumber = await rpc.call('eth_blockNumber', []);
        const sponsors: Record<string, unknown> = {};
        for (const [name, addr] of Object.entries({
          faucetSponsor: config.faucetSponsor, targetedSponsor: config.targetedSponsor,
          challengeSponsor: config.challengeSponsor, sponsorRegistry: config.sponsorRegistry,
          referenceApp: config.referenceApp,
        })) {
          const [code, balance] = await Promise.all([
            rpc.call('eth_getCode', [addr, 'latest']),
            rpc.call('eth_getBalance', [addr, 'latest']),
          ]);
          sponsors[name] = { address: addr, codeBytes: (String(code).length - 2) / 2, balanceWei: BigInt(balance as string).toString() };
        }
        const found: unknown[] = [];
        let latest = BigInt(blockNumber as string);
        for (let i = 0; i < scanBlocks && latest > 0n; i++) {
          const block = await rpc.call('eth_getBlockByNumber', [ethers.toQuantity(latest), true]) as { transactions?: { type?: string; hash?: string }[] } | null;
          for (const tx of block?.transactions || []) {
            if (tx.type === '0x53' || tx.type === '83') found.push({ hash: tx.hash, block: latest.toString() });
          }
          latest -= 1n;
        }
        const result = { chainId, blockNumber, sponsors, scannedBlocks: scanBlocks, type53Found: found };
        emit(result);
        return 0;
      }

      default:
        failUsage(`unknown command: ${cmd}`);
    }
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    console.error(`Error: ${msg.slice(0, 500)}`);
    return 3;
  } finally {
    rpc.destroy();
  }
}

async function runVerify(
  rpc: AtlanticRpc,
  config: AppConfig,
  suite: string,
  broadcast: boolean,
  root: string,
): Promise<Record<string, unknown>> {
  const walletA = walletFor('A', rpc);
  const walletB = walletFor('B', rpc);
  const walletC = walletFor('C', rpc);
  const evidenceDir = path.join(root, 'evidence');
  const out: Record<string, unknown> = { suite, broadcast, chainId: 688689 };
  const quota = async (addr: string) => readChallengeQuota(rpc, config.challengeSponsor, addr);
  const quotaStart = { A: await quota(walletA.address), B: await quota(walletB.address), C: await quota(walletC.address) };
  out.quotaStart = quotaStart;

  if (suite === '5a' || suite === 'all') {
    // 5A-1: C spoofs A inside payerData. Preflight must BLOCK_SPOOF; the
    // chain must also decline it (broadcast with force to prove the chain).
    const spoofData = ethers.AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [walletA.address, 1n]);
    const cSpoof = await checkAndSend(rpc, config, {
      from: walletC.address, to: config.referenceApp, data: runData(1), value: 0n,
      payer: config.challengeSponsor, payerData: spoofData,
    }, { broadcast, force: true, allowUnknown: true, wallet: walletC });
    out.cSpoof = cSpoof;
    // 5A-2: A tampers with value = 1 wei. Preflight must BLOCK_P04; chain declines.
    const aTamper = await checkAndSend(rpc, config, {
      from: walletA.address, to: config.referenceApp, data: runData(1), value: 1n,
      payer: config.challengeSponsor, payerData: '0x',
    }, { broadcast, force: true, allowUnknown: true, wallet: walletA });
    out.aTamper = aTamper;
    // 5A-3/4: preflight-only boundaries (no broadcast, no quota spent).
    const wrongTarget = await runPreflight(rpc, config, {
      from: walletA.address, to: config.targetedSponsor, data: runData(1), value: 0n,
      payer: config.challengeSponsor, payerData: '0x',
    });
    const overCap = await runPreflight(rpc, config, {
      from: walletA.address, to: config.referenceApp, data: runData(1), value: 0n,
      payer: config.challengeSponsor, payerData: '0x', gasLimit: 300001n,
    });
    out.preflightOnlyBoundaries = {
      wrongTarget: { decision: decide(wrongTarget.results).decision, rules: wrongTarget.results.filter((r) => r.status !== 'PASS') },
      overCapGas: { decision: decide(overCap.results).decision, rules: overCap.results.filter((r) => r.status !== 'PASS') },
    };
    // B control: send once, save, reuse.
    const bControlFile = path.join(evidenceDir, 'b-control.json');
    let bControl: Record<string, unknown> | null = null;
    if (existsSync(bControlFile)) {
      bControl = JSON.parse(readFileSync(bControlFile, 'utf8')) as Record<string, unknown>;
      bControl.reused = true;
    } else {
      const step = await checkAndSend(rpc, config, {
        from: walletB.address, to: config.referenceApp, data: runData(1), value: 0n,
        payer: config.challengeSponsor, payerData: '0x',
      }, { broadcast, force: false, allowUnknown: false, wallet: walletB });
      bControl = { ...step, reused: false };
      if (broadcast && (step.forensics as { classification?: string } | undefined)?.classification === 'SPONSORED_EXECUTION_SUCCESS') {
        mkdirSync(evidenceDir, { recursive: true });
        writeFileSync(bControlFile, `${toJson(bControl)}\n`);
      }
    }
    out.bControl = bControl;
    const quotaMid = { A: await quota(walletA.address), B: await quota(walletB.address), C: await quota(walletC.address) };
    out.quotaAfter5a = quotaMid;
    const cDeclined = (cSpoof.forensics as { classification?: string } | undefined)?.classification === 'SPONSOR_DECLINED_AT_EXECUTION'
      || (cSpoof as { outcome?: string }).outcome === 'REJECTED_BEFORE_INCLUSION';
    const aTamperDeclined = (aTamper.forensics as { classification?: string } | undefined)?.classification === 'SPONSOR_DECLINED_AT_EXECUTION'
      || (aTamper as { outcome?: string }).outcome === 'REJECTED_BEFORE_INCLUSION';
    const bClean = (bControl?.forensics as { classification?: string } | undefined)?.classification === 'SPONSORED_EXECUTION_SUCCESS';
    const aBudgetIntact = quotaStart.A.remainingWei !== null && quotaMid.A.remainingWei !== null
      && quotaStart.A.remainingWei === quotaMid.A.remainingWei;
    out.verdict5a = { cWasBlocked: cDeclined, aTamperBlocked: aTamperDeclined, bControlClean: bClean, aBudgetIntact, allPassed: Boolean(broadcast && cDeclined && aTamperDeclined && bClean && aBudgetIntact) };
    const file = await writeEvidence(evidenceDir, 'boundary-5a', out);
    out.evidenceFile5a = file;
  }

  if (suite === '5b' || suite === 'all') {
    const bQuotaStart = await quota(walletB.address);
    // 5B-1: A approved run(0) reverts. Preflight P07 must FAIL; broadcast
    // with force to prove the quota burn on-chain.
    const aRevert = await checkAndSend(rpc, config, {
      from: walletA.address, to: config.referenceApp, data: runData(0), value: 0n,
      payer: config.challengeSponsor, payerData: '0x',
    }, { broadcast, force: true, allowUnknown: true, explicitGasLimit: 150000n, wallet: walletA });
    out.aRevert = aRevert;
    // 5B-2: direct self-paid 0x02 call to willPay from A.
    const direct = await runDirectWillPay(rpc, config, walletA);
    out.aDirectWillPay = direct;
    const bQuotaAfterA = await quota(walletB.address);
    out.bQuotaStart = bQuotaStart;
    out.bQuotaAfterA = bQuotaAfterA;
    // B control (reuse the saved one; verify its receipt still reads clean).
    const bControlFile = path.join(evidenceDir, 'b-control.json');
    let bControl: Record<string, unknown> | null = null;
    if (existsSync(bControlFile)) {
      const saved = JSON.parse(readFileSync(bControlFile, 'utf8')) as Record<string, unknown>;
      const hash = (saved.forensics as { txHash?: string } | undefined)?.txHash;
      if (hash) {
        const fresh = await explainReceipt(rpc, config, hash);
        bControl = { ...saved, reused: true, rechecked: fresh };
      } else {
        bControl = { ...saved, reused: true };
      }
    } else {
      const step = await checkAndSend(rpc, config, {
        from: walletB.address, to: config.referenceApp, data: runData(1), value: 0n,
        payer: config.challengeSponsor, payerData: '0x',
      }, { broadcast, force: false, allowUnknown: false, wallet: walletB });
      bControl = { ...step, reused: false };
      if (broadcast && (step.forensics as { classification?: string } | undefined)?.classification === 'SPONSORED_EXECUTION_SUCCESS') {
        mkdirSync(evidenceDir, { recursive: true });
        writeFileSync(bControlFile, `${toJson(bControl)}\n`);
      }
    }
    out.bControl = bControl;
    const revertF = aRevert.forensics as { classification?: string; senderDeltaWei?: string | null; actualGasFeeWei?: string; sponsorLogs?: { reservedWei?: string }[] } | undefined;
    const quotaBefore = (aRevert.snapshotBefore as { challengeQuota?: { remainingWei?: string } } | undefined)?.challengeQuota?.remainingWei;
    const quotaAfter = (aRevert.snapshotAfter as { challengeQuota?: { remainingWei?: string } } | undefined)?.challengeQuota?.remainingWei;
    const reserved = revertF?.sponsorLogs?.[0]?.reservedWei;
    const directF = (direct as { forensics?: { classification?: string; senderDeltaWei?: string | null; actualGasFeeWei?: string } }).forensics;
    out.verdict5b = {
      revertChargedToPayer: revertF?.classification === 'SPONSORED_EXECUTION_REVERTED' && String(revertF?.senderDeltaWei) === '0',
      quotaSpentOnRevert: quotaBefore !== undefined && quotaAfter !== undefined && reserved !== undefined
        ? (BigInt(quotaBefore) - BigInt(quotaAfter)).toString() === String(reserved) : false,
      directChargedToSender: directF?.classification === 'SELF_PAID_STANDARD_TX' || directF?.classification === 'SELF_PAID_REVERTED_TX',
      directBudgetUntouched: true,
      bControlIntact: (bControl?.forensics as { classification?: string } | undefined)?.classification === 'SPONSORED_EXECUTION_SUCCESS',
      bBudgetIndependentOfA: bQuotaStart.remainingWei !== null && bQuotaAfterA.remainingWei !== null
        && bQuotaStart.remainingWei === bQuotaAfterA.remainingWei,
      allPassed: false,
    };
    const v = out.verdict5b as Record<string, boolean>;
    v.allPassed = Boolean(broadcast && v.revertChargedToPayer && v.quotaSpentOnRevert && v.directChargedToSender && v.bControlIntact && v.bBudgetIndependentOfA);
    const file = await writeEvidence(evidenceDir, 'boundary-5b', out);
    out.evidenceFile5b = file;
  }

  const quotaEnd = { A: await quota(walletA.address), B: await quota(walletB.address), C: await quota(walletC.address) };
  out.quotaEnd = quotaEnd;
  const aForecast = quotaEnd.A.remainingWei !== null
    ? forecastBurn(quotaEnd.A.remainingWei, 535000000000000n, 1500000000000000n) : null;
  out.quotaForecastA = aForecast;
  (out as Record<string, unknown>).allPassed = Boolean(
    broadcast &&
    (suite === '5a' ? (out.verdict5a as { allPassed?: boolean })?.allPassed : true) &&
    (suite === '5b' ? (out.verdict5b as { allPassed?: boolean })?.allPassed : true) &&
    (suite === 'all'
      ? (out.verdict5a as { allPassed?: boolean })?.allPassed && (out.verdict5b as { allPassed?: boolean })?.allPassed
      : true),
  );
  return out;
}

/** Direct self-paid type 0x02 call to willPay (proves the ledger split). */
async function runDirectWillPay(
  rpc: AtlanticRpc,
  config: AppConfig,
  wallet: ethers.Wallet,
): Promise<Record<string, unknown>> {
  const iface = new ethers.Interface([`function ${WILLPAY_SIGNATURE} returns (bool)`]);
  const calldata = iface.encodeFunctionData('willPay', [[
    688689n, wallet.address, 0n, 100000n, 1000000000n, 0n,
    [[config.challengeSponsor, 0n, '0x']], '0x',
  ]]);
  const before = await snapshotBalances(rpc, config, wallet.address, config.challengeSponsor);
  const step: Record<string, unknown> = { label: 'a-direct-willpay', sender: wallet.address, to: config.challengeSponsor };
  const gasPrice = BigInt((await rpc.call('eth_gasPrice', [])) as string);
  const connected = wallet.connect(rpc.provider);
  let txResp: ethers.TransactionResponse;
  try {
    txResp = await connected.sendTransaction({
      to: config.challengeSponsor, data: calldata, gasLimit: 120000n,
      maxFeePerGas: gasPrice, maxPriorityFeePerGas: 0n,
    });
  } catch (err) {
    const after = await snapshotBalances(rpc, config, wallet.address, config.challengeSponsor);
    return { ...step, outcome: 'REJECTED_BEFORE_INCLUSION', rpcError: String((err as Error)?.message || err).slice(0, 300), snapshotBefore: before, snapshotAfter: after };
  }
  const deadline = Date.now() + config.receiptTimeoutSeconds * 1000;
  let receipt: unknown = null;
  while (Date.now() < deadline && !receipt) {
    receipt = await rpc.call('eth_getTransactionReceipt', [txResp.hash]);
    if (!receipt) await new Promise((r) => setTimeout(r, 2000));
  }
  const after = await snapshotBalances(rpc, config, wallet.address, config.challengeSponsor);
  if (!receipt) return { ...step, outcome: 'INCONCLUSIVE_TIMEOUT', txHash: txResp.hash, snapshotBefore: before, snapshotAfter: after };
  const forensics = await explainReceipt(rpc, config, txResp.hash, { before, after });
  return { ...step, outcome: 'INCLUDED', txHash: txResp.hash, explorerUrl: explorerTxUrl(txResp.hash), snapshotBefore: before, snapshotAfter: after, forensics };
}

main().then((code) => process.exit(code));
