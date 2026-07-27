import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import {
  base64SignatureSchema,
  capabilityFlagNames,
  isoDateTimeSchema,
  manifestSignatureAlgorithmSchema,
  publicIdentifierSchema,
  schemaVersionSchema,
  targetNetworkSchema,
  type CapabilityFlagName
} from './manifests.js';

const releaseCapabilityShape = Object.fromEntries(
  capabilityFlagNames.map((name) => [
    name,
    name === 'OBSERVE_MAINNET_ENABLED' ? z.literal(true) : z.literal(false)
  ])
) as Record<CapabilityFlagName, z.ZodLiteral<boolean>>;

const evidenceIdsSchema = z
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
        message: 'Gate A evidence identifiers must be unique and sorted.'
      });
    }
  });

export const gateAReleasePayloadSchema = z
  .object({
    assetId: publicIdentifierSchema,
    capabilities: z.object(releaseCapabilityShape).strict(),
    evidenceIds: evidenceIdsSchema,
    expiresAt: isoDateTimeSchema,
    issuedAt: isoDateTimeSchema,
    network: targetNetworkSchema,
    releaseId: publicIdentifierSchema,
    schemaVersion: schemaVersionSchema.refine((value) => value === '1.0.0')
  })
  .strict();

export const gateAReleaseEnvelopeSchema = z
  .object({
    algorithm: manifestSignatureAlgorithmSchema,
    payload: z.string().min(1).max(65_536),
    signature: base64SignatureSchema,
    signerKeyId: publicIdentifierSchema
  })
  .strict();

export const trustedGateAReleaseKeySchema = z
  .object({
    algorithm: manifestSignatureAlgorithmSchema,
    keyId: publicIdentifierSchema,
    publicKeyPem: z.string().min(80).max(4096),
    revokedAt: isoDateTimeSchema.optional(),
    validFrom: isoDateTimeSchema,
    validUntil: isoDateTimeSchema
  })
  .strict();

export const gateAReleaseAcceptanceSchema = z
  .object({
    expiresAt: isoDateTimeSchema,
    issuedAt: isoDateTimeSchema,
    payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
    releaseId: publicIdentifierSchema,
    signerKeyId: publicIdentifierSchema
  })
  .strict();

const expectedReleaseSchema = z
  .object({
    assetId: publicIdentifierSchema,
    evidenceIds: evidenceIdsSchema,
    network: targetNetworkSchema
  })
  .strict();

export type GateAReleasePayload = z.infer<typeof gateAReleasePayloadSchema>;
export type GateAReleaseEnvelope = z.infer<typeof gateAReleaseEnvelopeSchema>;
export type TrustedGateAReleaseKey = z.infer<
  typeof trustedGateAReleaseKeySchema
>;
export type GateAReleaseAcceptance = z.infer<
  typeof gateAReleaseAcceptanceSchema
>;

export interface GateAReleaseAuthorization {
  readonly assetId: string;
  readonly capability: 'OBSERVE_MAINNET_ENABLED';
  readonly evidenceIds: readonly string[];
  readonly expiresAt: string;
  readonly issuedAt: string;
  readonly releaseId: string;
  readonly signerKeyId: string;
}

export interface VerifyGateAReleaseAuthorizationInput {
  envelope: unknown;
  expected: unknown;
  lastAccepted?: unknown;
  now: Date;
  revokedReleaseIds?: readonly unknown[];
  trustedKeys: readonly unknown[];
}

const verifiedAuthorizations = new WeakSet<object>();

export function isVerifiedGateAReleaseAuthorization(
  value: unknown
): value is GateAReleaseAuthorization {
  return (
    typeof value === 'object' &&
    value !== null &&
    verifiedAuthorizations.has(value)
  );
}

