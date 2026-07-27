import {
  isoDateTimeSchema,
  publicIdentifierSchema,
  receiptResponseSchema,
  transactionHashSchema,
  unsignedIntegerStringSchema,
  type ReceiptResponse
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';
import {
  chainEventProjectionSchema,
  type ChainEventProjection
} from './observations.js';

const timestampSchema = z
  .union([z.date(), isoDateTimeSchema])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const receiptRowSchema = z
  .object({
    transaction_hash: transactionHashSchema,
    network_name: receiptResponseSchema.shape.network.shape.name,
    chain_id: receiptResponseSchema.shape.network.shape.chainId,
    block_number: unsignedIntegerStringSchema.nullable(),
    block_hash: transactionHashSchema.nullable(),
    status: receiptResponseSchema.shape.status,
    asset_deltas: receiptResponseSchema.shape.assetDeltas,
    payment_deltas: receiptResponseSchema.shape.paymentDeltas,
    policy_reference_id: receiptResponseSchema.shape.policyReferenceId,
    record_status: receiptResponseSchema.shape.recordStatus,
    source: receiptResponseSchema.shape.source,
    observed_at: timestampSchema,
    updated_at: timestampSchema
  })
  .strict();

const selection = `
  receipt.transaction_hash,
  network.display_name as network_name,
  network.chain_id::integer as chain_id,
  receipt.block_number::text as block_number,
  receipt.block_hash,
  receipt.status,
  receipt.asset_deltas,
  receipt.payment_deltas,
  receipt.policy_reference_id,
  receipt.record_status,
  receipt.source,
  receipt.observed_at,
  receipt.updated_at
`;

interface StoredReceipt {
  evidenceFinalizedAt: string;
  receipt: ReceiptResponse;
}

function parseRow(row: unknown): StoredReceipt {
  const parsed = receiptRowSchema.parse(row);
  return {
    evidenceFinalizedAt: parsed.updated_at,
    receipt: receiptResponseSchema.parse({
      transactionHash: parsed.transaction_hash,
      network: {
        name: parsed.network_name,
        chainId: parsed.chain_id,
        gasAsset: 'ETH'
      },
      status: parsed.status,
      blockNumber: parsed.block_number,
      blockHash: parsed.block_hash,
      assetDeltas: parsed.asset_deltas,
      paymentDeltas: parsed.payment_deltas,
      policyReferenceId: parsed.policy_reference_id,
      recordStatus: parsed.record_status,
      source: parsed.source,
      observedAt: parsed.observed_at
    })
  };
}

function sameReceipt(left: ReceiptResponse, right: ReceiptResponse): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export interface FinalizedReceiptCandidate {
  evidenceFinalizedAt: string;
  events: ChainEventProjection[];
}

const finalizedCandidateQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100),
    networkId: publicIdentifierSchema
  })
  .strict();

const candidateRowSchema = z
  .object({
    id: chainEventProjectionSchema.shape.id,
    network_id: chainEventProjectionSchema.shape.networkId,
    asset_id: chainEventProjectionSchema.shape.assetId,
    transaction_hash: chainEventProjectionSchema.shape.transactionHash,
    block_number: chainEventProjectionSchema.shape.blockNumber,
    block_hash: chainEventProjectionSchema.shape.blockHash,
    log_index: chainEventProjectionSchema.shape.logIndex,
    event_name: chainEventProjectionSchema.shape.eventName,
    finality: z.literal('final'),
    observed_at: timestampSchema,
    finalized_at: timestampSchema,
    evidence_finalized_at: timestampSchema
  })
  .strict();

