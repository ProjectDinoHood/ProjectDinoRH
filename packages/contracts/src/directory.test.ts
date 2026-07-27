import { describe, expect, expectTypeOf, it } from 'vitest';
import { createDirectorySchemas } from './directory.js';
import type { DirectoryAnalyticsObservation } from './directory.js';
import * as contracts from './index.js';

describe('directory contracts', () => {
  it('exports the approved directory factory from the package boundary', () => {
    expect(contracts.createDirectorySchemas).toBe(createDirectorySchemas);
  });

  it('requires one explicit environment and binds its exact chain ID', () => {
    expect(createDirectorySchemas('testnet')).toMatchObject({
      environment: 'testnet',
      chainId: 46630
    });
    expect(createDirectorySchemas('mainnet')).toMatchObject({
      environment: 'mainnet',
      chainId: 4663
    });
    expect(() => createDirectorySchemas(undefined as never)).toThrow();
  });

  it('accepts only an exact environment-bound available provider snapshot', () => {
    const schemas = createDirectorySchemas('testnet');
    const snapshot = {
      status: 'available',
      providerId: 'provider:synthetic:a',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryContract: `0x${'1'.repeat(40)}`,
      referenceBlock: '100',
      referenceHash: `0x${'2'.repeat(64)}`,
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-20T08:05:00.000Z',
      finality: 'final',
      entries: [
        {
          status: 'candidate',
          registryEntryId: 'registry-entry:asset-a',
          assetId: 'asset:a',
          contractAddress: `0x${'3'.repeat(40)}`,
          codeHash: `0x${'4'.repeat(64)}`,
          name: 'Asset A',
          symbol: 'ASA',
          decimals: 18,
          proxyAmbiguous: false
        }
      ],
      analytics: []
    } as const;

    expect(schemas.directoryProviderSnapshotSchema.parse(snapshot)).toEqual(
      snapshot
    );
    expect(() =>
      createDirectorySchemas('mainnet').directoryProviderSnapshotSchema.parse(
        snapshot
      )
    ).toThrow();
    expect(() =>
      schemas.directoryProviderSnapshotSchema.parse({
        ...snapshot,
        rawProviderPayload: 'prohibited'
      })
    ).toThrow();
  });

  it('accepts source-labelled holder analytics without ownership claims', () => {
    const schemas = createDirectorySchemas('mainnet');
    const candidate = {
      status: 'available',
      analyticsId: 'analytics:asset-a:holder-count:100',
      assetId: 'asset:a',
      kind: 'holder_count',
      methodologyId: 'methodology:public-address-count:1',
      count: '42',
      interpretation: 'public_addresses_not_beneficial_or_official'
    } as const;

    expect(schemas.directoryAnalyticsCandidateSchema.parse(candidate)).toEqual(
      candidate
    );
    expect(() =>
      schemas.directoryAnalyticsCandidateSchema.parse({
        ...candidate,
        beneficialOwners: '42'
      })
    ).toThrow();
  });

  it('accepts a verified directory observation only with false eligibility', () => {
    const schemas = createDirectorySchemas('mainnet');
    const observation = {
      observationId: 'directory-observation:asset-a:100',
      environment: 'mainnet',
      chainId: 4663,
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

    expect(schemas.directoryAssetObservationSchema.parse(observation)).toEqual(
      observation
    );
    expect(() =>
      schemas.directoryAssetObservationSchema.parse({
        ...observation,
        economicallyEligible: true
      })
    ).toThrow();
  });

  it('binds unavailable analytics to sources, method, block, and closed reason', () => {
    const schemas = createDirectorySchemas('testnet');
    const observation = {
      status: 'unavailable',
      analyticsId: 'analytics:asset-a:price:100',
      assetId: 'asset:a',
      kind: 'price',
      methodologyId: 'methodology:spot-price:1',
      reason: 'provider_disagreement',
      environment: 'testnet',
      chainId: 46630,
      sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
      referenceBlock: '100',
      referenceHash: `0x${'2'.repeat(64)}`,
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-20T08:05:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(
      schemas.directoryAnalyticsObservationSchema.parse(observation)
    ).toEqual(observation);
    expect(() =>
      schemas.directoryAnalyticsObservationSchema.parse({
        ...observation,
        amount: '100'
      })
    ).toThrow();
    expect(
      schemas.directoryAnalyticsObservationSchema.parse({
        ...observation,
        sourceIds: ['provider:synthetic:a']
      }).sourceIds
    ).toEqual(['provider:synthetic:a']);
    expect(() =>
      schemas.directoryAnalyticsObservationSchema.parse({
        ...observation,
        reason: 'noncanonical_reference'
      })
    ).toThrow();
  });

  it('exports analytics as an exact discriminated union', () => {
    const consume = (value: DirectoryAnalyticsObservation) => {
      if (value.status === 'unavailable') {
        expectTypeOf(value.reason).toBeString();
        return value.reason;
      }
      if (value.kind === 'holder_count') {
        expectTypeOf(value.count).toBeString();
        return value.count;
      }
      if (value.kind === 'historical_performance') {
        expectTypeOf(value.periodStart).toBeString();
        return value.periodStart;
      }
      expectTypeOf(value.amount).toBeString();
      return value.amount;
    };

    expect(consume).toBeTypeOf('function');
  });

  it('normalizes a bounded deterministic directory request', () => {
    const schemas = createDirectorySchemas('mainnet');

    expect(
      schemas.directoryListRequestSchema.parse({
        query: '  AsSeT A  ',
        states: ['conflicting', 'verified'],
        limit: 25,
        afterAssetId: 'asset:a'
      })
    ).toEqual({
      query: 'asset a',
      states: ['conflicting', 'verified'],
      limit: 25,
      afterAssetId: 'asset:a'
    });
    expect(() =>
      schemas.directoryListRequestSchema.parse({
        states: ['verified', 'verified'],
        limit: 25
      })
    ).toThrow();
    expect(() =>
      schemas.directoryListRequestSchema.parse({ limit: 101 })
    ).toThrow();
  });

  it('accepts only asset-ID ordered directory pages', () => {
    const schemas = createDirectorySchemas('mainnet');
    const base = {
      observationId: 'directory-observation:asset-a:100',
      environment: 'mainnet',
      chainId: 4663,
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
    const page = {
      items: [
        base,
        {
          ...base,
          observationId: 'directory-observation:asset-b:100',
          assetId: 'asset:b'
        }
      ],
      nextAfterAssetId: 'asset:b',
      asOf: '2026-07-20T08:01:00.000Z'
    };

    expect(schemas.directoryPageSchema.parse(page)).toEqual(page);
    expect(() =>
      schemas.directoryPageSchema.parse({
        ...page,
        items: [...page.items].reverse()
      })
    ).toThrow();
  });

  it('rejects hostile provider data and returns detached frozen values', () => {
    const schemas = createDirectorySchemas('testnet');
    const entry = {
      status: 'candidate',
      registryEntryId: 'registry-entry:asset-a',
      assetId: 'asset:a',
      contractAddress: `0x${'3'.repeat(40)}`,
      codeHash: `0x${'4'.repeat(64)}`,
      name: 'Asset A',
      symbol: 'ASA',
      decimals: 18,
      proxyAmbiguous: false
    } as const;
    const snapshot = {
      status: 'available',
      providerId: 'provider:synthetic:a',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryContract: `0x${'1'.repeat(40)}`,
      referenceBlock: '100',
      referenceHash: `0x${'2'.repeat(64)}`,
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-20T08:05:00.000Z',
      finality: 'final',
      entries: [entry],
      analytics: []
    } as const;
    const parsed = schemas.directoryProviderSnapshotSchema.parse(snapshot);

    expect(parsed).not.toBe(snapshot);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(
      Object.isFrozen(parsed.status === 'available' ? parsed.entries : [])
    ).toBe(true);
    expect(() =>
      schemas.directoryProviderSnapshotSchema.parse({
        ...snapshot,
        entries: [entry, entry]
      })
    ).toThrow();

    const accessor = { ...snapshot } as Record<string, unknown>;
    Object.defineProperty(accessor, 'providerId', {
      enumerable: true,
      get: () => 'provider:synthetic:a'
    });
    expect(() =>
      schemas.directoryProviderSnapshotSchema.parse(accessor)
    ).toThrow();

    const cyclic: Record<string, unknown> = { ...snapshot };
    cyclic.cycle = cyclic;
    expect(() =>
      schemas.directoryProviderSnapshotSchema.parse(cyclic)
    ).toThrow();
    expect(() =>
      schemas.directoryProviderSnapshotSchema.parse(
        new Proxy(snapshot, { getPrototypeOf: () => Date.prototype })
      )
    ).toThrow();
  });
});
