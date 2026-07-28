import { approvedStockTokenUniswapMarkets } from '@project-dino/observation';
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseAbiItem,
  parseAbiParameters,
  toHex
} from 'viem';
import { describe, expect, it, vi } from 'vitest';
import {
  readUniswapChainIndexerConfig,
  UniswapChainIndexer,
  type UniswapAnalyticsIndexRepository,
  type UniswapIndexerRpcTransport
} from './uniswap-chain-indexer.js';

const market = approvedStockTokenUniswapMarkets[0]!;
const blockHash = `0x${'1'.repeat(64)}`;
const transactionHash = `0x${'2'.repeat(64)}`;
const swap = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)'
);
const stockIsToken0 =
  market.poolBinding.stockToken.toLowerCase() <
  market.poolBinding.usdG.toLowerCase();
const amount0 = stockIsToken0 ? -(10n ** 18n) : 100n * 10n ** 6n;
const amount1 = stockIsToken0 ? 100n * 10n ** 6n : -(10n ** 18n);
const topics = encodeEventTopics({
  abi: [swap],
  eventName: 'Swap',
  args: {
    sender: '0x1111111111111111111111111111111111111111',
    recipient: '0x2222222222222222222222222222222222222222'
  }
});
const data = encodeAbiParameters(
  parseAbiParameters('int256, int256, uint160, uint128, int24'),
  [amount0, amount1, 1n << 96n, 1234n, 0]
);

function repository(
  existingCursor: Awaited<
    ReturnType<UniswapAnalyticsIndexRepository['findCursor']>
  > = null
) {
  const commitRange = vi.fn<UniswapAnalyticsIndexRepository['commitRange']>(
    ({ cursor }) => Promise.resolve(cursor)
  );
  const replaceSnapshots = vi.fn<
    UniswapAnalyticsIndexRepository['replaceSnapshots']
  >(() => Promise.resolve());
  const rewind = vi.fn<UniswapAnalyticsIndexRepository['rewind']>(
    ({ cursor }) => Promise.resolve(cursor)
  );
  const store: UniswapAnalyticsIndexRepository = {
    findCursor: vi.fn(() => Promise.resolve(existingCursor)),
    initializeCursor: vi.fn((cursor) => Promise.resolve(cursor)),
    commitRange,
    rewind,
    replaceSnapshots
  };
  return { commitRange, replaceSnapshots, rewind, store };
}

function transport(disagree = false): UniswapIndexerRpcTransport {
  return vi.fn(
    (origin: string, init: Parameters<UniswapIndexerRpcTransport>[1]) => {
      const decoded = JSON.parse(init.body) as
        | { id: number; method: string; params: unknown[] }
        | Array<{ id: number; method: string; params: unknown[] }>;
      const requests = Array.isArray(decoded) ? decoded : [decoded];
      const responses = requests.map((request) => {
        let result: unknown;
        if (request.method === 'eth_chainId') {
          result = '0x1237';
        } else if (request.method === 'eth_blockNumber') {
          result = toHex(199_915);
        } else if (request.method === 'eth_getBlockByNumber') {
          result = {
            number: request.params[0],
            hash:
              disagree && origin.includes('secondary')
                ? `0x${'9'.repeat(64)}`
                : blockHash,
            timestamp: '0x64'
          };
        } else if (request.method === 'eth_getLogs') {
          result = [
            {
              address: market.poolBinding.pool,
              blockHash,
              blockNumber: toHex(199_912),
              data,
              logIndex: '0x0',
              removed: false,
              topics,
              transactionHash
            }
          ];
        } else if (request.method === 'eth_call') {
          const call = request.params[0] as { data: string };
          if (call.data === '0x3850c7bd') {
            result = `0x${(1n << 96n).toString(16).padStart(64, '0')}${'0'.repeat(64 * 6)}`;
          } else if (call.data === '0x1a686502') {
            result = toHex(1234n, { size: 32 });
          } else {
            result = toHex(10n ** 18n, { size: 32 });
          }
        } else {
          throw new Error(`Unexpected method ${request.method}`);
        }
        return { jsonrpc: '2.0', id: request.id, result };
      });
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve(Array.isArray(decoded) ? responses : responses[0])
      });
    }
  );
}

const config = {
  primaryRpcOrigin: 'https://primary.example.test',
  secondaryRpcOrigin: 'https://secondary.example.test',
  rpcTimeoutMs: 1000,
  finalityConfirmations: 1,
  pollIntervalMs: 30_000,
  batchBlocks: 100_000
};

