import { describe, expect, it } from 'vitest';
import { classifyAssetDirectory } from './asset-directory.js';
import * as observation from './index.js';

const referenceHash = `0x${'2'.repeat(64)}`;
const registryContract = `0x${'1'.repeat(40)}`;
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

function snapshot(providerId: string) {
  return {
    status: 'available',
    providerId,
    environment: 'testnet',
    chainId: 46630,
    registryId: 'registry:synthetic:1',
    registryContract,
    referenceBlock: '100',
    referenceHash,
    observedAt: '2026-07-20T08:00:00.000Z',
    expiresAt: '2026-07-20T08:05:00.000Z',
    finality: 'final',
    entries: [entry],
    analytics: []
  } as const;
}

describe('asset directory classification', () => {
  it('exports the approved classifier from the package boundary', () => {
    expect(observation.classifyAssetDirectory).toBe(classifyAssetDirectory);
  });

  it('verifies one asset only when two providers exactly agree', () => {
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        snapshot('provider:synthetic:b'),
        snapshot('provider:synthetic:a')
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result.state).toBe('processed');
    expect(result.counts).toEqual({
      verified: 1,
      incomplete: 0,
      conflicting: 0,
      stale: 0,
      unavailable: 0,
      unsupported: 0
    });
    expect(result.assets).toMatchObject([
      {
        assetId: 'asset:a',
        state: 'verified',
        reason: 'exact_provider_agreement',
        sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
        economicallyEligible: false
      }
    ]);
    expect(result.analytics).toEqual([]);
  });

  it('marks a current candidate missing from one provider incomplete', () => {
    const second = { ...snapshot('provider:synthetic:b'), entries: [] };
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [snapshot('provider:synthetic:a'), second],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result.state).toBe('incomplete');
    expect(result.assets).toMatchObject([
      {
        assetId: 'asset:a',
        state: 'incomplete',
        reason: 'missing_provider_entry',
        economicallyEligible: false
      }
    ]);
  });

  it('marks expired provider evidence stale without granting eligibility', () => {
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        snapshot('provider:synthetic:a'),
        snapshot('provider:synthetic:b')
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:05:00.000Z'
    });

    expect(result.state).toBe('stale');
    expect(result.assets).toMatchObject([
      {
        state: 'stale',
        reason: 'expired',
        economicallyEligible: false
      }
    ]);
  });

  it('marks known assets unavailable when the other provider is unavailable', () => {
    const unavailable = {
      status: 'unavailable',
      providerId: 'provider:synthetic:b',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryContract,
      observedAt: '2026-07-20T08:00:00.000Z',
      reason: 'timeout'
    } as const;
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [snapshot('provider:synthetic:a'), unavailable],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result.state).toBe('unavailable');
    expect(result.assets).toMatchObject([
      { state: 'unavailable', reason: 'provider_unavailable' }
    ]);
  });

  it('preserves malformed-decimals evidence as unsupported without fabricating decimals', () => {
    const unsupported = {
      status: 'unsupported',
      registryEntryId: entry.registryEntryId,
      assetId: entry.assetId,
      contractAddress: entry.contractAddress,
      codeHash: entry.codeHash,
      name: entry.name,
      symbol: entry.symbol,
      reason: 'malformed_decimals'
    } as const;
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        { ...snapshot('provider:synthetic:a'), entries: [unsupported] },
        { ...snapshot('provider:synthetic:b'), entries: [unsupported] }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result.assets).toMatchObject([
      {
        state: 'unsupported',
        reason: 'malformed_decimals',
        decimals: null,
        economicallyEligible: false
      }
    ]);
  });

  it('preserves unsupported evidence ahead of provider outage', () => {
    const unsupported = {
      status: 'unsupported',
      registryEntryId: entry.registryEntryId,
      assetId: entry.assetId,
      contractAddress: entry.contractAddress,
      codeHash: entry.codeHash,
      name: entry.name,
      symbol: entry.symbol,
      reason: 'unsupported_contract'
    } as const;
    const unavailable = {
      status: 'unavailable',
      providerId: 'provider:synthetic:b',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryContract,
      observedAt: '2026-07-20T08:00:00.000Z',
      reason: 'unavailable'
    } as const;
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        { ...snapshot('provider:synthetic:a'), entries: [unsupported] },
        unavailable
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result.assets).toMatchObject([
      { state: 'unsupported', reason: 'unsupported_contract', decimals: null }
    ]);
  });

  it('represents registry and canonical-reference conflicts as closed observations', () => {
    const registryConflict = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        snapshot('provider:synthetic:a'),
        {
          ...snapshot('provider:synthetic:b'),
          registryId: 'registry:synthetic:replacement'
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });
    const referenceConflict = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        snapshot('provider:synthetic:a'),
        {
          ...snapshot('provider:synthetic:b'),
          referenceHash: `0x${'9'.repeat(64)}`
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(registryConflict.assets).toMatchObject([
      { state: 'conflicting', reason: 'identity_mismatch' }
    ]);
    expect(referenceConflict.assets).toMatchObject([
      { state: 'conflicting', reason: 'reference_mismatch' }
    ]);
  });

  it('marks a proven noncanonical reference unavailable without eligibility', () => {
    const analytics = {
      status: 'available',
      analyticsId: 'analytics:asset-a:price:100',
      assetId: 'asset:a',
      kind: 'price',
      methodologyId: 'methodology:spot-price:1',
      amount: '12345',
      decimals: 2,
      quoteAsset: `0x${'5'.repeat(40)}`
    } as const;
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        { ...snapshot('provider:synthetic:a'), analytics: [analytics] },
        { ...snapshot('provider:synthetic:b'), analytics: [analytics] }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: `0x${'9'.repeat(64)}`,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({
      state: 'unavailable',
      assets: [
        {
          state: 'unavailable',
          reason: 'noncanonical_reference',
          economicallyEligible: false
        }
      ],
      analytics: [
        {
          status: 'unavailable',
          reason: 'source_unavailable'
        }
      ]
    });
    expect(result.analytics[0]!.analyticsId).toMatch(
      /^directory-analytics-observation:[a-f0-9]{64}$/
    );
  });

  it('derives stable analytics observation IDs that do not collide across blocks', () => {
    const analytics = {
      status: 'available',
      analyticsId: 'analytics:asset-a:price',
      assetId: 'asset:a',
      kind: 'price',
      methodologyId: 'methodology:spot-price:1',
      amount: '12345',
      decimals: 2,
      quoteAsset: `0x${'5'.repeat(40)}`
    } as const;
    const classify = (referenceBlock: string, currentReferenceHash: string) =>
      classifyAssetDirectory({
        environment: 'testnet',
        snapshots: [
          {
            ...snapshot('provider:synthetic:a'),
            referenceBlock,
            referenceHash: currentReferenceHash,
            analytics: [analytics]
          },
          {
            ...snapshot('provider:synthetic:b'),
            referenceBlock,
            referenceHash: currentReferenceHash,
            analytics: [analytics]
          }
        ],
        expectedRegistry: {
          registryId: 'registry:synthetic:1',
          registryContract
        },
        canonicalReferenceHash: currentReferenceHash,
        now: '2026-07-20T08:01:00.000Z'
      }).analytics[0]!.analyticsId;

    const first = classify('100', referenceHash);
    const replay = classify('100', referenceHash);
    const nextBlock = classify('101', `0x${'3'.repeat(64)}`);

    expect(first).toMatch(/^directory-analytics-observation:[a-f0-9]{64}$/);
    expect(replay).toBe(first);
    expect(nextBlock).not.toBe(first);
  });

  it('keeps a noncanonical reference unavailable during provider outage', () => {
    const unavailable = {
      status: 'unavailable',
      providerId: 'provider:synthetic:b',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryContract,
      observedAt: '2026-07-20T08:00:00.000Z',
      reason: 'timeout'
    } as const;
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [snapshot('provider:synthetic:a'), unavailable],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: `0x${'9'.repeat(64)}`,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({
      state: 'unavailable',
      assets: [
        {
          state: 'unavailable',
          reason: 'noncanonical_reference',
          economicallyEligible: false
        }
      ]
    });
  });

  it('retains cycle-level registry conflict when snapshots contain no assets', () => {
    const wrongRegistry = {
      registryId: 'registry:synthetic:replacement',
      entries: []
    } as const;
    const availableConflict = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        { ...snapshot('provider:synthetic:a'), ...wrongRegistry },
        { ...snapshot('provider:synthetic:b'), ...wrongRegistry }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });
    const outageConflict = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        { ...snapshot('provider:synthetic:a'), ...wrongRegistry },
        {
          status: 'unavailable',
          providerId: 'provider:synthetic:b',
          environment: 'testnet',
          chainId: 46630,
          registryId: 'registry:synthetic:1',
          registryContract,
          observedAt: '2026-07-20T08:00:00.000Z',
          reason: 'timeout'
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(availableConflict).toMatchObject({
      state: 'conflicting',
      assets: []
    });
    expect(outageConflict).toMatchObject({
      state: 'conflicting',
      assets: []
    });
  });

  it('records exact source-labelled analytics agreement', () => {
    const analytics = {
      status: 'available',
      analyticsId: 'analytics:asset-a:price:100',
      assetId: 'asset:a',
      kind: 'price',
      methodologyId: 'methodology:spot-price:1',
      amount: '12345',
      decimals: 2,
      quoteAsset: `0x${'5'.repeat(40)}`
    } as const;
    const result = classifyAssetDirectory({
      environment: 'testnet',
      snapshots: [
        { ...snapshot('provider:synthetic:a'), analytics: [analytics] },
        { ...snapshot('provider:synthetic:b'), analytics: [analytics] }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalReferenceHash: referenceHash,
      now: '2026-07-20T08:01:00.000Z'
    });

    expect(result.analytics).toMatchObject([
      {
        kind: 'price',
        status: 'available',
        amount: '12345',
        sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
        referenceBlock: '100'
      }
    ]);
    expect(result.analytics[0]!.analyticsId).toMatch(
      /^directory-analytics-observation:[a-f0-9]{64}$/
    );
  });

  it('classifies every analytics kind and retains one source during outage', () => {
    const candidates = [
      {
        status: 'available',
        analyticsId: 'analytics:asset-a:holder-count:100',
        assetId: 'asset:a',
        kind: 'holder_count',
        methodologyId: 'methodology:holders:1',
        count: '42',
        interpretation: 'public_addresses_not_beneficial_or_official'
      },
      ...(['tvl', 'liquidity', 'price'] as const).map((kind) => ({
        status: 'available' as const,
        analyticsId: `analytics:asset-a:${kind}:100`,
        assetId: 'asset:a',
        kind,
        methodologyId: `methodology:${kind}:1`,
        amount: '100',
        decimals: 2,
        quoteAsset: `0x${'5'.repeat(40)}`
      })),
      {
        status: 'available',
        analyticsId: 'analytics:asset-a:history:100',
        assetId: 'asset:a',
        kind: 'historical_performance',
        methodologyId: 'methodology:history:1',
        startAmount: '100',
        endAmount: '110',
        decimals: 2,
        quoteAsset: `0x${'5'.repeat(40)}`,
        periodStart: '2026-07-19T08:00:00.000Z',
        periodEnd: '2026-07-20T08:00:00.000Z'
      }
    ] as const;
    const unavailable = {
      status: 'unavailable',
      providerId: 'provider:synthetic:b',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryContract,
      observedAt: '2026-07-20T08:00:00.000Z',
      reason: 'timeout'
    } as const;

    for (const candidate of candidates) {
      const available = classifyAssetDirectory({
        environment: 'testnet',
        snapshots: [
          { ...snapshot('provider:synthetic:a'), analytics: [candidate] },
          { ...snapshot('provider:synthetic:b'), analytics: [candidate] }
        ],
        expectedRegistry: {
          registryId: 'registry:synthetic:1',
          registryContract
        },
        canonicalReferenceHash: referenceHash,
        now: '2026-07-20T08:01:00.000Z'
      });
      const unavailableResult = classifyAssetDirectory({
        environment: 'testnet',
        snapshots: [
          { ...snapshot('provider:synthetic:a'), analytics: [candidate] },
          unavailable
        ],
        expectedRegistry: {
          registryId: 'registry:synthetic:1',
          registryContract
        },
        canonicalReferenceHash: referenceHash,
        now: '2026-07-20T08:01:00.000Z'
      });

      expect(available.analytics).toMatchObject([
        { kind: candidate.kind, status: 'available' }
      ]);
      expect(unavailableResult.analytics).toMatchObject([
        {
          kind: candidate.kind,
          status: 'unavailable',
          reason: 'source_unavailable',
          sourceIds: ['provider:synthetic:a']
        }
      ]);
    }
  });

  it('rejects future-dated provider evidence before classification', () => {
    expect(() =>
      classifyAssetDirectory({
        environment: 'testnet',
        snapshots: [
          snapshot('provider:synthetic:a'),
          snapshot('provider:synthetic:b')
        ],
        expectedRegistry: {
          registryId: 'registry:synthetic:1',
          registryContract
        },
        canonicalReferenceHash: referenceHash,
        now: '2026-07-20T07:59:59.000Z'
      })
    ).toThrow('future-dated');
  });
});
