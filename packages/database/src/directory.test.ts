import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { PostgresAssetDirectoryRepository } from './directory.js';
import * as database from './index.js';

const observation = {
  observationId: `directory-observation:${'a'.repeat(64)}`,
  environment: 'testnet',
  chainId: 46630,
  registryId: 'registry:synthetic:1',
  registryEntryId: 'registry-entry:asset-a',
  assetId: 'asset:a',
  contractAddress: `0x${'3'.repeat(40)}`,
  codeHash: `0x${'4'.repeat(64)}`,
  name: 'Asset A',
  symbol: 'ASA',
  decimals: 18,
  state: 'verified',
  reason: 'exact_provider_agreement',
  sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
  referenceBlock: '100',
  referenceHash: `0x${'2'.repeat(64)}`,
  observedAt: '2026-07-20T08:00:00.000Z',
  expiresAt: '2026-07-20T08:05:00.000Z',
  economicallyEligible: false,
  schemaVersion: '1.0.0'
} as const;

const analytics = {
  status: 'available',
  analyticsId: 'analytics:asset-a:price:100',
  assetId: 'asset:a',
  kind: 'price',
  methodologyId: 'methodology:spot-price:1',
  amount: '12345',
  decimals: 2,
  quoteAsset: `0x${'5'.repeat(40)}`,
  environment: 'testnet',
  chainId: 46630,
  sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
  referenceBlock: '100',
  referenceHash: `0x${'2'.repeat(64)}`,
  observedAt: '2026-07-20T08:00:00.000Z',
  expiresAt: '2026-07-20T08:05:00.000Z',
  schemaVersion: '1.0.0'
} as const;

function rowFor(overrides: Record<string, unknown> = {}) {
  const value = { ...observation, ...overrides };
  return {
    observation_id: value.observationId,
    environment: value.environment,
    chain_id: value.chainId,
    registry_id: value.registryId,
    registry_entry_id: value.registryEntryId,
    asset_id: value.assetId,
    contract_address: value.contractAddress,
    code_hash: value.codeHash,
    name: value.name,
    symbol: value.symbol,
    decimals: value.decimals,
    state: value.state,
    reason: value.reason,
    source_ids: value.sourceIds,
    reference_block: value.referenceBlock,
    reference_hash: value.referenceHash,
    observed_at: value.observedAt,
    expires_at: value.expiresAt,
    economically_eligible: value.economicallyEligible,
    schema_version: value.schemaVersion
  };
}

function analyticsRow(overrides: Record<string, unknown> = {}) {
  return {
    analytics_id: analytics.analyticsId,
    asset_id: analytics.assetId,
    environment: analytics.environment,
    chain_id: analytics.chainId,
    kind: analytics.kind,
    status: analytics.status,
    source_ids: analytics.sourceIds,
    methodology_id: analytics.methodologyId,
    reference_block: analytics.referenceBlock,
    reference_hash: analytics.referenceHash,
    observed_at: analytics.observedAt,
    expires_at: analytics.expiresAt,
    payload: {
      amount: analytics.amount,
      decimals: analytics.decimals,
      quoteAsset: analytics.quoteAsset
    },
    schema_version: analytics.schemaVersion,
    ...overrides
  };
}

function scriptedSql(responses: readonly unknown[][]) {
  const pending = [...responses];
  const calls: string[] = [];
  let beginCalls = 0;
  const transaction = (strings: TemplateStringsArray) => {
    calls.push(strings.join('?').replace(/\s+/g, ' ').trim());
    return Promise.resolve(pending.shift() ?? []);
  };
  const sql = Object.assign(transaction, {
    begin: (callback: (tx: typeof transaction) => Promise<unknown>) => {
      beginCalls += 1;
      return callback(transaction);
    },
    json: (value: unknown) => value
  }) as unknown as postgres.Sql;
  return {
    calls,
    get beginCalls() {
      return beginCalls;
    },
    sql
  };
}

