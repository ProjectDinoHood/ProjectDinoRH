import type { ObservationCursor } from '@project-dino/database';
import {
  expandedMonitorTypes,
  type ExpandedMonitoringEvidence,
  type OperationalAlert
} from '@project-dino/contracts';
import { describe, expect, it, vi } from 'vitest';
import type {
  ObservationCycleResult,
  ObservationCycleStatus
} from './observation-cycle.js';
import { persistCycleMonitoring } from './monitoring-runtime.js';

const observedAt = new Date('2026-07-14T12:00:00.000Z');
const cursor: ObservationCursor = {
  networkId: 'network:synthetic',
  nextBlock: '101',
  anchorBlock: '100',
  anchorHash: `0x${'a'.repeat(64)}`,
  updatedAt: observedAt.toISOString()
};

function cycle(
  status: ObservationCycleStatus,
  monitoringSignals: ObservationCycleResult['monitoringSignals'] = []
): ObservationCycleResult {
  return { cursor, monitoringSignals, processedBlocks: 0n, status };
}

function codeSignal(state: 'matched' | 'mismatched' | 'unavailable') {
  return {
    assetId: 'asset:synthetic',
    evidenceEventId: null,
    evidenceId: 'evidence:code:synthetic',
    networkId: cursor.networkId,
    observedAt: observedAt.toISOString(),
    state,
    type: 'code' as const
  };
}

function expandedEvidence(
  observedHash: string | null = 'a'.repeat(64)
): ExpandedMonitoringEvidence[] {
  return expandedMonitorTypes.map((type) => ({
    assetId: 'asset:synthetic',
    blockNumber: observedHash === null ? null : '100',
    evidenceEventId: null,
    evidenceId: `evidence:${type}:synthetic`,
    expectedHash: 'a'.repeat(64),
    manifestId: 'manifest:synthetic:1',
    networkId: cursor.networkId,
    observedAt: '2026-07-14T11:59:00.000Z',
    observedHash,
    type
  }));
}

function runtimeInput(
  status: ObservationCycleStatus,
  monitoringSignals: ObservationCycleResult['monitoringSignals'] = []
) {
  return {
    assetIds: ['asset:synthetic'],
    cycle: cycle(status, monitoringSignals),
    evidenceSource: {
      read: vi.fn(() => Promise.resolve(expandedEvidence()))
    },
    expandedStaleAfterMs: 300_000,
    observedAt,
    repository: { store: vi.fn() }
  };
}

describe('monitoring persistence runtime', () => {
  it('stores no alert for an agreed cycle with matching code', async () => {
    const store = vi.fn();
    const input = runtimeInput('processed', [codeSignal('matched')]);
    input.repository.store = store;
    const result = await persistCycleMonitoring(input);

    expect(result).toEqual({ alerts: [], inserted: 0, unchanged: 0 });
    expect(store).not.toHaveBeenCalled();
    expect(input.evidenceSource.read).toHaveBeenCalledWith({
      assetIds: ['asset:synthetic'],
      networkId: cursor.networkId,
      observedAt: observedAt.toISOString(),
      referenceBlock: '100'
    });
  });

  it('stores a critical code-mismatch alert', async () => {
    const store = vi.fn((alert: OperationalAlert) =>
      Promise.resolve({ alert, status: 'inserted' as const })
    );
    const input = runtimeInput('unqualified', [codeSignal('mismatched')]);
    input.repository.store = store;
    const result = await persistCycleMonitoring(input);

    expect(result).toMatchObject({
      alerts: [
        {
          assetId: 'asset:synthetic',
          severity: 'critical',
          status: 'open',
          type: 'code'
        }
      ],
      inserted: 1,
      unchanged: 0
    });
    expect(store).toHaveBeenCalledOnce();
  });

  it.each([
    ['stale', 'warning'],
    ['disputed', 'critical'],
    ['unavailable', 'warning']
  ] as const)('stores a %s provider alert', async (status, severity) => {
    const store = vi.fn((alert: OperationalAlert) =>
      Promise.resolve({ alert, status: 'inserted' as const })
    );
    const input = runtimeInput(status);
    input.repository.store = store;
    const result = await persistCycleMonitoring(input);

    expect(result.alerts).toMatchObject([
      { assetId: null, severity, type: 'provider' }
    ]);
  });

  it('stores alerts for every changed expanded monitor class', async () => {
    const store = vi.fn((alert: OperationalAlert) =>
      Promise.resolve({ alert, status: 'inserted' as const })
    );
    const input = runtimeInput('processed');
    input.evidenceSource.read.mockResolvedValue(
      expandedEvidence('b'.repeat(64))
    );
    input.repository.store = store;

    const result = await persistCycleMonitoring(input);

    expect(result).toMatchObject({ inserted: 6, unchanged: 0 });
    expect(
      result.alerts.map(({ severity, type }) => ({ severity, type }))
    ).toEqual([
      { severity: 'critical', type: 'pause' },
      { severity: 'warning', type: 'document' },
      { severity: 'warning', type: 'policy' },
      { severity: 'warning', type: 'role' },
      { severity: 'warning', type: 'source_conflict' },
      { severity: 'warning', type: 'supply' }
    ]);
  });

  it('stores unavailable alerts for missing expanded observations', async () => {
    const store = vi.fn((alert: OperationalAlert) =>
      Promise.resolve({ alert, status: 'inserted' as const })
    );
    const input = runtimeInput('processed');
    input.evidenceSource.read.mockResolvedValue(expandedEvidence(null));
    input.repository.store = store;

    const result = await persistCycleMonitoring(input);

    expect(result).toMatchObject({ inserted: 6, unchanged: 0 });
    expect(result.alerts).toHaveLength(6);
    expect(
      result.alerts
        .map(({ severity, type }) => ({ severity, type }))
        .sort((left, right) => left.type.localeCompare(right.type))
    ).toEqual(
      expandedMonitorTypes
        .map((type) => ({ severity: 'warning', type }))
        .sort((left, right) => left.type.localeCompare(right.type))
    );
  });

  it('reports unchanged replay and propagates persistence conflicts', async () => {
    const unchanged = vi.fn((alert: OperationalAlert) =>
      Promise.resolve({ alert, status: 'unchanged' as const })
    );
    await expect(
      persistCycleMonitoring({
        ...runtimeInput('unqualified', [codeSignal('mismatched')]),
        repository: { store: unchanged }
      })
    ).resolves.toMatchObject({ inserted: 0, unchanged: 1 });

    const conflict = new Error(
      'Alert replay conflicts with persisted evidence.'
    );
    await expect(
      persistCycleMonitoring({
        ...runtimeInput('unqualified', [codeSignal('mismatched')]),
        repository: { store: () => Promise.reject(conflict) }
      })
    ).rejects.toBe(conflict);
  });

  it('rejects invalid runtime time', async () => {
    await expect(
      persistCycleMonitoring({
        ...runtimeInput('caught_up'),
        observedAt: new Date('invalid')
      })
    ).rejects.toThrow('Monitoring persistence time is invalid.');
  });

  it('redacts expanded evidence source failures', async () => {
    const input = runtimeInput('processed');
    input.evidenceSource.read.mockRejectedValue(
      new Error('https://provider.example.test?token=private')
    );

    await expect(persistCycleMonitoring(input)).rejects.toThrow(
      'Expanded monitoring evidence is unavailable.'
    );
    expect(input.repository.store).not.toHaveBeenCalled();
  });
});
