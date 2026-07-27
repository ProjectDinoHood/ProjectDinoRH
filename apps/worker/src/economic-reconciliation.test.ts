import { describe, expect, it } from 'vitest';
import {
  deriveEconomicLogProjectionId,
  deriveEconomicTransactionObservationId,
  type EconomicLogProjection,
  type EconomicTransactionObservation
} from '@project-dino/database';
import {
  reconcileEconomicState,
  resolveSubmissionUncertainty
} from './economic-reconciliation.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
const transaction = (
  input: Partial<EconomicTransactionObservation> = {}
): EconomicTransactionObservation => {
  const base = {
    environment: 'testnet',
    chainId: 46630,
    transactionHash: bytes32('4'),
    planId: bytes32('1'),
    stepId: 'step:swap',
    sender: address('2'),
    nonce: '7',
    action: 'swap',
    assetId: 'asset:synthetic-stock:1',
    exactInput: '1000',
    status: 'final',
    blockNumber: '100',
    blockHash: bytes32('7'),
    replacementTransactionHash: null,
    replacementCompatibility: null,
    dropCancellationKind: null,
    cancellationTransactionHash: null,
    confirmations: '12',
    requiredConfirmations: '12',
    source: 'public_rpc',
    observedAt: '2026-07-21T19:01:00.000Z',
    schemaVersion: '1.0.0',
    ...input
  } as const;
  const { observationId, ...withoutId } = base;
  void observationId;
  return {
    observationId: deriveEconomicTransactionObservationId(withoutId),
    ...withoutId
  };
};
const projection = (
  input: Partial<EconomicLogProjection> = {}
): EconomicLogProjection => {
  const base = {
    environment: 'testnet',
    chainId: 46630,
    contractAddress: address('5'),
    contractCodeHash: bytes32('6'),
    transactionHash: bytes32('4'),
    blockNumber: '100',
    blockHash: bytes32('7'),
    logIndex: 1,
    eventName: 'Swap',
    assetId: 'asset:synthetic-stock:1',
    action: 'swap',
    wallet: address('2'),
    exactInput: '1000',
    outputAmount: '2475',
    finality: 'final',
    confirmations: '12',
    requiredConfirmations: '12',
    source: 'public_rpc',
    observedAt: '2026-07-21T19:02:00.000Z',
    finalizedAt: '2026-07-21T19:02:00.000Z',
    schemaVersion: '1.0.0',
    ...input
  } as const;
  const { projectionId, ...withoutId } = base;
  void projectionId;
  return {
    projectionId: deriveEconomicLogProjectionId(withoutId),
    ...withoutId
  };
};
const now = new Date('2026-07-21T19:20:00.000Z');

