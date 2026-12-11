// Type 0x53 sponsored transaction encoder / decoder / signer.
// Derived ONLY from the official starter kit skill
// (skills/pharos-sponsored-tx/SKILL.md, Atlantic v0.19.0) and its
// lib/sponsored_tx.js (Apache-2.0, code-tsao). No field layout is guessed:
// envelope is 0x53 || rlp([chainId, nonce, maxPriorityFeePerGas,
// maxFeePerGas, gasLimit, to, value, data, accessList, payer, payerData,
// yParity, r, s]); willPay selector 0x1e0cf379.
import { ethers } from 'ethers';

export const TX_TYPE = 0x53;
export const TX_TYPE_0X53 = 0x53;
export const WILLPAY_SIGNATURE =
  'willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))';
export const WILLPAY_SELECTOR = '0x1e0cf379';

export interface SponsoredTxFields {
  chainId: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: string;
  value: bigint;
  data: string;
  accessList: { address: string; storageKeys: string[] }[];
  payer: string;
  payerData: string;
}

export function rlpUint(value: bigint | number | string): string {
  const n = BigInt(value);
  if (n < 0n) throw new Error(`Negative value cannot be RLP-encoded: ${value}`);
  if (n === 0n) return '0x';
  let hex = n.toString(16);
  if (hex.length % 2 !== 0) hex = '0' + hex;
  return '0x' + hex;
}

/** RLP signature scalars are minimal integers; leading zero bytes are stripped. */
export function rlpSignatureScalar(hex32: string): string {
  return rlpUint(BigInt(hex32));
}

function rlpAddress(address: string | null | undefined): string {
  if (!address) return '0x';
  return ethers.getAddress(address).toLowerCase();
}

function rlpAccessList(
  accessList: SponsoredTxFields['accessList'],
): [string, string[]][] {
  return (accessList || []).map(({ address, storageKeys }) => [
    rlpAddress(address),
    (storageKeys || []).map((k) => ethers.hexlify(ethers.zeroPadValue(k, 32))),
  ]);
}

export function senderDigest(tx: SponsoredTxFields, payerDataBytes: Uint8Array): string {
  const payload = ethers.encodeRlp([
    rlpUint(tx.chainId),
    rlpUint(tx.nonce),
    rlpUint(tx.maxPriorityFeePerGas),
    rlpUint(tx.maxFeePerGas),
    rlpUint(tx.gasLimit),
    rlpAddress(tx.to),
    rlpUint(tx.value ?? 0n),
    ethers.hexlify(tx.data || '0x'),
    rlpAccessList(tx.accessList),
    rlpAddress(tx.payer),
    ethers.hexlify(payerDataBytes),
  ]);
  return ethers.keccak256(ethers.concat([new Uint8Array([TX_TYPE]), payload]));
}

function signDigest(wallet: ethers.Wallet, digest: string) {
  const sig = ethers.Signature.from(wallet.signingKey.sign(digest));
  return { r: sig.r, s: sig.s, yParity: sig.yParity };
}

/**
 * EOA payer digest (kit skill): keccak256(0x53 || 0x00 || rlp([chainId,
 * sender, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value,
 * data])). The 0x00 after 0x53 is a domain separator. The signature is
 * bound to one sender and one transaction and cannot be replayed.
 */
export function payerDigest(
  chainId: bigint,
  sender: string,
  nonce: bigint,
  maxPriorityFeePerGas: bigint,
  maxFeePerGas: bigint,
  gasLimit: bigint,
  to: string,
  value: bigint,
  data: string,
): string {
  const payload = ethers.encodeRlp([
    rlpUint(chainId),
    rlpAddress(sender),
    rlpUint(nonce),
    rlpUint(maxPriorityFeePerGas),
    rlpUint(maxFeePerGas),
    rlpUint(gasLimit),
    rlpAddress(to),
    rlpUint(value),
    ethers.hexlify(data || '0x'),
  ]);
  return ethers.keccak256(ethers.concat([new Uint8Array([TX_TYPE, 0x00]), payload]));
}

function encodeEnvelope(
  filled: SponsoredTxFields,
  payer: string,
  payerData: Uint8Array,
  sig: { r: string; s: string; yParity: number },
): string {
  return ethers.hexlify(ethers.concat([
    new Uint8Array([TX_TYPE]),
    ethers.encodeRlp([
      rlpUint(filled.chainId),
      rlpUint(filled.nonce),
      rlpUint(filled.maxPriorityFeePerGas),
      rlpUint(filled.maxFeePerGas),
      rlpUint(filled.gasLimit),
      rlpAddress(filled.to),
      rlpUint(filled.value),
      ethers.hexlify(filled.data),
      rlpAccessList(filled.accessList),
      rlpAddress(payer),
      ethers.hexlify(payerData),
      rlpUint(sig.yParity),
      rlpSignatureScalar(sig.r),
      rlpSignatureScalar(sig.s),
    ]),
  ]));
}

