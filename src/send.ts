// Send path: preflight -> sign -> broadcast -> receipt -> attribution.
// Nothing is broadcast while a FAIL rule stands, or while an UNKNOWN rule
// stands without --allow-unknown. Overrides are logged in the result.
import { ethers } from 'ethers';
import type { AppConfig } from './config.js';
import type { AtlanticRpc } from './rpc/client.js';
import type { PreflightInput } from './types.js';
import { decide, runPreflight } from './preflight/rules.js';
import { signSponsoredTransaction } from './tx53/encode.js';
import { explainReceipt, snapshotBalances } from './receipts/attribute.js';

export interface SendOptions {
  broadcast: boolean;
  force?: boolean;
  allowUnknown?: boolean;
  explicitGasLimit?: bigint | null;
  wallet: ethers.Wallet;
}

export async function checkAndSend(
  rpc: AtlanticRpc,
  config: AppConfig,
  input: PreflightInput,
  opts: SendOptions,
) {
  const preflight = await runPreflight(rpc, config, input, {
    explicitGasLimit: opts.explicitGasLimit ?? input.gasLimit ?? null,
  });
  const decision = decide(preflight.results);
  const fails = preflight.results.filter((r) => r.status === 'FAIL');
  const unknowns = preflight.results.filter((r) => r.status === 'UNKNOWN');
  const overrides: string[] = [];
  let blocked = false;
  if (fails.length > 0 && !opts.force) blocked = true;
  if (fails.length > 0 && opts.force) overrides.push(`FORCE override of FAIL rules: ${fails.map((f) => f.code).join(', ')}`);
  if (unknowns.length > 0 && !opts.allowUnknown) blocked = true;
  if (unknowns.length > 0 && opts.allowUnknown) overrides.push(`ALLOW-UNKNOWN override of: ${unknowns.map((u) => u.code).join(', ')}`);

  const before = await snapshotBalances(rpc, config, input.from, input.payer);
  const nonce = before.pendingNonce;
  const signed = signSponsoredTransaction(opts.wallet, {
    chainId: 688689n,
    nonce,
    maxPriorityFeePerGas: preflight.maxPriorityFeePerGas,
    maxFeePerGas: preflight.maxFeePerGas,
    gasLimit: preflight.gasLimit,
    to: input.to,
    value: input.value ?? 0n,
    data: input.data,
    accessList: [],
    payer: input.payer,
    payerData: input.payerData ?? '0x',
  });

  const result: Record<string, unknown> = {
    decision: decision.decision,
    decisionReason: decision.reason,
    rules: preflight.results,
    blocked,
    overrides,
    gasLimit: preflight.gasLimit.toString(),
    maxFeePerGas: preflight.maxFeePerGas.toString(),
    upfrontReserveWei: (preflight.gasLimit * preflight.maxFeePerGas).toString(),
    precomputedTxHash: signed.hash,
    snapshotBefore: serialiseSnapshot(before),
  };

  if (blocked || !opts.broadcast) {
    result.outcome = blocked ? 'BLOCKED_BY_PREFLIGHT' : 'PREVIEW_ONLY';
    return result;
  }

  try {
    result.broadcastHash = await rpc.call('eth_sendRawTransaction', [signed.raw]);
  } catch (err) {
    result.outcome = 'REJECTED_BEFORE_INCLUSION';
    result.rpcError = scrubError(err, signed.hash);
    result.snapshotAfter = serialiseSnapshot(await snapshotBalances(rpc, config, input.from, input.payer));
    return result;
  }

  const receipt = await pollReceipt(rpc, signed.hash, config.receiptTimeoutSeconds);
  const after = await snapshotBalances(rpc, config, input.from, input.payer);
  result.snapshotAfter = serialiseSnapshot(after);
  if (!receipt) {
    result.outcome = 'INCONCLUSIVE_TIMEOUT';
    result.note = `No receipt within ${config.receiptTimeoutSeconds}s. Run: preflight explain ${signed.hash}`;
    return result;
  }
  result.outcome = 'INCLUDED';
  result.forensics = await explainReceipt(rpc, config, signed.hash, { before, after });
  return result;
}

async function pollReceipt(rpc: AtlanticRpc, hash: string, timeoutSeconds: number): Promise<unknown> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  while (Date.now() < deadline) {
    const receipt = await rpc.call('eth_getTransactionReceipt', [hash]);
    if (receipt) return receipt;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

/** Redact any 64-hex string except the transaction hash itself. */
export function scrubError(err: unknown, allowedHash: string): { code: string; message: string } {
  const raw = String((err as { error?: { message?: string } })?.error?.message || (err as Error)?.message || err);
  const scrubbed = raw.replace(/(?:0x)?[0-9a-fA-F]{64,}/g, (m) => {
    const norm = m.startsWith('0x') ? m.toLowerCase() : `0x${m.toLowerCase()}`;
    return norm === allowedHash.toLowerCase() ? m : '[REDACTED_HEX]';
  });
  return { code: String((err as { code?: unknown })?.code ?? 'RPC_OR_EXEC_ERROR'), message: scrubbed.slice(0, 600) };
}

export function serialiseSnapshot(s: Awaited<ReturnType<typeof snapshotBalances>>): Record<string, unknown> {
  return {
    address: s.address,
    balanceWei: s.balanceWei.toString(),
    balancePros: s.balancePros,
    latestNonce: s.latestNonce.toString(),
    pendingNonce: s.pendingNonce.toString(),
    blockNumber: s.blockNumber?.toString() ?? null,
    challengeQuota: s.challengeQuota
      ? {
          remainingWei: s.challengeQuota.remainingWei?.toString() ?? null,
          remainingPros: s.challengeQuota.remainingPros,
          granted: s.challengeQuota.granted,
          blockNumber: s.challengeQuota.blockNumber?.toString() ?? null,
        }
      : null,
  };
}

export function toJson(value: unknown): string {
  return JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
}
