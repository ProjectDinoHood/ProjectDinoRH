import { describe, expect, it, vi } from 'vitest';
import type { RobinhoodStockTokenSourceAsset } from './robinhood-stock-token-source.js';
import type { TrackBUniswapV3PoolBinding } from './track-b-market-eligibility.js';
import { UniswapV3EligibleAssetSource } from './uniswap-v3-eligible-asset-source.js';

const asset: RobinhoodStockTokenSourceAsset = {
  assetId: `0x${'1'.repeat(64)}`,
  contractAddress: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
  name: 'Apple Robinhood Token',
  symbol: 'AAPL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://cdn.robinhood.com/aapl.png',
  status: 'active',
  tradingCapabilities: null
};
const binding: TrackBUniswapV3PoolBinding = {
  assetId: asset.assetId,
  chainId: 4663,
  stockToken: asset.contractAddress,
  stockTokenCodeHash: `0x${'b'.repeat(64)}`,
  stockTokenDecimals: 18,
  usdG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  usdGCodeHash: `0x${'c'.repeat(64)}`,
  usdGDecimals: 6,
  pool: '0x2222222222222222222222222222222222222222',
  poolCodeHash: `0x${'a'.repeat(64)}`,
  fee: 3000,
  minimumLiquidity: '1',
  maximumPriceImpactBps: 300
};

describe('Uniswap V3 eligible asset source', () => {
  it('reads the official Robinhood source and applies only approved pools', async () => {
    const robinhood = { list: vi.fn(() => Promise.resolve([asset])) };
    const source = new UniswapV3EligibleAssetSource(robinhood, [binding]);

    await expect(source.list()).resolves.toEqual([{ ...asset, pool: binding }]);
    expect(robinhood.list).toHaveBeenCalledOnce();
  });

  it('rejects an invalid source port before any read', () => {
    expect(
      () => new UniswapV3EligibleAssetSource({ list: null } as never, [binding])
    ).toThrow();
  });
});
