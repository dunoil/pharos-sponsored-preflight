// Unit tests: sponsor log decoding and receipt classification inputs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { decodeSponsorLogs, TOPIC_CHALLENGE_QUOTA_RESERVED } from '../../src/receipts/attribute.js';

describe('decodeSponsorLogs()', () => {
  it('decodes a QuotaReserved log', () => {
    const sender = '0x62dD96f93A398D608417D6EE9690fc292Ca27757';
    const coder = ethers.AbiCoder.defaultAbiCoder();
    const logs = [{
      address: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
      topics: [
        TOPIC_CHALLENGE_QUOTA_RESERVED,
        ethers.zeroPadValue(sender, 32),
        ethers.zeroPadValue('0x05', 32),
      ],
      data: coder.encode(['uint256', 'uint256'], [1500000000000000n, 18500000000000000n]),
    }];
    const decoded = decodeSponsorLogs(logs as never[]);
    assert.equal(decoded.length, 1);
    assert.equal(decoded[0].kind, 'CHALLENGE_QUOTA_RESERVED');
    assert.equal(decoded[0].sender?.toLowerCase(), sender.toLowerCase());
    assert.equal(decoded[0].nonce, 5n);
    assert.equal(decoded[0].reservedWei, 1500000000000000n);
    assert.equal(decoded[0].remainingWei, 18500000000000000n);
  });

  it('ignores unrelated logs', () => {
    const logs = [{
      address: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
      topics: [ethers.id('Transfer(address,address,uint256)')],
      data: '0x' + '00'.repeat(32),
    }];
    assert.equal(decodeSponsorLogs(logs as never[]).length, 0);
  });

  it('the topic hash matches the kit forensics constant', () => {
    assert.equal(
      TOPIC_CHALLENGE_QUOTA_RESERVED,
      ethers.id('QuotaReserved(address,uint64,uint256,uint256)'),
    );
  });
});
