import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

const hashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const addressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const assetIdSchema = hashSchema;
const uintStringSchema = z.string().regex(/^\d+$/);
const decimalSchema = z.string().regex(/^\d+(?:\.\d+)?$/);
const isoSchema = z.iso.datetime();

export interface UniswapSwapCursor {
  chainId: number;
  nextBlock: string;
  anchorBlock: string | null;
  anchorHash: string | null;
  updatedAt: string;
}

export interface UniswapSwapEvent {
  assetId: string;
  poolAddress: string;
  transactionHash: string;
  logIndex: number;
  blockNumber: string;
  blockHash: string;
  blockTime: string;
  stockTokenVolume: string;
  usdGVolume: string;
  stockTokenPriceUsdG: string;
}

export interface UniswapPoolSnapshot {
  assetId: string;
  poolAddress: string;
  blockNumber: string;
  blockHash: string;
  blockTime: string;
  observedAt: string;
  stockTokenPriceUsdG: string;
  activeLiquidityRaw: string;
  stockTokenLocked: string;
  usdGLocked: string;
}

export interface UniswapStoredAnalytics {
  indexedBlock: string;
  indexedBlockHash: string;
  asOf: string;
  current: {
    stockTokenPriceUsdG: string;
    activeLiquidityRaw: string;
    stockTokenLocked: string;
    usdGLocked: string;
    cumulativeStockTokenVolume: string;
    cumulativeUsdGVolume: string;
    transactionCount: string;
  };
  daily: Array<{
    periodStartUnix: string;
    stockTokenPriceUsdG: string;
    stockTokenVolume: string;
    usdGVolume: string;
    swapCount: string;
  }>;
}

function validCursor(input: UniswapSwapCursor): UniswapSwapCursor {
  const parsed = z
    .object({
      chainId: z.number().int().positive(),
      nextBlock: uintStringSchema,
      anchorBlock: uintStringSchema.nullable(),
      anchorHash: hashSchema.nullable(),
      updatedAt: isoSchema
    })
    .strict()
    .parse(input);
  const next = BigInt(parsed.nextBlock);
  if (
    (next === 0n &&
      (parsed.anchorBlock !== null || parsed.anchorHash !== null)) ||
    (next > 0n &&
      (parsed.anchorBlock === null ||
        parsed.anchorHash === null ||
        BigInt(parsed.anchorBlock) !== next - 1n))
  ) {
    throw new Error('Uniswap analytics cursor anchor is invalid.');
  }
  return parsed;
}

const eventSchema = z
  .object({
    assetId: assetIdSchema,
    poolAddress: addressSchema,
    transactionHash: hashSchema,
    logIndex: z.number().int().nonnegative(),
    blockNumber: uintStringSchema,
    blockHash: hashSchema,
    blockTime: isoSchema,
    stockTokenVolume: decimalSchema,
    usdGVolume: decimalSchema,
    stockTokenPriceUsdG: decimalSchema
  })
  .strict();

const snapshotSchema = z
  .object({
    assetId: assetIdSchema,
    poolAddress: addressSchema,
    blockNumber: uintStringSchema,
    blockHash: hashSchema,
    blockTime: isoSchema,
    observedAt: isoSchema,
    stockTokenPriceUsdG: decimalSchema,
    activeLiquidityRaw: uintStringSchema,
    stockTokenLocked: decimalSchema,
    usdGLocked: decimalSchema
  })
  .strict();

function cursorFromRow(row: Record<string, unknown>): UniswapSwapCursor {
  return validCursor({
    chainId: Number(row.chain_id),
    nextBlock: uintStringSchema.parse(row.next_block),
    anchorBlock:
      row.anchor_block === null || row.anchor_block === undefined
        ? null
        : uintStringSchema.parse(row.anchor_block),
    anchorHash:
      row.anchor_hash === null || row.anchor_hash === undefined
        ? null
        : hashSchema.parse(row.anchor_hash),
    updatedAt: new Date(row.updated_at as string | Date).toISOString()
  });
}

export class PostgresUniswapAnalyticsRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async findCursor(chainId: number): Promise<UniswapSwapCursor | null> {
    const validChainId = z.number().int().positive().parse(chainId);
    const rows = await this.#sql`
      select chain_id, next_block::text as next_block,
        anchor_block::text as anchor_block, anchor_hash, updated_at
      from uniswap_swap_cursor where chain_id = ${validChainId} limit 1
    `;
    return rows[0] ? cursorFromRow(rows[0]) : null;
  }

  public async initializeCursor(
    input: UniswapSwapCursor
  ): Promise<UniswapSwapCursor> {
    const cursor = validCursor(input);
    const rows = await this.#sql`
      insert into uniswap_swap_cursor (
        chain_id, next_block, anchor_block, anchor_hash, updated_at
      ) values (
        ${cursor.chainId}, ${cursor.nextBlock}, ${cursor.anchorBlock},
        ${cursor.anchorHash}, ${cursor.updatedAt}
      )
      on conflict (chain_id) do nothing
      returning chain_id, next_block::text as next_block,
        anchor_block::text as anchor_block, anchor_hash, updated_at
    `;
    const current = rows[0]
      ? cursorFromRow(rows[0])
      : await this.findCursor(cursor.chainId);
    if (!current)
      throw new Error('Uniswap analytics cursor initialization failed.');
    return current;
  }

  public async commitRange(input: {
    expectedNextBlock: string;
    cursor: UniswapSwapCursor;
    events: readonly UniswapSwapEvent[];
  }): Promise<UniswapSwapCursor> {
    const expected = uintStringSchema.parse(input.expectedNextBlock);
    const cursor = validCursor(input.cursor);
    const events = z.array(eventSchema).max(100_000).parse(input.events);
    if (BigInt(cursor.nextBlock) <= BigInt(expected)) {
      throw new Error('Uniswap analytics range must advance its cursor.');
    }
    for (const event of events) {
      const block = BigInt(event.blockNumber);
      if (block < BigInt(expected) || block >= BigInt(cursor.nextBlock)) {
        throw new Error('Uniswap swap event is outside its committed range.');
      }
    }

    return this.#sql.begin(async (transaction) => {
      const rows = await transaction`
        select next_block::text as next_block
        from uniswap_swap_cursor
        where chain_id = ${cursor.chainId}
        for update
      `;
      if (!rows[0] || String(rows[0].next_block) !== expected) {
        throw new Error('Uniswap analytics cursor changed before commit.');
      }
      for (let index = 0; index < events.length; index += 2000) {
        const page = events.slice(index, index + 2000).map((event) => ({
          chain_id: cursor.chainId,
          asset_id: event.assetId,
          pool_address: event.poolAddress,
          transaction_hash: event.transactionHash,
          log_index: event.logIndex,
          block_number: event.blockNumber,
          block_hash: event.blockHash,
          block_time: event.blockTime,
          stock_token_volume: event.stockTokenVolume,
          usdg_volume: event.usdGVolume,
          stock_token_price_usdg: event.stockTokenPriceUsdG
        }));
        const inserted = await transaction`
          insert into uniswap_swap_event ${transaction(
            page,
            'chain_id',
            'asset_id',
            'pool_address',
            'transaction_hash',
            'log_index',
            'block_number',
            'block_hash',
            'block_time',
            'stock_token_volume',
            'usdg_volume',
            'stock_token_price_usdg'
          )}
          on conflict (chain_id, transaction_hash, log_index) do update set
            asset_id = excluded.asset_id
          where lower(uniswap_swap_event.asset_id) = lower(excluded.asset_id)
            and lower(uniswap_swap_event.pool_address) =
              lower(excluded.pool_address)
            and uniswap_swap_event.block_number = excluded.block_number
            and lower(uniswap_swap_event.block_hash) = lower(excluded.block_hash)
          returning transaction_hash
        `;
        if (inserted.length !== page.length) {
          throw new Error('Conflicting Uniswap swap identity.');
        }
      }
      const updated = await transaction`
        update uniswap_swap_cursor set
          next_block = ${cursor.nextBlock},
          anchor_block = ${cursor.anchorBlock},
          anchor_hash = ${cursor.anchorHash},
          updated_at = ${cursor.updatedAt}
        where chain_id = ${cursor.chainId}
          and next_block = ${expected}
        returning chain_id, next_block::text as next_block,
          anchor_block::text as anchor_block, anchor_hash, updated_at
      `;
      if (!updated[0])
        throw new Error('Uniswap analytics cursor commit failed.');
      return cursorFromRow(updated[0]);
    });
  }

  public async rewind(input: {
    expectedNextBlock: string;
    cursor: UniswapSwapCursor;
  }): Promise<UniswapSwapCursor> {
    const expected = uintStringSchema.parse(input.expectedNextBlock);
    const cursor = validCursor(input.cursor);
    if (BigInt(cursor.nextBlock) >= BigInt(expected)) {
      throw new Error('Uniswap analytics rewind must move backward.');
    }
    return this.#sql.begin(async (transaction) => {
      const current = await transaction`
        select next_block::text as next_block
        from uniswap_swap_cursor where chain_id = ${cursor.chainId} for update
      `;
      if (!current[0] || String(current[0].next_block) !== expected) {
        throw new Error('Uniswap analytics cursor changed before rewind.');
      }
      await transaction`
        delete from uniswap_swap_event
        where chain_id = ${cursor.chainId}
          and block_number >= ${cursor.nextBlock}
      `;
      await transaction`
        delete from uniswap_pool_snapshot where chain_id = ${cursor.chainId}
      `;
      const rows = await transaction`
        update uniswap_swap_cursor set
          next_block = ${cursor.nextBlock}, anchor_block = ${cursor.anchorBlock},
          anchor_hash = ${cursor.anchorHash}, updated_at = ${cursor.updatedAt}
        where chain_id = ${cursor.chainId}
        returning chain_id, next_block::text as next_block,
          anchor_block::text as anchor_block, anchor_hash, updated_at
      `;
      return cursorFromRow(rows[0]!);
    });
  }

  public async replaceSnapshots(
    chainId: number,
    inputs: readonly UniswapPoolSnapshot[]
  ): Promise<void> {
    const validChainId = z.number().int().positive().parse(chainId);
    const snapshots = z.array(snapshotSchema).max(100).parse(inputs);
    await this.#sql.begin(async (transaction) => {
      for (const snapshot of snapshots) {
        await transaction`
          insert into uniswap_pool_snapshot (
            chain_id, asset_id, pool_address, block_number, block_hash,
            block_time, observed_at, stock_token_price_usdg,
            active_liquidity_raw, stock_token_locked, usdg_locked
          ) values (
            ${validChainId}, ${snapshot.assetId}, ${snapshot.poolAddress},
            ${snapshot.blockNumber}, ${snapshot.blockHash}, ${snapshot.blockTime},
            ${snapshot.observedAt}, ${snapshot.stockTokenPriceUsdG},
            ${snapshot.activeLiquidityRaw}, ${snapshot.stockTokenLocked},
            ${snapshot.usdGLocked}
          )
          on conflict (chain_id, asset_id) do update set
            pool_address = excluded.pool_address,
            block_number = excluded.block_number,
            block_hash = excluded.block_hash,
            block_time = excluded.block_time,
            observed_at = excluded.observed_at,
            stock_token_price_usdg = excluded.stock_token_price_usdg,
            active_liquidity_raw = excluded.active_liquidity_raw,
            stock_token_locked = excluded.stock_token_locked,
            usdg_locked = excluded.usdg_locked
        `;
      }
    });
  }

  public async read(
    chainId: number,
    assetId: string,
    days: number
  ): Promise<UniswapStoredAnalytics | null> {
    const validChainId = z.number().int().positive().parse(chainId);
    const validAssetId = assetIdSchema.parse(assetId);
    const validDays = z.number().int().min(1).max(90).parse(days);
    const current = await this.#sql`
      select
        block_number::text as indexed_block, block_hash as indexed_block_hash,
        observed_at as as_of, stock_token_price_usdg::text,
        active_liquidity_raw::text, stock_token_locked::text, usdg_locked::text,
        coalesce((
          select sum(stock_token_volume) from uniswap_swap_event event
          where event.chain_id = snapshot.chain_id
            and lower(event.asset_id) = lower(snapshot.asset_id)
        ), 0)::text as cumulative_stock_token_volume,
        coalesce((
          select sum(usdg_volume) from uniswap_swap_event event
          where event.chain_id = snapshot.chain_id
            and lower(event.asset_id) = lower(snapshot.asset_id)
        ), 0)::text as cumulative_usdg_volume,
        (
          select count(*) from uniswap_swap_event event
          where event.chain_id = snapshot.chain_id
            and lower(event.asset_id) = lower(snapshot.asset_id)
        )::text as transaction_count
      from uniswap_pool_snapshot snapshot
      where chain_id = ${validChainId}
        and lower(asset_id) = lower(${validAssetId})
        and observed_at >= now() - interval '5 minutes'
      limit 1
    `;
    if (!current[0]) return null;
    const daily = await this.#sql`
      select
        extract(epoch from date_trunc('day', block_time))::bigint::text
          as period_start_unix,
        case
          when sum(stock_token_volume) > 0
          then (sum(usdg_volume) / sum(stock_token_volume))::text
          else 0::text
        end as stock_token_price_usdg,
        sum(stock_token_volume)::text as stock_token_volume,
        sum(usdg_volume)::text as usdg_volume,
        count(*)::text as swap_count
      from uniswap_swap_event
      where chain_id = ${validChainId}
        and lower(asset_id) = lower(${validAssetId})
        and block_time >= date_trunc('day', now())
          - (${validDays - 1} * interval '1 day')
      group by date_trunc('day', block_time)
      order by date_trunc('day', block_time)
    `;
    const row = current[0];
    return {
      indexedBlock: String(row.indexed_block),
      indexedBlockHash: String(row.indexed_block_hash),
      asOf: new Date(row.as_of as string | Date).toISOString(),
      current: {
        stockTokenPriceUsdG: String(row.stock_token_price_usdg),
        activeLiquidityRaw: String(row.active_liquidity_raw),
        stockTokenLocked: String(row.stock_token_locked),
        usdGLocked: String(row.usdg_locked),
        cumulativeStockTokenVolume: String(row.cumulative_stock_token_volume),
        cumulativeUsdGVolume: String(row.cumulative_usdg_volume),
        transactionCount: String(row.transaction_count)
      },
      daily: daily.map((point) => ({
        periodStartUnix: String(point.period_start_unix),
        stockTokenPriceUsdG: String(point.stock_token_price_usdg),
        stockTokenVolume: String(point.stock_token_volume),
        usdGVolume: String(point.usdg_volume),
        swapCount: String(point.swap_count)
      }))
    };
  }
}

export interface UniswapAnalyticsRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresUniswapAnalyticsRepository;
}

export function connectUniswapAnalyticsRepository(
  databaseUrl: string
): UniswapAnalyticsRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 2 });
  return {
    repository: new PostgresUniswapAnalyticsRepository(sql),
    close: async () => sql.end()
  };
}