export class PostgresReceiptRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  async #findStored(transactionHash: string): Promise<StoredReceipt | null> {
    const validHash = transactionHashSchema.parse(transactionHash);
    const rows = await this.#sql.unsafe(
      `select ${selection}
       from receipt
       join network on network.id = receipt.network_id
       where receipt.transaction_hash = $1
       limit 1`,
      [validHash]
    );
    return rows[0] ? parseRow(rows[0]) : null;
  }

  public async getReceipt(
    transactionHash: string
  ): Promise<ReceiptResponse | null> {
    return (await this.#findStored(transactionHash))?.receipt ?? null;
  }

  public async listFinalizedCandidates(input: {
    limit: number;
    networkId: string;
  }): Promise<FinalizedReceiptCandidate[]> {
    const query = finalizedCandidateQuerySchema.parse(input);
    const rows = await this.#sql`
      with candidates as (
        select
          chain_event.network_id,
          chain_event.transaction_hash,
          max(chain_event.finalized_at) as evidence_finalized_at
        from chain_event
        left join receipt
          on receipt.network_id = chain_event.network_id
          and lower(receipt.transaction_hash) = lower(chain_event.transaction_hash)
        where chain_event.network_id = ${query.networkId}
        group by
          chain_event.network_id,
          chain_event.transaction_hash,
          receipt.updated_at
        having bool_and(
          chain_event.finality = 'final'
          and chain_event.finalized_at is not null
        )
          and count(*) between 1 and 10000
          and (
            receipt.updated_at is null
            or max(chain_event.finalized_at) > receipt.updated_at
          )
        order by
          max(chain_event.finalized_at) asc,
          chain_event.transaction_hash asc
        limit ${query.limit}
      )
      select
        chain_event.id,
        chain_event.network_id,
        chain_event.asset_id,
        chain_event.transaction_hash,
        chain_event.block_number::text as block_number,
        chain_event.block_hash,
        chain_event.log_index,
        chain_event.event_name,
        chain_event.finality,
        chain_event.observed_at,
        chain_event.finalized_at,
        candidates.evidence_finalized_at
      from candidates
      join chain_event
        on chain_event.network_id = candidates.network_id
        and lower(chain_event.transaction_hash) = lower(candidates.transaction_hash)
      order by
        candidates.evidence_finalized_at asc,
        chain_event.transaction_hash asc,
        chain_event.log_index asc
    `;

    const candidates = new Map<string, FinalizedReceiptCandidate>();
    for (const row of rows) {
      const parsed = candidateRowSchema.parse(row);
      const transactionHash = parsed.transaction_hash.toLowerCase();
      const candidate = candidates.get(transactionHash) ?? {
        evidenceFinalizedAt: parsed.evidence_finalized_at,
        events: []
      };
      candidate.events.push(
        chainEventProjectionSchema.parse({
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
        })
      );
      candidates.set(transactionHash, candidate);
    }
    return [...candidates.values()];
  }

  public async upsert(
    receiptInput: ReceiptResponse,
    evidenceFinalizedAtInput?: string
  ): Promise<void> {
    const receipt = receiptResponseSchema.parse(receiptInput);
    const evidenceFinalizedAt = isoDateTimeSchema.parse(
      evidenceFinalizedAtInput ?? receipt.observedAt
    );
    if (Date.parse(evidenceFinalizedAt) < Date.parse(receipt.observedAt)) {
      throw new Error('Receipt evidence time cannot precede observation time.');
    }
    const rows = await this.#sql`
      insert into receipt (
        transaction_hash,
        network_id,
        block_number,
        block_hash,
        status,
        asset_deltas,
        payment_deltas,
        policy_reference_id,
        record_status,
        source,
        observed_at,
        updated_at
      )
      select
        ${receipt.transactionHash},
        network.id,
        ${receipt.blockNumber},
        ${receipt.blockHash},
        ${receipt.status},
        ${this.#sql.json(receipt.assetDeltas)},
        ${this.#sql.json(receipt.paymentDeltas)},
        ${receipt.policyReferenceId},
        ${receipt.recordStatus},
        ${receipt.source},
        ${receipt.observedAt},
        ${evidenceFinalizedAt}
      from network
      where network.chain_id = ${receipt.network.chainId}
        and network.display_name = ${receipt.network.name}
      on conflict (transaction_hash) do update set
        network_id = excluded.network_id,
        block_number = excluded.block_number,
        block_hash = excluded.block_hash,
        status = excluded.status,
        asset_deltas = excluded.asset_deltas,
        payment_deltas = excluded.payment_deltas,
        policy_reference_id = excluded.policy_reference_id,
        record_status = excluded.record_status,
        source = excluded.source,
        observed_at = excluded.observed_at,
        updated_at = excluded.updated_at
      where excluded.updated_at > receipt.updated_at
      returning transaction_hash
    `;
    if (rows[0]) {
      return;
    }

    const current = await this.#findStored(receipt.transactionHash);
    if (!current) {
      throw new Error('Receipt network does not match a configured network.');
    }
    if (sameReceipt(current.receipt, receipt)) {
      return;
    }
    if (
      Date.parse(evidenceFinalizedAt) < Date.parse(current.evidenceFinalizedAt)
    ) {
      throw new Error('Receipt update would roll back observed evidence.');
    }
    throw new Error('Receipt replay conflicts with persisted evidence.');
  }
}

export interface ReceiptRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresReceiptRepository;
}

export function connectReceiptRepository(
  databaseUrl: string
): ReceiptRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });

  return {
    repository: new PostgresReceiptRepository(sql),
    close: async () => sql.end()
  };
}
