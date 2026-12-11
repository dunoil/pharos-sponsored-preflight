// On-chain reads for ChallengeSponsor, SponsorRegistry and FaucetSponsor.
// All ABIs come from the starter kit (contracts/ChallengeSponsor.sol and
// lib/forensics.mjs, Apache-2.0). No value is assumed; a failed read is
// reported as an error and the caller turns it into UNKNOWN.
import { ethers } from 'ethers';
import { PAYMENT_CONTEXT_TUPLE, WILLPAY_SIGNATURE } from './config.js';
import type { AtlanticRpc } from './rpc/client.js';
import type { QuotaState, SponsorState } from './types.js';

export const CHALLENGE_DECISIONS = [
  'Approved', 'Paused', 'WrongChain', 'SenderMismatch', 'NotSingleCall',
  'WrongTarget', 'NonZeroValue', 'WrongSelector', 'GasLimitTooHigh', 'InsufficientBudget',
] as const;

export const challengeIface = new ethers.Interface([
  'function remainingBudgetWei(address account) view returns (uint256)',
  'function granted(address account) view returns (bool)',
  'function paused() view returns (bool)',
  'function allowedTarget() view returns (address)',
  'function allowedSelector() view returns (bytes4)',
  'function maxGasLimitPerTx() view returns (uint64)',
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  `function checkPayment(${PAYMENT_CONTEXT_TUPLE} ctx) view returns (uint8 decision, uint256 reserveWei, uint256 remainingWei)`,
]);

export const registryIface = new ethers.Interface([
  'function lockedBalanceOf(address sponsor) view returns (uint256)',
  'function maxGasPriceOf(address sponsor) view returns (uint256)',
  'function withdrawalOf(address sponsor) view returns (uint256 amount, uint256 readyBlock)',
]);

export const faucetIface = new ethers.Interface([
  'function allowanceOf(address user) view returns (uint256 remainingWei, uint256 periodId)',
]);

export const willPayIface = new ethers.Interface([
  `function ${WILLPAY_SIGNATURE} returns (bool)`,
]);

export function isSameAddress(a: string, b: string): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export async function readChallengeQuota(
  rpc: AtlanticRpc,
  sponsor: string,
  account: string,
  blockNumber: bigint | null = null,
): Promise<QuotaState> {
  const tag = blockNumber !== null ? ethers.toQuantity(blockNumber) : 'latest';
  try {
    const [remainingRaw, grantedRaw] = await Promise.all([
      rpc.call('eth_call', [
        { to: sponsor, data: challengeIface.encodeFunctionData('remainingBudgetWei', [account]) },
        tag,
      ]),
      rpc.call('eth_call', [
        { to: sponsor, data: challengeIface.encodeFunctionData('granted', [account]) },
        tag,
      ]),
    ]);
    const [remainingWei] = challengeIface.decodeFunctionResult('remainingBudgetWei', remainingRaw as string);
    const [granted] = challengeIface.decodeFunctionResult('granted', grantedRaw as string);
    return {
      account: ethers.getAddress(account),
      remainingWei: remainingWei as bigint,
      remainingPros: ethers.formatEther(remainingWei as bigint),
      granted: granted as boolean,
      error: null,
      blockNumber,
    };
  } catch (err) {
    return {
      account: ethers.getAddress(account),
      remainingWei: null,
      remainingPros: null,
      granted: null,
      error: String((err as Error)?.message || err).slice(0, 200),
      blockNumber,
    };
  }
}