/** Encode a signed 0x53 envelope from its fields and signature. */
export function encodeSponsoredTransaction(
  tx: SponsoredTxFields,
  sig: { r: string; s: string; yParity: number },
): string {
  const filled: SponsoredTxFields = {
    ...tx, value: tx.value ?? 0n, data: tx.data ?? '0x',
    accessList: tx.accessList ?? [], payerData: tx.payerData ?? '0x',
  };
  return encodeEnvelope(filled, ethers.getAddress(filled.payer), ethers.getBytes(filled.payerData), sig);
}

/**
 * Offline-signs a 0x53 transaction for a contract payer. Only the sender
 * signs the envelope; payer authorisation runs on-chain via willPay.
 */
export function signSponsoredTransaction(
  senderWallet: ethers.Wallet,
  tx: SponsoredTxFields,
): { raw: string; hash: string; sender: string; payer: string; payerData: string; signature: ethers.Signature } {
  if (!tx.payer) throw new Error('Contract payer address is required');
  const filled: SponsoredTxFields = {
    ...tx,
    value: tx.value ?? 0n,
    data: tx.data ?? '0x',
    accessList: tx.accessList ?? [],
    payerData: tx.payerData ?? '0x',
  };
  if (filled.chainId !== 688689n) throw new Error(`Expected Pharos Atlantic chainId 688689, got ${filled.chainId}`);
  const payer = ethers.getAddress(filled.payer);
  if (payer === ethers.ZeroAddress) throw new Error('payer must not be the zero address');
  const payerData = ethers.getBytes(filled.payerData);
  const digest = senderDigest(filled, payerData);
  const signature = ethers.Signature.from(senderWallet.signingKey.sign(digest));
  const { r, s, yParity } = signature;
  const raw = encodeEnvelope(filled, payer, payerData, { r, s, yParity });
  const rawBytes = ethers.getBytes(raw);
  return {
    raw,
    hash: ethers.keccak256(rawBytes),
    sender: senderWallet.address,
    payer,
    payerData: ethers.hexlify(payerData),
    signature,
  };
}

export interface DecodedSponsoredTx extends SponsoredTxFields {
  type: '0x53';
  hash: string;
  sender: string;
  upfrontMaxCostWei: bigint;
}

export function decodeSponsoredTransaction(rawHex: string): DecodedSponsoredTx {
  const bytes = ethers.getBytes(rawHex);
  if (bytes.length < 2 || bytes[0] !== TX_TYPE) {
    throw new Error(`Expected type 0x53 prefix, got 0x${bytes[0]?.toString(16) ?? 'empty'}`);
  }
  const fields = ethers.decodeRlp(ethers.hexlify(bytes.slice(1))) as string[];
  if (!Array.isArray(fields) || fields.length !== 14) {
    throw new Error(`Expected 14 RLP fields in 0x53 envelope, got ${fields?.length}`);
  }
  const toBig = (hex: string): bigint => (hex === '0x' ? 0n : BigInt(hex));
  const preimage = ethers.keccak256(
    ethers.concat([new Uint8Array([TX_TYPE]), ethers.encodeRlp(fields.slice(0, 11))]),
  );
  const yParity = Number(toBig(fields[11]));
  const r = ethers.zeroPadValue(fields[12] === '0x' ? '0x00' : fields[12], 32);
  const s = ethers.zeroPadValue(fields[13] === '0x' ? '0x00' : fields[13], 32);
  const sender = ethers.recoverAddress(preimage, { r, s, yParity: yParity as 0 | 1 });
  return {
    type: '0x53',
    hash: ethers.keccak256(bytes),
    chainId: toBig(fields[0]),
    nonce: toBig(fields[1]),
    maxPriorityFeePerGas: toBig(fields[2]),
    maxFeePerGas: toBig(fields[3]),
    gasLimit: toBig(fields[4]),
    to: fields[5] === '0x' ? '' : ethers.getAddress(fields[5]),
    value: toBig(fields[6]),
    data: fields[7],
    accessList: fields[8] as unknown as { address: string; storageKeys: string[] }[],
    payer: ethers.getAddress(fields[9]),
    payerData: fields[10],
    sender,
    upfrontMaxCostWei: toBig(fields[4]) * toBig(fields[3]),
  };
}
