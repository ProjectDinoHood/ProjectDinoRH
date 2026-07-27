import { z } from 'zod';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

export { economicCapabilityNames } from './manifests.js';

export const economicEnvironmentSchema = z.enum(['testnet', 'mainnet']);
export type EconomicEnvironment = z.infer<typeof economicEnvironmentSchema>;

export const economicChainIdByEnvironment = {
  testnet: 46630,
  mainnet: 4663
} as const;

export type EconomicChainId =
  (typeof economicChainIdByEnvironment)[EconomicEnvironment];

export const evmBytes32Schema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
export const unsignedDecimalStringSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,77})$/);
export const positiveDecimalStringSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,77}$/);
export const economicVenueQuoteStatusSchema = z.enum([
  'available',
  'unavailable'
]);
export const economicVenueQuoteUnavailableReasonSchema = z.enum([
  'timeout',
  'stale',
  'invalid_response',
  'provider_disagreement',
  'insufficient_liquidity',
  'excessive_price_impact',
  'venue_unavailable',
  'unsupported_pair',
  'quote_expired'
]);
export const economicVenueFeeSchema = z
  .object({
    assetContract: evmAddressSchema.refine(
      (value) => value.toLowerCase() !== `0x${'0'.repeat(40)}`
    ),
    amount: unsignedDecimalStringSchema
  })
  .strict();
export const economicQuoteAmountBasisSchema = z.literal(
  'net_output_after_venue_fee'
);
const nonzeroAddressSchema = evmAddressSchema.refine(
  (value) => value.toLowerCase() !== `0x${'0'.repeat(40)}`
);
export const economicEntryActionSchema = z.enum(['wrap', 'swap', 'stake']);
export const economicExitActionSchema = z.enum(['unwrap', 'unstake', 'claim']);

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
      throw new Error('Economic input contains an unsafe number.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Economic input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Economic input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Economic input exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Economic input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      !descriptor.enumerable
    ) {
      if (!(isArray && key === 'length')) {
        throw new Error('Economic input contains an unsafe property.');
      }
    } else {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  });
  active.delete(value);
}

function inspectAndCloneInput(input: unknown): unknown {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(input);
}

function hardenedSchema<Output>(schema: z.ZodType<Output>) {
  return z
    .preprocess((input) => inspectAndCloneInput(input), schema)
    .transform((value) => deepFreeze(value));
}

const sortedEvidenceIdsSchema = z
  .array(publicIdentifierSchema)
  .min(1)
  .max(100)
  .superRefine((values, context) => {
    if (
      new Set(values).size !== values.length ||
      values.some((value, index) => index > 0 && value <= values[index - 1]!)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Economic evidence identifiers must be unique and sorted.'
      });
    }
  });

function refineWindow(
  value: { issuedAt: string; validFrom: string; expiresAt: string },
  context: z.RefinementCtx
): void {
  const issuedAt = Date.parse(value.issuedAt);
  const validFrom = Date.parse(value.validFrom);
  const expiresAt = Date.parse(value.expiresAt);
  if (issuedAt > validFrom || validFrom >= expiresAt) {
    context.addIssue({
      code: 'custom',
      path: ['expiresAt'],
      message: 'Economic authorization window is invalid.'
    });
  }
}

