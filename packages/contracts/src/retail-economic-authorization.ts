import {
  concat,
  hexToBigInt,
  hashTypedData,
  keccak256,
  pad,
  parseSignature,
  recoverAddress,
  stringToHex,
  type Address,
  type Hex
} from 'viem';
import { z } from 'zod';
import {
  createEconomicSchemas,
  economicChainIdByEnvironment,
  evmBytes32Schema,
  positiveDecimalStringSchema,
  type EconomicEnvironment
} from './economic.js';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

const entryAction = {
  wrap: 1,
  swap: 2,
  stake: 3
} as const;

const signatureSchema = z.string().regex(/^0x[a-fA-F0-9]{128}(1b|1c)$/i);
const maximumCanonicalS =
  0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

const entryAuthorizationTypes = {
  EntryAuthorization: [
    { name: 'authorizationId', type: 'bytes32' },
    { name: 'wallet', type: 'address' },
    { name: 'chainId', type: 'uint256' },
    { name: 'policyId', type: 'bytes32' },
    { name: 'providerId', type: 'bytes32' },
    { name: 'action', type: 'uint8' },
    { name: 'assetId', type: 'bytes32' },
    { name: 'assetContract', type: 'address' },
    { name: 'targetContract', type: 'address' },
    { name: 'maximumAmount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'issuedAt', type: 'uint256' },
    { name: 'validFrom', type: 'uint256' },
    { name: 'expiresAt', type: 'uint256' },
    { name: 'schemaVersion', type: 'bytes32' }
  ]
} as const;

const policyManifestTypes = {
  PolicyManifest: [
    { name: 'policyId', type: 'bytes32' },
    { name: 'policyEpoch', type: 'uint256' },
    { name: 'chainId', type: 'uint256' },
    { name: 'policyContract', type: 'address' },
    { name: 'wrapperPositionContract', type: 'address' },
    { name: 'stakingPositionContract', type: 'address' },
    { name: 'approvedSwapRouter', type: 'address' },
    { name: 'venueCustodyA', type: 'address' },
    { name: 'venueCustodyB', type: 'address' },
    { name: 'collector', type: 'address' },
    { name: 'feeScheduleId', type: 'bytes32' },
    { name: 'waiverEvidenceId', type: 'bytes32' },
    { name: 'evidenceHash', type: 'bytes32' },
    { name: 'holdAuthority', type: 'address' },
    { name: 'sourceStateAuthority', type: 'address' },
    { name: 'safetyAuthority', type: 'address' },
    { name: 'issuedAt', type: 'uint256' },
    { name: 'validFrom', type: 'uint256' },
    { name: 'expiresAt', type: 'uint256' },
    { name: 'schemaVersion', type: 'bytes32' }
  ]
} as const;

const zeroAddress = '0x0000000000000000000000000000000000000000';
const zeroBytes32: Hex = `0x${'0'.repeat(64)}`;
const nonzeroAddressSchema = evmAddressSchema.refine(
  (value) => value.toLowerCase() !== zeroAddress
);
const nonzeroBytes32Schema = evmBytes32Schema.refine(
  (value) => value.toLowerCase() !== zeroBytes32
);

function identifierHash(value: string): Hex {
  return keccak256(stringToHex(value));
}

function unixSeconds(value: string): bigint {
  return BigInt(Date.parse(value) / 1000);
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
    if (!Number.isSafeInteger(value)) throw new Error('Unsafe number.');
    return;
  }
  if (typeof value !== 'object' || depth > 12 || active.has(value)) {
    throw new Error('Input is not bounded plain data.');
  }
  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null)
  ) {
    throw new Error('Input is not bounded plain data.');
  }
  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > 2000)
    throw new Error('Input property bound exceeded.');
  for (const key of keys) {
    if (typeof key === 'symbol') throw new Error('Symbol key.');
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Unsafe property.');
    }
    inspectPlainInput(descriptor.value, depth + 1, active, state);
  }
  active.delete(value);
}

