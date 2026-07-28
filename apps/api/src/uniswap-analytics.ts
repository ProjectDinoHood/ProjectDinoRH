import {
  UNISWAP_ANALYTICS_SCHEMA_VERSION,
  UNISWAP_ANALYTICS_SOURCE,
  UNISWAP_SUBGRAPH_ANALYTICS_SOURCE,
  uniswapAnalyticsResponseSchema,
  type UniswapAnalyticsResponse
} from '@project-dino/contracts/uniswap-analytics';
import type { ApprovedStockTokenUniswapMarket } from '@project-dino/observation';
import type { PostgresUniswapAnalyticsRepository } from '@project-dino/database';
import { z } from 'zod';

const defaultTimeoutMs = 5_000;
const allowedSubgraphHosts = new Set([
  'api.goldsky.com',
  'api.studio.thegraph.com',
  'gateway.thegraph.com'
]);
const integerStringSchema = z.string().regex(/^\d+$/);
const decimalStringSchema = z.string().regex(/^\d+(?:\.\d+)?$/);
const addressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const blockHashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);

const tokenSchema = z
  .object({
    id: addressSchema
  })
  .strict();

const poolDayDataSchema = z
  .object({
    date: z.number().int().nonnegative(),
    token0Price: decimalStringSchema,
    token1Price: decimalStringSchema,
    volumeToken0: decimalStringSchema,
    volumeToken1: decimalStringSchema,
    txCount: integerStringSchema
  })
  .strict();

const poolSchema = z
  .object({
    id: addressSchema,
    token0: tokenSchema,
    token1: tokenSchema,
    feeTier: integerStringSchema,
    liquidity: integerStringSchema,
    token0Price: decimalStringSchema,
    token1Price: decimalStringSchema,
    totalValueLockedToken0: decimalStringSchema,
    totalValueLockedToken1: decimalStringSchema,
    volumeToken0: decimalStringSchema,
    volumeToken1: decimalStringSchema,
    txCount: integerStringSchema,
    poolDayData: z.array(poolDayDataSchema).max(90)
  })
  .strict();

const graphResponseSchema = z
  .object({
    data: z
      .object({
        _meta: z
          .object({
            block: z
              .object({
                number: z.number().int().nonnegative(),
                hash: blockHashSchema
              })
              .strict(),
            hasIndexingErrors: z.boolean()
          })
          .strict(),
        pool: poolSchema.nullable()
      })
      .strict(),
    errors: z.array(z.unknown()).optional()
  })
  .strict();

const analyticsQuery = `
  query DinoApprovedPoolAnalytics($pool: Bytes!, $from: Int!) {
    _meta {
      block {
        number
        hash
      }
      hasIndexingErrors
    }
    pool(id: $pool) {
      id
      token0 { id }
      token1 { id }
      feeTier
      liquidity
      token0Price
      token1Price
      totalValueLockedToken0
      totalValueLockedToken1
      volumeToken0
      volumeToken1
      txCount
      poolDayData(
        first: 90
        orderBy: date
        orderDirection: asc
        where: { date_gte: $from }
      ) {
        date
        token0Price
        token1Price
        volumeToken0
        volumeToken1
        txCount
      }
    }
  }
`;

export interface UniswapAnalyticsTransportResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type UniswapAnalyticsTransport = (
  url: string,
  init: Readonly<{
    method: 'POST';
    redirect: 'error';
    credentials: 'omit';
    cache: 'no-store';
    headers: Readonly<{
      accept: 'application/json';
      'content-type': 'application/json';
    }>;
    body: string;
    signal: AbortSignal;
  }>
) => Promise<UniswapAnalyticsTransportResponse>;

export interface UniswapAnalyticsPort {
  read(
    input: Readonly<{
      market: ApprovedStockTokenUniswapMarket;
      days: number;
      observedAt: Date;
    }>
  ): Promise<UniswapAnalyticsResponse>;
}

export interface UniswapAnalyticsConfig {
  endpoint: string;
  timeoutMs: number;
}

export class DinoIndexedUniswapAnalytics implements UniswapAnalyticsPort {
  readonly #repository: PostgresUniswapAnalyticsRepository;