export function createEconomicSchemas(environment: EconomicEnvironment) {
  const parsedEnvironment = economicEnvironmentSchema.parse(environment);
  const chainId = economicChainIdByEnvironment[parsedEnvironment];
  const economicChainIdSchema = z.literal(chainId);
  const retailEconomicAuthorizationSchema = hardenedSchema(
    z
      .object({
        authorizationId: evmBytes32Schema,
        wallet: evmAddressSchema,
        chainId: economicChainIdSchema,
        policyId: publicIdentifierSchema,
        providerId: publicIdentifierSchema,
        action: economicEntryActionSchema,
        assetId: publicIdentifierSchema,
        assetContract: evmAddressSchema,
        targetContract: evmAddressSchema,
        maximumAmount: positiveDecimalStringSchema,
        nonce: unsignedDecimalStringSchema,
        issuedAt: isoDateTimeSchema,
        validFrom: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine(refineWindow)
  );
  const exitActionLimitShape = {
    assetContract: evmAddressSchema,
    maximumAmount: positiveDecimalStringSchema
  } as const;
  const economicExitActionLimitsSchema = hardenedSchema(
    z.union([
      z.tuple([
        z
          .object({ action: z.literal('unwrap'), ...exitActionLimitShape })
          .strict()
      ]),
      z.tuple([
        z
          .object({ action: z.literal('unstake'), ...exitActionLimitShape })
          .strict(),
        z
          .object({ action: z.literal('claim'), ...exitActionLimitShape })
          .strict()
      ])
    ])
  );
  const economicExitEntitlementBaseSchema = z
    .object({
      entitlementId: evmBytes32Schema,
      wallet: evmAddressSchema,
      chainId: economicChainIdSchema,
      assetId: publicIdentifierSchema,
      assetContract: evmAddressSchema,
      positionContract: evmAddressSchema,
      actionLimits: economicExitActionLimitsSchema,
      exitPolicyId: publicIdentifierSchema,
      recordedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      if (Date.parse(value.recordedAt) >= Date.parse(value.expiresAt)) {
        context.addIssue({
          code: 'custom',
          path: ['expiresAt'],
          message: 'Economic exit entitlement window is invalid.'
        });
      }
      value.actionLimits.forEach((limit, index) => {
        if (
          (limit.action === 'unwrap' || limit.action === 'unstake') &&
          limit.assetContract.toLowerCase() !==
            value.assetContract.toLowerCase()
        ) {
          context.addIssue({
            code: 'custom',
            path: ['actionLimits', index, 'assetContract'],
            message: 'Economic exit limit asset conflicts with entitlement.'
          });
        }
      });
      if (
        value.actionLimits.length === 2 &&
        value.actionLimits[1].assetContract.toLowerCase() ===
          value.assetContract.toLowerCase()
      ) {
        context.addIssue({
          code: 'custom',
          path: ['actionLimits', 1, 'assetContract'],
          message: 'Economic claim asset conflicts with staked asset.'
        });
      }
    });
  const economicExitEntitlementSchema = hardenedSchema(
    economicExitEntitlementBaseSchema
  );
  const economicAssetQualificationSchema = hardenedSchema(
    z
      .object({
        qualificationId: evmBytes32Schema,
        environment: z.literal(parsedEnvironment),
        chainId: economicChainIdSchema,
        assetId: publicIdentifierSchema,
        sourceToken: nonzeroAddressSchema,
        wrapperVault: nonzeroAddressSchema,
        wrappedToken: nonzeroAddressSchema,
        usdG: nonzeroAddressSchema,
        decimals: z.number().int().min(0).max(255),
        sourceCodeHash: evmBytes32Schema,
        evidenceIds: sortedEvidenceIdsSchema,
        proxyAmbiguous: z.literal(false),
        feeOnTransfer: z.literal(false),
        rebasing: z.literal(false),
        unsupportedCallbacks: z.literal(false),
        mutableIdentity: z.literal(false),
        sourceControlsPreserved: z.literal(true),
        observedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        const addresses = [
          value.sourceToken,
          value.wrapperVault,
          value.wrappedToken,
          value.usdG
        ].map((address) => address.toLowerCase());
        if (new Set(addresses).size !== addresses.length) {
          context.addIssue({
            code: 'custom',
            message: 'Economic asset addresses conflict.'
          });
        }
        if (Date.parse(value.observedAt) >= Date.parse(value.expiresAt)) {
          context.addIssue({
            code: 'custom',
            path: ['expiresAt'],
            message: 'Economic qualification window is invalid.'
          });
        }
      })
  );
  const availableVenueQuoteBaseSchema = z
    .object({
      status: z.literal('available'),
      quoteId: publicIdentifierSchema,
      venueId: publicIdentifierSchema,
      chainId: economicChainIdSchema,
      router: nonzeroAddressSchema,
      tokenIn: nonzeroAddressSchema,
      tokenOut: nonzeroAddressSchema,
      exactInput: positiveDecimalStringSchema,
      expectedOutput: unsignedDecimalStringSchema,
      minimumOutput: unsignedDecimalStringSchema,
      venueFee: economicVenueFeeSchema,
      dinoFeeUsdG: unsignedDecimalStringSchema,
      referenceBlock: unsignedDecimalStringSchema,
      observedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      calldataHash: evmBytes32Schema
    })
    .strict()
    .superRefine((value, context) => {
      if (
        value.tokenIn.toLowerCase() === value.tokenOut.toLowerCase() ||
        BigInt(value.minimumOutput) > BigInt(value.expectedOutput) ||
        Date.parse(value.observedAt) >= Date.parse(value.expiresAt)
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Available economic quote is inconsistent.'
        });
      }
    });
  const availableVenueQuoteSchema = hardenedSchema(
    availableVenueQuoteBaseSchema
  );
  const unavailableVenueQuoteBaseSchema = z
    .object({
      status: z.literal('unavailable'),
      venueId: publicIdentifierSchema,
      chainId: economicChainIdSchema,
      tokenIn: nonzeroAddressSchema,
      tokenOut: nonzeroAddressSchema,
      exactInput: positiveDecimalStringSchema,
      observedAt: isoDateTimeSchema,
      reason: economicVenueQuoteUnavailableReasonSchema
    })
    .strict();
  const unavailableVenueQuoteSchema = hardenedSchema(
    unavailableVenueQuoteBaseSchema
  );
  const venueQuoteResultBaseSchema = z.discriminatedUnion('status', [
    availableVenueQuoteBaseSchema,
    unavailableVenueQuoteBaseSchema
  ]);
  const venueQuoteResultSchema = hardenedSchema(venueQuoteResultBaseSchema);
  const twoVenueQuoteResultBaseSchema = z
    .tuple([venueQuoteResultBaseSchema, venueQuoteResultBaseSchema])
    .superRefine((values, context) => {
      const [first, second] = values;
      if (
        first.venueId === second.venueId ||
        first.chainId !== second.chainId ||
        first.tokenIn.toLowerCase() !== second.tokenIn.toLowerCase() ||
        first.tokenOut.toLowerCase() !== second.tokenOut.toLowerCase() ||
        first.exactInput !== second.exactInput ||
        (first.status === 'available' &&
          second.status === 'available' &&
          first.quoteId === second.quoteId)
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Two-venue quote results are inconsistent.'
        });
      }
    });
  const twoVenueQuoteResultSchema = hardenedSchema(
    twoVenueQuoteResultBaseSchema
  );
  const feeSchedule = (action: 'wrap' | 'unwrap' | 'swap') =>
    z
      .object({
        action: z.literal(action),
        feeScheduleId: evmBytes32Schema
      })
      .strict();
  const economicFeeManifestSchema = hardenedSchema(
    z
      .object({
        feeManifestId: publicIdentifierSchema,
        environment: z.literal(parsedEnvironment),
        chainId: economicChainIdSchema,
        usdG: nonzeroAddressSchema,
        collector: nonzeroAddressSchema,
        schedules: z.tuple([
          feeSchedule('wrap'),
          feeSchedule('unwrap'),
          feeSchedule('swap')
        ]),
        evidenceIds: sortedEvidenceIdsSchema,
        issuedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        if (
          value.usdG.toLowerCase() === value.collector.toLowerCase() ||
          new Set(value.schedules.map((schedule) => schedule.feeScheduleId))
            .size !== value.schedules.length ||
          Date.parse(value.issuedAt) >= Date.parse(value.expiresAt)
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Economic fee manifest is inconsistent.'
          });
        }
      })
  );
  const blockingExitOutcomeSchema = z.enum([
    'explicit_hold',
    'source_restriction',
    'source_pause',
    'unsafe_unwind'
  ]);
  const economicExitDecisionBaseSchema = z.discriminatedUnion('outcome', [
    z
      .object({
        outcome: z.literal('allow_with_collector'),
        collector: nonzeroAddressSchema,
        feeScheduleId: evmBytes32Schema,
        decisionReference: evmBytes32Schema
      })
      .strict(),
    z
      .object({
        outcome: z.literal('allow_with_waiver'),
        waiverEvidenceId: publicIdentifierSchema,
        decisionReference: evmBytes32Schema
      })
      .strict(),
    z
      .object({
        outcome: blockingExitOutcomeSchema,
        decisionReference: evmBytes32Schema
      })
      .strict()
  ]);
  const economicExitDecisionSchema = hardenedSchema(
    economicExitDecisionBaseSchema
  );
  const transactionBaseShape = {
    requestId: evmBytes32Schema,
    environment: z.literal(parsedEnvironment),
    chainId: economicChainIdSchema,
    wallet: nonzeroAddressSchema,
    targetContract: nonzeroAddressSchema,
    assetId: publicIdentifierSchema,
    assetContract: nonzeroAddressSchema,
    amount: positiveDecimalStringSchema,
    deadline: isoDateTimeSchema,
    schemaVersion: z.literal('1.0.0')
  } as const;
  const feeRequestShape = {
    feeScheduleId: evmBytes32Schema,
    feeAmountUsdG: unsignedDecimalStringSchema
  } as const;
  const economicTransactionRequestBaseSchema = z.discriminatedUnion('action', [
    z
      .object({
        ...transactionBaseShape,
        action: z.literal('wrap'),
        authorizationId: evmBytes32Schema,
        ...feeRequestShape
      })
      .strict(),
    z
      .object({
        ...transactionBaseShape,
        action: z.literal('unwrap'),
        entitlementId: evmBytes32Schema,
        exitDecision: economicExitDecisionBaseSchema
      })
      .strict(),
    z
      .object({
        ...transactionBaseShape,
        action: z.literal('swap'),
        authorizationId: evmBytes32Schema,
        quoteId: publicIdentifierSchema,
        venueId: publicIdentifierSchema,
        router: nonzeroAddressSchema,
        calldataHash: evmBytes32Schema,
        minimumOutput: unsignedDecimalStringSchema,
        ...feeRequestShape
      })
      .strict()
      .superRefine((value, context) => {
        if (value.router.toLowerCase() !== value.targetContract.toLowerCase()) {
          context.addIssue({
            code: 'custom',
            path: ['router'],
            message: 'Swap router conflicts with transaction target.'
          });
        }
      }),
    z
      .object({
        ...transactionBaseShape,
        action: z.literal('stake'),
        authorizationId: evmBytes32Schema
      })
      .strict(),
    z
      .object({
        ...transactionBaseShape,
        action: z.literal('unstake'),
        entitlementId: evmBytes32Schema,
        exitDecision: economicExitDecisionBaseSchema
      })
      .strict(),
    z
      .object({
        ...transactionBaseShape,
        action: z.literal('claim'),
        entitlementId: evmBytes32Schema,
        exitDecision: economicExitDecisionBaseSchema
      })
      .strict()
  ]);
  const economicTransactionRequestSchema = hardenedSchema(
    economicTransactionRequestBaseSchema
  );
  const economicActionSchema = z.enum([
    'wrap',
    'unwrap',
    'swap',
    'stake',
    'unstake',
    'claim'
  ]);
  const assetDeltasSchema = z
    .array(
      z
        .object({
          assetContract: nonzeroAddressSchema,
          direction: z.enum(['debit', 'credit']),
          amount: positiveDecimalStringSchema
        })
        .strict()
    )
    .min(1)
    .max(10)
    .superRefine((values, context) => {
      const identities = values.map(
        (value) => `${value.assetContract.toLowerCase()}:${value.direction}`
      );
      if (new Set(identities).size !== identities.length) {
        context.addIssue({
          code: 'custom',
          message: 'Economic receipt asset deltas must be unique.'
        });
      }
    });
  const receiptBaseShape = {
    receiptId: evmBytes32Schema,
    requestId: evmBytes32Schema,
    transactionHash: evmBytes32Schema,
    environment: z.literal(parsedEnvironment),
    chainId: economicChainIdSchema,
    wallet: nonzeroAddressSchema,
    targetContract: nonzeroAddressSchema,
    action: economicActionSchema,
    assetId: publicIdentifierSchema,
    assetDeltas: assetDeltasSchema,
    protocolFee: z
      .object({
        usdG: nonzeroAddressSchema,
        amount: unsignedDecimalStringSchema
      })
      .strict(),
    submittedAt: isoDateTimeSchema,
    schemaVersion: z.literal('1.0.0')
  } as const;
  const economicReceiptSchema = hardenedSchema(
    z.discriminatedUnion('status', [
      z
        .object({ status: z.literal('submitted'), ...receiptBaseShape })
        .strict(),
      z
        .object({
          status: z.literal('finalized'),
          ...receiptBaseShape,
          blockNumber: unsignedDecimalStringSchema,
          blockHash: evmBytes32Schema,
          finalizedAt: isoDateTimeSchema,
          explorerUrl: z
            .string()
            .max(2048)
            .url()
            .refine((value) => {
              const url = new URL(value);
              return (
                url.protocol === 'https:' &&
                url.username === '' &&
                url.password === ''
              );
            })
        })
        .strict()
        .superRefine((value, context) => {
          if (Date.parse(value.finalizedAt) < Date.parse(value.submittedAt)) {
            context.addIssue({
              code: 'custom',
              path: ['finalizedAt'],
              message: 'Economic receipt finality time is invalid.'
            });
          }
        }),
      z
        .object({
          status: z.literal('failed'),
          ...receiptBaseShape,
          reason: z.enum([
            'reverted',
            'rejected',
            'expired',
            'insufficient_finality'
          ])
        })
        .strict(),
      z
        .object({
          status: z.literal('orphaned'),
          ...receiptBaseShape,
          reason: z.literal('reorg')
        })
        .strict()
    ])
  );
  const exitFeeModeSchema = z.discriminatedUnion('mode', [
    z
      .object({
        mode: z.literal('collector'),
        collector: nonzeroAddressSchema,
        feeScheduleId: evmBytes32Schema
      })
      .strict(),
    z
      .object({
        mode: z.literal('waiver'),
        waiverEvidenceId: publicIdentifierSchema
      })
      .strict()
  ]);
  const economicExitPolicySchema = hardenedSchema(
    z
      .object({
        exitPolicyId: publicIdentifierSchema,
        environment: z.literal(parsedEnvironment),
        chainId: economicChainIdSchema,
        policyContract: nonzeroAddressSchema,
        approvedSwapRouter: nonzeroAddressSchema,
        approvedVenueCustodies: z.tuple([
          nonzeroAddressSchema,
          nonzeroAddressSchema
        ]),
        exitFeeMode: exitFeeModeSchema,
        evidenceIds: sortedEvidenceIdsSchema,
        issuedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema,
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        const addresses = [
          value.policyContract,
          value.approvedSwapRouter,
          ...value.approvedVenueCustodies,
          ...(value.exitFeeMode.mode === 'collector'
            ? [value.exitFeeMode.collector]
            : [])
        ].map((address) => address.toLowerCase());
        if (
          new Set(addresses).size !== addresses.length ||
          Date.parse(value.issuedAt) >= Date.parse(value.expiresAt)
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Economic exit policy is inconsistent.'
          });
        }
      })
  );
  const entitlementReassignmentSchema = hardenedSchema(
    z
      .object({
        entryAuthorizationId: evmBytes32Schema,
        sourceEntitlementId: evmBytes32Schema,
        sourceWallet: nonzeroAddressSchema,
        destinationWallet: nonzeroAddressSchema,
        positionContract: nonzeroAddressSchema,
        assetContract: nonzeroAddressSchema,
        amount: positiveDecimalStringSchema,
        exitPolicyId: publicIdentifierSchema,
        venueCustody: nonzeroAddressSchema,
        callingRouter: nonzeroAddressSchema
      })
      .strict()
      .superRefine((value, context) => {
        const addresses = [
          value.sourceWallet,
          value.destinationWallet,
          value.positionContract,
          value.assetContract,
          value.venueCustody,
          value.callingRouter
        ].map((address) => address.toLowerCase());
        if (new Set(addresses).size !== addresses.length) {
          context.addIssue({
            code: 'custom',
            message: 'Economic entitlement reassignment addresses conflict.'
          });
        }
      })
  );
  const economicDeploymentDependenciesSchema = hardenedSchema(
    z
      .object({
        environment: z.literal(parsedEnvironment),
        chainId: economicChainIdSchema,
        sourceToken: nonzeroAddressSchema,
        wrapperVault: nonzeroAddressSchema,
        wrappedToken: nonzeroAddressSchema,
        authorizationVerifier: nonzeroAddressSchema,
        exitPolicy: nonzeroAddressSchema,
        swapRouter: nonzeroAddressSchema,
        feeCollector: nonzeroAddressSchema,
        stakingDistributor: nonzeroAddressSchema,
        usdG: nonzeroAddressSchema,
        dino: nonzeroAddressSchema,
        treasury: nonzeroAddressSchema,
        venues: z.tuple([
          z
            .object({
              venueId: publicIdentifierSchema,
              custody: nonzeroAddressSchema
            })
            .strict(),
          z
            .object({
              venueId: publicIdentifierSchema,
              custody: nonzeroAddressSchema
            })
            .strict()
        ]),
        schemaVersion: z.literal('1.0.0')
      })
      .strict()
      .superRefine((value, context) => {
        const addresses = [
          value.sourceToken,
          value.wrapperVault,
          value.wrappedToken,
          value.authorizationVerifier,
          value.exitPolicy,
          value.swapRouter,
          value.feeCollector,
          value.stakingDistributor,
          value.usdG,
          value.dino,
          value.treasury,
          ...value.venues.map((venue) => venue.custody)
        ].map((address) => address.toLowerCase());
        if (
          new Set(addresses).size !== addresses.length ||
          value.venues[0].venueId === value.venues[1].venueId
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Economic deployment dependencies conflict.'
          });
        }
      })
  );
  const twoVenueQuoteResultForDeploymentSchema = (deployment: unknown) => {
    const parsedDeployment =
      economicDeploymentDependenciesSchema.parse(deployment);
    const approvedVenueIds = new Set(
      parsedDeployment.venues.map((venue) => venue.venueId)
    );
    return hardenedSchema(
      twoVenueQuoteResultBaseSchema.superRefine((quotes, context) => {
        if (quotes.some((quote) => !approvedVenueIds.has(quote.venueId))) {
          context.addIssue({
            code: 'custom',
            message: 'Economic quote venue is not in the deployment pair.'
          });
        }
      })
    );
  };
  const economicExitEntitlementForDeploymentSchema = (deployment: unknown) => {
    const parsedDeployment =
      economicDeploymentDependenciesSchema.parse(deployment);
    return hardenedSchema(
      economicExitEntitlementBaseSchema.superRefine((entitlement, context) => {
        const firstAction = entitlement.actionLimits[0].action;
        const expectedAsset =
          firstAction === 'unwrap'
            ? parsedDeployment.wrappedToken
            : parsedDeployment.dino;
        const expectedPosition =
          firstAction === 'unwrap'
            ? parsedDeployment.wrapperVault
            : parsedDeployment.stakingDistributor;
        const claimAsset =
          entitlement.actionLimits.length === 2
            ? entitlement.actionLimits[1].assetContract
            : undefined;
        if (
          entitlement.assetContract.toLowerCase() !==
            expectedAsset.toLowerCase() ||
          entitlement.positionContract.toLowerCase() !==
            expectedPosition.toLowerCase() ||
          (claimAsset !== undefined &&
            claimAsset.toLowerCase() !== parsedDeployment.usdG.toLowerCase())
        ) {
          context.addIssue({
            code: 'custom',
            message:
              'Economic exit entitlement conflicts with deployment assets.'
          });
        }
      })
    );
  };

  return Object.freeze({
    environment: parsedEnvironment,
    chainId,
    retailEconomicAuthorizationSchema,
    economicExitActionLimitsSchema,
    economicExitEntitlementSchema,
    economicAssetQualificationSchema,
    availableVenueQuoteSchema,
    unavailableVenueQuoteSchema,
    venueQuoteResultSchema,
    twoVenueQuoteResultSchema,
    economicFeeManifestSchema,
    economicExitDecisionSchema,
    economicTransactionRequestSchema,
    economicReceiptSchema,
    economicExitPolicySchema,
    entitlementReassignmentSchema,
    economicDeploymentDependenciesSchema,
    economicExitEntitlementForDeploymentSchema,
    twoVenueQuoteResultForDeploymentSchema
  });
}
