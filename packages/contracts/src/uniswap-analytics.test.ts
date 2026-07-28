import { describe, expect, it } from 'vitest';
import { uniswapAnalyticsResponseSchema } from './uniswap-analytics.js';

const base = {
  assetId: `0x${'1'.repeat(64)}`,
  chainId: 4663,
  symbol: 'AAPL',
  poolAddress: `0x${'2'.repeat(40)}`,
  stockTokenAddress: `0x${'3'.repeat(40)}`,
  usdGAddress: `0x${'4'.repeat(40)}`,
  feeTier: 10_000,
  indexedBlock: 21_000_000,
  indexedBlockHash: `0x${'5'.repeat(64)}`,
  current: {
    stockTokenPriceUsdG: '200.25',
    activeLiquidityRaw: '1234',
    stockTokenLocked: '4.5',
    usdGLocked: '901.125',
    cumulativeStockTokenVolume: '20',
    cumulativeUsdGVolume: '4005',
    transactionCount: 12
  },
  daily: [
    {
      periodStartUnix: 1_785_110_400,
      stockTokenPriceUsdG: '200.25',
      stockTokenVolume: '2',
      usdGVolume: '400.5',
      swapCount: 3
    }
  ],
  asOf: '2026-07-27T12:00:00.000Z',
  source: 'uniswap_v3_subgraph',
  hasIndexingErrors: false,
  schemaVersion: '1.0.0'
};

describe('Uniswap analytics public contract', () => {
  it('accepts source-labelled USDG-denominated analytics', () => {
    expect(uniswapAnalyticsResponseSchema.parse(base)).toEqual(base);
  });

  it('rejects indexing errors and unordered history', () => {
    expect(
      uniswapAnalyticsResponseSchema.safeParse({
        ...base,
        hasIndexingErrors: true
      }).success
    ).toBe(false);
    expect(
      uniswapAnalyticsResponseSchema.safeParse({
        ...base,
        daily: [base.daily[0], base.daily[0]]
      }).success
    ).toBe(false);
  });
});
