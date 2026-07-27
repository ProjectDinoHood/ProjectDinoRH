import {
  buildTrackBVenueQuoteComparison,
  createTrackBRouterSchemas,
  economicEnvironmentSchema,
  isoDateTimeSchema,
  publicIdentifierSchema,
  trackBRouterPolicySchema,
  unsignedDecimalStringSchema,
  type TrackBQuoteRequest,
  type TrackBQuoteResult
} from '@project-dino/contracts';

const maximumInputDepth = 12;
const maximumInputProperties = 2000;
const inputKeys = [
  'environment',
  'policy',
  'request',
  'comparisonReferenceBlock',
  'comparisonObservedAt',
  'comparisonExpiresAt',
  'schemaVersion'
] as const;
const adapterKeys = ['venueId', 'adapterId', 'quote'] as const;

type AdapterOutcome =
  | Readonly<{ status: 'fulfilled'; value: unknown }>
  | Readonly<{ status: 'rejected' }>
  | Readonly<{ status: 'timed_out' }>;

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
      throw new Error('Venue adapter input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Venue adapter input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Venue adapter input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Venue adapter input exceeds the property bound.');
  }
  for (const key of keys) {
    if (typeof key === 'symbol') {
      throw new Error('Venue adapter input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Venue adapter input contains an unsafe property.');
    }
    if (!(isArray && key === 'length')) {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  }
  active.delete(value);
}

function inspectAndClone(input: unknown): Record<string, unknown> {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  const clone: unknown = structuredClone(input);
  if (
    typeof clone !== 'object' ||
    clone === null ||
    Array.isArray(clone) ||
    Reflect.getPrototypeOf(clone) !== Object.prototype
  ) {
    throw new Error('Venue adapter envelope must be a plain object.');
  }
  const keys = Reflect.ownKeys(clone);
  if (
    keys.length !== inputKeys.length ||
    inputKeys.some((key) => !keys.includes(key))
  ) {
    throw new Error('Venue adapter envelope has unknown or missing fields.');
  }
  return clone as Record<string, unknown>;
}

export type TrackBVenueQuoteContext = Readonly<{
  requestFingerprint: `0x${string}`;
  comparisonReferenceBlock: string;
  comparisonObservedAt: string;
  comparisonExpiresAt: string;
}>;

export interface TrackBVenueQuoteAdapterPort {
  readonly venueId: string;
  readonly adapterId: string;
  readonly quote: (
    request: TrackBQuoteRequest,
    context: TrackBVenueQuoteContext
  ) => Promise<unknown>;
}

function parseAdapter(adapter: TrackBVenueQuoteAdapterPort) {
  if (
    typeof adapter !== 'object' ||
    adapter === null ||
    Array.isArray(adapter) ||
    Reflect.getPrototypeOf(adapter) !== Object.prototype
  ) {
    throw new Error('Venue adapter port must be a plain object.');
  }
  const keys = Reflect.ownKeys(adapter);
  if (
    keys.length !== adapterKeys.length ||
    adapterKeys.some((key) => !keys.includes(key))
  ) {
    throw new Error('Venue adapter port has unknown or missing fields.');
  }
  for (const key of adapterKeys) {
    const descriptor = Reflect.getOwnPropertyDescriptor(adapter, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      throw new Error('Venue adapter port contains an unsafe property.');
    }
  }
  return {
    venueId: publicIdentifierSchema.parse(adapter.venueId),
    adapterId: publicIdentifierSchema.parse(adapter.adapterId),
    quote: adapter.quote
  };
}

function parseTrustedTime(value: Date): string {
  if (
    !(value instanceof Date) ||
    Reflect.getPrototypeOf(value) !== Date.prototype ||
    !Number.isFinite(value.getTime())
  ) {
    throw new Error('Venue comparison trusted time is invalid.');
  }
  return value.toISOString();
}

function collectWithTimeout(
  adapter: ReturnType<typeof parseAdapter>,
  request: TrackBQuoteRequest,
  context: TrackBVenueQuoteContext,
  timeoutMilliseconds: number
): Promise<AdapterOutcome> {
  return new Promise((resolve) => {
    let completed = false;
    const finish = (outcome: AdapterOutcome) => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const timer = setTimeout(
      () => finish({ status: 'timed_out' }),
      timeoutMilliseconds
    );
    Promise.resolve()
      .then(() => adapter.quote(request, context))
      .then(
        (value) => finish({ status: 'fulfilled', value }),
        () => finish({ status: 'rejected' })
      );
  });
}

