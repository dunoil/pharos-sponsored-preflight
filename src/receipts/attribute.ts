// Fee attribution from three independent signals, never from a shared
// vault balance delta alone:
//   1. receipt type 0x53, status, gasUsed * effectiveGasPrice
//   2. sender balance delta at the adjacent blocks (block N-1 vs block N)
//   3. ChallengeSponsor QuotaReserved log + remainingBudgetWei before/after
// A claim is INSUFFICIENT when the signals disagree or are missing.
import { ethers } from 'ethers';
import { explorerTxUrl } from '../config.js';
import type { AtlanticRpc } from '../rpc/client.js';
import type { AppConfig } from '../config.js';
import type { BalanceSnapshot, FeeAttribution } from '../types.js';
import { isSameAddress, readChallengeQuota } from '../sponsor.js';

export const TOPIC_CHALLENGE_QUOTA_RESERVED = ethers.id(
  'QuotaReserved(address,uint64,uint256,uint256)',
);

export interface SponsorLog {
  kind: string;
  sender: string | null;
  nonce: bigint | null;
  reservedWei: bigint;
  remainingWei: bigint;
}

export function decodeSponsorLogs(logs: Record<string, unknown>[]): SponsorLog[] {
  const out: SponsorLog[] = [];
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  for (const log of logs) {
    const topics = (log.topics as string[]) || [];
    if ((topics[0] || '').toLowerCase() !== TOPIC_CHALLENGE_QUOTA_RESERVED) continue;
    const sender = topics[1] ? ethers.getAddress('0x' + topics[1].slice(-40)) : null;
    const nonce = topics[2] ? BigInt(topics[2]) : null;
    const [reservedWei, remainingWei] = abiCoder.decode(['uint256', 'uint256'], (log.data as string) || '0x');
    out.push({ kind: 'CHALLENGE_QUOTA_RESERVED', sender, nonce, reservedWei, remainingWei });
  }
  return out;
}

export async function snapshotBalances(
  rpc: AtlanticRpc,
  config: AppConfig,
  address: string,
  payer: string | null,
): Promise<BalanceSnapshot> {
  const [balanceHex, latestHex, pendingHex] = await Promise.all([
    rpc.call('eth_getBalance', [address, 'latest']),
    rpc.call('eth_getTransactionCount', [address, 'latest']),
    rpc.call('eth_getTransactionCount', [address, 'pending']),
  ]);
  let blockNumber: bigint | null = null;
  try {
    blockNumber = BigInt((await rpc.call('eth_blockNumber', [])) as string);
  } catch {
    blockNumber = null;
  }
  const challengeQuota =
    payer && isSameAddress(payer, config.challengeSponsor)
      ? await readChallengeQuota(rpc, payer, address, blockNumber)
      : null;
  return {
    address: ethers.getAddress(address),
    balanceWei: BigInt(balanceHex as string),
    balancePros: ethers.formatEther(balanceHex as string),
    latestNonce: BigInt(latestHex as string),
    pendingNonce: BigInt(pendingHex as string),
    blockNumber,
    challengeQuota,
  };
}

