import { isProxy } from 'node:util/types';
import {
  canonicalSha256Schema,
  partnerCallbackPayloadSchema,
  partnerHandoffSchema,
  partnerTimestampSchema,
  publicIdentifierSchema,
  signedPartnerCallbackEnvelopeSchema,
  type PartnerCallbackPayload,
  type PartnerHandoff,
  type SignedPartnerCallbackEnvelope
} from '@project-dino/contracts';
import type {
  PartnerHandoffCommit,
  PartnerHandoffRepositoryPort
} from '@project-dino/database';
import { z } from 'zod';
import { applyDurablePartnerCallback } from './durable-partner-handoff.js';
import { trustedPartnerCallbackKeySchema } from './partner-callback-verifier.js';

export interface TrustedPartnerCallbackKeyLookupPort {
  find(
    scope: Readonly<{
      partnerId: string;
      partnerOrigin: string;
      keyId: string;
    }>
    // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- Null is explicit in the port contract.
  ): Promise<unknown | null>;
}

export type PartnerCallbackAcceptanceResult =
  | Readonly<{ ok: true; status: 'accepted' }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family:
          | 'invalid_callback'
          | 'callback_unavailable'
          | 'callback_temporarily_unavailable';
      }>;
    }>;

export interface AcceptPartnerCallbackInput {
  expectedHandoffId: unknown;
  payload: unknown;
  envelope: unknown;
  now: Date;
  repository: PartnerHandoffRepositoryPort;
  keyDirectory: TrustedPartnerCallbackKeyLookupPort;
}

const maximumJsonDepth = 32;
const maximumJsonNodes = 256;
const maximumJsonEntries = 256;

function areBoundedJsonValues(values: readonly unknown[]): boolean {
  const ancestors = new Set<object>();
  const seen = new Set<object>();
  let nodes = 0;
  let entries = 0;

  function visit(value: unknown, depth: number): boolean {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    ) {
      return true;
    }
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value !== 'object' || isProxy(value)) return false;
    if (ancestors.has(value)) return false;
    if (seen.has(value)) return true;
    if (depth > maximumJsonDepth || ++nodes > maximumJsonNodes) return false;

    seen.add(value);
    ancestors.add(value);
    try {
      const prototype = Reflect.getPrototypeOf(value);
      const keys = Reflect.ownKeys(value);
      entries += Array.isArray(value)
        ? keys.filter((key) => key !== 'length').length
        : keys.length;
      if (entries > maximumJsonEntries) return false;
      if (Array.isArray(value)) {
        if (prototype !== Array.prototype) return false;
        const length = Reflect.getOwnPropertyDescriptor(value, 'length');
        if (
          !length ||
          !('value' in length) ||
          !Number.isSafeInteger(length.value) ||
          length.value < 0 ||
          keys.length !== length.value + 1
        ) {
          return false;
        }
        for (const key of keys) {
          if (key === 'length') continue;
          if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) {
            return false;
          }
          if (Number(key) >= length.value) return false;
          const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
          if (!descriptor?.enumerable || !('value' in descriptor)) return false;
          if (!visit(descriptor.value, depth + 1)) return false;
        }
        return true;
      }
      if (prototype !== Object.prototype && prototype !== null) return false;
      for (const key of keys) {
        if (typeof key !== 'string') return false;
        const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
        if (!descriptor?.enumerable || !('value' in descriptor)) return false;
        if (!visit(descriptor.value, depth + 1)) return false;
      }
      return true;
    } finally {
      ancestors.delete(value);
    }
  }

  try {
    return values.every((value) => visit(value, 1));
  } catch {
    return false;
  }
}

