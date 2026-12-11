// Public SDK surface for pharos-sponsored-preflight.
export { defaultConfig, explorerTxUrl, explorerAddressUrl } from './config.js';
export type { AppConfig } from './config.js';
export type { PreflightInput, PreflightResult, RuleStatus, GasPlan, QuotaState, SponsorState, BalanceSnapshot, FeeAttribution } from './types.js';
export { AtlanticRpc } from './rpc/client.js';
export { signSponsoredTransaction, senderDigest, payerDigest, encodeSponsoredTransaction, decodeSponsoredTransaction, WILLPAY_SIGNATURE, WILLPAY_SELECTOR, TX_TYPE_0X53 } from './tx53/encode.js';
export { sizeSponsoredGas } from './preflight/gas.js';
export { runPreflight, decide, forecastBurn, payerDataClaimedAddress } from './preflight/rules.js';
export { checkAndSend } from './send.js';
export { explainReceipt, explainInWords, decodeSponsorLogs, snapshotBalances } from './receipts/attribute.js';
export { samplePool, analyseSamples } from './monitor/pool.js';
export { runConcurrencyProbe } from './concurrency/probe.js';
export { writeEvidence, runId } from './evidence/writer.js';
export { readChallengeQuota, readChallengeSponsorState, previewChallengeDecision, previewWillPay, readRegistryLocked } from './sponsor.js';
