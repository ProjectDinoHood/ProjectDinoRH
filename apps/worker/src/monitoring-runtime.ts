import { createHash } from 'node:crypto';
import type {
  ExpandedMonitoringEvidence,
  OperationalAlert
} from '@project-dino/contracts';
import type { AlertPersistenceResult } from '@project-dino/database';
import { deriveExpandedMonitoringSignals } from './expanded-monitoring.js';
import type { ObservationCycleResult } from './observation-cycle.js';
import {
  evaluateMonitoringSignals,
  type MonitoringSignal
} from './monitoring-evaluator.js';

export interface MonitoringAlertRepositoryPort {
  store(alert: OperationalAlert): Promise<AlertPersistenceResult>;
}

export interface ExpandedMonitoringEvidenceSourcePort {
  read(input: {
    assetIds: readonly string[];
    networkId: string;
    observedAt: string;
    referenceBlock: string;
  }): Promise<readonly ExpandedMonitoringEvidence[]>;
}

export interface PersistCycleMonitoringInput {
  assetIds: readonly string[];
  cycle: ObservationCycleResult;
  evidenceSource: ExpandedMonitoringEvidenceSourcePort;
  expandedStaleAfterMs: number;
  observedAt: Date;
  repository: MonitoringAlertRepositoryPort;
}

export interface PersistCycleMonitoringResult {
  alerts: readonly OperationalAlert[];
  inserted: number;
  unchanged: number;
}

function providerState(cycle: ObservationCycleResult): string {
  return ['stale', 'disputed', 'unavailable'].includes(cycle.status)
    ? cycle.status
    : 'agreed';
}

function providerSignal(
  cycle: ObservationCycleResult,
  observedAt: string
): MonitoringSignal {
  const digest = createHash('sha256')
    .update(
      [cycle.cursor.networkId, cycle.cursor.nextBlock, observedAt].join('|'),
      'utf8'
    )
    .digest('hex')
    .slice(0, 32);
  return {
    assetId: null,
    evidenceEventId: null,
    evidenceId: `evidence:provider:${digest}`,
    networkId: cycle.cursor.networkId,
    observedAt,
    state: providerState(cycle),
    type: 'provider'
  };
}

export async function persistCycleMonitoring(
  input: PersistCycleMonitoringInput
): Promise<PersistCycleMonitoringResult> {
  if (!Number.isFinite(input.observedAt.getTime())) {
    throw new Error('Monitoring persistence time is invalid.');
  }
  const referenceBlock = input.cycle.cursor.anchorBlock;
  if (referenceBlock === null) {
    throw new Error('Monitoring persistence requires a reference block.');
  }
  const observedAt = input.observedAt.toISOString();
  let expandedEvidence: readonly ExpandedMonitoringEvidence[];
  try {
    expandedEvidence = await input.evidenceSource.read(
      Object.freeze({
        assetIds: Object.freeze([...input.assetIds]),
        networkId: input.cycle.cursor.networkId,
        observedAt,
        referenceBlock
      })
    );
  } catch {
    throw new Error('Expanded monitoring evidence is unavailable.');
  }
  const expandedSignals = deriveExpandedMonitoringSignals({
    assetIds: input.assetIds,
    evidence: expandedEvidence,
    networkId: input.cycle.cursor.networkId,
    now: input.observedAt,
    referenceBlock,
    staleAfterMs: input.expandedStaleAfterMs
  });
  const alerts = evaluateMonitoringSignals(
    [
      providerSignal(input.cycle, observedAt),
      ...input.cycle.monitoringSignals,
      ...expandedSignals
    ],
    input.observedAt
  );
  let inserted = 0;
  let unchanged = 0;
  for (const alert of alerts) {
    const result = await input.repository.store(alert);
    if (result.status === 'inserted') {
      inserted += 1;
    } else {
      unchanged += 1;
    }
  }
  return { alerts: Object.freeze([...alerts]), inserted, unchanged };
}