function isCanonicalTimestamp(value: string): boolean {
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

const artifactTimestampFields = [
  'issuedAt',
  'expiresAt',
  'redirectedAt',
  'unavailableAt',
  'expiredAt',
  'callbackIssuedAt',
  'callbackExpiresAt'
] as const;

const strictPartnerHandoffSchema = partnerHandoffSchema.superRefine(
  (artifact, context) => {
    for (const field of artifactTimestampFields) {
      if (field in artifact) {
        const value = artifact[field as keyof PartnerHandoff];
        if (typeof value !== 'string' || !isCanonicalTimestamp(value)) {
          context.addIssue({
            code: 'custom',
            path: [field],
            message: 'Handoff timestamp must be canonical UTC.'
          });
        }
      }
    }
  }
);

const callbackNonceRecordSchema = z
  .object({
    partnerId: publicIdentifierSchema,
    signerKeyId: publicIdentifierSchema,
    callbackNonce: publicIdentifierSchema,
    handoffId: publicIdentifierSchema,
    payloadHash: canonicalSha256Schema,
    consumedAt: partnerTimestampSchema.refine(isCanonicalTimestamp)
  })
  .strict();

const partnerHandoffSnapshotSchema = z
  .object({
    artifact: strictPartnerHandoffSchema,
    consumedNonce: callbackNonceRecordSchema.nullable()
  })
  .strict()
  .superRefine((snapshot, context) => {
    const artifact = snapshot.artifact;
    const terminal =
      artifact.status === 'completed' ||
      artifact.status === 'declined' ||
      artifact.status === 'cancelled';
    if (terminal !== (snapshot.consumedNonce !== null)) {
      context.addIssue({
        code: 'custom',
        path: ['consumedNonce'],
        message: 'Callback nonce linkage is inconsistent.'
      });
      return;
    }
    const nonce = snapshot.consumedNonce;
    if (
      terminal &&
      nonce &&
      (nonce.handoffId !== artifact.handoffId ||
        nonce.partnerId !== artifact.partnerId ||
        nonce.signerKeyId !== artifact.signerKeyId ||
        nonce.callbackNonce !== artifact.callbackNonce ||
        nonce.payloadHash !== artifact.payloadHash)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['consumedNonce'],
        message: 'Callback nonce linkage does not match the handoff.'
      });
    }
  });

type ParsedSnapshot = z.infer<typeof partnerHandoffSnapshotSchema>;

function accepted(): PartnerCallbackAcceptanceResult {
  return Object.freeze({ ok: true, status: 'accepted' });
}

function failed(
  family: Exclude<
    PartnerCallbackAcceptanceResult,
    Readonly<{ ok: true; status: 'accepted' }>
  >['error']['family']
): PartnerCallbackAcceptanceResult {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ family })
  });
}

function parseSnapshot(
  value: unknown,
  expectedHandoffId: string
): ParsedSnapshot | undefined {
  try {
    if (!areBoundedJsonValues([value])) return undefined;
    const parsed = partnerHandoffSnapshotSchema.safeParse(value);
    if (
      !parsed.success ||
      parsed.data.artifact.handoffId !== expectedHandoffId
    ) {
      return undefined;
    }
    return parsed.data;
  } catch {
    return undefined;
  }
}

function snapshotDate(value: unknown): Date | undefined {
  try {
    if (typeof value !== 'object' || value === null || isProxy(value)) {
      return undefined;
    }
    if (Reflect.getPrototypeOf(value) !== Date.prototype) return undefined;
    if (Reflect.ownKeys(value).length !== 0) return undefined;
    const epoch = Date.prototype.getTime.call(value);
    return Number.isFinite(epoch) ? new Date(epoch) : undefined;
  } catch {
    return undefined;
  }
}

const immutableHandoffFields = [
  'callbackKeyId',
  'issuedAt',
  'expiresAt',
  'mode',
  'productionEnabled',
  'redirectedAt'
] as const;

const callbackIdentityFields = [
  'handoffId',
  'tenantId',
  'partnerId',
  'offeringId',
  'opaqueSessionId',
  'partnerOrigin',
  'stateTokenHash'
] as const;

function handoffField(
  artifact: PartnerHandoff,
  field: (typeof immutableHandoffFields)[number]
): unknown {
  return field in artifact
    ? artifact[field as keyof PartnerHandoff]
    : undefined;
}

function isExactReplayProof(
  proof: ParsedSnapshot,
  firstArtifact: PartnerHandoff,
  payload: PartnerCallbackPayload,
  envelope: SignedPartnerCallbackEnvelope
): boolean {
  const artifact = proof.artifact;
  if (
    artifact.status !== 'completed' &&
    artifact.status !== 'declined' &&
    artifact.status !== 'cancelled'
  ) {
    return false;
  }
  for (const field of callbackIdentityFields) {
    if (
      artifact[field] !== firstArtifact[field] ||
      artifact[field] !== payload[field]
    ) {
      return false;
    }
  }
  for (const field of immutableHandoffFields) {
    if (handoffField(artifact, field) !== handoffField(firstArtifact, field)) {
      return false;
    }
  }
  if (
    artifact.status !== payload.status ||
    artifact.callbackNonce !== payload.callbackNonce ||
    artifact.callbackIssuedAt !== payload.issuedAt ||
    artifact.callbackExpiresAt !== payload.expiresAt ||
    artifact.payloadHash !== envelope.payloadHash ||
    artifact.signerKeyId !== envelope.signerKeyId
  ) {
    return false;
  }
  return (
    artifact.status !== 'completed' ||
    (payload.status === 'completed' &&
      artifact.opaquePartnerReference === payload.opaquePartnerReference)
  );
}

