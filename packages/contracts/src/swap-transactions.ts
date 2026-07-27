import { encodeFunctionData, keccak256 } from 'viem';
import { z } from 'zod';
import {
  createTrackBActionPreflightSchemas,
  type TrackBActionPreflightRequest,
  type TrackBActionPreflightResult
} from './action-preflight.js';
import {
  economicEnvironmentSchema,
  evmBytes32Schema,
  type EconomicEnvironment
} from './economic.js';
import { isoDateTimeSchema, publicIdentifierSchema } from './manifests.js';
import {
  economicReleaseStateObservationSchema,
  type EconomicReleaseStateObservation
} from './economic-release.js';
import {
  createTrackBRouterSchemas,
  selectTrackBAllowanceStrategy,
  trackBRouterPolicySchema,
  type TrackBAllowanceEvidence,
  type TrackBDexCalldataCodec,
  type TrackBErrorReason,
  type TrackBQuoteRequest,
  type TrackBQuoteResult,
  type TrackBQuoteSelection,
  type TrackBRouterPolicy,
  type TrackBTransactionPlan
} from './track-b-router.js';

const maximumInputDepth = 12;
const maximumInputProperties = 2000;
const zeroBytes32 = `0x${'0'.repeat(64)}`;
const codecKeys = ['venueId', 'adapterId', 'decode', 'encode'] as const;
const approveAbi = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' }
    ],
    outputs: [{ name: '', type: 'bool' }]
  }
] as const;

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
      throw new Error('Swap preparation input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Swap preparation input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Swap preparation input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Swap preparation input exceeds the property bound.');
  }
  for (const key of keys) {
    if (typeof key === 'symbol') {
      throw new Error('Swap preparation input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Swap preparation input contains an unsafe property.');
    }
    if (!(isArray && key === 'length')) {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  }
  active.delete(value);
}

function inspectAndClone(input: unknown): unknown {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(input);
}

const nonzeroBytes32Schema = evmBytes32Schema.refine(
  (value) => value.toLowerCase() !== zeroBytes32
);
const baseIdentifierShape = {
  planId: nonzeroBytes32Schema,
  swapStepId: publicIdentifierSchema,
  schemaVersion: z.literal('1.0.0')
} as const;
const identifiersSchema = z.discriminatedUnion('strategy', [
  z
    .object({
      strategy: z.literal('swap_only'),
      ...baseIdentifierShape
    })
    .strict(),
  z
    .object({
      strategy: z.literal('approve_exact_then_swap'),
      ...baseIdentifierShape,
      approveStepId: publicIdentifierSchema
    })
    .strict(),
  z
    .object({
      strategy: z.literal('reset_approve_exact_then_swap'),
      ...baseIdentifierShape,
      resetStepId: publicIdentifierSchema,
      approveStepId: publicIdentifierSchema
    })
    .strict()
]);

export type TrackBSwapPlanIdentifiers = z.infer<typeof identifiersSchema>;

type DeepReadonly<Value> = Value extends (...arguments_: never[]) => unknown
  ? Value
  : Value extends readonly unknown[]
    ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
    : Value extends object
      ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
      : Value;

export type TrackBSwapPlanPreparationInput = Readonly<{
  environment: EconomicEnvironment;
  policy: DeepReadonly<TrackBRouterPolicy>;
  quoteRequest: DeepReadonly<TrackBQuoteRequest>;
  quoteResult: DeepReadonly<TrackBQuoteResult>;
  selection: DeepReadonly<TrackBQuoteSelection>;
  preflightRequest: DeepReadonly<TrackBActionPreflightRequest>;
  preflightResult: DeepReadonly<TrackBActionPreflightResult>;
  releaseState: DeepReadonly<EconomicReleaseStateObservation>;
  allowanceObservation: DeepReadonly<TrackBAllowanceEvidence>;
  identifiers: DeepReadonly<TrackBSwapPlanIdentifiers>;
  createdAt: string;
  expiresAt: string;
  schemaVersion: '1.0.0';
}>;

