import { z } from 'zod';
import {
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  evmBytes32Schema,
  unsignedDecimalStringSchema,
  type EconomicEnvironment
} from './economic.js';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

const maximumInputDepth = 12;
const maximumInputProperties = 20_000;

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
      throw new Error('Directory input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Directory input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Directory input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Directory input exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Directory input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) {
        throw new Error('Directory input contains an unsafe property.');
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

function refineObservationWindow(
  value: { observedAt: string; expiresAt: string },
  context: z.RefinementCtx
): void {
  if (Date.parse(value.observedAt) >= Date.parse(value.expiresAt)) {
    context.addIssue({
      code: 'custom',
      path: ['expiresAt'],
      message: 'Directory observation window is invalid.'
    });
  }
}

const candidateShape = {
  registryEntryId: publicIdentifierSchema,
  assetId: publicIdentifierSchema,
  contractAddress: evmAddressSchema,
  codeHash: evmBytes32Schema,
  name: z.string().min(1).max(120),
  symbol: z.string().min(1).max(24)
} as const;

const directoryRegistryCandidateSchema = z
  .object({
    status: z.literal('candidate'),
    ...candidateShape,
    decimals: z.number().int().min(0).max(255),
    proxyAmbiguous: z.literal(false)
  })
  .strict();

const directoryRegistryUnsupportedSchema = z
  .object({
    status: z.literal('unsupported'),
    ...candidateShape,
    reason: z.enum([
      'proxy_ambiguous',
      'malformed_decimals',
      'unsupported_contract',
      'unsupported_metadata'
    ])
  })
  .strict();

const analyticsCandidateBaseShape = {
  analyticsId: publicIdentifierSchema,
  assetId: publicIdentifierSchema,
  methodologyId: publicIdentifierSchema
} as const;

const quotedAnalyticsCandidateShape = {
  ...analyticsCandidateBaseShape,
  status: z.literal('available'),
  amount: unsignedDecimalStringSchema,
  decimals: z.number().int().min(0).max(255),
  quoteAsset: evmAddressSchema
} as const;

const directoryAnalyticsCandidateSchemaInternal = z.union([
  z
    .object({
      ...analyticsCandidateBaseShape,
      status: z.literal('available'),
      kind: z.literal('holder_count'),
      count: unsignedDecimalStringSchema,
      interpretation: z.literal('public_addresses_not_beneficial_or_official')
    })
    .strict(),
  z
    .object({ ...quotedAnalyticsCandidateShape, kind: z.literal('tvl') })
    .strict(),
  z
    .object({ ...quotedAnalyticsCandidateShape, kind: z.literal('liquidity') })
    .strict(),
  z
    .object({ ...quotedAnalyticsCandidateShape, kind: z.literal('price') })
    .strict(),
  z
    .object({
      ...analyticsCandidateBaseShape,
      status: z.literal('available'),
      kind: z.literal('historical_performance'),
      startAmount: unsignedDecimalStringSchema,
      endAmount: unsignedDecimalStringSchema,
      decimals: z.number().int().min(0).max(255),
      quoteAsset: evmAddressSchema,
      periodStart: isoDateTimeSchema,
      periodEnd: isoDateTimeSchema
    })
    .strict()
    .superRefine((value, context) => {
      if (Date.parse(value.periodStart) >= Date.parse(value.periodEnd)) {
        context.addIssue({
          code: 'custom',
          path: ['periodEnd'],
          message: 'Directory analytics period is invalid.'
        });
      }
    }),
  z
    .object({
      ...analyticsCandidateBaseShape,
      status: z.literal('unavailable'),
      kind: z.enum([
        'holder_count',
        'tvl',
        'liquidity',
        'price',
        'historical_performance'
      ]),
      reason: z.enum([
        'missing_quote',
        'insufficient_history',
        'provider_disagreement',
        'stale',
        'source_unavailable',
        'unsupported'
      ])
    })
    .strict()
]);

const assetSourceIdsSchema = z
  .tuple([publicIdentifierSchema, publicIdentifierSchema])
  .superRefine((values, context) => {
    if (values[0] >= values[1]) {
      context.addIssue({
        code: 'custom',
        message: 'Directory source identifiers must be unique and sorted.'
      });
    }
  });

const analyticsSourceIdsSchema = z
  .array(publicIdentifierSchema)
  .min(1)
  .max(2)
  .superRefine((values, context) => {
    if (
      new Set(values).size !== values.length ||
      values.some((value, index) => index > 0 && value <= values[index - 1]!)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Analytics source identifiers must be unique and sorted.'
      });
    }
  });

const directoryStateSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('verified'),
    reason: z.literal('exact_provider_agreement')
  }),
  z.object({
    state: z.literal('incomplete'),
    reason: z.literal('missing_provider_entry')
  }),
  z.object({
    state: z.literal('conflicting'),
    reason: z.enum([
      'registry_replacement',
      'identity_mismatch',
      'contract_mismatch',
      'code_mismatch',
      'metadata_mismatch',
      'reference_mismatch'
    ])
  }),
  z.object({ state: z.literal('stale'), reason: z.literal('expired') }),
  z.object({
    state: z.literal('unavailable'),
    reason: z.enum(['provider_unavailable', 'noncanonical_reference'])
  }),
  z.object({
    state: z.literal('unsupported'),
    reason: z.enum([
      'proxy_ambiguous',
      'malformed_decimals',
      'unsupported_contract',
      'unsupported_metadata'
    ])
  })
]);

