import { ethers } from 'ethers';
import { CHAIN_ID } from '../config.js';

/** Rate-limit aware JSON-RPC client for Pharos Atlantic. */
export class AtlanticRpc {
  readonly provider: ethers.JsonRpcProvider;
  private callCount = 0;
  private chainChecked: Promise<unknown> | null = null;

  constructor(readonly rpcUrl: string) {
    const req = new ethers.FetchRequest(rpcUrl);
    req.timeout = 15000;
    req.setHeader('User-Agent', 'pharos-sponsored-preflight/1.0');
    this.provider = new ethers.JsonRpcProvider(req, CHAIN_ID, {
      staticNetwork: ethers.Network.from(CHAIN_ID),
      batchMaxCount: 1,
    });
  }

  async call(method: string, params: unknown[] = []): Promise<unknown> {
    this.callCount += 1;
    if (!this.chainChecked) {
      this.chainChecked = this.provider.send('eth_chainId', []).then((actual: string) => {
        if (BigInt(actual) !== CHAIN_ID) {
          throw new Error(`RPC chain ID ${actual} does not match Atlantic ${CHAIN_ID}`);
        }
        return actual;
      });
    }
    await this.chainChecked;
    if (method === 'eth_chainId') return await this.chainChecked;
    return this.provider.send(method, params);
  }

  getCallCount(): number {
    return this.callCount;
  }

  destroy(): void {
    this.provider.destroy();
  }
}
