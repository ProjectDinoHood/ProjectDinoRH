import { operationalAlertSchema } from '@project-dino/contracts';
import {
  observationCursorSchema,
  type StoreQualificationResult
} from '@project-dino/database';
import type { ObservationCycleResult } from './observation-cycle.js';
import type { ObservationCycleRunner } from './observation-loop.js';
import type { PersistCycleMonitoringResult } from './monitoring-runtime.js';
import type { MonitoringSignal } from './monitoring-evaluator.js';
import type { ProjectFinalizedReceiptsResult } from './receipt-runtime.js';

export interface ObservationPipelineDependencies {
  clock?: () => Date;
  persistQualification(
    cycle: ObservationCycleResult,
    observedAt: Date
  ): Promise<StoreQualificationResult>;
  persistMonitoring(
    cycle: ObservationCycleResult,
    observedAt: Date
  ): Promise<PersistCycleMonitoringResult>;
  projectReceipts(): Promise<ProjectFinalizedReceiptsResult>;
  runCycle(): Promise<ObservationCycleResult>;
}

export interface ObservationPipelineResult {
  cycle: ObservationCycleResult;
  monitoring: PersistCycleMonitoringResult;
  qualification: StoreQualificationResult;
  receipts: ProjectFinalizedReceiptsResult | null;
}

function canPublishReceipts(cycle: ObservationCycleResult): boolean {
  return cycle.status === 'processed' || cycle.status === 'caught_up';
}

function pipelineTime(clock: () => Date): Date {
  const observedAt = clock();
  if (!(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) {
    throw new Error('Observation pipeline clock is invalid.');
  }
  return observedAt;
}

function validateCycle(cycle: ObservationCycleResult): ObservationCycleResult {
  const statuses = new Set([
    'caught_up',
    'disputed',
    'processed',
    'stale',
    'unavailable',
    'unqualified'
  ]);
  if (
    !statuses.has(cycle.status) ||
    typeof cycle.processedBlocks !== 'bigint' ||
    cycle.processedBlocks < 0n ||
    !Array.isArray(cycle.monitoringSignals)
  ) {
    throw new Error('Observation pipeline cycle result is invalid.');
  }
  return Object.freeze({
    cursor: Object.freeze(observationCursorSchema.parse(cycle.cursor)),
    monitoringSignals: Object.freeze(
      cycle.monitoringSignals.map((signal: MonitoringSignal) =>
        Object.freeze({ ...signal })
      )
    ),
    processedBlocks: cycle.processedBlocks,
    status: cycle.status
  });
}

function validateMonitoring(
  monitoring: PersistCycleMonitoringResult
): PersistCycleMonitoringResult {
  if (
    !Number.isSafeInteger(monitoring.inserted) ||
    monitoring.inserted < 0 ||
    !Number.isSafeInteger(monitoring.unchanged) ||
    monitoring.unchanged < 0 ||
    monitoring.inserted + monitoring.unchanged !== monitoring.alerts.length
  ) {
    throw new Error('Observation pipeline monitoring result is invalid.');
  }
  return Object.freeze({
    alerts: Object.freeze(
      monitoring.alerts.map((alert) =>
        Object.freeze(operationalAlertSchema.parse(alert))
      )
    ),
    inserted: monitoring.inserted,
    unchanged: monitoring.unchanged
  });
}

function validateReceipts(
  receipts: ProjectFinalizedReceiptsResult
): ProjectFinalizedReceiptsResult {
  if (!Number.isSafeInteger(receipts.projected) || receipts.projected < 0) {
    throw new Error('Observation pipeline receipt result is invalid.');
  }
  return Object.freeze({ projected: receipts.projected });
}

export async function runObservationPipeline(
  dependencies: ObservationPipelineDependencies
): Promise<ObservationPipelineResult> {
  const cycle = validateCycle(await dependencies.runCycle());
  const observedAt = pipelineTime(dependencies.clock ?? (() => new Date()));
  const qualification = await dependencies.persistQualification(
    cycle,
    observedAt
  );
  if (!['stored', 'unchanged'].includes(qualification.status)) {
    throw new Error('Observation pipeline qualification result is invalid.');
  }
  const monitoring = validateMonitoring(
    await dependencies.persistMonitoring(cycle, observedAt)
  );
  const receipts = canPublishReceipts(cycle)
    ? validateReceipts(await dependencies.projectReceipts())
    : null;

  return Object.freeze({ cycle, monitoring, qualification, receipts });
}

export function createObservationPipelineRunner(
  dependencies: ObservationPipelineDependencies
): ObservationCycleRunner {
  return async () => (await runObservationPipeline(dependencies)).cycle;
}
