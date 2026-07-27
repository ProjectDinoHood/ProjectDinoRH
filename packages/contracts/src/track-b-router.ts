import { z } from 'zod';
import { encodeFunctionData, keccak256, toHex, type Hex } from 'viem';
import {
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  economicQuoteAmountBasisSchema,
  economicVenueFeeSchema,
  economicVenueQuoteUnavailableReasonSchema,
  evmBytes32Schema,
  positiveDecimalStringSchema,
  unsignedDecimalStringSchema,
  type EconomicEnvironment
} from './economic.js';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema,
  schemaVersionSchema
} from './manifests.js';
import type {
  DirectoryAssetObservation,
  DirectoryListRequest,
  DirectoryPage
} from './directory.js';
import type {
  HoldingsProviderSnapshot,
  HoldingsReadRequest
} from './holdings.js';
import type { ReceiptResponse } from './receipts.js';
import type { EconomicReleaseStatePort } from './economic-release.js';
import type {
  TrackBActionPreflightPort,
  TrackBActionPreflightResult
} from './action-preflight.js';

const maximumInputDepth = 12;
const maximumInputProperties = 2000;
const canonicalZeroValueSchema = z.literal('0x0');
const calldataSchema = z
  .string()
  .min(10)
  .max(32_778)
  .regex(/^0x(?:[a-fA-F0-9]{2})+$/);
const relativeReturnPathSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/);
const blockNumberSchema = unsignedDecimalStringSchema;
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
      throw new Error('Track B input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Track B input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Track B input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Track B input exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Track B input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) {
        throw new Error('Track B input contains an unsafe property.');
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

function isBefore(left: string, right: string): boolean {
  return Date.parse(left) < Date.parse(right);
}

function isSameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function isWithinDecimalRange(
  value: string,
  minimum: string,
  maximum: string
): boolean {
  const parsed = BigInt(value);
  return parsed >= BigInt(minimum) && parsed <= BigInt(maximum);
}

function hasExactWindow(
  start: string,
  end: string,
  minimumSeconds: number,
  maximumSeconds: number
): boolean {
  const seconds = (Date.parse(end) - Date.parse(start)) / 1000;
  return (
    Number.isInteger(seconds) &&
    seconds >= minimumSeconds &&
    seconds <= maximumSeconds
  );
}

function isWithinMaximumWindow(
  start: string,
  end: string,
  maximumSeconds: number
): boolean {
  const milliseconds = Date.parse(end) - Date.parse(start);
  return milliseconds > 0 && milliseconds <= maximumSeconds * 1000;
}

const nonzeroAddressSchema = evmAddressSchema.refine(
  (value) => !isSameAddress(value, `0x${'0'.repeat(40)}`)
);

const venuePolicySchema = z
  .object({
    venueId: publicIdentifierSchema,
    adapterId: publicIdentifierSchema,
    router: nonzeroAddressSchema,
    spender: nonzeroAddressSchema,
    swapSelector: z.string().regex(/^0x[a-fA-F0-9]{8}$/)
  })
  .strict();

const trackBRouterPolicyBaseSchema = z
  .object({
    policyId: publicIdentifierSchema,
    policyVersion: schemaVersionSchema,
    assetId: publicIdentifierSchema,
    assetContract: nonzeroAddressSchema,
    tokenIn: nonzeroAddressSchema,
    tokenOut: nonzeroAddressSchema,
    minimumInput: positiveDecimalStringSchema,
    maximumInput: positiveDecimalStringSchema,
    minimumSlippageBps: z.number().int().min(0).max(9_999),
    maximumSlippageBps: z.number().int().min(0).max(9_999),
    minimumDeadlineSeconds: z.number().int().min(15).max(3_600),
    maximumDeadlineSeconds: z.number().int().min(15).max(7_200),
    eligibilityTtlSeconds: z.number().int().min(30).max(3_600),
    quoteTtlSeconds: z.number().int().min(5).max(300),
    allowanceTtlSeconds: z.number().int().min(5).max(300),
    planTtlSeconds: z.number().int().min(15).max(900),
    planStatusTtlSeconds: z.number().int().min(60).max(86_400),
    retentionSeconds: z.number().int().min(60).max(604_800),
    gasFreshnessSeconds: z.number().int().min(5).max(120),
    eligibilityRateLimitPerMinute: z.number().int().min(1).max(60),
    planStatusRateLimitPerMinute: z.number().int().min(1).max(120),
    sessionCookieSameSite: z.literal('strict'),
    sessionCookieSecure: z.literal(true),
    csrfProtection: z.literal('origin_and_session'),
    refreshScope: z.literal('same_browser_session'),
    crossTabAccess: z.literal(false),
    approvedVenues: z.tuple([venuePolicySchema]),
    schemaVersion: z.literal('1.0.0')
  })
  .strict()
  .superRefine((value, context) => {
    if (BigInt(value.minimumInput) > BigInt(value.maximumInput)) {
      addIssue(context, ['maximumInput'], 'Maximum input is below minimum.');
    }
    if (value.minimumSlippageBps > value.maximumSlippageBps) {
      addIssue(
        context,
        ['maximumSlippageBps'],
        'Maximum slippage is below minimum.'
      );
    }
    if (value.minimumDeadlineSeconds > value.maximumDeadlineSeconds) {
      addIssue(
        context,
        ['maximumDeadlineSeconds'],
        'Maximum deadline is below minimum.'
      );
    }
    if (
      !isSameAddress(value.assetContract, value.tokenIn) &&
      !isSameAddress(value.assetContract, value.tokenOut)
    ) {
      addIssue(
        context,
        ['assetContract'],
        'Asset contract must be one side of the approved pair.'
      );
    }
  });

export const trackBRouterPolicySchema = hardenedSchema(
  trackBRouterPolicyBaseSchema
);

export type TrackBRouterPolicy = z.infer<typeof trackBRouterPolicyBaseSchema>;

export const trackBRouterRoutes = deepFreeze({
  directoryAssets: { method: 'GET', path: '/directory/assets' },
  directoryAsset: { method: 'GET', path: '/directory/assets/:assetId' },
  directoryHoldings: { method: 'POST', path: '/directory/holdings' },
  eligibilityHandoffs: {
    method: 'POST',
    path: '/eligibility/handoffs'
  },
  eligibilityHandoffStatus: {
    method: 'GET',
    path: '/eligibility/handoffs/:handoffId'
  },
  eligibilityHandoffCancel: {
    method: 'DELETE',
    path: '/eligibility/handoffs/:handoffId'
  },
  eligibilityCallback: {
    method: 'POST',
    path: '/eligibility/callback'
  },
  economicQuotes: { method: 'POST', path: '/economic/quotes' },
  economicActionPreflight: {
    method: 'POST',
    path: '/economic/actions/preflight'
  },
  economicTransactionPrepare: {
    method: 'POST',
    path: '/economic/transactions/prepare'
  },
  economicPlanStatus: {
    method: 'GET',
    path: '/economic/plans/:planId/status'
  },
  economicPlanCancel: {
    method: 'DELETE',
    path: '/economic/plans/:planId'
  },
  receipt: { method: 'GET', path: '/receipts/:transactionHash' }
} as const);

export const trackBPrerequisiteStatusSchema = z.enum([
  'wallet_rejected',
  'submission_unknown',
  'submitted',
  'pending_finality',
  'replaced',
  'dropped_cancelled',
  'final',
  'failed',
  'orphaned'
]);

export const trackBErrorReasonSchema = z.enum([
  'capability_disabled',
  'dependency_unavailable',
  'policy_mismatch',
  'session_not_found',
  'csrf_rejected',
  'rate_limited',
  'handoff_expired',
  'callback_unauthenticated',
  'callback_replayed',
  'eligibility_required',
  'quote_unavailable',
  'quote_expired',
  'selection_mismatch',
  'balance_unavailable',
  'insufficient_balance',
  'allowance_stale',
  'permit_required',
  'unsupported_token',
  'plan_expired',
  'prerequisite_incomplete',
  'account_mismatch',
  'chain_mismatch',
  'request_mismatch',
  'estimation_failed',
  'unsupported_fee_data',
  'insufficient_native_balance',
  'submission_unknown',
  'receipt_unavailable'
]);

export type TrackBErrorReason = z.infer<typeof trackBErrorReasonSchema>;

export type TrackBPrerequisiteStatus = z.infer<
  typeof trackBPrerequisiteStatusSchema
>;

export function canContinueTrackBPlan(
  prerequisiteStatus: TrackBPrerequisiteStatus
): boolean {
  return trackBPrerequisiteStatusSchema.parse(prerequisiteStatus) === 'final';
}

export function deriveTrackBMinimumOutput(
  expectedOutput: string,
  slippageBps: number
): string {
  const parsedOutput = positiveDecimalStringSchema.parse(expectedOutput);
  if (
    !Number.isSafeInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps > 9_999
  ) {
    throw new Error('Track B slippage must be an integer basis-point value.');
  }
  const minimum =
    (BigInt(parsedOutput) * BigInt(10_000 - slippageBps)) / 10_000n;
  if (minimum <= 0n) {
    throw new Error('Track B minimum output must be positive.');
  }
  return minimum.toString();
}

export type TrackBAllowanceObservation = {
  allowance: string;
  behavior: 'standard' | 'reset_required' | 'permit_required' | 'unsupported';
};

export type TrackBAllowanceStrategy =
  | {
      status: 'ready';
      strategy:
        | 'swap_only'
        | 'approve_exact_then_swap'
        | 'reset_approve_exact_then_swap';
      approvalAmounts: string[];
    }
  | { status: 'blocked'; reason: 'permit_required' | 'unsupported_token' };

export type TrackBSwapCallArguments = Readonly<{
  tokenIn: string;
  tokenOut: string;
  exactInput: string;
  minimumOutput: string;
  recipient: string;
  refundRecipient: string;
  deadline: string;
}>;

export interface TrackBDexCalldataCodec {
  venueId: string;
  adapterId: string;
  decode(data: Hex): TrackBSwapCallArguments;
  encode(arguments_: TrackBSwapCallArguments): Hex;
}

type TrackBPlanPreflightBinding = Readonly<{
  preflightId: string;
  checkedAt: string;
  expiresAt: string;
  releaseId: string;
  wallet: string;
  chainId: number;
  token: string;
  requiredAmount: string;
  spendableBalance: string;
  blockNumber: string;
  blockHash: string;
  observedAt: string;
  observationExpiresAt: string;
}>;

export function selectTrackBAllowanceStrategy(
  observation: TrackBAllowanceObservation,
  requiredAmount: string
): TrackBAllowanceStrategy {
  const allowance = BigInt(
    unsignedDecimalStringSchema.parse(observation.allowance)
  );
  const required = BigInt(positiveDecimalStringSchema.parse(requiredAmount));
  if (observation.behavior === 'permit_required') {
    return deepFreeze({ status: 'blocked', reason: 'permit_required' });
  }
  if (observation.behavior === 'unsupported') {
    return deepFreeze({ status: 'blocked', reason: 'unsupported_token' });
  }
  if (allowance >= required) {
    return deepFreeze({
      status: 'ready',
      strategy: 'swap_only',
      approvalAmounts: []
    });
  }
  if (observation.behavior === 'reset_required' && allowance > 0n) {
    return deepFreeze({
      status: 'ready',
      strategy: 'reset_approve_exact_then_swap',
      approvalAmounts: ['0', required.toString()]
    });
  }
  return Object.freeze({
    status: 'ready',
    strategy: 'approve_exact_then_swap',
    approvalAmounts: [required.toString()]
  });
}

function createTrackBRouterSchemaBundle(
  environment: EconomicEnvironment,
  policyInput: unknown
) {
  const parsedEnvironment = economicEnvironmentSchema.parse(environment);
  const chainId = economicChainIdByEnvironment[parsedEnvironment];
  const policy = trackBRouterPolicySchema.parse(policyInput);
  const chainIdSchema = z.literal(chainId);
  const policyBinding = {
    policyId: z.literal(policy.policyId),
    policyVersion: z.literal(policy.policyVersion)
  } as const;
  const actionBinding = {
    wallet: evmAddressSchema,
    chainId: chainIdSchema,
    action: z.literal('swap'),
    assetId: z.literal(policy.assetId),
    assetContract: z.literal(policy.assetContract),
    tokenIn: z.literal(policy.tokenIn),
    tokenOut: z.literal(policy.tokenOut),
    ...policyBinding
  } as const;
  const exactInputSchema = positiveDecimalStringSchema.refine((value) =>
    isWithinDecimalRange(value, policy.minimumInput, policy.maximumInput)
  );

  const eligibilityInitiationRequestSchema = hardenedSchema(
    z
      .object({
        ...actionBinding,
        exactInput: exactInputSchema,
        returnPath: relativeReturnPathSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
  );
  const eligibilityInitiationResponseSchema = hardenedSchema(
    z
      .object({
        handoffId: evmBytes32Schema,
        providerId: publicIdentifierSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
  );
  const eligibilityCallbackSchema = hardenedSchema(
    z
      .object({
        handoffId: evmBytes32Schema,
        providerId: publicIdentifierSchema,
        providerAuthenticationRef: evmBytes32Schema,
        authenticationVerified: z.literal(true),
        resultRef: evmBytes32Schema,
        decision: z.enum(['eligible', 'ineligible', 'unavailable']),
        verifiedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        if (
          !isWithinMaximumWindow(
            value.verifiedAt,
            value.expiresAt,
            policy.eligibilityTtlSeconds
          )
        ) {
          addIssue(context, ['expiresAt'], 'Callback evidence has expired.');
        }
      })
  );
  const unavailableEligibilityStatusSchema = z
    .object({
      status: z.enum([
        'pending',
        'ineligible',
        'unavailable',
        'cancelled',
        'expired'
      ]),
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
  const eligibleStatusSchema = z
    .object({
      status: z.literal('eligible'),
      eligibilityId: evmBytes32Schema,
      ...actionBinding,
      exactInput: exactInputSchema,
      providerId: publicIdentifierSchema,
      verifiedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      if (
        !isWithinMaximumWindow(
          value.verifiedAt,
          value.expiresAt,
          policy.eligibilityTtlSeconds
        )
      ) {
        addIssue(context, ['expiresAt'], 'Eligibility evidence has expired.');
      }
    });
  const eligibilityStatusSchema = hardenedSchema(
    z.union([eligibleStatusSchema, unavailableEligibilityStatusSchema])
  );
  const eligibilitySessionContextSchema = hardenedSchema(
    z
      .object({
        browserSessionRef: evmBytes32Schema,
        csrfVerified: z.literal(true)
      })
      .strict()
  );
  const planSessionContextSchema = hardenedSchema(
    z
      .object({
        browserSessionRef: evmBytes32Schema,
        planSessionRef: evmBytes32Schema,
        csrfVerified: z.literal(true)
      })
      .strict()
      .superRefine((value, context) => {
        if (value.browserSessionRef === value.planSessionRef) {
          addIssue(
            context,
            ['planSessionRef'],
            'Plan status must use a distinct session credential.'
          );
        }
      })
  );

  const quoteRequestBaseSchema = z
    .object({
      eligibilityId: evmBytes32Schema,
      ...actionBinding,
      exactInput: exactInputSchema,
      slippageBps: z
        .number()
        .int()
        .min(policy.minimumSlippageBps)
        .max(policy.maximumSlippageBps),
      requestedAt: isoDateTimeSchema,
      deadline: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      if (
        !hasExactWindow(
          value.requestedAt,
          value.deadline,
          policy.minimumDeadlineSeconds,
          policy.maximumDeadlineSeconds
        )
      ) {
        addIssue(
          context,
          ['deadline'],
          'Quote deadline is outside the policy window.'
        );
      }
    });
  const quoteRequestSchema = hardenedSchema(quoteRequestBaseSchema);
  function hashQuoteRequest(requestInput: unknown): string {
    const request = quoteRequestSchema.parse(requestInput);
    return keccak256(toHex(JSON.stringify(request)));
  }

  const unavailableQuoteSchema = z
    .object({
      status: z.literal('unavailable'),
      venueId: publicIdentifierSchema,
      requestFingerprint: evmBytes32Schema,
      chainId: chainIdSchema,
      tokenIn: z.literal(policy.tokenIn),
      tokenOut: z.literal(policy.tokenOut),
      exactInput: exactInputSchema,
      reason: economicVenueQuoteUnavailableReasonSchema,
      referenceBlock: blockNumberSchema,
      observedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
  const availableQuoteSchema = z
    .object({
      status: z.literal('available'),
      venueId: publicIdentifierSchema,
      requestFingerprint: evmBytes32Schema,
      quoteId: publicIdentifierSchema,
      adapterId: publicIdentifierSchema,
      router: evmAddressSchema,
      spender: evmAddressSchema,
      chainId: chainIdSchema,
      tokenIn: z.literal(policy.tokenIn),
      tokenOut: z.literal(policy.tokenOut),
      exactInput: exactInputSchema,
      expectedOutput: positiveDecimalStringSchema,
      minimumOutput: positiveDecimalStringSchema,
      venueFee: economicVenueFeeSchema,
      amountBasis: economicQuoteAmountBasisSchema,
      referenceBlock: blockNumberSchema,
      observedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
  const quoteItemSchema = z.union([
    availableQuoteSchema,
    unavailableQuoteSchema
  ]);
  const quoteResultBaseSchema = z
    .object({
      requestFingerprint: evmBytes32Schema,
      slippageBps: z
        .number()
        .int()
        .min(policy.minimumSlippageBps)
        .max(policy.maximumSlippageBps),
      comparisonReferenceBlock: blockNumberSchema,
      comparisonObservedAt: isoDateTimeSchema,
      comparisonExpiresAt: isoDateTimeSchema,
      quotes: z.tuple([quoteItemSchema]),
      ...policyBinding,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      const expectedVenueIds = new Set(
        policy.approvedVenues.map((venue) => venue.venueId)
      );
      const actualVenueIds = value.quotes.map((quote) => quote.venueId);
      if (
        !isWithinMaximumWindow(
          value.comparisonObservedAt,
          value.comparisonExpiresAt,
          policy.quoteTtlSeconds
        )
      ) {
        addIssue(
          context,
          ['comparisonExpiresAt'],
          'Quote comparison window is invalid.'
        );
      }
      if (
        new Set(actualVenueIds).size !== 1 ||
        actualVenueIds.some((venueId) => !expectedVenueIds.has(venueId))
      ) {
        addIssue(
          context,
          ['quotes'],
          'Quote result must contain each approved venue exactly once.'
        );
      }
      value.quotes.forEach((quote, index) => {
        if (quote.requestFingerprint !== value.requestFingerprint) {
          addIssue(
            context,
            ['quotes', index, 'requestFingerprint'],
            'Quote fingerprint does not match the request.'
          );
        }
        if (
          quote.referenceBlock !== value.comparisonReferenceBlock ||
          quote.observedAt !== value.comparisonObservedAt ||
          quote.expiresAt !== value.comparisonExpiresAt
        ) {
          addIssue(
            context,
            ['quotes', index],
            'Venue quotes must share one comparison block and freshness window.'
          );
        }
        if (
          !isWithinMaximumWindow(
            quote.observedAt,
            quote.expiresAt,
            policy.quoteTtlSeconds
          )
        ) {
          addIssue(
            context,
            ['quotes', index, 'expiresAt'],
            'Quote window is invalid.'
          );
        }
        if (quote.status === 'available') {
          const venue = policy.approvedVenues.find(
            (candidate) => candidate.venueId === quote.venueId
          );
          if (
            venue === undefined ||
            venue.adapterId !== quote.adapterId ||
            !isSameAddress(venue.router, quote.router) ||
            !isSameAddress(venue.spender, quote.spender)
          ) {
            addIssue(
              context,
              ['quotes', index],
              'Available quote is not bound to its approved venue.'
            );
          }
          if (
            quote.minimumOutput !==
            deriveTrackBMinimumOutput(quote.expectedOutput, value.slippageBps)
          ) {
            addIssue(
              context,
              ['quotes', index, 'minimumOutput'],
              'Minimum output is not the deterministic slippage floor.'
            );
          }
        }
      });
    });
  function quoteResultForRequestSchema(requestInput: unknown) {
    const request = quoteRequestSchema.parse(requestInput);
    const requestFingerprint = hashQuoteRequest(request);
    return hardenedSchema(
      quoteResultBaseSchema.superRefine((result, context) => {
        if (
          result.requestFingerprint !== requestFingerprint ||
          result.slippageBps !== request.slippageBps ||
          Date.parse(result.comparisonObservedAt) <
            Date.parse(request.requestedAt) ||
          Date.parse(result.comparisonExpiresAt) >
            Date.parse(request.deadline) ||
          result.quotes.some(
            (quote) =>
              quote.chainId !== request.chainId ||
              !isSameAddress(quote.tokenIn, request.tokenIn) ||
              !isSameAddress(quote.tokenOut, request.tokenOut) ||
              quote.exactInput !== request.exactInput
          )
        ) {
          addIssue(
            context,
            [],
            'Quote result is not bound to its originating request.'
          );
        }
      })
    );
  }

  const quoteSelectionBaseSchema = z
    .object({
      selectionId: evmBytes32Schema,
      requestFingerprint: evmBytes32Schema,
      venueId: publicIdentifierSchema,
      quoteId: publicIdentifierSchema,
      selectedAt: isoDateTimeSchema,
      ...policyBinding,
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
  function quoteSelectionForResultSchema(
    requestInput: unknown,
    resultInput: unknown
  ) {
    const result = quoteResultForRequestSchema(requestInput).parse(resultInput);
    return hardenedSchema(
      quoteSelectionBaseSchema.superRefine((selection, context) => {
        const selected = result.quotes.find(
          (quote) => quote.venueId === selection.venueId
        );
        if (
          selection.requestFingerprint !== result.requestFingerprint ||
          selected?.status !== 'available' ||
          selected.quoteId !== selection.quoteId
        ) {
          addIssue(
            context,
            ['venueId'],
            'Selection must identify one available quote in this result.'
          );
        }
        if (
          selected?.status === 'available' &&
          (Date.parse(selection.selectedAt) < Date.parse(selected.observedAt) ||
            Date.parse(selection.selectedAt) >= Date.parse(selected.expiresAt))
        ) {
          addIssue(
            context,
            ['selectedAt'],
            'Selection must occur while the selected quote is fresh.'
          );
        }
      })
    );
  }

  const allowanceObservationSchema = hardenedSchema(
    z
      .object({
        wallet: evmAddressSchema,
        chainId: chainIdSchema,
        token: z.literal(policy.tokenIn),
        spender: evmAddressSchema,
        allowance: unsignedDecimalStringSchema,
        behavior: z.enum([
          'standard',
          'reset_required',
          'permit_required',
          'unsupported'
        ]),
        blockNumber: blockNumberSchema,
        blockHash: evmBytes32Schema,
        observedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        ...policyBinding,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        if (
          !isWithinMaximumWindow(
            value.observedAt,
            value.expiresAt,
            policy.allowanceTtlSeconds
          )
        ) {
          addIssue(context, ['expiresAt'], 'Allowance window is invalid.');
        }
        if (
          !policy.approvedVenues.some((venue) =>
            isSameAddress(venue.spender, value.spender)
          )
        ) {
          addIssue(context, ['spender'], 'Allowance spender is not approved.');
        }
      })
  );

  const transactionBaseShape = {
    stepId: publicIdentifierSchema,
    prerequisiteStepId: publicIdentifierSchema.nullable(),
    from: evmAddressSchema,
    to: evmAddressSchema,
    value: canonicalZeroValueSchema,
    selector: z.string().regex(/^0x[a-fA-F0-9]{8}$/),
    data: calldataSchema,
    calldataHash: evmBytes32Schema
  } as const;
  const approveResetStepSchema = z
    .object({
      ...transactionBaseShape,
      kind: z.literal('approve_reset'),
      spender: evmAddressSchema,
      amount: z.literal('0')
    })
    .strict();
  const approveExactStepSchema = z
    .object({
      ...transactionBaseShape,
      kind: z.literal('approve_exact'),
      spender: evmAddressSchema,
      amount: positiveDecimalStringSchema
    })
    .strict();
  const swapStepSchema = z
    .object({
      ...transactionBaseShape,
      kind: z.literal('swap'),
      adapterId: publicIdentifierSchema,
      tokenIn: z.literal(policy.tokenIn),
      tokenOut: z.literal(policy.tokenOut),
      exactInput: exactInputSchema,
      minimumOutput: positiveDecimalStringSchema,
      recipient: evmAddressSchema,
      refundRecipient: evmAddressSchema,
      deadline: isoDateTimeSchema
    })
    .strict();
  const planStepsSchema = z.union([
    z.tuple([swapStepSchema]),
    z.tuple([approveExactStepSchema, swapStepSchema]),
    z.tuple([approveResetStepSchema, approveExactStepSchema, swapStepSchema])
  ]);
  const transactionPlanBaseSchema = z
    .object({
      planId: evmBytes32Schema,
      wallet: evmAddressSchema,
      chainId: chainIdSchema,
      action: z.literal('swap'),
      assetId: z.literal(policy.assetId),
      ...policyBinding,
      requestFingerprint: evmBytes32Schema,
      quoteId: publicIdentifierSchema,
      selectionId: evmBytes32Schema,
      venueId: publicIdentifierSchema,
      tokenIn: z.literal(policy.tokenIn),
      tokenOut: z.literal(policy.tokenOut),
      exactInput: exactInputSchema,
      slippageBps: z
        .number()
        .int()
        .min(policy.minimumSlippageBps)
        .max(policy.maximumSlippageBps),
      minimumOutput: positiveDecimalStringSchema,
      deadline: isoDateTimeSchema,
      recipient: evmAddressSchema,
      refundRecipient: evmAddressSchema,
      preflightId: evmBytes32Schema,
      preflightCheckedAt: isoDateTimeSchema,
      preflightExpiresAt: isoDateTimeSchema,
      releaseId: publicIdentifierSchema,
      balanceReference: z
        .object({
          wallet: evmAddressSchema,
          chainId: chainIdSchema,
          token: z.literal(policy.tokenIn),
          requiredAmount: exactInputSchema,
          spendableBalance: unsignedDecimalStringSchema,
          blockNumber: blockNumberSchema,
          blockHash: evmBytes32Schema,
          source: z.literal('public_rpc'),
          observedAt: isoDateTimeSchema,
          expiresAt: isoDateTimeSchema,
          sufficient: z.literal(true)
        })
        .strict(),
      allowanceReference: z
        .object({
          wallet: evmAddressSchema,
          chainId: chainIdSchema,
          token: z.literal(policy.tokenIn),
          spender: evmAddressSchema,
          allowance: unsignedDecimalStringSchema,
          behavior: z.enum([
            'standard',
            'reset_required',
            'permit_required',
            'unsupported'
          ]),
          blockNumber: blockNumberSchema,
          blockHash: evmBytes32Schema,
          observedAt: isoDateTimeSchema,
          expiresAt: isoDateTimeSchema
        })
        .strict(),
      createdAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      steps: planStepsSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((plan, context) => {
      if (
        !isWithinMaximumWindow(
          plan.createdAt,
          plan.expiresAt,
          policy.planTtlSeconds
        )
      ) {
        addIssue(context, ['expiresAt'], 'Plan window is invalid.');
      }
      if (
        Date.parse(plan.preflightCheckedAt) > Date.parse(plan.createdAt) ||
        !isBefore(plan.preflightCheckedAt, plan.preflightExpiresAt) ||
        !isBefore(plan.createdAt, plan.preflightExpiresAt) ||
        !isWithinMaximumWindow(
          plan.balanceReference.observedAt,
          plan.balanceReference.expiresAt,
          policy.allowanceTtlSeconds
        ) ||
        !isWithinMaximumWindow(
          plan.allowanceReference.observedAt,
          plan.allowanceReference.expiresAt,
          policy.allowanceTtlSeconds
        )
      ) {
        addIssue(context, [], 'Plan evidence window is invalid.');
      }
      if (
        Date.parse(plan.balanceReference.observedAt) >
          Date.parse(plan.createdAt) ||
        Date.parse(plan.allowanceReference.observedAt) >
          Date.parse(plan.createdAt) ||
        Date.parse(plan.createdAt) >=
          Date.parse(plan.balanceReference.expiresAt) ||
        Date.parse(plan.createdAt) >=
          Date.parse(plan.allowanceReference.expiresAt)
      ) {
        addIssue(
          context,
          [],
          'Plan creation must occur within every evidence freshness window.'
        );
      }
      if (
        Date.parse(plan.expiresAt) > Date.parse(plan.preflightExpiresAt) ||
        Date.parse(plan.expiresAt) >
          Date.parse(plan.balanceReference.expiresAt) ||
        Date.parse(plan.expiresAt) >
          Date.parse(plan.allowanceReference.expiresAt) ||
        Date.parse(plan.expiresAt) > Date.parse(plan.deadline)
      ) {
        addIssue(
          context,
          ['expiresAt'],
          'Plan cannot outlive its action evidence.'
        );
      }
      if (
        plan.balanceReference.requiredAmount !== plan.exactInput ||
        BigInt(plan.balanceReference.spendableBalance) < BigInt(plan.exactInput)
      ) {
        addIssue(
          context,
          ['balanceReference'],
          'Plan requires sufficient exact-input balance evidence.'
        );
      }
      const venue = policy.approvedVenues.find(
        (candidate) => candidate.venueId === plan.venueId
      );
      if (venue === undefined) {
        addIssue(context, ['venueId'], 'Plan venue is not approved.');
        return;
      }
      const walletBound = plan.steps.every(
        (step) =>
          isSameAddress(step.from, plan.wallet) &&
          (step.kind !== 'swap' ||
            (isSameAddress(step.recipient, plan.wallet) &&
              isSameAddress(step.refundRecipient, plan.wallet)))
      );
      if (!walletBound) {
        addIssue(
          context,
          ['steps'],
          'Every plan step must remain wallet-owned.'
        );
      }
      if (
        !isSameAddress(plan.balanceReference.wallet, plan.wallet) ||
        plan.balanceReference.chainId !== plan.chainId ||
        !isSameAddress(plan.allowanceReference.wallet, plan.wallet) ||
        plan.allowanceReference.chainId !== plan.chainId
      ) {
        addIssue(
          context,
          [],
          'Balance and allowance evidence must belong to the plan wallet.'
        );
      }
      const swap = plan.steps[plan.steps.length - 1];
      if (
        swap?.kind !== 'swap' ||
        !isSameAddress(swap.to, venue.router) ||
        swap.adapterId !== venue.adapterId ||
        swap.selector.toLowerCase() !== venue.swapSelector.toLowerCase() ||
        swap.exactInput !== plan.exactInput ||
        swap.minimumOutput !== plan.minimumOutput ||
        swap.deadline !== plan.deadline ||
        !isSameAddress(swap.recipient, plan.recipient) ||
        !isSameAddress(swap.refundRecipient, plan.refundRecipient)
      ) {
        addIssue(
          context,
          ['steps'],
          'Final step must call the approved router.'
        );
        return;
      }
      if (
        !isSameAddress(plan.recipient, plan.wallet) ||
        !isSameAddress(plan.refundRecipient, plan.wallet)
      ) {
        addIssue(
          context,
          ['recipient'],
          'Plan proceeds and refunds must return to the connected wallet.'
        );
      }
      const allowanceStrategy = selectTrackBAllowanceStrategy(
        plan.allowanceReference,
        plan.exactInput
      );
      const expectedKinds =
        allowanceStrategy.status === 'blocked'
          ? []
          : allowanceStrategy.strategy === 'swap_only'
            ? ['swap']
            : allowanceStrategy.strategy === 'approve_exact_then_swap'
              ? ['approve_exact', 'swap']
              : ['approve_reset', 'approve_exact', 'swap'];
      if (
        expectedKinds.length === 0 ||
        plan.steps.some((step, index) => step.kind !== expectedKinds[index])
      ) {
        addIssue(
          context,
          ['steps'],
          'Plan steps do not match the closed allowance strategy.'
        );
      }
      if (!isSameAddress(plan.allowanceReference.spender, venue.spender)) {
        addIssue(
          context,
          ['allowanceReference', 'spender'],
          'Allowance evidence is not bound to the selected venue.'
        );
      }
      let expectedPrerequisite: string | null = null;
      const stepIds = new Set<string>();
      plan.steps.forEach((step, index) => {
        if (stepIds.has(step.stepId)) {
          addIssue(
            context,
            ['steps', index, 'stepId'],
            'Plan step IDs must be unique.'
          );
        }
        stepIds.add(step.stepId);
        if (
          !step.data.toLowerCase().startsWith(step.selector.toLowerCase()) ||
          keccak256(step.data as Hex).toLowerCase() !==
            step.calldataHash.toLowerCase()
        ) {
          addIssue(
            context,
            ['steps', index, 'data'],
            'Step calldata does not match its selector and hash.'
          );
        }
        if (step.prerequisiteStepId !== expectedPrerequisite) {
          addIssue(
            context,
            ['steps', index, 'prerequisiteStepId'],
            'Plan prerequisites must form one closed ordered chain.'
          );
        }
        expectedPrerequisite = step.stepId;
        if (step.kind !== 'swap') {
          const expectedData = encodeFunctionData({
            abi: approveAbi,
            functionName: 'approve',
            args: [
              step.spender as `0x${string}`,
              BigInt(step.kind === 'approve_reset' ? '0' : step.amount)
            ]
          });
          if (
            step.selector.toLowerCase() !== '0x095ea7b3' ||
            !isSameAddress(step.to, policy.tokenIn) ||
            !isSameAddress(step.spender, venue.spender) ||
            step.data.toLowerCase() !== expectedData.toLowerCase()
          ) {
            addIssue(
              context,
              ['steps', index],
              'Approval is not bound to the input token and venue spender.'
            );
          }
          if (
            step.kind === 'approve_exact' &&
            step.amount !== swap.exactInput
          ) {
            addIssue(
              context,
              ['steps', index, 'amount'],
              'Approval must equal the exact swap input.'
            );
          }
        }
      });
    });
  function transactionPlanForSelectionSchema(input: {
    request: unknown;
    result: unknown;
    selection: unknown;
    calldataCodec: TrackBDexCalldataCodec;
    preflightBinding: TrackBPlanPreflightBinding;
    allowanceObservation: unknown;
  }) {
    const request = quoteRequestSchema.parse(input.request);
    const result = quoteResultForRequestSchema(request).parse(input.result);
    const selection = quoteSelectionForResultSchema(request, result).parse(
      input.selection
    );
    const selectedQuote = result.quotes.find(
      (quote) => quote.venueId === selection.venueId
    );
    if (selectedQuote?.status !== 'available') {
      throw new Error(
        'Track B selection does not identify an available quote.'
      );
    }
    if (
      input.calldataCodec.venueId !== selectedQuote.venueId ||
      input.calldataCodec.adapterId !== selectedQuote.adapterId
    ) {
      throw new Error('Track B calldata codec is not bound to the selection.');
    }
    const allowanceObservation = allowanceObservationSchema.parse(
      input.allowanceObservation
    );
    if (
      !isSameAddress(allowanceObservation.wallet, request.wallet) ||
      allowanceObservation.chainId !== request.chainId ||
      !isSameAddress(allowanceObservation.token, request.tokenIn) ||
      !isSameAddress(allowanceObservation.spender, selectedQuote.spender)
    ) {
      throw new Error(
        'Track B allowance evidence is not bound to the selected wallet and venue.'
      );
    }
    return hardenedSchema(
      transactionPlanBaseSchema.superRefine((plan, context) => {
        const swap = plan.steps[plan.steps.length - 1];
        if (
          plan.wallet.toLowerCase() !== request.wallet.toLowerCase() ||
          plan.requestFingerprint !== result.requestFingerprint ||
          plan.quoteId !== selectedQuote.quoteId ||
          plan.selectionId !== selection.selectionId ||
          plan.venueId !== selection.venueId ||
          plan.exactInput !== request.exactInput ||
          plan.slippageBps !== request.slippageBps ||
          plan.minimumOutput !== selectedQuote.minimumOutput ||
          plan.deadline !== request.deadline ||
          Date.parse(plan.createdAt) < Date.parse(selection.selectedAt) ||
          Date.parse(plan.createdAt) >= Date.parse(selectedQuote.expiresAt) ||
          Date.parse(plan.expiresAt) > Date.parse(selectedQuote.expiresAt)
        ) {
          addIssue(
            context,
            [],
            'Plan is not bound to the request, result, and explicit selection.'
          );
        }
        if (
          plan.preflightId !== input.preflightBinding.preflightId ||
          plan.preflightCheckedAt !== input.preflightBinding.checkedAt ||
          Date.parse(plan.createdAt) <
            Date.parse(input.preflightBinding.checkedAt) ||
          plan.preflightExpiresAt !== input.preflightBinding.expiresAt ||
          plan.releaseId !== input.preflightBinding.releaseId ||
          !isSameAddress(
            plan.balanceReference.wallet,
            input.preflightBinding.wallet
          ) ||
          plan.balanceReference.chainId !== input.preflightBinding.chainId ||
          !isSameAddress(
            plan.balanceReference.token,
            input.preflightBinding.token
          ) ||
          plan.balanceReference.requiredAmount !==
            input.preflightBinding.requiredAmount ||
          plan.balanceReference.spendableBalance !==
            input.preflightBinding.spendableBalance ||
          plan.balanceReference.blockNumber !==
            input.preflightBinding.blockNumber ||
          plan.balanceReference.blockHash.toLowerCase() !==
            input.preflightBinding.blockHash.toLowerCase() ||
          plan.balanceReference.observedAt !==
            input.preflightBinding.observedAt ||
          plan.balanceReference.expiresAt !==
            input.preflightBinding.observationExpiresAt
        ) {
          addIssue(
            context,
            [],
            'Plan is not bound to the exact preflight balance evidence.'
          );
        }
        if (
          !isSameAddress(
            plan.allowanceReference.wallet,
            allowanceObservation.wallet
          ) ||
          plan.allowanceReference.chainId !== allowanceObservation.chainId ||
          !isSameAddress(
            plan.allowanceReference.token,
            allowanceObservation.token
          ) ||
          !isSameAddress(
            plan.allowanceReference.spender,
            allowanceObservation.spender
          ) ||
          plan.allowanceReference.allowance !==
            allowanceObservation.allowance ||
          plan.allowanceReference.behavior !== allowanceObservation.behavior ||
          plan.allowanceReference.blockNumber !==
            allowanceObservation.blockNumber ||
          plan.allowanceReference.blockHash.toLowerCase() !==
            allowanceObservation.blockHash.toLowerCase() ||
          plan.allowanceReference.observedAt !==
            allowanceObservation.observedAt ||
          plan.allowanceReference.expiresAt !== allowanceObservation.expiresAt
        ) {
          addIssue(
            context,
            ['allowanceReference'],
            'Plan is not bound to the exact allowance observation.'
          );
        }
        if (swap?.kind === 'swap') {
          try {
            const decoded = input.calldataCodec.decode(swap.data as Hex);
            const canonical = input.calldataCodec.encode(decoded);
            if (
              canonical.toLowerCase() !== swap.data.toLowerCase() ||
              !isSameAddress(decoded.tokenIn, swap.tokenIn) ||
              !isSameAddress(decoded.tokenOut, swap.tokenOut) ||
              decoded.exactInput !== swap.exactInput ||
              decoded.minimumOutput !== swap.minimumOutput ||
              !isSameAddress(decoded.recipient, swap.recipient) ||
              !isSameAddress(decoded.refundRecipient, swap.refundRecipient) ||
              decoded.deadline !== swap.deadline
            ) {
              addIssue(
                context,
                ['steps', plan.steps.length - 1, 'data'],
                'Swap calldata does not canonically encode the declared arguments.'
              );
            }
          } catch {
            addIssue(
              context,
              ['steps', plan.steps.length - 1, 'data'],
              'Swap calldata cannot be decoded by the approved adapter codec.'
            );
          }
        }
      })
    );
  }

  const browserPlanStateSchema = hardenedSchema(
    z.enum([
      'prepared',
      'wallet_prompted',
      'wallet_rejected',
      'submitted',
      'submission_unknown',
      'pending_finality',
      'replaced',
      'dropped_cancelled',
      'final',
      'failed',
      'orphaned',
      'stopped'
    ])
  );
  const publicPlanStatusSchema = hardenedSchema(
    z.union([
      z
        .object({
          planId: evmBytes32Schema,
          status: z.enum(['prepared', 'consumed', 'expired']),
          observedAt: isoDateTimeSchema,
          schemaVersion: z.literal('1.0.0')
        })
        .strict(),
      z
        .object({
          planId: evmBytes32Schema,
          status: z.enum([
            'submitted',
            'pending_finality',
            'final',
            'failed',
            'dropped_cancelled',
            'orphaned'
          ]),
          transactionHash: evmBytes32Schema,
          sender: evmAddressSchema,
          nonce: unsignedDecimalStringSchema,
          blockNumber: blockNumberSchema.optional(),
          observedAt: isoDateTimeSchema,
          schemaVersion: z.literal('1.0.0')
        })
        .strict(),
      z
        .object({
          planId: evmBytes32Schema,
          status: z.literal('replaced'),
          transactionHash: evmBytes32Schema,
          replacementTransactionHash: evmBytes32Schema,
          sender: evmAddressSchema,
          nonce: unsignedDecimalStringSchema,
          observedAt: isoDateTimeSchema,
          schemaVersion: z.literal('1.0.0')
        })
        .strict()
    ])
  );

  const gasPreflightBaseSchema = z.union([
    z
      .object({
        status: z.literal('ready'),
        planId: evmBytes32Schema,
        stepId: publicIdentifierSchema,
        requestHash: evmBytes32Schema,
        account: evmAddressSchema,
        chainId: chainIdSchema,
        blockNumber: blockNumberSchema,
        blockHash: evmBytes32Schema,
        gasEstimate: positiveDecimalStringSchema,
        maxFeePerGas: positiveDecimalStringSchema,
        maxPriorityFeePerGas: unsignedDecimalStringSchema,
        maxNativeCost: positiveDecimalStringSchema,
        nativeBalance: unsignedDecimalStringSchema,
        feeSource: z.literal('eip1559'),
        estimatedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        ...policyBinding,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        if (
          !isWithinMaximumWindow(
            value.estimatedAt,
            value.expiresAt,
            policy.gasFreshnessSeconds
          )
        ) {
          addIssue(context, ['expiresAt'], 'Gas evidence window is invalid.');
        }
        if (BigInt(value.nativeBalance) < BigInt(value.maxNativeCost)) {
          addIssue(
            context,
            ['nativeBalance'],
            'Native balance cannot cover maximum estimated cost.'
          );
        }
        if (
          BigInt(value.maxPriorityFeePerGas) > BigInt(value.maxFeePerGas) ||
          BigInt(value.maxNativeCost) !==
            BigInt(value.gasEstimate) * BigInt(value.maxFeePerGas)
        ) {
          addIssue(
            context,
            ['maxNativeCost'],
            'Maximum native cost does not match the EIP-1559 estimate.'
          );
        }
      }),
    z
      .object({
        status: z.literal('blocked'),
        planId: evmBytes32Schema,
        stepId: publicIdentifierSchema,
        requestHash: evmBytes32Schema,
        account: evmAddressSchema,
        chainId: chainIdSchema,
        reason: z.enum([
          'estimation_failed',
          'unsupported_fee_data',
          'stale_evidence',
          'request_mismatch',
          'insufficient_native_balance'
        ]),
        observedAt: isoDateTimeSchema,
        ...policyBinding,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
  ]);
  function walletRequestForValidatedPlanStep(
    planInput: unknown,
    stepIdInput: unknown
  ) {
    const plan = hardenedSchema(transactionPlanBaseSchema).parse(planInput);
    const stepId = publicIdentifierSchema.parse(stepIdInput);
    const step = plan.steps.find((candidate) => candidate.stepId === stepId);
    if (step === undefined) {
      throw new Error('Gas preflight step does not exist in the plan.');
    }
    return deepFreeze({
      from: step.from,
      to: step.to,
      data: step.data,
      value: step.value
    });
  }
  function gasPreflightForValidatedPlanStepSchema(
    planInput: unknown,
    stepIdInput: unknown,
    quoteExpiresAtInput: unknown
  ) {
    const plan = hardenedSchema(transactionPlanBaseSchema).parse(planInput);
    const stepId = publicIdentifierSchema.parse(stepIdInput);
    const request = walletRequestForValidatedPlanStep(plan, stepId);
    const requestHash = keccak256(toHex(JSON.stringify(request)));
    const quoteExpiresAt = isoDateTimeSchema.parse(quoteExpiresAtInput);
    const validityEndsAt = Math.min(
      Date.parse(plan.expiresAt),
      Date.parse(plan.preflightExpiresAt),
      Date.parse(plan.balanceReference.expiresAt),
      Date.parse(plan.allowanceReference.expiresAt),
      Date.parse(plan.deadline),
      Date.parse(quoteExpiresAt)
    );
    return hardenedSchema(
      gasPreflightBaseSchema.superRefine((value, context) => {
        if (
          value.planId !== plan.planId ||
          value.stepId !== stepId ||
          value.requestHash !== requestHash ||
          !isSameAddress(value.account, plan.wallet)
        ) {
          addIssue(
            context,
            [],
            'Gas evidence is not bound to the byte-identical wallet request.'
          );
        }
        const evidenceStartsAt = Date.parse(
          value.status === 'ready' ? value.estimatedAt : value.observedAt
        );
        if (
          evidenceStartsAt < Date.parse(plan.createdAt) ||
          evidenceStartsAt >= validityEndsAt ||
          (value.status === 'ready' &&
            Date.parse(value.expiresAt) > validityEndsAt)
        ) {
          addIssue(
            context,
            [],
            'Gas evidence must remain inside the plan and action validity window.'
          );
        }
      })
    );
  }

  const publicSchemas = Object.freeze({
    environment: parsedEnvironment,
    chainId,
    policy,
    eligibilityInitiationRequestSchema,
    eligibilityInitiationResponseSchema,
    eligibilityCallbackSchema,
    eligibilityStatusSchema,
    eligibilitySessionContextSchema,
    planSessionContextSchema,
    quoteRequestSchema,
    hashQuoteRequest,
    quoteResultForRequestSchema,
    quoteSelectionForResultSchema,
    allowanceObservationSchema,
    browserPlanStateSchema,
    publicPlanStatusSchema
  });
  return Object.freeze({
    publicSchemas,
    transactionPlanForSelectionSchema,
    walletRequestForValidatedPlanStep,
    gasPreflightForValidatedPlanStepSchema
  });
}

export function createTrackBRouterSchemas(
  environment: EconomicEnvironment,
  policyInput: unknown
) {
  return createTrackBRouterSchemaBundle(environment, policyInput).publicSchemas;
}

/** @internal Package-private bridge for the exact preflight constructor. */
export function createTrackBRouterPlanInternals(
  environment: EconomicEnvironment,
  policyInput: unknown
) {
  return createTrackBRouterSchemaBundle(environment, policyInput);
}

export type TrackBRouterSchemas = ReturnType<typeof createTrackBRouterSchemas>;
export type TrackBEligibilityInitiationRequest = z.infer<
  TrackBRouterSchemas['eligibilityInitiationRequestSchema']
>;
export type TrackBEligibilityStatus = z.infer<
  TrackBRouterSchemas['eligibilityStatusSchema']
>;
export type TrackBEligibilityInitiationResponse = z.infer<
  TrackBRouterSchemas['eligibilityInitiationResponseSchema']
>;
export type TrackBEligibilityCallback = z.infer<
  TrackBRouterSchemas['eligibilityCallbackSchema']
>;
export type TrackBQuoteRequest = z.infer<
  TrackBRouterSchemas['quoteRequestSchema']
>;
export type TrackBQuoteResult = z.infer<
  ReturnType<TrackBRouterSchemas['quoteResultForRequestSchema']>
>;
export type TrackBQuoteSelection = z.infer<
  ReturnType<TrackBRouterSchemas['quoteSelectionForResultSchema']>
>;
export type TrackBAllowanceEvidence = z.infer<
  TrackBRouterSchemas['allowanceObservationSchema']
>;
export type TrackBTransactionPlan = z.infer<
  ReturnType<
    ReturnType<
      typeof createTrackBRouterPlanInternals
    >['transactionPlanForSelectionSchema']
  >
>;
export type TrackBGasPreflight = z.infer<
  ReturnType<
    ReturnType<
      typeof createTrackBRouterPlanInternals
    >['gasPreflightForValidatedPlanStepSchema']
  >
>;
export type TrackBPublicPlanStatus = z.infer<
  TrackBRouterSchemas['publicPlanStatusSchema']
>;
export type TrackBTransactionStep = TrackBTransactionPlan['steps'][number];
export type TrackBSwapStep = Extract<TrackBTransactionStep, { kind: 'swap' }>;

export type TrackBEligibilitySessionContext = z.infer<
  TrackBRouterSchemas['eligibilitySessionContextSchema']
>;

export type TrackBPlanSessionContext = z.infer<
  TrackBRouterSchemas['planSessionContextSchema']
>;

export interface TrackBDirectoryReadPort {
  list(request: DirectoryListRequest): Promise<DirectoryPage>;
  detail(assetId: string): Promise<DirectoryAssetObservation | null>;
  holdings(request: HoldingsReadRequest): Promise<HoldingsProviderSnapshot>;
}

export interface TrackBEligibilityPort {
  initiate(
    request: TrackBEligibilityInitiationRequest,
    session: TrackBEligibilitySessionContext
  ): Promise<TrackBEligibilityInitiationResponse>;
  status(
    handoffId: string,
    session: TrackBEligibilitySessionContext
  ): Promise<TrackBEligibilityStatus>;
  cancel(
    handoffId: string,
    session: TrackBEligibilitySessionContext
  ): Promise<void>;
  consumeCallback(callback: TrackBEligibilityCallback): Promise<void>;
}

export interface TrackBQuotePort {
  quote(request: TrackBQuoteRequest): Promise<TrackBQuoteResult>;
}

export interface TrackBAllowanceObserver {
  observe(input: {
    wallet: string;
    chainId: number;
    token: string;
    spender: string;
  }): Promise<TrackBAllowanceEvidence>;
}

export interface TrackBDexCallPort {
  codec(venueId: string, assetId?: string): TrackBDexCalldataCodec;
  buildSwap(input: {
    request: TrackBQuoteRequest;
    result: TrackBQuoteResult;
    selection: TrackBQuoteSelection;
  }): Promise<TrackBSwapStep>;
}

export interface TrackBPlanPreparer {
  prepare(input: {
    request: TrackBQuoteRequest;
    result: TrackBQuoteResult;
    selection: TrackBQuoteSelection;
    allowance: TrackBAllowanceEvidence;
    preflight: TrackBActionPreflightResult;
  }): Promise<TrackBTransactionPlan>;
}

export interface TrackBGasPreflightPort {
  preflight(
    plan: TrackBTransactionPlan,
    stepId: string
  ): Promise<TrackBGasPreflight>;
}

export interface TrackBPlanStatusPort {
  status(
    planId: string,
    session: TrackBPlanSessionContext
  ): Promise<TrackBPublicPlanStatus>;
  cancel(planId: string, session: TrackBPlanSessionContext): Promise<void>;
}

export interface TrackBReceiptPort {
  getReceipt(transactionHash: string): Promise<ReceiptResponse | null>;
}

export type TrackBRouterServices = Readonly<{
  directory: TrackBDirectoryReadPort;
  eligibility: TrackBEligibilityPort;
  quotes: TrackBQuotePort;
  allowance: TrackBAllowanceObserver;
  dexCalls: TrackBDexCallPort;
  preflight: TrackBActionPreflightPort;
  plans: TrackBPlanPreparer;
  gas: TrackBGasPreflightPort;
  planStatus: TrackBPlanStatusPort;
  receipts: TrackBReceiptPort;
  release: EconomicReleaseStatePort;
}>;

export interface TrackBRouteRegistrar {
  register(services: TrackBRouterServices): void;
}
