import { describe, expect, it } from 'vitest';
import {
  evaluateMonitoringSignals,
  type MonitorType,
  type MonitoringSignal
} from './monitoring-evaluator.js';

const now = new Date('2026-07-14T12:00:00.000Z');

function signal(
  type: MonitorType,
  state: string,
  evidenceId = `evidence:${type}:${state}`
): MonitoringSignal {
  return {
    type,
    state,
    networkId: 'network:synthetic',
    assetId: type === 'provider' ? null : 'asset:synthetic',
    evidenceEventId: null,
    evidenceId,
    observedAt: '2026-07-14T11:00:00.000Z'
  };
}

const cases: Array<[MonitorType, string, 'warning' | 'critical']> = [
  ['provider', 'stale', 'warning'],
  ['provider', 'disputed', 'critical'],
  ['code', 'mismatched', 'critical'],
  ['role', 'changed', 'warning'],
  ['supply', 'changed', 'warning'],
  ['pause', 'changed', 'critical'],
  ['policy', 'changed', 'warning'],
  ['document', 'changed', 'warning'],
  ['source_conflict', 'conflicting', 'warning']
];

describe('monitoring evaluator', () => {
  it.each(cases)('maps %s %s to %s severity', (type, state, severity) => {
    expect(evaluateMonitoringSignals([signal(type, state)], now)).toMatchObject(
      [{ type, severity, status: 'open' }]
    );
  });

  it('emits no alerts for normal evidence', () => {
    const normal = [
      signal('provider', 'agreed'),
      signal('code', 'matched'),
      signal('role', 'unchanged'),
      signal('supply', 'unchanged'),
      signal('pause', 'unchanged'),
      signal('policy', 'unchanged'),
      signal('document', 'unchanged'),
      signal('source_conflict', 'consistent')
    ];
    expect(evaluateMonitoringSignals(normal, now)).toEqual([]);
  });

  it('is stable, idempotent, and ordered by severity', () => {
    const warning = signal('role', 'changed');
    const critical = signal('code', 'mismatched');
    const first = evaluateMonitoringSignals(
      [warning, critical, { ...warning }],
      now
    );
    const second = evaluateMonitoringSignals([critical, warning], now);
    expect(first).toEqual(second);
    expect(first.map((alert) => alert.severity)).toEqual([
      'critical',
      'warning'
    ]);
  });

  it('rejects conflicting duplicates and malformed evidence', () => {
    const first = signal('role', 'changed', 'evidence:duplicate');
    expect(() =>
      evaluateMonitoringSignals([first, { ...first, state: 'unchanged' }], now)
    ).toThrow('Conflicting duplicate monitoring evidence.');
    expect(() =>
      evaluateMonitoringSignals(
        [
          {
            ...signal('code', 'mismatched'),
            observedAt: '2026-07-15T00:00:00.000Z'
          }
        ],
        now
      )
    ).toThrow('Monitor observation time is invalid.');
    expect(() =>
      evaluateMonitoringSignals(
        [{ ...signal('role', 'changed'), assetId: null }],
        now
      )
    ).toThrow('Asset monitor requires an asset ID.');
  });
});
