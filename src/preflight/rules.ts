// Ten preflight rules P01-P10.
// A rule returns UNKNOWN when its data source is missing; UNKNOWN is never
// a silent PASS. A send is blocked on any FAIL, and on any UNKNOWN unless
// the caller passes --allow-unknown (the override is logged).
// P02/P08 use ChallengeSponsor.checkPayment and remainingBudgetWei (see
// RESEARCH-STEP2.md section 6.2 corrections to PLAN.md).
import { ethers } from 'ethers';
import {
  CHALLENGE_SPONSOR, FAUCET_SPONSOR, REFERENCE_APP, TARGETED_SPONSOR,
} from '../config.js';
import type { AtlanticRpc } from '../rpc/client.js';
import type { AppConfig } from '../config.js';
import type { PreflightInput, PreflightResult, RuleStatus } from '../types.js';
import {
  challengeIface, faucetIface, isSameAddress, previewChallengeDecision,
  previewWillPay, readChallengeQuota, readChallengeSponsorState, readRegistryLocked,
} from '../sponsor.js';
import { sizeSponsoredGas } from './gas.js';

export interface RuleContext {
  rpc: AtlanticRpc;
  config: AppConfig;
  input: PreflightInput;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  estimatedGas: bigint | null;
  estimationError: string | null;
}

function res(code: string, name: string, status: RuleStatus, message: string, evidence?: Record<string, string>): PreflightResult {
  return { code, name, status, message, evidence };
}

function selectorOf(data: string): string {
  return data && data.length >= 10 ? data.slice(0, 10).toLowerCase() : '';
}

/** Decode a payerData that ABI-encodes (address, uint256) as the kit kata does. */
export function payerDataClaimedAddress(payerData: string): string | null {
  try {
    if (!payerData || payerData === '0x' || payerData.length < 66) return null;
    const decoded = ethers.AbiCoder.defaultAbiCoder().decode(['address', 'uint256'], payerData);
    return (decoded[0] as string).toLowerCase();
  } catch {
    return null;
  }
}

