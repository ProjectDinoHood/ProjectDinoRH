import {
  createHash,
  createPublicKey,
  verify as verifySignature
} from 'node:crypto';
import { isProxy } from 'node:util/types';
import {
  partnerInvitationSchema,
  partnerInvitationSignatureFieldsSchema,
  partnerTimestampSchema,
  preparedPartnerHandoffSchema,
  publicIdentifierSchema,
  signedPartnerInvitationEnvelopeSchema,
  type PartnerInvitation
} from '@project-dino/contracts';
import { z } from 'zod';

const publicKeyPemSchema = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/);

export const trustedPartnerInvitationKeySchema = z
  .object({
    keyId: publicIdentifierSchema,
    algorithm: z.literal('Ed25519'),
    tenantId: publicIdentifierSchema,
    offeringId: publicIdentifierSchema,
    publicKeyPem: publicKeyPemSchema,
    validFrom: partnerTimestampSchema,
    validUntil: partnerTimestampSchema,
    revokedAt: partnerTimestampSchema.optional(),
    mode: z.literal('local_synthetic'),
    productionEnabled: z.literal(false)
  })
  .strict();

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type TrustedPartnerInvitationKey = DeepReadonly<
  z.infer<typeof trustedPartnerInvitationKeySchema>
>;

export type PartnerInvitationStringResult =
  | Readonly<{ ok: true; canonicalPayload: string }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: 'invalid_input' }>;
    }>;

export type PartnerInvitationHashResult =
  | Readonly<{ ok: true; payloadHash: string }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: 'invalid_input' }>;
    }>;

export type PartnerInvitationMessageResult =
  | Readonly<{ ok: true; message: Buffer }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: 'invalid_input' }>;
    }>;

function invalidHelperInput() {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family: 'invalid_input' as const })
  });
}

function ownEnumerableDataEntries(
  value: object
): readonly (readonly [string, unknown])[] | undefined {
  if (isProxy(value)) return undefined;
  const prototype = Reflect.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const entries: Array<readonly [string, unknown]> = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return undefined;
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return undefined;
    entries.push([key, descriptor.value]);
  }
  return entries;
}

const MAX_JSON_DEPTH = 32;
const MAX_JSON_OBJECT_NODES = 256;

type JsonTraversalState = {
  readonly activePath: Set<object>;
  readonly completed: WeakSet<object>;
  objectNodes: number;
};

function isJsonArray(
  value: readonly unknown[],
  state: JsonTraversalState,
  depth: number
): boolean {
  if (isProxy(value) || Reflect.getPrototypeOf(value) !== Array.prototype) {
    return false;
  }
  const keys = Reflect.ownKeys(value);
  const lengthDescriptor = Reflect.getOwnPropertyDescriptor(value, 'length');
  if (
    !lengthDescriptor ||
    !('value' in lengthDescriptor) ||
    !Number.isSafeInteger(lengthDescriptor.value) ||
    lengthDescriptor.value < 0 ||
    keys.length !== lengthDescriptor.value + 1
  ) {
    return false;
  }

  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) return false;
    const index = Number(key);
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      index >= lengthDescriptor.value ||
      !descriptor?.enumerable ||
      !('value' in descriptor) ||
      !isJsonValueUnchecked(descriptor.value, state, depth + 1)
    ) {
      return false;
    }
  }
  return true;
}

function isJsonValueUnchecked(
  value: unknown,
  state: JsonTraversalState,
  depth: number
): boolean {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return true;
  }
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return false;
  if (depth > MAX_JSON_DEPTH || state.activePath.has(value)) return false;
  if (state.completed.has(value)) return true;
  if (state.objectNodes >= MAX_JSON_OBJECT_NODES) return false;

  state.objectNodes += 1;
  state.activePath.add(value);
  let valid = false;
  try {
    if (Array.isArray(value)) {
      valid = isJsonArray(value, state, depth);
    } else {
      const entries = ownEnumerableDataEntries(value);
      valid =
        entries !== undefined &&
        entries.every(([, entry]) =>
          isJsonValueUnchecked(entry, state, depth + 1)
        );
    }
    return valid;
  } finally {
    state.activePath.delete(value);
    if (valid) state.completed.add(value);
  }
}

function isJsonValue(value: unknown): boolean {
  try {
    return isJsonValueUnchecked(
      value,
      {
        activePath: new Set(),
        completed: new WeakSet(),
        objectNodes: 0
      },
      0
    );
  } catch {
    return false;
  }
}

