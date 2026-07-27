import {
  passportEvidenceExportSchema,
  type AssetHistoryEvent,
  type AssetSummary,
  type OperationalAlert,
  type PassportEvidenceExport,
  type PublicDocument
} from '@project-dino/contracts';

const maximumExportRecords = 100;

export interface PassportEvidenceExportInput {
  alerts: readonly OperationalAlert[];
  asset: AssetSummary;
  documents: readonly PublicDocument[];
  generatedAt: Date;
  history: readonly AssetHistoryEvent[];
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareDocuments(left: PublicDocument, right: PublicDocument): number {
  return (
    compareText(right.publishedAt, left.publishedAt) ||
    compareText(left.id, right.id)
  );
}

function compareAlerts(
  left: OperationalAlert,
  right: OperationalAlert
): number {
  const severity = { critical: 0, warning: 1 } as const;
  return (
    severity[left.severity] - severity[right.severity] ||
    compareText(right.openedAt, left.openedAt) ||
    compareText(left.id, right.id)
  );
}

function compareHistory(
  left: AssetHistoryEvent,
  right: AssetHistoryEvent
): number {
  const blockDifference = BigInt(right.blockNumber) - BigInt(left.blockNumber);
  if (blockDifference !== 0n) {
    return blockDifference > 0n ? 1 : -1;
  }
  return (
    right.logIndex - left.logIndex ||
    compareText(left.transactionHash, right.transactionHash)
  );
}

export function createPassportEvidenceExport(
  input: PassportEvidenceExportInput
): PassportEvidenceExport {
  if (!Number.isFinite(input.generatedAt.getTime())) {
    throw new Error('Evidence export time is invalid.');
  }

  return passportEvidenceExportSchema.parse({
    schemaVersion: '1.0.0',
    generatedAt: input.generatedAt.toISOString(),
    asset: input.asset,
    documents: [...input.documents]
      .sort(compareDocuments)
      .slice(0, maximumExportRecords),
    alerts: [...input.alerts]
      .sort(compareAlerts)
      .slice(0, maximumExportRecords),
    history: [...input.history]
      .sort(compareHistory)
      .slice(0, maximumExportRecords)
  });
}