function canonicalize(value: unknown): string {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new Error('Gate A release number is invalid.');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype = Reflect.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Gate A release object is invalid.');
    }
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
      .join(',')}}`;
  }
  throw new Error('Gate A release value is invalid.');
}

export function canonicalizeGateAReleasePayload(payload: unknown): string {
  return canonicalize(gateAReleasePayloadSchema.parse(payload));
}

export function hashGateAReleasePayload(payloadText: string): string {
  return createHash('sha256').update(payloadText, 'utf8').digest('hex');
}

function parseCanonicalPayload(payloadText: string): GateAReleasePayload {
  const parsed = gateAReleasePayloadSchema.parse(JSON.parse(payloadText));
  if (canonicalize(parsed) !== payloadText) {
    throw new Error('Gate A release payload is not canonical.');
  }
  return parsed;
}

function sameValues(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function validateWindow(payload: GateAReleasePayload, now: Date): void {
  const currentTime = now.getTime();
  const issuedAt = Date.parse(payload.issuedAt);
  const expiresAt = Date.parse(payload.expiresAt);
  if (
    !Number.isFinite(currentTime) ||
    issuedAt > currentTime ||
    expiresAt <= currentTime ||
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > 24 * 60 * 60 * 1000
  ) {
    throw new Error('Gate A release window is invalid.');
  }
}

function selectKey(
  input: VerifyGateAReleaseAuthorizationInput,
  envelope: GateAReleaseEnvelope,
  payload: GateAReleasePayload
): TrustedGateAReleaseKey {
  const keys = z
    .array(trustedGateAReleaseKeySchema)
    .min(1)
    .max(20)
    .parse(input.trustedKeys);
  if (new Set(keys.map((key) => key.keyId)).size !== keys.length) {
    throw new Error('Gate A release keys are duplicated.');
  }
  const key = keys.find(
    (candidate) => candidate.keyId === envelope.signerKeyId
  );
  if (!key || key.algorithm !== envelope.algorithm) {
    throw new Error('Gate A release signer is not trusted.');
  }
  const now = input.now.getTime();
  const issuedAt = Date.parse(payload.issuedAt);
  const validFrom = Date.parse(key.validFrom);
  const validUntil = Date.parse(key.validUntil);
  if (
    validUntil <= validFrom ||
    issuedAt < validFrom ||
    issuedAt >= validUntil ||
    now >= validUntil ||
    (key.revokedAt !== undefined && Date.parse(key.revokedAt) <= now)
  ) {
    throw new Error('Gate A release signer is inactive.');
  }
  return key;
}

function validateAcceptance(
  envelope: GateAReleaseEnvelope,
  payload: GateAReleasePayload,
  lastAcceptedInput: unknown
): void {
  if (lastAcceptedInput === undefined) return;
  const lastAccepted = gateAReleaseAcceptanceSchema.parse(lastAcceptedInput);
  const issuedAt = Date.parse(payload.issuedAt);
  const lastIssuedAt = Date.parse(lastAccepted.issuedAt);
  if (issuedAt < lastIssuedAt) {
    throw new Error('Gate A release rollback is rejected.');
  }
  if (
    issuedAt === lastIssuedAt &&
    (payload.releaseId !== lastAccepted.releaseId ||
      payload.expiresAt !== lastAccepted.expiresAt ||
      envelope.signerKeyId !== lastAccepted.signerKeyId ||
      hashGateAReleasePayload(envelope.payload) !== lastAccepted.payloadHash)
  ) {
    throw new Error('Gate A release conflicts with accepted state.');
  }
  if (issuedAt > lastIssuedAt && payload.releaseId === lastAccepted.releaseId) {
    throw new Error('Gate A release identifier was replayed.');
  }
}

function verifyAuthorization(
  input: VerifyGateAReleaseAuthorizationInput
): GateAReleaseAuthorization {
  const envelope = gateAReleaseEnvelopeSchema.parse(input.envelope);
  const payload = parseCanonicalPayload(envelope.payload);
  const expected = expectedReleaseSchema.parse(input.expected);
  validateWindow(payload, input.now);
  if (
    payload.assetId !== expected.assetId ||
    !sameValues(payload.evidenceIds, expected.evidenceIds) ||
    payload.network.name !== expected.network.name ||
    payload.network.chainId !== expected.network.chainId ||
    payload.network.gasAsset !== expected.network.gasAsset
  ) {
    throw new Error('Gate A release target is invalid.');
  }
  const revokedReleaseIds = z
    .array(publicIdentifierSchema)
    .max(100)
    .parse(input.revokedReleaseIds ?? []);
  if (
    new Set(revokedReleaseIds).size !== revokedReleaseIds.length ||
    revokedReleaseIds.includes(payload.releaseId)
  ) {
    throw new Error('Gate A release is revoked.');
  }
  validateAcceptance(envelope, payload, input.lastAccepted);
  const key = selectKey(input, envelope, payload);
  const publicKey = createPublicKey(key.publicKeyPem);
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    !verify(
      null,
      Buffer.from(envelope.payload, 'utf8'),
      publicKey,
      Buffer.from(envelope.signature, 'base64')
    )
  ) {
    throw new Error('Gate A release signature is invalid.');
  }
  const authorization = Object.freeze({
    assetId: payload.assetId,
    capability: 'OBSERVE_MAINNET_ENABLED' as const,
    evidenceIds: Object.freeze([...payload.evidenceIds]),
    expiresAt: payload.expiresAt,
    issuedAt: payload.issuedAt,
    releaseId: payload.releaseId,
    signerKeyId: envelope.signerKeyId
  });
  verifiedAuthorizations.add(authorization);
  return authorization;
}

export function verifyGateAReleaseAuthorization(
  input: VerifyGateAReleaseAuthorizationInput
): GateAReleaseAuthorization {
  try {
    return verifyAuthorization(input);
  } catch {
    throw new Error('Gate A release authorization is invalid.');
  }
}

export function createGateAReleaseAcceptance(
  authorization: GateAReleaseAuthorization,
  envelopeInput: unknown
): GateAReleaseAcceptance {
  try {
    if (!isVerifiedGateAReleaseAuthorization(authorization)) {
      throw new Error('Gate A release authorization is unverified.');
    }
    const envelope = gateAReleaseEnvelopeSchema.parse(envelopeInput);
    const payload = parseCanonicalPayload(envelope.payload);
    if (
      payload.assetId !== authorization.assetId ||
      payload.releaseId !== authorization.releaseId ||
      payload.issuedAt !== authorization.issuedAt ||
      payload.expiresAt !== authorization.expiresAt ||
      envelope.signerKeyId !== authorization.signerKeyId ||
      !sameValues(payload.evidenceIds, authorization.evidenceIds)
    ) {
      throw new Error('Gate A release acceptance does not match.');
    }
    return Object.freeze({
      expiresAt: authorization.expiresAt,
      issuedAt: authorization.issuedAt,
      payloadHash: hashGateAReleasePayload(envelope.payload),
      releaseId: authorization.releaseId,
      signerKeyId: authorization.signerKeyId
    });
  } catch {
    throw new Error('Gate A release acceptance is invalid.');
  }
}