export type TrackBSwapPlanPreparationResult = Readonly<
  | { ok: true; value: TrackBTransactionPlan }
  | { ok: false; error: Readonly<{ reason: TrackBErrorReason }> }
>;

function failure(reason: TrackBErrorReason): TrackBSwapPlanPreparationResult {
  return deepFreeze({ ok: false as const, error: { reason } });
}

function parseCodec(codec: TrackBDexCalldataCodec): TrackBDexCalldataCodec {
  if (
    typeof codec !== 'object' ||
    codec === null ||
    Array.isArray(codec) ||
    Reflect.getPrototypeOf(codec) !== Object.prototype
  ) {
    throw new Error('Swap calldata codec must be a plain object.');
  }
  const keys = Reflect.ownKeys(codec);
  if (
    keys.length !== codecKeys.length ||
    codecKeys.some((key) => !keys.includes(key))
  ) {
    throw new Error('Swap calldata codec has unknown or missing fields.');
  }
  for (const key of codecKeys) {
    const descriptor = Reflect.getOwnPropertyDescriptor(codec, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      throw new Error('Swap calldata codec contains an unsafe property.');
    }
  }
  if (
    typeof codec.decode !== 'function' ||
    typeof codec.encode !== 'function'
  ) {
    throw new Error('Swap calldata codec functions are missing.');
  }
  return {
    venueId: publicIdentifierSchema.parse(codec.venueId),
    adapterId: publicIdentifierSchema.parse(codec.adapterId),
    decode: codec.decode.bind(codec),
    encode: codec.encode.bind(codec)
  };
}

function parseTrustedTime(value: Date): string {
  if (
    !(value instanceof Date) ||
    Reflect.getPrototypeOf(value) !== Date.prototype ||
    !Number.isFinite(value.getTime())
  ) {
    throw new Error('Swap preparation trusted time is invalid.');
  }
  return value.toISOString();
}

function approvalStep(input: {
  stepId: string;
  prerequisiteStepId: string | null;
  wallet: string;
  token: string;
  spender: string;
  kind: 'approve_reset' | 'approve_exact';
  amount: string;
}) {
  const data = encodeFunctionData({
    abi: approveAbi,
    functionName: 'approve',
    args: [input.spender as `0x${string}`, BigInt(input.amount)]
  });
  return {
    stepId: input.stepId,
    prerequisiteStepId: input.prerequisiteStepId,
    from: input.wallet,
    to: input.token,
    value: '0x0',
    selector: '0x095ea7b3',
    data,
    calldataHash: keccak256(data),
    kind: input.kind,
    spender: input.spender,
    amount: input.amount
  };
}

