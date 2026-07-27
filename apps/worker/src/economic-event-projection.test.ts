import { describe, expect, it } from 'vitest';
import {
  deriveEconomicLogProjectionId,
  type EconomicLogProjection,
  type EconomicProjectionBatch,
  type EconomicProjectionCheckpoint,
  type EconomicProjectionRewind
} from '@project-dino/database';
import {
  runEconomicProjectionCycle,
  type EconomicProjectionRepositoryPort,
  type EconomicProjectionSourcePort,
  type ObservedEconomicLog
} from './economic-event-projection.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
const checkpoint = (
  nextBlock: string,
  anchorHash: string,
  updatedAt = '2026-07-21T19:00:00.000Z'
): EconomicProjectionCheckpoint => ({
  environment: 'testnet',
  chainId: 46630,
  sourceId: 'source:synthetic-rpc',
  nextBlock,
  anchorBlock: (BigInt(nextBlock) - 1n).toString(),
  anchorHash,
  updatedAt,
  schemaVersion: '1.0.0'
});
const observedLog = (
  blockNumber: string,
  logIndex: number,
  blockHash = bytes32(blockNumber === '100' ? 'a' : 'b')
): ObservedEconomicLog => ({
  contractAddress: address('5'),
  contractCodeHash: bytes32('6'),
  transactionHash: bytes32(logIndex === 1 ? '4' : '3'),
  blockNumber,
  blockHash,
  logIndex,
  eventName: 'Swap',
  assetId: 'asset:synthetic-stock:1',
  action: 'swap',
  wallet: address('2'),
  exactInput: '1000',
  outputAmount: '2475'
});

class MemoryRepository implements EconomicProjectionRepositoryPort {
  public batches: EconomicProjectionBatch[] = [];
  public rewinds: EconomicProjectionRewind[] = [];
  public projections: EconomicLogProjection[] = [];

  public constructor(
    public current: EconomicProjectionCheckpoint | null,
    public history: EconomicProjectionCheckpoint[] = []
  ) {}

  public findCheckpoint(): Promise<EconomicProjectionCheckpoint | null> {
    return Promise.resolve(this.current);
  }

  public initializeCheckpoint(
    value: EconomicProjectionCheckpoint
  ): Promise<EconomicProjectionCheckpoint> {
    this.current = value;
    this.history.unshift(value);
    return Promise.resolve(value);
  }

  public listCheckpointHistory(): Promise<EconomicProjectionCheckpoint[]> {
    return Promise.resolve(this.history);
  }

  public listLogProjections(): Promise<EconomicLogProjection[]> {
    return Promise.resolve(this.projections);
  }

  public listPendingLogProjections(): Promise<EconomicLogProjection[]> {
    const latest = new Map<string, EconomicLogProjection>();
    for (const projection of this.projections) {
      const key = [
        projection.contractAddress.toLowerCase(),
        projection.transactionHash.toLowerCase(),
        projection.blockNumber,
        projection.blockHash.toLowerCase(),
        projection.logIndex
      ].join(':');
      const current = latest.get(key);
      if (
        !current ||
        projection.observedAt > current.observedAt ||
        (projection.observedAt === current.observedAt &&
          projection.projectionId > current.projectionId)
      ) {
        latest.set(key, projection);
      }
    }
    return Promise.resolve(
      [...latest.values()].filter(({ finality }) => finality === 'pending')
    );
  }

  public appendLogProjections(
    projections: EconomicLogProjection[]
  ): Promise<EconomicLogProjection[]> {
    this.projections.push(...projections);
    return Promise.resolve(projections);
  }

  public commitProjectionBatch(
    batch: EconomicProjectionBatch
  ): Promise<EconomicProjectionCheckpoint> {
    this.batches.push(batch);
    this.projections.push(...batch.projections);
    this.current = batch.checkpoint;
    this.history.unshift(batch.checkpoint);
    return Promise.resolve(batch.checkpoint);
  }

  public rewindProjection(
    rewind: EconomicProjectionRewind
  ): Promise<EconomicProjectionCheckpoint> {
    this.rewinds.push(rewind);
    this.projections.push(...rewind.orphanedProjections);
    this.current = rewind.checkpoint;
    this.history.unshift(rewind.checkpoint);
    return Promise.resolve(rewind.checkpoint);
  }
}

