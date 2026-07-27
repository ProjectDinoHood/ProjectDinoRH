import { createHash } from 'node:crypto';
import {
  expandedMonitorTypes,
  type ExpandedMonitoringEvidence,
  type OperationalAlert
} from '@project-dino/contracts';
import type {
  CommitObservationBatch,
  ObservationCursor,
  ObservationQualificationSnapshot
} from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type { ObservationCycleProviderPort } from './observation-cycle.js';
import type { ObservationLoopWait } from './observation-loop.js';
import type { ObservationRegistryPort } from './observation-registry.js';
import { createObservationWorkerComposition } from './worker-composition.js';

const now = new Date('2026-07-15T12:00:00.000Z');
const checkedAt = now.getTime();
const address = `0x${'1'.repeat(40)}`;
const runtimeCode = '0x6001600055';
const codeHash = createHash('sha256')
  .update(Buffer.from(runtimeCode.slice(2), 'hex'))
  .digest('hex');
const cursor: ObservationCursor = {
  networkId: 'network:synthetic',
  nextBlock: '101',
  anchorBlock: '100',
  anchorHash: `0x${'a'.repeat(64)}`,
  updatedAt: '2026-07-15T11:59:00.000Z'
};

function provider(id: string): ObservationCycleProviderPort {
  return {
    id,
    readBlockHash: vi.fn(() =>
      Promise.resolve({ blockHash: cursor.anchorHash!, checkedAt })
    ),
    readBlockHeader: vi.fn(() =>
      Promise.reject(new Error('caught-up cycle must not read ranges'))
    ),
    readCode: vi.fn(() =>
      Promise.resolve({ bytecode: runtimeCode, checkedAt })
    ),
    readHead: vi.fn(() =>
      Promise.resolve({ chainId: 4663, latestBlock: 100n, checkedAt })
    ),
    readLogs: vi.fn(() =>
      Promise.reject(new Error('caught-up cycle must not read ranges'))
    )
  };
}

function registry(): ObservationRegistryPort {
  return {
    addresses: [address],
    chainId: 4663,
    decode: () => Promise.resolve(null),
    networkId: cursor.networkId,
    targets: [
      {
        assetId: 'asset:synthetic',
        codeHash,
        contractAddress: address,
        manifestId: 'manifest:synthetic:1',
        supportedEvents: []
      }
    ]
  };
}

function expandedEvidence(): ExpandedMonitoringEvidence[] {
  return expandedMonitorTypes.map((type) => ({
    assetId: 'asset:synthetic',
    blockNumber: '100',
    evidenceEventId: null,
    evidenceId: `evidence:${type}:synthetic`,
    expectedHash: 'a'.repeat(64),
    manifestId: 'manifest:synthetic:1',
    networkId: cursor.networkId,
    observedAt: '2026-07-15T11:59:59.000Z',
    observedHash: type === 'pause' ? 'b'.repeat(64) : 'a'.repeat(64),
    type
  }));
}

function abortableWait(): ObservationLoopWait {
  return (_delayMs, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
}

function options(enabled = true) {
  const order: string[] = [];
  const observationRepository = {
    commitBatch: vi.fn((batch: CommitObservationBatch) =>
      Promise.resolve(batch.cursor)
    ),
    findCursor: vi.fn(() => Promise.resolve(cursor))
  };
  const qualificationRepository = {
    store: vi.fn((snapshot: ObservationQualificationSnapshot) => {
      order.push('qualification');
      return Promise.resolve({ snapshot, status: 'stored' as const });
    })
  };
  const evidenceSource = {
    read: vi.fn(() => {
      order.push('evidence');
      return Promise.resolve(expandedEvidence());
    })
  };
  const alertRepository = {
    store: vi.fn((alert: OperationalAlert) => {
      order.push('alert');
      return Promise.resolve({ alert, status: 'inserted' as const });
    })
  };
  const receiptRepository = {
    listFinalizedCandidates: vi.fn(() => {
      order.push('receipts');
      return Promise.resolve([]);
    }),
    upsert: vi.fn(() => Promise.resolve())
  };
  return {
    alertRepository,
    clock: () => now,
    enabled,
    evidenceSource,
    expandedStaleAfterMs: 300_000,
    maximumBackoffMs: 60_000,
    maximumBlocks: 100n,
    observationRepository,
    order,
    pollIntervalMs: 30_000,
    preflight: vi.fn(() => Promise.resolve()),
    primary: provider('primary'),
    qualificationRepository,
    receiptDecoder: {
      decode: vi.fn(() => Promise.reject(new Error('no receipt candidates')))
    },
    receiptLimit: 25,
    receiptRepository,
    registry: registry(),
    requiredConfirmations: 2n,
    retryBackoffMs: 1_000,
    secondary: provider('secondary'),
    staleAfterMs: 5_000,
    wait: abortableWait()
  };
}

describe('observation worker composition', () => {
  it('runs the qualified monitoring and receipt pipeline in order', async () => {
    const input = options();
    const runtime = createObservationWorkerComposition(input);

    await runtime.start();
    await vi.waitFor(() =>
      expect(
        input.receiptRepository.listFinalizedCandidates
      ).toHaveBeenCalledOnce()
    );

    expect(input.preflight).toHaveBeenCalledOnce();
    expect(input.observationRepository.findCursor).toHaveBeenCalledTimes(2);
    expect(input.qualificationRepository.store).toHaveBeenCalledWith(
      expect.objectContaining({
        assets: [expect.objectContaining({ state: 'matched' })],
        cycleStatus: 'caught_up'
      })
    );
    expect(input.alertRepository.store).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'critical', type: 'pause' })
    );
    expect(input.order).toEqual([
      'qualification',
      'evidence',
      'alert',
      'receipts'
    ]);
    expect(runtime.health()).toMatchObject({
      enabled: true,
      failureCount: 0,
      phase: 'running'
    });

    await runtime.stop();
    expect(runtime.health().phase).toBe('stopped');
  });

  it('keeps a disabled composition side-effect free', async () => {
    const input = options(false);
    const runtime = createObservationWorkerComposition(input);

    await runtime.start();

    expect(runtime.health()).toMatchObject({
      enabled: false,
      phase: 'disabled'
    });
    expect(input.preflight).not.toHaveBeenCalled();
    expect(input.observationRepository.findCursor).not.toHaveBeenCalled();
    expect(input.primary.readHead).not.toHaveBeenCalled();
    expect(input.evidenceSource.read).not.toHaveBeenCalled();
    expect(
      input.receiptRepository.listFinalizedCandidates
    ).not.toHaveBeenCalled();
  });

  it('rejects invalid loop bounds during composition', () => {
    expect(() =>
      createObservationWorkerComposition({ ...options(), retryBackoffMs: 0 })
    ).toThrow('Observation loop delays are invalid.');
  });
});
