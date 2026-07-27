import { createHash } from 'node:crypto';
import {
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  evmBytes32Schema,
  positiveDecimalStringSchema,
  unsignedDecimalStringSchema
} from '@project-dino/contracts';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema,
  schemaVersionSchema
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';

const maximumInputDepth = 12;
const maximumInputProperties = 2_000;
const postgresBigintMax = 9_223_372_036_854_775_807n;
const canonicalIsoDateTimeSchema = isoDateTimeSchema.refine(
  (value) => new Date(value).toISOString() === value,
  'Timestamp must use canonical UTC ISO format.'
);

function deepFreeze<Value>(value: Value): Value {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function inspectPlainInput(
  value: unknown,
  depth: number,
  active: WeakSet<object>,
  state: { properties: number }
): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'undefined'
  ) {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new Error('Economic projection input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Economic projection input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Economic projection input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Economic projection input exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Economic projection input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) {
        throw new Error(
          'Economic projection input contains an unsafe property.'
        );
      }
    } else {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  });
  active.delete(value);
}

function hardenedSchema<Output>(schema: z.ZodType<Output>) {
  return z
    .preprocess((input) => {
      inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
      return structuredClone(input);
    }, schema)
    .transform((value) => deepFreeze(value));
}

function addIssue(
  context: z.RefinementCtx,
  path: PropertyKey[],
  message: string
): void {
  context.addIssue({ code: 'custom', path, message });
}

