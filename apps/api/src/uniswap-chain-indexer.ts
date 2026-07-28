import type {
  UniswapPoolSnapshot,
  UniswapSwapCursor,
  UniswapSwapEvent
} from '@project-dino/database';
import {
  approvedStockTokenUniswapMarkets,
  type ApprovedStockTokenUniswapMarket
} from '@project-dino/observation';
import {
  decodeEventLog,
  keccak256,
  parseAbiItem,
  stringToHex,
  type Hex
} from 'viem';
import { z } from 'zod';

const chainId = 4663;
const networkStartBlock = 199_911n;
const maximumRpcBatchSize = 20;
const maximumSnapshotBatchSize = 5;
const maximumHighVolumePoolRange = 12_500n;
const highVolumeSymbols = new Set(['NVDA']);
const swapEvent = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)'
);
const swapTopic = keccak256(
  stringToHex('Swap(address,address,int256,int256,uint160,uint128,int24)')
);
const hashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const addressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const quantitySchema = z.string().regex(/^0x(?:0|[1-9a-fA-F][a-fA-F0-9]*)$/);
const logSchema = z
  .object({
    address: addressSchema,
    blockHash: hashSchema,
    blockNumber: quantitySchema,
    data: z.string().regex(/^0x[a-fA-F0-9]*$/),
    logIndex: quantitySchema,
    removed: z.boolean().optional(),
    topics: z
      .array(z.string().regex(/^0x[a-fA-F0-9]{64}$/))
      .min(1)
      .max(4),
    transactionHash: hashSchema
  })
  .passthrough();
const blockSchema = z
  .object({
    hash: hashSchema,
    number: quantitySchema,
    timestamp: quantitySchema
  })
  .passthrough();

export interface UniswapChainIndexerConfig {
  primaryRpcOrigin: string;
  secondaryRpcOrigin: string;
  rpcTimeoutMs: number;
  finalityConfirmations: number;
  pollIntervalMs: number;
  batchBlocks: number;
}

export interface UniswapAnalyticsIndexRepository {
  findCursor(chainId: number): Promise<UniswapSwapCursor | null>;
  initializeCursor(input: UniswapSwapCursor): Promise<UniswapSwapCursor>;
  commitRange(input: {
    expectedNextBlock: string;
    cursor: UniswapSwapCursor;
    events: readonly UniswapSwapEvent[];
  }): Promise<UniswapSwapCursor>;
  rewind(input: {
    expectedNextBlock: string;
    cursor: UniswapSwapCursor;
  }): Promise<UniswapSwapCursor>;
  replaceSnapshots(
    chainId: number,
    snapshots: readonly UniswapPoolSnapshot[]
  ): Promise<void>;
}

interface RpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params: readonly unknown[];
}

export interface UniswapIndexerRpcTransport {
  (
    origin: string,
    init: Readonly<{
      method: 'POST';
      headers: Readonly<{ 'content-type': 'application/json' }>;
      body: string;
      signal: AbortSignal;
    }>
  ): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
}

type RpcTransport = UniswapIndexerRpcTransport;

interface RpcResult {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: unknown;
}

function quantity(value: bigint): Hex {
  return `0x${value.toString(16)}`;
}

function fromQuantity(value: string): bigint {
  return BigInt(quantitySchema.parse(value));
}

function normalized(value: unknown): string {
  return JSON.stringify(value)?.toLowerCase() ?? '';
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function retryableRpcError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /HTTP (429|502|503|504)|aborted|fetch failed/i.test(error.message)
  );
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function utcDayStart(timestamp: bigint): bigint {
  return timestamp - (timestamp % 86_400n);
}