function refineAvailableSnapshot(
  value: {
    entries: Array<{
      registryEntryId: string;
      assetId: string;
      contractAddress: string;
    }>;
    analytics: Array<{
      analyticsId: string;
      assetId: string;
      kind: string;
    }>;
    observedAt: string;
    expiresAt: string;
  },
  context: z.RefinementCtx
): void {
  refineObservationWindow(value, context);
  const entryIds = new Set<string>();
  const assetIds = new Set<string>();
  const addresses = new Set<string>();
  value.entries.forEach((entry, index) => {
    const address = entry.contractAddress.toLowerCase();
    if (
      entryIds.has(entry.registryEntryId) ||
      assetIds.has(entry.assetId.toLowerCase()) ||
      addresses.has(address) ||
      (index > 0 &&
        entry.registryEntryId <= value.entries[index - 1]!.registryEntryId)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['entries', index],
        message: 'Directory registry entries must be unique and sorted.'
      });
    }
    entryIds.add(entry.registryEntryId);
    assetIds.add(entry.assetId.toLowerCase());
    addresses.add(address);
  });
  const analyticsIds = new Set<string>();
  let previousKey: string | undefined;
  value.analytics.forEach((analytics, index) => {
    const key = `${analytics.assetId.toLowerCase()}\0${analytics.kind}`;
    if (
      analyticsIds.has(analytics.analyticsId) ||
      (previousKey !== undefined && key <= previousKey)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['analytics', index],
        message: 'Directory analytics must be unique and sorted.'
      });
    }
    analyticsIds.add(analytics.analyticsId);
    previousKey = key;
  });
}

