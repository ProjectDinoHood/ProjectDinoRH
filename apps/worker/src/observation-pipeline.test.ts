import type { ObservationCursor } from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type { ObservationCycleResult } from './observation-cycle.js';
import {
  createObservationPipelineRunner,
  runObservationPipeline
} from './observation-pipeline.js';

const observedAt = new Date('2026-07-15T00:00:00.000Z');

function cursor(): ObservationCursor {
  return {
    networkId: 'network:synthetic',
    nextBlock: '101',
    anchorBlock: '100',
    anchorHash: `0x${'1'.repeat(64)}`,
    updatedAt: observedAt.toISOString()
  };
}

function cycle(
  status: ObservationCycleResult['status'] = 'processed'
): ObservationCycleResult {
  return {
    cursor: cursor(),
    monitoringSignals: [],
    processedBlocks: status === 'processed' ? 1n : 0n,
    status
  };
}

function dependencies(result: ObservationCycleResult = cycle()) {
  return {
    clock: vi.fn(() => observedAt),
    persistMonitoring: vi.fn(() =>
      Promise.resolve({ alerts: [], inserted: 0, unchanged: 0 })
    ),
    persistQualification: vi.fn(() =>
      Promise.resolve({ status: 'stored' as const })
    ),
    projectReceipts: vi.fn(() => Promise.resolve({ projected: 1 })),
    runCycle: vi.fn(() => Promise.resolve(result))
  };
}

describe('observation pipeline', () => {
  it.each(['processed', 'caught_up'] as const)(
    'persists monitoring then publishes receipts after %s',
    async (status) => {
      const input = dependencies(cycle(status));
      const order: string[] = [];
      input.persistMonitoring.mockImplementation(() => {
        order.push('monitoring');
        return Promise.resolve({ alerts: [], inserted: 0, unchanged: 0 });
      });
      input.persistQualification.mockImplementation(() => {
        order.push('qualification');
        return Promise.resolve({ status: 'stored' });
      });
      input.projectReceipts.mockImplementation(() => {
        order.push('receipts');
        return Promise.resolve({ projected: 1 });
      });

      await expect(runObservationPipeline(input)).resolves.toMatchObject({
        cycle: { status },
        receipts: { projected: 1 }
      });
      expect(order).toEqual(['qualification', 'monitoring', 'receipts']);
      expect(input.persistMonitoring).toHaveBeenCalledWith(
        expect.objectContaining({ status }),
        observedAt
      );
    }
  );

  it.each(['stale', 'disputed', 'unavailable', 'unqualified'] as const)(
    'persists monitoring without publishing receipts after %s',
    async (status) => {
      const input = dependencies(cycle(status));

      await expect(runObservationPipeline(input)).resolves.toMatchObject({
        cycle: { status },
        receipts: null
      });
      expect(input.persistMonitoring).toHaveBeenCalledOnce();
      expect(input.projectReceipts).not.toHaveBeenCalled();
    }
  );

  it('propagates post-cycle failures for loop backoff', async () => {
    const qualificationFailure = dependencies();
    qualificationFailure.persistQualification.mockRejectedValue(
      new Error('qualification failed')
    );
    await expect(runObservationPipeline(qualificationFailure)).rejects.toThrow(
      'qualification failed'
    );
    expect(qualificationFailure.persistMonitoring).not.toHaveBeenCalled();

    const monitoringFailure = dependencies();
    monitoringFailure.persistMonitoring.mockRejectedValue(
      new Error('monitoring failed')
    );
    await expect(runObservationPipeline(monitoringFailure)).rejects.toThrow(
      'monitoring failed'
    );
    expect(monitoringFailure.projectReceipts).not.toHaveBeenCalled();

    const receiptFailure = dependencies();
    receiptFailure.projectReceipts.mockRejectedValue(
      new Error('receipts failed')
    );
    await expect(runObservationPipeline(receiptFailure)).rejects.toThrow(
      'receipts failed'
    );
  });

  it('provides a loop-compatible runner and rejects an invalid clock', async () => {
    const input = dependencies(cycle('caught_up'));
    await expect(createObservationPipelineRunner(input)()).resolves.toEqual(
      cycle('caught_up')
    );

    const invalidClock = dependencies();
    invalidClock.clock.mockReturnValue(new Date(Number.NaN));
    await expect(runObservationPipeline(invalidClock)).rejects.toThrow(
      'Observation pipeline clock is invalid.'
    );
    expect(invalidClock.persistMonitoring).not.toHaveBeenCalled();
    expect(invalidClock.persistQualification).not.toHaveBeenCalled();
  });

  it('rejects invalid dependency results', async () => {
    const invalidCycle = dependencies();
    invalidCycle.runCycle.mockResolvedValue({
      ...cycle(),
      processedBlocks: -1n
    });
    await expect(runObservationPipeline(invalidCycle)).rejects.toThrow(
      'Observation pipeline cycle result is invalid.'
    );
    expect(invalidCycle.persistMonitoring).not.toHaveBeenCalled();
    expect(invalidCycle.persistQualification).not.toHaveBeenCalled();

    const invalidQualification = dependencies();
    invalidQualification.persistQualification.mockResolvedValue({
      status: 'invalid' as never
    });
    await expect(runObservationPipeline(invalidQualification)).rejects.toThrow(
      'Observation pipeline qualification result is invalid.'
    );
    expect(invalidQualification.persistMonitoring).not.toHaveBeenCalled();

    const invalidMonitoring = dependencies();
    invalidMonitoring.persistMonitoring.mockResolvedValue({
      alerts: [],
      inserted: 1,
      unchanged: 0
    });
    await expect(runObservationPipeline(invalidMonitoring)).rejects.toThrow(
      'Observation pipeline monitoring result is invalid.'
    );
    expect(invalidMonitoring.projectReceipts).not.toHaveBeenCalled();

    const invalidReceipts = dependencies();
    invalidReceipts.projectReceipts.mockResolvedValue({ projected: -1 });
    await expect(runObservationPipeline(invalidReceipts)).rejects.toThrow(
      'Observation pipeline receipt result is invalid.'
    );
  });
});
