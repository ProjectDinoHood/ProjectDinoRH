/* eslint-disable @typescript-eslint/no-unused-vars, @typescript-eslint/require-await -- Test doubles preserve async port signatures and typed calls. */
import { describe, expect, it, vi } from 'vitest';
import { runDirectoryObservation } from './directory-observation.js';

const referenceHash = `0x${'2'.repeat(64)}`;
const registryContract = `0x${'1'.repeat(40)}`;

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
}

describe('directory observation worker', () => {
  it('returns an explicit cold result when no approved bindings are configured', async () => {
    await expect(runDirectoryObservation()).resolves.toEqual({
      state: 'unavailable',
      reason: 'not_configured',
      counts: {
        verified: 0,
        incomplete: 0,
        conflicting: 0,
        stale: 0,
        unavailable: 0,
        unsupported: 0
      },
      persisted: false
    });
  });

  it('checks the canonical reference before persisting a two-provider cycle', async () => {
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
    const resolveCanonicalHash = vi.fn(async () => referenceHash);
    const result = await runDirectoryObservation({
      environment: 'testnet',
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:a'))
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:b'))
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalBlocks: { resolveCanonicalHash },
      repository: { recordDirectoryCycle },
      timeoutMs: 100,
      now: () => '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({
      state: 'processed',
      counts: { verified: 1 },
      persisted: true
    });
    expect(resolveCanonicalHash).toHaveBeenCalledWith('100');
    expect(recordDirectoryCycle).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ assetId: 'asset:a' })]),
      []
    );
    expect(recordDirectoryCycle.mock.invocationCallOrder[0]).toBeGreaterThan(
      resolveCanonicalHash.mock.invocationCallOrder[0]!
    );
  });

  it('converts provider backend failures to closed unavailable observations', async () => {
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
    const secret = 'private backend detail';
    const result = await runDirectoryObservation({
      environment: 'testnet',
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:a'))
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(() => {
            throw new Error(secret);
          })
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalBlocks: {
        resolveCanonicalHash: vi.fn(async () => referenceHash)
      },
      repository: { recordDirectoryCycle },
      timeoutMs: 100,
      now: () => '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({ state: 'unavailable', persisted: true });
    expect(recordDirectoryCycle.mock.calls[0]?.[0]).toMatchObject([
      { state: 'unavailable', reason: 'provider_unavailable' }
    ]);
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('rejects forged provider identities and hostile fulfilled values without disclosure', async () => {
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
    const secret = 'private accessor detail';
    const hostile = { ...snapshot('provider:synthetic:a') } as Record<
      string,
      unknown
    >;
    Object.defineProperty(hostile, 'status', {
      enumerable: true,
      get: () => {
        throw new Error(secret);
      }
    });
    const base = {
      environment: 'testnet' as const,
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalBlocks: {
        resolveCanonicalHash: vi.fn(async () => referenceHash)
      },
      repository: { recordDirectoryCycle },
      timeoutMs: 100,
      now: () => '2026-07-20T08:01:00.000Z'
    };

    const forged = await runDirectoryObservation({
      ...base,
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:b'))
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:a'))
        }
      ]
    });
    const accessor = await runDirectoryObservation({
      ...base,
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => hostile)
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:b'))
        }
      ]
    });

    expect(forged).toMatchObject({ state: 'unavailable', persisted: false });
    expect(accessor).toMatchObject({ state: 'unavailable', persisted: false });
    expect(JSON.stringify(accessor)).not.toContain(secret);
    expect(recordDirectoryCycle).not.toHaveBeenCalled();
  });

  it('rejects malformed configured provider identities before provider access', async () => {
    const observeDirectory = vi.fn(async () =>
      snapshot('provider:synthetic:a')
    );
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
    const result = await runDirectoryObservation({
      environment: 'testnet',
      providers: [
        { providerId: 'provider identity with spaces', observeDirectory },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:b'))
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalBlocks: {
        resolveCanonicalHash: vi.fn(async () => referenceHash)
      },
      repository: { recordDirectoryCycle },
      timeoutMs: 100,
      now: () => '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({ state: 'unavailable', persisted: false });
    expect(observeDirectory).not.toHaveBeenCalled();
    expect(recordDirectoryCycle).not.toHaveBeenCalled();
  });

  it('bounds provider observation time and closes a timeout', async () => {
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
    const result = await runDirectoryObservation({
      environment: 'testnet',
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:a'))
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(() => new Promise<never>(() => undefined))
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalBlocks: {
        resolveCanonicalHash: vi.fn(async () => referenceHash)
      },
      repository: { recordDirectoryCycle },
      timeoutMs: 5,
      now: () => '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({ state: 'unavailable', persisted: true });
    expect(recordDirectoryCycle).toHaveBeenCalledOnce();
  });

  it('prevents persistence for malformed evidence', async () => {
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
    const base = {
      environment: 'testnet' as const,
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      repository: { recordDirectoryCycle },
      timeoutMs: 100,
      now: () => '2026-07-20T08:01:00.000Z'
    };
    const malformed = await runDirectoryObservation({
      ...base,
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => ({ rawPayload: 'prohibited' }))
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(async () => snapshot('provider:synthetic:b'))
        }
      ],
      canonicalBlocks: {
        resolveCanonicalHash: vi.fn(async () => referenceHash)
      }
    });
    expect(malformed).toEqual(expect.objectContaining({ persisted: false }));
    expect(recordDirectoryCycle).not.toHaveBeenCalled();
  });

  it('persists a closed marker when a previously observed block is orphaned', async () => {
    const recordDirectoryCycle = vi.fn(
      async (_assets: readonly unknown[], _analytics: readonly unknown[]) =>
        'recorded' as const
    );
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
    const result = await runDirectoryObservation({
      environment: 'testnet',
      providers: [
        {
          providerId: 'provider:synthetic:a',
          observeDirectory: vi.fn(async () => ({
            ...snapshot('provider:synthetic:a'),
            analytics: [analytics]
          }))
        },
        {
          providerId: 'provider:synthetic:b',
          observeDirectory: vi.fn(async () => ({
            ...snapshot('provider:synthetic:b'),
            analytics: [analytics]
          }))
        }
      ],
      expectedRegistry: {
        registryId: 'registry:synthetic:1',
        registryContract
      },
      canonicalBlocks: {
        resolveCanonicalHash: vi.fn(async () => `0x${'9'.repeat(64)}`)
      },
      repository: { recordDirectoryCycle },
      timeoutMs: 100,
      now: () => '2026-07-20T08:01:00.000Z'
    });

    expect(result).toMatchObject({ state: 'unavailable', persisted: true });
    expect(recordDirectoryCycle).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          state: 'unavailable',
          reason: 'noncanonical_reference',
          economicallyEligible: false
        })
      ],
      [
        expect.objectContaining({
          status: 'unavailable',
          reason: 'source_unavailable'
        })
      ]
    );
    const persistedAnalytics = recordDirectoryCycle.mock.calls[0]?.[1];
    const persistedAnalyticsId = (
      persistedAnalytics?.[0] as { analyticsId?: unknown } | undefined
    )?.analyticsId;
    expect(persistedAnalyticsId).toMatch(
      /^directory-analytics-observation:[a-f0-9]{64}$/
    );
  });
});
