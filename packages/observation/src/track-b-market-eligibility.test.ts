import { describe, expect, it } from 'vitest';
import type { RobinhoodStockTokenSourceAsset } from './robinhood-stock-token-source.js';
import {
  deriveTrackBMarketEligibilityCandidates,
  type TrackBUniswapV3PoolBinding
} from './track-b-market-eligibility.js';

const robinhoodAsset = (
  overrides: Partial<RobinhoodStockTokenSourceAsset> = {}
): RobinhoodStockTokenSourceAsset => ({
  assetId: `0x${'1'.repeat(64)}`,
  contractAddress: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
  name: 'Apple Robinhood Token',
  symbol: 'AAPL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://cdn.robinhood.com/aapl.png',
  status: 'active',
  tradingCapabilities: null,
  ...overrides
});

const poolBinding = (
  overrides: Partial<TrackBUniswapV3PoolBinding> = {}
): TrackBUniswapV3PoolBinding => ({
  assetId: `0x${'1'.repeat(64)}`,
  chainId: 4663,
  stockToken: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
  stockTokenCodeHash: `0x${'b'.repeat(64)}`,
  stockTokenDecimals: 18,
  usdG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  usdGCodeHash: `0x${'c'.repeat(64)}`,
  usdGDecimals: 6,
  pool: '0x2222222222222222222222222222222222222222',
  poolCodeHash: `0x${'a'.repeat(64)}`,
  fee: 3000,
  minimumLiquidity: '1',
  maximumPriceImpactBps: 300,
  ...overrides
});

describe('D-24 Uniswap-only market eligibility candidates', () => {
  it('keeps only active official assets with an exact approved pool binding', () => {
    const result = deriveTrackBMarketEligibilityCandidates(
      [
        robinhoodAsset(),
        robinhoodAsset({
          assetId: `0x${'2'.repeat(64)}`,
          contractAddress: '0x3333333333333333333333333333333333333333',
          symbol: 'INACTIVE',
          status: 'inactive'
        })
      ],
      [poolBinding()]
    );

    expect(result).toEqual([{ ...robinhoodAsset(), pool: poolBinding() }]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result[0]?.pool)).toBe(true);
  });

  it('withholds an approved market while a corporate-action multiplier is pending', () => {
    const result = deriveTrackBMarketEligibilityCandidates(
      [
        robinhoodAsset({
          pendingMultiplier: '0.500000000000000000'
        })
      ],
      [poolBinding()]
    );

    expect(result).toEqual([]);
  });

  it.each([
    ['wrong chain', poolBinding({ chainId: 1 as 4663 })],
    ['wrong asset', poolBinding({ assetId: `0x${'9'.repeat(64)}` })],
    [
      'wrong token',
      poolBinding({ stockToken: '0x9999999999999999999999999999999999999999' })
    ],
    [
      'same token pair',
      poolBinding({ usdG: robinhoodAsset().contractAddress })
    ],
    ['zero liquidity floor', poolBinding({ minimumLiquidity: '0' })],
    ['zero price-impact limit', poolBinding({ maximumPriceImpactBps: 0 })]
  ])('rejects an owner pool binding with %s', (_description, binding) => {
    expect(() =>
      deriveTrackBMarketEligibilityCandidates([robinhoodAsset()], [binding])
    ).toThrow();
  });

  it('rejects duplicate Robinhood assets or pool bindings', () => {
    expect(() =>
      deriveTrackBMarketEligibilityCandidates(
        [robinhoodAsset(), robinhoodAsset()],
        [poolBinding()]
      )
    ).toThrow();
    expect(() =>
      deriveTrackBMarketEligibilityCandidates(
        [robinhoodAsset()],
        [poolBinding(), poolBinding()]
      )
    ).toThrow();
  });
});
