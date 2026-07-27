import {
  assetSummarySchema,
  assetManifestSchema,
  assetsResponseSchema,
  networkStatusSchema,
  publicIdentifierSchema,
  type AssetSummary,
  type AssetsResponse,
  type NetworkStatus
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';
import { observationCycleStatusSchema } from './qualifications.js';

const timestampSchema = z
  .union([z.date(), z.string().datetime()])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const databaseIntegerSchema = z
  .union([z.number(), z.string().regex(/^\d+$/)])
  .transform(Number)
  .refine(Number.isSafeInteger, 'Database integer exceeds the safe range');

const assetRowSchema = z
  .object({
    id: assetSummarySchema.shape.id,
    display_name: assetSummarySchema.shape.name,
    symbol: assetSummarySchema.shape.symbol,
    chain_id: databaseIntegerSchema.refine((value) => value > 0),
    contract_address: assetSummarySchema.shape.contractAddress,
    status: assetSummarySchema.shape.status,
    updated_at: timestampSchema,
    manifest_id: publicIdentifierSchema.nullable(),
    manifest_payload: assetManifestSchema.nullable(),
    manifest_current: z.boolean(),
    code_manifest_id: publicIdentifierSchema.nullable(),
    code_state: z.enum(['matched', 'mismatched', 'unavailable']).nullable(),
    code_checked_at: timestampSchema.nullable(),
    network_cycle_status: observationCycleStatusSchema.nullable(),
    network_checked_at: timestampSchema.nullable()
  })
  .strict();

const networkRowSchema = z
  .object({
    display_name: z.string().min(1),
    chain_id: databaseIntegerSchema.refine((value) => value > 0),
    anchor_block: databaseIntegerSchema
      .refine((value) => value >= 0)
      .nullable(),
    checked_at: timestampSchema,
    cycle_status: observationCycleStatusSchema.nullable()
  })
  .strict();

function projectAsset(row: unknown): {
  asset: AssetSummary;
  qualified: boolean;
} {
  const parsed = assetRowSchema.parse(row);
  const manifest = parsed.manifest_payload;
  if (
    manifest &&
    (manifest.manifestId !== parsed.manifest_id ||
      manifest.assetId !== parsed.id ||
      manifest.name !== parsed.display_name ||
      manifest.symbol !== parsed.symbol ||
      manifest.network.chainId !== parsed.chain_id ||
      manifest.contractAddress.toLowerCase() !==
        parsed.contract_address.toLowerCase())
  ) {
    throw new Error('Accepted asset manifest does not match the asset record.');
  }
  const asset = assetSummarySchema.parse({
    id: parsed.id,
    name: parsed.display_name,
    symbol: parsed.symbol,
    chainId: parsed.chain_id,
    contractAddress: parsed.contract_address,
    status: parsed.status,
    facts: manifest?.facts ?? []
  });
  const qualified =
    asset.status === 'observed' &&
    manifest !== null &&
    parsed.manifest_current &&
    parsed.code_manifest_id === parsed.manifest_id &&
    parsed.code_state === 'matched' &&
    parsed.code_checked_at !== null &&
    parsed.code_checked_at === parsed.network_checked_at &&
    (parsed.network_cycle_status === 'processed' ||
      parsed.network_cycle_status === 'caught_up');
  return { asset, qualified };
}

function networkState(
  status: z.infer<typeof observationCycleStatusSchema> | null
) {
  if (status === 'processed' || status === 'caught_up') {
    return { providerAgreement: 'agreed' as const, status: 'healthy' as const };
  }
  if (status === 'unqualified') {
    return {
      providerAgreement: 'agreed' as const,
      status: 'degraded' as const
    };
  }
  if (status === 'disputed') {
    return {
      providerAgreement: 'disputed' as const,
      status: 'degraded' as const
    };
  }
  if (status === 'stale') {
    return {
      providerAgreement: 'unknown' as const,
      status: 'degraded' as const
    };
  }
  return {
    providerAgreement: 'unknown' as const,
    status: 'unavailable' as const
  };
}

function unavailableNetwork(
  checkedAt = new Date().toISOString()
): NetworkStatus {
  return networkStatusSchema.parse({
    networkName: null,
    chainId: null,
    status: 'unavailable',
    latestObservedBlock: null,
    providerAgreement: 'unknown',
    accessEnabled: false,
    checkedAt
  });
}

export class PostgresPublicStateRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async listAssets(): Promise<AssetsResponse> {
    const rows = await this.#sql`
      select
        asset.id,
        asset.display_name,
        asset.symbol,
        network.chain_id,
        asset.contract_address,
        asset.status,
        greatest(asset.updated_at, network.updated_at) as updated_at,
        manifest_acceptance.manifest_id,
        manifest_acceptance.payload as manifest_payload,
        coalesce(manifest_acceptance.expires_at > now(), false) as manifest_current,
        asset_code_state.manifest_id as code_manifest_id,
        asset_code_state.code_state,
        asset_code_state.checked_at as code_checked_at,
        network_observation_state.cycle_status as network_cycle_status,
        network_observation_state.checked_at as network_checked_at
      from asset
      join network on network.id = asset.network_id
      left join manifest_acceptance on
        manifest_acceptance.manifest_kind = 'asset' and
        manifest_acceptance.subject_id = asset.id
      left join asset_code_state on asset_code_state.asset_id = asset.id
      left join network_observation_state on
        network_observation_state.network_id = network.id
      order by asset.id asc
    `;

    const projected = rows.map(projectAsset);

    return assetsResponseSchema.parse({
      data: projected.map((entry) => entry.asset),
      asOf: new Date().toISOString(),
      qualified:
        projected.length > 0 && projected.every((entry) => entry.qualified)
    });
  }

  public async findAsset(assetId: string): Promise<AssetSummary | null> {
    const validAssetId = assetSummarySchema.shape.id.safeParse(assetId);
    if (!validAssetId.success) {
      return null;
    }

    const rows = await this.#sql`
      select
        asset.id,
        asset.display_name,
        asset.symbol,
        network.chain_id,
        asset.contract_address,
        asset.status,
        greatest(asset.updated_at, network.updated_at) as updated_at,
        manifest_acceptance.manifest_id,
        manifest_acceptance.payload as manifest_payload,
        coalesce(manifest_acceptance.expires_at > now(), false) as manifest_current,
        asset_code_state.manifest_id as code_manifest_id,
        asset_code_state.code_state,
        asset_code_state.checked_at as code_checked_at,
        network_observation_state.cycle_status as network_cycle_status,
        network_observation_state.checked_at as network_checked_at
      from asset
      join network on network.id = asset.network_id
      left join manifest_acceptance on
        manifest_acceptance.manifest_kind = 'asset' and
        manifest_acceptance.subject_id = asset.id
      left join asset_code_state on asset_code_state.asset_id = asset.id
      left join network_observation_state on
        network_observation_state.network_id = network.id
      where asset.id = ${validAssetId.data}
      limit 1
    `;

    return rows[0] ? projectAsset(rows[0]).asset : null;
  }

  public async getNetworkStatus(): Promise<NetworkStatus> {
    const rows = await this.#sql`
      select
        network.display_name,
        network.chain_id,
        coalesce(
          network_observation_state.latest_observed_block,
          observation_cursor.anchor_block
        ) as anchor_block,
        coalesce(
          network_observation_state.checked_at,
          observation_cursor.updated_at,
          network.updated_at
        ) as checked_at,
        network_observation_state.cycle_status
      from network
      left join observation_cursor on observation_cursor.network_id = network.id
      left join network_observation_state on
        network_observation_state.network_id = network.id
      order by network.id asc
      limit 2
    `;

    if (rows.length !== 1) {
      return unavailableNetwork();
    }

    const parsed = networkRowSchema.parse(rows[0]);
    const state = networkState(parsed.cycle_status);
    return networkStatusSchema.parse({
      networkName: parsed.display_name,
      chainId: parsed.chain_id,
      status: state.status,
      latestObservedBlock: parsed.anchor_block,
      providerAgreement: state.providerAgreement,
      accessEnabled: false,
      checkedAt: parsed.checked_at
    });
  }
}

export interface PublicStateRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresPublicStateRepository;
}

export function connectPublicStateRepository(
  databaseUrl: string
): PublicStateRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });

  return {
    repository: new PostgresPublicStateRepository(sql),
    close: async () => sql.end()
  };
}
