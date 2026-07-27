import {
  expandedMonitorTypes,
  type ExpandedMonitoringEvidence,
  type ExpandedMonitorType
} from '@project-dino/contracts';
import { describe, expect, it } from 'vitest';
import { deriveExpandedMonitoringSignals } from './expanded-monitoring.js';

const now = new Date('2026-07-15T12:00:00.000Z');
const expectedHash = 'a'.repeat(64);

function evidence(
  type: ExpandedMonitorType,
  overrides: Partial<ExpandedMonitoringEvidence> = {}
): ExpandedMonitoringEvidence {
  return {
    assetId: 'asset:synthetic',
    blockNumber: '100',
    evidenceEventId: null,
    evidenceId: `evidence:${type}:synthetic`,
    expectedHash,
    manifestId: 'manifest:synthetic:1',
    networkId: 'network:synthetic',
    observedAt: '2026-07-15T11:59:00.000Z',
    observedHash: expectedHash,
    type,
    ...overrides
  };
}

function input(items = expandedMonitorTypes.map((type) => evidence(type))) {
  return {
    assetIds: ['asset:synthetic'],
    evidence: items,
    networkId: 'network:synthetic',
    now,
    referenceBlock: '100',
    staleAfterMs: 300_000
  };
}

describe('expanded monitoring evidence derivation', () => {
  it('derives every healthy comparison in deterministic class order', () => {
    const signals = deriveExpandedMonitoringSignals(input());

    expect(
      signals.map(({ assetId, state, type }) => ({ assetId, state, type }))
    ).toEqual(
      expandedMonitorTypes.map((type) => ({
        assetId: 'asset:synthetic',
        state: type === 'source_conflict' ? 'consistent' : 'unchanged',
        type
      }))
    );
  });

  it('derives changed and conflicting evidence without raw values', () => {
    const signals = deriveExpandedMonitoringSignals(
      input(
        expandedMonitorTypes.map((type) =>
          evidence(type, { observedHash: 'b'.repeat(64) })
        )
      )
    );

    expect(signals.map(({ state, type }) => ({ state, type }))).toEqual(
      expandedMonitorTypes.map((type) => ({
        state: type === 'source_conflict' ? 'conflicting' : 'changed',
        type
      }))
    );
    expect(JSON.stringify(signals)).not.toContain(expectedHash);
  });

  it('marks missing and stale observations unavailable at a stable time', () => {
    const unavailable = deriveExpandedMonitoringSignals(
      input(
        expandedMonitorTypes.map((type, index) =>
          index === 0
            ? evidence(type, {
                blockNumber: null,
                observedAt: '2026-07-15T11:59:30.000Z',
                observedHash: null
              })
            : evidence(type, { observedAt: '2026-07-15T11:00:00.000Z' })
        )
      )
    );

    expect(unavailable[0]).toMatchObject({
      observedAt: '2026-07-15T11:59:30.000Z',
      state: 'unavailable'
    });
    expect(unavailable.slice(1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          observedAt: '2026-07-15T11:05:00.000Z',
          state: 'unavailable'
        })
      ])
    );
  });

  it('fails closed on incomplete, duplicated, and out-of-scope evidence', () => {
    const complete = expandedMonitorTypes.map((type) => evidence(type));
    expect(() =>
      deriveExpandedMonitoringSignals(input(complete.slice(1)))
    ).toThrow('Expanded monitoring evidence coverage is incomplete.');
    expect(() =>
      deriveExpandedMonitoringSignals(
        input([complete[0]!, complete[0]!, ...complete.slice(2)])
      )
    ).toThrow('Expanded monitoring evidence IDs must be unique.');
    expect(() =>
      deriveExpandedMonitoringSignals(
        input([
          evidence('role', { networkId: 'network:other' }),
          ...complete.slice(1)
        ])
      )
    ).toThrow('Expanded monitoring evidence scope is invalid.');
    expect(() =>
      deriveExpandedMonitoringSignals(
        input([evidence('role', { blockNumber: '101' }), ...complete.slice(1)])
      )
    ).toThrow('Expanded monitoring evidence exceeds the reference block.');
  });

  it('rejects future evidence and invalid runtime bounds', () => {
    const complete = expandedMonitorTypes.map((type) => evidence(type));
    expect(() =>
      deriveExpandedMonitoringSignals(
        input([
          evidence('role', { observedAt: '2026-07-15T12:01:00.000Z' }),
          ...complete.slice(1)
        ])
      )
    ).toThrow('Expanded monitoring evidence is future-dated.');
    expect(() =>
      deriveExpandedMonitoringSignals({ ...input(), staleAfterMs: 0 })
    ).toThrow('Expanded monitoring freshness window is invalid.');
  });
});
