import {
  isoDateTimeSchema,
  publicIdentifierSchema
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

export const observationCycleStatusSchema = z.enum([
  'caught_up',
  'disputed',
  'processed',
  'stale',
  'unavailable',
  'unqualified'
]);

export const codeQualificationStateSchema = z.enum([
  'matched',
  'mismatched',
  'unavailable'
]);

const maximumDatabaseBlock = 9_223_372_036_854_775_807n;
const blockNumberSchema = z
  .string()
  .regex(/^\d+$/)
  .refine((value) => BigInt(value) <= maximumDatabaseBlock);

export const assetCodeStateSchema = z
  .object({
    assetId: publicIdentifierSchema,
    manifestId: publicIdentifierSchema,
    blockNumber: blockNumberSchema,
    state: codeQualificationStateSchema,
    evidenceId: publicIdentifierSchema
  })
  .strict();

export const observationQualificationSnapshotSchema = z
  .object({
    networkId: publicIdentifierSchema,
    cycleStatus: observationCycleStatusSchema,
    latestObservedBlock: blockNumberSchema.nullable(),
    checkedAt: isoDateTimeSchema,
    assets: z.array(assetCodeStateSchema).max(10_000)
  })
  .strict()
  .superRefine((snapshot, context) => {
    const assetIds = new Set<string>();
    for (const [index, asset] of snapshot.assets.entries()) {
      if (assetIds.has(asset.assetId)) {
        context.addIssue({
          code: 'custom',
          path: ['assets', index, 'assetId'],
          message: 'Qualification snapshot contains a duplicate asset.'
        });
      }
      assetIds.add(asset.assetId);
    }
  });

export type ObservationQualificationSnapshot = z.infer<
  typeof observationQualificationSnapshotSchema
>;

export interface StoreQualificationResult {
  status: 'stored' | 'unchanged';
}

const timestampSchema = z
  .union([z.date(), isoDateTimeSchema])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const databaseBlockSchema = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative()])
  .transform(String)
  .pipe(blockNumberSchema);

const networkRowSchema = z
  .object({
    network_id: publicIdentifierSchema,
    cycle_status: observationCycleStatusSchema,
    latest_observed_block: databaseBlockSchema.nullable(),
    checked_at: timestampSchema
  })
  .strict();

const assetRowSchema = z
  .object({
    asset_id: publicIdentifierSchema,
    manifest_id: publicIdentifierSchema,
    block_number: databaseBlockSchema,
    code_state: codeQualificationStateSchema,
    evidence_id: publicIdentifierSchema
  })
  .strict();

function sameSnapshot(
  input: ObservationQualificationSnapshot,
  networkRow: unknown,
  assetRows: readonly unknown[]
): boolean {
  const network = networkRowSchema.parse(networkRow);
  const assets = assetRows.map((row) => assetRowSchema.parse(row));
  return (
    network.network_id === input.networkId &&
    network.cycle_status === input.cycleStatus &&
    network.latest_observed_block === input.latestObservedBlock &&
    network.checked_at === input.checkedAt &&
    JSON.stringify(assets) ===
      JSON.stringify(
        input.assets.map((asset) => ({
          asset_id: asset.assetId,
          manifest_id: asset.manifestId,
          block_number: asset.blockNumber,
          code_state: asset.state,
          evidence_id: asset.evidenceId
        }))
      )
  );
}

export class PostgresQualificationRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async store(
    input: ObservationQualificationSnapshot
  ): Promise<StoreQualificationResult> {
    const parsed = observationQualificationSnapshotSchema.parse(input);
    const snapshot = {
      ...parsed,
      assets: [...parsed.assets].sort((left, right) =>
        left.assetId.localeCompare(right.assetId)
      )
    };

    return this.#sql.begin(async (transaction) => {
      const networks = await transaction`
        select id from network where id = ${snapshot.networkId} for update
      `;
      if (networks.length !== 1) {
        throw new Error('Qualification network is not registered.');
      }

      for (const asset of snapshot.assets) {
        const matches = await transaction`
          select asset.id
          from asset
          join manifest_acceptance on
            manifest_acceptance.manifest_kind = 'asset' and
            manifest_acceptance.subject_id = asset.id
          where
            asset.id = ${asset.assetId} and
            asset.network_id = ${snapshot.networkId} and
            manifest_acceptance.manifest_id = ${asset.manifestId}
          for update of asset
        `;
        if (matches.length !== 1) {
          throw new Error(
            'Qualification asset does not match the accepted manifest.'
          );
        }
      }

      const currentNetwork = await transaction`
        select
          network_id,
          cycle_status,
          latest_observed_block,
          checked_at
        from network_observation_state
        where network_id = ${snapshot.networkId}
        for update
      `;
      if (currentNetwork[0]) {
        const currentTime = Date.parse(
          networkRowSchema.parse(currentNetwork[0]).checked_at
        );
        const nextTime = Date.parse(snapshot.checkedAt);
        if (nextTime < currentTime) {
          throw new Error('Qualification snapshot would roll back state.');
        }
        if (nextTime === currentTime) {
          const currentAssets = await transaction`
            select
              asset_id,
              manifest_id,
              block_number,
              code_state,
              evidence_id
            from asset_code_state
            where network_id = ${snapshot.networkId}
              and checked_at = ${snapshot.checkedAt}
            order by asset_id asc
          `;
          if (sameSnapshot(snapshot, currentNetwork[0], currentAssets)) {
            return { status: 'unchanged' as const };
          }
          throw new Error(
            'Qualification snapshot conflicts at the stored time.'
          );
        }
      }

      await transaction`
        insert into network_observation_state (
          network_id,
          cycle_status,
          latest_observed_block,
          checked_at
        ) values (
          ${snapshot.networkId},
          ${snapshot.cycleStatus},
          ${snapshot.latestObservedBlock},
          ${snapshot.checkedAt}
        )
        on conflict (network_id) do update set
          cycle_status = excluded.cycle_status,
          latest_observed_block = excluded.latest_observed_block,
          checked_at = excluded.checked_at
      `;

      for (const asset of snapshot.assets) {
        await transaction`
          insert into asset_code_state (
            asset_id,
            network_id,
            manifest_id,
            block_number,
            code_state,
            evidence_id,
            checked_at
          ) values (
            ${asset.assetId},
            ${snapshot.networkId},
            ${asset.manifestId},
            ${asset.blockNumber},
            ${asset.state},
            ${asset.evidenceId},
            ${snapshot.checkedAt}
          )
          on conflict (asset_id) do update set
            network_id = excluded.network_id,
            manifest_id = excluded.manifest_id,
            block_number = excluded.block_number,
            code_state = excluded.code_state,
            evidence_id = excluded.evidence_id,
            checked_at = excluded.checked_at
        `;
      }

      return { status: 'stored' as const };
    });
  }
}

export interface QualificationRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresQualificationRepository;
}

export function connectQualificationRepository(
  databaseUrl: string
): QualificationRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresQualificationRepository(sql),
    close: async () => sql.end()
  };
}
