import { z } from 'zod';
import {
  createEconomicSchemas,
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  evmBytes32Schema,
  type EconomicEnvironment
} from './economic.js';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

export const economicAssetQualificationCategories = [
  'public_dossier',
  'deployment',
  'token_state',
  'transfer_controls',
  'holder_restrictions',
  'territorial_scope',
  'custody_treatment',
  'wrapper_rights',
  'venue_scope',
  'redemption',
  'retail_economic_scope',
  'abi_behavior'
] as const;

export type EconomicAssetQualificationCategory =
  (typeof economicAssetQualificationCategories)[number];

export const economicAssetIncompatibilities = [
  'proxy_ambiguous',
  'implementation_changed',
  'code_hash_conflict',
  'fee_on_transfer',
  'rebasing',
  'mutable_identity',
  'unexpected_callback',
  'balance_delta_mismatch',
  'unsupported_return_data',
  'source_paused',
  'pause_ambiguous',
  'blacklist_ambiguous',
  'access_control_conflict',
  'source_controls_not_preserved',
  'holder_restrictions_not_preserved',
  'territory_not_preserved',
  'custody_not_permitted',
  'wrapper_rights_not_permitted',
  'venue_scope_not_permitted',
  'redemption_not_permitted',
  'retail_scope_not_permitted',
  'decimals_mismatch'
] as const;

export type EconomicAssetIncompatibility =
  (typeof economicAssetIncompatibilities)[number];

type EconomicAssetQualification = z.infer<
  ReturnType<typeof createEconomicSchemas>['economicAssetQualificationSchema']
>;

export type EconomicAssetQualificationResult = Readonly<
  | { ok: true; qualification: EconomicAssetQualification }
  | {
      ok: false;
      error: Readonly<{
        family: 'economic_asset_qualification_incomplete';
        missing: readonly EconomicAssetQualificationCategory[];
      }>;
    }
  | {
      ok: false;
      error: Readonly<{
        family: 'economic_asset_qualification_incompatible';
        reason: EconomicAssetIncompatibility;
      }>;
    }
  | {
      ok: false;
      error: Readonly<{
        family: 'economic_asset_qualification_invalid';
      }>;
    }
>;

const maximumInputDepth = 12;
const maximumInputProperties = 2000;

function deepFreeze<Value>(value: Value): Value {
  if (
    (typeof value !== 'object' && typeof value !== 'function') ||
    value === null ||
    Object.isFrozen(value)
  ) {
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
      throw new Error(
        'Economic qualification input contains an unsafe number.'
      );
    }
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Economic qualification input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null) ||
    active.has(value)
  ) {
    throw new Error('Economic qualification input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Economic qualification input exceeds the property bound.');
  }
  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Economic qualification input contains a symbol key.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error(
        'Economic qualification input contains an unsafe property.'
      );
    }
    if (!(isArray && key === 'length')) {
      inspectPlainInput(descriptor.value, depth + 1, active, state);
    }
  });
  active.delete(value);
}

function inspectAndCloneInput(input: unknown): unknown {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(input);
}

const nonzeroAddressSchema = evmAddressSchema.refine(
  (value) => value.toLowerCase() !== `0x${'0'.repeat(40)}`
);
const publicReferenceSchema = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.username === '' &&
      url.password === ''
    );
  });

