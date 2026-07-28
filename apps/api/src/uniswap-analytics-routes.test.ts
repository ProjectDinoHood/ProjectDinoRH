import {
  uniswapAnalyticsResponseSchema,
  type UniswapAnalyticsResponse
} from '@project-dino/contracts/uniswap-analytics';
import { approvedStockTokenUniswapMarkets } from '@project-dino/observation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';

const apps: ReturnType<typeof buildApp>[] = [];
const market = approvedStockTokenUniswapMarkets.find(
  (candidate) => candidate.symbol === 'DELL'
)!;
const observedAt = '2026-07-27T12:00:00.000Z';

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

function analyticsResponse(): UniswapAnalyticsResponse {
  return uniswapAnalyticsResponseSchema.parse({
    assetId: market.assetId,
    chainId: 4663,
    symbol: market.symbol,
    poolAddress: market.poolBinding.pool,
    stockTokenAddress: market.poolBinding.stockToken,
    usdGAddress: market.poolBinding.usdG,
    feeTier: market.poolBinding.fee,
    indexedBlock: 21_000_000,
    indexedBlockHash: `0x${'1'.repeat(64)}`,
    current: {
      stockTokenPriceUsdG: '100.25',
      activeLiquidityRaw: '123456789',
      stockTokenLocked: '20.5',
      usdGLocked: '2055.125',
      cumulativeStockTokenVolume: '31.5',
      cumulativeUsdGVolume: '3157.875',
      transactionCount: 42
    },
    daily: [],
    asOf: observedAt,
    source: 'uniswap_v3_subgraph',
    hasIndexingErrors: false,
    schemaVersion: '1.0.0'
  });
}

describe('Uniswap analytics route', () => {
  it('returns a bounded approved-pool projection', async () => {
    const read = vi.fn(() => Promise.resolve(analyticsResponse()));
    const app = buildApp({
      clock: () => new Date(observedAt),
      uniswapAnalytics: { read }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: `/robinhood/stock-tokens/${market.assetId}/analytics?days=30`
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(analyticsResponse());
    expect(read).toHaveBeenCalledWith({
      market,
      days: 30,
      observedAt: new Date(observedAt)
    });
  });

  it('distinguishes unapproved markets from an unconfigured indexer', async () => {
    const app = buildApp();
    apps.push(app);

    const unconfigured = await app.inject({
      method: 'GET',
      url: `/robinhood/stock-tokens/${market.assetId}/analytics`
    });
    const unapproved = await app.inject({
      method: 'GET',
      url: `/robinhood/stock-tokens/0x${'f'.repeat(64)}/analytics`
    });

    expect(unconfigured.statusCode).toBe(503);
    expect(unconfigured.json()).toEqual({ error: 'analytics_not_configured' });
    expect(unapproved.statusCode).toBe(404);
    expect(unapproved.json()).toEqual({
      error: 'analytics_market_not_found'
    });
  });
});
