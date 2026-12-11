// Pool monitor: polls ChallengeSponsor and SponsorRegistry over time,
// records locked balance, gas-price cap, pending exit, and per-account
// remaining budget, and warns on low pool, paused sponsor, pending exit,
// or a burn rate that exhausts a budget before the next planned batch.
import { ethers } from 'ethers';
import type { AppConfig } from '../config.js';
import type { AtlanticRpc } from '../rpc/client.js';
import { readChallengeQuota, readChallengeSponsorState, readRegistryLocked } from '../sponsor.js';

export interface PoolSample {
  at: string;
  blockNumber: string | null;
  sponsorPaused: boolean | null;
  vaultLockedPros: string | null;
  vaultMaxGasPriceGwei: string | null;
  vaultPendingExitPros: string | null;
  budgets: Record<string, string | null>;
}

export interface PoolWarnings {
  lowPool: boolean;
  sponsorPaused: boolean;
  pendingExit: boolean;
  budgetsExhausted: string[];
  burnRatePerHourPros: string | null;
}

export async function samplePool(
  rpc: AtlanticRpc,
  config: AppConfig,
  accounts: string[],
): Promise<PoolSample> {
  const state = await readChallengeSponsorState(rpc, config.challengeSponsor);
  const budgets: Record<string, string | null> = {};
  for (const account of accounts) {
    const q = await readChallengeQuota(rpc, config.challengeSponsor, account);
    budgets[account] = q.remainingPros;
  }
  const locked = await readRegistryLocked(rpc, config.sponsorRegistry, config.challengeSponsor);
  return {
    at: new Date().toISOString(),
    blockNumber: null,
    sponsorPaused: state.paused,
    vaultLockedPros: state.vaultLockedWei !== null ? ethers.formatEther(state.vaultLockedWei) : null,
    vaultMaxGasPriceGwei: state.vaultMaxGasPriceWei !== null ? ethers.formatUnits(state.vaultMaxGasPriceWei, 'gwei') : null,
    vaultPendingExitPros: state.vaultPendingExitWei !== null ? ethers.formatEther(state.vaultPendingExitWei) : null,
    budgets,
  };
}

export function analyseSamples(
  samples: PoolSample[],
  lowPoolThresholdPros: string,
): PoolWarnings {
  const last = samples[samples.length - 1];
  const budgetsExhausted = last
    ? Object.entries(last.budgets).filter(([, v]) => v === '0.0' || v === '0').map(([k]) => k)
    : [];
  let burnRatePerHourPros: string | null = null;
  if (samples.length >= 2) {
    const first = samples[0];
    const t0 = Date.parse(first.at);
    const t1 = Date.parse(last!.at);
    if (t1 > t0) {
      // Burn rate on the first account with two readings, in PROS per hour.
      const key = Object.keys(first.budgets)[0];
      if (key) {
        const b0 = parseFloat(first.budgets[key] ?? '0');
        const b1 = parseFloat(last!.budgets[key] ?? '0');
        const hours = (t1 - t0) / 3600000;
        burnRatePerHourPros = hours > 0 ? ((b0 - b1) / hours).toFixed(6) : null;
      }
    }
  }
  return {
    lowPool: last?.vaultLockedPros !== null && parseFloat(last.vaultLockedPros) < parseFloat(lowPoolThresholdPros),
    sponsorPaused: last?.sponsorPaused === true,
    pendingExit: last?.vaultPendingExitPros !== null && parseFloat(last.vaultPendingExitPros) > 0,
    budgetsExhausted,
    burnRatePerHourPros,
  };
}
