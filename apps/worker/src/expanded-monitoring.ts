import {
  expandedMonitoringEvidenceSchema,
  expandedMonitorTypes,
  publicIdentifierSchema,
  unsignedIntegerStringSchema,
  type ExpandedMonitoringEvidence,
  type ExpandedMonitorType
} from '@project-dino/contracts';
import type { MonitoringSignal } from './monitoring-evaluator.js';

const maximumAssets = 100;
const maximumStaleAfterMs = 31 * 24 * 60 * 60 * 1_000;

export interface DeriveExpandedMonitoringSignalsInput {
  assetIds: readonly string[];
  evidence: readonly ExpandedMonitoringEvidence[];
  networkId: string;
  now: Date;
  referenceBlock: string;
  staleAfterMs: number;
}

function normalState(type: ExpandedMonitorType): string {
  return type === 'source_conflict' ? 'consistent' : 'unchanged';
}

function alertState(type: ExpandedMonitorType): string {
  return type === 'source_conflict' ? 'conflicting' : 'changed';
}

function comparisonKey(assetId: string, type: ExpandedMonitorType): string {
  return `${assetId}|${type}`;
}

function signalTime(
  evidence: ExpandedMonitoringEvidence,
  now: Date,
  staleAfterMs: number
): { observedAt: string; stale: boolean } {
  const evidenceTime = Date.parse(evidence.observedAt);
  if (evidenceTime > now.getTime()) {
    throw new Error('Expanded monitoring evidence is future-dated.');
  }
  const stale = now.getTime() - evidenceTime > staleAfterMs;
  return {
    observedAt: stale
      ? new Date(evidenceTime + staleAfterMs).toISOString()
      : evidence.observedAt,
    stale
  };
}

export function deriveExpandedMonitoringSignals(
  input: DeriveExpandedMonitoringSignalsInput
): readonly MonitoringSignal[] {
  if (!Number.isFinite(input.now.getTime())) {
    throw new Error('Expanded monitoring time is invalid.');
  }
  if (
    !Number.isSafeInteger(input.staleAfterMs) ||
    input.staleAfterMs < 1 ||
    input.staleAfterMs > maximumStaleAfterMs
  ) {
    throw new Error('Expanded monitoring freshness window is invalid.');
  }
  const networkId = publicIdentifierSchema.parse(input.networkId);
  const referenceBlock = unsignedIntegerStringSchema.parse(
    input.referenceBlock
  );
  if (input.assetIds.length < 1 || input.assetIds.length > maximumAssets) {
    throw new Error('Expanded monitoring asset count is invalid.');
  }

  const assetIds = input.assetIds.map((assetId) =>
    publicIdentifierSchema.parse(assetId)
  );
  const assetSet = new Set(assetIds);
  if (assetSet.size !== assetIds.length) {
    throw new Error('Expanded monitoring assets must be unique.');
  }
  if (input.evidence.length !== assetIds.length * expandedMonitorTypes.length) {
    throw new Error('Expanded monitoring evidence coverage is incomplete.');
  }

  const evidenceIds = new Set<string>();
  const comparisons = new Map<string, ExpandedMonitoringEvidence>();
  for (const item of input.evidence) {
    const evidence = expandedMonitoringEvidenceSchema.parse(item);
    if (evidence.networkId !== networkId || !assetSet.has(evidence.assetId)) {
      throw new Error('Expanded monitoring evidence scope is invalid.');
    }
    if (
      evidence.blockNumber !== null &&
      BigInt(evidence.blockNumber) > BigInt(referenceBlock)
    ) {
      throw new Error(
        'Expanded monitoring evidence exceeds the reference block.'
      );
    }
    if (evidenceIds.has(evidence.evidenceId)) {
      throw new Error('Expanded monitoring evidence IDs must be unique.');
    }
    evidenceIds.add(evidence.evidenceId);
    const key = comparisonKey(evidence.assetId, evidence.type);
    if (comparisons.has(key)) {
      throw new Error(
        'Expanded monitoring evidence contains a duplicate class.'
      );
    }
    comparisons.set(key, evidence);
  }

  const signals: MonitoringSignal[] = [];
  for (const assetId of [...assetIds].sort()) {
    for (const type of expandedMonitorTypes) {
      const evidence = comparisons.get(comparisonKey(assetId, type));
      if (!evidence) {
        throw new Error('Expanded monitoring evidence coverage is incomplete.');
      }
      const timing = signalTime(evidence, input.now, input.staleAfterMs);
      const unavailable = timing.stale || evidence.observedHash === null;
      const signal: MonitoringSignal = {
        assetId,
        evidenceEventId: evidence.evidenceEventId,
        evidenceId: evidence.evidenceId,
        manifestId: evidence.manifestId,
        networkId,
        observedAt: timing.observedAt,
        state: unavailable
          ? 'unavailable'
          : evidence.observedHash === evidence.expectedHash
            ? normalState(type)
            : alertState(type),
        type
      };
      if (evidence.blockNumber !== null) {
        signal.blockNumber = evidence.blockNumber;
      }
      signals.push(Object.freeze(signal));
    }
  }
  return Object.freeze(signals);
}
