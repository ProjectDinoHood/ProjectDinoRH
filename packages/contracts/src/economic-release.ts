import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import {
  base64SignatureSchema,
  economicCapabilityNames,
  isoDateTimeSchema,
  manifestSignatureAlgorithmSchema,
  publicIdentifierSchema
} from './manifests.js';
import {
  createEconomicSchemas,
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  positiveDecimalStringSchema,
  type EconomicEnvironment
} from './economic.js';

const capabilityShape = Object.fromEntries(
  economicCapabilityNames.map((name) => [name, z.boolean()])
) as Record<(typeof economicCapabilityNames)[number], z.ZodBoolean>;

export const economicReleaseCapabilitiesSchema = hardenedReleaseSchema(
  z
    .object(capabilityShape)
    .strict()
    .superRefine((capabilities, context) => {
      const access = capabilities.RETAIL_ECONOMIC_ACCESS_ENABLED;
      const fees = capabilities.PROTOCOL_FEES_ENABLED;
      const staking = capabilities.DINO_STAKING_ENABLED;
      if (
        (capabilities.ASSET_WRAPPING_ENABLED && (!access || !fees)) ||
        (capabilities.EMBEDDED_TRADING_ENABLED && (!access || !fees)) ||
        (staking && !access) ||
        (capabilities.DINO_FEE_SHARING_ENABLED && (!fees || !staking))
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Economic capability dependencies are incomplete.'
        });
      }
    })
);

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
        message: 'Economic release evidence must be unique and sorted.'
      });
    }
  });

const pilotLimitsSchema = z
  .object({
    participants: positiveDecimalStringSchema,
    walletsPerParticipant: positiveDecimalStringSchema,
    transactionsPerWallet: positiveDecimalStringSchema,
    depositUsdG: positiveDecimalStringSchema,
    stakeDino: positiveDecimalStringSchema,
    exposureUsdG: positiveDecimalStringSchema,
    lossUsdG: positiveDecimalStringSchema
  })
  .strict();

export function createEconomicReleaseSchemas(environment: EconomicEnvironment) {
  const parsedEnvironment = economicEnvironmentSchema.parse(environment);
  const chainId = economicChainIdByEnvironment[parsedEnvironment];
  const deploymentSchema =
    createEconomicSchemas(
      parsedEnvironment
    ).economicDeploymentDependenciesSchema;
  const payloadSchema = hardenedReleaseSchema(
    z
      .object({
        releaseId: publicIdentifierSchema,
        schemaVersion: z.literal('1.0.0'),
        environment: z.literal(parsedEnvironment),
        chainId: z.literal(chainId),
        assetId: publicIdentifierSchema,
        qualificationId: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
        providerId: publicIdentifierSchema,
        deployment: deploymentSchema,
        feeManifestId: publicIdentifierSchema,
        exitPolicyId: publicIdentifierSchema,
        pilotLimits: pilotLimitsSchema,
        evidenceIds: sortedEvidenceIdsSchema,
        capabilities: economicReleaseCapabilitiesSchema,
        issuedAt: isoDateTimeSchema,
        expiresAt: isoDateTimeSchema
      })
      .strict()
  );
  const expectedSchema = hardenedReleaseSchema(
    z
      .object({
        assetId: publicIdentifierSchema,
        qualificationId: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
        providerId: publicIdentifierSchema,
        deployment: deploymentSchema,
        feeManifestId: publicIdentifierSchema,
        exitPolicyId: publicIdentifierSchema,
        evidenceIds: sortedEvidenceIdsSchema
      })
      .strict()
  );
  return Object.freeze({
    environment: parsedEnvironment,
    chainId,
    payloadSchema,
    expectedSchema
  });
}

export const economicReleaseEnvelopeSchema = hardenedReleaseSchema(
  z
    .object({
      algorithm: manifestSignatureAlgorithmSchema,
      payload: z.string().min(1).max(131_072),
      signature: base64SignatureSchema,
      signerKeyId: publicIdentifierSchema
    })
    .strict()
);

export const trustedEconomicReleaseKeySchema = hardenedReleaseSchema(
  z
    .object({
      algorithm: manifestSignatureAlgorithmSchema,
      keyId: publicIdentifierSchema,
      publicKeyPem: z.string().min(80).max(4096),
      validFrom: isoDateTimeSchema,
      validUntil: isoDateTimeSchema,
      revokedAt: isoDateTimeSchema.optional()
    })
    .strict()
);