function inspectAndClone(input: unknown): unknown {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(input);
}

export type RetailAuthorizationFailureFamily =
  'invalid_request' | 'invalid_signature' | 'binding_mismatch';

export type VerifiedRetailEconomicAuthorization = Readonly<{
  authorizationId: `0x${string}`;
  wallet: `0x${string}`;
  chainId: 46630 | 4663;
  action: 'wrap' | 'swap' | 'stake';
  assetContract: `0x${string}`;
  targetContract: `0x${string}`;
  maximumAmount: string;
  digest: `0x${string}`;
}>;

export type RetailAuthorizationVerificationResult = Readonly<
  | { ok: true; value: VerifiedRetailEconomicAuthorization }
  | {
      ok: false;
      error: Readonly<{ family: RetailAuthorizationFailureFamily }>;
    }
>;

type VerificationFailure = Readonly<{
  ok: false;
  error: Readonly<{ family: RetailAuthorizationFailureFamily }>;
}>;

function failure(
  family: RetailAuthorizationFailureFamily
): VerificationFailure {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

export function hashRetailEconomicAuthorization(input: {
  environment: EconomicEnvironment;
  verifyingContract: Address;
  authorization: unknown;
}): Hex {
  const envelope = z
    .object({
      environment: z.enum(['testnet', 'mainnet']),
      verifyingContract: z.unknown(),
      authorization: z.unknown()
    })
    .strict()
    .parse(inspectAndClone(input));
  const verifyingContract = nonzeroAddressSchema.parse(
    envelope.verifyingContract
  );
  const authorization = createEconomicSchemas(
    envelope.environment
  ).retailEconomicAuthorizationSchema.parse(envelope.authorization);
  if (
    authorization.authorizationId.toLowerCase() === zeroBytes32 ||
    [
      authorization.wallet,
      authorization.assetContract,
      authorization.targetContract
    ].some((address) => address.toLowerCase() === zeroAddress)
  ) {
    throw new Error('Entry authorization has a zero material binding.');
  }

  return hashTypedData({
    domain: {
      name: 'PROJECT DINO Economic',
      version: '1',
      chainId: economicChainIdByEnvironment[envelope.environment],
      verifyingContract: verifyingContract as Address
    },
    primaryType: 'EntryAuthorization',
    types: entryAuthorizationTypes,
    message: {
      authorizationId: authorization.authorizationId as Hex,
      wallet: authorization.wallet as Address,
      chainId: BigInt(authorization.chainId),
      policyId: identifierHash(authorization.policyId),
      providerId: identifierHash(authorization.providerId),
      action: entryAction[authorization.action],
      assetId: identifierHash(authorization.assetId),
      assetContract: authorization.assetContract as Address,
      targetContract: authorization.targetContract as Address,
      maximumAmount: BigInt(authorization.maximumAmount),
      nonce: BigInt(authorization.nonce),
      issuedAt: unixSeconds(authorization.issuedAt),
      validFrom: unixSeconds(authorization.validFrom),
      expiresAt: unixSeconds(authorization.expiresAt),
      schemaVersion: pad(stringToHex(authorization.schemaVersion), {
        size: 32,
        dir: 'right'
      })
    }
  });
}

function parsePolicyManifest(environment: EconomicEnvironment, input: unknown) {
  const policy = createEconomicSchemas(environment).economicExitPolicySchema;
  return z
    .object({
      policy,
      policyEpoch: positiveDecimalStringSchema,
      wrapperPositionContract: evmAddressSchema,
      stakingPositionContract: evmAddressSchema,
      holdAuthority: evmAddressSchema,
      sourceStateAuthority: evmAddressSchema,
      safetyAuthority: evmAddressSchema,
      validFrom: isoDateTimeSchema
    })
    .strict()
    .superRefine((value, context) => {
      const addresses = [
        value.policy.policyContract,
        value.policy.approvedSwapRouter,
        ...value.policy.approvedVenueCustodies,
        ...(value.policy.exitFeeMode.mode === 'collector'
          ? [value.policy.exitFeeMode.collector]
          : []),
        value.wrapperPositionContract,
        value.stakingPositionContract,
        value.holdAuthority,
        value.sourceStateAuthority,
        value.safetyAuthority
      ].map((address) => address.toLowerCase());
      if (
        addresses.includes(zeroAddress) ||
        new Set(addresses).size !== addresses.length ||
        (value.policy.exitFeeMode.mode === 'collector' &&
          value.policy.exitFeeMode.feeScheduleId.toLowerCase() ===
            zeroBytes32) ||
        Date.parse(value.policy.issuedAt) > Date.parse(value.validFrom) ||
        Date.parse(value.validFrom) >= Date.parse(value.policy.expiresAt)
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Economic exit policy manifest is inconsistent.'
        });
      }
    })
    .parse(inspectAndClone(input));
}

