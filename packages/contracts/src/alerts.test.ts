import { describe, expect, it } from 'vitest';
import {
  expandedMonitoringEvidenceSchema,
  openAlertsResponseSchema,
  operationalAlertSchema
} from './alerts.js';

const alert = {
  id: 'alert:code:synthetic',
  networkId: 'network:synthetic',
  assetId: 'asset:synthetic',
  type: 'code' as const,
  severity: 'critical' as const,
  status: 'open' as const,
  evidenceEventId: 'event:synthetic',
  openedAt: '2026-07-14T11:00:00.000Z'
};

describe('operational alert contract', () => {
  it('preserves public alert provenance', () => {
    expect(operationalAlertSchema.parse(alert)).toEqual(alert);
  });

  it('allows network-level provider alerts', () => {
    expect(
      operationalAlertSchema.parse({
        ...alert,
        assetId: null,
        type: 'provider'
      })
    ).toMatchObject({ assetId: null, type: 'provider' });
  });

  it('rejects unsupported severity, status, and asset-free asset alerts', () => {
    expect(() =>
      operationalAlertSchema.parse({ ...alert, severity: 'info' })
    ).toThrow();
    expect(() =>
      operationalAlertSchema.parse({ ...alert, status: 'acknowledged' })
    ).toThrow();
    expect(() =>
      operationalAlertSchema.parse({ ...alert, assetId: null })
    ).toThrow('Asset alert requires an asset ID.');
  });

  it('bounds and timestamps public open-alert responses', () => {
    expect(
      openAlertsResponseSchema.parse({
        data: [alert],
        asOf: '2026-07-14T12:00:00.000Z'
      })
    ).toMatchObject({ data: [alert] });
    expect(() =>
      openAlertsResponseSchema.parse({
        data: Array.from({ length: 201 }, () => alert),
        asOf: '2026-07-14T12:00:00.000Z'
      })
    ).toThrow();
  });
});

describe('expanded monitoring evidence contract', () => {
  const evidence = {
    assetId: 'asset:synthetic',
    blockNumber: '100',
    evidenceEventId: 'event:synthetic',
    evidenceId: 'evidence:role:synthetic',
    expectedHash: 'a'.repeat(64),
    manifestId: 'manifest:synthetic:1',
    networkId: 'network:synthetic',
    observedAt: '2026-07-14T11:00:00.000Z',
    observedHash: 'a'.repeat(64),
    type: 'role' as const
  };

  it('accepts hash-only public comparison evidence', () => {
    expect(expandedMonitoringEvidenceSchema.parse(evidence)).toEqual(evidence);
    expect(
      expandedMonitoringEvidenceSchema.parse({
        ...evidence,
        blockNumber: null,
        evidenceEventId: null,
        observedHash: null
      })
    ).toMatchObject({ blockNumber: null, observedHash: null });
  });

  it('rejects raw fields and inconsistent availability provenance', () => {
    expect(() =>
      expandedMonitoringEvidenceSchema.parse({
        ...evidence,
        rawValue: 'admin:private'
      })
    ).toThrow();
    expect(() =>
      expandedMonitoringEvidenceSchema.parse({
        ...evidence,
        observedHash: null
      })
    ).toThrow('Unavailable monitoring evidence cannot claim a block.');
    expect(() =>
      expandedMonitoringEvidenceSchema.parse({
        ...evidence,
        blockNumber: null
      })
    ).toThrow('Observed monitoring evidence requires a block.');
  });
});