describe('PostgresAssetDirectoryRepository', () => {
  it('exports the directory repository from the package boundary', () => {
    expect(database.PostgresAssetDirectoryRepository).toBe(
      PostgresAssetDirectoryRepository
    );
  });

  it('records a new asset observation and accepts only exact replay', async () => {
    const inserted = scriptedSql([
      [{ observation_id: observation.observationId }]
    ]);
    await expect(
      new PostgresAssetDirectoryRepository(
        inserted.sql,
        'testnet'
      ).recordAssetObservations([observation])
    ).resolves.toBe('recorded');

    const replay = scriptedSql([[], [rowFor()]]);
    await expect(
      new PostgresAssetDirectoryRepository(
        replay.sql,
        'testnet'
      ).recordAssetObservations([observation])
    ).resolves.toBe('unchanged');

    const conflict = scriptedSql([[], [rowFor({ symbol: 'OTHER' })]]);
    await expect(
      new PostgresAssetDirectoryRepository(
        conflict.sql,
        'testnet'
      ).recordAssetObservations([observation])
    ).rejects.toThrow('conflicts');
  });

  it('records a new analytics observation and accepts exact replay', async () => {
    const inserted = scriptedSql([[{ analytics_id: analytics.analyticsId }]]);
    await expect(
      new PostgresAssetDirectoryRepository(
        inserted.sql,
        'testnet'
      ).recordAnalyticsObservations([analytics])
    ).resolves.toBe('recorded');

    const replay = scriptedSql([
      [],
      [
        {
          analytics_id: analytics.analyticsId,
          asset_id: analytics.assetId,
          environment: analytics.environment,
          chain_id: analytics.chainId,
          kind: analytics.kind,
          status: analytics.status,
          source_ids: analytics.sourceIds,
          methodology_id: analytics.methodologyId,
          reference_block: analytics.referenceBlock,
          reference_hash: analytics.referenceHash,
          observed_at: analytics.observedAt,
          expires_at: analytics.expiresAt,
          payload: {
            amount: analytics.amount,
            decimals: analytics.decimals,
            quoteAsset: analytics.quoteAsset
          },
          schema_version: analytics.schemaVersion
        }
      ]
    ]);
    await expect(
      new PostgresAssetDirectoryRepository(
        replay.sql,
        'testnet'
      ).recordAnalyticsObservations([analytics])
    ).resolves.toBe('unchanged');
  });

  it('records a complete cycle atomically and accepts empty sides', async () => {
    const assetOnly = scriptedSql([
      [{ observation_id: observation.observationId }]
    ]);
    await expect(
      new PostgresAssetDirectoryRepository(
        assetOnly.sql,
        'testnet'
      ).recordDirectoryCycle([observation], [])
    ).resolves.toBe('recorded');
    expect(assetOnly.beginCalls).toBe(1);

    const empty = scriptedSql([]);
    await expect(
      new PostgresAssetDirectoryRepository(
        empty.sql,
        'testnet'
      ).recordDirectoryCycle([], [])
    ).resolves.toBe('unchanged');
    expect(empty.beginCalls).toBe(1);
  });

  it('lists a stable exclusive page and derives stale state from expiry', async () => {
    const rows = [
      rowFor(),
      rowFor({
        observationId: `directory-observation:${'b'.repeat(64)}`,
        registryEntryId: 'registry-entry:asset-b',
        assetId: 'asset:b',
        name: 'Asset B',
        symbol: 'ASB'
      })
    ];
    const database = scriptedSql([rows]);
    const page = await new PostgresAssetDirectoryRepository(
      database.sql,
      'testnet'
    ).listDirectory(
      { query: '  ASSET  ', limit: 1 },
      '2026-07-20T08:05:00.000Z'
    );

    expect(page.items).toMatchObject([
      { assetId: 'asset:a', state: 'stale', reason: 'expired' }
    ]);
    expect(page.nextAfterAssetId).toBe('asset:a');
    expect(page.asOf).toBe('2026-07-20T08:05:00.000Z');
    expect(database.calls[0]).toContain('row_number() over');
    expect(database.calls[0]).toContain("when state = 'unavailable' then 5");
    expect(database.calls[0]).toContain('asset_id >');
  });

  it('lists only the latest valid analytics observation per kind', async () => {
    const database = scriptedSql([[analyticsRow()]]);
    await expect(
      new PostgresAssetDirectoryRepository(
        database.sql,
        'testnet'
      ).listAnalytics('asset:a', '2026-07-20T08:01:00.000Z')
    ).resolves.toMatchObject([
      {
        analyticsId: analytics.analyticsId,
        kind: 'price',
        status: 'available',
        amount: analytics.amount
      }
    ]);
    expect(database.calls[0]).toContain(
      'partition by environment, asset_id, kind'
    );
    expect(database.calls[0]).toContain("when status = 'unavailable' then 1");
  });
});
