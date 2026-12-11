// Unit tests: preflight decision logic, gas sizing maths, fee attribution
// classification, and the UNKNOWN-never-PASS rule. No network access.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { decide, forecastBurn, payerDataClaimedAddress } from '../../src/preflight/rules.js';
import { sizeSponsoredGas } from '../../src/preflight/gas.js';
import { defaultConfig } from '../../src/config.js';
import { explainInWords } from '../../src/receipts/attribute.js';
import type { AtlanticRpc } from '../../src/rpc/client.js';
import type { PreflightResult, FeeAttribution } from '../../src/types.js';

function rule(code: string, status: PreflightResult['status']): PreflightResult {
  return { code, name: code, status, message: `${code} ${status}` };
}

describe('decide()', () => {
  it('approves only when every rule passes', () => {
    const d = decide([rule('P01', 'PASS'), rule('P02', 'PASS')]);
    assert.equal(d.decision, 'APPROVE');
  });

  it('blocks on the first FAIL and names it', () => {
    const d = decide([rule('P01', 'PASS'), rule('P05', 'FAIL'), rule('P07', 'FAIL')]);
    assert.equal(d.decision, 'BLOCK_P05');
    assert.match(d.reason, /P05/);
  });

  it('never returns APPROVE when a rule is UNKNOWN', () => {
    const d = decide([rule('P01', 'PASS'), rule('P02', 'UNKNOWN')]);
    assert.equal(d.decision, 'UNKNOWN');
    assert.match(d.reason, /P02/);
  });

  it('FAIL beats UNKNOWN', () => {
    const d = decide([rule('P02', 'UNKNOWN'), rule('P04', 'FAIL')]);
    assert.equal(d.decision, 'BLOCK_P04');
  });
});

describe('payerDataClaimedAddress()', () => {
  it('decodes an (address, uint256) spoof claim', () => {
    const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
      ['address', 'uint256'],
      ['0x62dD96f93A398D608417D6EE9690fc292Ca27757', 1n],
    );
    assert.equal(
      payerDataClaimedAddress(encoded),
      '0x62dd96f93a398d608417d6ee9690fc292ca27757',
    );
  });

  it('returns null for empty payerData and for non-claim data', () => {
    assert.equal(payerDataClaimedAddress('0x'), null);
    assert.equal(payerDataClaimedAddress('0xdeadbeef'), null);
  });
});

describe('forecastBurn()', () => {
  it('counts how many calls remain from a budget', () => {
    const f = forecastBurn(20000000000000000n, 535000000000000n, 1500000000000000n);
    assert.equal(f.successCallsLeft, '37');
    assert.equal(f.revertCallsLeft, '13');
    assert.equal(f.remainingPros, '0.02');
  });

  it('reports zero calls when the budget is zero', () => {
    const f = forecastBurn(0n, 535000000000000n, 1500000000000000n);
    assert.equal(f.successCallsLeft, '0');
  });
});

describe('sizeSponsoredGas()', () => {
  // Fake RPC: 1 gwei gas price and base fee, estimate 100000 gas.
  // Recommended limit is then 100000 * 1.20 = 120000.
  function fakeRpc(): AtlanticRpc {
    return {
      call: async (method: string) => {
        if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
        if (method === 'eth_gasPrice') return '0x3b9aca00';
        if (method === 'eth_estimateGas') return '0x186a0';
        throw new Error(`unexpected call ${method}`);
      },
    } as unknown as AtlanticRpc;
  }
  const preview = {
    from: '0x62dD96f93A398D608417D6EE9690fc292Ca27757',
    to: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
    data: '0xa444f5e9',
    value: 0n,
    payer: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
    payerData: '0x',
  };

  it('caps the auto-sized limit at maxGasLimitPerTx', async () => {
    const plan = await sizeSponsoredGas(fakeRpc(), { ...preview, maxGasLimit: 50000n }, defaultConfig());
    assert.equal(plan.recommendedGasLimit, 120000n);
    assert.equal(plan.gasLimit, 50000n);
    assert.equal(plan.cappedBy, 'maxGasLimitPerTx');
    assert.equal(plan.upfrontReserveWei, 50000n * 1000000000n);
  });

  it('caps the auto-sized limit at remainingBudgetWei / maxFeePerGas', async () => {
    // 0.00005 budget at 1 gwei max fee affords a 50000 gas limit.
    const plan = await sizeSponsoredGas(
      fakeRpc(), { ...preview, remainingBudgetWei: 50000000000000n }, defaultConfig());
    assert.equal(plan.gasLimit, 50000n);
    assert.equal(plan.cappedBy, 'remainingBudgetWei/maxFeePerGas');
  });

  it('does not cap when neither cap binds', async () => {
    const plan = await sizeSponsoredGas(fakeRpc(), preview, defaultConfig());
    assert.equal(plan.gasLimit, 120000n);
    assert.equal(plan.cappedBy, null);
  });

  it('never caps an explicit gas limit (P03/P08 police it instead)', async () => {
    const plan = await sizeSponsoredGas(
      fakeRpc(), { ...preview, maxGasLimit: 50000n }, defaultConfig(), 200000n);
    assert.equal(plan.gasLimit, 200000n);
    assert.equal(plan.cappedBy, null);
  });
});

describe('explainInWords()', () => {
  function base(classification: FeeAttribution['classification']): FeeAttribution {
    return {
      txHash: '0x00', explorerUrl: '', blockNumber: 1n, transactionIndex: 0,
      type: '0x53', isSponsored: true, status: 'REVERTED', statusRaw: 0,
      sender: '0x0000000000000000000000000000000000000000', to: null, payer: null,
      gasLimit: 150000n, gasUsed: 30000n, effectiveGasPriceGwei: '10.0',
      actualGasFeeWei: 300000000000000n, actualGasFeePros: '0.0003',
      senderDeltaWei: -300000000000000n, senderDeltaPros: '-0.0003',
      senderDeltaSource: 'adjacent_block_state', feeBearer: 'SENDER',
      classification, sponsorApproved: false, sponsorDecisionSource: null,
      sponsorLogs: [], quotaBeforeWei: null, quotaAfterWei: null, quotaDeltaWei: null,
    };
  }

  it('explains a decline as sender-paid', () => {
    const w = explainInWords(base('SPONSOR_DECLINED_AT_EXECUTION'));
    assert.match(w, /declined/i);
    assert.match(w, /sender paid/i);
  });

  it('explains an approved revert as payer-paid with quota spent', () => {
    const w = explainInWords(base('SPONSORED_EXECUTION_REVERTED'));
    assert.match(w, /approved/i);
    assert.match(w, /payer/i);
    assert.match(w, /quota/i);
  });

  it('never claims a payer for an unresolved receipt', () => {
    const w = explainInWords(base('SPONSORED_FEE_ATTRIBUTION_UNRESOLVED'));
    assert.match(w, /unresolved/i);
    assert.doesNotMatch(w, /payer paid/i);
  });
});
