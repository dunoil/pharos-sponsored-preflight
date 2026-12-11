export type RuleStatus = 'PASS' | 'FAIL' | 'UNKNOWN';

export interface PreflightResult {
  code: string;
  name: string;
  status: RuleStatus;
  message: string;
  evidence?: Record<string, string>;
}

export interface PreflightInput {
  from: string;
  to: string;
  data: string;
  value?: bigint;
  payer: string;
  payerData?: string;
  gasLimit?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
}

export interface GasPlan {
  estimatedGas: bigint | null;
  estimationError: string | null;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  baseFeePerGas: bigint;
  networkGasPrice: bigint;
  upfrontReserveWei: bigint;
  /** Gas limit before the caps below were applied (the estimate + buffer). */
  recommendedGasLimit: bigint;
  /** Which cap, if any, lowered the recommended limit: the sponsor per-tx
   * gas cap, or the sender remaining budget divided by maxFeePerGas. Null
   * when no cap bound. An explicit gas limit is never capped here; P03/P08
   * police it instead. */
  cappedBy: string | null;
}

export interface QuotaState {
  account: string;
  remainingWei: bigint | null;
  remainingPros: string | null;
  granted: boolean | null;
  error: string | null;
  blockNumber: bigint | null;
}

export interface SponsorState {
  paused: boolean | null;
  allowedTarget: string | null;
  allowedSelector: string | null;
  maxGasLimitPerTx: bigint | null;
  vaultLockedWei: bigint | null;
  vaultMaxGasPriceWei: bigint | null;
  vaultPendingExitWei: bigint | null;
  error: string | null;
}

export interface BalanceSnapshot {
  address: string;
  balanceWei: bigint;
  balancePros: string;
  latestNonce: bigint;
  pendingNonce: bigint;
  blockNumber: bigint | null;
  challengeQuota: QuotaState | null;
}

export type FeeBearer = 'PAYER' | 'SENDER' | 'MIXED_OR_UNEXPLAINED' | 'UNRESOLVED';
export type Classification =
  | 'SPONSORED_EXECUTION_SUCCESS'
  | 'SPONSORED_EXECUTION_REVERTED'
  | 'SPONSOR_DECLINED_AT_EXECUTION'
  | 'SPONSORED_FEE_ATTRIBUTION_UNRESOLVED'
  | 'SELF_PAID_STANDARD_TX'
  | 'SELF_PAID_REVERTED_TX';

export interface FeeAttribution {
  txHash: string;
  explorerUrl: string;
  blockNumber: bigint;
  transactionIndex: number;
  type: string;
  isSponsored: boolean;
  status: 'SUCCESS' | 'REVERTED';
  statusRaw: number;
  sender: string;
  to: string | null;
  payer: string | null;
  gasLimit: bigint | null;
  gasUsed: bigint;
  effectiveGasPriceGwei: string;
  actualGasFeeWei: bigint;
  actualGasFeePros: string;
  senderDeltaWei: bigint | null;
  senderDeltaPros: string | null;
  senderDeltaSource: string;
  feeBearer: FeeBearer;
  classification: Classification;
  sponsorApproved: boolean | null;
  sponsorDecisionSource: string | null;
  sponsorLogs: unknown[];
  quotaBeforeWei: bigint | null;
  quotaAfterWei: bigint | null;
  quotaDeltaWei: bigint | null;
}
