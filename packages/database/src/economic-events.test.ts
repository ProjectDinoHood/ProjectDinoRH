import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deriveEconomicLogProjectionId,
  deriveEconomicTransactionObservationId,
  economicLogProjectionSchema,
  economicPlanStepStateSchema,
  economicProjectionBatchSchema,
  economicProjectionCheckpointSchema,
  economicProjectionRewindSchema,
  economicTransactionObservationSchema
} from './economic-events.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
const plan = {
  planId: bytes32('1'),
  stepId: 'step:swap',
  planSessionHash: 'a'.repeat(64),
  wallet: address('2'),
  chainId: 46630,
  action: 'swap',
  calldataHash: bytes32('3'),
  prerequisiteStepId: 'step:approve:exact',
  status: 'prepared',
  ttlSeconds: 900,
  createdAt: '2026-07-21T19:00:00.000Z',
  updatedAt: '2026-07-21T19:00:00.000Z',
  expiresAt: '2026-07-21T19:15:00.000Z',
  schemaVersion: '1.0.0'
} as const;
const transactionBase = {
  environment: 'testnet',
  chainId: 46630,
  transactionHash: bytes32('4'),
  planId: plan.planId,
  stepId: plan.stepId,
  sender: plan.wallet,
  nonce: '7',
  action: 'swap',
  assetId: 'asset:synthetic-stock:1',
  exactInput: '1000',
  status: 'submitted',
  blockNumber: null,
  blockHash: null,
  replacementTransactionHash: null,
  replacementCompatibility: null,
  dropCancellationKind: null,
  cancellationTransactionHash: null,
  confirmations: '0',
  requiredConfirmations: '12',
  source: 'public_rpc',
  observedAt: '2026-07-21T19:01:00.000Z',
  schemaVersion: '1.0.0'
} as const;
const transactionObservation = {
  observationId: deriveEconomicTransactionObservationId(transactionBase),
  ...transactionBase
};
const logBase = {
  environment: 'testnet',
  chainId: 46630,
  contractAddress: address('5'),
  contractCodeHash: bytes32('6'),
  transactionHash: transactionBase.transactionHash,
  blockNumber: '100',
  blockHash: bytes32('7'),
  logIndex: 1,
  eventName: 'Swap',
  assetId: transactionBase.assetId,
  action: 'swap',
  wallet: plan.wallet,
  exactInput: transactionBase.exactInput,
  outputAmount: '2475',
  finality: 'final',
  confirmations: '12',
  requiredConfirmations: '12',
  source: 'public_rpc',
  observedAt: '2026-07-21T19:02:00.000Z',
  finalizedAt: '2026-07-21T19:02:00.000Z',
  schemaVersion: '1.0.0'
} as const;
const logProjection = {
  projectionId: deriveEconomicLogProjectionId(logBase),
  ...logBase
};

