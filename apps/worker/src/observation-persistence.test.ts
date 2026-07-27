import type {
  CommitObservationBatch,
  ObservationCursor
} from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import {
  persistObservationBatch,
  type ObservationPersistencePort,
  type ObservedLog
} from './observation-persistence.js';

const hash = (value: string) => `0x${value.repeat(64)}`;

function log(
  blockNumber: bigint,
  logIndex: number,
  blockHash: string
): ObservedLog {
  return {
    id: `event:${String(blockNumber)}:${String(logIndex)}`,
    assetId: 'asset:synthetic',
    eventName: 'Transfer',
    observedAt: '2026-07-14T00:00:00.000Z',
    transactionHash: hash(String(logIndex + 1)),
    blockNumber,
    blockHash,
    logIndex
  };
}

describe('observation replay persistence', () => {
  it('classifies canonical events and commits one deterministic batch', async () => {
    const canonicalHashes = new Map<bigint, string>([
      [100n, hash('a')],
      [101n, hash('b')],
      [102n, hash('c')]
    ]);
    const logs = [
      log(102n, 2, hash('c')),
      log(100n, 0, hash('a')),
      log(101n, 1, hash('d'))
    ];
    let committed: CommitObservationBatch | null = null;
    const cursor: ObservationCursor = {
      networkId: 'network:synthetic',
      nextBlock: '103',
      anchorBlock: '102',
      anchorHash: hash('c'),
      updatedAt: '2026-07-14T00:05:00.000Z'
    };
    const repository: ObservationPersistencePort = {
      commitBatch: vi.fn((batch: CommitObservationBatch) => {
        committed = batch;
        return Promise.resolve(cursor);
      })
    };

    await expect(
      persistObservationBatch({
        anchorHash: hash('c'),
        canonicalHashes,
        expectedNextBlock: 100n,
        latestBlock: 102n,
        logs,
        networkId: cursor.networkId,
        nextBlock: 103n,
        processedAt: cursor.updatedAt,
        repository,
        requiredConfirmations: 2n
      })
    ).resolves.toEqual(cursor);

    expect(committed).toMatchObject({
      expectedNextBlock: '100',
      cursor,
      events: [
        { blockNumber: '100', finality: 'final' },
        { blockNumber: '101', finality: 'orphaned' },
        { blockNumber: '102', finality: 'pending' }
      ]
    });
  });

  it('requires canonical cursor evidence before persistence', async () => {
    const commitBatch = vi.fn();
    await expect(
      persistObservationBatch({
        anchorHash: hash('b'),
        canonicalHashes: new Map([[100n, hash('a')]]),
        expectedNextBlock: 100n,
        latestBlock: 100n,
        logs: [],
        networkId: 'network:synthetic',
        nextBlock: 101n,
        processedAt: '2026-07-14T00:05:00.000Z',
        repository: { commitBatch },
        requiredConfirmations: 2n
      })
    ).rejects.toThrow('Observation cursor anchor lacks canonical evidence.');
    expect(commitBatch).not.toHaveBeenCalled();
  });

  it('rejects ambiguous duplicate metadata before persistence', async () => {
    const first = log(100n, 0, hash('a'));
    const commitBatch = vi.fn();
    await expect(
      persistObservationBatch({
        anchorHash: hash('a'),
        canonicalHashes: new Map([[100n, hash('a')]]),
        expectedNextBlock: 100n,
        latestBlock: 100n,
        logs: [first, { ...first, eventName: 'Approval' }],
        networkId: 'network:synthetic',
        nextBlock: 101n,
        processedAt: '2026-07-14T00:05:00.000Z',
        repository: { commitBatch },
        requiredConfirmations: 2n
      })
    ).rejects.toThrow('Conflicting duplicate observation metadata.');
    expect(commitBatch).not.toHaveBeenCalled();
  });
});