function sameHex(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

const boundedUnsignedIntegerSchema = unsignedDecimalStringSchema.refine(
  (value) => BigInt(value) <= postgresBigintMax,
  'Value exceeds the PostgreSQL bigint range.'
);
const canonicalHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const canonicalEvmAddressSchema = evmAddressSchema.transform((value) =>
  value.toLowerCase()
);
const canonicalEvmBytes32Schema = evmBytes32Schema.transform((value) =>
  value.toLowerCase()
);
const transactionObservationIdSchema = z
  .string()
  .regex(/^transaction-observation:[a-f0-9]{64}$/);
const logProjectionIdSchema = z.string().regex(/^economic-log:[a-f0-9]{64}$/);
const economicChainIdSchema = z.union([
  z.literal(economicChainIdByEnvironment.testnet),
  z.literal(economicChainIdByEnvironment.mainnet)
]);

function environmentMatchesChain(
  value: { environment: 'testnet' | 'mainnet'; chainId: 46630 | 4663 },
  context: z.RefinementCtx
): void {
  if (economicChainIdByEnvironment[value.environment] !== value.chainId) {
    addIssue(context, ['chainId'], 'Chain does not match the environment.');
  }
}

const economicPlanStepStateBaseSchema = z
  .object({
    planId: canonicalEvmBytes32Schema,
    stepId: publicIdentifierSchema,
    planSessionHash: canonicalHashSchema,
    wallet: canonicalEvmAddressSchema,
    chainId: economicChainIdSchema,
    action: z.literal('swap'),
    calldataHash: canonicalEvmBytes32Schema,
    prerequisiteStepId: publicIdentifierSchema.nullable(),
    status: z.enum(['prepared', 'consumed', 'cancelled', 'expired']),
    ttlSeconds: z.number().int().min(15).max(900),
    createdAt: canonicalIsoDateTimeSchema,
    updatedAt: canonicalIsoDateTimeSchema,
    expiresAt: canonicalIsoDateTimeSchema,
    schemaVersion: schemaVersionSchema
  })
  .strict()
  .superRefine((state, context) => {
    const createdAt = Date.parse(state.createdAt);
    const updatedAt = Date.parse(state.updatedAt);
    const expiresAt = Date.parse(state.expiresAt);
    if (expiresAt - createdAt !== state.ttlSeconds * 1_000) {
      addIssue(
        context,
        ['expiresAt'],
        'Plan expiry must match the frozen plan TTL.'
      );
    }
    if (createdAt >= expiresAt) {
      addIssue(context, ['expiresAt'], 'Plan expiry must follow creation.');
    }
    if (state.status === 'prepared' && updatedAt !== createdAt) {
      addIssue(
        context,
        ['updatedAt'],
        'Prepared plans cannot claim a transition.'
      );
    }
    if (
      (state.status === 'consumed' || state.status === 'cancelled') &&
      (updatedAt <= createdAt || updatedAt >= expiresAt)
    ) {
      addIssue(
        context,
        ['updatedAt'],
        'Terminal plan transitions must occur inside the plan window.'
      );
    }
    if (state.status === 'expired' && updatedAt < expiresAt) {
      addIssue(context, ['updatedAt'], 'Expired plans require elapsed expiry.');
    }
  });

export const economicPlanStepStateSchema = hardenedSchema(
  economicPlanStepStateBaseSchema
);
export type EconomicPlanStepState = z.infer<typeof economicPlanStepStateSchema>;

const economicTransactionObservationFieldsSchema = z
  .object({
    environment: economicEnvironmentSchema,
    chainId: economicChainIdSchema,
    transactionHash: canonicalEvmBytes32Schema,
    planId: canonicalEvmBytes32Schema,
    stepId: publicIdentifierSchema,
    sender: canonicalEvmAddressSchema,
    nonce: boundedUnsignedIntegerSchema,
    action: z.literal('swap'),
    assetId: publicIdentifierSchema,
    exactInput: positiveDecimalStringSchema,
    status: z.enum([
      'submitted',
      'pending',
      'mined',
      'final',
      'failed',
      'replaced',
      'dropped_cancelled',
      'orphaned'
    ]),
    blockNumber: boundedUnsignedIntegerSchema.nullable(),
    blockHash: canonicalEvmBytes32Schema.nullable(),
    replacementTransactionHash: canonicalEvmBytes32Schema.nullable(),
    replacementCompatibility: z.enum(['compatible', 'incompatible']).nullable(),
    dropCancellationKind: z.enum(['dropped', 'cancelled']).nullable(),
    cancellationTransactionHash: canonicalEvmBytes32Schema.nullable(),
    confirmations: boundedUnsignedIntegerSchema,
    requiredConfirmations: boundedUnsignedIntegerSchema.refine(
      (value) => BigInt(value) > 0n,
      'Required confirmations must be positive.'
    ),
    source: z.literal('public_rpc'),
    observedAt: canonicalIsoDateTimeSchema,
    schemaVersion: schemaVersionSchema
  })
  .strict();

const economicTransactionObservationBaseSchema =
  economicTransactionObservationFieldsSchema.superRefine(
    (observation, context) => {
      environmentMatchesChain(observation, context);
      const hasBlockNumber = observation.blockNumber !== null;
      const hasBlockHash = observation.blockHash !== null;
      if (hasBlockNumber !== hasBlockHash) {
        addIssue(
          context,
          ['blockHash'],
          'Block number and hash must be paired.'
        );
      }
      const blockStatuses = new Set(['mined', 'final', 'failed', 'orphaned']);
      if (blockStatuses.has(observation.status) !== hasBlockNumber) {
        addIssue(
          context,
          ['blockNumber'],
          'Transaction block identity does not match its lifecycle state.'
        );
      }
      if (!hasBlockNumber && observation.confirmations !== '0') {
        addIssue(
          context,
          ['confirmations'],
          'Pre-mined transactions cannot claim confirmations.'
        );
      }
      if (
        observation.status === 'final' &&
        BigInt(observation.confirmations) <
          BigInt(observation.requiredConfirmations)
      ) {
        addIssue(
          context,
          ['confirmations'],
          'Final transactions require the configured confirmations.'
        );
      }
      const hasReplacementHash =
        observation.replacementTransactionHash !== null;
      const hasReplacementCompatibility =
        observation.replacementCompatibility !== null;
      if (
        observation.status === 'replaced' &&
        (!hasReplacementHash || !hasReplacementCompatibility)
      ) {
        addIssue(
          context,
          ['replacementTransactionHash'],
          'Replaced transactions require explicit replacement evidence.'
        );
      }
      if (
        observation.status !== 'replaced' &&
        (hasReplacementHash || hasReplacementCompatibility)
      ) {
        addIssue(
          context,
          ['replacementTransactionHash'],
          'Replacement evidence is only valid for replaced transactions.'
        );
      }
      if (
        observation.replacementTransactionHash &&
        sameHex(
          observation.transactionHash,
          observation.replacementTransactionHash
        )
      ) {
        addIssue(
          context,
          ['replacementTransactionHash'],
          'A replacement transaction must have a different hash.'
        );
      }
      const hasDropCancellationKind = observation.dropCancellationKind !== null;
      const hasCancellationHash =
        observation.cancellationTransactionHash !== null;
      if (
        observation.status === 'dropped_cancelled' &&
        !hasDropCancellationKind
      ) {
        addIssue(
          context,
          ['dropCancellationKind'],
          'Dropped or cancelled transactions require an explicit kind.'
        );
      }
      if (
        observation.status !== 'dropped_cancelled' &&
        (hasDropCancellationKind || hasCancellationHash)
      ) {
        addIssue(
          context,
          ['dropCancellationKind'],
          'Drop or cancellation evidence requires its terminal state.'
        );
      }
      if (
        observation.dropCancellationKind === 'cancelled' &&
        !hasCancellationHash
      ) {
        addIssue(
          context,
          ['cancellationTransactionHash'],
          'Cancelled transactions require a cancellation replacement hash.'
        );
      }
      if (
        observation.dropCancellationKind === 'dropped' &&
        hasCancellationHash
      ) {
        addIssue(
          context,
          ['cancellationTransactionHash'],
          'Dropped transactions cannot claim a cancellation replacement.'
        );
      }
      if (
        observation.cancellationTransactionHash &&
        sameHex(
          observation.transactionHash,
          observation.cancellationTransactionHash
        )
      ) {
        addIssue(
          context,
          ['cancellationTransactionHash'],
          'A cancellation transaction must have a different hash.'
        );
      }
    }
  );

export type EconomicTransactionObservationInput = z.input<
  typeof economicTransactionObservationBaseSchema
>;

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function deriveEconomicTransactionObservationId(
  input: EconomicTransactionObservationInput
): string {
  const observation = economicTransactionObservationFieldsSchema.parse(input);
  return `transaction-observation:${digest(observation)}`;
}

const economicTransactionObservationWithIdSchema = z
  .object({
    observationId: transactionObservationIdSchema,
    ...economicTransactionObservationBaseSchema.shape
  })
  .strict()
  .superRefine((observation, context) => {
    const { observationId, ...base } = observation;
    economicTransactionObservationBaseSchema.parse(base);
    if (deriveEconomicTransactionObservationId(base) !== observationId) {
      addIssue(
        context,
        ['observationId'],
        'Transaction observation ID does not bind the supplied evidence.'
      );
    }
  });

export const economicTransactionObservationSchema = hardenedSchema(
  economicTransactionObservationWithIdSchema
);
export type EconomicTransactionObservation = z.infer<
  typeof economicTransactionObservationSchema
>;

const economicLogProjectionFieldsSchema = z
  .object({
    environment: economicEnvironmentSchema,
    chainId: economicChainIdSchema,
    contractAddress: canonicalEvmAddressSchema,
    contractCodeHash: canonicalEvmBytes32Schema,
    transactionHash: canonicalEvmBytes32Schema,
    blockNumber: boundedUnsignedIntegerSchema,
    blockHash: canonicalEvmBytes32Schema,
    logIndex: z.number().int().min(0).max(2_147_483_647),
    eventName: publicIdentifierSchema,
    assetId: publicIdentifierSchema,
    action: z.literal('swap'),
    wallet: canonicalEvmAddressSchema,
    exactInput: positiveDecimalStringSchema,
    outputAmount: unsignedDecimalStringSchema,
    finality: z.enum(['pending', 'final', 'orphaned']),
    confirmations: boundedUnsignedIntegerSchema,
    requiredConfirmations: boundedUnsignedIntegerSchema.refine(
      (value) => BigInt(value) > 0n,
      'Required confirmations must be positive.'
    ),
    source: z.literal('public_rpc'),
    observedAt: canonicalIsoDateTimeSchema,
    finalizedAt: canonicalIsoDateTimeSchema.nullable(),
    schemaVersion: schemaVersionSchema
  })
  .strict();

const economicLogProjectionBaseSchema =
  economicLogProjectionFieldsSchema.superRefine((projection, context) => {
    environmentMatchesChain(projection, context);
    if (
      projection.finality === 'final' &&
      (projection.finalizedAt === null ||
        BigInt(projection.confirmations) <
          BigInt(projection.requiredConfirmations))
    ) {
      addIssue(
        context,
        ['finalizedAt'],
        'Final logs require finalization time and configured confirmations.'
      );
    }
    if (projection.finality !== 'final' && projection.finalizedAt !== null) {
      addIssue(
        context,
        ['finalizedAt'],
        'Non-final logs cannot claim a finalization time.'
      );
    }
    if (
      projection.finalizedAt &&
      Date.parse(projection.finalizedAt) < Date.parse(projection.observedAt)
    ) {
      addIssue(
        context,
        ['finalizedAt'],
        'Log finalization cannot precede observation.'
      );
    }
  });

export type EconomicLogProjectionInput = z.input<
  typeof economicLogProjectionBaseSchema
>;

export function deriveEconomicLogProjectionId(
  input: EconomicLogProjectionInput
): string {
  const projection = economicLogProjectionFieldsSchema.parse(input);
  return `economic-log:${digest(projection)}`;
}

const economicLogProjectionWithIdSchema = z
  .object({
    projectionId: logProjectionIdSchema,
    ...economicLogProjectionBaseSchema.shape
  })
  .strict()
  .superRefine((projection, context) => {
    const { projectionId, ...base } = projection;
    economicLogProjectionBaseSchema.parse(base);
    if (deriveEconomicLogProjectionId(base) !== projectionId) {
      addIssue(
        context,
        ['projectionId'],
        'Economic log ID does not bind the supplied evidence.'
      );
    }
  });

export const economicLogProjectionSchema = hardenedSchema(
  economicLogProjectionWithIdSchema
);
export type EconomicLogProjection = z.infer<typeof economicLogProjectionSchema>;

const economicProjectionCheckpointBaseSchema = z
  .object({
    environment: economicEnvironmentSchema,
    chainId: economicChainIdSchema,
    sourceId: publicIdentifierSchema,
    nextBlock: boundedUnsignedIntegerSchema,
    anchorBlock: boundedUnsignedIntegerSchema.nullable(),
    anchorHash: canonicalEvmBytes32Schema.nullable(),
    updatedAt: canonicalIsoDateTimeSchema,
    schemaVersion: schemaVersionSchema
  })
  .strict()
  .superRefine((checkpoint, context) => {
    environmentMatchesChain(checkpoint, context);
    const nextBlock = BigInt(checkpoint.nextBlock);
    const hasAnchorBlock = checkpoint.anchorBlock !== null;
    const hasAnchorHash = checkpoint.anchorHash !== null;
    if (hasAnchorBlock !== hasAnchorHash) {
      addIssue(context, ['anchorHash'], 'Checkpoint anchor must be paired.');
    }
    if (nextBlock === 0n && hasAnchorBlock) {
      addIssue(
        context,
        ['anchorBlock'],
        'Genesis checkpoint cannot have an anchor.'
      );
    }
    if (
      nextBlock > 0n &&
      (!checkpoint.anchorBlock ||
        BigInt(checkpoint.anchorBlock) !== nextBlock - 1n)
    ) {
      addIssue(
        context,
        ['anchorBlock'],
        'Checkpoint anchor must be the canonical predecessor.'
      );
    }
  });

export const economicProjectionCheckpointSchema = hardenedSchema(
  economicProjectionCheckpointBaseSchema
);
export type EconomicProjectionCheckpoint = z.infer<
  typeof economicProjectionCheckpointSchema
>;

const economicProjectionBatchBaseSchema = z
  .object({
    expectedNextBlock: boundedUnsignedIntegerSchema,
    checkpoint: economicProjectionCheckpointBaseSchema,
    projections: z.array(economicLogProjectionWithIdSchema).max(10_000),
    schemaVersion: schemaVersionSchema
  })
  .strict()
  .superRefine((batch, context) => {
    const start = BigInt(batch.expectedNextBlock);
    const end = BigInt(batch.checkpoint.nextBlock);
    if (end <= start) {
      addIssue(
        context,
        ['checkpoint', 'nextBlock'],
        'Projection batch must advance.'
      );
    }
    const seen = new Set<string>();
    let previous: readonly [bigint, number, string] | undefined;
    batch.projections.forEach((projection, index) => {
      const projectionKey = projection.projectionId;
      if (seen.has(projectionKey)) {
        addIssue(
          context,
          ['projections', index, 'projectionId'],
          'Projection batch contains a duplicate log.'
        );
      }
      seen.add(projectionKey);
      if (
        projection.environment !== batch.checkpoint.environment ||
        projection.chainId !== batch.checkpoint.chainId
      ) {
        addIssue(
          context,
          ['projections', index],
          'Projection does not match the checkpoint chain.'
        );
      }
      const block = BigInt(projection.blockNumber);
      if (block < start || block >= end) {
        addIssue(
          context,
          ['projections', index, 'blockNumber'],
          'Projection is outside the committed block range.'
        );
      }
      const current = [
        block,
        projection.logIndex,
        projection.transactionHash
      ] as const;
      if (
        previous &&
        (current[0] < previous[0] ||
          (current[0] === previous[0] && current[1] < previous[1]) ||
          (current[0] === previous[0] &&
            current[1] === previous[1] &&
            current[2] <= previous[2]))
      ) {
        addIssue(
          context,
          ['projections', index],
          'Projection logs must be strictly ordered.'
        );
      }
      previous = current;
    });
  });

export const economicProjectionBatchSchema = hardenedSchema(
  economicProjectionBatchBaseSchema
);
export type EconomicProjectionBatch = z.infer<
  typeof economicProjectionBatchSchema
>;

const economicProjectionRewindBaseSchema = z
  .object({
    expectedNextBlock: boundedUnsignedIntegerSchema,
    checkpoint: economicProjectionCheckpointBaseSchema,
    orphanedProjections: z
      .array(
        economicLogProjectionWithIdSchema.refine(
          (projection) => projection.finality === 'orphaned',
          'Rewind projections must be explicitly orphaned.'
        )
      )
      .max(10_000),
    schemaVersion: schemaVersionSchema
  })
  .strict()
  .superRefine((rewind, context) => {
    const start = BigInt(rewind.checkpoint.nextBlock);
    const end = BigInt(rewind.expectedNextBlock);
    if (start >= end) {
      addIssue(
        context,
        ['checkpoint', 'nextBlock'],
        'Projection rewind must move the checkpoint backward.'
      );
    }
    const seen = new Set<string>();
    rewind.orphanedProjections.forEach((projection, index) => {
      if (seen.has(projection.projectionId)) {
        addIssue(
          context,
          ['orphanedProjections', index, 'projectionId'],
          'Projection rewind contains duplicate orphan evidence.'
        );
      }
      seen.add(projection.projectionId);
      if (
        projection.environment !== rewind.checkpoint.environment ||
        projection.chainId !== rewind.checkpoint.chainId
      ) {
        addIssue(
          context,
          ['orphanedProjections', index],
          'Orphan projection does not match the checkpoint chain.'
        );
      }
      const block = BigInt(projection.blockNumber);
      if (block < start || block >= end) {
        addIssue(
          context,
          ['orphanedProjections', index, 'blockNumber'],
          'Orphan projection is outside the rewound block range.'
        );
      }
    });
  });

export const economicProjectionRewindSchema = hardenedSchema(
  economicProjectionRewindBaseSchema
);
export type EconomicProjectionRewind = z.infer<
  typeof economicProjectionRewindSchema
>;

const timestampSchema = z
  .union([z.date(), isoDateTimeSchema])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const planStepRowSchema = z
  .object({
    plan_id: canonicalEvmBytes32Schema,
    step_id: publicIdentifierSchema,
    plan_session_hash: canonicalHashSchema,
    wallet: canonicalEvmAddressSchema,
    chain_id: economicChainIdSchema,
    action: z.literal('swap'),
    calldata_hash: canonicalEvmBytes32Schema,
    prerequisite_step_id: publicIdentifierSchema.nullable(),
    status: economicPlanStepStateBaseSchema.shape.status,
    ttl_seconds: z.number().int().min(15).max(900),
    created_at: timestampSchema,
    updated_at: timestampSchema,
    expires_at: timestampSchema,
    schema_version: schemaVersionSchema
  })
  .strict();

const transactionRowSchema = z
  .object({
    observation_id: transactionObservationIdSchema,
    environment: economicEnvironmentSchema,
    chain_id: economicChainIdSchema,
    transaction_hash: canonicalEvmBytes32Schema,
    plan_id: canonicalEvmBytes32Schema,
    step_id: publicIdentifierSchema,
    sender: canonicalEvmAddressSchema,
    nonce: boundedUnsignedIntegerSchema,
    action: z.literal('swap'),
    asset_id: publicIdentifierSchema,
    exact_input: positiveDecimalStringSchema,
    status: economicTransactionObservationFieldsSchema.shape.status,
    block_number: boundedUnsignedIntegerSchema.nullable(),
    block_hash: canonicalEvmBytes32Schema.nullable(),
    replacement_transaction_hash: canonicalEvmBytes32Schema.nullable(),
    replacement_compatibility: z
      .enum(['compatible', 'incompatible'])
      .nullable(),
    drop_cancellation_kind: z.enum(['dropped', 'cancelled']).nullable(),
    cancellation_transaction_hash: canonicalEvmBytes32Schema.nullable(),
    confirmations: boundedUnsignedIntegerSchema,
    required_confirmations: boundedUnsignedIntegerSchema,
    source: z.literal('public_rpc'),
    observed_at: timestampSchema,
    schema_version: schemaVersionSchema
  })
  .strict();

const logProjectionRowSchema = z
  .object({
    projection_id: logProjectionIdSchema,
    environment: economicEnvironmentSchema,
    chain_id: economicChainIdSchema,
    contract_address: canonicalEvmAddressSchema,
    contract_code_hash: canonicalEvmBytes32Schema,
    transaction_hash: canonicalEvmBytes32Schema,
    block_number: boundedUnsignedIntegerSchema,
    block_hash: canonicalEvmBytes32Schema,
    log_index: z.number().int().min(0).max(2_147_483_647),
    event_name: publicIdentifierSchema,
    asset_id: publicIdentifierSchema,
    action: z.literal('swap'),
    wallet: canonicalEvmAddressSchema,
    exact_input: positiveDecimalStringSchema,
    output_amount: unsignedDecimalStringSchema,
    finality: z.enum(['pending', 'final', 'orphaned']),
    confirmations: boundedUnsignedIntegerSchema,
    required_confirmations: boundedUnsignedIntegerSchema,
    source: z.literal('public_rpc'),
    observed_at: timestampSchema,
    finalized_at: timestampSchema.nullable(),
    schema_version: schemaVersionSchema
  })
  .strict();

const checkpointRowSchema = z
  .object({
    environment: economicEnvironmentSchema,
    chain_id: economicChainIdSchema,
    source_id: publicIdentifierSchema,
    next_block: boundedUnsignedIntegerSchema,
    anchor_block: boundedUnsignedIntegerSchema.nullable(),
    anchor_hash: canonicalEvmBytes32Schema.nullable(),
    updated_at: timestampSchema,
    schema_version: schemaVersionSchema
  })
  .strict();

function parsePlanStepRow(row: unknown): EconomicPlanStepState {
  const value = planStepRowSchema.parse(row);
  return economicPlanStepStateSchema.parse({
    planId: value.plan_id,
    stepId: value.step_id,
    planSessionHash: value.plan_session_hash,
    wallet: value.wallet,
    chainId: value.chain_id,
    action: value.action,
    calldataHash: value.calldata_hash,
    prerequisiteStepId: value.prerequisite_step_id,
    status: value.status,
    ttlSeconds: value.ttl_seconds,
    createdAt: value.created_at,
    updatedAt: value.updated_at,
    expiresAt: value.expires_at,
    schemaVersion: value.schema_version
  });
}

function parseTransactionRow(row: unknown): EconomicTransactionObservation {
  const value = transactionRowSchema.parse(row);
  return economicTransactionObservationSchema.parse({
    observationId: value.observation_id,
    environment: value.environment,
    chainId: value.chain_id,
    transactionHash: value.transaction_hash,
    planId: value.plan_id,
    stepId: value.step_id,
    sender: value.sender,
    nonce: value.nonce,
    action: value.action,
    assetId: value.asset_id,
    exactInput: value.exact_input,
    status: value.status,
    blockNumber: value.block_number,
    blockHash: value.block_hash,
    replacementTransactionHash: value.replacement_transaction_hash,
    replacementCompatibility: value.replacement_compatibility,
    dropCancellationKind: value.drop_cancellation_kind,
    cancellationTransactionHash: value.cancellation_transaction_hash,
    confirmations: value.confirmations,
    requiredConfirmations: value.required_confirmations,
    source: value.source,
    observedAt: value.observed_at,
    schemaVersion: value.schema_version
  });
}

function parseLogProjectionRow(row: unknown): EconomicLogProjection {
  const value = logProjectionRowSchema.parse(row);
  return economicLogProjectionSchema.parse({
    projectionId: value.projection_id,
    environment: value.environment,
    chainId: value.chain_id,
    contractAddress: value.contract_address,
    contractCodeHash: value.contract_code_hash,
    transactionHash: value.transaction_hash,
    blockNumber: value.block_number,
    blockHash: value.block_hash,
    logIndex: value.log_index,
    eventName: value.event_name,
    assetId: value.asset_id,
    action: value.action,
    wallet: value.wallet,
    exactInput: value.exact_input,
    outputAmount: value.output_amount,
    finality: value.finality,
    confirmations: value.confirmations,
    requiredConfirmations: value.required_confirmations,
    source: value.source,
    observedAt: value.observed_at,
    finalizedAt: value.finalized_at,
    schemaVersion: value.schema_version
  });
}

function parseCheckpointRow(row: unknown): EconomicProjectionCheckpoint {
  const value = checkpointRowSchema.parse(row);
  return economicProjectionCheckpointSchema.parse({
    environment: value.environment,
    chainId: value.chain_id,
    sourceId: value.source_id,
    nextBlock: value.next_block,
    anchorBlock: value.anchor_block,
    anchorHash: value.anchor_hash,
    updatedAt: value.updated_at,
    schemaVersion: value.schema_version
  });
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const planStepSelection = `
  plan_id, step_id, plan_session_hash, wallet, chain_id, action,
  calldata_hash, prerequisite_step_id, status, created_at, updated_at,
  expires_at, ttl_seconds, schema_version
`;
const transactionSelection = `
  observation_id, environment, chain_id, transaction_hash, plan_id, step_id,
  sender, nonce::text as nonce, action, asset_id, exact_input, status,
  block_number::text as block_number, block_hash, replacement_transaction_hash,
  replacement_compatibility, drop_cancellation_kind,
  cancellation_transaction_hash, confirmations::text as confirmations,
  required_confirmations::text as required_confirmations, source, observed_at,
  schema_version
`;
const logProjectionSelection = `
  projection_id, environment, chain_id, contract_address, contract_code_hash,
  transaction_hash, block_number::text as block_number, block_hash, log_index,
  event_name, asset_id, action, wallet, exact_input, output_amount, finality,
  confirmations::text as confirmations,
  required_confirmations::text as required_confirmations, source, observed_at,
  finalized_at, schema_version
`;
const checkpointSelection = `
  environment, chain_id, source_id, next_block::text as next_block,
  anchor_block::text as anchor_block, anchor_hash, updated_at, schema_version
`;

export class PostgresEconomicEventRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async savePlanStepState(
    input: EconomicPlanStepState
  ): Promise<EconomicPlanStepState> {
    const state = economicPlanStepStateSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const currentRows = await transaction.unsafe(
        `select ${planStepSelection}
         from economic_plan_step_state
         where plan_id = $1 and step_id = $2
         for update`,
        [state.planId, state.stepId]
      );
      if (!currentRows[0]) {
        if (state.status !== 'prepared') {
          throw new Error('Economic plan step must begin in prepared state.');
        }
        const rows = await transaction`
          insert into economic_plan_step_state (
            plan_id, step_id, plan_session_hash, wallet, chain_id, action,
            calldata_hash, prerequisite_step_id, status, created_at, updated_at,
            expires_at, ttl_seconds, schema_version
          ) values (
            ${state.planId}, ${state.stepId}, ${state.planSessionHash},
            ${state.wallet}, ${state.chainId}, ${state.action},
            ${state.calldataHash}, ${state.prerequisiteStepId}, ${state.status},
            ${state.createdAt}, ${state.updatedAt}, ${state.expiresAt},
            ${state.ttlSeconds}, ${state.schemaVersion}
          )
          returning ${transaction.unsafe(planStepSelection)}
        `;
        return parsePlanStepRow(rows[0]);
      }
      const current = parsePlanStepRow(currentRows[0]);
      if (sameValue(current, state)) return current;
      const bindingsMatch =
        current.planSessionHash === state.planSessionHash &&
        sameHex(current.wallet, state.wallet) &&
        current.chainId === state.chainId &&
        current.action === state.action &&
        sameHex(current.calldataHash, state.calldataHash) &&
        current.prerequisiteStepId === state.prerequisiteStepId &&
        current.ttlSeconds === state.ttlSeconds &&
        current.createdAt === state.createdAt &&
        current.expiresAt === state.expiresAt &&
        current.schemaVersion === state.schemaVersion;
      if (
        !bindingsMatch ||
        current.status !== 'prepared' ||
        state.status === 'prepared'
      ) {
        throw new Error(
          'Economic plan step transition conflicts with retained state.'
        );
      }
      const rows = await transaction`
        update economic_plan_step_state set
          status = ${state.status},
          updated_at = ${state.updatedAt}
        where plan_id = ${state.planId} and step_id = ${state.stepId}
        returning ${transaction.unsafe(planStepSelection)}
      `;
      return parsePlanStepRow(rows[0]);
    });
  }

  public async findActivePlanStep(input: {
    planId: string;
    stepId: string;
    planSessionHash: string;
    now: string;
  }): Promise<EconomicPlanStepState | null> {
    const query = z
      .object({
        planId: canonicalEvmBytes32Schema,
        stepId: publicIdentifierSchema,
        planSessionHash: canonicalHashSchema,
        now: canonicalIsoDateTimeSchema
      })
      .strict()
      .parse(input);
    const rows = await this.#sql.unsafe(
      `select ${planStepSelection}
       from economic_plan_step_state
       where plan_id = $1
         and step_id = $2
         and plan_session_hash = $3
         and expires_at > $4
       limit 1`,
      [query.planId, query.stepId, query.planSessionHash, query.now]
    );
    return rows[0] ? parsePlanStepRow(rows[0]) : null;
  }

  public async deleteExpiredPlanSteps(now: string): Promise<number> {
    const validNow = canonicalIsoDateTimeSchema.parse(now);
    const rows = await this.#sql`
      delete from economic_plan_step_state
      where expires_at <= ${validNow}
      returning plan_id
    `;
    return rows.length;
  }

  public async appendTransactionObservation(
    input: EconomicTransactionObservation
  ): Promise<EconomicTransactionObservation> {
    const observation = economicTransactionObservationSchema.parse(input);
    const rows = await this.#sql`
      insert into economic_transaction_observation (
        observation_id, environment, chain_id, transaction_hash, plan_id,
        step_id, sender, nonce, action, asset_id, exact_input, status,
        block_number, block_hash, replacement_transaction_hash,
        replacement_compatibility, drop_cancellation_kind,
        cancellation_transaction_hash, confirmations, required_confirmations,
        source, observed_at, schema_version
      ) values (
        ${observation.observationId}, ${observation.environment},
        ${observation.chainId}, ${observation.transactionHash},
        ${observation.planId}, ${observation.stepId}, ${observation.sender},
        ${observation.nonce}, ${observation.action}, ${observation.assetId},
        ${observation.exactInput}, ${observation.status},
        ${observation.blockNumber}, ${observation.blockHash},
        ${observation.replacementTransactionHash},
        ${observation.replacementCompatibility},
        ${observation.dropCancellationKind},
        ${observation.cancellationTransactionHash},
        ${observation.confirmations},
        ${observation.requiredConfirmations}, ${observation.source},
        ${observation.observedAt}, ${observation.schemaVersion}
      )
      on conflict (observation_id) do nothing
      returning ${this.#sql.unsafe(transactionSelection)}
    `;
    if (rows[0]) return parseTransactionRow(rows[0]);
    const existing = await this.#sql.unsafe(
      `select ${transactionSelection}
       from economic_transaction_observation
       where observation_id = $1
       limit 1`,
      [observation.observationId]
    );
    const parsed = existing[0] ? parseTransactionRow(existing[0]) : null;
    if (!parsed || !sameValue(parsed, observation)) {
      throw new Error(
        'Transaction observation identity conflicts with retained evidence.'
      );
    }
    return parsed;
  }

  public async listTransactionObservations(
    transactionHash: string
  ): Promise<EconomicTransactionObservation[]> {
    const validHash = canonicalEvmBytes32Schema.parse(transactionHash);
    const rows = await this.#sql.unsafe(
      `select ${transactionSelection}
       from economic_transaction_observation
       where lower(transaction_hash) = lower($1)
       order by observed_at asc, observation_id asc`,
      [validHash]
    );
    return rows.map(parseTransactionRow);
  }

  public async initializeCheckpoint(
    input: EconomicProjectionCheckpoint
  ): Promise<EconomicProjectionCheckpoint> {
    const checkpoint = economicProjectionCheckpointSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const rows = await transaction`
        insert into economic_projection_checkpoint (
          environment, chain_id, source_id, next_block, anchor_block,
          anchor_hash, updated_at, schema_version
        ) values (
          ${checkpoint.environment}, ${checkpoint.chainId},
          ${checkpoint.sourceId}, ${checkpoint.nextBlock},
          ${checkpoint.anchorBlock}, ${checkpoint.anchorHash},
          ${checkpoint.updatedAt}, ${checkpoint.schemaVersion}
        )
        on conflict (environment, chain_id, source_id) do nothing
        returning ${transaction.unsafe(checkpointSelection)}
      `;
      let current: EconomicProjectionCheckpoint;
      if (rows[0]) {
        current = parseCheckpointRow(rows[0]);
      } else {
        const existing = await transaction.unsafe(
          `select ${checkpointSelection}
           from economic_projection_checkpoint
           where environment = $1 and chain_id = $2 and source_id = $3
           limit 1`,
          [checkpoint.environment, checkpoint.chainId, checkpoint.sourceId]
        );
        current = parseCheckpointRow(existing[0]);
        if (!sameValue(current, checkpoint)) {
          throw new Error(
            'Economic projection checkpoint is initialized differently.'
          );
        }
      }
      await this.#insertCheckpointHistory(transaction, current);
      return current;
    });
  }

  public async findCheckpoint(
    environment: 'testnet' | 'mainnet',
    chainId: 46630 | 4663,
    sourceId: string
  ): Promise<EconomicProjectionCheckpoint | null> {
    const key = z
      .object({
        environment: economicEnvironmentSchema,
        chainId: economicChainIdSchema,
        sourceId: publicIdentifierSchema
      })
      .strict()
      .superRefine(environmentMatchesChain)
      .parse({ environment, chainId, sourceId });
    const rows = await this.#sql.unsafe(
      `select ${checkpointSelection}
       from economic_projection_checkpoint
       where environment = $1 and chain_id = $2 and source_id = $3
       limit 1`,
      [key.environment, key.chainId, key.sourceId]
    );
    return rows[0] ? parseCheckpointRow(rows[0]) : null;
  }

  async #insertProjection(
    transaction: postgres.TransactionSql<Record<string, never>>,
    projection: EconomicLogProjection
  ): Promise<EconomicLogProjection> {
    const rows = await transaction`
      insert into economic_log_projection (
        projection_id, environment, chain_id, contract_address,
        contract_code_hash, transaction_hash, block_number, block_hash,
        log_index, event_name, asset_id, action, wallet, exact_input,
        output_amount, finality, confirmations, required_confirmations, source,
        observed_at, finalized_at, schema_version
      ) values (
        ${projection.projectionId}, ${projection.environment},
        ${projection.chainId}, ${projection.contractAddress},
        ${projection.contractCodeHash}, ${projection.transactionHash},
        ${projection.blockNumber}, ${projection.blockHash},
        ${projection.logIndex}, ${projection.eventName}, ${projection.assetId},
        ${projection.action}, ${projection.wallet}, ${projection.exactInput},
        ${projection.outputAmount}, ${projection.finality},
        ${projection.confirmations}, ${projection.requiredConfirmations},
        ${projection.source}, ${projection.observedAt}, ${projection.finalizedAt},
        ${projection.schemaVersion}
      )
      on conflict (projection_id) do nothing
      returning ${transaction.unsafe(logProjectionSelection)}
    `;
    if (rows[0]) return parseLogProjectionRow(rows[0]);
    const existing = await transaction.unsafe(
      `select ${logProjectionSelection}
       from economic_log_projection
       where projection_id = $1
       limit 1`,
      [projection.projectionId]
    );
    const parsed = existing[0] ? parseLogProjectionRow(existing[0]) : null;
    if (!parsed || !sameValue(parsed, projection)) {
      throw new Error(
        'Economic log identity conflicts with retained evidence.'
      );
    }
    return parsed;
  }

  async #insertCheckpointHistory(
    transaction: postgres.TransactionSql<Record<string, never>>,
    checkpoint: EconomicProjectionCheckpoint
  ): Promise<void> {
    await transaction`
      insert into economic_projection_checkpoint_history (
        environment, chain_id, source_id, next_block, anchor_block,
        anchor_hash, updated_at, schema_version
      ) values (
        ${checkpoint.environment}, ${checkpoint.chainId}, ${checkpoint.sourceId},
        ${checkpoint.nextBlock}, ${checkpoint.anchorBlock},
        ${checkpoint.anchorHash}, ${checkpoint.updatedAt},
        ${checkpoint.schemaVersion}
      )
      on conflict (
        environment, chain_id, source_id, next_block, anchor_block,
        anchor_hash, updated_at
      ) do nothing
    `;
  }

  public async appendLogProjection(
    input: EconomicLogProjection
  ): Promise<EconomicLogProjection> {
    return (await this.appendLogProjections([input]))[0]!;
  }

  public async appendLogProjections(
    input: EconomicLogProjection[]
  ): Promise<EconomicLogProjection[]> {
    if (!Array.isArray(input) || input.length < 1 || input.length > 10_000) {
      throw new Error('Economic log projection batch is invalid.');
    }
    const projections = input.map((projection) =>
      economicLogProjectionSchema.parse(projection)
    );
    if (
      new Set(projections.map(({ projectionId }) => projectionId)).size !==
      projections.length
    ) {
      throw new Error('Economic log projection batch contains duplicates.');
    }
    return this.#sql.begin(async (transaction) => {
      const retained: EconomicLogProjection[] = [];
      for (const projection of projections) {
        retained.push(await this.#insertProjection(transaction, projection));
      }
      return retained;
    });
  }

  public async commitProjectionBatch(
    input: EconomicProjectionBatch
  ): Promise<EconomicProjectionCheckpoint> {
    const batch = economicProjectionBatchSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const rows = await transaction.unsafe(
        `select ${checkpointSelection}
         from economic_projection_checkpoint
         where environment = $1 and chain_id = $2 and source_id = $3
         for update`,
        [
          batch.checkpoint.environment,
          batch.checkpoint.chainId,
          batch.checkpoint.sourceId
        ]
      );
      if (!rows[0])
        throw new Error('Economic projection checkpoint is not initialized.');
      const current = parseCheckpointRow(rows[0]);
      if (current.nextBlock !== batch.expectedNextBlock) {
        if (!sameValue(current, batch.checkpoint)) {
          throw new Error(
            'Economic projection checkpoint changed before commit.'
          );
        }
        for (const projection of batch.projections) {
          await this.#insertProjection(transaction, projection);
        }
        await this.#insertCheckpointHistory(transaction, current);
        return current;
      }
      if (
        Date.parse(batch.checkpoint.updatedAt) <= Date.parse(current.updatedAt)
      ) {
        throw new Error('Economic projection checkpoint time must advance.');
      }
      for (const projection of batch.projections) {
        await this.#insertProjection(transaction, projection);
      }
      const updated = await transaction`
        update economic_projection_checkpoint set
          next_block = ${batch.checkpoint.nextBlock},
          anchor_block = ${batch.checkpoint.anchorBlock},
          anchor_hash = ${batch.checkpoint.anchorHash},
          updated_at = ${batch.checkpoint.updatedAt},
          schema_version = ${batch.checkpoint.schemaVersion}
        where environment = ${batch.checkpoint.environment}
          and chain_id = ${batch.checkpoint.chainId}
          and source_id = ${batch.checkpoint.sourceId}
        returning ${transaction.unsafe(checkpointSelection)}
      `;
      const next = parseCheckpointRow(updated[0]);
      await this.#insertCheckpointHistory(transaction, next);
      return next;
    });
  }

  public async rewindProjection(
    input: EconomicProjectionRewind
  ): Promise<EconomicProjectionCheckpoint> {
    const rewind = economicProjectionRewindSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const rows = await transaction.unsafe(
        `select ${checkpointSelection}
         from economic_projection_checkpoint
         where environment = $1 and chain_id = $2 and source_id = $3
         for update`,
        [
          rewind.checkpoint.environment,
          rewind.checkpoint.chainId,
          rewind.checkpoint.sourceId
        ]
      );
      if (!rows[0])
        throw new Error('Economic projection checkpoint is not initialized.');
      const current = parseCheckpointRow(rows[0]);
      if (current.nextBlock !== rewind.expectedNextBlock) {
        if (!sameValue(current, rewind.checkpoint)) {
          throw new Error(
            'Economic projection checkpoint changed before rewind.'
          );
        }
        for (const projection of rewind.orphanedProjections) {
          await this.#insertProjection(transaction, projection);
        }
        await this.#insertCheckpointHistory(transaction, current);
        return current;
      }
      if (
        Date.parse(rewind.checkpoint.updatedAt) <= Date.parse(current.updatedAt)
      ) {
        throw new Error('Economic projection rewind time must advance.');
      }
      for (const projection of rewind.orphanedProjections) {
        await this.#insertProjection(transaction, projection);
      }
      const updated = await transaction`
        update economic_projection_checkpoint set
          next_block = ${rewind.checkpoint.nextBlock},
          anchor_block = ${rewind.checkpoint.anchorBlock},
          anchor_hash = ${rewind.checkpoint.anchorHash},
          updated_at = ${rewind.checkpoint.updatedAt},
          schema_version = ${rewind.checkpoint.schemaVersion}
        where environment = ${rewind.checkpoint.environment}
          and chain_id = ${rewind.checkpoint.chainId}
          and source_id = ${rewind.checkpoint.sourceId}
        returning ${transaction.unsafe(checkpointSelection)}
      `;
      const next = parseCheckpointRow(updated[0]);
      await this.#insertCheckpointHistory(transaction, next);
      return next;
    });
  }

  public async listCheckpointHistory(input: {
    environment: 'testnet' | 'mainnet';
    chainId: 46630 | 4663;
    sourceId: string;
    limit: number;
  }): Promise<EconomicProjectionCheckpoint[]> {
    const query = z
      .object({
        environment: economicEnvironmentSchema,
        chainId: economicChainIdSchema,
        sourceId: publicIdentifierSchema,
        limit: z.number().int().min(1).max(1_000)
      })
      .strict()
      .superRefine(environmentMatchesChain)
      .parse(input);
    const rows = await this.#sql.unsafe(
      `select ${checkpointSelection}
       from economic_projection_checkpoint_history
       where environment = $1 and chain_id = $2 and source_id = $3
       order by updated_at desc, history_id desc
       limit $4`,
      [query.environment, query.chainId, query.sourceId, query.limit]
    );
    return rows.map(parseCheckpointRow);
  }

  public async listLogProjections(input: {
    environment: 'testnet' | 'mainnet';
    chainId: 46630 | 4663;
    fromBlock: string;
  }): Promise<EconomicLogProjection[]> {
    const query = z
      .object({
        environment: economicEnvironmentSchema,
        chainId: economicChainIdSchema,
        fromBlock: boundedUnsignedIntegerSchema
      })
      .strict()
      .superRefine(environmentMatchesChain)
      .parse(input);
    const rows = await this.#sql.unsafe(
      `select ${logProjectionSelection}
       from economic_log_projection
       where environment = $1 and chain_id = $2 and block_number >= $3
       order by block_number asc, log_index asc, transaction_hash asc,
         observed_at asc, projection_id asc`,
      [query.environment, query.chainId, query.fromBlock]
    );
    return rows.map(parseLogProjectionRow);
  }

  public async listPendingLogProjections(input: {
    environment: 'testnet' | 'mainnet';
    chainId: 46630 | 4663;
    limit: number;
  }): Promise<EconomicLogProjection[]> {
    const query = z
      .object({
        environment: economicEnvironmentSchema,
        chainId: economicChainIdSchema,
        limit: z.number().int().min(1).max(10_000)
      })
      .strict()
      .superRefine(environmentMatchesChain)
      .parse(input);
    const rows = await this.#sql.unsafe(
      `with latest as (
         select distinct on (
           lower(contract_address), lower(transaction_hash), block_number,
           lower(block_hash), log_index
         ) ${logProjectionSelection}
         from economic_log_projection
         where environment = $1 and chain_id = $2
         order by lower(contract_address), lower(transaction_hash),
           block_number, lower(block_hash), log_index, observed_at desc,
           projection_id desc
       )
       select * from latest
       where finality = 'pending'
       order by block_number asc, log_index asc, transaction_hash asc,
         observed_at asc, projection_id asc
       limit $3`,
      [query.environment, query.chainId, query.limit]
    );
    return rows.map(parseLogProjectionRow);
  }
}

export interface EconomicEventRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresEconomicEventRepository;
}

export function connectEconomicEventRepository(
  databaseUrl: string
): EconomicEventRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresEconomicEventRepository(sql),
    close: async () => sql.end()
  };
}
