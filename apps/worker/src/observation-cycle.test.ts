import type {
  CommitObservationBatch,
  ObservationCursor
} from '@project-dino/database';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ObservationCycleProviderPort } from './observation-cycle.js';
import { runObservationCycle } from './observation-cycle.js';
import type { ObservationRegistryPort } from './observation-registry.js';

const now = new Date('2026-07-14T12:00:00.000Z');
const checkedAt = now.getTime();
const address = `0x${'1'.repeat(40)}`;
const runtimeCode = '0x6001600055';
const runtimeCodeHash = createHash('sha256')
  .update(Buffer.from(runtimeCode.slice(2), 'hex'))
  .digest('hex');

function blockHash(block: bigint): string {
  const values = new Map<bigint, string>([
    [99n, '9'],
    [100n, 'a'],
    [101n, 'b'],
    [102n, 'c'],
    [103n, 'd']
  ]);
  return `0x${(values.get(block) ?? 'f').repeat(64)}`;
}

function cursor(overrides: Partial<ObservationCursor> = {}): ObservationCursor {
  return {
    networkId: 'network:synthetic',
    nextBlock: '100',
    anchorBlock: '99',
    anchorHash: blockHash(99n),
    updatedAt: '2026-07-14T11:59:00.000Z',
    ...overrides
  };
}

function provider(
  id: string,
  options: {
    head?: bigint;
    headCheckedAt?: number;
    referenceHash?: string;
    runtimeCode?: string;
    throwOnLogs?: boolean;
  } = {}
): ObservationCycleProviderPort {
  const latestBlock = options.head ?? 102n;
  return {
    id,
    readHead: vi.fn(() =>
      Promise.resolve({
        chainId: 4663,
        latestBlock,
        checkedAt: options.headCheckedAt ?? checkedAt
      })
    ),
    readBlockHash: vi.fn((blockNumber: bigint) =>
      Promise.resolve({
        blockHash: options.referenceHash ?? blockHash(blockNumber),
        checkedAt
      })
    ),
    readCode: vi.fn(() =>
      Promise.resolve({
        bytecode: options.runtimeCode ?? runtimeCode,
        checkedAt
      })
    ),
    readBlockHeader: vi.fn((blockNumber: bigint) =>
      Promise.resolve({
        blockNumber,
        blockHash: blockHash(blockNumber),
        parentHash: blockHash(blockNumber - 1n),
        checkedAt
      })
    ),
    readLogs: vi.fn(() =>
      options.throwOnLogs
        ? Promise.reject(new Error('synthetic provider failure'))
        : Promise.resolve([])
    )
  };
}

function registry(): ObservationRegistryPort {
  return {
    addresses: [address],
    chainId: 4663,
    decode: () => Promise.resolve(null),
    networkId: 'network:synthetic',
    targets: [
      {
        assetId: 'asset:synthetic',
        codeHash: runtimeCodeHash,
        contractAddress: address,
        manifestId: 'manifest:synthetic:1',
        supportedEvents: []
      }
    ]
  };
}

function repository(initial: ObservationCursor | null = cursor()) {
  return {
    findCursor: vi.fn(() => Promise.resolve(initial)),
    commitBatch: vi.fn((batch: CommitObservationBatch) =>
      Promise.resolve(batch.cursor)
    )
  };
}