function createCandidateSchema(
  environment: EconomicEnvironment,
  chainId: 46630 | 4663
) {
  const evidenceBase = z
    .object({
      evidenceId: publicIdentifierSchema,
      assetId: publicIdentifierSchema,
      environment: z.literal(environment),
      chainId: z.literal(chainId),
      sourceContract: nonzeroAddressSchema,
      source: z.enum([
        'observed_onchain',
        'declared_by_issuer',
        'attested_by_partner'
      ]),
      reference: publicReferenceSchema,
      observedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema
    })
    .strict();
  const observedEvidence = evidenceBase.extend({
    source: z.literal('observed_onchain')
  });
  const issuerEvidence = evidenceBase.extend({
    source: z.literal('declared_by_issuer')
  });
  const rightsEvidence = evidenceBase.extend({
    source: z.enum(['declared_by_issuer', 'attested_by_partner'])
  });

  return z
    .object({
      qualificationId: evmBytes32Schema,
      environment: z.literal(environment),
      chainId: z.literal(chainId),
      assetId: publicIdentifierSchema,
      sourceToken: nonzeroAddressSchema,
      wrapperVault: nonzeroAddressSchema,
      wrappedToken: nonzeroAddressSchema,
      usdG: nonzeroAddressSchema,
      wrapperDecimals: z.number().int().min(0).max(255),
      publicDossier: z
        .object({
          dossierId: publicIdentifierSchema,
          directoryIncluded: z.literal(true),
          issuerId: publicIdentifierSchema,
          sourceToken: nonzeroAddressSchema,
          sourceCodeHash: evmBytes32Schema,
          decimals: z.number().int().min(0).max(255),
          generatedAt: isoDateTimeSchema,
          evidence: issuerEvidence
        })
        .strict()
        .optional(),
      deployment: z
        .object({
          sourceCodeHash: evmBytes32Schema,
          implementationChanged: z.boolean(),
          evidence: observedEvidence
        })
        .strict()
        .optional(),
      tokenState: z
        .object({
          decimals: z.number().int().min(0).max(255),
          totalSupply: z.string().regex(/^(0|[1-9][0-9]{0,77})$/),
          pauseState: z.enum(['unpaused', 'paused']),
          evidence: observedEvidence
        })
        .strict()
        .optional(),
      transferControls: z
        .object({
          policyId: publicIdentifierSchema,
          identified: z.boolean(),
          transferControlsPreserved: z.boolean(),
          pauseControlsPreserved: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      holderRestrictions: z
        .object({
          policyId: publicIdentifierSchema,
          status: z.enum(['none', 'restricted']),
          enforcedByWrapper: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      territorialScope: z
        .object({
          policyId: publicIdentifierSchema,
          territory: z.literal('DIFC'),
          preservedByWrapper: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      custodyTreatment: z
        .object({
          vaultTreatmentId: publicIdentifierSchema,
          wrapperVault: nonzeroAddressSchema,
          depositPermitted: z.boolean(),
          custodyPermitted: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      wrapperRights: z
        .object({
          rightsId: publicIdentifierSchema,
          sourceToken: nonzeroAddressSchema,
          wrapperVault: nonzeroAddressSchema,
          wrappedToken: nonzeroAddressSchema,
          depositPermitted: z.boolean(),
          mintPermitted: z.boolean(),
          wrappedTransferPermitted: z.boolean(),
          redemptionPermitted: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      venueScope: z
        .object({
          scopeId: publicIdentifierSchema,
          wrappedToken: nonzeroAddressSchema,
          venueIds: z.tuple([publicIdentifierSchema, publicIdentifierSchema]),
          permitted: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      redemption: z
        .object({
          termsId: publicIdentifierSchema,
          sourceToken: nonzeroAddressSchema,
          wrappedToken: nonzeroAddressSchema,
          burnOneToOne: z.boolean(),
          exactIntegerAmount: z.boolean(),
          sourceControlsApply: z.boolean(),
          permitted: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      retailEconomicScope: z
        .object({
          policyId: publicIdentifierSchema,
          clientScope: z.literal('difc_retail_clients'),
          actions: z.tuple([
            z.literal('wrap'),
            z.literal('unwrap'),
            z.literal('swap'),
            z.literal('stake'),
            z.literal('unstake'),
            z.literal('claim')
          ]),
          permitted: z.boolean(),
          evidence: rightsEvidence
        })
        .strict()
        .optional(),
      abiBehavior: z
        .object({
          sourceCodeHash: evmBytes32Schema,
          proxyAmbiguous: z.boolean(),
          implementationChanged: z.boolean(),
          feeOnTransfer: z.boolean(),
          rebasing: z.boolean(),
          mutableIdentity: z.boolean(),
          unexpectedCallbacks: z.boolean(),
          transferReturn: z.enum(['boolean_true', 'unsupported']),
          exactBalanceDelta: z.boolean(),
          pauseBehavior: z.enum(['unambiguous', 'ambiguous']),
          blacklistBehavior: z.enum(['unambiguous', 'ambiguous']),
          accessControlConflict: z.boolean(),
          evidence: observedEvidence
        })
        .strict()
        .optional(),
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
}

function createCandidatePresenceSchema(
  environment: EconomicEnvironment,
  chainId: 46630 | 4663
) {
  const sectionPresence = z
    .object({ evidence: z.unknown().optional() })
    .passthrough();
  return z
    .object({
      qualificationId: evmBytes32Schema,
      environment: z.literal(environment),
      chainId: z.literal(chainId),
      assetId: publicIdentifierSchema,
      sourceToken: nonzeroAddressSchema,
      wrapperVault: nonzeroAddressSchema,
      wrappedToken: nonzeroAddressSchema,
      usdG: nonzeroAddressSchema,
      wrapperDecimals: z.number().int().min(0).max(255),
      publicDossier: sectionPresence.optional(),
      deployment: sectionPresence.optional(),
      tokenState: sectionPresence.optional(),
      transferControls: sectionPresence.optional(),
      holderRestrictions: sectionPresence.optional(),
      territorialScope: sectionPresence.optional(),
      custodyTreatment: sectionPresence.optional(),
      wrapperRights: sectionPresence.optional(),
      venueScope: sectionPresence.optional(),
      redemption: sectionPresence.optional(),
      retailEconomicScope: sectionPresence.optional(),
      abiBehavior: sectionPresence.optional(),
      schemaVersion: z.literal('1.0.0')
    })
    .strict();
}

const categoryKeys = [
  ['publicDossier', 'public_dossier'],
  ['deployment', 'deployment'],
  ['tokenState', 'token_state'],
  ['transferControls', 'transfer_controls'],
  ['holderRestrictions', 'holder_restrictions'],
  ['territorialScope', 'territorial_scope'],
  ['custodyTreatment', 'custody_treatment'],
  ['wrapperRights', 'wrapper_rights'],
  ['venueScope', 'venue_scope'],
  ['redemption', 'redemption'],
  ['retailEconomicScope', 'retail_economic_scope'],
  ['abiBehavior', 'abi_behavior']
] as const satisfies readonly (readonly [
  string,
  EconomicAssetQualificationCategory
])[];

const invalidResult = (): EconomicAssetQualificationResult =>
  deepFreeze({
    ok: false,
    error: { family: 'economic_asset_qualification_invalid' }
  });

function incompleteResult(
  missing: EconomicAssetQualificationCategory[]
): EconomicAssetQualificationResult {
  return deepFreeze({
    ok: false,
    error: {
      family: 'economic_asset_qualification_incomplete',
      missing: [...missing]
    }
  });
}

function incompatibleResult(
  reason: EconomicAssetIncompatibility
): EconomicAssetQualificationResult {
  return deepFreeze({
    ok: false,
    error: {
      family: 'economic_asset_qualification_incompatible',
      reason
    }
  });
}

export function createEconomicAssetQualifier(environment: EconomicEnvironment) {
  const parsedEnvironment = economicEnvironmentSchema.parse(environment);
  const chainId = economicChainIdByEnvironment[parsedEnvironment];
  const candidateSchema = createCandidateSchema(parsedEnvironment, chainId);
  const candidatePresenceSchema = createCandidatePresenceSchema(
    parsedEnvironment,
    chainId
  );
  const qualificationSchema =
    createEconomicSchemas(parsedEnvironment).economicAssetQualificationSchema;

  function qualifyEconomicAsset(
    input: unknown,
    now: Date
  ): EconomicAssetQualificationResult {
    try {
      const cloned = inspectAndCloneInput(input);
      const presence = candidatePresenceSchema.parse(cloned);
      const nowTime = Date.prototype.getTime.call(now);
      if (!Number.isFinite(nowTime)) {
        return invalidResult();
      }
      const missing = categoryKeys
        .filter(([key]) => {
          const section = presence[key as keyof typeof presence];
          return (
            section === undefined ||
            (typeof section === 'object' &&
              section !== null &&
              (!('evidence' in section) || section.evidence === undefined))
          );
        })
        .map(([, category]) => category);
      if (missing.length > 0) {
        return incompleteResult(missing);
      }
      const parsed = candidateSchema.parse(cloned);
      const {
        publicDossier,
        deployment,
        tokenState,
        transferControls,
        holderRestrictions,
        territorialScope,
        custodyTreatment,
        wrapperRights,
        venueScope,
        redemption,
        retailEconomicScope,
        abiBehavior
      } = parsed;
      if (
        publicDossier === undefined ||
        deployment === undefined ||
        tokenState === undefined ||
        transferControls === undefined ||
        holderRestrictions === undefined ||
        territorialScope === undefined ||
        custodyTreatment === undefined ||
        wrapperRights === undefined ||
        venueScope === undefined ||
        redemption === undefined ||
        retailEconomicScope === undefined ||
        abiBehavior === undefined
      ) {
        return invalidResult();
      }

      const sameAddress = (left: string, right: string) =>
        left.toLowerCase() === right.toLowerCase();
      const addresses = [
        parsed.sourceToken,
        parsed.wrapperVault,
        parsed.wrappedToken,
        parsed.usdG
      ].map((address) => address.toLowerCase());
      const evidence = [
        publicDossier.evidence,
        deployment.evidence,
        tokenState.evidence,
        transferControls.evidence,
        holderRestrictions.evidence,
        territorialScope.evidence,
        custodyTreatment.evidence,
        wrapperRights.evidence,
        venueScope.evidence,
        redemption.evidence,
        retailEconomicScope.evidence,
        abiBehavior.evidence
      ];
      const policyIds = [
        transferControls.policyId,
        holderRestrictions.policyId,
        territorialScope.policyId,
        retailEconomicScope.policyId
      ];
      const evidenceIds = evidence.map(({ evidenceId }) => evidenceId).sort();
      const observedTimes = evidence.map(({ observedAt }) =>
        Date.parse(observedAt)
      );
      const expiryTimes = evidence.map(({ expiresAt }) =>
        Date.parse(expiresAt)
      );

      if (
        new Set(addresses).size !== addresses.length ||
        !sameAddress(publicDossier.sourceToken, parsed.sourceToken) ||
        !sameAddress(custodyTreatment.wrapperVault, parsed.wrapperVault) ||
        !sameAddress(wrapperRights.sourceToken, parsed.sourceToken) ||
        !sameAddress(wrapperRights.wrapperVault, parsed.wrapperVault) ||
        !sameAddress(wrapperRights.wrappedToken, parsed.wrappedToken) ||
        !sameAddress(venueScope.wrappedToken, parsed.wrappedToken) ||
        !sameAddress(redemption.sourceToken, parsed.sourceToken) ||
        !sameAddress(redemption.wrappedToken, parsed.wrappedToken) ||
        evidence.some(
          (item) =>
            item.assetId !== parsed.assetId ||
            item.environment !== parsedEnvironment ||
            item.chainId !== chainId ||
            !sameAddress(item.sourceContract, parsed.sourceToken)
        ) ||
        new Set(evidenceIds).size !== evidenceIds.length ||
        new Set(policyIds).size !== 1 ||
        venueScope.venueIds[0] >= venueScope.venueIds[1] ||
        observedTimes.some(
          (observedAt, index) =>
            observedAt > nowTime || observedAt >= expiryTimes[index]!
        ) ||
        expiryTimes.some((expiresAt) => expiresAt <= nowTime) ||
        Date.parse(publicDossier.generatedAt) > nowTime
      ) {
        return invalidResult();
      }

      const sourceCodeHashes = [
        publicDossier.sourceCodeHash,
        deployment.sourceCodeHash,
        abiBehavior.sourceCodeHash
      ].map((hash) => hash.toLowerCase());
      const incompatibleChecks: readonly (readonly [
        EconomicAssetIncompatibility,
        boolean
      ])[] = [
        ['proxy_ambiguous', abiBehavior.proxyAmbiguous],
        [
          'implementation_changed',
          deployment.implementationChanged || abiBehavior.implementationChanged
        ],
        ['code_hash_conflict', new Set(sourceCodeHashes).size !== 1],
        ['fee_on_transfer', abiBehavior.feeOnTransfer],
        ['rebasing', abiBehavior.rebasing],
        ['mutable_identity', abiBehavior.mutableIdentity],
        ['unexpected_callback', abiBehavior.unexpectedCallbacks],
        ['balance_delta_mismatch', !abiBehavior.exactBalanceDelta],
        [
          'unsupported_return_data',
          abiBehavior.transferReturn !== 'boolean_true'
        ],
        ['source_paused', tokenState.pauseState === 'paused'],
        ['pause_ambiguous', abiBehavior.pauseBehavior === 'ambiguous'],
        ['blacklist_ambiguous', abiBehavior.blacklistBehavior === 'ambiguous'],
        ['access_control_conflict', abiBehavior.accessControlConflict],
        [
          'source_controls_not_preserved',
          !transferControls.identified ||
            !transferControls.transferControlsPreserved ||
            !transferControls.pauseControlsPreserved ||
            !redemption.sourceControlsApply
        ],
        [
          'holder_restrictions_not_preserved',
          !holderRestrictions.enforcedByWrapper
        ],
        ['territory_not_preserved', !territorialScope.preservedByWrapper],
        [
          'custody_not_permitted',
          !custodyTreatment.depositPermitted ||
            !custodyTreatment.custodyPermitted
        ],
        [
          'wrapper_rights_not_permitted',
          !wrapperRights.depositPermitted ||
            !wrapperRights.mintPermitted ||
            !wrapperRights.wrappedTransferPermitted ||
            !wrapperRights.redemptionPermitted
        ],
        ['venue_scope_not_permitted', !venueScope.permitted],
        [
          'redemption_not_permitted',
          !redemption.permitted ||
            !redemption.burnOneToOne ||
            !redemption.exactIntegerAmount
        ],
        ['retail_scope_not_permitted', !retailEconomicScope.permitted],
        [
          'decimals_mismatch',
          publicDossier.decimals !== tokenState.decimals ||
            tokenState.decimals !== parsed.wrapperDecimals
        ]
      ];
      const incompatibility = incompatibleChecks.find(([, failed]) => failed);
      if (incompatibility !== undefined) {
        return incompatibleResult(incompatibility[0]);
      }

      const latestObservedAt = new Date(
        Math.max(...observedTimes)
      ).toISOString();
      const earliestExpiresAt = new Date(
        Math.min(...expiryTimes)
      ).toISOString();
      const qualification = qualificationSchema.parse({
        qualificationId: parsed.qualificationId,
        environment: parsedEnvironment,
        chainId,
        assetId: parsed.assetId,
        sourceToken: parsed.sourceToken,
        wrapperVault: parsed.wrapperVault,
        wrappedToken: parsed.wrappedToken,
        usdG: parsed.usdG,
        decimals: parsed.wrapperDecimals,
        sourceCodeHash: deployment.sourceCodeHash,
        evidenceIds,
        proxyAmbiguous: false,
        feeOnTransfer: false,
        rebasing: false,
        unsupportedCallbacks: false,
        mutableIdentity: false,
        sourceControlsPreserved: true,
        observedAt: latestObservedAt,
        expiresAt: earliestExpiresAt,
        schemaVersion: '1.0.0'
      });
      return deepFreeze({ ok: true, qualification });
    } catch {
      return invalidResult();
    }
  }

  return deepFreeze({
    environment: parsedEnvironment,
    chainId,
    qualifyEconomicAsset
  });
}
