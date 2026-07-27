import {
  createDirectorySchemas,
  economicEnvironmentSchema,
  publicIdentifierSchema,
  type DirectoryAnalyticsObservation,
  type DirectoryAssetObservation,
  type DirectoryListRequest,
  type DirectoryPage,
  type EconomicEnvironment
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { z } from 'zod';

export type DirectoryWriteResult = 'recorded' | 'unchanged';

export class AssetDirectoryRepositoryError extends Error {
  public constructor(
    public readonly code:
      | 'invalid_input'
      | 'stored_record_conflict'
      | 'stored_record_invalid'
      | 'persistence_unavailable'
  ) {
    super(
      code === 'invalid_input'
        ? 'Asset directory input is invalid.'
        : code === 'stored_record_conflict'
          ? 'Stored asset directory observation conflicts with the request.'
          : code === 'stored_record_invalid'
            ? 'Stored asset directory observation is invalid.'
            : 'Asset directory persistence is unavailable.'
    );
    this.name = 'AssetDirectoryRepositoryError';
  }
}

const timestampSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value).toISOString());

const assetRowSchema = z
  .object({
    observation_id: z.string(),
    environment: economicEnvironmentSchema,
    chain_id: z.number().int(),
    registry_id: z.string(),
    registry_entry_id: z.string(),
    asset_id: z.string(),
    contract_address: z.string(),
    code_hash: z.string(),
    name: z.string(),
    symbol: z.string(),
    decimals: z.number().int().nullable(),
    state: z.string(),
    reason: z.string(),
    source_ids: z.unknown(),
    reference_block: z.string(),
    reference_hash: z.string(),
    observed_at: timestampSchema,
    expires_at: timestampSchema,
    economically_eligible: z.boolean(),
    schema_version: z.string()
  })
  .strict();

const analyticsRowSchema = z
  .object({
    analytics_id: z.string(),
    asset_id: z.string(),
    environment: economicEnvironmentSchema,
    chain_id: z.number().int(),
    kind: z.string(),
    status: z.string(),
    source_ids: z.unknown(),
    methodology_id: z.string(),
    reference_block: z.string(),
    reference_hash: z.string(),
    observed_at: timestampSchema,
    expires_at: timestampSchema,
    payload: z.record(z.string(), z.unknown()),
    schema_version: z.string()
  })
  .strict();

