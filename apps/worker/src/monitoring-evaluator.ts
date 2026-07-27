import { createHash } from 'node:crypto';
import {
  monitorTypes,
  operationalAlertSchema,
  type AlertSeverity,
  type MonitorType,
  type OperationalAlert
} from '@project-dino/contracts';

export { monitorTypes } from '@project-dino/contracts';
export type {
  AlertSeverity,
  MonitorType,
  OperationalAlert as AlertDraft
} from '@project-dino/contracts';

export interface MonitoringSignal {
  assetId: string | null;
  blockNumber?: string;
  evidenceEventId: string | null;
  evidenceId: string;
  manifestId?: string;
  networkId: string;
  observedAt: string;
  state: string;
  type: MonitorType;
}

const identifierPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/;

const severityByState: Record<
  MonitorType,
  Record<string, AlertSeverity | null>
> = {
  provider: {
    agreed: null,
    stale: 'warning',
    disputed: 'critical',
    unavailable: 'warning'
  },
  code: { matched: null, mismatched: 'critical', unavailable: 'warning' },
  role: { unchanged: null, changed: 'warning', unavailable: 'warning' },
  supply: { unchanged: null, changed: 'warning', unavailable: 'warning' },
  pause: { unchanged: null, changed: 'critical', unavailable: 'warning' },
  policy: { unchanged: null, changed: 'warning', unavailable: 'warning' },
  document: { unchanged: null, changed: 'warning', unavailable: 'warning' },
  source_conflict: {
    consistent: null,
    conflicting: 'warning',
    unavailable: 'warning'
  }
};

function validateIdentifier(value: string | null, description: string): void {
  if (value !== null && !identifierPattern.test(value)) {
    throw new Error(`${description} is invalid.`);
  }
}

function canonicalSignal(signal: MonitoringSignal): string {
  return [
    signal.type,
    signal.state,
    signal.networkId,
    signal.assetId ?? '',
    signal.manifestId ?? '',
    signal.blockNumber ?? '',
    signal.evidenceEventId ?? '',
    signal.evidenceId,
    signal.observedAt
  ].join('|');
}

function validateSignal(signal: MonitoringSignal, now: Date): void {
  if (!monitorTypes.includes(signal.type)) {
    throw new Error('Monitor type is invalid.');
  }
  validateIdentifier(signal.networkId, 'Monitor network ID');
  validateIdentifier(signal.assetId, 'Monitor asset ID');
  validateIdentifier(signal.evidenceEventId, 'Monitor evidence event ID');
  validateIdentifier(signal.evidenceId, 'Monitor evidence ID');
  if (signal.type !== 'provider' && signal.assetId === null) {
    throw new Error('Asset monitor requires an asset ID.');
  }
  if (!Object.hasOwn(severityByState[signal.type], signal.state)) {
    throw new Error('Monitor state is invalid for its type.');
  }
  const observedAt = Date.parse(signal.observedAt);
  if (
    !Number.isFinite(observedAt) ||
    !Number.isFinite(now.getTime()) ||
    observedAt > now.getTime()
  ) {
    throw new Error('Monitor observation time is invalid.');
  }
}

function alertId(signal: MonitoringSignal): string {
  const digest = createHash('sha256')
    .update(canonicalSignal(signal), 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `alert:${signal.type}:${digest}`;
}

export function evaluateMonitoringSignals(
  signals: readonly MonitoringSignal[],
  now: Date
): OperationalAlert[] {
  const unique = new Map<string, MonitoringSignal>();
  for (const signal of signals) {
    validateSignal(signal, now);
    const existing = unique.get(signal.evidenceId);
    if (existing && canonicalSignal(existing) !== canonicalSignal(signal)) {
      throw new Error('Conflicting duplicate monitoring evidence.');
    }
    unique.set(signal.evidenceId, signal);
  }

  const alerts: OperationalAlert[] = [];
  for (const signal of unique.values()) {
    const severity = severityByState[signal.type][signal.state];
    if (!severity) {
      continue;
    }
    alerts.push(
      operationalAlertSchema.parse({
        id: alertId(signal),
        networkId: signal.networkId,
        assetId: signal.assetId,
        type: signal.type,
        severity,
        status: 'open',
        evidenceEventId: signal.evidenceEventId,
        openedAt: signal.observedAt
      })
    );
  }

  const severityOrder: Record<AlertSeverity, number> = {
    critical: 0,
    warning: 1
  };
  return alerts.sort(
    (left, right) =>
      severityOrder[left.severity] - severityOrder[right.severity] ||
      left.type.localeCompare(right.type) ||
      left.id.localeCompare(right.id)
  );
}