export async function runPreflight(
  rpc: AtlanticRpc,
  config: AppConfig,
  input: PreflightInput,
  opts: { explicitGasLimit?: bigint | null } = {},
): Promise<{ results: PreflightResult[]; gasLimit: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; estimatedGas: bigint | null; estimationError: string | null; sponsorPreview: unknown }> {
  const from = ethers.getAddress(input.from);
  const to = ethers.getAddress(input.to);
  const payer = ethers.getAddress(input.payer);
  const payerData = input.payerData ?? '0x';
  const value = input.value ?? 0n;
  const results: PreflightResult[] = [];

  // ---- Size gas first: every later rule needs gasLimit and maxFeePerGas. ----
  const sponsorState = isSameAddress(payer, config.challengeSponsor)
    ? await readChallengeSponsorState(rpc, payer)
    : null;
  const gasCeiling = sponsorState?.maxGasLimitPerTx ?? null;
  // Read the sender budget before sizing, so the sizer can cap the
  // auto-sized limit at remainingBudgetWei / maxFeePerGas (P08 re-reads
  // the budget afterwards for the decision itself).
  const quotaBefore = isSameAddress(payer, config.challengeSponsor)
    ? await readChallengeQuota(rpc, payer, from)
    : null;
  const gas = await sizeSponsoredGas(
    rpc,
    {
      from, to, data: input.data, value, payer, payerData,
      estimateGasCeiling: gasCeiling,
      maxGasLimit: gasCeiling,
      remainingBudgetWei: quotaBefore?.remainingWei ?? null,
    },
    config,
    opts.explicitGasLimit ?? input.gasLimit ?? null,
  );
  const gasLimit = gas.gasLimit;
  const maxFeePerGas = input.maxFeePerGas ?? gas.maxFeePerGas;
  const maxPriorityFeePerGas = input.maxPriorityFeePerGas ?? gas.maxPriorityFeePerGas;

  // ---- P01 Activation ----
  try {
    const [balanceHex, latestHex] = await Promise.all([
      rpc.call('eth_getBalance', [from, 'latest']),
      rpc.call('eth_getTransactionCount', [from, 'latest']),
    ]);
    const balance = BigInt(balanceHex as string);
    const nonce = BigInt(latestHex as string);
    if (nonce > 0n || balance > 0n) {
      results.push(res('P01', 'Activation', 'PASS',
        `Sender exists on-chain (nonce ${nonce}, balance ${ethers.formatEther(balance)}).`,
        { nonce: nonce.toString(), balanceWei: balance.toString() }));
    } else {
      results.push(res('P01', 'Activation', 'FAIL',
        'Sender has nonce 0 and balance 0: not activated. Fund it once (faucet) before sending.'));
    }
  } catch (err) {
    results.push(res('P01', 'Activation', 'UNKNOWN',
      `Activation could not be read: ${String((err as Error)?.message || err).slice(0, 160)}`));
  }

  // ---- P02 Allowlist ----
  if (isSameAddress(payer, config.challengeSponsor) && sponsorState && !sponsorState.error) {
    const sel = selectorOf(input.data);
    if (isSameAddress(to, sponsorState.allowedTarget ?? '') && sel === (sponsorState.allowedSelector ?? '').toLowerCase()) {
      results.push(res('P02', 'Allowlist', 'PASS',
        `Target ${to} and selector ${sel} match ChallengeSponsor allowlist.`,
        { allowedTarget: sponsorState.allowedTarget ?? '', allowedSelector: sponsorState.allowedSelector ?? '' }));
    } else {
      results.push(res('P02', 'Allowlist', 'FAIL',
        `Target ${to} / selector ${sel} is not on the ChallengeSponsor allowlist (target ${sponsorState.allowedTarget}, selector ${sponsorState.allowedSelector}).`,
        { allowedTarget: sponsorState.allowedTarget ?? '', allowedSelector: sponsorState.allowedSelector ?? '' }));
    }
  } else if (isSameAddress(payer, config.targetedSponsor)) {
    try {
      const iface = new ethers.Interface(['function sponsoredTarget(address target) view returns (address)']);
      const raw = await rpc.call('eth_call', [
        { to: payer, data: iface.encodeFunctionData('sponsoredTarget', [to]) }, 'latest',
      ]);
      const [allowed] = iface.decodeFunctionResult('sponsoredTarget', raw as string);
      results.push(isSameAddress(allowed as string, to)
        ? res('P02', 'Allowlist', 'PASS', `Target ${to} is allowlisted on TargetedSponsor.`)
        : res('P02', 'Allowlist', 'FAIL', `Target ${to} is not allowlisted on TargetedSponsor.`));
    } catch (err) {
      results.push(res('P02', 'Allowlist', 'UNKNOWN', `TargetedSponsor allowlist could not be read: ${String((err as Error)?.message || err).slice(0, 160)}`));
    }
  } else {
    results.push(res('P02', 'Allowlist', 'UNKNOWN',
      `No allowlist source for payer ${payer}: this sponsor publishes no on-chain allowlist read.`));
  }

  // ---- P03 Gas cap ----
  if (sponsorState && sponsorState.maxGasLimitPerTx !== null && !sponsorState.error) {
    const cap = sponsorState.maxGasLimitPerTx;
    results.push(gasLimit <= cap
      ? res('P03', 'Gas cap', 'PASS', `Gas limit ${gasLimit} is at or below the sponsor cap ${cap}.`, { gasLimit: gasLimit.toString(), cap: cap.toString() })
      : res('P03', 'Gas cap', 'FAIL', `Gas limit ${gasLimit} exceeds the sponsor cap ${cap}. Lower it before signing.`, { gasLimit: gasLimit.toString(), cap: cap.toString() }));
  } else {
    results.push(res('P03', 'Gas cap', 'UNKNOWN', 'Sponsor gas cap could not be read from the chain.'));
  }

  // ---- P04 Value zero ----
  results.push(value === 0n
    ? res('P04', 'Value zero', 'PASS', 'Transaction value is 0.')
    : res('P04', 'Value zero', 'FAIL', `Transaction value is ${value} wei. ChallengeSponsor only sponsors zero-value calls; a nonzero value is declined and the sender pays.`));

  // ---- P05 Payer identity ----
  const claimed = payerDataClaimedAddress(payerData);
  if (payerData === '0x' || !claimed) {
    results.push(res('P05', 'Payer identity', 'PASS',
      payerData === '0x'
        ? 'payerData is empty: no identity claim to spoof.'
        : 'payerData does not decode as an (address, uint256) identity claim.'));
  } else if (claimed === from.toLowerCase()) {
    results.push(res('P05', 'Payer identity', 'PASS', `payerData names the sender ${from} itself.`));
  } else {
    results.push(res('P05', 'Payer identity', 'FAIL',
      `SPOOF: payerData names ${claimed}, but the sender is ${from}. willPay trusts msg.sender, not payerData, so this cannot steal another account's quota.`,
      { claimed, sender: from.toLowerCase() }));
  }

  // ---- P06 Voucher ----
  if (isSameAddress(payer, config.challengeSponsor)) {
    results.push(payerData === '0x'
      ? res('P06', 'Voucher', 'PASS', 'ChallengeSponsor expects empty payerData; none was supplied.')
      : res('P06', 'Voucher', 'FAIL', 'ChallengeSponsor expects empty payerData. A non-empty payerData is ignored by its policy and is treated as suspicious input.'));
  } else {
    results.push(res('P06', 'Voucher', 'UNKNOWN',
      `Voucher rules for payer ${payer} are not published on-chain; payerData is passed through unverified.`));
  }

  // ---- P07 Dry run ----
  try {
    await rpc.call('eth_call', [
      {
        from, to, data: input.data || '0x',
        value: ethers.toQuantity(value),
        gas: ethers.toQuantity(gasLimit),
        maxFeePerGas: ethers.toQuantity(maxFeePerGas),
        maxPriorityFeePerGas: ethers.toQuantity(maxPriorityFeePerGas),
        payer, payerData,
      },
      'latest',
    ]);
    results.push(res('P07', 'Dry run', 'PASS',
      'eth_call with payer/payerData succeeded: the target call is predicted to succeed.',
      { estimatedGas: gas.estimatedGas?.toString() ?? 'null' }));
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    if (/revert|ZeroInput|execution reverted/i.test(msg)) {
      results.push(res('P07', 'Dry run', 'FAIL',
        `Predicted application revert: ${msg.slice(0, 200)}. An approved sponsored call that reverts still burns quota and payer gas, so do not send this.`,
        { revertReason: msg.slice(0, 200) }));
    } else {
      results.push(res('P07', 'Dry run', 'UNKNOWN', `Dry run could not be completed: ${msg.slice(0, 160)}`));
    }
  }

  // ---- P08 Quota ----
  if (isSameAddress(payer, config.challengeSponsor)) {
    const quota = await readChallengeQuota(rpc, payer, from);
    const reserve = gasLimit * maxFeePerGas;
    if (quota.error || quota.remainingWei === null) {
      results.push(res('P08', 'Quota', 'UNKNOWN', `remainingBudgetWei could not be read: ${quota.error ?? 'empty'}`));
    } else if (quota.remainingWei >= reserve) {
      results.push(res('P08', 'Quota', 'PASS',
        `Remaining budget ${ethers.formatEther(quota.remainingWei)} covers the ${ethers.formatEther(reserve)} reservation (${gasLimit} gas x ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei).`,
        { remainingWei: quota.remainingWei.toString(), reserveWei: reserve.toString() }));
    } else {
      results.push(res('P08', 'Quota', 'FAIL',
        `Remaining budget ${ethers.formatEther(quota.remainingWei)} is below the ${ethers.formatEther(reserve)} reservation. Request a top-up or shrink the gas limit.`,
        { remainingWei: quota.remainingWei.toString(), reserveWei: reserve.toString() }));
    }
  } else if (isSameAddress(payer, config.faucetSponsor)) {
    try {
      const raw = await rpc.call('eth_call', [
        { to: payer, data: faucetIface.encodeFunctionData('allowanceOf', [from]) }, 'latest',
      ]);
      const [remainingWei] = faucetIface.decodeFunctionResult('allowanceOf', raw as string);
      const reserve = gasLimit * maxFeePerGas;
      results.push((remainingWei as bigint) >= reserve
        ? res('P08', 'Quota', 'PASS', `Faucet allowance ${ethers.formatEther(remainingWei as bigint)} covers the ${ethers.formatEther(reserve)} reservation.`)
        : res('P08', 'Quota', 'FAIL', `Faucet allowance ${ethers.formatEther(remainingWei as bigint)} is below the ${ethers.formatEther(reserve)} reservation.`));
    } catch (err) {
      results.push(res('P08', 'Quota', 'UNKNOWN', `Faucet allowance could not be read: ${String((err as Error)?.message || err).slice(0, 160)}`));
    }
  } else {
    results.push(res('P08', 'Quota', 'UNKNOWN', `No quota read exists for payer ${payer}.`));
  }

  // ---- P09 Sponsor funded ----
  try {
    const locked = await readRegistryLocked(rpc, config.sponsorRegistry, payer);
    if (locked === null) {
      results.push(res('P09', 'Sponsor funded', 'UNKNOWN', 'SponsorRegistry locked balance could not be read.'));
    } else {
      const state = sponsorState ?? (isSameAddress(payer, config.challengeSponsor) ? await readChallengeSponsorState(rpc, payer) : null);
      const maxGasPrice = state?.vaultMaxGasPriceWei ?? null;
      const exiting = (state?.vaultPendingExitWei ?? 0n) !== 0n;
      if (exiting) {
        results.push(res('P09', 'Sponsor funded', 'FAIL', 'Sponsor has a pending registry exit: it sponsors nothing new.'));
      } else if (maxGasPrice !== null && maxFeePerGas > maxGasPrice) {
        results.push(res('P09', 'Sponsor funded', 'FAIL',
          `maxFeePerGas ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei exceeds the sponsor cap ${ethers.formatUnits(maxGasPrice, 'gwei')} gwei.`,
          { lockedWei: locked.toString() }));
      } else if (locked === 0n) {
        results.push(res('P09', 'Sponsor funded', 'FAIL', 'Sponsor locked balance in SponsorRegistry is 0.'));
      } else {
        // Honest scope: this checks the locked balance is non-zero, no
        // exit is pending, and the fee cap covers this transaction. It
        // does NOT prove the balance is above the SponsorRegistry water
        // level, because that needs the chain's unpublished
        // max-transactions-per-block parameter (see docs/SPEC.md). The
        // checkPayment preview in P10 is the admission test that would
        // catch a below-water-level sponsor for this exact transaction.
        results.push(res('P09', 'Sponsor funded', 'PASS',
          `Sponsor locked balance ${ethers.formatEther(locked)} is non-zero, no exit is pending, and the fee cap covers this transaction. Water level itself is not computed: its block parameter is unpublished.`,
          { lockedWei: locked.toString() }));
      }
    }
  } catch (err) {
    results.push(res('P09', 'Sponsor funded', 'UNKNOWN', `Sponsor funding could not be read: ${String((err as Error)?.message || err).slice(0, 160)}`));
  }

  // ---- P10 Sponsor preview (checkPayment / willPay) ----
  let sponsorPreview: unknown = null;
  const previewCtx = {
    chainId: 688689n, sender: from, nonce: 0n, gasLimit, maxFeePerGas,
    maxPriorityFeePerGas, to, value, data: input.data, payerData,
  };
  try {
    const [nonceHex] = await Promise.all([rpc.call('eth_getTransactionCount', [from, 'pending'])]);
    previewCtx.nonce = BigInt(nonceHex as string);
  } catch {
    // nonce stays 0; preview is best-effort and reported as UNKNOWN on failure below
  }
  if (isSameAddress(payer, config.challengeSponsor)) {
    const preview = await previewChallengeDecision(rpc, payer, previewCtx);
    sponsorPreview = preview;
    if (preview.error) {
      results.push(res('P10', 'Sponsor preview', 'UNKNOWN', `checkPayment preview failed: ${preview.error}`));
    } else if (preview.approved) {
      const afterWei = preview.remainingWei - preview.reserveWei;
      results.push(res('P10', 'Sponsor preview', 'PASS',
        `checkPayment decision: Approved. Reserve ${ethers.formatEther(preview.reserveWei)} from remaining ${ethers.formatEther(preview.remainingWei)}, leaving ${ethers.formatEther(afterWei)}.`,
        { decision: preview.decision, reserveWei: preview.reserveWei.toString(), remainingAfterWei: afterWei.toString() }));
    } else {
      results.push(res('P10', 'Sponsor preview', 'FAIL',
        `checkPayment decision: ${preview.decision}. The sponsor will decline this exact transaction at execution; the sender would pay the decline gas.`,
        { decision: preview.decision }));
    }
  } else {
    const preview = await previewWillPay(rpc, payer, previewCtx);
    sponsorPreview = preview;
    if (preview.error) {
      results.push(res('P10', 'Sponsor preview', 'UNKNOWN', `willPay preview failed: ${preview.error}`));
    } else if (preview.willing === true) {
      results.push(res('P10', 'Sponsor preview', 'PASS', 'willPay preview returned true for this exact context.'));
    } else {
      results.push(res('P10', 'Sponsor preview', 'FAIL', 'willPay preview returned false for this exact context.'));
    }
  }

  void REFERENCE_APP;
  void TARGETED_SPONSOR;
  void FAUCET_SPONSOR;
  return {
    results, gasLimit, maxFeePerGas, maxPriorityFeePerGas,
    estimatedGas: gas.estimatedGas, estimationError: gas.estimationError, sponsorPreview,
  };
}