export async function explainReceipt(
  rpc: AtlanticRpc,
  config: AppConfig,
  txHash: string,
  snapshots: { before: BalanceSnapshot | null; after: BalanceSnapshot | null } | null = null,
): Promise<FeeAttribution> {
  const [tx, receipt] = await Promise.all([
    rpc.call('eth_getTransactionByHash', [txHash]),
    rpc.call('eth_getTransactionReceipt', [txHash]),
  ]);
  if (!receipt) throw new Error(`No receipt for ${txHash}: transaction is pending or dropped.`);
  const r = receipt as Record<string, unknown>;
  const t = (tx || {}) as Record<string, unknown>;
  const blockNum = BigInt(r.blockNumber as string);
  const gasUsed = BigInt(r.gasUsed as string);
  const effectiveGasPrice = BigInt((r.effectiveGasPrice as string) || (t.gasPrice as string) || '0x0');
  const actualGasFeeWei = gasUsed * effectiveGasPrice;
  const gasLimit = t.gas ? BigInt(t.gas as string) : null;
  const maxFeePerGas = t.maxFeePerGas ? BigInt(t.maxFeePerGas as string) : effectiveGasPrice;
  const txType = String(r.type || t.type || '0x0').toLowerCase();
  const isSponsored = txType === '0x53';
  const statusRaw = Number(BigInt(r.status as string));
  const sender = ethers.getAddress(r.from as string);
  const payer = ((r.payer as string) || (t.payer as string) || null) as string | null;

  let senderDeltaWei: bigint | null = null;
  let senderDeltaSource = 'unavailable';
  if (snapshots?.before && snapshots?.after) {
    senderDeltaWei = snapshots.after.balanceWei - snapshots.before.balanceWei;
    senderDeltaSource = 'pre_post_snapshot';
  } else if (blockNum > 0n) {
    try {
      const [balBefore, balAfter] = await Promise.all([
        rpc.call('eth_getBalance', [sender, ethers.toQuantity(blockNum - 1n)]),
        rpc.call('eth_getBalance', [sender, ethers.toQuantity(blockNum)]),
      ]);
      senderDeltaWei = BigInt(balAfter as string) - BigInt(balBefore as string);
      senderDeltaSource = 'adjacent_block_state';
    } catch {
      senderDeltaSource = 'pruned_historical_state';
    }
  }

  const payerLogs = ((r.logs as Record<string, unknown>[]) || []).filter(
    (log) => payer && String(log.address).toLowerCase() === payer.toLowerCase(),
  );
  const sponsorLogs = decodeSponsorLogs(payerLogs);

  let sponsorApproved: boolean | null = null;
  let sponsorDecisionSource: string | null = null;
  if (isSponsored && statusRaw === 1) {
    sponsorApproved = true;
    sponsorDecisionSource = 'successful_0x53_receipt';
  } else if (isSponsored && statusRaw === 0 && payer) {
    if (sponsorLogs.some((l) => l.sender === sender)) {
      // Approved willPay writes and logs persist when the target reverts.
      sponsorApproved = true;
      sponsorDecisionSource = 'payer_approval_log';
    } else if (snapshots?.before?.challengeQuota && snapshots?.after?.challengeQuota) {
      const before = snapshots.before.challengeQuota.remainingWei;
      const after = snapshots.after.challengeQuota.remainingWei;
      if (before !== null && after !== null && before === after) {
        sponsorApproved = false;
        sponsorDecisionSource = 'challenge_quota_unchanged_without_approval_log';
      }
    } else if (senderDeltaWei !== null && senderDeltaWei === -actualGasFeeWei) {
      // No approval log from the payer, and the sender paid exactly the
      // gas fee: the sponsor declined at execution. An approved call whose
      // target reverted leaves the sender delta at 0, so this cannot be
      // confused with an approved revert.
      sponsorApproved = false;
      sponsorDecisionSource = 'no_approval_log_and_sender_paid_decline_gas';
    }
  }

  let feeBearer: FeeAttribution['feeBearer'] = 'UNRESOLVED';
  if (senderDeltaWei !== null) {
    if (senderDeltaWei === 0n) {
      feeBearer = payer ? 'PAYER' : 'UNRESOLVED';
    } else if (senderDeltaWei === -actualGasFeeWei) {
      feeBearer = 'SENDER';
    } else {
      feeBearer = 'MIXED_OR_UNEXPLAINED';
    }
  } else if (!isSponsored) {
    feeBearer = 'SENDER';
  }

  let classification: FeeAttribution['classification'];
  if (!isSponsored) {
    classification = statusRaw === 1 ? 'SELF_PAID_STANDARD_TX' : 'SELF_PAID_REVERTED_TX';
  } else if (sponsorApproved === false) {
    classification = 'SPONSOR_DECLINED_AT_EXECUTION';
  } else if (sponsorApproved && payer) {
    classification = statusRaw === 1 ? 'SPONSORED_EXECUTION_SUCCESS' : 'SPONSORED_EXECUTION_REVERTED';
  } else {
    classification = 'SPONSORED_FEE_ATTRIBUTION_UNRESOLVED';
  }

  const quotaBeforeWei = snapshots?.before?.challengeQuota?.remainingWei ?? null;
  const quotaAfterWei = snapshots?.after?.challengeQuota?.remainingWei ?? null;
  return {
    txHash,
    explorerUrl: explorerTxUrl(txHash),
    blockNumber: blockNum,
    transactionIndex: Number(BigInt(r.transactionIndex as string)),
    type: txType,
    isSponsored,
    status: statusRaw === 1 ? 'SUCCESS' : 'REVERTED',
    statusRaw,
    sender,
    to: r.to ? ethers.getAddress(r.to as string) : null,
    payer: payer ? ethers.getAddress(payer) : null,
    gasLimit,
    gasUsed,
    effectiveGasPriceGwei: ethers.formatUnits(effectiveGasPrice, 'gwei'),
    actualGasFeeWei,
    actualGasFeePros: ethers.formatEther(actualGasFeeWei),
    senderDeltaWei,
    senderDeltaPros: senderDeltaWei !== null ? ethers.formatEther(senderDeltaWei) : null,
    senderDeltaSource,
    feeBearer,
    classification,
    sponsorApproved,
    sponsorDecisionSource,
    sponsorLogs,
    quotaBeforeWei,
    quotaAfterWei,
    quotaDeltaWei: quotaBeforeWei !== null && quotaAfterWei !== null ? quotaAfterWei - quotaBeforeWei : null,
  };
}

/** Plain-language verdict for a fee attribution. */
export function explainInWords(a: FeeAttribution): string {
  switch (a.classification) {
    case 'SPONSORED_EXECUTION_SUCCESS':
      return `Sponsor approved and the target succeeded. The payer paid ${a.actualGasFeePros} for gas; the sender paid 0.`;
    case 'SPONSORED_EXECUTION_REVERTED':
      return `Sponsor approved, but the target reverted. The payer still paid ${a.actualGasFeePros} for gas and the quota reservation stayed spent; the sender paid 0.`;
    case 'SPONSOR_DECLINED_AT_EXECUTION':
      return `Sponsor declined at execution. The sender paid ${a.actualGasFeePros} for gas and no quota was reserved.`;
    case 'SELF_PAID_STANDARD_TX':
      return `Self-paid transaction. The sender paid ${a.actualGasFeePros} for gas; no sponsor budget moved.`;
    case 'SELF_PAID_REVERTED_TX':
      return `Self-paid transaction that reverted. The sender paid ${a.actualGasFeePros} for gas; no sponsor budget moved.`;
    default:
      return 'Fee attribution is unresolved: the receipt, sender balance delta, and sponsor logs do not agree, or one signal is missing. Do not claim a payer from this receipt alone.';
  }
}