describe('observation cycle', () => {
  it('processes one cursor-bound range capped by maximum blocks', async () => {
    const primary = provider('primary');
    const secondary = provider('secondary');
    const repo = repository();

    await expect(
      runObservationCycle({
        maximumBlocks: 2n,
        now,
        primary,
        registry: registry(),
        repository: repo,
        requiredConfirmations: 2n,
        secondary,
        staleAfterMs: 5_000
      })
    ).resolves.toMatchObject({
      cursor: { nextBlock: '102', anchorBlock: '101' },
      processedBlocks: 2n,
      status: 'processed'
    });

    for (const source of [primary, secondary]) {
      expect(source.readLogs).toHaveBeenCalledWith({
        addresses: [address],
        fromBlock: 100n,
        toBlock: 101n
      });
      expect(source.readBlockHeader).toHaveBeenCalledTimes(2);
    }
    expect(repo.commitBatch).toHaveBeenCalledOnce();
  });

  it.each([
    {
      name: 'stale',
      primary: provider('primary', { headCheckedAt: checkedAt - 10_000 }),
      secondary: provider('secondary'),
      status: 'stale'
    },
    {
      name: 'disputed',
      primary: provider('primary'),
      secondary: provider('secondary', {
        referenceHash: `0x${'e'.repeat(64)}`
      }),
      status: 'disputed'
    },
    {
      name: 'unavailable',
      primary: provider('same'),
      secondary: provider('same'),
      status: 'unavailable'
    }
  ])('does not retrieve a range when providers are $name', async (scenario) => {
    const repo = repository();
    const result = await runObservationCycle({
      maximumBlocks: 2n,
      now,
      primary: scenario.primary,
      registry: registry(),
      repository: repo,
      requiredConfirmations: 2n,
      secondary: scenario.secondary,
      staleAfterMs: 5_000
    });

    expect(result.status).toBe(scenario.status);
    expect(scenario.primary.readLogs).not.toHaveBeenCalled();
    expect(scenario.secondary.readLogs).not.toHaveBeenCalled();
    expect(repo.commitBatch).not.toHaveBeenCalled();
  });

  it('returns caught up without reading a range', async () => {
    const primary = provider('primary');
    const secondary = provider('secondary');
    const repo = repository(
      cursor({
        nextBlock: '103',
        anchorBlock: '102',
        anchorHash: blockHash(102n)
      })
    );

    const result = await runObservationCycle({
      maximumBlocks: 2n,
      now,
      primary,
      registry: registry(),
      repository: repo,
      requiredConfirmations: 2n,
      secondary,
      staleAfterMs: 5_000
    });

    expect(result).toMatchObject({ processedBlocks: 0n, status: 'caught_up' });
    expect(primary.readLogs).not.toHaveBeenCalled();
    expect(repo.commitBatch).not.toHaveBeenCalled();
  });

  it('rejects unqualified deployed code before log retrieval', async () => {
    const primary = provider('primary');
    const secondary = provider('secondary', { runtimeCode: '0x6002' });
    const repo = repository();

    const result = await runObservationCycle({
      maximumBlocks: 2n,
      now,
      primary,
      registry: registry(),
      repository: repo,
      requiredConfirmations: 2n,
      secondary,
      staleAfterMs: 5_000
    });

    expect(result).toMatchObject({
      monitoringSignals: [{ state: 'mismatched', type: 'code' }],
      processedBlocks: 0n,
      status: 'unqualified'
    });
    expect(primary.readLogs).not.toHaveBeenCalled();
    expect(secondary.readLogs).not.toHaveBeenCalled();
    expect(repo.commitBatch).not.toHaveBeenCalled();
  });

  it('returns unavailable when range retrieval fails', async () => {
    const primary = provider('primary', { throwOnLogs: true });
    const secondary = provider('secondary');
    const repo = repository();

    const result = await runObservationCycle({
      maximumBlocks: 2n,
      now,
      primary,
      registry: registry(),
      repository: repo,
      requiredConfirmations: 2n,
      secondary,
      staleAfterMs: 5_000
    });

    expect(result.status).toBe('unavailable');
    expect(repo.commitBatch).not.toHaveBeenCalled();
  });

  it('rejects missing, genesis, and cross-network cursors', async () => {
    const primary = provider('primary');
    const secondary = provider('secondary');
    for (const [stored, message] of [
      [null, 'Observation cursor is not initialized.'],
      [
        cursor({ nextBlock: '0', anchorBlock: null, anchorHash: null }),
        'Observation cursor requires an anchor.'
      ],
      [
        cursor({ networkId: 'network:other' }),
        'Observation cursor network does not match the registry.'
      ]
    ] as const) {
      const repo = repository(cursor());
      repo.findCursor.mockResolvedValueOnce(stored);
      await expect(
        runObservationCycle({
          maximumBlocks: 2n,
          now,
          primary,
          registry: registry(),
          repository: repo,
          requiredConfirmations: 2n,
          secondary,
          staleAfterMs: 5_000
        })
      ).rejects.toThrow(message);
      expect(repo.commitBatch).not.toHaveBeenCalled();
    }
  });

  it('propagates provider evidence disagreement without persistence', async () => {
    const primary = provider('primary');
    const secondary = provider('secondary');
    secondary.readBlockHeader = vi.fn((blockNumber: bigint) =>
      Promise.resolve({
        blockNumber,
        blockHash: `0x${'e'.repeat(64)}`,
        parentHash: blockHash(blockNumber - 1n),
        checkedAt
      })
    );
    const repo = repository();

    await expect(
      runObservationCycle({
        maximumBlocks: 2n,
        now,
        primary,
        registry: registry(),
        repository: repo,
        requiredConfirmations: 2n,
        secondary,
        staleAfterMs: 5_000
      })
    ).rejects.toThrow();
    expect(repo.commitBatch).not.toHaveBeenCalled();
  });
});
