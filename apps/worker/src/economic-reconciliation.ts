import { createHash } from 'node:crypto';
import { evmBytes32Schema } from '@project-dino/contracts';
import {
  economicLogProjectionSchema,
  economicTransactionObservationSchema,
  type EconomicLogProjection,
  type EconomicTransactionObservation
} from '@project-dino/database';

export type EconomicReconciliationAlertKind =
  | 'amount_mismatch'
  | 'cancellation_unobserved'
  | 'dropped_cancelled'
  | 'final_log_missing'
  | 'incompatible_replacement'
  | 'orphaned_after_final'
  | 'replacement_unobserved'
  | 'stale_pending';

export interface EconomicReconciliationAlert {
  alertId: string;
  assetId: string;
  chainId: 46630 | 4663;
  checkedAt: string;
  environment: 'testnet' | 'mainnet';
  kind: EconomicReconciliationAlertKind;
  nonce: string;
  severity: 'critical' | 'warning';
  transactionHash: string;
}

export interface EconomicReconciliationResult {
  alerts: EconomicReconciliationAlert[];
  automaticActions: never[];
  checkedAt: string;
  status: 'alerting' | 'matched';
}

export interface ReconcileEconomicStateInput {
  now: Date;
  projections: readonly EconomicLogProjection[];
  staleAfterSeconds: number;
  transactions: readonly EconomicTransactionObservation[];
}

export type SubmissionUncertaintyResult = {
  durable: false;
  mayRetry: false;
  state:
    'await_verified_observation' | 'observe_verified_transaction' | 'stopped';
  transactionHash: string | null;
};

function deepFreeze<Value>(value: Value): Value {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function physicalLogKey(projection: EconomicLogProjection): string {
  return [
    projection.environment,
    projection.chainId,
    projection.contractAddress.toLowerCase(),
    projection.transactionHash.toLowerCase(),
    projection.blockNumber,
    projection.blockHash.toLowerCase(),
    String(projection.logIndex)
  ].join(':');
}

function latestByTransaction(
  transactions: readonly EconomicTransactionObservation[]
): EconomicTransactionObservation[] {
  const latest = new Map<string, EconomicTransactionObservation>();
  for (const transaction of transactions) {
    const key = [
      transaction.environment,
      transaction.chainId,
      transaction.transactionHash.toLowerCase()
    ].join(':');
    const current = latest.get(key);
    if (
      !current ||
      Date.parse(transaction.observedAt) > Date.parse(current.observedAt) ||
      (transaction.observedAt === current.observedAt &&
        transaction.observationId > current.observationId)
    ) {
      latest.set(key, transaction);
    }
  }
  return [...latest.values()].sort((left, right) =>
    left.transactionHash.localeCompare(right.transactionHash)
  );
}

function latestLogsByPhysicalIdentity(
  projections: readonly EconomicLogProjection[]
): EconomicLogProjection[] {
  const latest = new Map<string, EconomicLogProjection>();
  for (const projection of projections) {
    const key = physicalLogKey(projection);
    const current = latest.get(key);
    if (
      !current ||
      Date.parse(projection.observedAt) > Date.parse(current.observedAt) ||
      (projection.observedAt === current.observedAt &&
        projection.projectionId > current.projectionId)
    ) {
      latest.set(key, projection);
    }
  }
  return [...latest.values()];
}

function deriveAlertId(input: {
  chainId: 46630 | 4663;
  checkedAt: string;
  environment: 'testnet' | 'mainnet';
  kind: EconomicReconciliationAlertKind;
  transactionHash: string;
}): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(input))
    .digest('hex');
  return `economic-reconciliation:${digest}`;
}

function makeAlert(
  transaction: EconomicTransactionObservation,
  kind: EconomicReconciliationAlertKind,
  checkedAt: string
): EconomicReconciliationAlert {
  return deepFreeze({
    alertId: deriveAlertId({
      environment: transaction.environment,
      chainId: transaction.chainId,
      transactionHash: transaction.transactionHash,
      kind,
      checkedAt
    }),
    assetId: transaction.assetId,
    chainId: transaction.chainId,
    checkedAt,
    environment: transaction.environment,
    kind,
    nonce: transaction.nonce,
    severity:
      kind === 'amount_mismatch' ||
      kind === 'incompatible_replacement' ||
      kind === 'orphaned_after_final'
        ? 'critical'
        : 'warning',
    transactionHash: transaction.transactionHash
  });
}

function hasSameSenderNonceScope(
  candidate: EconomicTransactionObservation,
  original: EconomicTransactionObservation
): boolean {
  return (
    candidate.environment === original.environment &&
    candidate.chainId === original.chainId &&
    candidate.sender.toLowerCase() === original.sender.toLowerCase() &&
    candidate.nonce === original.nonce
  );
}

