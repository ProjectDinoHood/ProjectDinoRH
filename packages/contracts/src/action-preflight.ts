import { z } from 'zod';
import {
  evmBytes32Schema,
  positiveDecimalStringSchema,
  unsignedDecimalStringSchema,
  type EconomicEnvironment
} from './economic.js';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';
import {
  createTrackBRouterPlanInternals,
  type TrackBDexCalldataCodec
} from './track-b-router.js';

const maximumInputDepth = 12;
const maximumInputProperties = 2000;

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
      throw new Error('Action preflight input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Action preflight input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Action preflight input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Action preflight input exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Action preflight input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) {
        throw new Error('Action preflight input contains an unsafe property.');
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

function isSameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function createTrackBActionPreflightSchemas(
  environment: EconomicEnvironment,
  policyInput: unknown
) {
  const routerInternals = createTrackBRouterPlanInternals(
    environment,
    policyInput
  );
  const routerSchemas = routerInternals.publicSchemas;
  const { chainId, policy } = routerSchemas;
  const chainIdSchema = z.literal(chainId);
  const exactInputSchema = positiveDecimalStringSchema.refine((value) => {
    const amount = BigInt(value);
    return (
      amount >= BigInt(policy.minimumInput) &&
      amount <= BigInt(policy.maximumInput)
    );
  });
  const policyBinding = {
    policyId: z.literal(policy.policyId),
    policyVersion: z.literal(policy.policyVersion)
  } as const;
  const actionBinding = {
    wallet: evmAddressSchema,
    chainId: chainIdSchema,
    action: z.literal('swap'),
    assetId: z.literal(policy.assetId),
    tokenIn: z.literal(policy.tokenIn),
    exactInput: exactInputSchema,
    requestFingerprint: evmBytes32Schema,
    selectionId: evmBytes32Schema,
    venueId: publicIdentifierSchema,
    quoteId: publicIdentifierSchema,
    slippageBps: z
      .number()
      .int()
      .min(policy.minimumSlippageBps)
      .max(policy.maximumSlippageBps),
    minimumOutput: positiveDecimalStringSchema,
    deadline: isoDateTimeSchema,
    ...policyBinding
  } as const;
  const requestBaseSchema = z
    .object({
      actionId: evmBytes32Schema,
      ...actionBinding,
      referenceBlockNumber: unsignedDecimalStringSchema,
      referenceBlockHash: evmBytes32Schema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      if (
        !policy.approvedVenues.some((venue) => venue.venueId === value.venueId)
      ) {
        addIssue(context, ['venueId'], 'Selected venue is not approved.');
      }
    });
  const requestSchema = hardenedSchema(requestBaseSchema);

  const obligationBaseSchema = z
    .object({
      obligationId: z.literal('obligation:input-token'),
      assetId: z.literal(policy.assetId),
      token: z.literal(policy.tokenIn),
      amount: exactInputSchema,
      balanceKind: z.literal('public_spendable'),
      feeMode: z.literal('not_applicable'),
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
  const obligationsSchema = hardenedSchema(z.tuple([obligationBaseSchema]));
  function obligationsForRequestSchema(requestInput: unknown) {
    const request = requestSchema.parse(requestInput);
    return hardenedSchema(
      z.tuple([
        obligationBaseSchema.extend({ amount: z.literal(request.exactInput) })
      ])
    );
  }

  const observationSchema = z
    .object({
      wallet: evmAddressSchema,
      chainId: chainIdSchema,
      token: z.literal(policy.tokenIn),
      spendableBalance: unsignedDecimalStringSchema,
      blockNumber: unsignedDecimalStringSchema,
      blockHash: evmBytes32Schema,
      source: z.literal('public_rpc'),
      observedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      if (Date.parse(value.observedAt) >= Date.parse(value.expiresAt)) {
        addIssue(
          context,
          ['expiresAt'],
          'Balance observation window is invalid.'
        );
      }
    });
  const balanceObservationSchema = hardenedSchema(observationSchema);

  const responseBaseShape = {
    actionId: evmBytes32Schema,
    ...actionBinding,
    referenceBlockNumber: unsignedDecimalStringSchema,
    referenceBlockHash: evmBytes32Schema,
    obligations: z.tuple([obligationBaseSchema]),
    observations: z.tuple([observationSchema]),
    directorySnapshotId: publicIdentifierSchema,
    economicReleaseId: publicIdentifierSchema,
    checkedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema,
    schemaVersion: z.literal('1.0.0')
  } as const;
  const availableResponseSchema = z
    .object({ status: z.literal('available'), ...responseBaseShape })
    .strict();
  const blockedResponseSchema = z
    .object({
      status: z.literal('blocked'),
      reason: z.enum([
        'balance_unavailable',
        'stale_observation',
        'observation_mismatch',
        'insufficient_balance'
      ]),
      ...responseBaseShape,
      observations: z.union([z.tuple([]), z.tuple([observationSchema])])
    })
    .strict();
  const responseSchema = hardenedSchema(
    z
      .union([availableResponseSchema, blockedResponseSchema])
      .superRefine((value, context) => {
        if (Date.parse(value.checkedAt) >= Date.parse(value.expiresAt)) {
          addIssue(
            context,
            ['expiresAt'],
            'Preflight result window is invalid.'
          );
        }
        const obligation = value.obligations[0];
        const observation = value.observations[0];
        if (observation === undefined) {
          if (
            value.status !== 'blocked' ||
            value.reason !== 'balance_unavailable'
          ) {
            addIssue(
              context,
              ['observations'],
              'Only an unavailable balance may omit its observation.'
            );
          }
          return;
        }
        if (
          Date.parse(observation.observedAt) > Date.parse(value.checkedAt) ||
          Date.parse(value.checkedAt) >= Date.parse(observation.expiresAt) ||
          Date.parse(value.expiresAt) > Date.parse(observation.expiresAt)
        ) {
          addIssue(
            context,
            ['observations', 0, 'expiresAt'],
            'Preflight decision must remain inside the observation window.'
          );
        }
        if (
          obligation.amount !== value.exactInput ||
          !isSameAddress(obligation.token, value.tokenIn)
        ) {
          addIssue(
            context,
            ['obligations', 0],
            'Obligation does not match the exact action input.'
          );
        }
        if (
          !isSameAddress(observation.wallet, value.wallet) ||
          !isSameAddress(observation.token, value.tokenIn) ||
          observation.blockNumber !== value.referenceBlockNumber ||
          observation.blockHash.toLowerCase() !==
            value.referenceBlockHash.toLowerCase()
        ) {
          addIssue(
            context,
            ['observations', 0],
            'Balance observation does not match the action.'
          );
        }
        const sufficient =
          BigInt(observation.spendableBalance) >= BigInt(obligation.amount);
        if (value.status === 'available' && !sufficient) {
          addIssue(
            context,
            ['observations', 0, 'spendableBalance'],
            'Available preflight requires sufficient spendable balance.'
          );
        }
        if (
          value.status === 'blocked' &&
          value.reason === 'insufficient_balance' &&
          sufficient
        ) {
          addIssue(
            context,
            ['reason'],
            'Insufficient-balance result conflicts with the observation.'
          );
        }
      })
  );
  function responseForRequestSchema(requestInput: unknown) {
    const request = requestSchema.parse(requestInput);
    return responseSchema.superRefine((response, context) => {
      if (
        response.actionId !== request.actionId ||
        !isSameAddress(response.wallet, request.wallet) ||
        response.chainId !== request.chainId ||
        response.assetId !== request.assetId ||
        !isSameAddress(response.tokenIn, request.tokenIn) ||
        response.exactInput !== request.exactInput ||
        response.requestFingerprint !== request.requestFingerprint ||
        response.selectionId !== request.selectionId ||
        response.venueId !== request.venueId ||
        response.quoteId !== request.quoteId ||
        response.slippageBps !== request.slippageBps ||
        response.minimumOutput !== request.minimumOutput ||
        response.deadline !== request.deadline ||
        response.referenceBlockNumber !== request.referenceBlockNumber ||
        response.referenceBlockHash.toLowerCase() !==
          request.referenceBlockHash.toLowerCase()
      ) {
        addIssue(
          context,
          [],
          'Preflight response is not bound to its exact request.'
        );
      }
    });
  }
  function transactionPlanForPreflightSchema(input: {
    quoteRequest: unknown;
    quoteResult: unknown;
    selection: unknown;
    preflightRequest: unknown;
    preflightResult: unknown;
    allowanceObservation: unknown;
    calldataCodec: TrackBDexCalldataCodec;
  }) {
    const quoteRequest = routerSchemas.quoteRequestSchema.parse(
      input.quoteRequest
    );
    const quoteResult = routerSchemas
      .quoteResultForRequestSchema(quoteRequest)
      .parse(input.quoteResult);
    const selection = routerSchemas
      .quoteSelectionForResultSchema(quoteRequest, quoteResult)
      .parse(input.selection);
    const preflightRequest = requestSchema.parse(input.preflightRequest);
    const preflightResult = responseForRequestSchema(preflightRequest).parse(
      input.preflightResult
    );
    const allowanceObservation = routerSchemas.allowanceObservationSchema.parse(
      input.allowanceObservation
    );
    if (preflightResult.status !== 'available') {
      throw new Error('Blocked preflight cannot produce a transaction plan.');
    }
    const selectedQuote = quoteResult.quotes.find(
      (quote) => quote.venueId === selection.venueId
    );
    if (
      selectedQuote?.status !== 'available' ||
      !isSameAddress(preflightRequest.wallet, quoteRequest.wallet) ||
      preflightRequest.chainId !== quoteRequest.chainId ||
      preflightRequest.requestFingerprint !== quoteResult.requestFingerprint ||
      preflightRequest.selectionId !== selection.selectionId ||
      preflightRequest.venueId !== selection.venueId ||
      preflightRequest.quoteId !== selection.quoteId ||
      preflightRequest.exactInput !== quoteRequest.exactInput ||
      preflightRequest.slippageBps !== quoteRequest.slippageBps ||
      preflightRequest.minimumOutput !== selectedQuote.minimumOutput ||
      preflightRequest.deadline !== quoteRequest.deadline
    ) {
      throw new Error(
        'Preflight request is not bound to the selected quote request.'
      );
    }
    const obligation = preflightResult.obligations[0];
    const observation = preflightResult.observations[0];
    if (
      !isSameAddress(allowanceObservation.wallet, quoteRequest.wallet) ||
      allowanceObservation.chainId !== quoteRequest.chainId ||
      !isSameAddress(allowanceObservation.token, quoteRequest.tokenIn) ||
      !isSameAddress(allowanceObservation.spender, selectedQuote.spender)
    ) {
      throw new Error(
        'Allowance observation is not bound to the selected wallet and venue.'
      );
    }
    const planSchema = routerInternals.transactionPlanForSelectionSchema({
      request: quoteRequest,
      result: quoteResult,
      selection,
      calldataCodec: input.calldataCodec,
      allowanceObservation,
      preflightBinding: {
        preflightId: preflightResult.actionId,
        checkedAt: preflightResult.checkedAt,
        expiresAt: preflightResult.expiresAt,
        releaseId: preflightResult.economicReleaseId,
        wallet: observation.wallet,
        chainId: observation.chainId,
        token: obligation.token,
        requiredAmount: obligation.amount,
        spendableBalance: observation.spendableBalance,
        blockNumber: observation.blockNumber,
        blockHash: observation.blockHash,
        observedAt: observation.observedAt,
        observationExpiresAt: observation.expiresAt
      }
    });
    return planSchema.superRefine((plan, context) => {
      if (
        plan.preflightId !== preflightResult.actionId ||
        plan.preflightCheckedAt !== preflightResult.checkedAt ||
        plan.preflightExpiresAt !== preflightResult.expiresAt ||
        plan.releaseId !== preflightResult.economicReleaseId ||
        !isSameAddress(plan.balanceReference.wallet, observation.wallet) ||
        plan.balanceReference.chainId !== observation.chainId ||
        plan.balanceReference.blockNumber !== observation.blockNumber ||
        plan.balanceReference.blockHash.toLowerCase() !==
          observation.blockHash.toLowerCase() ||
        !isSameAddress(plan.balanceReference.token, obligation.token) ||
        plan.balanceReference.requiredAmount !== obligation.amount ||
        plan.balanceReference.spendableBalance !==
          observation.spendableBalance ||
        plan.balanceReference.observedAt !== observation.observedAt ||
        plan.balanceReference.expiresAt !== observation.expiresAt
      ) {
        addIssue(
          context,
          [],
          'Transaction plan is not bound to the exact fresh preflight result.'
        );
      }
    });
  }

  type ValidatedPlanStepInput = {
    quoteRequest: unknown;
    quoteResult: unknown;
    selection: unknown;
    preflightRequest: unknown;
    preflightResult: unknown;
    allowanceObservation: unknown;
    calldataCodec: TrackBDexCalldataCodec;
    plan: unknown;
    stepId: unknown;
  };
  function validatedPlanStep(input: ValidatedPlanStepInput) {
    const planSchema = transactionPlanForPreflightSchema({
      quoteRequest: input.quoteRequest,
      quoteResult: input.quoteResult,
      selection: input.selection,
      preflightRequest: input.preflightRequest,
      preflightResult: input.preflightResult,
      allowanceObservation: input.allowanceObservation,
      calldataCodec: input.calldataCodec
    });
    const quoteRequest = routerSchemas.quoteRequestSchema.parse(
      input.quoteRequest
    );
    const quoteResult = routerSchemas
      .quoteResultForRequestSchema(quoteRequest)
      .parse(input.quoteResult);
    const selection = routerSchemas
      .quoteSelectionForResultSchema(quoteRequest, quoteResult)
      .parse(input.selection);
    const selectedQuote = quoteResult.quotes.find(
      (quote) => quote.venueId === selection.venueId
    );
    if (selectedQuote?.status !== 'available') {
      throw new Error('Gas plan step requires one available selected quote.');
    }
    return {
      plan: planSchema.parse(input.plan),
      stepId: publicIdentifierSchema.parse(input.stepId),
      quoteExpiresAt: selectedQuote.expiresAt
    };
  }
  function walletRequestForPlanStep(input: ValidatedPlanStepInput) {
    const { plan, stepId } = validatedPlanStep(input);
    return routerInternals.walletRequestForValidatedPlanStep(plan, stepId);
  }
  function gasPreflightForPlanStepSchema(input: ValidatedPlanStepInput) {
    const { plan, stepId, quoteExpiresAt } = validatedPlanStep(input);
    return routerInternals.gasPreflightForValidatedPlanStepSchema(
      plan,
      stepId,
      quoteExpiresAt
    );
  }

  return Object.freeze({
    environment: routerSchemas.environment,
    chainId,
    policy,
    requestSchema,
    obligationsSchema,
    obligationsForRequestSchema,
    balanceObservationSchema,
    responseForRequestSchema,
    transactionPlanForPreflightSchema,
    walletRequestForPlanStep,
    gasPreflightForPlanStepSchema
  });
}

export type TrackBActionPreflightSchemas = ReturnType<
  typeof createTrackBActionPreflightSchemas
>;
export type TrackBActionPreflightRequest = z.infer<
  TrackBActionPreflightSchemas['requestSchema']
>;
export type TrackBActionObligations = z.infer<
  TrackBActionPreflightSchemas['obligationsSchema']
>;
export type TrackBSpendableBalanceObservation = z.infer<
  TrackBActionPreflightSchemas['balanceObservationSchema']
>;
export type TrackBActionPreflightResult = z.infer<
  ReturnType<TrackBActionPreflightSchemas['responseForRequestSchema']>
>;

export interface TrackBActionObligationPolicy {
  obligations(
    request: TrackBActionPreflightRequest
  ): Promise<TrackBActionObligations>;
}

export interface TrackBSpendableBalanceObserver {
  observe(input: {
    wallet: string;
    chainId: number;
    token: string;
    blockNumber: string;
    blockHash: string;
  }): Promise<TrackBSpendableBalanceObservation>;
}

export interface TrackBActionPreflightPort {
  preflight(
    request: TrackBActionPreflightRequest
  ): Promise<TrackBActionPreflightResult>;
}
