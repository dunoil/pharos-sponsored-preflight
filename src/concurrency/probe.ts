// Concurrency probe (Section 5C, adapted).
// The organiser provided no dedicated "two accounts, one slot" micro-pool
// sponsor (PHAROS_RACE_POOL_SPONSOR is empty in the kit config), so a
// last-1-slot race cannot be run honestly. This probe instead pre-signs two
// 0x53 envelopes (A and B, run(1)) offline, fires them concurrently, and
// reconstructs in-block execution order from receipts. ChallengeSponsor
// shards quota per sender, so both should approve in parallel; a shared-slot
// sponsor would serialise them. The probe reports what actually happened
// and labels the adaptation plainly in its output.
import { ethers } from 'ethers';
import type { AppConfig } from '../config.js';
import type { AtlanticRpc } from '../rpc/client.js';
import { signSponsoredTransaction } from '../tx53/encode.js';
import { sizeSponsoredGas } from '../preflight/gas.js';
import { explainReceipt } from '../receipts/attribute.js';
import { scrubError } from '../send.js';

export async function runConcurrencyProbe(
  rpc: AtlanticRpc,
  config: AppConfig,
  walletA: ethers.Wallet,
  walletB: ethers.Wallet,
  data: string,
): Promise<Record<string, unknown>> {
  const [nonceAHex, nonceBHex, gasPriceHex] = await Promise.all([
    rpc.call('eth_getTransactionCount', [walletA.address, 'pending']),
    rpc.call('eth_getTransactionCount', [walletB.address, 'pending']),
    rpc.call('eth_gasPrice', []),
  ]);
  // Size gas with the tool own sizer (estimate + 20 percent, capped at the
  // sponsor maxGasLimitPerTx) so the probe does not burn more quota than a
  // normal control call. A fixed 150,000 limit would reserve 0.0015 per
  // racer; the sized limit reserves about 0.000535.
  const sized = await sizeSponsoredGas(rpc, {
    from: walletA.address, to: config.referenceApp, data,
    value: 0n, payer: config.challengeSponsor, payerData: '0x',
    estimateGasCeiling: 300000n,
    maxGasLimit: 300000n,
  }, config);
  const gasLimit = sized.gasLimit;
  const maxFeePerGas = sized.maxFeePerGas;
  const base = {
    chainId: 688689n, maxPriorityFeePerGas: 0n, maxFeePerGas, gasLimit,
    to: config.referenceApp, value: 0n, data, accessList: [] as { address: string; storageKeys: string[] }[],
    payer: config.challengeSponsor, payerData: '0x',
  };
  const signedA = signSponsoredTransaction(walletA, { ...base, nonce: BigInt(nonceAHex as string) });
  const signedB = signSponsoredTransaction(walletB, { ...base, nonce: BigInt(nonceBHex as string) });
  const [subA, subB] = await Promise.allSettled([
    rpc.call('eth_sendRawTransaction', [signedA.raw]),
    rpc.call('eth_sendRawTransaction', [signedB.raw]),
  ]);
  const result: Record<string, unknown> = {
    adaptation:
      'No dedicated 1-slot micro-pool sponsor was provided (PHAROS_RACE_POOL_SPONSOR empty), so this is a parallel-execution probe, not a last-1-slot race.',
    gasLimit: gasLimit.toString(),
    maxFeePerGasGwei: ethers.formatUnits(maxFeePerGas, 'gwei'),
    upfrontReservePerRacerWei: (gasLimit * maxFeePerGas).toString(),
    racerA: { address: walletA.address, precomputedHash: signedA.hash, submit: subA.status, submitError: subA.status === 'rejected' ? scrubError(subA.reason, signedA.hash) : null },
    racerB: { address: walletB.address, precomputedHash: signedB.hash, submit: subB.status, submitError: subB.status === 'rejected' ? scrubError(subB.reason, signedB.hash) : null },
  };
  await new Promise((r) => setTimeout(r, 8000));
  const [fA, fB] = await Promise.all([
    explainReceiptSafe(rpc, config, signedA.hash),
    explainReceiptSafe(rpc, config, signedB.hash),
  ]);
  const included = [fA, fB].filter((f) => f && 'blockNumber' in (f as object)) as { blockNumber: bigint; transactionIndex: number }[];
  included.sort((a, b) =>
    a.blockNumber !== b.blockNumber ? Number(a.blockNumber - b.blockNumber) : a.transactionIndex - b.transactionIndex,
  );
  const approvals = [fA, fB].filter((f) => (f as { sponsorApproved?: boolean })?.sponsorApproved === true).length;
  result.forensicsA = fA;
  result.forensicsB = fB;
  result.includedOrder = included.map((f) => ({ blockNumber: f.blockNumber.toString(), transactionIndex: f.transactionIndex }));
  result.approvedCount = approvals;
  result.sameBlock = included.length === 2 && included[0].blockNumber === included[1].blockNumber;
  result.verdict = approvals === 2
    ? 'Both approved in parallel: per-sender quota slots did not serialise the pair.'
    : 'Fewer than two approvals: see forensics for which racer was declined and why.';
  return result;
}

async function explainReceiptSafe(rpc: AtlanticRpc, config: AppConfig, hash: string): Promise<unknown> {
  try {
    return await explainReceipt(rpc, config, hash);
  } catch (err) {
    return { txHash: hash, found: false, error: String((err as Error)?.message || err).slice(0, 200) };
  }
}