function evidenceHash(evidenceIds: readonly string[]): Hex {
  return keccak256(concat(evidenceIds.map(identifierHash)));
}

export function hashEconomicExitPolicyManifest(input: {
  environment: EconomicEnvironment;
  manifest: unknown;
}): Hex {
  const envelope = z
    .object({
      environment: z.enum(['testnet', 'mainnet']),
      manifest: z.unknown()
    })
    .strict()
    .parse(inspectAndClone(input));
  const manifest = parsePolicyManifest(envelope.environment, envelope.manifest);
  const feeMode = manifest.policy.exitFeeMode;
  const feeFields =
    feeMode.mode === 'collector'
      ? {
          collector: feeMode.collector as Address,
          feeScheduleId: feeMode.feeScheduleId as Hex,
          waiverEvidenceId: zeroBytes32
        }
      : {
          collector: zeroAddress as Address,
          feeScheduleId: zeroBytes32,
          waiverEvidenceId: identifierHash(feeMode.waiverEvidenceId)
        };

  return hashTypedData({
    domain: {
      name: 'PROJECT DINO Economic',
      version: '1',
      chainId: economicChainIdByEnvironment[envelope.environment],
      verifyingContract: manifest.policy.policyContract as Address
    },
    primaryType: 'PolicyManifest',
    types: policyManifestTypes,
    message: {
      policyId: identifierHash(manifest.policy.exitPolicyId),
      policyEpoch: BigInt(manifest.policyEpoch),
      chainId: BigInt(manifest.policy.chainId),
      policyContract: manifest.policy.policyContract as Address,
      wrapperPositionContract: manifest.wrapperPositionContract as Address,
      stakingPositionContract: manifest.stakingPositionContract as Address,
      approvedSwapRouter: manifest.policy.approvedSwapRouter as Address,
      venueCustodyA: manifest.policy.approvedVenueCustodies[0] as Address,
      venueCustodyB: manifest.policy.approvedVenueCustodies[1] as Address,
      collector: feeFields.collector,
      feeScheduleId: feeFields.feeScheduleId,
      waiverEvidenceId: feeFields.waiverEvidenceId,
      evidenceHash: evidenceHash(manifest.policy.evidenceIds),
      holdAuthority: manifest.holdAuthority as Address,
      sourceStateAuthority: manifest.sourceStateAuthority as Address,
      safetyAuthority: manifest.safetyAuthority as Address,
      issuedAt: unixSeconds(manifest.policy.issuedAt),
      validFrom: unixSeconds(manifest.validFrom),
      expiresAt: unixSeconds(manifest.policy.expiresAt),
      schemaVersion: pad(stringToHex(manifest.policy.schemaVersion), {
        size: 32,
        dir: 'right'
      })
    }
  });
}

export type EconomicExitPolicyVerificationResult = Readonly<
  | {
      ok: true;
      value: Readonly<{
        exitPolicyId: string;
        chainId: 46630 | 4663;
        policyEpoch: string;
        policyContract: `0x${string}`;
        digest: `0x${string}`;
      }>;
    }
  | {
      ok: false;
      error: Readonly<{ family: RetailAuthorizationFailureFamily }>;
    }