/** Plain-language decision from a rule set. */
export function decide(results: PreflightResult[]): { decision: string; reason: string } {
  const fails = results.filter((r) => r.status === 'FAIL');
  const unknowns = results.filter((r) => r.status === 'UNKNOWN');
  if (fails.length > 0) {
    return {
      decision: `BLOCK_${fails[0].code}`,
      reason: fails.map((f) => `${f.code} ${f.name}: ${f.message}`).join(' | '),
    };
  }
  if (unknowns.length > 0) {
    return {
      decision: 'UNKNOWN',
      reason: `Cannot prove safety: ${unknowns.map((u) => `${u.code} ${u.name}`).join(', ')}. Use --allow-unknown to override (logged).`,
    };
  }
  return { decision: 'APPROVE', reason: 'All ten rules passed.' };
}

/** Quota burn forecast from a remaining budget and per-call reservations. */
export function forecastBurn(remainingWei: bigint, reservePerSuccessWei: bigint, reservePerRevertWei: bigint): {
  remainingPros: string; successCallsLeft: string; revertCallsLeft: string;
} {
  const successLeft = reservePerSuccessWei > 0n ? (remainingWei / reservePerSuccessWei).toString() : 'n/a';
  const revertLeft = reservePerRevertWei > 0n ? (remainingWei / reservePerRevertWei).toString() : 'n/a';
  return {
    remainingPros: ethers.formatEther(remainingWei),
    successCallsLeft: successLeft,
    revertCallsLeft: revertLeft,
  };
}