export const economicReleaseAcceptanceSchema = hardenedReleaseSchema(
  z
    .object({
      releaseId: publicIdentifierSchema,
      payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
      signerKeyId: publicIdentifierSchema,
      issuedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema
    })
    .strict()
);

function canonicalize(value: unknown): string {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value))
      throw new Error('Economic release number is invalid.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const prototype = Reflect.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Economic release object is invalid.');
    }
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
      .join(',')}}`;
  }
  throw new Error('Economic release value is invalid.');
}

export function canonicalizeEconomicReleasePayload(
  environment: EconomicEnvironment,
  payload: unknown
): string {
  return canonicalize(
    createEconomicReleaseSchemas(environment).payloadSchema.parse(payload)
  );
}

function deepFreeze<Value>(value: Value): Value {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value))
    return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function inspectReleaseInput(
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
      throw new Error('Economic release number is invalid.');
    }
    return;
  }
  if (typeof value !== 'object' || depth > 12 || active.has(value)) {
    throw new Error('Economic release input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null)
  ) {
    throw new Error('Economic release input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > 2000) {
    throw new Error('Economic release input exceeds the property bound.');
  }
  for (const key of keys) {
    if (typeof key === 'symbol') {
      throw new Error('Economic release symbol key is invalid.');
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Economic release property is invalid.');
    }
    inspectReleaseInput(descriptor.value, depth + 1, active, state);
  }
  active.delete(value);
}

function inspectAndCloneReleaseInput(value: unknown): unknown {
  inspectReleaseInput(value, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(value);
}

function hardenedReleaseSchema<Output>(schema: z.ZodType<Output>) {
  return z
    .preprocess((input) => inspectAndCloneReleaseInput(input), schema)
    .transform((value) => deepFreeze(value));
}

export interface VerifiedEconomicReleaseAuthorization {
  readonly releaseId: string;
  readonly environment: EconomicEnvironment;
  readonly chainId: 46630 | 4663;
  readonly assetId: string;
  readonly capabilities: Readonly<
    Record<(typeof economicCapabilityNames)[number], boolean>
  >;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly signerKeyId: string;
  readonly payloadHash: string;
}

const verifiedAuthorizations = new WeakSet<object>();

export function isVerifiedEconomicReleaseAuthorization(
  value: unknown
): value is VerifiedEconomicReleaseAuthorization {
  return (
    typeof value === 'object' &&
    value !== null &&
    verifiedAuthorizations.has(value)
  );
}

export interface VerifyEconomicReleaseAuthorizationInput {
  environment: EconomicEnvironment;
  envelope: unknown;
  expected: unknown;
  trustedKeys: readonly unknown[];
  revokedReleaseIds?: readonly unknown[];
  lastAccepted?: unknown;
  now: Date;
}

export function verifyEconomicReleaseAuthorization(
  input: VerifyEconomicReleaseAuthorizationInput
): VerifiedEconomicReleaseAuthorization {
  const schemas = createEconomicReleaseSchemas(input.environment);
  const envelope = economicReleaseEnvelopeSchema.parse(
    inspectAndCloneReleaseInput(input.envelope)
  );
  const payload = schemas.payloadSchema.parse(JSON.parse(envelope.payload));
  if (canonicalize(payload) !== envelope.payload) {
    throw new Error('Economic release payload is not canonical.');
  }
  const payloadHash = createHash('sha256')
    .update(envelope.payload, 'utf8')
    .digest('hex');
  if (input.lastAccepted !== undefined) {
    const lastAccepted = economicReleaseAcceptanceSchema.parse(
      inspectAndCloneReleaseInput(input.lastAccepted)
    );
    if (
      Date.parse(payload.issuedAt) < Date.parse(lastAccepted.issuedAt) ||
      (payload.releaseId === lastAccepted.releaseId &&
        payloadHash !== lastAccepted.payloadHash)
    ) {
      throw new Error(
        'Economic release rollback or identity conflict detected.'
      );
    }
  }
  const expected = schemas.expectedSchema.parse(
    inspectAndCloneReleaseInput(input.expected)
  );
  const expectedProjection = {
    assetId: payload.assetId,
    qualificationId: payload.qualificationId,
    providerId: payload.providerId,
    deployment: payload.deployment,
    feeManifestId: payload.feeManifestId,
    exitPolicyId: payload.exitPolicyId,
    evidenceIds: payload.evidenceIds
  };
  if (canonicalize(expectedProjection) !== canonicalize(expected)) {
    throw new Error('Economic release does not match expected dependencies.');
  }
  const now = input.now.getTime();
  const issuedAt = Date.parse(payload.issuedAt);
  const expiresAt = Date.parse(payload.expiresAt);
  if (
    !Number.isFinite(now) ||
    issuedAt > now ||
    expiresAt <= now ||
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > 24 * 60 * 60 * 1000
  ) {
    throw new Error('Economic release window is invalid.');
  }
  const revokedReleaseIds = z
    .array(publicIdentifierSchema)
    .max(100)
    .parse(inspectAndCloneReleaseInput(input.revokedReleaseIds ?? []));
  if (new Set(revokedReleaseIds).size !== revokedReleaseIds.length) {
    throw new Error('Economic release revocations are duplicated.');
  }
  if (revokedReleaseIds.includes(payload.releaseId)) {
    throw new Error('Economic release is revoked.');
  }
  const trustedKeys = z
    .array(trustedEconomicReleaseKeySchema)
    .min(1)
    .max(20)
    .parse(inspectAndCloneReleaseInput(input.trustedKeys));
  if (
    new Set(trustedKeys.map((key) => key.keyId)).size !== trustedKeys.length
  ) {
    throw new Error('Economic release keys are duplicated.');
  }
  const key = trustedKeys.find(
    (candidate) => candidate.keyId === envelope.signerKeyId
  );
  if (
    !key ||
    key.algorithm !== envelope.algorithm ||
    Date.parse(key.validFrom) > issuedAt ||
    Date.parse(key.validUntil) <= expiresAt ||
    (key.revokedAt !== undefined && Date.parse(key.revokedAt) <= now)
  ) {
    throw new Error('Economic release signer is not trusted.');
  }
  const signatureValid = (() => {
    try {
      return verify(
        null,
        Buffer.from(envelope.payload, 'utf8'),
        createPublicKey(key.publicKeyPem),
        Buffer.from(envelope.signature, 'base64')
      );
    } catch {
      return false;
    }
  })();
  if (!signatureValid)
    throw new Error('Economic release signature is invalid.');

  const authorization: VerifiedEconomicReleaseAuthorization = deepFreeze({
    releaseId: payload.releaseId,
    environment: payload.environment,
    chainId: payload.chainId,
    assetId: payload.assetId,
    capabilities: payload.capabilities,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    signerKeyId: envelope.signerKeyId,
    payloadHash
  });
  verifiedAuthorizations.add(authorization);
  return authorization;
}

const exitOnlyDependencies = [
  'authorization_verifier',
  'exit_policy',
  'position_contracts',
  'exit_fee_mode',
  'rpc',
  'receipt_observer'
] as const;

const entryAndExitDependencies = [
  'eligibility_provider',
  'authorization_signer',
  'asset_qualification',
  'two_venue_quotes',
  'wrapper_vault',
  'swap_router',
  'fee_collector',
  'staking_distributor',
  ...exitOnlyDependencies
] as const;

const trackBEntryDependencies = [
  'action_preflight',
  'allowance_observer',
  'dex_calldata_codec',
  'directory',
  'eligibility_provider',
  'receipt_observer',
  'rpc',
  'uniswap_v3_quote'
] as const;

export type EconomicReleaseState = Readonly<{
  state: 'cold' | 'entry_and_exit' | 'exit_only';
  newEntryAllowed: boolean;
  exitEntitlementsRemainValid: boolean;
  requiredDependencies: readonly string[];
}>;

export const economicReleaseStateObservationSchema = hardenedReleaseSchema(
  z
    .object({
      releaseId: publicIdentifierSchema,
      track: z.enum(['track_a', 'track_b']),
      environment: economicEnvironmentSchema,
      chainId: z.union([
        z.literal(economicChainIdByEnvironment.testnet),
        z.literal(economicChainIdByEnvironment.mainnet)
      ]),
      policyId: publicIdentifierSchema,
      policyVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
      state: z.union([
        z
          .object({
            state: z.literal('cold'),
            newEntryAllowed: z.literal(false),
            exitEntitlementsRemainValid: z.literal(false),
            requiredDependencies: z.tuple([])
          })
          .strict(),
        z
          .object({
            state: z.literal('entry_and_exit'),
            newEntryAllowed: z.literal(true),
            exitEntitlementsRemainValid: z.boolean(),
            requiredDependencies: z
              .array(publicIdentifierSchema)
              .min(1)
              .max(100)
          })
          .strict(),
        z
          .object({
            state: z.literal('exit_only'),
            newEntryAllowed: z.literal(false),
            exitEntitlementsRemainValid: z.literal(true),
            requiredDependencies: z
              .array(publicIdentifierSchema)
              .min(1)
              .max(100)
          })
          .strict()
      ]),
      observedAt: isoDateTimeSchema,
      expiresAt: isoDateTimeSchema,
      schemaVersion: z.literal('1.0.0')
    })
    .strict()
    .superRefine((value, context) => {
      if (
        economicChainIdByEnvironment[value.environment] !== value.chainId ||
        Date.parse(value.observedAt) >= Date.parse(value.expiresAt)
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Economic release-state observation is inconsistent.'
        });
      }
      if (value.track === 'track_b' && value.state.state === 'exit_only') {
        context.addIssue({
          code: 'custom',
          path: ['state'],
          message: 'Track B has no DINO-controlled exit position state.'
        });
      }
      if (value.state.state === 'entry_and_exit') {
        const expected =
          value.track === 'track_b'
            ? trackBEntryDependencies
            : entryAndExitDependencies;
        if (
          value.state.requiredDependencies.length !== expected.length ||
          value.state.requiredDependencies.some(
            (dependency, index) => dependency !== expected[index]
          )
        ) {
          context.addIssue({
            code: 'custom',
            path: ['state', 'requiredDependencies'],
            message: 'Economic release dependencies do not match the track.'
          });
        }
      }
    })
);

export type EconomicReleaseStateObservation = z.infer<
  typeof economicReleaseStateObservationSchema
>;

export interface EconomicReleaseStatePort {
  getState(input: {
    track: 'track_a' | 'track_b';
    environment: EconomicEnvironment;
    chainId: number;
    policyId: string;
    policyVersion: string;
  }): Promise<EconomicReleaseStateObservation>;
}

export function evaluateEconomicReleaseState(input: {
  authorization?: unknown;
  retainedPositionCount: string;
  now: Date;
}): EconomicReleaseState {
  if (!/^(0|[1-9][0-9]{0,77})$/.test(input.retainedPositionCount)) {
    throw new Error('Retained economic position count is invalid.');
  }
  const now = input.now.getTime();
  if (!Number.isFinite(now))
    throw new Error('Economic release time is invalid.');
  const retained = BigInt(input.retainedPositionCount) > 0n;
  if (
    input.authorization !== undefined &&
    !isVerifiedEconomicReleaseAuthorization(input.authorization)
  ) {
    throw new Error('Economic release authorization is not verified.');
  }
  const authorization = input.authorization;
  const current =
    authorization !== undefined && Date.parse(authorization.expiresAt) > now;
  const capabilities = authorization?.capabilities;
  const entryEnabled =
    current &&
    capabilities?.RETAIL_ECONOMIC_ACCESS_ENABLED === true &&
    (capabilities.ASSET_WRAPPING_ENABLED ||
      capabilities.EMBEDDED_TRADING_ENABLED ||
      capabilities.DINO_STAKING_ENABLED);

  if (entryEnabled) {
    return deepFreeze({
      state: 'entry_and_exit' as const,
      newEntryAllowed: true,
      exitEntitlementsRemainValid: retained,
      requiredDependencies: [...entryAndExitDependencies]
    });
  }
  if (retained) {
    return deepFreeze({
      state: 'exit_only' as const,
      newEntryAllowed: false,
      exitEntitlementsRemainValid: true,
      requiredDependencies: [...exitOnlyDependencies]
    });
  }
  return deepFreeze({
    state: 'cold' as const,
    newEntryAllowed: false,
    exitEntitlementsRemainValid: false,
    requiredDependencies: []
  });
}
