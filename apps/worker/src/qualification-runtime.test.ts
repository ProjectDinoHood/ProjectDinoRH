import type { ObservationCursor } from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type { ObservationCycleResult } from './observation-cycle.js';
import { persistCycleQualification } from './qualification-runtime.js';

const observedAt = new Date('2026-07-15T00:00:00.000Z');
const cursor: ObservationCursor = {
  networkId: 'network:synthetic',
  nextBlock: '101',
  anchorBlock: '100',
  anchorHash: `0x${'1'.repeat(64)}`,
  updatedAt: observedAt.toISOString()
};

function cycle(
  status: ObservationCycleResult['status'] = 'processed'
): ObservationCycleResult {
  return {
    cursor,
    monitoringSignals: [
      {
        assetId: 'asset:synthetic',
        blockNumber: '104',
        evidenceEventId: null,
        evidenceId: 'evidence:code:synthetic',
        manifestId: 'manifest:synthetic:1',
        networkId: cursor.networkId,
        observedAt: observedAt.toISOString(),
        state: status === 'unqualified' ? 'mismatched' : 'matched',
        type: 'code'
      }
    ],
    processedBlocks: status === 'processed' ? 1n : 0n,
    status
  };
}

describe('qualification persistence runtime', () => {
  it('stores manifest-bound code and network state', async () => {
    const store = vi.fn(() => Promise.resolve({ status: 'stored' as const }));

    await expect(
      persistCycleQualification({
        cycle: cycle(),
        observedAt,
        repository: { store }
      })
    ).resolves.toEqual({ status: 'stored' });
    expect(store).toHaveBeenCalledWith({
      networkId: cursor.networkId,
      cycleStatus: 'processed',
      latestObservedBlock: '100',
      checkedAt: observedAt.toISOString(),
      assets: [
        {
          assetId: 'asset:synthetic',
          manifestId: 'manifest:synthetic:1',
          blockNumber: '104',
          state: 'matched',
          evidenceId: 'evidence:code:synthetic'
        }
      ]
    });
  });

  it('stores provider failure without replaying stale asset evidence', async () => {
    const store = vi.fn(() => Promise.resolve({ status: 'stored' as const }));
    const unavailable = { ...cycle('unavailable'), monitoringSignals: [] };

    await persistCycleQualification({
      cycle: unavailable,
      observedAt,
      repository: { store }
    });

    expect(store).toHaveBeenCalledWith(
      expect.objectContaining({ cycleStatus: 'unavailable', assets: [] })
    );
  });

  it('rejects incomplete evidence and invalid time before persistence', async () => {
    const store = vi.fn();
    const completeSignal = cycle().monitoringSignals[0]!;
    const incompleteSignal = { ...completeSignal };
    delete incompleteSignal.manifestId;
    const incomplete = {
      ...cycle(),
      monitoringSignals: [incompleteSignal]
    };

    await expect(
      persistCycleQualification({
        cycle: incomplete,
        observedAt,
        repository: { store }
      })
    ).rejects.toThrow('Code qualification evidence is incomplete.');
    await expect(
      persistCycleQualification({
        cycle: cycle(),
        observedAt: new Date(Number.NaN),
        repository: { store }
      })
    ).rejects.toThrow('Qualification persistence time is invalid.');
    expect(store).not.toHaveBeenCalled();
  });
});
