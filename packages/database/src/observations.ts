import {
  isoDateTimeSchema,
  publicIdentifierSchema,
  transactionHashSchema,
  unsignedIntegerStringSchema
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

const postgresBigintMax = 9_223_372_036_854_775_807n;

const blockNumberSchema = unsignedIntegerStringSchema.refine(
  (value) => BigInt(value) <= postgresBigintMax,
  'Block number exceeds the PostgreSQL bigint range.'
);

const eventFinalitySchema = z.enum(['pending', 'final', 'orphaned']);

export const observationCursorSchema = z
  .object({
    networkId: publicIdentifierSchema,
    nextBlock: blockNumberSchema,
    anchorBlock: blockNumberSchema.nullable(),
    anchorHash: transactionHashSchema.nullable(),
    updatedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine((cursor, context) => {
    const nextBlock = BigInt(cursor.nextBlock);
    const hasAnchorBlock = cursor.anchorBlock !== null;
    const hasAnchorHash = cursor.anchorHash !== null;
    if (hasAnchorBlock !== hasAnchorHash) {
      context.addIssue({
        code: 'custom',
        message: 'Observation cursor anchor block and hash must be paired.'
      });
      return;
    }
    if (nextBlock === 0n && hasAnchorBlock) {
      context.addIssue({
        code: 'custom',
        message: 'Genesis cursor cannot have an anchor.'
      });
    }
    if (
      nextBlock > 0n &&
      (!cursor.anchorBlock || BigInt(cursor.anchorBlock) !== nextBlock - 1n)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Observation cursor anchor must precede the next block.'
      });
    }
  });

export type ObservationCursor = z.infer<typeof observationCursorSchema>;

export const chainEventProjectionSchema = z
  .object({
    id: publicIdentifierSchema,
    networkId: publicIdentifierSchema,
    assetId: publicIdentifierSchema.nullable(),
    transactionHash: transactionHashSchema,
    blockNumber: blockNumberSchema,
    blockHash: transactionHashSchema,
    logIndex: z.number().int().min(0).max(2_147_483_647),
    eventName: publicIdentifierSchema,
    finality: eventFinalitySchema,
    observedAt: isoDateTimeSchema,
    finalizedAt: isoDateTimeSchema.nullable()
  })
  .strict()
  .superRefine((event, context) => {
    if (event.finality === 'pending' && event.finalizedAt !== null) {
      context.addIssue({
        code: 'custom',
        message: 'Pending event cannot have a finalization time.'
      });
    }
    if (event.finality === 'final' && event.finalizedAt === null) {
      context.addIssue({
        code: 'custom',
        message: 'Final event requires a finalization time.'
      });
    }
    if (
      event.finalizedAt &&
      Date.parse(event.finalizedAt) < Date.parse(event.observedAt)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Finalization time cannot precede observation time.'
      });
    }
  });

export type ChainEventProjection = z.infer<typeof chainEventProjectionSchema>;

export const commitObservationBatchSchema = z
  .object({
    expectedNextBlock: blockNumberSchema,
    cursor: observationCursorSchema,
    events: z.array(chainEventProjectionSchema).max(10_000)
  })
  .strict()
  .superRefine((batch, context) => {
    const start = BigInt(batch.expectedNextBlock);
    const end = BigInt(batch.cursor.nextBlock);
    if (end <= start) {
      context.addIssue({
        code: 'custom',
        message: 'Observation batch must advance the cursor.'
      });
    }
    for (const [index, event] of batch.events.entries()) {
      const block = BigInt(event.blockNumber);
      if (event.networkId !== batch.cursor.networkId) {
        context.addIssue({
          code: 'custom',
          path: ['events', index, 'networkId'],
          message: 'Observation event network does not match the cursor.'
        });
      }
      if (block < start || block >= end) {
        context.addIssue({
          code: 'custom',
          path: ['events', index, 'blockNumber'],
          message: 'Observation event is outside the committed block range.'
        });
      }
    }
  });

export type CommitObservationBatch = z.infer<
  typeof commitObservationBatchSchema
>;