describe('economic event persistence contracts', () => {
  it('accepts only bounded ephemeral plan states without browser-only fields', () => {
    expect(economicPlanStepStateSchema.parse(plan)).toEqual(plan);
    for (const prohibited of [
      { walletPrompted: true },
      { walletRejected: true },
      { submissionUnknown: true },
      { transactionHash: bytes32('4') },
      { planSessionCredential: 'private' }
    ]) {
      expect(() =>
        economicPlanStepStateSchema.parse({ ...plan, ...prohibited })
      ).toThrow();
    }
  });

  it('enforces plan lifecycle time and terminal-state rules', () => {
    expect(() =>
      economicPlanStepStateSchema.parse({
        ...plan,
        status: 'consumed',
        updatedAt: plan.createdAt
      })
    ).toThrow();
    expect(
      economicPlanStepStateSchema.parse({
        ...plan,
        status: 'expired',
        updatedAt: plan.expiresAt
      }).status
    ).toBe('expired');
    expect(() =>
      economicPlanStepStateSchema.parse({ ...plan, ttlSeconds: 901 })
    ).toThrow();
    expect(() =>
      economicPlanStepStateSchema.parse({
        ...plan,
        ttlSeconds: 120,
        expiresAt: plan.expiresAt
      })
    ).toThrow();
  });

  it('keeps pre-mined transaction observations free of fabricated block identity', () => {
    expect(
      economicTransactionObservationSchema.parse(transactionObservation)
    ).toEqual(transactionObservation);
    expect(() =>
      economicTransactionObservationSchema.parse({
        ...transactionObservation,
        blockNumber: '100',
        blockHash: bytes32('7')
      })
    ).toThrow();
  });

  it('requires finality evidence and explicit replacement compatibility', () => {
    expect(() =>
      economicTransactionObservationSchema.parse({
        ...transactionObservation,
        status: 'final',
        blockNumber: '100',
        blockHash: bytes32('7'),
        confirmations: '11'
      })
    ).toThrow();
    expect(
      economicTransactionObservationSchema.parse({
        ...transactionObservation,
        observationId: deriveEconomicTransactionObservationId({
          ...transactionBase,
          status: 'replaced',
          replacementTransactionHash: bytes32('8'),
          replacementCompatibility: 'compatible'
        }),
        status: 'replaced',
        replacementTransactionHash: bytes32('8'),
        replacementCompatibility: 'compatible'
      }).status
    ).toBe('replaced');
    expect(() =>
      economicTransactionObservationSchema.parse({
        ...transactionObservation,
        status: 'replaced'
      })
    ).toThrow();
  });

  it('distinguishes dropped transactions from linked cancellation replacements', () => {
    expect(
      economicTransactionObservationSchema.parse({
        ...transactionObservation,
        observationId: deriveEconomicTransactionObservationId({
          ...transactionBase,
          status: 'dropped_cancelled',
          dropCancellationKind: 'dropped'
        }),
        status: 'dropped_cancelled',
        dropCancellationKind: 'dropped'
      }).dropCancellationKind
    ).toBe('dropped');
    expect(() =>
      economicTransactionObservationSchema.parse({
        ...transactionObservation,
        status: 'dropped_cancelled',
        dropCancellationKind: 'cancelled'
      })
    ).toThrow();
  });

  it('canonicalizes equivalent EVM identity casing before deriving replay IDs', () => {
    const uppercase = {
      ...transactionBase,
      transactionHash: `0x${'A'.repeat(64)}`
    };
    const lowercase = {
      ...transactionBase,
      transactionHash: `0x${'a'.repeat(64)}`
    };
    expect(deriveEconomicTransactionObservationId(uppercase)).toBe(
      deriveEconomicTransactionObservationId(lowercase)
    );
    expect(
      economicTransactionObservationSchema.parse({
        observationId: deriveEconomicTransactionObservationId(uppercase),
        ...uppercase
      }).transactionHash
    ).toBe(lowercase.transactionHash);
  });

  it('binds each log to exact public chain and code identity', () => {
    expect(economicLogProjectionSchema.parse(logProjection)).toEqual(
      logProjection
    );
    for (const mutation of [
      { contractCodeHash: bytes32('9') },
      { blockHash: bytes32('9') },
      { logIndex: -1 },
      { confirmations: '11' },
      { rawLog: 'private' }
    ]) {
      expect(() =>
        economicLogProjectionSchema.parse({ ...logProjection, ...mutation })
      ).toThrow();
    }
  });

  it('derives replay-stable IDs that change with lifecycle evidence', () => {
    expect(deriveEconomicTransactionObservationId(transactionBase)).toBe(
      transactionObservation.observationId
    );
    expect(
      deriveEconomicTransactionObservationId({
        ...transactionBase,
        observedAt: '2026-07-21T19:01:01.000Z'
      })
    ).not.toBe(transactionObservation.observationId);
    expect(deriveEconomicLogProjectionId(logBase)).toBe(
      logProjection.projectionId
    );
    expect(
      deriveEconomicLogProjectionId({ ...logBase, finality: 'orphaned' })
    ).not.toBe(logProjection.projectionId);
  });

  it('requires canonical checkpoint anchors and ordered unique batch logs', () => {
    const checkpoint = {
      environment: 'testnet',
      chainId: 46630,
      sourceId: 'source:synthetic-rpc',
      nextBlock: '101',
      anchorBlock: '100',
      anchorHash: logProjection.blockHash,
      updatedAt: '2026-07-21T19:02:01.000Z',
      schemaVersion: '1.0.0'
    } as const;
    expect(economicProjectionCheckpointSchema.parse(checkpoint)).toEqual(
      checkpoint
    );
    const batch = {
      expectedNextBlock: '100',
      checkpoint,
      projections: [logProjection],
      schemaVersion: '1.0.0'
    } as const;
    expect(economicProjectionBatchSchema.parse(batch)).toEqual(batch);
    expect(() =>
      economicProjectionBatchSchema.parse({
        ...batch,
        projections: [logProjection, logProjection]
      })
    ).toThrow();
  });

  it('requires a backward checkpoint and orphan evidence for reorg rewind', () => {
    const orphanBase = {
      ...logBase,
      finality: 'orphaned' as const,
      confirmations: '0',
      finalizedAt: null,
      observedAt: '2026-07-21T19:03:00.000Z'
    };
    const orphan = {
      projectionId: deriveEconomicLogProjectionId(orphanBase),
      ...orphanBase
    };
    const checkpoint = {
      environment: 'testnet',
      chainId: 46630,
      sourceId: 'source:synthetic-rpc',
      nextBlock: '100',
      anchorBlock: '99',
      anchorHash: bytes32('9'),
      updatedAt: '2026-07-21T19:03:01.000Z',
      schemaVersion: '1.0.0'
    } as const;
    expect(
      economicProjectionRewindSchema.parse({
        expectedNextBlock: '101',
        checkpoint,
        orphanedProjections: [orphan],
        schemaVersion: '1.0.0'
      })
    ).toMatchObject({ expectedNextBlock: '101' });
    expect(() =>
      economicProjectionRewindSchema.parse({
        expectedNextBlock: '100',
        checkpoint,
        orphanedProjections: [orphan],
        schemaVersion: '1.0.0'
      })
    ).toThrow();
  });

  it('rejects accessors, proxies, cycles, and private projection fields', () => {
    let reads = 0;
    const accessor = { ...transactionObservation } as Record<string, unknown>;
    Object.defineProperty(accessor, 'sender', {
      enumerable: true,
      get() {
        reads += 1;
        return plan.wallet;
      }
    });
    expect(() =>
      economicTransactionObservationSchema.parse(accessor)
    ).toThrow();
    expect(reads).toBe(0);
    expect(() =>
      economicLogProjectionSchema.parse(new Proxy(logProjection, {}))
    ).toThrow();
    const cyclic = { ...plan } as Record<string, unknown>;
    cyclic.self = cyclic;
    expect(() => economicPlanStepStateSchema.parse(cyclic)).toThrow();
  });

  it('defines reversible append-only storage without private browser data', async () => {
    const migrations = resolve(process.cwd(), 'packages/database/migrations');
    const [up, down] = await Promise.all([
      readFile(
        resolve(migrations, '016_economic_event_projection.sql'),
        'utf8'
      ),
      readFile(
        resolve(migrations, '016_economic_event_projection.down.sql'),
        'utf8'
      )
    ]);
    const normalized = up.toLowerCase();
    for (const table of [
      'economic_plan_step_state',
      'economic_transaction_observation',
      'economic_log_projection',
      'economic_projection_checkpoint',
      'economic_projection_checkpoint_history'
    ]) {
      expect(normalized).toContain(`create table ${table}`);
    }
    expect(normalized).toContain('economic_log_projection_immutable');
    expect(normalized).toContain('economic_transaction_observation_immutable');
    expect(normalized).toContain(
      'economic_projection_checkpoint_history_immutable'
    );
    for (const prohibited of [
      'wallet_prompted',
      'wallet_rejected',
      'submission_unknown',
      'credential',
      'raw_log',
      'raw_calldata',
      'eligibility'
    ]) {
      expect(normalized).not.toContain(prohibited);
    }
    expect(down.toLowerCase()).not.toContain('cascade');
    expect(down.toLowerCase()).toContain(
      'refusing to remove retained economic projection evidence'
    );
  });
});
