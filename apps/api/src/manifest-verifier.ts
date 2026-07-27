import { createHash, createPublicKey, verify } from 'node:crypto';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  manifestSignatureAlgorithmSchema,
  publicIdentifierSchema,
  publicManifestSchema,
  signedManifestEnvelopeSchema,
  validateManifestWindow,
  type PublicManifest,
  type SignedManifestEnvelope
} from '@project-dino/contracts';
import { z } from 'zod';

const publicKeyPemSchema = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/);

export const trustedManifestKeySchema = z
  .object({
    keyId: publicIdentifierSchema,
    algorithm: manifestSignatureAlgorithmSchema,
    publicKeyPem: publicKeyPemSchema,
    publisherIds: z.array(publicIdentifierSchema).min(1).max(50),
    validFrom: isoDateTimeSchema,
    validUntil: isoDateTimeSchema,
    revokedAt: isoDateTimeSchema.optional()
  })
  .strict();

export const manifestAcceptanceStateSchema = z
  .object({
    issuedAt: isoDateTimeSchema,
    payloadHash: canonicalSha256Schema
  })
  .strict();

export type TrustedManifestKey = z.infer<typeof trustedManifestKeySchema>;
export type ManifestAcceptanceState = z.infer<
  typeof manifestAcceptanceStateSchema
>;

export type ManifestSignatureFields = Omit<SignedManifestEnvelope, 'signature'>;

export interface VerifySignedManifestInput {
  envelope: unknown;
  lastAccepted?: unknown;
  now: Date;
  payload: unknown;
  trustedKeys: readonly unknown[];
}

export interface VerifiedManifest {
  envelope: SignedManifestEnvelope;
  payload: PublicManifest;
  payloadHash: string;
  signerKeyId: string;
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
    if (!Number.isFinite(value)) {
      throw new Error('Manifest contains a non-finite number.');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype = Reflect.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Manifest contains a non-JSON object.');
    }
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`);
    return `{${fields.join(',')}}`;
  }
  throw new Error('Manifest contains a non-JSON value.');
}

export function canonicalizeManifest(payload: unknown): string {
  return canonicalize(payload);
}

export function hashManifestPayload(payload: unknown): string {
  return createHash('sha256')
    .update(canonicalizeManifest(payload), 'utf8')
    .digest('hex');
}

export function createManifestSignatureMessage(
  envelope: ManifestSignatureFields
): Buffer {
  return Buffer.from(
    [
      'PROJECT-DINO-MANIFEST-V1',
      envelope.algorithm,
      envelope.payloadHash,
      envelope.signerKeyId,
      envelope.issuedAt,
      envelope.expiresAt
    ].join('\n'),
    'utf8'
  );
}

function selectTrustedKey(
  keys: readonly TrustedManifestKey[],
  signerKeyId: string
): TrustedManifestKey {
  const matches = keys.filter((key) => key.keyId === signerKeyId);
  if (matches.length === 0) {
    throw new Error('Manifest signer key is not trusted.');
  }
  if (matches.length > 1) {
    throw new Error('Manifest signer key is duplicated.');
  }
  return matches[0] as TrustedManifestKey;
}

function validateTrustedKey(
  key: TrustedManifestKey,
  envelope: SignedManifestEnvelope,
  publisherId: string,
  now: Date
): void {
  const validFrom = Date.parse(key.validFrom);
  const validUntil = Date.parse(key.validUntil);
  const signedAt = Date.parse(envelope.issuedAt);
  const currentTime = now.getTime();

  if (validUntil <= validFrom) {
    throw new Error('Manifest signer key window is invalid.');
  }
  if (signedAt < validFrom) {
    throw new Error('Manifest predates signer key validity.');
  }
  if (signedAt >= validUntil || currentTime >= validUntil) {
    throw new Error('Manifest signer key is expired.');
  }
  if (key.revokedAt && Date.parse(key.revokedAt) <= currentTime) {
    throw new Error('Manifest signer key is revoked.');
  }
  if (!key.publisherIds.includes(publisherId)) {
    throw new Error('Manifest signer is not authorized for this publisher.');
  }
}

function verifySignature(
  key: TrustedManifestKey,
  envelope: SignedManifestEnvelope
): void {
  const signature = Buffer.from(envelope.signature, 'base64');
  if (
    signature.byteLength !== 64 ||
    signature.toString('base64') !== envelope.signature
  ) {
    throw new Error('Manifest signature encoding is invalid.');
  }

  let publicKey;
  try {
    publicKey = createPublicKey(key.publicKeyPem);
  } catch {
    throw new Error('Manifest signer public key is invalid.');
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Manifest signer key type is invalid.');
  }
  if (
    !verify(
      null,
      createManifestSignatureMessage(envelope),
      publicKey,
      signature
    )
  ) {
    throw new Error('Manifest signature is invalid.');
  }
}

function validateRollback(
  envelope: SignedManifestEnvelope,
  lastAccepted: ManifestAcceptanceState
): void {
  const candidateTime = Date.parse(envelope.issuedAt);
  const acceptedTime = Date.parse(lastAccepted.issuedAt);
  if (candidateTime < acceptedTime) {
    throw new Error('Manifest release would roll back accepted state.');
  }
  if (
    candidateTime === acceptedTime &&
    envelope.payloadHash !== lastAccepted.payloadHash
  ) {
    throw new Error('Manifest release conflicts at the accepted timestamp.');
  }
}

export function verifySignedManifest(
  input: VerifySignedManifestInput
): VerifiedManifest {
  const payload = publicManifestSchema.parse(input.payload);
  const envelope = signedManifestEnvelopeSchema.parse(input.envelope);
  const trustedKeys = z
    .array(trustedManifestKeySchema)
    .min(1)
    .max(100)
    .parse(input.trustedKeys);

  validateManifestWindow(
    { issuedAt: payload.issuedAt, expiresAt: payload.expiresAt },
    input.now
  );
  validateManifestWindow(
    { issuedAt: envelope.issuedAt, expiresAt: envelope.expiresAt },
    input.now
  );
  if (
    payload.issuedAt !== envelope.issuedAt ||
    payload.expiresAt !== envelope.expiresAt
  ) {
    throw new Error('Manifest and envelope windows do not match.');
  }

  const payloadHash = hashManifestPayload(payload);
  if (payloadHash !== envelope.payloadHash) {
    throw new Error('Manifest payload hash does not match.');
  }

  const key = selectTrustedKey(trustedKeys, envelope.signerKeyId);
  validateTrustedKey(key, envelope, payload.publisherId, input.now);
  verifySignature(key, envelope);

  if (input.lastAccepted !== undefined) {
    validateRollback(
      envelope,
      manifestAcceptanceStateSchema.parse(input.lastAccepted)
    );
  }

  return {
    envelope,
    payload,
    payloadHash,
    signerKeyId: envelope.signerKeyId
  };
}