export function createDirectorySchemas(environment: EconomicEnvironment) {
  const parsedEnvironment = economicEnvironmentSchema.parse(environment);
  const chainId = economicChainIdByEnvironment[parsedEnvironment];
  const providerIdentityShape = {
    providerId: publicIdentifierSchema,
    environment: z.literal(parsedEnvironment),
    chainId: z.literal(chainId),
    registryId: publicIdentifierSchema,
    registryContract: evmAddressSchema,
    observedAt: isoDateTimeSchema
  } as const;
  const directoryProviderSnapshotSchema = hardenedSchema(
    z.discriminatedUnion('status', [
      z
        .object({
          status: z.literal('available'),
          ...providerIdentityShape,
          referenceBlock: unsignedDecimalStringSchema,
          referenceHash: evmBytes32Schema,
          expiresAt: isoDateTimeSchema,
          finality: z.literal('final'),
          entries: z
            .array(
              z.discriminatedUnion('status', [
                directoryRegistryCandidateSchema,
                directoryRegistryUnsupportedSchema
              ])
            )
            .max(500),
          analytics: z
            .array(directoryAnalyticsCandidateSchemaInternal)
            .max(2500)
        })
        .strict()
        .superRefine(refineAvailableSnapshot),
      z
        .object({
          status: z.literal('unavailable'),
          ...providerIdentityShape,
          reason: z.enum([
            'timeout',
            'unavailable',
            'invalid_response',
            'wrong_environment'
          ])
        })
        .strict()
    ])
  );
  const directoryAnalyticsCandidateSchema = hardenedSchema(
    directoryAnalyticsCandidateSchemaInternal
  );
  const directoryAssetObservationSchema = hardenedSchema(
    z
      .object({
        observationId: publicIdentifierSchema,
        environment: z.literal(parsedEnvironment),
        chainId: z.literal(chainId),
        registryId: publicIdentifierSchema,
        registryEntryId: publicIdentifierSchema,
        assetId: publicIdentifierSchema,
        contractAddress: evmAddressSchema,
        codeHash: evmBytes32Schema,
        name: z.string().min(1).max(120),
        symbol: z.string().min(1).max(24),
        decimals: z.number().int().min(0).max(255).nullable(),
        sourceIds: assetSourceIdsSchema,
        referenceBlock: unsignedDecimalStringSchema,
        referenceHash: evmBytes32Schema,
        observedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        economicallyEligible: z.literal(false),
        schemaVersion: z.literal('1.0.0')
      })
      .and(directoryStateSchema)
      .superRefine((value, context) => {
        refineObservationWindow(value, context);
        if ((value.state === 'unsupported') !== (value.decimals === null)) {
          context.addIssue({
            code: 'custom',
            path: ['decimals'],
            message: 'Only unsupported directory evidence may omit decimals.'
          });
        }
      })
  );
  const analyticsObservationBase = {
    ...analyticsCandidateBaseShape,
    environment: z.literal(parsedEnvironment),
    chainId: z.literal(chainId),
    sourceIds: analyticsSourceIdsSchema,
    referenceBlock: unsignedDecimalStringSchema,
    referenceHash: evmBytes32Schema,
    observedAt: isoDateTimeSchema,
    expiresAt: isoDateTimeSchema,
    schemaVersion: z.literal('1.0.0')
  } as const;
  const analyticsObservation = <Shape extends z.ZodRawShape>(shape: Shape) =>
    z.object(shape).strict();
  const directoryAnalyticsObservationSchema = hardenedSchema(
    z
      .union([
        analyticsObservation({
          ...analyticsObservationBase,
          status: z.literal('available'),
          kind: z.literal('holder_count'),
          count: unsignedDecimalStringSchema,
          interpretation: z.literal(
            'public_addresses_not_beneficial_or_official'
          )
        }),
        ...(['tvl', 'liquidity', 'price'] as const).map((kind) =>
          analyticsObservation({
            ...analyticsObservationBase,
            status: z.literal('available'),
            kind: z.literal(kind),
            amount: unsignedDecimalStringSchema,
            decimals: z.number().int().min(0).max(255),
            quoteAsset: evmAddressSchema
          })
        ),
        analyticsObservation({
          ...analyticsObservationBase,
          status: z.literal('available'),
          kind: z.literal('historical_performance'),
          startAmount: unsignedDecimalStringSchema,
          endAmount: unsignedDecimalStringSchema,
          decimals: z.number().int().min(0).max(255),
          quoteAsset: evmAddressSchema,
          periodStart: isoDateTimeSchema,
          periodEnd: isoDateTimeSchema
        }),
        analyticsObservation({
          ...analyticsObservationBase,
          status: z.literal('unavailable'),
          kind: z.enum([
            'holder_count',
            'tvl',
            'liquidity',
            'price',
            'historical_performance'
          ]),
          reason: z.enum([
            'missing_quote',
            'insufficient_history',
            'provider_disagreement',
            'stale',
            'source_unavailable',
            'unsupported'
          ])
        })
      ])
      .superRefine((value, context) => {
        refineObservationWindow(value, context);
        if (
          value.status === 'available' &&
          value.kind === 'historical_performance' &&
          Date.parse(value.periodStart) >= Date.parse(value.periodEnd)
        ) {
          context.addIssue({
            code: 'custom',
            path: ['periodEnd'],
            message: 'Directory analytics period is invalid.'
          });
        }
      })
  );
  const directoryListRequestSchema = hardenedSchema(
    z
      .object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .transform((value) => value.toLowerCase())
          .optional(),
        states: z
          .array(
            z.enum([
              'verified',
              'incomplete',
              'conflicting',
              'stale',
              'unavailable',
              'unsupported'
            ])
          )
          .max(6)
          .superRefine((values, context) => {
            if (
              new Set(values).size !== values.length ||
              values.some(
                (value, index) => index > 0 && value <= values[index - 1]!
              )
            ) {
              context.addIssue({
                code: 'custom',
                message: 'Directory state filters must be unique and sorted.'
              });
            }
          })
          .optional(),
        limit: z.number().int().min(1).max(100),
        afterAssetId: publicIdentifierSchema.optional()
      })
      .strict()
  );
  const directoryPageSchema = hardenedSchema(
    z
      .object({
        items: z.array(directoryAssetObservationSchema).max(100),
        nextAfterAssetId: publicIdentifierSchema.optional(),
        asOf: isoDateTimeSchema
      })
      .strict()
      .superRefine((value, context) => {
        value.items.forEach((item, index) => {
          if (index > 0 && item.assetId <= value.items[index - 1]!.assetId) {
            context.addIssue({
              code: 'custom',
              path: ['items', index, 'assetId'],
              message: 'Directory page items must have unique asset-ID order.'
            });
          }
        });
        if (
          value.nextAfterAssetId !== undefined &&
          value.nextAfterAssetId !== value.items.at(-1)?.assetId
        ) {
          context.addIssue({
            code: 'custom',
            path: ['nextAfterAssetId'],
            message: 'Directory page cursor must identify its last item.'
          });
        }
      })
  );

  return {
    environment: parsedEnvironment,
    chainId,
    directoryAnalyticsCandidateSchema,
    directoryAnalyticsObservationSchema,
    directoryAssetObservationSchema,
    directoryListRequestSchema,
    directoryPageSchema,
    directoryProviderSnapshotSchema
  } as const;
}

export type DirectoryProviderSnapshot = z.infer<
  ReturnType<typeof createDirectorySchemas>['directoryProviderSnapshotSchema']
>;
export type DirectoryAssetObservation = z.infer<
  ReturnType<typeof createDirectorySchemas>['directoryAssetObservationSchema']
>;
export type DirectoryAnalyticsObservation = z.infer<
  ReturnType<
    typeof createDirectorySchemas
  >['directoryAnalyticsObservationSchema']
>;
export type DirectoryListRequest = z.infer<
  ReturnType<typeof createDirectorySchemas>['directoryListRequestSchema']
>;
export type DirectoryPage = z.infer<
  ReturnType<typeof createDirectorySchemas>['directoryPageSchema']
>;