>;

export async function verifyEconomicExitPolicyManifest(
  input: unknown
): Promise<EconomicExitPolicyVerificationResult> {
  try {
    const envelope = z
      .object({
        environment: z.enum(['testnet', 'mainnet']),
        manifest: z.unknown(),
        signature: signatureSchema,
        expectedSigner: nonzeroAddressSchema,
        now: isoDateTimeSchema
      })
      .strict()
      .parse(inspectAndClone(input));
    const manifest = parsePolicyManifest(
      envelope.environment,
      envelope.manifest
    );
    const now = Date.parse(envelope.now);
    if (
      now < Date.parse(manifest.validFrom) ||
      now >= Date.parse(manifest.policy.expiresAt)
    ) {
      return failure('binding_mismatch');
    }
    const signature = envelope.signature as Hex;
    const parsedSignature = parseSignature(signature);
    if (hexToBigInt(parsedSignature.s) > maximumCanonicalS) {
      return failure('invalid_request');
    }
    const digest = hashEconomicExitPolicyManifest({
      environment: envelope.environment,
      manifest
    });
    const recovered = await recoverAddress({ hash: digest, signature });
    if (recovered.toLowerCase() !== envelope.expectedSigner.toLowerCase()) {
      return failure('invalid_signature');
    }
    return Object.freeze({
      ok: true as const,
      value: Object.freeze({
        exitPolicyId: manifest.policy.exitPolicyId,
        chainId: manifest.policy.chainId,
        policyEpoch: manifest.policyEpoch,
        policyContract: manifest.policy.policyContract as `0x${string}`,
        digest
      })
    });
  } catch {
    return failure('invalid_request');
  }
}

export function validateEconomicExitEntitlement(input: unknown): Readonly<{
  entitlementId: `0x${string}`;
  wallet: `0x${string}`;
  chainId: 46630 | 4663;
  exitPolicyId: string;
}> {
  const envelope = z
    .object({
      environment: z.enum(['testnet', 'mainnet']),
      entitlement: z.unknown(),
      deployment: z.unknown(),
      expectedWallet: nonzeroAddressSchema,
      expectedPolicyId: publicIdentifierSchema,
      now: isoDateTimeSchema
    })
    .strict()
    .parse(inspectAndClone(input));
  const schemas = createEconomicSchemas(envelope.environment);
  const entitlement = schemas
    .economicExitEntitlementForDeploymentSchema(envelope.deployment)
    .parse(envelope.entitlement);
  const now = Date.parse(envelope.now);
  if (
    entitlement.wallet.toLowerCase() !==
      envelope.expectedWallet.toLowerCase() ||
    entitlement.entitlementId.toLowerCase() === zeroBytes32 ||
    entitlement.exitPolicyId !== envelope.expectedPolicyId ||
    Date.parse(entitlement.recordedAt) > now ||
    Date.parse(entitlement.expiresAt) <= now
  ) {
    throw new Error('Economic exit entitlement binding mismatch.');
  }
  return Object.freeze({
    entitlementId: entitlement.entitlementId as `0x${string}`,
    wallet: entitlement.wallet as `0x${string}`,
    chainId: entitlement.chainId,
    exitPolicyId: entitlement.exitPolicyId
  });
}

