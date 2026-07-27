import type {
  CommitObservationBatch,
  ObservationCursor
} from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type { JsonRpcObservedLog } from './json-rpc-provider.js';
import { processObservationRange } from './observation-range-runtime.js';

const hash = (value: string) => `0x${value.repeat(64)}`;
const rawLog: JsonRpcObservedLog = {
  address: `0x${'1'.repeat(40)}`,
  blockNumber: 100n,
  blockHash: hash('a'),
  transactionHash: hash('1'),
  logIndex: 0,
  topics: [hash('2')],
  data: '0x'
};
const headers = [
  {
    blockNumber: 100n,
    blockHash: hash('a'),
    parentHash: hash('9'),
    checkedAt: 1_000
  }
];

describe('observation range runtime', () => {
  it('persists one batch only after both providers agree', async () => {
    let committed: CommitObservationBatch | null = null;
    const cursor: ObservationCursor = {
      networkId: 'network:synthetic',
      nextBlock: '101',
      anchorBlock: '100',
      anchorHash: hash('a'),
      updatedAt: '2026-07-14T00:05:00.000Z'
    };
    const repository = {
      commitBatch: vi.fn((batch: CommitObservationBatch) => {
        committed = batch;
        return Promise.resolve(cursor);
      })
    };
    const decode = vi.fn(() =>
      Promise.resolve({
        id: 'event:synthetic:1',
        assetId: 'asset:synthetic',
        eventName: 'Transfer',
        observedAt: '2026-07-14T00:00:00.000Z',
        transactionHash: rawLog.transactionHash,
        blockNumber: rawLog.blockNumber,
        blockHash: rawLog.blockHash,
        logIndex: rawLog.logIndex
      })
    );
    const result = await processObservationRange({
      anchor: { blockNumber: 99n, blockHash: hash('9') },
      expectedNextBlock: 100n,
      latestBlock: 101n,
      networkId: cursor.networkId,
      nextBlock: 101n,
      primary: { headers, logs: [rawLog, rawLog] },
      processedAt: cursor.updatedAt,
      registry: {
        addresses: [rawLog.address],
        chainId: 4663,
        decode,
        networkId: cursor.networkId,
        targets: []
      },
      repository,
      requiredConfirmations: 2n,
      secondary: { headers, logs: [rawLog] }
    });

    expect(result).toEqual(cursor);
    expect(committed).toMatchObject({
      expectedNextBlock: '100',
      events: [{ id: 'event:synthetic:1', finality: 'final' }]
    });
  });

  it('rejects provider disagreement before decoding or persistence', async () => {
    const decode = vi.fn();
    const commitBatch = vi.fn();
    await expect(
      processObservationRange({
        anchor: { blockNumber: 99n, blockHash: hash('9') },
        expectedNextBlock: 100n,
        latestBlock: 100n,
        networkId: 'network:synthetic',
        nextBlock: 101n,
        primary: { headers, logs: [rawLog] },
        processedAt: '2026-07-14T00:05:00.000Z',
        registry: {
          addresses: [rawLog.address],
          chainId: 4663,
          decode,
          networkId: 'network:synthetic',
          targets: []
        },
        repository: { commitBatch },
        requiredConfirmations: 2n,
        secondary: { headers, logs: [] }
      })
    ).rejects.toThrow('Observation providers disagree on log evidence.');
    expect(decode).not.toHaveBeenCalled();
    expect(commitBatch).not.toHaveBeenCalled();
  });

  it('rejects a registry for another network before provider processing', async () => {
    const decode = vi.fn();
    const commitBatch = vi.fn();
    await expect(
      processObservationRange({
        anchor: { blockNumber: 99n, blockHash: hash('9') },
        expectedNextBlock: 100n,
        latestBlock: 100n,
        networkId: 'network:synthetic',
        nextBlock: 101n,
        primary: { headers, logs: [rawLog] },
        processedAt: '2026-07-14T00:05:00.000Z',
        registry: {
          addresses: [rawLog.address],
          chainId: 4663,
          decode,
          networkId: 'network:other',
          targets: []
        },
        repository: { commitBatch },
        requiredConfirmations: 2n,
        secondary: { headers, logs: [rawLog] }
      })
    ).rejects.toThrow('Observation registry network does not match the range.');
    expect(decode).not.toHaveBeenCalled();
    expect(commitBatch).not.toHaveBeenCalled();
  });
});