function isFiniteDate(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || isProxy(value)) {
    return false;
  }
  if (Reflect.getPrototypeOf(value) !== Date.prototype) return false;
  if (Reflect.ownKeys(value).length !== 0) return false;
  return Number.isFinite(Date.prototype.getTime.call(value));
}

function isSafePartnerInvitationInput(input: unknown): boolean {
  try {
    if (typeof input !== 'object' || input === null) return false;
    const entries = ownEnumerableDataEntries(input);
    const expectedKeys = [
      'invitation',
      'envelope',
      'expectedHandoff',
      'expectedKey',
      'now'
    ];
    if (
      entries === undefined ||
      entries.length !== expectedKeys.length ||
      !entries.every(([key]) => expectedKeys.includes(key))
    ) {
      return false;
    }
    const state: JsonTraversalState = {
      activePath: new Set(),
      completed: new WeakSet(),
      objectNodes: 1
    };
    return entries.every(([key, value]) => {
      if (key === 'now') {
        if (state.objectNodes >= MAX_JSON_OBJECT_NODES) return false;
        state.objectNodes += 1;
        return isFiniteDate(value);
      }
      return isJsonValueUnchecked(value, state, 1);
    });
  } catch {
    return false;
  }
}

function canonicalizeJson(value: unknown): string {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite JSON number.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`);
    return `{${fields.join(',')}}`;
  }
  throw new Error('Non-JSON value.');
}

function parsePartnerInvitation(payload: unknown) {
  if (!isJsonValue(payload)) return undefined;
  const parsed = partnerInvitationSchema.safeParse(payload);
  return parsed.success ? parsed.data : undefined;
}

export function canonicalizePartnerInvitation(
  payload: unknown
): PartnerInvitationStringResult {
  try {
    const parsed = parsePartnerInvitation(payload);
    if (!parsed) return invalidHelperInput();
    return { ok: true, canonicalPayload: canonicalizeJson(parsed) };
  } catch {
    return invalidHelperInput();
  }
}

export function hashPartnerInvitationPayload(
  payload: unknown
): PartnerInvitationHashResult {
  try {
    const parsed = parsePartnerInvitation(payload);
    if (!parsed) return invalidHelperInput();
    const canonicalPayload = canonicalizeJson(parsed);
    return {
      ok: true,
      payloadHash: createHash('sha256')
        .update(canonicalPayload, 'utf8')
        .digest('hex')
    };
  } catch {
    return invalidHelperInput();
  }
}

export function createPartnerInvitationSignatureMessage(
  fields: unknown
): PartnerInvitationMessageResult {
  try {
    if (!isJsonValue(fields)) return invalidHelperInput();
    const parsed = partnerInvitationSignatureFieldsSchema.safeParse(fields);
    if (!parsed.success) return invalidHelperInput();
    const value = parsed.data;
    return {
      ok: true,
      message: Buffer.from(
        `PROJECT-DINO-PARTNER-INVITATION-V1\n${value.algorithm}\n${value.payloadHash}\n${value.signerKeyId}\n${value.issuedAt}\n${value.expiresAt}`,
        'utf8'
      )
    };
  } catch {
    return invalidHelperInput();
  }
}

export type PartnerInvitationErrorFamily =
  | 'invalid_input'
  | 'invitation_identity_mismatch'
  | 'invitation_window_invalid'
  | 'invitation_expired'
  | 'invitation_key_mismatch'
  | 'invitation_key_not_current'
  | 'invitation_payload_hash_mismatch'
  | 'invitation_signature_invalid';

export type VerifiedPartnerInvitation = DeepReadonly<
  PartnerInvitation & Readonly<{ signerKeyId: string }>
>;

export type PartnerInvitationVerificationResult =
  | Readonly<{ ok: true; invitation: VerifiedPartnerInvitation }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: PartnerInvitationErrorFamily }>;
    }>;

const partnerInvitationVerificationInputSchema = z
  .object({
    invitation: partnerInvitationSchema,
    envelope: signedPartnerInvitationEnvelopeSchema,
    expectedHandoff: preparedPartnerHandoffSchema,
    expectedKey: trustedPartnerInvitationKeySchema,
    now: z.date().refine((value) => Number.isFinite(value.getTime()))
  })
  .strict();

function verificationFailure(
  family: PartnerInvitationErrorFamily
): PartnerInvitationVerificationResult {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ family })
  });
}

export function verifyPartnerInvitation(
  input: unknown
): PartnerInvitationVerificationResult {
  try {
    if (!isSafePartnerInvitationInput(input)) {
      return verificationFailure('invalid_input');
    }
    const parsed = partnerInvitationVerificationInputSchema.safeParse(input);
    if (!parsed.success) return verificationFailure('invalid_input');
    const { invitation, envelope, expectedHandoff, expectedKey } = parsed.data;
    if (
      invitation.handoffId !== expectedHandoff.handoffId ||
      invitation.tenantId !== expectedHandoff.tenantId ||
      invitation.partnerId !== expectedHandoff.partnerId ||
      invitation.offeringId !== expectedHandoff.offeringId ||
      invitation.partnerOrigin !== expectedHandoff.partnerOrigin ||
      invitation.issuedAt !== expectedHandoff.issuedAt ||
      invitation.expiresAt !== expectedHandoff.expiresAt
    ) {
      return verificationFailure('invitation_identity_mismatch');
    }
    if (
      envelope.issuedAt !== invitation.issuedAt ||
      envelope.expiresAt !== invitation.expiresAt ||
      parsed.data.now.getTime() < Date.parse(invitation.issuedAt)
    ) {
      return verificationFailure('invitation_window_invalid');
    }
    if (parsed.data.now.getTime() >= Date.parse(invitation.expiresAt)) {
      return verificationFailure('invitation_expired');
    }
    if (
      envelope.signerKeyId !== expectedKey.keyId ||
      expectedKey.tenantId !== invitation.tenantId ||
      expectedKey.offeringId !== invitation.offeringId
    ) {
      return verificationFailure('invitation_key_mismatch');
    }
    const keyValidFrom = Date.parse(expectedKey.validFrom);
    const keyValidUntil = Date.parse(expectedKey.validUntil);
    const invitationIssuedAt = Date.parse(invitation.issuedAt);
    const invitationExpiresAt = Date.parse(invitation.expiresAt);
    const revokedAt = expectedKey.revokedAt
      ? Date.parse(expectedKey.revokedAt)
      : undefined;
    if (
      keyValidFrom >= keyValidUntil ||
      keyValidFrom > invitationIssuedAt ||
      keyValidUntil < invitationExpiresAt ||
      (revokedAt !== undefined && revokedAt < invitationExpiresAt)
    ) {
      return verificationFailure('invitation_key_not_current');
    }
    const hash = hashPartnerInvitationPayload(invitation);
    if (!hash.ok || hash.payloadHash !== envelope.payloadHash) {
      return verificationFailure('invitation_payload_hash_mismatch');
    }
    const message = createPartnerInvitationSignatureMessage({
      algorithm: envelope.algorithm,
      payloadHash: envelope.payloadHash,
      signerKeyId: envelope.signerKeyId,
      issuedAt: envelope.issuedAt,
      expiresAt: envelope.expiresAt
    });
    if (!message.ok) {
      return verificationFailure('invitation_signature_invalid');
    }
    try {
      const signature = Buffer.from(envelope.signature, 'base64');
      if (
        signature.length !== 64 ||
        signature.toString('base64') !== envelope.signature
      ) {
        return verificationFailure('invitation_signature_invalid');
      }
      const key = createPublicKey(expectedKey.publicKeyPem);
      if (
        key.asymmetricKeyType !== 'ed25519' ||
        !verifySignature(null, message.message, key, signature)
      ) {
        return verificationFailure('invitation_signature_invalid');
      }
    } catch {
      return verificationFailure('invitation_signature_invalid');
    }
    const verifiedInvitation = Object.freeze({
      invitationId: invitation.invitationId,
      handoffId: invitation.handoffId,
      tenantId: invitation.tenantId,
      partnerId: invitation.partnerId,
      offeringId: invitation.offeringId,
      partnerOrigin: invitation.partnerOrigin,
      issuedAt: invitation.issuedAt,
      expiresAt: invitation.expiresAt,
      mode: invitation.mode,
      productionEnabled: invitation.productionEnabled,
      signerKeyId: expectedKey.keyId
    });
    return Object.freeze({ ok: true, invitation: verifiedInvitation });
  } catch {
    return verificationFailure('invalid_input');
  }
}