describe('economic reconciliation', () => {
  it('matches a finalized transaction to canonical finalized swap evidence', () => {
    expect(
      reconcileEconomicState({
        transactions: [transaction()],
        projections: [projection()],
        now,
        staleAfterSeconds: 1800
      })
    ).toEqual({
      status: 'matched',
      checkedAt: now.toISOString(),
      alerts: [],
      automaticActions: []
    });
  });

  it('does not match final logs from another environment or chain', () => {
    const crossChain = projection({
      environment: 'mainnet',
      chainId: 4663,
      observedAt: '2026-07-21T19:03:00.000Z',
      finalizedAt: '2026-07-21T19:03:00.000Z'
    });
    expect(
      reconcileEconomicState({
        transactions: [transaction()],
        projections: [crossChain],
        now,
        staleAfterSeconds: 1800
      }).alerts
    ).toMatchObject([{ kind: 'final_log_missing' }]);
    expect(
      reconcileEconomicState({
        transactions: [transaction()],
        projections: [projection(), crossChain],
        now,
        staleAfterSeconds: 1800
      }).alerts
    ).toEqual([]);
  });

  it('alerts on stale pending state without retrying or inventing success', () => {
    const submitted = transaction({
      status: 'submitted',
      blockNumber: null,
      blockHash: null,
      confirmations: '0',
      observedAt: '2026-07-21T18:00:00.000Z'
    });
    const result = reconcileEconomicState({
      transactions: [submitted],
      projections: [],
      now,
      staleAfterSeconds: 1800
    });
    expect(result.status).toBe('alerting');
    expect(result.alerts).toMatchObject([
      { kind: 'stale_pending', transactionHash: submitted.transactionHash }
    ]);
    expect(result.automaticActions).toEqual([]);
  });

  it('scopes alert identity and payload to the transaction environment and chain', () => {
    const stale = {
      status: 'submitted' as const,
      blockNumber: null,
      blockHash: null,
      confirmations: '0',
      observedAt: '2026-07-21T18:00:00.000Z'
    };
    const result = reconcileEconomicState({
      transactions: [
        transaction(stale),
        transaction({ ...stale, environment: 'mainnet', chainId: 4663 })
      ],
      projections: [],
      now,
      staleAfterSeconds: 1800
    });
    expect(result.alerts).toMatchObject([
      { environment: 'mainnet', chainId: 4663 },
      { environment: 'testnet', chainId: 46630 }
    ]);
    expect(new Set(result.alerts.map(({ alertId }) => alertId))).toHaveProperty(
      'size',
      2
    );
  });

  it('distinguishes compatible and incompatible sender-nonce replacements', () => {
    const replacementHash = bytes32('8');
    const compatible = transaction({
      status: 'replaced',
      blockNumber: null,
      blockHash: null,
      confirmations: '0',
      replacementTransactionHash: replacementHash,
      replacementCompatibility: 'compatible'
    });
    const observedReplacement = transaction({
      transactionHash: replacementHash,
      status: 'submitted',
      blockNumber: null,
      blockHash: null,
      confirmations: '0',
      observedAt: '2026-07-21T19:02:00.000Z'
    });
    expect(
      reconcileEconomicState({
        transactions: [compatible, observedReplacement],
        projections: [],
        now,
        staleAfterSeconds: 1800
      }).alerts.map(({ kind }) => kind)
    ).not.toContain('incompatible_replacement');

    const wrongSenderReplacement = transaction({
      transactionHash: replacementHash,
      sender: address('9'),
      status: 'submitted',
      blockNumber: null,
      blockHash: null,
      confirmations: '0',
      observedAt: '2026-07-21T19:02:00.000Z'
    });
    expect(
      reconcileEconomicState({
        transactions: [compatible, wrongSenderReplacement],
        projections: [],
        now,
        staleAfterSeconds: 1800
      }).alerts
    ).toMatchObject([{ kind: 'incompatible_replacement' }]);

    const incompatible = transaction({
      status: 'replaced',
      blockNumber: null,
      blockHash: null,
      confirmations: '0',
      replacementTransactionHash: replacementHash,
      replacementCompatibility: 'incompatible'
    });
    expect(
      reconcileEconomicState({
        transactions: [incompatible],
        projections: [],
        now,
        staleAfterSeconds: 1800
      }).alerts
    ).toMatchObject([{ kind: 'incompatible_replacement' }]);
  });

  it('reports drop or cancel without scheduling an automatic resubmission', () => {
    const dropped = transaction({
      status: 'dropped_cancelled',
      dropCancellationKind: 'dropped',
      blockNumber: null,
      blockHash: null,
      confirmations: '0'
    });
    const result = reconcileEconomicState({
      transactions: [dropped],
      projections: [],
      now,
      staleAfterSeconds: 1800
    });
    expect(result.alerts).toMatchObject([{ kind: 'dropped_cancelled' }]);
    expect(result.automaticActions).toEqual([]);
  });

  it('requires cancellation replacement evidence to bind sender and nonce', () => {
    const cancellationHash = bytes32('9');
    const cancelled = transaction({
      status: 'dropped_cancelled',
      dropCancellationKind: 'cancelled',
      cancellationTransactionHash: cancellationHash,
      blockNumber: null,
      blockHash: null,
      confirmations: '0'
    });
    const wrongNonce = transaction({
      transactionHash: cancellationHash,
      nonce: '8',
      status: 'submitted',
      blockNumber: null,
      blockHash: null,
      confirmations: '0'
    });
    expect(
      reconcileEconomicState({
        transactions: [cancelled, wrongNonce],
        projections: [],
        now,
        staleAfterSeconds: 1800
      }).alerts.map(({ kind }) => kind)
    ).toContain('incompatible_replacement');
  });

  it('alerts when finalized evidence is absent, mismatched, or later orphaned', () => {
    const finalTransaction = transaction();
    const orphan = projection({
      finality: 'orphaned',
      confirmations: '0',
      finalizedAt: null,
      observedAt: '2026-07-21T19:03:00.000Z'
    });
    expect(
      reconcileEconomicState({
        transactions: [finalTransaction],
        projections: [projection(), orphan],
        now,
        staleAfterSeconds: 1800
      }).alerts.map(({ kind }) => kind)
    ).toContain('orphaned_after_final');
    expect(
      reconcileEconomicState({
        transactions: [finalTransaction],
        projections: [projection({ exactInput: '999' })],
        now,
        staleAfterSeconds: 1800
      }).alerts.map(({ kind }) => kind)
    ).toContain('amount_mismatch');
  });

  it('keeps unknown submission browser-local and permanently non-retryable', () => {
    expect(
      resolveSubmissionUncertainty({
        outcome: 'submission_unknown',
        verifiedTransactionHash: null
      })
    ).toEqual({
      state: 'await_verified_observation',
      mayRetry: false,
      durable: false,
      transactionHash: null
    });
    expect(
      resolveSubmissionUncertainty({
        outcome: 'submission_unknown',
        verifiedTransactionHash: bytes32('4')
      })
    ).toMatchObject({
      state: 'observe_verified_transaction',
      mayRetry: false,
      durable: false,
      transactionHash: bytes32('4')
    });
  });

  it('rejects private fields and unsafe reconciliation bounds', () => {
    expect(() =>
      reconcileEconomicState({
        transactions: [
          {
            ...transaction(),
            privateRpcError: 'secret'
          } as unknown as EconomicTransactionObservation
        ],
        projections: [],
        now,
        staleAfterSeconds: 1800
      })
    ).toThrow();
    expect(() =>
      reconcileEconomicState({
        transactions: [],
        projections: [],
        now,
        staleAfterSeconds: Number.MAX_SAFE_INTEGER + 1
      })
    ).toThrow();
  });
});