export const rewindObservationCursorSchema = z
  .object({
    expectedNextBlock: blockNumberSchema,
    cursor: observationCursorSchema
  })
  .strict()
  .superRefine((rewind, context) => {
    if (BigInt(rewind.cursor.nextBlock) >= BigInt(rewind.expectedNextBlock)) {
      context.addIssue({
        code: 'custom',
        message: 'Observation rewind must move the cursor backward.'
      });
    }
  });

const timestampSchema = z
  .union([z.date(), isoDateTimeSchema])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const cursorRowSchema = z
  .object({
    network_id: publicIdentifierSchema,
    next_block: blockNumberSchema,
    anchor_block: blockNumberSchema.nullable(),
    anchor_hash: transactionHashSchema.nullable(),
    updated_at: timestampSchema
  })
  .strict();

const eventRowSchema = z
  .object({
    id: publicIdentifierSchema,
    network_id: publicIdentifierSchema,
    asset_id: publicIdentifierSchema.nullable(),
    transaction_hash: transactionHashSchema,
    block_number: blockNumberSchema,
    block_hash: transactionHashSchema,
    log_index: z.number().int().min(0).max(2_147_483_647),
    event_name: publicIdentifierSchema,
    finality: eventFinalitySchema,
    observed_at: timestampSchema,
    finalized_at: timestampSchema.nullable()
  })
  .strict();

function parseCursor(row: unknown): ObservationCursor {
  const parsed = cursorRowSchema.parse(row);
  return observationCursorSchema.parse({
    networkId: parsed.network_id,
    nextBlock: parsed.next_block,
    anchorBlock: parsed.anchor_block,
    anchorHash: parsed.anchor_hash,
    updatedAt: parsed.updated_at
  });
}

function parseEvent(row: unknown): ChainEventProjection {
  const parsed = eventRowSchema.parse(row);
  return chainEventProjectionSchema.parse({
    id: parsed.id,
    networkId: parsed.network_id,
    assetId: parsed.asset_id,
    transactionHash: parsed.transaction_hash,
    blockNumber: parsed.block_number,
    blockHash: parsed.block_hash,
    logIndex: parsed.log_index,
    eventName: parsed.event_name,
    finality: parsed.finality,
    observedAt: parsed.observed_at,
    finalizedAt: parsed.finalized_at
  });
}