function fixed(value: bigint, decimals: number): string {
  const divisor = 10n ** BigInt(decimals);
  const whole = value / divisor;
  const fraction = (value % divisor)
    .toString()
    .padStart(decimals, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function ratio(numerator: bigint, denominator: bigint, precision = 18): string {
  if (denominator === 0n) throw new Error('Uniswap price denominator is zero.');
  return fixed((numerator * 10n ** BigInt(precision)) / denominator, precision);
}

function priceFromSqrt(
  sqrtPriceX96: bigint,
  stockIsToken0: boolean,
  stockDecimals: number,
  usdGDecimals: number
): string {
  const square = sqrtPriceX96 * sqrtPriceX96;
  const q192 = 1n << 192n;
  if (stockIsToken0) {
    return ratio(
      square * 10n ** BigInt(stockDecimals),
      q192 * 10n ** BigInt(usdGDecimals)
    );
  }
  return ratio(
    q192 * 10n ** BigInt(stockDecimals),
    square * 10n ** BigInt(usdGDecimals)
  );
}

function marketStockIsToken0(market: ApprovedStockTokenUniswapMarket): boolean {
  return (
    market.poolBinding.stockToken.toLowerCase() <
    market.poolBinding.usdG.toLowerCase()
  );
}

function marketForPool(
  markets: readonly ApprovedStockTokenUniswapMarket[]
): Map<string, ApprovedStockTokenUniswapMarket> {
  return new Map(
    markets.map((market) => [market.poolBinding.pool.toLowerCase(), market])
  );
}

function decodeSwap(
  market: ApprovedStockTokenUniswapMarket,
  raw: z.infer<typeof logSchema>,
  timestamp: bigint
): UniswapSwapEvent {
  if (raw.removed === true || raw.topics[0]?.toLowerCase() !== swapTopic) {
    throw new Error('RPC returned a removed or unexpected Uniswap log.');
  }
  const decoded = decodeEventLog({
    abi: [swapEvent],
    data: raw.data as Hex,
    topics: raw.topics as [Hex, ...Hex[]]
  });
  const args = decoded.args;
  const stockIsToken0 = marketStockIsToken0(market);
  const stockRaw = absolute(stockIsToken0 ? args.amount0 : args.amount1);
  const usdGRaw = absolute(stockIsToken0 ? args.amount1 : args.amount0);
  return {
    assetId: market.assetId,
    poolAddress: market.poolBinding.pool,
    transactionHash: raw.transactionHash,
    logIndex: Number(fromQuantity(raw.logIndex)),
    blockNumber: fromQuantity(raw.blockNumber).toString(),
    blockHash: raw.blockHash,
    blockTime: new Date(Number(timestamp) * 1000).toISOString(),
    stockTokenVolume: fixed(stockRaw, market.poolBinding.stockTokenDecimals),
    usdGVolume: fixed(usdGRaw, market.poolBinding.usdGDecimals),
    stockTokenPriceUsdG: priceFromSqrt(
      args.sqrtPriceX96,
      stockIsToken0,
      market.poolBinding.stockTokenDecimals,
      market.poolBinding.usdGDecimals
    )
  };
}

class JsonRpcClient {
  readonly #origin: string;
  readonly #timeoutMs: number;
  readonly #transport: RpcTransport;
  #nextId = 1;

  constructor(origin: string, timeoutMs: number, transport: RpcTransport) {
    this.#origin = new URL(origin).origin;
    this.#timeoutMs = timeoutMs;
    this.#transport = transport;
  }

  async batch(
    calls: readonly Readonly<{ method: string; params: readonly unknown[] }>[]
  ): Promise<unknown[]> {
    if (calls.length === 0) return [];
    const requests: RpcRequest[] = calls.map((call) => ({
      jsonrpc: '2.0',
      id: this.#nextId++,
      method: call.method,
      params: call.params
    }));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const response = await this.#transport(this.#origin, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(requests.length === 1 ? requests[0] : requests),
        signal: controller.signal
      });
      if (!response.ok)
        throw new Error(`RPC returned HTTP ${response.status}.`);
      const payload = await response.json();
      const results = z
        .array(
          z.object({ jsonrpc: z.literal('2.0'), id: z.number() }).passthrough()
        )
        .parse(Array.isArray(payload) ? payload : [payload]) as RpcResult[];
      const byId = new Map(results.map((result) => [result.id, result]));
      return requests.map(({ id }) => {
        const item = byId.get(id);
        if (!item || item.error !== undefined || item.result === undefined) {
          throw new Error('RPC batch returned an error or omitted a result.');
        }
        return item.result;
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}

const defaultTransport: RpcTransport = async (origin, init) =>
  fetch(origin, {
    ...init,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store'
  });

export class UniswapChainIndexer {
  readonly #repository: UniswapAnalyticsIndexRepository;
  readonly #primary: JsonRpcClient;
  readonly #secondary: JsonRpcClient;
  readonly #config: UniswapChainIndexerConfig;
  readonly #markets: readonly ApprovedStockTokenUniswapMarket[];
  readonly #marketsByPool: Map<string, ApprovedStockTokenUniswapMarket>;
  #activeBatchBlocks: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;
  #running = false;

  constructor(
    repository: UniswapAnalyticsIndexRepository,
    config: UniswapChainIndexerConfig,
    dependencies: {
      transport?: RpcTransport;
      markets?: readonly ApprovedStockTokenUniswapMarket[];
    } = {}
  ) {
    this.#repository = repository;
    this.#config = config;
    this.#activeBatchBlocks = config.batchBlocks;
    this.#markets = dependencies.markets ?? approvedStockTokenUniswapMarkets;
    this.#marketsByPool = marketForPool(this.#markets);
    const transport = dependencies.transport ?? defaultTransport;
    this.#primary = new JsonRpcClient(
      config.primaryRpcOrigin,
      config.rpcTimeoutMs,
      transport
    );
    this.#secondary = new JsonRpcClient(
      config.secondaryRpcOrigin,
      config.rpcTimeoutMs,
      transport
    );
  }

  start(onError: (error: unknown) => void = () => undefined): void {
    if (this.#running) return;
    this.#stopped = false;
    this.#running = true;
    const run = async () => {
      if (this.#stopped) return;
      let caughtUp = false;
      let failed = false;
      try {
        caughtUp = await this.runOnce();
      } catch (error) {
        failed = true;
        onError(error);
      }
      if (!this.#stopped) {
        this.#timer = setTimeout(
          () => void run(),
          caughtUp || failed ? this.#config.pollIntervalMs : 0
        );
      }
    };
    void run();
  }

  stop(): void {
    this.#stopped = true;
    this.#running = false;
    if (this.#timer) clearTimeout(this.#timer);
  }

  async #agreed(
    calls: readonly Readonly<{ method: string; params: readonly unknown[] }>[]
  ): Promise<unknown[]> {
    const [primary, secondary] = await this.#paired(calls);
    if (normalized(primary) !== normalized(secondary)) {
      throw new Error('Independent RPC providers disagreed.');
    }
    return primary;
  }

  async #paired(
    calls: readonly Readonly<{ method: string; params: readonly unknown[] }>[]
  ): Promise<[unknown[], unknown[]]> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await Promise.all([
          this.#primary.batch(calls),
          this.#secondary.batch(calls)
        ]);
      } catch (error) {
        if (attempt >= 4 || !retryableRpcError(error)) throw error;
        await delay(250 * 2 ** attempt);
      }
    }
  }

  async #block(blockNumber: bigint): Promise<z.infer<typeof blockSchema>> {
    const calls = [
      { method: 'eth_getBlockByNumber', params: [quantity(blockNumber), false] }
    ] as const;
    const [primaryRaw, secondaryRaw] = await this.#paired(calls);
    const primary = blockSchema.parse(primaryRaw[0]);
    const secondary = blockSchema.parse(secondaryRaw[0]);
    if (
      normalized({
        hash: primary.hash,
        number: primary.number,
        timestamp: primary.timestamp
      }) !==
      normalized({
        hash: secondary.hash,
        number: secondary.number,
        timestamp: secondary.timestamp
      })
    ) {
      throw new Error('Independent RPC providers disagreed on a block.');
    }
    if (fromQuantity(primary.number) !== blockNumber) {
      throw new Error('RPC returned an unexpected block.');
    }
    return primary;
  }

  async #heads(): Promise<bigint> {
    const calls = [
      { method: 'eth_chainId', params: [] },
      { method: 'eth_blockNumber', params: [] }
    ] as const;
    const [primary, secondary] = await this.#paired(calls);
    const primaryChain = fromQuantity(String(primary[0]));
    const secondaryChain = fromQuantity(String(secondary[0]));
    if (
      primaryChain !== BigInt(chainId) ||
      secondaryChain !== BigInt(chainId)
    ) {
      throw new Error('RPC provider is connected to the wrong chain.');
    }
    const primaryHead = fromQuantity(String(primary[1]));
    const secondaryHead = fromQuantity(String(secondary[1]));
    return primaryHead < secondaryHead ? primaryHead : secondaryHead;
  }

  async #initialize(): Promise<UniswapSwapCursor> {
    const anchor = await this.#block(networkStartBlock - 1n);
    return this.#repository.initializeCursor({
      chainId,
      nextBlock: networkStartBlock.toString(),
      anchorBlock: (networkStartBlock - 1n).toString(),
      anchorHash: anchor.hash,
      updatedAt: new Date().toISOString()
    });
  }

  async #rewind(cursor: UniswapSwapCursor): Promise<void> {
    const current = BigInt(cursor.nextBlock);
    const distance = BigInt(this.#config.batchBlocks);
    const next =
      current - networkStartBlock > distance
        ? current - distance
        : networkStartBlock;
    const anchor = await this.#block(next - 1n);
    await this.#repository.rewind({
      expectedNextBlock: cursor.nextBlock,
      cursor: {
        chainId,
        nextBlock: next.toString(),
        anchorBlock: (next - 1n).toString(),
        anchorHash: anchor.hash,
        updatedAt: new Date().toISOString()
      }
    });
  }

  async #readLogs(fromBlock: bigint, toBlock: bigint) {
    const regularMarkets = this.#markets.filter(
      (market) => !highVolumeSymbols.has(market.symbol)
    );
    const calls: Array<{ method: string; params: readonly unknown[] }> = [];
    for (let index = 0; index < regularMarkets.length; index += 16) {
      calls.push({
        method: 'eth_getLogs',
        params: [
          {
            address: regularMarkets
              .slice(index, index + 16)
              .map(({ poolBinding }) => poolBinding.pool),
            topics: [swapTopic],
            fromBlock: quantity(fromBlock),
            toBlock: quantity(toBlock)
          }
        ]
      });
    }
    for (const market of this.#markets.filter((candidate) =>
      highVolumeSymbols.has(candidate.symbol)
    )) {
      for (
        let start = fromBlock;
        start <= toBlock;
        start += maximumHighVolumePoolRange
      ) {
        const end =
          start + maximumHighVolumePoolRange - 1n < toBlock
            ? start + maximumHighVolumePoolRange - 1n
            : toBlock;
        calls.push({
          method: 'eth_getLogs',
          params: [
            {
              address: market.poolBinding.pool,
              topics: [swapTopic],
              fromBlock: quantity(start),
              toBlock: quantity(end)
            }
          ]
        });
      }
    }
    const primaryRaw: unknown[] = [];
    const secondaryRaw: unknown[] = [];
    for (let index = 0; index < calls.length; index += maximumRpcBatchSize) {
      const page = calls.slice(index, index + maximumRpcBatchSize);
      const [primaryPage, secondaryPage] = await this.#paired(page);
      primaryRaw.push(...primaryPage);
      secondaryRaw.push(...secondaryPage);
      if (index + page.length < calls.length) await delay(200);
    }
    const parse = (raw: unknown) => z.array(logSchema).max(20_000).parse(raw);
    const sort = (logs: z.infer<typeof logSchema>[]) =>
      logs.sort((left, right) => {
        const leftBlock = fromQuantity(left.blockNumber);
        const rightBlock = fromQuantity(right.blockNumber);
        if (leftBlock !== rightBlock) return leftBlock < rightBlock ? -1 : 1;
        return Number(
          fromQuantity(left.logIndex) - fromQuantity(right.logIndex)
        );
      });
    const primary = sort(primaryRaw.flatMap(parse));
    const secondary = sort(secondaryRaw.flatMap(parse));
    const projection = (logs: typeof primary) =>
      logs.map((log) => ({
        address: log.address,
        blockHash: log.blockHash,
        blockNumber: log.blockNumber,
        data: log.data,
        logIndex: log.logIndex,
        removed: log.removed ?? false,
        topics: log.topics,
        transactionHash: log.transactionHash
      }));
    if (normalized(projection(primary)) !== normalized(projection(secondary))) {
      throw new Error('Independent RPC providers disagreed on Uniswap logs.');
    }
    return primary;
  }

  async #dailyPeriods(
    fromBlock: bigint,
    toBlock: bigint
  ): Promise<{
    endHeader: z.infer<typeof blockSchema>;
    periods: readonly Readonly<{ firstBlock: bigint; timestamp: bigint }>[];
  }> {
    const firstHeader = await this.#block(fromBlock);
    const endHeader =
      fromBlock === toBlock ? firstHeader : await this.#block(toBlock);
    const firstTimestamp = fromQuantity(firstHeader.timestamp);
    const endTimestamp = fromQuantity(endHeader.timestamp);
    if (firstTimestamp > endTimestamp) {
      throw new Error('RPC returned non-monotonic block timestamps.');
    }

    const firstDay = utcDayStart(firstTimestamp);
    const endDay = utcDayStart(endTimestamp);
    const periods: Array<{ firstBlock: bigint; timestamp: bigint }> = [
      { firstBlock: fromBlock, timestamp: firstDay }
    ];
    for (let day = firstDay + 86_400n; day <= endDay; day += 86_400n) {
      let lower = periods.at(-1)!.firstBlock;
      let upper = toBlock;
      while (lower < upper) {
        const middle = lower + (upper - lower) / 2n;
        const header = await this.#block(middle);
        if (fromQuantity(header.timestamp) < day) lower = middle + 1n;
        else upper = middle;
      }
      const boundary = await this.#block(lower);
      const previous =
        lower > fromBlock ? await this.#block(lower - 1n) : undefined;
      if (
        fromQuantity(boundary.timestamp) < day ||
        (previous && fromQuantity(previous.timestamp) >= day)
      ) {
        throw new Error('RPC returned an invalid UTC day boundary.');
      }
      periods.push({ firstBlock: lower, timestamp: day });
    }
    return { endHeader, periods };
  }

  async #snapshot(
    finalizedBlock: bigint,
    header: z.infer<typeof blockSchema>
  ): Promise<void> {
    const calls = this.#markets.flatMap((market) => {
      const pool = market.poolBinding.pool;
      const encodedPool = pool.slice(2).toLowerCase().padStart(64, '0');
      return [
        {
          method: 'eth_call',
          params: [{ to: pool, data: '0x3850c7bd' }, quantity(finalizedBlock)]
        },
        {
          method: 'eth_call',
          params: [{ to: pool, data: '0x1a686502' }, quantity(finalizedBlock)]
        },
        {
          method: 'eth_call',
          params: [
            {
              to: market.poolBinding.stockToken,
              data: `0x70a08231${encodedPool}`
            },
            quantity(finalizedBlock)
          ]
        },
        {
          method: 'eth_call',
          params: [
            { to: market.poolBinding.usdG, data: `0x70a08231${encodedPool}` },
            quantity(finalizedBlock)
          ]
        }
      ];
    });
    const results: unknown[] = [];
    for (
      let index = 0;
      index < calls.length;
      index += maximumSnapshotBatchSize
    ) {
      const page = calls.slice(index, index + maximumSnapshotBatchSize);
      results.push(...(await this.#agreed(page)));
      if (index + page.length < calls.length) await delay(200);
    }
    const observedAt = new Date().toISOString();
    const blockTime = new Date(
      Number(fromQuantity(header.timestamp)) * 1000
    ).toISOString();
    const snapshots: UniswapPoolSnapshot[] = this.#markets.map(
      (market, index) => {
        const offset = index * 4;
        const slot0 = String(results[offset]);
        const liquidity = String(results[offset + 1]);
        const stockBalance = String(results[offset + 2]);
        const usdGBalance = String(results[offset + 3]);
        const sqrt = BigInt(`0x${slot0.slice(2, 66)}`);
        return {
          assetId: market.assetId,
          poolAddress: market.poolBinding.pool,
          blockNumber: finalizedBlock.toString(),
          blockHash: header.hash,
          blockTime,
          observedAt,
          stockTokenPriceUsdG: priceFromSqrt(
            sqrt,
            marketStockIsToken0(market),
            market.poolBinding.stockTokenDecimals,
            market.poolBinding.usdGDecimals
          ),
          activeLiquidityRaw: BigInt(liquidity).toString(),
          stockTokenLocked: fixed(
            BigInt(stockBalance),
            market.poolBinding.stockTokenDecimals
          ),
          usdGLocked: fixed(
            BigInt(usdGBalance),
            market.poolBinding.usdGDecimals
          )
        };
      }
    );
    await this.#repository.replaceSnapshots(chainId, snapshots);
  }

  public async runOnce(): Promise<boolean> {
    const head = await this.#heads();
    const confirmations = BigInt(this.#config.finalityConfirmations);
    if (head < confirmations) return true;
    const finalized = head - confirmations;
    const cursor =
      (await this.#repository.findCursor(chainId)) ??
      (await this.#initialize());
    const anchor = await this.#block(BigInt(cursor.anchorBlock!));
    if (anchor.hash.toLowerCase() !== cursor.anchorHash!.toLowerCase()) {
      await this.#rewind(cursor);
      return false;
    }
    const from = BigInt(cursor.nextBlock);
    if (from > finalized) {
      await this.#snapshot(finalized, await this.#block(finalized));
      return true;
    }
    const maximum = from + BigInt(this.#activeBatchBlocks) - 1n;
    const to = maximum < finalized ? maximum : finalized;
    let logs: z.infer<typeof logSchema>[];
    try {
      logs = await this.#readLogs(from, to);
    } catch (error) {
      if (this.#activeBatchBlocks > 100) {
        this.#activeBatchBlocks = Math.max(
          100,
          Math.floor(this.#activeBatchBlocks / 2)
        );
        return false;
      }
      throw error;
    }
    const { endHeader, periods } = await this.#dailyPeriods(from, to);
    let periodIndex = 0;
    const events = logs.map((log) => {
      const market = this.#marketsByPool.get(log.address.toLowerCase());
      if (!market) {
        throw new Error('Uniswap log did not match an approved pool.');
      }
      const blockNumber = fromQuantity(log.blockNumber);
      if (blockNumber < from || blockNumber > to) {
        throw new Error('Uniswap log was outside the requested block range.');
      }
      while (
        periodIndex + 1 < periods.length &&
        blockNumber >= periods[periodIndex + 1]!.firstBlock
      ) {
        periodIndex += 1;
      }
      return decodeSwap(market, log, periods[periodIndex]!.timestamp);
    });
    await this.#repository.commitRange({
      expectedNextBlock: cursor.nextBlock,
      cursor: {
        chainId,
        nextBlock: (to + 1n).toString(),
        anchorBlock: to.toString(),
        anchorHash: endHeader.hash,
        updatedAt: new Date().toISOString()
      },
      events
    });
    if (to === finalized) {
      await this.#snapshot(finalized, endHeader);
      return true;
    }
    return false;
  }
}

export function readUniswapChainIndexerConfig(
  env: Record<string, string | undefined>
): UniswapChainIndexerConfig | null {
  if (env.DINO_UNISWAP_INDEXER_ENABLED !== 'true') return null;

  const rpcOrigin = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`Uniswap indexer requires ${name}.`);
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`Uniswap indexer ${name} is invalid.`);
    }
    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      url.pathname !== '/' ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      throw new Error(`Uniswap indexer ${name} is invalid.`);
    }
    if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
    return url.origin;
  };
  const integer = (
    name: string,
    fallback: number,
    minimum: number,
    maximum: number
  ): number => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new Error(`Uniswap indexer ${name} is invalid.`);
    }
    return value;
  };

  const primaryRpcOrigin = rpcOrigin('DINO_UNISWAP_INDEXER_PRIMARY_RPC_ORIGIN');
  const secondaryRpcOrigin = rpcOrigin(
    'DINO_UNISWAP_INDEXER_SECONDARY_RPC_ORIGIN'
  );
  if (primaryRpcOrigin === secondaryRpcOrigin) {
    throw new Error('Uniswap indexer RPC origins must be independent.');
  }

  return {
    primaryRpcOrigin,
    secondaryRpcOrigin,
    rpcTimeoutMs: integer(
      'DINO_UNISWAP_INDEXER_RPC_TIMEOUT_MS',
      30_000,
      250,
      30_000
    ),
    finalityConfirmations: integer(
      'DINO_UNISWAP_INDEXER_FINALITY_CONFIRMATIONS',
      12,
      1,
      1000
    ),
    pollIntervalMs: integer(
      'DINO_UNISWAP_INDEXER_POLL_INTERVAL_MS',
      30_000,
      1000,
      300_000
    ),
    batchBlocks: integer(
      'DINO_UNISWAP_INDEXER_BATCH_BLOCKS',
      100_000,
      100,
      250_000
    )
  };
}
