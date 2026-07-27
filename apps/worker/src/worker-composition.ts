import type { OperationalAlert } from '@project-dino/contracts';
import type {
  AlertPersistenceResult,
  ObservationCursor
} from '@project-dino/database';
import type { ObservationLoopWait } from './observation-loop.js';
import { createObservationLoop } from './observation-loop.js';
import {
  runObservationCycle,
  type ObservationCycleProviderPort,
  type ObservationCycleRepositoryPort
} from './observation-cycle.js';
import { createObservationPipelineRunner } from './observation-pipeline.js';
import type { ObservationRegistryPort } from './observation-registry.js';
import {
  persistCycleMonitoring,
  type ExpandedMonitoringEvidenceSourcePort
} from './monitoring-runtime.js';
import {
  persistCycleQualification,
  type QualificationPersistencePort
} from './qualification-runtime.js';
import type { ReceiptDeltaDecoderPort } from './receipt-projection.js';
import {
  projectFinalizedReceipts,
  type FinalizedReceiptRepositoryPort
} from './receipt-runtime.js';
import {
  createObservationWorkerRuntime,
  type ObservationWorkerRuntime
} from './worker-runtime.js';

export interface ObservationWorkerCompositionOptions {
  alertRepository: {
    store(alert: OperationalAlert): Promise<AlertPersistenceResult>;
  };
  clock?: () => Date;
  enabled: boolean;
  evidenceSource: ExpandedMonitoringEvidenceSourcePort;
  expandedStaleAfterMs: number;
  maximumBackoffMs: number;
  maximumBlocks: bigint;
  observationRepository: ObservationCycleRepositoryPort;
  pollIntervalMs: number;
  preflight(): Promise<void>;
  primary: ObservationCycleProviderPort;
  qualificationRepository: QualificationPersistencePort;
  receiptDecoder: ReceiptDeltaDecoderPort;
  receiptLimit: number;
  receiptRepository: FinalizedReceiptRepositoryPort;
  registry: ObservationRegistryPort;
  requiredConfirmations: bigint;
  retryBackoffMs: number;
  secondary: ObservationCycleProviderPort;
  staleAfterMs: number;
  wait?: ObservationLoopWait;
}

export function createObservationWorkerComposition(
  options: ObservationWorkerCompositionOptions
): ObservationWorkerRuntime {
  const clock = options.clock ?? (() => new Date());
  const assetIds = Object.freeze(
    options.registry.targets.map((target) => target.assetId)
  );
  const runCycle = createObservationPipelineRunner({
    clock,
    persistMonitoring: (cycle, observedAt) =>
      persistCycleMonitoring({
        assetIds,
        cycle,
        evidenceSource: options.evidenceSource,
        expandedStaleAfterMs: options.expandedStaleAfterMs,
        observedAt,
        repository: options.alertRepository
      }),
    persistQualification: (cycle, observedAt) =>
      persistCycleQualification({
        cycle,
        observedAt,
        repository: options.qualificationRepository
      }),
    projectReceipts: () =>
      projectFinalizedReceipts({
        decoder: options.receiptDecoder,
        limit: options.receiptLimit,
        networkId: options.registry.networkId,
        repository: options.receiptRepository
      }),
    runCycle: () =>
      runObservationCycle({
        maximumBlocks: options.maximumBlocks,
        now: clock(),
        primary: options.primary,
        registry: options.registry,
        repository: options.observationRepository,
        requiredConfirmations: options.requiredConfirmations,
        secondary: options.secondary,
        staleAfterMs: options.staleAfterMs
      })
  });
  const loop = createObservationLoop({
    clock,
    maximumBackoffMs: options.maximumBackoffMs,
    pollIntervalMs: options.pollIntervalMs,
    retryBackoffMs: options.retryBackoffMs,
    runCycle,
    ...(options.wait ? { wait: options.wait } : {})
  });

  return createObservationWorkerRuntime({
    enabled: options.enabled,
    findCursor: (networkId: string): Promise<ObservationCursor | null> =>
      options.observationRepository.findCursor(networkId),
    loop,
    preflight: () => options.preflight(),
    registry: options.registry
  });
}