  constructor(repository: PostgresUniswapAnalyticsRepository) {
    this.#repository = repository;
  }

  async read(
    input: Readonly<{
      market: ApprovedStockTokenUniswapMarket;
      days: number;
      observedAt: Date;
    }>
  ): Promise<UniswapAnalyticsResponse> {
    const stored = await this.#repository.read(
      input.market.poolBinding.chainId,
      input.market.assetId,
      input.days
    );
    if (!stored) {
      throw new Error('DINO Uniswap analytics are not current.');
    }
    return uniswapAnalyticsResponseSchema.parse({
      assetId: input.market.assetId,
      chainId: input.market.poolBinding.chainId,
      symbol: input.market.symbol,
      poolAddress: input.market.poolBinding.pool,
      stockTokenAddress: input.market.poolBinding.stockToken,
      usdGAddress: input.market.poolBinding.usdG,
      feeTier: input.market.poolBinding.fee,
      indexedBlock: safeInteger(stored.indexedBlock, 'Indexed block'),
      indexedBlockHash: stored.indexedBlockHash,
      current: {
        ...stored.current,
        transactionCount: safeInteger(
          stored.current.transactionCount,
          'Transaction count'
        )
      },
      daily: stored.daily.map((point) => ({
        ...point,
        periodStartUnix: safeInteger(point.periodStartUnix, 'Analytics period'),
        swapCount: safeInteger(point.swapCount, 'Daily swap count')
      })),
      asOf: stored.asOf,
      source: UNISWAP_ANALYTICS_SOURCE,
      hasIndexingErrors: false,
      schemaVersion: UNISWAP_ANALYTICS_SCHEMA_VERSION
    });
  }
}

function parseEndpoint(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== '' ||
    !allowedSubgraphHosts.has(url.hostname)
  ) {
    throw new Error('Uniswap analytics endpoint is invalid.');
  }
  return url.toString();
}

export function readUniswapAnalyticsConfig(
  env: Record<string, string | undefined>
): UniswapAnalyticsConfig | null {
  const endpoint = env.DINO_UNISWAP_SUBGRAPH_URL;
  if (!endpoint) return null;
  const timeoutMs = Number(
    env.DINO_UNISWAP_SUBGRAPH_TIMEOUT_MS ?? defaultTimeoutMs
  );
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 250 ||
    timeoutMs > 30_000
  ) {
    throw new Error('Uniswap analytics timeout is invalid.');
  }
  return Object.freeze({ endpoint: parseEndpoint(endpoint), timeoutMs });
}

