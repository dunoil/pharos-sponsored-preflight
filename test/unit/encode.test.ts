// Unit tests: 0x53 encoding, signing, decoding, digests.
// Run: npm run test:unit (node --test on compiled output)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import {
  encodeSponsoredTransaction, decodeSponsoredTransaction,
  senderDigest, signSponsoredTransaction, WILLPAY_SIGNATURE, WILLPAY_SELECTOR,
} from '../../src/tx53/encode.js';

const WALLET = new ethers.Wallet('0x' + '11'.repeat(32));
const PAYER = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
const TARGET = '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983';
const DATA = new ethers.Interface(['function run(uint256 input)']).encodeFunctionData('run', [1n]);

function baseTx(over: Record<string, unknown> = {}) {
  return {
    chainId: 688689n, nonce: 0n, maxPriorityFeePerGas: 0n, maxFeePerGas: 10000000000n,
    gasLimit: 150000n, to: TARGET, value: 0n, data: DATA, accessList: [] as never[],
    payer: PAYER, payerData: '0x', ...over,
  };
}

describe('0x53 encoding', () => {
  it('round-trips through encode/decode with identical fields', () => {
    const signed = signSponsoredTransaction(WALLET, baseTx());
    assert.equal(signed.raw.slice(0, 4), '0x53');
    const decoded = decodeSponsoredTransaction(signed.raw);
    assert.equal(decoded.chainId, 688689n);
    assert.equal(decoded.to.toLowerCase(), TARGET.toLowerCase());
    assert.equal(decoded.payer.toLowerCase(), PAYER.toLowerCase());
    assert.equal(decoded.data.toLowerCase(), DATA.toLowerCase());
    assert.equal(decoded.nonce, 0n);
    assert.equal(decoded.gasLimit, 150000n);
    assert.equal(decoded.maxFeePerGas, 10000000000n);
    assert.equal(decoded.value, 0n);
  });

  it('recovers the sender from the signed envelope', () => {
    const tx = baseTx();
    const signed = signSponsoredTransaction(WALLET, tx);
    const recovered = ethers.recoverAddress(senderDigest(tx, ethers.getBytes('0x')), signed.signature);
    assert.equal(recovered.toLowerCase(), WALLET.address.toLowerCase());
  });

  it('keccak256 of the raw envelope equals the precomputed hash', () => {
    const signed = signSponsoredTransaction(WALLET, baseTx());
    assert.equal(ethers.keccak256(signed.raw), signed.hash);
  });

  it('signs the same fields deterministically only for the same nonce', () => {
    const a = signSponsoredTransaction(WALLET, baseTx({ nonce: 0n }));
    const b = signSponsoredTransaction(WALLET, baseTx({ nonce: 1n }));
    assert.notEqual(a.hash, b.hash);
    assert.notEqual(a.raw, b.raw);
  });

  it('accepts a 65-byte EOA payerData and keeps its leading zeros', () => {
    const payerData = '0x' + '00'.repeat(32) + 'ab'.repeat(33);
    const signed = signSponsoredTransaction(WALLET, baseTx({ payerData }));
    const decoded = decodeSponsoredTransaction(signed.raw);
    assert.equal(decoded.payerData.toLowerCase(), payerData);
  });

  it('rejects malformed envelopes', () => {
    assert.throws(() => decodeSponsoredTransaction('0x02' + '00'.repeat(10)));
    assert.throws(() => decodeSponsoredTransaction('0x53' + '00'.repeat(10)));
    assert.throws(() => decodeSponsoredTransaction('not hex'));
  });

  it('willPay signature and selector match the kit skill', () => {
    assert.equal(WILLPAY_SIGNATURE, 'willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))');
    assert.equal(WILLPAY_SELECTOR, '0x1e0cf379');
    assert.equal(ethers.id(WILLPAY_SIGNATURE).slice(0, 10), WILLPAY_SELECTOR);
  });

  it('rejects a wrong chainId at signing time', () => {
    assert.throws(() => signSponsoredTransaction(WALLET, baseTx({ chainId: 1n })));
  });
});