export class PostgresObservationRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async findCursor(
    networkId: string
  ): Promise<ObservationCursor | null> {
    const validNetworkId = publicIdentifierSchema.parse(networkId);
    const rows = await this.#sql`
      select
        network_id,
        next_block::text as next_block,
        anchor_block::text as anchor_block,
        anchor_hash,
        updated_at
      from observation_cursor
      where network_id = ${validNetworkId}
      limit 1
    `;
    return rows[0] ? parseCursor(rows[0]) : null;
  }

  public async initializeCursor(
    input: ObservationCursor
  ): Promise<ObservationCursor> {
    const cursor = observationCursorSchema.parse(input);
    const rows = await this.#sql`
      insert into observation_cursor (
        network_id, next_block, anchor_block, anchor_hash, updated_at
      ) values (
        ${cursor.networkId}, ${cursor.nextBlock}, ${cursor.anchorBlock},
        ${cursor.anchorHash}, ${cursor.updatedAt}
      )
      on conflict (network_id) do nothing
      returning
        network_id,
        next_block::text as next_block,
        anchor_block::text as anchor_block,
        anchor_hash,
        updated_at
    `;
    if (rows[0]) {
      return parseCursor(rows[0]);
    }
    const current = await this.findCursor(cursor.networkId);
    if (
      !current ||
      current.nextBlock !== cursor.nextBlock ||
      current.anchorBlock !== cursor.anchorBlock ||
      current.anchorHash?.toLowerCase() !== cursor.anchorHash?.toLowerCase()
    ) {
      throw new Error('Observation cursor is already initialized differently.');
    }
    return current;
  }

  public async commitBatch(
    input: CommitObservationBatch
  ): Promise<ObservationCursor> {
    const batch = commitObservationBatchSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const cursorRows = await transaction`
        select next_block::text as next_block, updated_at
        from observation_cursor
        where network_id = ${batch.cursor.networkId}
        for update
      `;
      if (!cursorRows[0]) {
        throw new Error('Observation cursor is not initialized.');
      }
      const currentNextBlock = blockNumberSchema.parse(
        cursorRows[0].next_block
      );
      if (currentNextBlock !== batch.expectedNextBlock) {
        throw new Error('Observation cursor changed before batch commit.');
      }
      const currentUpdatedAt = timestampSchema.parse(cursorRows[0].updated_at);
      if (Date.parse(batch.cursor.updatedAt) <= Date.parse(currentUpdatedAt)) {
        throw new Error('Observation cursor update time must advance.');
      }

      for (const event of batch.events) {
        const rows = await transaction`
          insert into chain_event (
            id, network_id, asset_id, transaction_hash, block_number,
            block_hash, log_index, event_name, finality, observed_at,
            finalized_at
          ) values (
            ${event.id}, ${event.networkId}, ${event.assetId},
            ${event.transactionHash}, ${event.blockNumber}, ${event.blockHash},
            ${event.logIndex}, ${event.eventName}, ${event.finality},
            ${event.observedAt}, ${event.finalizedAt}
          )
          on conflict (network_id, transaction_hash, log_index) do update set
            finality = excluded.finality,
            finalized_at = excluded.finalized_at
          where chain_event.id = excluded.id
            and chain_event.asset_id is not distinct from excluded.asset_id
            and chain_event.block_number = excluded.block_number
            and lower(chain_event.block_hash) = lower(excluded.block_hash)
            and chain_event.event_name = excluded.event_name
          returning id
        `;
        if (!rows[0]) {
          throw new Error('Conflicting chain event identity.');
        }
      }

      const updatedRows = await transaction`
        update observation_cursor set
          next_block = ${batch.cursor.nextBlock},
          anchor_block = ${batch.cursor.anchorBlock},
          anchor_hash = ${batch.cursor.anchorHash},
          updated_at = ${batch.cursor.updatedAt}
        where network_id = ${batch.cursor.networkId}
        returning
          network_id,
          next_block::text as next_block,
          anchor_block::text as anchor_block,
          anchor_hash,
          updated_at
      `;
      return parseCursor(updatedRows[0]);
    });
  }

  public async rewindCursor(input: {
    expectedNextBlock: string;
    cursor: ObservationCursor;
  }): Promise<ObservationCursor> {
    const rewind = rewindObservationCursorSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const rows = await transaction`
        update observation_cursor set
          next_block = ${rewind.cursor.nextBlock},
          anchor_block = ${rewind.cursor.anchorBlock},
          anchor_hash = ${rewind.cursor.anchorHash},
          updated_at = ${rewind.cursor.updatedAt}
        where network_id = ${rewind.cursor.networkId}
          and next_block = ${rewind.expectedNextBlock}
          and updated_at < ${rewind.cursor.updatedAt}
        returning
          network_id,
          next_block::text as next_block,
          anchor_block::text as anchor_block,
          anchor_hash,
          updated_at
      `;
      if (!rows[0]) {
        throw new Error('Observation cursor changed before rewind.');
      }
      return parseCursor(rows[0]);
    });
  }

  public async listEventsFrom(
    networkId: string,
    fromBlock: string
  ): Promise<ChainEventProjection[]> {
    const validNetworkId = publicIdentifierSchema.parse(networkId);
    const validFromBlock = blockNumberSchema.parse(fromBlock);
    const rows = await this.#sql`
      select
        id,
        network_id,
        asset_id,
        transaction_hash,
        block_number::text as block_number,
        block_hash,
        log_index,
        event_name,
        finality,
        observed_at,
        finalized_at
      from chain_event
      where network_id = ${validNetworkId}
        and block_number >= ${validFromBlock}
      order by block_number asc, log_index asc, transaction_hash asc
    `;
    return rows.map(parseEvent);
  }
}

export interface ObservationRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresObservationRepository;
}

export function connectObservationRepository(
  databaseUrl: string
): ObservationRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresObservationRepository(sql),
    close: async () => sql.end()
  };
}