function safeInteger(value: string, description: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${description} is invalid.`);
  }
  return parsed;
}

function sameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function startOfWindow(observedAt: Date, days: number): number {
  const timestamp = observedAt.getTime();
  if (
    !Number.isFinite(timestamp) ||
    !Number.isSafeInteger(days) ||
    days < 1 ||
    days > 90
  ) {
    throw new Error('Uniswap analytics window is invalid.');
  }
  const currentDay = Math.floor(timestamp / 86_400_000) * 86_400;
  return currentDay - (days - 1) * 86_400;
}

function normalizePool(
  market: ApprovedStockTokenUniswapMarket,
  days: number,
  observedAt: Date,
  input: unknown
): UniswapAnalyticsResponse {
  const response = graphResponseSchema.parse(input);
  if (response.errors?.length || response.data._meta.hasIndexingErrors) {
    throw new Error('Uniswap subgraph reported indexing errors.');
  }
  const pool = response.data.pool;
  if (!pool) {
    throw new Error('Approved Uniswap pool is not indexed.');
  }

  const binding = market.poolBinding;
  if (
    !sameAddress(pool.id, binding.pool) ||
    Number(pool.feeTier) !== binding.fee
  ) {
    throw new Error('Indexed pool does not match the approved binding.');
  }

  const token0IsStock = sameAddress(pool.token0.id, binding.stockToken);
  const token1IsStock = sameAddress(pool.token1.id, binding.stockToken);
  const token0IsUsdG = sameAddress(pool.token0.id, binding.usdG);
  const token1IsUsdG = sameAddress(pool.token1.id, binding.usdG);
  if (!((token0IsStock && token1IsUsdG) || (token1IsStock && token0IsUsdG))) {
    throw new Error('Indexed pool token pair does not match policy.');
  }

  const windowStart = startOfWindow(observedAt, days);
  const normalizedDaily = pool.poolDayData.map((point) => ({
    periodStartUnix: point.date,
    stockTokenPriceUsdG: token0IsStock ? point.token1Price : point.token0Price,
    stockTokenVolume: token0IsStock ? point.volumeToken0 : point.volumeToken1,
    usdGVolume: token0IsUsdG ? point.volumeToken0 : point.volumeToken1,
    swapCount: safeInteger(point.txCount, 'Daily transaction count')
  }));
  if (
    normalizedDaily.length > days ||
    normalizedDaily.some((point) => point.periodStartUnix < windowStart)
  ) {
    throw new Error(
      'Uniswap analytics response exceeded its requested window.'
    );
  }

  return uniswapAnalyticsResponseSchema.parse({
    assetId: market.assetId,
    chainId: binding.chainId,
    symbol: market.symbol,
    poolAddress: binding.pool,
    stockTokenAddress: binding.stockToken,
    usdGAddress: binding.usdG,
    feeTier: binding.fee,
    indexedBlock: response.data._meta.block.number,
    indexedBlockHash: response.data._meta.block.hash,
    current: {
      stockTokenPriceUsdG: token0IsStock ? pool.token1Price : pool.token0Price,
      activeLiquidityRaw: pool.liquidity,
      stockTokenLocked: token0IsStock
        ? pool.totalValueLockedToken0
        : pool.totalValueLockedToken1,
      usdGLocked: token0IsUsdG
        ? pool.totalValueLockedToken0
        : pool.totalValueLockedToken1,
      cumulativeStockTokenVolume: token0IsStock
        ? pool.volumeToken0
        : pool.volumeToken1,
      cumulativeUsdGVolume: token0IsUsdG
        ? pool.volumeToken0
        : pool.volumeToken1,
      transactionCount: safeInteger(pool.txCount, 'Transaction count')
    },
    daily: normalizedDaily,
    asOf: observedAt.toISOString(),
    source: UNISWAP_SUBGRAPH_ANALYTICS_SOURCE,
    hasIndexingErrors: false,
    schemaVersion: UNISWAP_ANALYTICS_SCHEMA_VERSION
  });
}

const defaultTransport: UniswapAnalyticsTransport = async (url, init) =>
  fetch(url, init);

export class UniswapV3SubgraphAnalytics implements UniswapAnalyticsPort {
  readonly #endpoint: string;
  readonly #timeoutMs: number;
  readonly #transport: UniswapAnalyticsTransport;

  constructor(
    config: UniswapAnalyticsConfig,
    transport: UniswapAnalyticsTransport = defaultTransport
  ) {
    this.#endpoint = parseEndpoint(config.endpoint);
    if (
      !Number.isSafeInteger(config.timeoutMs) ||
      config.timeoutMs < 250 ||
      config.timeoutMs > 30_000
    ) {
      throw new Error('Uniswap analytics timeout is invalid.');
    }
    this.#timeoutMs = config.timeoutMs;
    this.#transport = transport;
  }

  async read(
    input: Readonly<{
      market: ApprovedStockTokenUniswapMarket;
      days: number;
      observedAt: Date;
    }>
  ): Promise<UniswapAnalyticsResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const response = await this.#transport(this.#endpoint, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          query: analyticsQuery,
          variables: {
            pool: input.market.poolBinding.pool.toLowerCase(),
            from: startOfWindow(input.observedAt, input.days)
          }
        }),
        signal: controller.signal
      });
      if (!response.ok || response.url !== this.#endpoint) {
        throw new Error(
          `Uniswap analytics source returned HTTP ${response.status}.`
        );
      }
      const contentType = response.headers.get('content-type');
      if (contentType?.split(';', 1)[0]?.trim() !== 'application/json') {
        throw new Error('Uniswap analytics source returned non-JSON data.');
      }
      return normalizePool(
        input.market,
        input.days,
        input.observedAt,
        await response.json()
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}
