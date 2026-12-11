// Example: explain a receipt by hash (who paid the gas, and why).
// Run: node examples/explain-receipt.mjs <txhash>
// Set PHAROS_RPC_URL in the shell to override the public RPC.
import { AtlanticRpc } from '../dist/src/rpc/client.js';
import { defaultConfig } from '../dist/src/config.js';
import { explainReceipt, explainInWords } from '../dist/src/receipts/attribute.js';
const hash = process.argv[2];
if (!/^0x[0-9a-fA-F]{64}$/.test(hash || '')) {
  console.error('Usage: node examples/explain-receipt.mjs <txhash>');
  process.exit(2);
}
const config = defaultConfig(process.env.PHAROS_RPC_URL);
const rpc = new AtlanticRpc(config.rpcUrl);
try {
  const a = await explainReceipt(rpc, config, hash);
  console.log(`Transaction: ${a.explorerUrl}`);
  console.log(`Type: ${a.type} sponsored=${a.isSponsored} status=${a.status}`);
  console.log(`Gas: ${a.gasUsed} used of ${a.gasLimit} at ${a.effectiveGasPriceGwei} gwei = ${a.actualGasFeePros}`);
  console.log(`Sender balance delta: ${a.senderDeltaPros ?? 'unknown'} (${a.senderDeltaSource})`);
  console.log(`Fee bearer: ${a.feeBearer}`);
  console.log(`Classification: ${a.classification}`);
  console.log(`Sponsor approved: ${a.sponsorApproved} (${a.sponsorDecisionSource ?? 'n/a'})`);
  console.log(`Quota: ${a.quotaBeforeWei ?? '?'} -> ${a.quotaAfterWei ?? '?'} (delta ${a.quotaDeltaWei ?? '?'})`);
  console.log(`\n${explainInWords(a)}`);
} finally {
  rpc.destroy();
}
