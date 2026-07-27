import {
  observationQualificationSnapshotSchema,
  type ObservationQualificationSnapshot,
  type StoreQualificationResult
} from '@project-dino/database';
import type { ObservationCycleResult } from './observation-cycle.js';

export interface QualificationPersistencePort {
  store(
    snapshot: ObservationQualificationSnapshot
  ): Promise<StoreQualificationResult>;
}

export async function persistCycleQualification(input: {
  cycle: ObservationCycleResult;
  observedAt: Date;
  repository: QualificationPersistencePort;
}): Promise<StoreQualificationResult> {
  if (!Number.isFinite(input.observedAt.getTime())) {
    throw new Error('Qualification persistence time is invalid.');
  }

  const assets = input.cycle.monitoringSignals
    .filter((signal) => signal.type === 'code')
    .map((signal) => {
      if (
        signal.assetId === null ||
        signal.manifestId === undefined ||
        signal.blockNumber === undefined ||
        signal.networkId !== input.cycle.cursor.networkId
      ) {
        throw new Error('Code qualification evidence is incomplete.');
      }
      return {
        assetId: signal.assetId,
        manifestId: signal.manifestId,
        blockNumber: signal.blockNumber,
        state: signal.state,
        evidenceId: signal.evidenceId
      };
    });

  const snapshot = observationQualificationSnapshotSchema.parse({
    networkId: input.cycle.cursor.networkId,
    cycleStatus: input.cycle.status,
    latestObservedBlock: input.cycle.cursor.anchorBlock,
    checkedAt: input.observedAt.toISOString(),
    assets
  });
  return input.repository.store(snapshot);
}