export function validateEntitlementReassignment(input: unknown): Readonly<{
  entryAuthorizationId: `0x${string}`;
  sourceEntitlementId: `0x${string}`;
  sourceWallet: `0x${string}`;
  destinationWallet: `0x${string}`;
  amount: string;
}> {
  const envelope = z
    .object({
      environment: z.enum(['testnet', 'mainnet']),
      reassignment: z.unknown(),
      deployment: z.unknown(),
      expectedAuthorizationId: nonzeroBytes32Schema,
      expectedAuthorizationWallet: nonzeroAddressSchema,
      expectedPolicyId: publicIdentifierSchema
    })
    .strict()
    .parse(inspectAndClone(input));
  const schemas = createEconomicSchemas(envelope.environment);
  const deployment = schemas.economicDeploymentDependenciesSchema.parse(
    envelope.deployment
  );
  const reassignment = schemas.entitlementReassignmentSchema.parse(
    envelope.reassignment
  );
  const approvedCustodies = new Set(
    deployment.venues.map((venue) => venue.custody.toLowerCase())
  );
  const authorizationWallet =
    envelope.expectedAuthorizationWallet.toLowerCase();
  const sourceMatches =
    reassignment.sourceWallet.toLowerCase() === authorizationWallet;
  const destinationMatches =
    reassignment.destinationWallet.toLowerCase() === authorizationWallet;
  if (
    reassignment.entryAuthorizationId !== envelope.expectedAuthorizationId ||
    reassignment.sourceEntitlementId.toLowerCase() === zeroBytes32 ||
    reassignment.exitPolicyId !== envelope.expectedPolicyId ||
    reassignment.callingRouter.toLowerCase() !==
      deployment.swapRouter.toLowerCase() ||
    !approvedCustodies.has(reassignment.venueCustody.toLowerCase()) ||
    reassignment.positionContract.toLowerCase() !==
      deployment.wrapperVault.toLowerCase() ||
    reassignment.assetContract.toLowerCase() !==
      deployment.wrappedToken.toLowerCase() ||
    sourceMatches === destinationMatches
  ) {
    throw new Error('Economic entitlement reassignment binding mismatch.');
  }
  return Object.freeze({
    entryAuthorizationId: reassignment.entryAuthorizationId as `0x${string}`,
    sourceEntitlementId: reassignment.sourceEntitlementId as `0x${string}`,
    sourceWallet: reassignment.sourceWallet as `0x${string}`,
    destinationWallet: reassignment.destinationWallet as `0x${string}`,
    amount: reassignment.amount
  });
}

export async function verifyRetailEconomicAuthorization(
  input: unknown
): Promise<RetailAuthorizationVerificationResult> {
  try {
    const envelope = z
      .object({
        environment: z.enum(['testnet', 'mainnet']),
        verifyingContract: nonzeroAddressSchema,
        authorization: z.unknown(),
        signature: signatureSchema,
        expectedSigner: nonzeroAddressSchema
      })
      .strict()
      .safeParse(inspectAndClone(input));
    if (!envelope.success) return failure('invalid_request');

    const schemas = createEconomicSchemas(envelope.data.environment);
    const authorization = schemas.retailEconomicAuthorizationSchema.safeParse(
      envelope.data.authorization
    );
    if (!authorization.success) return failure('binding_mismatch');

    const signature = envelope.data.signature as Hex;
    const parsedSignature = parseSignature(signature);
    if (hexToBigInt(parsedSignature.s) > maximumCanonicalS) {
      return failure('invalid_request');
    }
    const digest = hashRetailEconomicAuthorization({
      environment: envelope.data.environment,
      verifyingContract: envelope.data.verifyingContract as Address,
      authorization: authorization.data
    });
    const recovered = await recoverAddress({ hash: digest, signature });
    if (
      recovered.toLowerCase() !== envelope.data.expectedSigner.toLowerCase()
    ) {
      return failure('invalid_signature');
    }

    const value: VerifiedRetailEconomicAuthorization = Object.freeze({
      authorizationId: authorization.data.authorizationId as `0x${string}`,
      wallet: authorization.data.wallet as `0x${string}`,
      chainId: authorization.data.chainId,
      action: authorization.data.action,
      assetContract: authorization.data.assetContract as `0x${string}`,
      targetContract: authorization.data.targetContract as `0x${string}`,
      maximumAmount: authorization.data.maximumAmount,
      digest
    });
    return Object.freeze({ ok: true as const, value });
  } catch {
    return failure('invalid_request');
  }
}
