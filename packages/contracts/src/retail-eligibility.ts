import { z } from 'zod';
import {
  economicEnvironmentSchema,
  evmBytes32Schema,
  type EconomicEnvironment
} from './economic.js';
import { isoDateTimeSchema, publicIdentifierSchema } from './manifests.js';
import {
  createTrackBRouterSchemas,
  trackBRouterPolicySchema,
  type TrackBEligibilityInitiationRequest,
  type TrackBEligibilitySessionContext,
  type TrackBEligibilityStatus,
  type TrackBErrorReason,
  type TrackBRouterPolicy
} from './track-b-router.js';

const maximumInputDepth = 12;
const maximumInputProperties = 2000;
const zeroBytes32 = `0x${'0'.repeat(64)}`;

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
      throw new Error('Eligibility input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Eligibility input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Eligibility input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Eligibility input exceeds the property bound.');
  }
  for (const key of keys) {
    if (typeof key === 'symbol') {
      throw new Error('Eligibility input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Eligibility input contains an unsafe property.');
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

type EligibilityTerminalStatus =
  'eligible' | 'ineligible' | 'unavailable' | 'cancelled';

type TrackBEligibilityHandoffBase = Readonly<{
  handoffId: `0x${string}`;
  providerId: string;
  browserSessionRef: `0x${string}`;
  request: TrackBEligibilityInitiationRequest;
  createdAt: string;
  expiresAt: string;
  schemaVersion: '1.0.0';
}>;

export type TrackBEligibilityHandoff = Readonly<
  | (TrackBEligibilityHandoffBase & { status: 'pending' })
  | (TrackBEligibilityHandoffBase & {
      status: EligibilityTerminalStatus;
      result: TrackBEligibilityStatus;
    })
>;

export type TrackBEligibilityLifecycleResult<Value> = Readonly<
  | { ok: true; value: Value }
  | { ok: false; error: Readonly<{ reason: TrackBErrorReason }> }
>;

function success<Value>(value: Value): TrackBEligibilityLifecycleResult<Value> {
  return deepFreeze({ ok: true as const, value });
}

function failure<Value>(
  reason: TrackBErrorReason
): TrackBEligibilityLifecycleResult<Value> {
  return deepFreeze({ ok: false as const, error: { reason } });
}

function isNonzeroBytes32(value: string): value is `0x${string}` {
  return value.toLowerCase() !== zeroBytes32;
}

function isWithinWindow(
  start: string,
  end: string,
  maximumSeconds: number
): boolean {
  const delta = Date.parse(end) - Date.parse(start);
  return delta > 0 && delta <= maximumSeconds * 1000;
}

function isEligibleResultBound(
  result: TrackBEligibilityStatus,
  handoff: TrackBEligibilityHandoffBase
): boolean {
  if (result.status !== 'eligible') return true;
  const request = handoff.request;
  return (
    isNonzeroBytes32(result.eligibilityId) &&
    Date.parse(result.verifiedAt) >= Date.parse(handoff.createdAt) &&
    Date.parse(result.verifiedAt) < Date.parse(result.expiresAt) &&
    result.wallet.toLowerCase() === request.wallet.toLowerCase() &&
    result.chainId === request.chainId &&
    result.action === request.action &&
    result.assetId === request.assetId &&
    result.assetContract.toLowerCase() ===
      request.assetContract.toLowerCase() &&
    result.tokenIn.toLowerCase() === request.tokenIn.toLowerCase() &&
    result.tokenOut.toLowerCase() === request.tokenOut.toLowerCase() &&
    result.exactInput === request.exactInput &&
    result.policyId === request.policyId &&
    result.policyVersion === request.policyVersion &&
    result.providerId === handoff.providerId
  );
}

function parseHandoff(
  environment: EconomicEnvironment,
  policy: TrackBRouterPolicy,
  input: unknown
): TrackBEligibilityHandoff {
  const schemas = createTrackBRouterSchemas(environment, policy);
  const envelope = z
    .object({
      handoffId: evmBytes32Schema,
      providerId: publicIdentifierSchema,
      browserSessionRef: evmBytes32Schema,
      request: z.unknown(),
      createdAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      status: z.enum([
        'pending',
        'eligible',
        'ineligible',
        'unavailable',
        'cancelled'
      ]),
      result: z.unknown().optional(),
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .parse(input);
  const request = schemas.eligibilityInitiationRequestSchema.parse(
    envelope.request
  );
  if (
    !isNonzeroBytes32(envelope.handoffId) ||
    !isNonzeroBytes32(envelope.browserSessionRef) ||
    !isWithinWindow(
      envelope.createdAt,
      envelope.expiresAt,
      policy.eligibilityTtlSeconds
    )
  ) {
    throw new Error('Eligibility handoff binding mismatch.');
  }

  const base = {
    handoffId: envelope.handoffId,
    providerId: envelope.providerId,
    browserSessionRef: envelope.browserSessionRef,
    request,
    createdAt: envelope.createdAt,
    expiresAt: envelope.expiresAt,
    schemaVersion: '1.0.0' as const
  };
  if (envelope.status === 'pending') {
    if (envelope.result !== undefined) {
      throw new Error('Pending handoff contains a terminal result.');
    }
    return deepFreeze({ ...base, status: 'pending' as const });
  }
  const result = schemas.eligibilityStatusSchema.parse(envelope.result);
  if (
    result.status !== envelope.status ||
    Date.parse(result.expiresAt) > Date.parse(envelope.expiresAt) ||
    !isEligibleResultBound(result, base)
  ) {
    throw new Error('Terminal eligibility result binding mismatch.');
  }
  return deepFreeze({ ...base, status: envelope.status, result });
}

function parseContext(input: unknown): Readonly<{
  environment: EconomicEnvironment;
  policy: TrackBRouterPolicy;
  handoff: TrackBEligibilityHandoff;
  now: string;
}> {
  const envelope = z
    .object({
      environment: economicEnvironmentSchema,
      policy: z.unknown(),
      handoff: z.unknown(),
      now: isoDateTimeSchema
    })
    .strict()
    .parse(input);
  const policy = trackBRouterPolicySchema.parse(envelope.policy);
  const handoff = parseHandoff(envelope.environment, policy, envelope.handoff);
  if (Date.parse(envelope.now) < Date.parse(handoff.createdAt)) {
    throw new Error('Eligibility handoff is from the future.');
  }
  return {
    environment: envelope.environment,
    policy,
    handoff,
    now: envelope.now
  };
}

function sessionMatches(
  handoff: TrackBEligibilityHandoff,
  session: TrackBEligibilitySessionContext
): boolean {
  return (
    session.csrfVerified === true &&
    session.browserSessionRef.toLowerCase() ===
      handoff.browserSessionRef.toLowerCase()
  );
}

export function createTrackBEligibilityHandoff(
  input: unknown
): TrackBEligibilityLifecycleResult<TrackBEligibilityHandoff> {
  try {
    const envelope = z
      .object({
        environment: economicEnvironmentSchema,
        policy: z.unknown(),
        request: z.unknown(),
        session: z.unknown(),
        response: z.unknown(),
        now: isoDateTimeSchema
      })
      .strict()
      .parse(inspectAndClone(input));
    const policy = trackBRouterPolicySchema.parse(envelope.policy);
    const schemas = createTrackBRouterSchemas(envelope.environment, policy);
    const request = schemas.eligibilityInitiationRequestSchema.parse(
      envelope.request
    );
    const session = schemas.eligibilitySessionContextSchema.parse(
      envelope.session
    );
    const response = schemas.eligibilityInitiationResponseSchema.parse(
      envelope.response
    );
    if (
      !isNonzeroBytes32(response.handoffId) ||
      !isNonzeroBytes32(session.browserSessionRef) ||
      !isWithinWindow(
        envelope.now,
        response.expiresAt,
        policy.eligibilityTtlSeconds
      )
    ) {
      return failure('request_mismatch');
    }
    return success(
      deepFreeze({
        handoffId: response.handoffId,
        providerId: response.providerId,
        browserSessionRef: session.browserSessionRef,
        request,
        createdAt: envelope.now,
        expiresAt: response.expiresAt,
        status: 'pending' as const,
        schemaVersion: '1.0.0' as const
      })
    );
  } catch {
    return failure('request_mismatch');
  }
}

export function applyTrackBEligibilityCallback(
  input: unknown
): TrackBEligibilityLifecycleResult<TrackBEligibilityHandoff> {
  let clone: unknown;
  try {
    clone = inspectAndClone(input);
  } catch {
    return failure('request_mismatch');
  }
  const envelope = z
    .object({
      environment: economicEnvironmentSchema,
      policy: z.unknown(),
      handoff: z.unknown(),
      callback: z.unknown(),
      now: isoDateTimeSchema
    })
    .strict()
    .safeParse(clone);
  if (!envelope.success) return failure('request_mismatch');

  let policy: TrackBRouterPolicy;
  let handoff: TrackBEligibilityHandoff;
  try {
    policy = trackBRouterPolicySchema.parse(envelope.data.policy);
    handoff = parseHandoff(
      envelope.data.environment,
      policy,
      envelope.data.handoff
    );
  } catch {
    return failure('request_mismatch');
  }
  if (handoff.status !== 'pending') return failure('callback_replayed');
  if (Date.parse(envelope.data.now) >= Date.parse(handoff.expiresAt)) {
    return failure('handoff_expired');
  }

  const schemas = createTrackBRouterSchemas(envelope.data.environment, policy);
  const callback = schemas.eligibilityCallbackSchema.safeParse(
    envelope.data.callback
  );
  if (!callback.success) return failure('callback_unauthenticated');
  const value = callback.data;
  if (
    !isNonzeroBytes32(value.providerAuthenticationRef) ||
    !isNonzeroBytes32(value.resultRef) ||
    value.handoffId.toLowerCase() !== handoff.handoffId.toLowerCase() ||
    value.providerId !== handoff.providerId ||
    Date.parse(value.verifiedAt) < Date.parse(handoff.createdAt) ||
    Date.parse(value.verifiedAt) > Date.parse(envelope.data.now) ||
    Date.parse(value.expiresAt) <= Date.parse(envelope.data.now) ||
    Date.parse(value.expiresAt) > Date.parse(handoff.expiresAt)
  ) {
    return failure('request_mismatch');
  }

  const result: TrackBEligibilityStatus =
    value.decision === 'eligible'
      ? {
          status: 'eligible',
          eligibilityId: value.resultRef,
          wallet: handoff.request.wallet,
          chainId: handoff.request.chainId,
          action: handoff.request.action,
          assetId: handoff.request.assetId,
          assetContract: handoff.request.assetContract,
          tokenIn: handoff.request.tokenIn,
          tokenOut: handoff.request.tokenOut,
          exactInput: handoff.request.exactInput,
          policyId: handoff.request.policyId,
          policyVersion: handoff.request.policyVersion,
          providerId: value.providerId,
          verifiedAt: value.verifiedAt,
          expiresAt: value.expiresAt,
          schemaVersion: '1.0.0'
        }
      : {
          status: value.decision,
          expiresAt: value.expiresAt,
          schemaVersion: '1.0.0'
        };
  const parsedResult = schemas.eligibilityStatusSchema.parse(result);
  return success(
    deepFreeze({
      handoffId: handoff.handoffId,
      providerId: handoff.providerId,
      browserSessionRef: handoff.browserSessionRef,
      request: handoff.request,
      createdAt: handoff.createdAt,
      expiresAt: handoff.expiresAt,
      status: value.decision,
      result: parsedResult,
      schemaVersion: '1.0.0' as const
    })
  );
}

export function cancelTrackBEligibilityHandoff(
  input: unknown
): TrackBEligibilityLifecycleResult<TrackBEligibilityHandoff> {
  let clone: unknown;
  try {
    clone = inspectAndClone(input);
  } catch {
    return failure('request_mismatch');
  }
  const envelope = z
    .object({
      environment: economicEnvironmentSchema,
      policy: z.unknown(),
      handoff: z.unknown(),
      session: z.unknown(),
      now: isoDateTimeSchema
    })
    .strict()
    .safeParse(clone);
  if (!envelope.success) return failure('request_mismatch');

  let context: ReturnType<typeof parseContext>;
  let session: TrackBEligibilitySessionContext;
  try {
    context = parseContext({
      environment: envelope.data.environment,
      policy: envelope.data.policy,
      handoff: envelope.data.handoff,
      now: envelope.data.now
    });
    session = createTrackBRouterSchemas(
      context.environment,
      context.policy
    ).eligibilitySessionContextSchema.parse(envelope.data.session);
  } catch {
    return failure('request_mismatch');
  }
  if (!sessionMatches(context.handoff, session)) {
    return failure('session_not_found');
  }
  if (context.handoff.status !== 'pending') {
    return failure('request_mismatch');
  }
  if (Date.parse(context.now) >= Date.parse(context.handoff.expiresAt)) {
    return failure('handoff_expired');
  }

  const result: TrackBEligibilityStatus = deepFreeze({
    status: 'cancelled',
    expiresAt: context.handoff.expiresAt,
    schemaVersion: '1.0.0'
  });
  return success(
    deepFreeze({
      ...context.handoff,
      status: 'cancelled' as const,
      result
    })
  );
}

export function readTrackBEligibilityStatus(
  input: unknown
): TrackBEligibilityLifecycleResult<TrackBEligibilityStatus> {
  let clone: unknown;
  try {
    clone = inspectAndClone(input);
  } catch {
    return failure('request_mismatch');
  }
  const envelope = z
    .object({
      environment: economicEnvironmentSchema,
      policy: z.unknown(),
      handoff: z.unknown(),
      session: z.unknown(),
      now: isoDateTimeSchema
    })
    .strict()
    .safeParse(clone);
  if (!envelope.success) return failure('request_mismatch');

  let context: ReturnType<typeof parseContext>;
  let session: TrackBEligibilitySessionContext;
  try {
    context = parseContext({
      environment: envelope.data.environment,
      policy: envelope.data.policy,
      handoff: envelope.data.handoff,
      now: envelope.data.now
    });
    session = createTrackBRouterSchemas(
      context.environment,
      context.policy
    ).eligibilitySessionContextSchema.parse(envelope.data.session);
  } catch {
    return failure('request_mismatch');
  }
  if (!sessionMatches(context.handoff, session)) {
    return failure('session_not_found');
  }

  const isExpired =
    Date.parse(context.now) >= Date.parse(context.handoff.expiresAt) ||
    (context.handoff.status !== 'pending' &&
      context.handoff.status !== 'cancelled' &&
      Date.parse(context.now) >= Date.parse(context.handoff.result.expiresAt));
  if (isExpired) {
    return success(
      deepFreeze({
        status: 'expired' as const,
        expiresAt:
          context.handoff.status === 'pending'
            ? context.handoff.expiresAt
            : context.handoff.result.expiresAt,
        schemaVersion: '1.0.0' as const
      })
    );
  }
  if (context.handoff.status === 'pending') {
    return success(
      deepFreeze({
        status: 'pending' as const,
        expiresAt: context.handoff.expiresAt,
        schemaVersion: '1.0.0' as const
      })
    );
  }
  return success(context.handoff.result);
}