function analyticsPayload(
  observation: DirectoryAnalyticsObservation
): postgres.JSONValue {
  if (observation.status === 'unavailable') {
    return { reason: observation.reason };
  }
  if (observation.kind === 'holder_count') {
    return {
      count: observation.count,
      interpretation: observation.interpretation
    };
  }
  if (observation.kind === 'historical_performance') {
    return {
      startAmount: observation.startAmount,
      endAmount: observation.endAmount,
      decimals: observation.decimals,
      quoteAsset: observation.quoteAsset,
      periodStart: observation.periodStart,
      periodEnd: observation.periodEnd
    };
  }
  return {
    amount: observation.amount,
    decimals: observation.decimals,
    quoteAsset: observation.quoteAsset
  };
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export class PostgresAssetDirectoryRepository {
  private readonly schemas;

  public constructor(
    private readonly sql: postgres.Sql,
    public readonly environment: EconomicEnvironment
  ) {
    this.environment = economicEnvironmentSchema.parse(environment);
    this.schemas = createDirectorySchemas(this.environment);
  }

  public async recordAssetObservations(
    inputs: readonly unknown[]
  ): Promise<DirectoryWriteResult> {
    const observations = this.parseAssets(inputs);
    try {
      return await this.sql.begin((tx) => this.writeAssets(tx, observations));
    } catch (error) {
      this.rethrowWriteError(error);
    }
  }

  public async recordAnalyticsObservations(
    inputs: readonly unknown[]
  ): Promise<DirectoryWriteResult> {
    const observations = this.parseAnalytics(inputs);
    try {
      return await this.sql.begin((tx) =>
        this.writeAnalytics(tx, observations)
      );
    } catch (error) {
      this.rethrowWriteError(error);
    }
  }

  public async recordDirectoryCycle(
    assetInputs: readonly unknown[],
    analyticsInputs: readonly unknown[]
  ): Promise<DirectoryWriteResult> {
    const assets = this.parseAssets(assetInputs);
    const analytics = this.parseAnalytics(analyticsInputs);
    try {
      return await this.sql.begin(async (tx) => {
        const assetResult = await this.writeAssets(tx, assets);
        const analyticsResult = await this.writeAnalytics(tx, analytics);
        return assetResult === 'recorded' || analyticsResult === 'recorded'
          ? 'recorded'
          : 'unchanged';
      });
    } catch (error) {
      this.rethrowWriteError(error);
    }
  }

  private parseAssets(inputs: readonly unknown[]): DirectoryAssetObservation[] {
    try {
      const observations = inputs.map((input) =>
        this.schemas.directoryAssetObservationSchema.parse(input)
      );
      if (
        new Set(observations.map(({ observationId }) => observationId)).size !==
        observations.length
      ) {
        throw new Error('invalid batch');
      }
      return observations;
    } catch {
      throw new AssetDirectoryRepositoryError('invalid_input');
    }
  }

  private parseAnalytics(
    inputs: readonly unknown[]
  ): DirectoryAnalyticsObservation[] {
    try {
      const observations = inputs.map((input) =>
        this.schemas.directoryAnalyticsObservationSchema.parse(input)
      );
      if (
        new Set(observations.map(({ analyticsId }) => analyticsId)).size !==
        observations.length
      ) {
        throw new Error('invalid batch');
      }
      return observations;
    } catch {
      throw new AssetDirectoryRepositoryError('invalid_input');
    }
  }

  private async writeAssets(
    tx: postgres.TransactionSql,
    observations: readonly DirectoryAssetObservation[]
  ): Promise<DirectoryWriteResult> {
    let changed = false;
    for (const observation of observations) {
      const inserted = await tx`
            insert into asset_directory_observation (
              observation_id, environment, chain_id, registry_id,
              registry_entry_id, asset_id, contract_address, code_hash, name,
              symbol, decimals, state, reason, source_ids, reference_block,
              reference_hash, observed_at, expires_at, economically_eligible,
              schema_version
            ) values (
              ${observation.observationId}, ${observation.environment},
              ${observation.chainId}, ${observation.registryId},
              ${observation.registryEntryId}, ${observation.assetId},
              ${observation.contractAddress}, ${observation.codeHash},
              ${observation.name}, ${observation.symbol},
              ${observation.decimals}, ${observation.state},
              ${observation.reason}, ${tx.json(observation.sourceIds)},
              ${observation.referenceBlock}, ${observation.referenceHash},
              ${observation.observedAt}, ${observation.expiresAt},
              ${observation.economicallyEligible}, ${observation.schemaVersion}
            ) on conflict (observation_id) do nothing
            returning observation_id
          `;
      if (inserted[0]) {
        changed = true;
        continue;
      }
      const rows = await tx`
            select observation_id, environment, chain_id, registry_id,
              registry_entry_id, asset_id, contract_address, code_hash, name,
              symbol, decimals, state, reason, source_ids, reference_block,
              reference_hash, observed_at, expires_at, economically_eligible,
              schema_version
            from asset_directory_observation
            where observation_id = ${observation.observationId}
          `;
      let retained: DirectoryAssetObservation;
      try {
        retained = this.assetFromRow(rows[0]);
      } catch {
        throw new AssetDirectoryRepositoryError('stored_record_invalid');
      }
      if (!sameValue(retained, observation)) {
        throw new AssetDirectoryRepositoryError('stored_record_conflict');
      }
    }
    return changed ? 'recorded' : 'unchanged';
  }

  private async writeAnalytics(
    tx: postgres.TransactionSql,
    observations: readonly DirectoryAnalyticsObservation[]
  ): Promise<DirectoryWriteResult> {
    let changed = false;
    for (const observation of observations) {
      const inserted = await tx`
            insert into asset_directory_analytics_observation (
              analytics_id, asset_id, environment, chain_id, kind, status,
              source_ids, methodology_id, reference_block, reference_hash,
              observed_at, expires_at, payload, schema_version
            ) values (
              ${observation.analyticsId}, ${observation.assetId},
              ${observation.environment}, ${observation.chainId},
              ${observation.kind}, ${observation.status},
              ${tx.json(observation.sourceIds)}, ${observation.methodologyId},
              ${observation.referenceBlock}, ${observation.referenceHash},
              ${observation.observedAt}, ${observation.expiresAt},
              ${tx.json(analyticsPayload(observation))},
              ${observation.schemaVersion}
            ) on conflict (analytics_id) do nothing returning analytics_id
          `;
      if (inserted[0]) {
        changed = true;
        continue;
      }
      const rows = await tx`
            select analytics_id, asset_id, environment, chain_id, kind,
              status, source_ids, methodology_id, reference_block,
              reference_hash, observed_at, expires_at, payload, schema_version
            from asset_directory_analytics_observation
            where analytics_id = ${observation.analyticsId}
          `;
      let retained: DirectoryAnalyticsObservation;
      try {
        retained = this.analyticsFromRow(rows[0]);
      } catch {
        throw new AssetDirectoryRepositoryError('stored_record_invalid');
      }
      if (!sameValue(retained, observation)) {
        throw new AssetDirectoryRepositoryError('stored_record_conflict');
      }
    }
    return changed ? 'recorded' : 'unchanged';
  }

  private rethrowWriteError(error: unknown): never {
    if (error instanceof AssetDirectoryRepositoryError) throw error;
    throw new AssetDirectoryRepositoryError('persistence_unavailable');
  }

  public async listDirectory(
    input: unknown,
    now: string
  ): Promise<DirectoryPage> {
    let request: DirectoryListRequest;
    try {
      request = this.schemas.directoryListRequestSchema.parse(input);
      if (!Number.isFinite(Date.parse(now))) throw new Error('invalid time');
    } catch {
      throw new AssetDirectoryRepositoryError('invalid_input');
    }
    try {
      const rows = await this.sql`
        with ranked as (
          select observation_id, environment, chain_id, registry_id,
            registry_entry_id, asset_id, contract_address, code_hash, name,
            symbol, decimals, state, reason, source_ids, reference_block,
            reference_hash, observed_at, expires_at, economically_eligible,
            schema_version,
            row_number() over (
              partition by environment, asset_id
              order by observed_at desc,
                case
                  when state = 'unavailable' then 5
                  when state = 'conflicting' then 4
                  when state = 'stale' then 3
                  when state = 'incomplete' then 2
                  when state = 'unsupported' then 1
                  else 0
                end desc,
                observation_id desc
            ) as observation_rank
          from asset_directory_observation
          where environment = ${this.environment}
        ), latest as (
          select observation_id, environment, chain_id, registry_id,
            registry_entry_id, asset_id, contract_address, code_hash, name,
            symbol, decimals,
            case
              when expires_at <= ${now} and state <> 'unsupported' then 'stale'
              else state
            end as state,
            case
              when expires_at <= ${now} and state <> 'unsupported' then 'expired'
              else reason
            end as reason,
            source_ids, reference_block, reference_hash, observed_at,
            expires_at, economically_eligible, schema_version
          from ranked where observation_rank = 1
        )
        select observation_id, environment, chain_id, registry_id,
          registry_entry_id, asset_id, contract_address, code_hash, name,
          symbol, decimals, state, reason, source_ids, reference_block,
          reference_hash, observed_at, expires_at, economically_eligible,
          schema_version
        from latest
        where (${request.query ?? null}::text is null or
          lower(asset_id) like '%' || ${request.query ?? null} || '%' or
          lower(name) like '%' || ${request.query ?? null} || '%' or
          lower(symbol) like '%' || ${request.query ?? null} || '%' or
          lower(contract_address) like '%' || ${request.query ?? null} || '%')
          and (${request.states ?? null}::text[] is null or
            state = any(${request.states ?? null}::text[]))
          and asset_id > ${request.afterAssetId ?? ''}
        order by asset_id
        limit ${request.limit + 1}
      `;
      const parsed = rows.map((row) => {
        const asset = this.assetFromRow(row);
        return Date.parse(asset.expiresAt) <= Date.parse(now) &&
          asset.state !== 'unsupported' &&
          asset.state !== 'stale'
          ? this.schemas.directoryAssetObservationSchema.parse({
              ...asset,
              state: 'stale',
              reason: 'expired'
            })
          : asset;
      });
      parsed.forEach((item, index) => {
        if (index > 0 && item.assetId <= parsed[index - 1]!.assetId) {
          throw new AssetDirectoryRepositoryError('stored_record_invalid');
        }
      });
      const hasMore = parsed.length > request.limit;
      const items = parsed.slice(0, request.limit);
      return this.schemas.directoryPageSchema.parse({
        items,
        ...(hasMore ? { nextAfterAssetId: items.at(-1)?.assetId } : undefined),
        asOf: new Date(now).toISOString()
      });
    } catch (error) {
      if (error instanceof AssetDirectoryRepositoryError) throw error;
      throw new AssetDirectoryRepositoryError('persistence_unavailable');
    }
  }

  public async listAnalytics(
    assetIdInput: string,
    now: string
  ): Promise<readonly DirectoryAnalyticsObservation[]> {
    let assetId: string;
    try {
      assetId = publicIdentifierSchema.parse(assetIdInput);
      if (!Number.isFinite(Date.parse(now))) throw new Error('invalid time');
    } catch {
      throw new AssetDirectoryRepositoryError('invalid_input');
    }
    try {
      const rows = await this.sql`
        with ranked as (
          select analytics_id, asset_id, environment, chain_id, kind, status,
            source_ids, methodology_id, reference_block, reference_hash,
            observed_at, expires_at, payload, schema_version,
            row_number() over (
              partition by environment, asset_id, kind
              order by observed_at desc,
                case when status = 'unavailable' then 1 else 0 end desc,
                analytics_id desc
            ) as observation_rank
          from asset_directory_analytics_observation
          where environment = ${this.environment} and asset_id = ${assetId}
        )
        select analytics_id, asset_id, environment, chain_id, kind, status,
          source_ids, methodology_id, reference_block, reference_hash,
          observed_at, expires_at, payload, schema_version
        from ranked where observation_rank = 1 order by kind
      `;
      const observations = rows.map((row) => {
        const analytics = this.analyticsFromRow(row);
        if (
          Date.parse(analytics.expiresAt) > Date.parse(now) ||
          analytics.status === 'unavailable'
        ) {
          return analytics;
        }
        return this.schemas.directoryAnalyticsObservationSchema.parse({
          status: 'unavailable',
          analyticsId: analytics.analyticsId,
          assetId: analytics.assetId,
          kind: analytics.kind,
          methodologyId: analytics.methodologyId,
          reason: 'stale',
          environment: analytics.environment,
          chainId: analytics.chainId,
          sourceIds: analytics.sourceIds,
          referenceBlock: analytics.referenceBlock,
          referenceHash: analytics.referenceHash,
          observedAt: analytics.observedAt,
          expiresAt: analytics.expiresAt,
          schemaVersion: analytics.schemaVersion
        });
      });
      observations.forEach((observation, index) => {
        if (index > 0 && observation.kind <= observations[index - 1]!.kind) {
          throw new AssetDirectoryRepositoryError('stored_record_invalid');
        }
      });
      return Object.freeze(observations);
    } catch (error) {
      if (error instanceof AssetDirectoryRepositoryError) throw error;
      throw new AssetDirectoryRepositoryError('persistence_unavailable');
    }
  }

  private assetFromRow(input: unknown): DirectoryAssetObservation {
    const row = assetRowSchema.parse(input);
    return this.schemas.directoryAssetObservationSchema.parse({
      observationId: row.observation_id,
      environment: row.environment,
      chainId: row.chain_id,
      registryId: row.registry_id,
      registryEntryId: row.registry_entry_id,
      assetId: row.asset_id,
      contractAddress: row.contract_address,
      codeHash: row.code_hash,
      name: row.name,
      symbol: row.symbol,
      decimals: row.decimals,
      state: row.state,
      reason: row.reason,
      sourceIds: row.source_ids,
      referenceBlock: row.reference_block,
      referenceHash: row.reference_hash,
      observedAt: row.observed_at,
      expiresAt: row.expires_at,
      economicallyEligible: row.economically_eligible,
      schemaVersion: row.schema_version
    });
  }

  private analyticsFromRow(input: unknown): DirectoryAnalyticsObservation {
    const row = analyticsRowSchema.parse(input);
    return this.schemas.directoryAnalyticsObservationSchema.parse({
      analyticsId: row.analytics_id,
      assetId: row.asset_id,
      environment: row.environment,
      chainId: row.chain_id,
      kind: row.kind,
      status: row.status,
      sourceIds: row.source_ids,
      methodologyId: row.methodology_id,
      referenceBlock: row.reference_block,
      referenceHash: row.reference_hash,
      observedAt: row.observed_at,
      expiresAt: row.expires_at,
      schemaVersion: row.schema_version,
      ...row.payload
    });
  }
}

export type { DirectoryListRequest };