export async function readChallengeSponsorState(
  rpc: AtlanticRpc,
  sponsor: string,
): Promise<SponsorState> {
  try {
    const [pausedRaw, targetRaw, selectorRaw, capRaw, vaultRaw] = await Promise.all([
      rpc.call('eth_call', [{ to: sponsor, data: challengeIface.encodeFunctionData('paused') }, 'latest']),
      rpc.call('eth_call', [{ to: sponsor, data: challengeIface.encodeFunctionData('allowedTarget') }, 'latest']),
      rpc.call('eth_call', [{ to: sponsor, data: challengeIface.encodeFunctionData('allowedSelector') }, 'latest']),
      rpc.call('eth_call', [{ to: sponsor, data: challengeIface.encodeFunctionData('maxGasLimitPerTx') }, 'latest']),
      rpc.call('eth_call', [{ to: sponsor, data: challengeIface.encodeFunctionData('vaultStatus') }, 'latest']),
    ]);
    const [paused] = challengeIface.decodeFunctionResult('paused', pausedRaw as string);
    const [allowedTarget] = challengeIface.decodeFunctionResult('allowedTarget', targetRaw as string);
    const [allowedSelector] = challengeIface.decodeFunctionResult('allowedSelector', selectorRaw as string);
    const [maxGasLimitPerTx] = challengeIface.decodeFunctionResult('maxGasLimitPerTx', capRaw as string);
    const [lockedWei, maxGasPriceWei, pendingExitWei] = challengeIface.decodeFunctionResult('vaultStatus', vaultRaw as string);
    return {
      paused: paused as boolean,
      allowedTarget: allowedTarget as string,
      allowedSelector: allowedSelector as string,
      maxGasLimitPerTx: maxGasLimitPerTx as bigint,
      vaultLockedWei: lockedWei as bigint,
      vaultMaxGasPriceWei: maxGasPriceWei as bigint,
      vaultPendingExitWei: pendingExitWei as bigint,
      error: null,
    };
  } catch (err) {
    return {
      paused: null, allowedTarget: null, allowedSelector: null, maxGasLimitPerTx: null,
      vaultLockedWei: null, vaultMaxGasPriceWei: null, vaultPendingExitWei: null,
      error: String((err as Error)?.message || err).slice(0, 200),
    };
  }
}

export interface SponsorPreview {
  decision: string;
  approved: boolean;
  reserveWei: bigint;
  remainingWei: bigint;
  error: string | null;
}

/** Read-only preview of the decision willPay would make for this exact context. */
export async function previewChallengeDecision(
  rpc: AtlanticRpc,
  sponsor: string,
  ctx: {
    chainId: bigint; sender: string; nonce: bigint; gasLimit: bigint;
    maxFeePerGas: bigint; maxPriorityFeePerGas: bigint;
    to: string; value: bigint; data: string; payerData: string;
  },
): Promise<SponsorPreview> {
  const tuple = [
    ctx.chainId, ctx.sender, ctx.nonce, ctx.gasLimit, ctx.maxFeePerGas,
    ctx.maxPriorityFeePerGas, [[ctx.to, ctx.value, ctx.data]], ctx.payerData,
  ];
  try {
    const raw = await rpc.call('eth_call', [
      { to: sponsor, data: challengeIface.encodeFunctionData('checkPayment', [tuple]) },
      'latest',
    ]);
    const [decision, reserveWei, remainingWei] = challengeIface.decodeFunctionResult('checkPayment', raw as string);
    const index = Number(decision);
    return {
      decision: CHALLENGE_DECISIONS[index] ?? `Unknown(${index})`,
      approved: index === 0,
      reserveWei: reserveWei as bigint,
      remainingWei: remainingWei as bigint,
      error: null,
    };
  } catch (err) {
    return {
      decision: 'PreviewError', approved: false, reserveWei: 0n, remainingWei: 0n,
      error: String((err as Error)?.message || err).slice(0, 200),
    };
  }
}

/** Generic willPay preview for any contract payer (eth_call as the real sender). */
export async function previewWillPay(
  rpc: AtlanticRpc,
  sponsor: string,
  ctx: {
    chainId: bigint; sender: string; nonce: bigint; gasLimit: bigint;
    maxFeePerGas: bigint; maxPriorityFeePerGas: bigint;
    to: string; value: bigint; data: string; payerData: string;
  },
): Promise<{ willing: boolean | null; error: string | null }> {
  const tuple = [
    ctx.chainId, ctx.sender, ctx.nonce, ctx.gasLimit, ctx.maxFeePerGas,
    ctx.maxPriorityFeePerGas, [[ctx.to, ctx.value, ctx.data]], ctx.payerData,
  ];
  try {
    const raw = await rpc.call('eth_call', [
      { from: ctx.sender, to: sponsor, data: willPayIface.encodeFunctionData('willPay', [tuple]) },
      'latest',
    ]);
    const [willing] = willPayIface.decodeFunctionResult('willPay', raw as string);
    return { willing: willing as boolean, error: null };
  } catch (err) {
    return { willing: null, error: String((err as Error)?.message || err).slice(0, 200) };
  }
}

export async function readRegistryLocked(
  rpc: AtlanticRpc,
  registry: string,
  payer: string,
): Promise<bigint | null> {
  try {
    const raw = await rpc.call('eth_call', [
      { to: registry, data: registryIface.encodeFunctionData('lockedBalanceOf', [payer]) },
      'latest',
    ]);
    return BigInt(raw as string);
  } catch {
    return null;
  }
}
