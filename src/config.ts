// Pharos Atlantic Testnet constants.
// Sources: Step 2 guide (gist code-tsao/92d422995552b995c03150009f3c9249, read
// 2026-12-11) and the starter kit skill skills/pharos-sponsored-tx/SKILL.md
// (Atlantic v0.19.0). Nothing here is guessed; see docs/SPEC.md.
export const CHAIN_ID = 688689n;
export const NATIVE_SYMBOL = 'PROS';
export const DEFAULT_RPC_URL = 'https://atlantic.dplabs-internal.com';
export const EXPLORER_URL = 'https://atlantic.pharosscan.xyz';

export const SPONSOR_REGISTRY = '0x6971878d08a820dcd2ac83a879752788ade4f6c5';
export const FAUCET_SPONSOR = '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356';
export const TARGETED_SPONSOR = '0x78e4F60a08118F57b63f063bAC296cC38a4adA66';
export const CHALLENGE_SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
export const REFERENCE_APP = '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983';

// willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))
export const WILLPAY_SIGNATURE =
  'willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))';
export const WILLPAY_SELECTOR = '0x1e0cf379';

// run(uint256) on ReferenceApp. Verified live 2026-12-11: the kit preflight
// reported ChallengeSponsor.allowedSelector = 0xa444f5e9.
export const RUN_SELECTOR = '0xa444f5e9';

export const PAYMENT_CONTEXT_TUPLE =
  'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';

export interface AppConfig {
  rpcUrl: string;
  challengeSponsor: string;
  referenceApp: string;
  faucetSponsor: string;
  targetedSponsor: string;
  sponsorRegistry: string;
  /** Fallback gas limit when eth_estimateGas reverts (e.g. run(0)). */
  fallbackGasLimit: bigint;
  /** Buffer applied to a successful estimate, in basis points (12000 = 1.20x). */
  estimateBufferBps: bigint;
  receiptTimeoutSeconds: number;
}

export function defaultConfig(rpcUrl?: string): AppConfig {
  return {
    rpcUrl: rpcUrl || process.env.PHAROS_RPC_URL || DEFAULT_RPC_URL,
    challengeSponsor: CHALLENGE_SPONSOR,
    referenceApp: REFERENCE_APP,
    faucetSponsor: FAUCET_SPONSOR,
    targetedSponsor: TARGETED_SPONSOR,
    sponsorRegistry: SPONSOR_REGISTRY,
    fallbackGasLimit: 150000n,
    estimateBufferBps: 12000n,
    receiptTimeoutSeconds: 90,
  };
}

export function explorerTxUrl(hash: string): string {
  return `${EXPLORER_URL}/tx/${hash}`;
}
export function explorerAddressUrl(address: string): string {
  return `${EXPLORER_URL}/address/${address}`;
}
