// Example: dry-run preflight for a sponsored run(1) from B, no broadcast.
// Run: node examples/check-sponsored-call.mjs
// Set PHAROS_RPC_URL in the shell to override the public RPC (keys not needed for a dry run).
import { AtlanticRpc } from '../dist/src/rpc/client.js';
import { defaultConfig } from '../dist/src/config.js';
import { runPreflight, decide } from '../dist/src/preflight/rules.js';
const config = defaultConfig(process.env.PHAROS_RPC_URL);
const rpc = new AtlanticRpc(config.rpcUrl);
try {
  const { results, gasLimit, maxFeePerGas } = await runPreflight(rpc, config, {
    from: '0xC05D29fCBFf82D090b972BaAcFB7937aD6251141', // B
    to: config.referenceApp,
    data: '0xa444f5e9' + '00'.repeat(31) + '01', // run(1)
    value: 0n,
    payer: config.challengeSponsor,
    payerData: '0x',
  });
  for (const r of results) console.log(`${r.code} ${r.status} ${r.name}: ${r.message}`);
  const d = decide(results);
  console.log(`\nDecision: ${d.decision} (${d.reason})`);
  console.log(`Gas limit: ${gasLimit}, maxFeePerGas: ${maxFeePerGas}, upfront reserve: ${gasLimit * maxFeePerGas} wei`);
} finally {
  rpc.destroy();
}