export function prepareTrackBSwapTransactionPlan(
  input: unknown,
  calldataCodec: TrackBDexCalldataCodec,
  currentTime: Date
): TrackBSwapPlanPreparationResult {
  try {
    const trustedTime = parseTrustedTime(currentTime);
    const envelope = z
      .object({
        environment: economicEnvironmentSchema,
        policy: z.unknown(),
        quoteRequest: z.unknown(),
        quoteResult: z.unknown(),
        selection: z.unknown(),
        preflightRequest: z.unknown(),
        preflightResult: z.unknown(),
        releaseState: z.unknown(),
        allowanceObservation: z.unknown(),
        identifiers: z.unknown(),
        createdAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .parse(inspectAndClone(input));
    const policy = trackBRouterPolicySchema.parse(envelope.policy);
    const routerSchemas = createTrackBRouterSchemas(
      envelope.environment,
      policy
    );
    const preflightSchemas = createTrackBActionPreflightSchemas(
      envelope.environment,
      policy
    );
    const quoteRequest = routerSchemas.quoteRequestSchema.parse(
      envelope.quoteRequest
    );
    const quoteResult = routerSchemas
      .quoteResultForRequestSchema(quoteRequest)
      .parse(envelope.quoteResult);
    const availableQuoteIds = quoteResult.quotes.flatMap((quote) =>
      quote.status === 'available' ? [quote.quoteId] : []
    );
    if (new Set(availableQuoteIds).size !== availableQuoteIds.length) {
      return failure('request_mismatch');
    }
    const selection = routerSchemas
      .quoteSelectionForResultSchema(quoteRequest, quoteResult)
      .parse(envelope.selection);
    const preflightRequest = preflightSchemas.requestSchema.parse(
      envelope.preflightRequest
    );
    const preflightResult = preflightSchemas
      .responseForRequestSchema(preflightRequest)
      .parse(envelope.preflightResult);
    const releaseState = economicReleaseStateObservationSchema.parse(
      envelope.releaseState
    );
    if (
      envelope.createdAt !== trustedTime ||
      releaseState.releaseId !== preflightResult.economicReleaseId ||
      releaseState.track !== 'track_b' ||
      releaseState.environment !== envelope.environment ||
      releaseState.chainId !== quoteRequest.chainId ||
      releaseState.policyId !== policy.policyId ||
      releaseState.policyVersion !== policy.policyVersion ||
      releaseState.state.state !== 'entry_and_exit' ||
      !releaseState.state.newEntryAllowed ||
      Date.parse(releaseState.observedAt) > Date.parse(trustedTime) ||
      Date.parse(releaseState.expiresAt) <= Date.parse(trustedTime) ||
      Date.parse(preflightResult.checkedAt) <
        Date.parse(releaseState.observedAt) ||
      Date.parse(preflightResult.expiresAt) > Date.parse(releaseState.expiresAt)
    ) {
      return failure('request_mismatch');
    }
    if (preflightResult.status !== 'available') {
      return failure('prerequisite_incomplete');
    }
    const allowanceObservation = routerSchemas.allowanceObservationSchema.parse(
      envelope.allowanceObservation
    );
    if (
      Date.parse(quoteResult.comparisonObservedAt) > Date.parse(trustedTime) ||
      Date.parse(quoteResult.comparisonExpiresAt) <= Date.parse(trustedTime) ||
      Date.parse(selection.selectedAt) > Date.parse(trustedTime) ||
      Date.parse(preflightResult.checkedAt) > Date.parse(trustedTime) ||
      Date.parse(preflightResult.expiresAt) <= Date.parse(trustedTime) ||
      Date.parse(allowanceObservation.observedAt) > Date.parse(trustedTime) ||
      Date.parse(allowanceObservation.expiresAt) <= Date.parse(trustedTime) ||
      Date.parse(envelope.expiresAt) <= Date.parse(trustedTime)
    ) {
      return failure('request_mismatch');
    }
    const allowanceStrategy = selectTrackBAllowanceStrategy(
      allowanceObservation,
      quoteRequest.exactInput
    );
    if (allowanceStrategy.status === 'blocked') {
      return failure(allowanceStrategy.reason);
    }
    const identifiers = identifiersSchema.parse(envelope.identifiers);
    if (identifiers.strategy !== allowanceStrategy.strategy) {
      return failure('request_mismatch');
    }
    const codec = parseCodec(calldataCodec);
    const selectedQuote = quoteResult.quotes.find(
      (quote) => quote.venueId === selection.venueId
    );
    const venue = policy.approvedVenues.find(
      (candidate) => candidate.venueId === selection.venueId
    );
    if (
      selectedQuote?.status !== 'available' ||
      venue === undefined ||
      codec.venueId !== venue.venueId ||
      codec.adapterId !== venue.adapterId
    ) {
      return failure('request_mismatch');
    }
    const observation = preflightResult.observations[0];
    const obligation = preflightResult.obligations[0];
    if (observation === undefined || obligation === undefined) {
      return failure('prerequisite_incomplete');
    }

    const steps: Array<Record<string, unknown>> = [];
    let prerequisiteStepId: string | null = null;
    if (identifiers.strategy === 'reset_approve_exact_then_swap') {
      steps.push(
        approvalStep({
          stepId: identifiers.resetStepId,
          prerequisiteStepId,
          wallet: quoteRequest.wallet,
          token: quoteRequest.tokenIn,
          spender: selectedQuote.spender,
          kind: 'approve_reset',
          amount: '0'
        })
      );
      prerequisiteStepId = identifiers.resetStepId;
    }
    if (identifiers.strategy !== 'swap_only') {
      steps.push(
        approvalStep({
          stepId: identifiers.approveStepId,
          prerequisiteStepId,
          wallet: quoteRequest.wallet,
          token: quoteRequest.tokenIn,
          spender: selectedQuote.spender,
          kind: 'approve_exact',
          amount: quoteRequest.exactInput
        })
      );
      prerequisiteStepId = identifiers.approveStepId;
    }
    const swapArguments = {
      tokenIn: quoteRequest.tokenIn,
      tokenOut: quoteRequest.tokenOut,
      exactInput: quoteRequest.exactInput,
      minimumOutput: selectedQuote.minimumOutput,
      recipient: quoteRequest.wallet,
      refundRecipient: quoteRequest.wallet,
      deadline: quoteRequest.deadline
    };
    const swapData = codec.encode(swapArguments);
    steps.push({
      stepId: identifiers.swapStepId,
      prerequisiteStepId,
      from: quoteRequest.wallet,
      to: selectedQuote.router,
      value: '0x0',
      selector: venue.swapSelector,
      data: swapData,
      calldataHash: keccak256(swapData),
      kind: 'swap',
      adapterId: selectedQuote.adapterId,
      tokenIn: quoteRequest.tokenIn,
      tokenOut: quoteRequest.tokenOut,
      exactInput: quoteRequest.exactInput,
      minimumOutput: selectedQuote.minimumOutput,
      recipient: quoteRequest.wallet,
      refundRecipient: quoteRequest.wallet,
      deadline: quoteRequest.deadline
    });

    const plan = {
      planId: identifiers.planId,
      wallet: quoteRequest.wallet,
      chainId: quoteRequest.chainId,
      action: 'swap',
      assetId: quoteRequest.assetId,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      requestFingerprint: quoteResult.requestFingerprint,
      quoteId: selectedQuote.quoteId,
      selectionId: selection.selectionId,
      venueId: selection.venueId,
      tokenIn: quoteRequest.tokenIn,
      tokenOut: quoteRequest.tokenOut,
      exactInput: quoteRequest.exactInput,
      slippageBps: quoteRequest.slippageBps,
      minimumOutput: selectedQuote.minimumOutput,
      deadline: quoteRequest.deadline,
      recipient: quoteRequest.wallet,
      refundRecipient: quoteRequest.wallet,
      preflightId: preflightResult.actionId,
      preflightCheckedAt: preflightResult.checkedAt,
      preflightExpiresAt: preflightResult.expiresAt,
      releaseId: preflightResult.economicReleaseId,
      balanceReference: {
        wallet: observation.wallet,
        chainId: observation.chainId,
        token: obligation.token,
        requiredAmount: obligation.amount,
        spendableBalance: observation.spendableBalance,
        blockNumber: observation.blockNumber,
        blockHash: observation.blockHash,
        source: 'public_rpc',
        observedAt: observation.observedAt,
        expiresAt: observation.expiresAt,
        sufficient: true
      },
      allowanceReference: {
        wallet: allowanceObservation.wallet,
        chainId: allowanceObservation.chainId,
        token: allowanceObservation.token,
        spender: allowanceObservation.spender,
        allowance: allowanceObservation.allowance,
        behavior: allowanceObservation.behavior,
        blockNumber: allowanceObservation.blockNumber,
        blockHash: allowanceObservation.blockHash,
        observedAt: allowanceObservation.observedAt,
        expiresAt: allowanceObservation.expiresAt
      },
      createdAt: envelope.createdAt,
      expiresAt: envelope.expiresAt,
      steps,
      schemaVersion: '1.0.0'
    };
    const validated = preflightSchemas
      .transactionPlanForPreflightSchema({
        quoteRequest,
        quoteResult,
        selection,
        preflightRequest,
        preflightResult,
        allowanceObservation,
        calldataCodec: codec
      })
      .parse(plan);
    return deepFreeze({ ok: true as const, value: validated });
  } catch {
    return failure('request_mismatch');
  }
}