function source(input: {
  blockHashes?: Record<string, string | null>;
  head?: string;
  logs?: unknown;
}): EconomicProjectionSourcePort {
  const head = input.head ?? '150';
  return {
    readHead: () =>
      Promise.resolve({
        blockNumber: head,
        blockHash: bytes32('f')
      }),
    readBlockHash: (blockNumber) =>
      Promise.resolve(
        input.blockHashes?.[blockNumber] ??
          (blockNumber === head ? bytes32('f') : undefined) ??
          bytes32(blockNumber === '100' ? 'a' : 'b')
      ),
    readLogs: () => Promise.resolve(input.logs ?? [])
  };
}

const config = {
  environment: 'testnet',
  chainId: 46630,
  sourceId: 'source:synthetic-rpc',
  startBlock: '100',
  requiredConfirmations: 12,
  maxBlocksPerCycle: 2,
  maxLogsPerCycle: 100,
  maxReorgDepth: 20
} as const;
const now = new Date('2026-07-21T19:10:00.000Z');

describe('economic event projection worker', () => {
  it('sorts logs, computes finality, and advances only a bounded range', async () => {
    const repository = new MemoryRepository(checkpoint('100', bytes32('b')));
    const result = await runEconomicProjectionCycle({
      config,
      now,
      repository,
      source: source({
        logs: [observedLog('101', 1), observedLog('100', 2)]
      })
    });

    expect(result).toEqual({
      status: 'processed',
      fromBlock: '100',
      nextBlock: '102',
      projected: 2
    });
    expect(repository.batches).toHaveLength(1);
    expect(repository.batches[0]?.projections).toMatchObject([
      { blockNumber: '100', logIndex: 2, finality: 'final' },
      { blockNumber: '101', logIndex: 1, finality: 'final' }
    ]);
    expect(repository.batches[0]?.checkpoint).toMatchObject({
      nextBlock: '102',
      anchorBlock: '101',
      anchorHash: bytes32('b')
    });
  });

  it('does not advance when the canonical head is behind the checkpoint', async () => {
    const repository = new MemoryRepository(checkpoint('151', bytes32('f')));
    await expect(
      runEconomicProjectionCycle({
        config,
        now,
        repository,
        source: source({ head: '150', blockHashes: { '150': bytes32('f') } })
      })
    ).resolves.toEqual({ status: 'caught_up', nextBlock: '151' });
    expect(repository.batches).toHaveLength(0);
  });

  it('revisits and finalizes retained pending logs after confirmations accrue', async () => {
    const repository = new MemoryRepository(checkpoint('151', bytes32('f')));
    const pendingLog = observedLog('139', 1);
    const pendingBase = {
      ...pendingLog,
      environment: 'testnet',
      chainId: 46630,
      finality: 'pending' as const,
      confirmations: '1',
      requiredConfirmations: '12',
      source: 'public_rpc' as const,
      observedAt: '2026-07-21T19:01:00.000Z',
      finalizedAt: null,
      schemaVersion: '1.0.0'
    } as const;
    repository.projections.push({
      projectionId: deriveEconomicLogProjectionId(pendingBase),
      ...pendingBase
    });

    await expect(
      runEconomicProjectionCycle({
        config,
        now,
        repository,
        source: source({ head: '150', blockHashes: { '150': bytes32('f') } })
      })
    ).resolves.toEqual({ status: 'caught_up', nextBlock: '151' });
    expect(repository.projections.at(-1)).toMatchObject({
      blockNumber: '139',
      finality: 'final',
      confirmations: '12',
      finalizedAt: now.toISOString()
    });
  });

  it('retains pending logs below the required confirmation threshold', async () => {
    const repository = new MemoryRepository(checkpoint('151', bytes32('f')));
    const pendingBase = {
      ...observedLog('140', 1),
      environment: 'testnet',
      chainId: 46630,
      finality: 'pending' as const,
      confirmations: '1',
      requiredConfirmations: '12',
      source: 'public_rpc' as const,
      observedAt: '2026-07-21T19:01:00.000Z',
      finalizedAt: null,
      schemaVersion: '1.0.0'
    } as const;
    repository.projections.push({
      projectionId: deriveEconomicLogProjectionId(pendingBase),
      ...pendingBase
    });

    await runEconomicProjectionCycle({
      config,
      now,
      repository,
      source: source({})
    });
    expect(repository.projections).toHaveLength(1);
    expect(repository.projections[0]?.finality).toBe('pending');
  });

  it('fails closed when a retained pending log is no longer canonical', async () => {
    const repository = new MemoryRepository(checkpoint('151', bytes32('f')));
    const pendingBase = {
      ...observedLog('139', 1),
      environment: 'testnet',
      chainId: 46630,
      finality: 'pending' as const,
      confirmations: '1',
      requiredConfirmations: '12',
      source: 'public_rpc' as const,
      observedAt: '2026-07-21T19:01:00.000Z',
      finalizedAt: null,
      schemaVersion: '1.0.0'
    } as const;
    repository.projections.push({
      projectionId: deriveEconomicLogProjectionId(pendingBase),
      ...pendingBase
    });

    await expect(
      runEconomicProjectionCycle({
        config,
        now,
        repository,
        source: source({ blockHashes: { '139': bytes32('e') } })
      })
    ).resolves.toEqual({ status: 'blocked', reason: 'invalid_source' });
    expect(repository.projections).toHaveLength(1);
  });

  it('rewinds to a proven common checkpoint and appends orphan evidence', async () => {
    const current = checkpoint('103', bytes32('c'));
    const common = checkpoint('101', bytes32('a'), '2026-07-21T18:59:00.000Z');
    const repository = new MemoryRepository(current, [current, common]);
    const active = observedLog('101', 1, bytes32('b'));
    const activeBase = {
      ...active,
      environment: 'testnet',
      chainId: 46630,
      finality: 'pending',
      confirmations: '1',
      requiredConfirmations: '12',
      source: 'public_rpc',
      observedAt: '2026-07-21T19:01:00.000Z',
      finalizedAt: null,
      schemaVersion: '1.0.0'
    } as const;
    repository.projections.push({
      projectionId: deriveEconomicLogProjectionId(activeBase),
      ...activeBase
    });

    const result = await runEconomicProjectionCycle({
      config,
      now,
      repository,
      source: source({
        blockHashes: {
          '102': bytes32('e'),
          '100': bytes32('a')
        }
      })
    });

    expect(result).toEqual({
      status: 'rewound',
      fromBlock: '103',
      nextBlock: '101',
      orphaned: 1
    });
    expect(repository.rewinds[0]?.orphanedProjections).toMatchObject([
      { finality: 'orphaned', blockNumber: '101', finalizedAt: null }
    ]);
    expect(repository.projections[0]?.finality).toBe('pending');
  });

  it('fails closed when no bounded common block can be proven', async () => {
    const current = checkpoint('103', bytes32('c'));
    const repository = new MemoryRepository(current, [current]);
    await expect(
      runEconomicProjectionCycle({
        config: { ...config, maxReorgDepth: 1 },
        now,
        repository,
        source: source({ blockHashes: { '102': bytes32('e') } })
      })
    ).resolves.toEqual({ status: 'blocked', reason: 'deep_reorg' });
    expect(repository.rewinds).toHaveLength(0);
  });

  it('rejects duplicate, oversized, and private provider payloads', async () => {
    const invalidLogs = [
      [observedLog('100', 1), observedLog('100', 1)],
      Array.from({ length: 101 }, (_, index) => observedLog('100', index)),
      [{ ...observedLog('100', 1), privateRpcError: 'secret' }]
    ];
    for (const logs of invalidLogs) {
      const repository = new MemoryRepository(checkpoint('100', bytes32('b')));
      await expect(
        runEconomicProjectionCycle({
          config,
          now,
          repository,
          source: source({ logs })
        })
      ).resolves.toEqual({ status: 'blocked', reason: 'invalid_source' });
      expect(repository.batches).toHaveLength(0);
    }
  });

  it('returns bounded safe failures without leaking provider errors', async () => {
    const repository = new MemoryRepository(checkpoint('100', bytes32('b')));
    const privateDetail = 'private upstream RPC credential';
    const throwingSource: EconomicProjectionSourcePort = {
      readHead: () => Promise.reject(new Error(privateDetail)),
      readBlockHash: () => Promise.resolve(null),
      readLogs: () => Promise.resolve([])
    };
    const result = await runEconomicProjectionCycle({
      config,
      now,
      repository,
      source: throwingSource
    });
    expect(result).toEqual({ status: 'blocked', reason: 'source_unavailable' });
    expect(JSON.stringify(result)).not.toContain(privateDetail);
  });
});