export async function acceptPartnerCallback(
  input: AcceptPartnerCallbackInput
): Promise<PartnerCallbackAcceptanceResult> {
  let expectedHandoffId: string;
  let payload: PartnerCallbackPayload;
  let envelope: SignedPartnerCallbackEnvelope;
  try {
    const parsedHandoffId = publicIdentifierSchema.safeParse(
      input.expectedHandoffId
    );
    if (
      !parsedHandoffId.success ||
      !areBoundedJsonValues([input.payload, input.envelope])
    ) {
      return failed('invalid_callback');
    }
    const parsedPayload = partnerCallbackPayloadSchema.safeParse(input.payload);
    const parsedEnvelope = signedPartnerCallbackEnvelopeSchema.safeParse(
      input.envelope
    );
    if (!parsedPayload.success || !parsedEnvelope.success) {
      return failed('invalid_callback');
    }
    expectedHandoffId = parsedHandoffId.data;
    payload = parsedPayload.data;
    envelope = parsedEnvelope.data;
  } catch {
    return failed('invalid_callback');
  }

  let now: Date | undefined;
  try {
    now = snapshotDate(input.now);
  } catch {
    return failed('callback_temporarily_unavailable');
  }
  if (!now) return failed('callback_temporarily_unavailable');

  let repository: PartnerHandoffRepositoryPort;
  let keyDirectory: TrustedPartnerCallbackKeyLookupPort;
  try {
    repository = input.repository;
    keyDirectory = input.keyDirectory;
  } catch {
    return failed('callback_unavailable');
  }
  let firstSnapshot: ParsedSnapshot;
  try {
    const loaded = await repository.load(expectedHandoffId);
    const parsed = parseSnapshot(loaded, expectedHandoffId);
    if (!parsed) return failed('callback_unavailable');
    firstSnapshot = parsed;
  } catch {
    return failed('callback_unavailable');
  }

  let expectedKey: z.infer<typeof trustedPartnerCallbackKeySchema>;
  try {
    const artifact = firstSnapshot.artifact;
    const loaded = await keyDirectory.find({
      partnerId: artifact.partnerId,
      partnerOrigin: artifact.partnerOrigin,
      keyId: artifact.callbackKeyId
    });
    if (!areBoundedJsonValues([loaded])) return failed('callback_unavailable');
    const parsed = trustedPartnerCallbackKeySchema.safeParse(loaded);
    if (!parsed.success) return failed('callback_unavailable');
    expectedKey = parsed.data;
  } catch {
    return failed('callback_unavailable');
  }

  let commitAttempted = false;
  const observedRepository: PartnerHandoffRepositoryPort = Object.freeze({
    load: async (handoffId: string) => {
      const loaded = await repository.load(handoffId);
      const parsed = parseSnapshot(loaded, handoffId);
      if (!parsed) throw new Error();
      return parsed;
    },
    commit: (commit: PartnerHandoffCommit) => {
      commitAttempted = true;
      return repository.commit(commit);
    }
  });

  try {
    const result = await applyDurablePartnerCallback({
      expectedHandoffId,
      expectedTenantId: firstSnapshot.artifact.tenantId,
      expectedKey,
      payload,
      envelope,
      now,
      repository: observedRepository
    });
    if (result.ok) return accepted();
    if (result.error.family === 'persistence_unavailable') {
      return failed(
        commitAttempted
          ? 'callback_temporarily_unavailable'
          : 'callback_unavailable'
      );
    }
    if (result.error.family === 'concurrent_conflict') {
      return failed('callback_temporarily_unavailable');
    }
    if (result.error.family !== 'callback_replay') {
      return failed('callback_unavailable');
    }
  } catch {
    return failed(
      commitAttempted
        ? 'callback_temporarily_unavailable'
        : 'callback_unavailable'
    );
  }

  try {
    const loaded = await repository.load(expectedHandoffId);
    const proof = parseSnapshot(loaded, expectedHandoffId);
    if (!proof) return failed('callback_temporarily_unavailable');
    return isExactReplayProof(proof, firstSnapshot.artifact, payload, envelope)
      ? accepted()
      : failed('callback_unavailable');
  } catch {
    return failed('callback_temporarily_unavailable');
  }
}
