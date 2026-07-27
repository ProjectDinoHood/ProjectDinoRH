import { z } from 'zod';
import {
  economicEnvironmentSchema,
  unsignedDecimalStringSchema,
  type EconomicEnvironment
} from './economic.js';
import { isoDateTimeSchema, publicIdentifierSchema } from './manifests.js';
import {
  createTrackBRouterSchemas,
  trackBRouterPolicySchema,
  type TrackBQuoteRequest,
  type TrackBQuoteResult,
  type TrackBRouterPolicy
} from './track-b-router.js';

const maximumInputDepth = 12;
const maximumInputProperties = 2000;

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
      throw new Error('Venue quote input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Venue quote input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Venue quote input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Venue quote input exceeds the property bound.');
  }
  for (const key of keys) {
    if (typeof key === 'symbol') {
      throw new Error('Venue quote input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Venue quote input contains an unsafe property.');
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

export type TrackBVenueQuoteComparisonInput = Readonly<{
  environment: EconomicEnvironment;
  policy: TrackBRouterPolicy;
  request: TrackBQuoteRequest;
  comparisonReferenceBlock: string;
  comparisonObservedAt: string;
  comparisonExpiresAt: string;
  quotes: readonly [unknown];
  schemaVersion: '1.0.0';
}>;

export function buildTrackBVenueQuoteComparison(
  input: unknown
): TrackBQuoteResult {
  const envelope = z
    .object({
      environment: economicEnvironmentSchema,
      policy: z.unknown(),
      request: z.unknown(),
      comparisonReferenceBlock: unsignedDecimalStringSchema,
      comparisonObservedAt: isoDateTimeSchema,
      comparisonExpiresAt: isoDateTimeSchema,
      quotes: z.tuple([z.unknown()]),
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .parse(inspectAndClone(input));
  const policy = trackBRouterPolicySchema.parse(envelope.policy);
  const schemas = createTrackBRouterSchemas(envelope.environment, policy);
  const request = schemas.quoteRequestSchema.parse(envelope.request);
  const venueIdSchema = z
    .object({ venueId: publicIdentifierSchema })
    .passthrough();
  const indexed = envelope.quotes.map((quote) => ({
    venueId: venueIdSchema.parse(quote).venueId,
    quote
  }));
  const ordered = policy.approvedVenues.map((venue) =>
    indexed.find((candidate) => candidate.venueId === venue.venueId)
  );
  if (
    new Set(indexed.map((candidate) => candidate.venueId)).size !== 1 ||
    ordered.some((candidate) => candidate === undefined)
  ) {
    throw new Error('Venue quote slot does not match the exact policy venue.');
  }

  const result = schemas.quoteResultForRequestSchema(request).parse({
    requestFingerprint: schemas.hashQuoteRequest(request),
    slippageBps: request.slippageBps,
    comparisonReferenceBlock: envelope.comparisonReferenceBlock,
    comparisonObservedAt: envelope.comparisonObservedAt,
    comparisonExpiresAt: envelope.comparisonExpiresAt,
    quotes: [ordered[0]!.quote],
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0'
  });
  const availableQuoteIds = result.quotes.flatMap((quote) =>
    quote.status === 'available' ? [quote.quoteId] : []
  );
  if (new Set(availableQuoteIds).size !== availableQuoteIds.length) {
    throw new Error('Available venue quote IDs must be unique.');
  }
  return result;
}