export function reconcileEconomicState(
  input: ReconcileEconomicStateInput
): EconomicReconciliationResult {
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())) {
    throw new Error('Reconciliation time is invalid.');
  }
  if (
    !Number.isSafeInteger(input.staleAfterSeconds) ||
    input.staleAfterSeconds < 1 ||
    input.staleAfterSeconds > 604_800
  ) {
    throw new Error('Reconciliation stale bound is invalid.');
  }
  if (input.transactions.length > 10_000 || input.projections.length > 10_000) {
    throw new Error('Reconciliation evidence exceeds its bound.');
  }
  const checkedAt = input.now.toISOString();
  const checkedAtMs = input.now.getTime();
  const transactions = input.transactions.map((transaction) =>
    economicTransactionObservationSchema.parse(transaction)
  );
  const projections = input.projections.map((projection) =>
    economicLogProjectionSchema.parse(projection)
  );
  const latestLogs = latestLogsByPhysicalIdentity(projections);
  const alerts: EconomicReconciliationAlert[] = [];

  for (const transaction of latestByTransaction(transactions)) {
    const matchingLogs = latestLogs.filter(
      (projection) =>
        projection.environment === transaction.environment &&
        projection.chainId === transaction.chainId &&
        projection.transactionHash.toLowerCase() ===
          transaction.transactionHash.toLowerCase()
    );
    const ageSeconds =
      (checkedAtMs - Date.parse(transaction.observedAt)) / 1_000;

    if (
      (transaction.status === 'submitted' ||
        transaction.status === 'pending') &&
      ageSeconds > input.staleAfterSeconds
    ) {
      alerts.push(makeAlert(transaction, 'stale_pending', checkedAt));
    }
    if (transaction.status === 'dropped_cancelled') {
      alerts.push(makeAlert(transaction, 'dropped_cancelled', checkedAt));
      if (
        transaction.dropCancellationKind === 'cancelled' &&
        transaction.cancellationTransactionHash
      ) {
        const cancellationObservations = transactions.filter(
          ({ transactionHash }) =>
            transactionHash.toLowerCase() ===
            transaction.cancellationTransactionHash!.toLowerCase()
        );
        if (cancellationObservations.length === 0) {
          alerts.push(
            makeAlert(transaction, 'cancellation_unobserved', checkedAt)
          );
        } else if (
          !cancellationObservations.some((candidate) =>
            hasSameSenderNonceScope(candidate, transaction)
          )
        ) {
          alerts.push(
            makeAlert(transaction, 'incompatible_replacement', checkedAt)
          );
        }
      }
    }
    if (
      transaction.status === 'replaced' &&
      transaction.replacementCompatibility === 'incompatible'
    ) {
      alerts.push(
        makeAlert(transaction, 'incompatible_replacement', checkedAt)
      );
    }
    if (
      transaction.status === 'replaced' &&
      transaction.replacementCompatibility === 'compatible' &&
      transaction.replacementTransactionHash
    ) {
      const replacementObservations = transactions.filter(
        ({ transactionHash }) =>
          transactionHash.toLowerCase() ===
          transaction.replacementTransactionHash!.toLowerCase()
      );
      const hasBoundReplacement = replacementObservations.some((replacement) =>
        hasSameSenderNonceScope(replacement, transaction)
      );
      if (replacementObservations.length > 0 && !hasBoundReplacement) {
        alerts.push(
          makeAlert(transaction, 'incompatible_replacement', checkedAt)
        );
      } else if (
        replacementObservations.length === 0 &&
        ageSeconds > input.staleAfterSeconds
      ) {
        alerts.push(
          makeAlert(transaction, 'replacement_unobserved', checkedAt)
        );
      }
    }
    if (transaction.status === 'final') {
      const activeFinalLogs = matchingLogs.filter(
        ({ finality }) => finality === 'final'
      );
      if (matchingLogs.some(({ finality }) => finality === 'orphaned')) {
        alerts.push(makeAlert(transaction, 'orphaned_after_final', checkedAt));
      }
      if (activeFinalLogs.length === 0) {
        alerts.push(makeAlert(transaction, 'final_log_missing', checkedAt));
      } else if (
        activeFinalLogs.some(
          (projection) =>
            projection.assetId !== transaction.assetId ||
            projection.wallet.toLowerCase() !==
              transaction.sender.toLowerCase() ||
            projection.exactInput !== transaction.exactInput
        )
      ) {
        alerts.push(makeAlert(transaction, 'amount_mismatch', checkedAt));
      }
    }
    if (transaction.status === 'orphaned') {
      alerts.push(makeAlert(transaction, 'orphaned_after_final', checkedAt));
    }
  }

  alerts.sort((left, right) => {
    const kind = left.kind.localeCompare(right.kind);
    if (kind !== 0) return kind;
    const environment = left.environment.localeCompare(right.environment);
    if (environment !== 0) return environment;
    if (left.chainId !== right.chainId) return left.chainId - right.chainId;
    return left.transactionHash.localeCompare(right.transactionHash);
  });
  return deepFreeze({
    status: alerts.length === 0 ? 'matched' : 'alerting',
    checkedAt,
    alerts,
    automaticActions: []
  });
}

export function resolveSubmissionUncertainty(input: {
  outcome: 'rejected' | 'submission_unknown';
  verifiedTransactionHash: string | null;
}): SubmissionUncertaintyResult {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(',') !== 'outcome,verifiedTransactionHash'
  ) {
    throw new Error('Submission outcome is invalid.');
  }
  const transactionHash =
    input.verifiedTransactionHash === null
      ? null
      : evmBytes32Schema.parse(input.verifiedTransactionHash);
  if (input.outcome === 'rejected') {
    if (transactionHash !== null) {
      throw new Error('Rejected submission cannot carry a transaction hash.');
    }
    return deepFreeze({
      state: 'stopped',
      mayRetry: false,
      durable: false,
      transactionHash: null
    });
  }
  if (input.outcome !== 'submission_unknown') {
    throw new Error('Submission outcome is invalid.');
  }
  return deepFreeze({
    state:
      transactionHash === null
        ? 'await_verified_observation'
        : 'observe_verified_transaction',
    mayRetry: false,
    durable: false,
    transactionHash
  });
}
