import { approvedStockTokenUniswapMarkets } from '@project-dino/observation';
import { describe, expect, it, vi } from 'vitest';
import {
  DinoIndexedUniswapAnalytics,
  readUniswapAnalyticsConfig,
  UniswapV3SubgraphAnalytics,
  type UniswapAnalyticsTransport
} from './uniswap-analytics.js';

const market = approvedStockTokenUniswapMarkets.find(
  (candidate) => candidate.symbol === 'DELL'
)!;
const endpoint =
  'https://api.goldsky.com/api/public/project/subgraphs/dino-robinhood-v3/1.0.0/gn';
const graphEndpoint =
  'https://api.studio.thegraph.com/query/1234/dino-robinhood-v3/version/latest';
const observedAt = new Date('2026-07-27T12:00:00.000Z');
const day = Math.floor(observedAt.getTime() / 86_400_000) * 86_400;

function graphPayload(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      _meta: {
        block: {
          number: 21_000_000,
          hash: `0x${'1'.repeat(64)}`
        },
        hasIndexingErrors: false
      },
      pool: {
        id: market.poolBinding.pool.toLowerCase(),
        token0: { id: market.poolBinding.stockToken.toLowerCase() },
        token1: { id: market.poolBinding.usdG.toLowerCase() },
        feeTier: String(market.poolBinding.fee),
        liquidity: '123456789',
        token0Price: '0.01',
        token1Price: '100.25',
        totalValueLockedToken0: '20.5',
        totalValueLockedToken1: '2055.125',
        volumeToken0: '31.5',
        volumeToken1: '3157.875',
        txCount: '42',
        poolDayData: [
          {
            date: day,
            token0Price: '0.01',
            token1Price: '100.25',
            volumeToken0: '2.5',
            volumeToken1: '250.625',
            txCount: '3'
          }
        ],
        ...overrides
      }
    }
  };
}

function transportFor(payload: unknown): UniswapAnalyticsTransport {
  return vi.fn((url, init) => {
    void url;
    void init;
    return Promise.resolve({
      ok: true,
      status: 200,
      url: endpoint,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'content-type' ? 'application/json' : null
      },
      json: () => Promise.resolve(payload)
    });
  });
}

describe('Uniswap V3 subgraph analytics', () => {
  it('normalizes only the approved Stock Token/USDG pool', async () => {
    const transport = transportFor(graphPayload());
    const source = new UniswapV3SubgraphAnalytics(
      { endpoint, timeoutMs: 1_000 },
      transport
    );

    const result = await source.read({ market, days: 30, observedAt });

    expect(result).toMatchObject({
      assetId: market.assetId,
      symbol: 'DELL',
      poolAddress: market.poolBinding.pool,
      indexedBlock: 21_000_000,
      current: {
        stockTokenPriceUsdG: '100.25',
        stockTokenLocked: '20.5',
        usdGLocked: '2055.125',
        cumulativeStockTokenVolume: '31.5',
        cumulativeUsdGVolume: '3157.875',
        transactionCount: 42
      },
      daily: [
        {
          periodStartUnix: day,
          stockTokenPriceUsdG: '100.25',
          stockTokenVolume: '2.5',
          usdGVolume: '250.625',
          swapCount: 3
        }
      ],
      source: 'uniswap_v3_subgraph',
      hasIndexingErrors: false
    });
    const request = vi.mocked(transport).mock.calls[0]!;
    expect(request[0]).toBe(endpoint);
    expect(JSON.parse(request[1].body)).toMatchObject({
      variables: {
        pool: market.poolBinding.pool.toLowerCase()
      }
    });
    expect(request[1].body).not.toContain(market.assetId);
  });

  it('fails closed on a mismatched token pair or indexing error', async () => {
    const mismatched = new UniswapV3SubgraphAnalytics(
      { endpoint, timeoutMs: 1_000 },
      transportFor(
        graphPayload({
          token1: { id: '0x0000000000000000000000000000000000000001' }
        })
      )
    );
    const indexingError = new UniswapV3SubgraphAnalytics(
      { endpoint, timeoutMs: 1_000 },
      transportFor({
        ...graphPayload(),
        data: {
          ...graphPayload().data,
          _meta: {
            ...graphPayload().data._meta,
            hasIndexingErrors: true
          }
        }
      })
    );

    await expect(
      mismatched.read({ market, days: 30, observedAt })
    ).rejects.toThrow('token pair');
    await expect(
      indexingError.read({ market, days: 30, observedAt })
    ).rejects.toThrow('indexing errors');
  });

  it('accepts only bounded subgraph-host endpoints', () => {
    expect(
      readUniswapAnalyticsConfig({
        DINO_UNISWAP_SUBGRAPH_URL: endpoint,
        DINO_UNISWAP_SUBGRAPH_TIMEOUT_MS: '1000'
      })
    ).toEqual({ endpoint, timeoutMs: 1_000 });
    expect(
      readUniswapAnalyticsConfig({
        DINO_UNISWAP_SUBGRAPH_URL: graphEndpoint
      })
    ).toEqual({ endpoint: graphEndpoint, timeoutMs: 5_000 });
    expect(readUniswapAnalyticsConfig({})).toBeNull();
    expect(() =>
      readUniswapAnalyticsConfig({
        DINO_UNISWAP_SUBGRAPH_URL: 'https://example.com/query'
      })
    ).toThrow('endpoint is invalid');
  });
});

describe('DINO indexed Uniswap analytics', () => {
  it('normalizes fresh database analytics under the dual-RPC source label', async () => {
    const read = vi.fn(() =>
      Promise.resolve({
        indexedBlock: '21000000',
        indexedBlockHash: `0x${'3'.repeat(64)}`,
        asOf: observedAt.toISOString(),
        current: {
          stockTokenPriceUsdG: '100.25',
          activeLiquidityRaw: '123456789',
          stockTokenLocked: '20.5',
          usdGLocked: '2055.125',
          cumulativeStockTokenVolume: '31.5',
          cumulativeUsdGVolume: '3157.875',
          transactionCount: '42'
        },
        daily: [
          {
            periodStartUnix: String(day),
            stockTokenPriceUsdG: '100.25',
            stockTokenVolume: '2.5',
            usdGVolume: '250.625',
            swapCount: '3'
          }
        ]
      })
    );
    const source = new DinoIndexedUniswapAnalytics({ read } as never);

    await expect(
      source.read({ market, days: 30, observedAt })
    ).resolves.toMatchObject({
      source: 'dino_dual_rpc_index',
      indexedBlock: 21_000_000,
      current: { transactionCount: 42 },
      daily: [{ periodStartUnix: day, swapCount: 3 }]
    });
    expect(read).toHaveBeenCalledWith(4663, market.assetId, 30);
  });

  it('fails closed until a current snapshot exists', async () => {
    const source = new DinoIndexedUniswapAnalytics({
      read: () => Promise.resolve(null)
    } as never);
    await expect(source.read({ market, days: 30, observedAt })).rejects.toThrow(
      'not current'
    );
  });
});
