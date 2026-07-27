import {
  assetHistoryEventSchema,
  publicIdentifierSchema,
  type AssetHistoryEvent
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

const historyQuerySchema = z
  .object({
    assetId: publicIdentifierSchema,
    limit: z.number().int().min(1).max(100)
  })
  .strict();

const timestampSchema = z
  .union([z.date(), z.string().datetime()])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const historyRowSchema = z
  .object({
    id: assetHistoryEventSchema.shape.id,
    asset_id: assetHistoryEventSchema.shape.assetId,
    transaction_hash: assetHistoryEventSchema.shape.transactionHash,
    block_number: assetHistoryEventSchema.shape.blockNumber,
    log_index: assetHistoryEventSchema.shape.logIndex,
    event_name: assetHistoryEventSchema.shape.eventName,
    finality: assetHistoryEventSchema.shape.finality,
    observed_at: timestampSchema,
    finalized_at: timestampSchema
  })
  .strict();

export class PostgresAssetHistoryRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async listForAsset(input: {
    assetId: string;
    limit: number;
  }): Promise<AssetHistoryEvent[]> {
    const query = historyQuerySchema.parse(input);
    const rows = await this.#sql`
      select
        id,
        asset_id,
        transaction_hash,
        block_number::text as block_number,
        log_index,
        event_name,
        finality,
        observed_at,
        finalized_at
      from chain_event
      where asset_id = ${query.assetId}
        and finality = 'final'
        and finalized_at is not null
      order by block_number desc, log_index desc, transaction_hash asc
      limit ${query.limit}
    `;

    return rows.map((row) => {
      const parsed = historyRowSchema.parse(row);
      return assetHistoryEventSchema.parse({
        id: parsed.id,
        assetId: parsed.asset_id,
        transactionHash: parsed.transaction_hash,
        blockNumber: parsed.block_number,
        logIndex: parsed.log_index,
        eventName: parsed.event_name,
        finality: parsed.finality,
        observedAt: parsed.observed_at,
        finalizedAt: parsed.finalized_at,
        source: 'observed_onchain'
      });
    });
  }
}

export interface AssetHistoryRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresAssetHistoryRepository;
}

export function connectAssetHistoryRepository(
  databaseUrl: string
): AssetHistoryRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresAssetHistoryRepository(sql),
    close: async () => sql.end()
  };
}