describe('DINO Uniswap chain indexer', () => {
  it('indexes a finalized approved-pool swap and records a current snapshot', async () => {
    const { commitRange, replaceSnapshots, store } = repository();
    const indexer = new UniswapChainIndexer(store, config, {
      markets: [market],
      transport: transport()
    });

    await expect(indexer.runOnce()).resolves.toBe(true);

    const committed = commitRange.mock.calls[0]?.[0];
    expect(committed?.expectedNextBlock).toBe('199911');
    expect(committed?.cursor).toMatchObject({
      nextBlock: '199915',
      anchorBlock: '199914',
      anchorHash: blockHash
    });
    expect(committed?.events[0]).toMatchObject({
      assetId: market.assetId,
      poolAddress: market.poolBinding.pool,
      transactionHash,
      blockNumber: '199912',
      blockTime: '1970-01-01T00:00:00.000Z',
      stockTokenVolume: '1',
      usdGVolume: '100'
    });
    expect(replaceSnapshots.mock.calls[0]?.[0]).toBe(4663);
    expect(replaceSnapshots.mock.calls[0]?.[1][0]).toMatchObject({
      assetId: market.assetId,
      blockNumber: '199914',
      activeLiquidityRaw: '1234'
    });
  });

  it('fails closed when the independent providers disagree', async () => {
    const indexer = new UniswapChainIndexer(repository().store, config, {
      markets: [market],
      transport: transport(true)
    });
    await expect(indexer.runOnce()).rejects.toThrow('disagreed');
  });

  it('rewinds one bounded batch when the stored canonical anchor changes', async () => {
    const { rewind, store } = repository({
      chainId: 4663,
      nextBlock: '299911',
      anchorBlock: '299910',
      anchorHash: `0x${'8'.repeat(64)}`,
      updatedAt: '2026-07-27T12:00:00.000Z'
    });
    const indexer = new UniswapChainIndexer(store, config, {
      markets: [market],
      transport: transport()
    });

    await expect(indexer.runOnce()).resolves.toBe(false);
    expect(rewind.mock.calls[0]?.[0]).toMatchObject({
      expectedNextBlock: '299911',
      cursor: {
        nextBlock: '199911',
        anchorBlock: '199910',
        anchorHash: blockHash
      }
    });
  });

  it('keeps public-provider header and snapshot batches narrowly bounded', async () => {
    const batchSizes: number[] = [];
    const base = transport();
    const boundedTransport: UniswapIndexerRpcTransport = (origin, init) => {
      const request = JSON.parse(init.body) as unknown;
      if (Array.isArray(request)) batchSizes.push(request.length);
      return base(origin, init);
    };
    const indexer = new UniswapChainIndexer(repository().store, config, {
      markets: approvedStockTokenUniswapMarkets.slice(0, 6),
      transport: boundedTransport
    });

    await expect(indexer.runOnce()).resolves.toBe(true);
    expect(Math.max(...batchSizes)).toBeLessThanOrEqual(20);
  });

  it('enables only with an independent dual-RPC configuration', () => {
    expect(readUniswapChainIndexerConfig({})).toBeNull();
    expect(
      readUniswapChainIndexerConfig({
        DINO_UNISWAP_INDEXER_ENABLED: 'true',
        DINO_UNISWAP_INDEXER_BATCH_BLOCKS: '50000',
        DINO_UNISWAP_INDEXER_PRIMARY_RPC_ORIGIN: 'https://primary.example.test',
        DINO_UNISWAP_INDEXER_SECONDARY_RPC_ORIGIN:
          'https://secondary.example.test'
      })
    ).toMatchObject({
      batchBlocks: 50_000,
      finalityConfirmations: 12,
      pollIntervalMs: 30_000,
      rpcTimeoutMs: 30_000
    });
    expect(() =>
      readUniswapChainIndexerConfig({
        DINO_UNISWAP_INDEXER_ENABLED: 'true',
        DINO_UNISWAP_INDEXER_BATCH_BLOCKS: '1',
        DINO_UNISWAP_INDEXER_PRIMARY_RPC_ORIGIN: 'https://primary.example.test',
        DINO_UNISWAP_INDEXER_SECONDARY_RPC_ORIGIN:
          'https://secondary.example.test'
      })
    ).toThrow('DINO_UNISWAP_INDEXER_BATCH_BLOCKS');
    expect(() =>
      readUniswapChainIndexerConfig({
        DINO_UNISWAP_INDEXER_ENABLED: 'true',
        DINO_UNISWAP_INDEXER_PRIMARY_RPC_ORIGIN: 'https://same.example.test',
        DINO_UNISWAP_INDEXER_SECONDARY_RPC_ORIGIN: 'https://same.example.test'
      })
    ).toThrow('independent');
    expect(() =>
      readUniswapChainIndexerConfig({
        DINO_UNISWAP_INDEXER_ENABLED: 'true',
        DINO_UNISWAP_INDEXER_PRIMARY_RPC_ORIGIN:
          'https://primary.example.test/rpc',
        DINO_UNISWAP_INDEXER_SECONDARY_RPC_ORIGIN:
          'https://secondary.example.test'
      })
    ).toThrow('PRIMARY_RPC_ORIGIN');
  });
});
