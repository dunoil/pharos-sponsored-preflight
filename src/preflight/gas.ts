// Gas sizing for 0x53 transactions.
// Rule (starter kit lib/gas_sizer.mjs, Apache-2.0): size from eth_estimateGas
// with payer/payerData so the estimate includes willPay, then add +20%.
// Quota sponsors reserve gasLimit * maxFeePerGas upfront, so an oversized
// limit burns quota even though unused gas is refunded.
import { ethers } from 'ethers';
import type { AppConfig } from '../config.js';
import type { AtlanticRpc } from '../rpc/client.js';
import type { GasPlan } from '../types.js';

export async function sizeSponsoredGas(
  rpc: AtlanticRpc,
  txPreview: {
    from: string; to: string; data: string; value: bigint;
    payer: string; payerData: string; estimateGasCeiling?: bigint | null;
    /** Sponsor per-transaction gas cap (ChallengeSponsor maxGasLimitPerTx). */
    maxGasLimit?: bigint | null;
    /** Sender remaining sponsor budget, to cap the reservation it can afford. */
    remainingBudgetWei?: bigint | null;
  },
  config: AppConfig,
  explicitGasLimit: bigint | null = null,
): Promise<GasPlan> {
  const [block, gasPriceHex] = await Promise.all([
    rpc.call('eth_getBlockByNumber', ['latest', false]),
    rpc.call('eth_gasPrice', []),
  ]);
  const networkGasPrice = BigInt(gasPriceHex as string);
  const blockObj = block as { baseFeePerGas?: string } | null;
  const baseFee = blockObj?.baseFeePerGas ? BigInt(blockObj.baseFeePerGas) : networkGasPrice;
  // The kit uses a 1 gwei default max fee, raised to the network floor.
  // We use the live network gas price as the cap so the sponsor's
  // maxGasPrice (20 gwei on ChallengeSponsor) is never exceeded.
  const tip = 0n;
  const floorFee = networkGasPrice > baseFee + tip ? networkGasPrice : baseFee + tip;
  const maxFeePerGas = floorFee;

  let estimatedGas: bigint | null = null;
  let estimationError: string | null = null;
  try {
    const estHex = await rpc.call('eth_estimateGas', [
      {
        from: txPreview.from,
        to: txPreview.to,
        data: txPreview.data || '0x',
        value: ethers.toQuantity(txPreview.value ?? 0n),
        maxFeePerGas: ethers.toQuantity(maxFeePerGas),
        maxPriorityFeePerGas: ethers.toQuantity(tip),
        payer: txPreview.payer,
        payerData: txPreview.payerData || '0x',
        ...(txPreview.estimateGasCeiling
          ? { gas: ethers.toQuantity(txPreview.estimateGasCeiling) }
          : {}),
      },
      'latest',
    ]);
    estimatedGas = BigInt(estHex as string);
  } catch (err) {
    estimationError = String((err as Error)?.message || err).slice(0, 300);
  }

  const bufferBps = config.estimateBufferBps;
  const recommendedGasLimit = estimatedGas
    ? (estimatedGas * bufferBps + 9999n) / 10000n
    : config.fallbackGasLimit;
  // Cap the auto-sized limit so the reservation it implies can never exceed
  // what the sponsor allows or what the sender budget can afford. The
  // sponsor cap is maxGasLimitPerTx; the budget cap is
  // remainingBudgetWei / maxFeePerGas, so gasLimit * maxFeePerGas stays
  // within the remaining budget. A zero budget is not capped here: a
  // zero gas limit would be nonsense, and P08 correctly FAILs the
  // uncapped reservation instead. An explicit gas limit is never capped
  // here either: it is the operator's deliberate choice (for example a
  // verifier forcing an oversized limit to prove a decline), and P03/P08
  // police it by blocking the send.
  let gasLimit = explicitGasLimit !== null ? explicitGasLimit : recommendedGasLimit;
  let cappedBy: string | null = null;
  if (explicitGasLimit === null) {
    const sponsorCap = txPreview.maxGasLimit ?? null;
    if (sponsorCap !== null && gasLimit > sponsorCap) {
      gasLimit = sponsorCap;
      cappedBy = 'maxGasLimitPerTx';
    }
    const budget = txPreview.remainingBudgetWei ?? null;
    if (budget !== null && budget > 0n && maxFeePerGas > 0n) {
      const budgetCap = budget / maxFeePerGas;
      if (budgetCap > 0n && gasLimit > budgetCap) {
        gasLimit = budgetCap;
        cappedBy = 'remainingBudgetWei/maxFeePerGas';
      }
    }
  }
  return {
    estimatedGas,
    estimationError,
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas: tip,
    baseFeePerGas: baseFee,
    networkGasPrice,
    upfrontReserveWei: gasLimit * maxFeePerGas,
    recommendedGasLimit,
    cappedBy,
  };
}