export async function collectTrackBVenueQuoteComparison(
  input: unknown,
  adapters: readonly [TrackBVenueQuoteAdapterPort],
  collectedAt: Date
): Promise<TrackBQuoteResult> {
  const envelope = inspectAndClone(input);
  const environment = economicEnvironmentSchema.parse(envelope.environment);
  const policy = trackBRouterPolicySchema.parse(envelope.policy);
  const schemas = createTrackBRouterSchemas(environment, policy);
  const request = schemas.quoteRequestSchema.parse(envelope.request);
  const context = deepFreeze({
    requestFingerprint: schemas.hashQuoteRequest(request) as `0x${string}`,
    comparisonReferenceBlock: unsignedDecimalStringSchema.parse(
      envelope.comparisonReferenceBlock
    ),
    comparisonObservedAt: isoDateTimeSchema.parse(
      envelope.comparisonObservedAt
    ),
    comparisonExpiresAt: isoDateTimeSchema.parse(envelope.comparisonExpiresAt)
  });
  const trustedTime = parseTrustedTime(collectedAt);
  const timeoutMilliseconds =
    Date.parse(context.comparisonExpiresAt) -
    Date.parse(context.comparisonObservedAt);
  if (
    context.comparisonObservedAt !== trustedTime ||
    !Number.isSafeInteger(timeoutMilliseconds) ||
    timeoutMilliseconds < 1 ||
    timeoutMilliseconds > policy.quoteTtlSeconds * 1000
  ) {
    throw new Error('Venue comparison time does not match the trusted clock.');
  }
  if (envelope.schemaVersion !== '1.0.0') {
    throw new Error('Venue adapter envelope version is invalid.');
  }
  if (!Array.isArray(adapters) || adapters.length !== 1) {
    throw new Error('Exactly one Uniswap venue adapter is required.');
  }
  const parsedAdapters = adapters.map(parseAdapter);
  const ordered = policy.approvedVenues.map((venue) =>
    parsedAdapters.find(
      (adapter) =>
        adapter.venueId === venue.venueId &&
        adapter.adapterId === venue.adapterId
    )
  );
  if (
    new Set(parsedAdapters.map((adapter) => adapter.venueId)).size !== 1 ||
    ordered.some((adapter) => adapter === undefined)
  ) {
    throw new Error('Venue adapter identity does not match the policy venue.');
  }

  const unavailable = (
    index: 0,
    reason: 'venue_unavailable' | 'invalid_response' | 'timeout'
  ) => ({
    status: 'unavailable' as const,
    venueId: policy.approvedVenues[index].venueId,
    requestFingerprint: context.requestFingerprint,
    chainId: request.chainId,
    tokenIn: request.tokenIn,
    tokenOut: request.tokenOut,
    exactInput: request.exactInput,
    reason,
    referenceBlock: context.comparisonReferenceBlock,
    observedAt: context.comparisonObservedAt,
    expiresAt: context.comparisonExpiresAt,
    schemaVersion: '1.0.0' as const
  });
  const settled = await Promise.all(
    ordered.map((adapter) =>
      collectWithTimeout(adapter!, request, context, timeoutMilliseconds)
    )
  );
  const quotes = settled.map((outcome, index) => {
    const typedIndex = index as 0;
    if (outcome.status === 'timed_out') {
      return unavailable(typedIndex, 'timeout');
    }
    if (outcome.status === 'rejected') {
      return unavailable(typedIndex, 'venue_unavailable');
    }
    try {
      const validation = buildTrackBVenueQuoteComparison({
        environment,
        policy,
        request,
        comparisonReferenceBlock: context.comparisonReferenceBlock,
        comparisonObservedAt: context.comparisonObservedAt,
        comparisonExpiresAt: context.comparisonExpiresAt,
        quotes: [outcome.value],
        schemaVersion: '1.0.0'
      });
      return validation.quotes[typedIndex];
    } catch {
      return unavailable(typedIndex, 'invalid_response');
    }
  }) as [unknown];

  return buildTrackBVenueQuoteComparison({
    environment,
    policy,
    request,
    comparisonReferenceBlock: context.comparisonReferenceBlock,
    comparisonObservedAt: context.comparisonObservedAt,
    comparisonExpiresAt: context.comparisonExpiresAt,
    quotes,
    schemaVersion: '1.0.0'
  });
}
