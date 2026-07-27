import { createHash, createPublicKey, verify } from 'node:crypto';
import { isProxy } from 'node:util/types';
import {
  partnerCallbackPayloadSchema,
  partnerCallbackSignatureFieldsSchema,
  partnerHandoffCommandSchema,
  partnerHandoffSchema,
  partnerOriginSchema,
  partnerTimestampSchema,
  publicIdentifierSchema,
  type PartnerHandoff,
  type PartnerHandoffCommand,
  type PartnerCallbackPayload,
  type PreparedPartnerHandoff
} from '@project-dino/contracts';
import { z } from 'zod';

const publicKeyPemSchema = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/);

export const trustedPartnerCallbackKeySchema = z
  .object({
    keyId: publicIdentifierSchema,
    algorithm: z.literal('Ed25519'),
    partnerId: publicIdentifierSchema,
    partnerOrigin: partnerOriginSchema,
    publicKeyPem: publicKeyPemSchema,
    validFrom: partnerTimestampSchema,
    validUntil: partnerTimestampSchema,
    revokedAt: partnerTimestampSchema.optional()
  })
  .strict();

export type PartnerCallbackStringResult =
  | Readonly<{ ok: true; canonicalPayload: string }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: 'invalid_input' }>;
    }>;

export type PartnerCallbackHashResult =
  | Readonly<{ ok: true; payloadHash: string }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: 'invalid_input' }>;
    }>;

export type PartnerCallbackMessageResult =
  | Readonly<{ ok: true; message: Buffer }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: 'invalid_input' }>;
    }>;

const invalidHelperInput = {
  ok: false,
  error: { family: 'invalid_input' }
} as const;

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

function isJsonArray(
  value: readonly unknown[],
  ancestors: Set<object>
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
      !isJsonValueUnchecked(descriptor.value, ancestors)
    ) {
      return false;
    }
  }
  return true;
}

function isJsonValueUnchecked(value: unknown, ancestors: Set<object>): boolean {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return true;
  }
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return false;
  if (ancestors.has(value)) return false;

  ancestors.add(value);
  try {
    if (Array.isArray(value)) return isJsonArray(value, ancestors);
    const entries = ownEnumerableDataEntries(value);
    return (
      entries !== undefined &&
      entries.every(([, entry]) => isJsonValueUnchecked(entry, ancestors))
    );
  } finally {
    ancestors.delete(value);
  }
}

function isJsonValue(value: unknown): boolean {
  try {
    return isJsonValueUnchecked(value, new Set());
  } catch {
    return false;
  }
}

function isFiniteDate(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || isProxy(value))
    return false;
  if (Reflect.getPrototypeOf(value) !== Date.prototype) return false;
  if (Reflect.ownKeys(value).length !== 0) return false;
  return Number.isFinite(Date.prototype.getTime.call(value));
}

function isSafePartnerCallbackInput(input: unknown): boolean {
  try {
    if (typeof input !== 'object' || input === null) return false;
    const entries = ownEnumerableDataEntries(input);
    return (
      entries !== undefined &&
      entries.every(([key, value]) =>
        key === 'now' ? isFiniteDate(value) : isJsonValue(value)
      )
    );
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

function parsePartnerCallbackPayload(payload: unknown) {
  if (!isJsonValue(payload)) return undefined;
  const parsed = partnerCallbackPayloadSchema.safeParse(payload);
  return parsed.success ? parsed.data : undefined;
}

export function canonicalizePartnerCallback(
  payload: unknown
): PartnerCallbackStringResult {
  try {
    const parsed = parsePartnerCallbackPayload(payload);
    if (!parsed) return invalidHelperInput;
    return { ok: true, canonicalPayload: canonicalizeJson(parsed) };
  } catch {
    return invalidHelperInput;
  }
}

export function hashPartnerCallbackPayload(
  payload: unknown
): PartnerCallbackHashResult {
  try {
    const parsed = parsePartnerCallbackPayload(payload);
    if (!parsed) return invalidHelperInput;
    const canonicalPayload = canonicalizeJson(parsed);
    return {
      ok: true,
      payloadHash: createHash('sha256').update(canonicalPayload).digest('hex')
    };
  } catch {
    return invalidHelperInput;
  }
}

export function createPartnerCallbackSignatureMessage(
  fields: unknown
): PartnerCallbackMessageResult {
  try {
    if (!isJsonValue(fields)) return invalidHelperInput;
    const parsed = partnerCallbackSignatureFieldsSchema.safeParse(fields);
    if (!parsed.success) return invalidHelperInput;
    const value = parsed.data;
    return {
      ok: true,
      message: Buffer.from(
        `PROJECT-DINO-PARTNER-CALLBACK-V1\n${value.algorithm}\n${value.payloadHash}\n${value.signerKeyId}\n${value.issuedAt}\n${value.expiresAt}`,
        'utf8'
      )
    };
  } catch {
    return invalidHelperInput;
  }
}

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type PartnerHandoffErrorFamily =
  | 'invalid_input'
  | 'handoff_not_found'
  | 'tenant_access_denied'
  | 'handoff_identity_conflict'
  | 'invalid_transition'
  | 'handoff_expired'
  | 'origin_mismatch'
  | 'state_mismatch'
  | 'callback_identity_mismatch'
  | 'callback_key_mismatch'
  | 'callback_window_invalid'
  | 'callback_payload_hash_mismatch'
  | 'callback_key_not_current'
  | 'callback_signature_invalid'
  | 'callback_replay';

export type PartnerHandoffState = Readonly<{
  handoffs: Readonly<Record<string, PartnerHandoff>>;
  consumedCallbackNonces: Readonly<Record<string, true>>;
}>;

export type PartnerHandoffTransition =
  | Readonly<{
      ok: true;
      state: PartnerHandoffState;
      artifact: PartnerHandoff;
    }>
  | Readonly<{
      ok: false;
      state: PartnerHandoffState;
      error: Readonly<{ family: PartnerHandoffErrorFamily }>;
    }>;

const partnerCallbackVerificationInputSchema = z
  .object({
    payload: partnerCallbackPayloadSchema,
    envelope: partnerCallbackSignatureFieldsSchema.extend({
      signature: z.string().max(4096)
    }),
    expectedKey: trustedPartnerCallbackKeySchema,
    expectedHandoffId: publicIdentifierSchema,
    expectedTenantId: publicIdentifierSchema,
    now: z.date().refine((value) => Number.isFinite(value.getTime()))
  })
  .strict();

type VerifiedPartnerCallback = Readonly<{
  state: PartnerHandoffState;
  payload: PartnerCallbackPayload;
  stored: PartnerHandoff & Readonly<{ status: 'redirected' }>;
  payloadHash: string;
  signerKeyId: string;
  nonceKey: string;
}>;

type PartnerCallbackVerification =
  | Readonly<{ ok: true; callback: VerifiedPartnerCallback }>
  | Readonly<{ ok: false; family: PartnerHandoffErrorFamily }>;

const trustedStates = new WeakSet<object>();

function immutableCopy<T>(value: T): DeepReadonly<T> {
  if (value === null || typeof value !== 'object') {
    return value as DeepReadonly<T>;
  }
  if (Array.isArray(value)) {
    return Object.freeze(
      value.map((item: unknown) => immutableCopy(item))
    ) as DeepReadonly<T>;
  }

  const copy: Record<PropertyKey, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (descriptor && 'value' in descriptor) {
      Reflect.defineProperty(copy, key, {
        configurable: false,
        enumerable: descriptor.enumerable ?? false,
        value: immutableCopy(descriptor.value),
        writable: false
      });
    }
  }
  return Object.freeze(copy) as DeepReadonly<T>;
}

function ownEntry<T>(
  record: Readonly<Record<string, T>>,
  key: string
): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function fail(
  state: PartnerHandoffState,
  family: PartnerHandoffErrorFamily
): PartnerHandoffTransition {
  return Object.freeze({
    ok: false,
    state,
    error: Object.freeze({ family })
  });
}

function isActive(issuedAt: string, expiresAt: string, now: string): boolean {
  const issuedAtTime = Date.parse(issuedAt);
  const expiresAtTime = Date.parse(expiresAt);
  const nowTime = Date.parse(now);
  return issuedAtTime <= nowTime && nowTime < expiresAtTime;
}

function preparedHandoffsEqual(
  left: PreparedPartnerHandoff,
  right: PreparedPartnerHandoff
): boolean {
  return (
    left.handoffId === right.handoffId &&
    left.tenantId === right.tenantId &&
    left.partnerId === right.partnerId &&
    left.offeringId === right.offeringId &&
    left.opaqueSessionId === right.opaqueSessionId &&
    left.partnerOrigin === right.partnerOrigin &&
    left.stateTokenHash === right.stateTokenHash &&
    left.callbackKeyId === right.callbackKeyId &&
    left.issuedAt === right.issuedAt &&
    left.expiresAt === right.expiresAt &&
    left.status === right.status &&
    left.mode === right.mode &&
    left.productionEnabled === right.productionEnabled
  );
}

function activeWindowFailure(
  state: PartnerHandoffState,
  issuedAt: string,
  expiresAt: string,
  now: string
): PartnerHandoffTransition | undefined {
  if (isActive(issuedAt, expiresAt, now)) return undefined;
  return fail(
    state,
    Date.parse(now) >= Date.parse(expiresAt)
      ? 'handoff_expired'
      : 'invalid_input'
  );
}

function accept(
  state: PartnerHandoffState,
  artifact: PartnerHandoff
): PartnerHandoffTransition {
  return Object.freeze({ ok: true, state, artifact });
}

function trustedState(state: PartnerHandoffState): PartnerHandoffState {
  trustedStates.add(state);
  return state;
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<PropertyKey, unknown>,
  expected: readonly string[]
): boolean {
  const keys = Reflect.ownKeys(value);
  return (
    keys.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

function validateState(
  state: PartnerHandoffState
): PartnerHandoffState | undefined {
  if (trustedStates.has(state)) return state;
  if (!isJsonValue(state)) return undefined;
  if (
    !isRecord(state) ||
    !hasExactKeys(state, ['handoffs', 'consumedCallbackNonces'])
  ) {
    return undefined;
  }

  const suppliedHandoffs = state.handoffs;
  const suppliedNonces = state.consumedCallbackNonces;
  if (!isRecord(suppliedHandoffs) || !isRecord(suppliedNonces)) {
    return undefined;
  }

  const handoffs = Object.create(null) as Record<string, PartnerHandoff>;
  for (const key of Reflect.ownKeys(suppliedHandoffs)) {
    if (typeof key !== 'string') return undefined;
    const parsed = partnerHandoffSchema.safeParse(suppliedHandoffs[key]);
    if (!parsed.success || parsed.data.handoffId !== key) return undefined;
    handoffs[key] = immutableCopy(parsed.data);
  }

  const consumedCallbackNonces = Object.create(null) as Record<string, true>;
  for (const key of Reflect.ownKeys(suppliedNonces)) {
    if (typeof key !== 'string' || suppliedNonces[key] !== true) {
      return undefined;
    }
    consumedCallbackNonces[key] = true;
  }

  return trustedState(
    Object.freeze({
      handoffs: Object.freeze(handoffs),
      consumedCallbackNonces: Object.freeze(consumedCallbackNonces)
    })
  );
}

function replaceHandoff(
  state: PartnerHandoffState,
  artifact: PartnerHandoff
): PartnerHandoffState {
  const handoffs = Object.assign(
    Object.create(null) as Record<string, PartnerHandoff>,
    state.handoffs
  );
  handoffs[artifact.handoffId] = artifact;
  return trustedState(
    Object.freeze({
      handoffs: Object.freeze(handoffs),
      consumedCallbackNonces: state.consumedCallbackNonces
    })
  );
}

function acceptChanged(
  state: PartnerHandoffState,
  candidate: PartnerHandoff
): PartnerHandoffTransition {
  const artifact = immutableCopy(candidate);
  return accept(replaceHandoff(state, artifact), artifact);
}

function verificationFailure(
  family: PartnerHandoffErrorFamily
): PartnerCallbackVerification {
  return { ok: false, family };
}

function verifyPartnerCallback(
  state: PartnerHandoffState,
  input: unknown
): PartnerCallbackVerification {
  if (!isSafePartnerCallbackInput(input)) {
    return verificationFailure('invalid_input');
  }
  const parsed = partnerCallbackVerificationInputSchema.safeParse(input);
  if (!parsed.success) return verificationFailure('invalid_input');
  const {
    payload,
    envelope,
    expectedKey,
    expectedHandoffId,
    expectedTenantId
  } = parsed.data;
  const now = parsed.data.now.getTime();

  if (
    payload.handoffId !== expectedHandoffId ||
    payload.tenantId !== expectedTenantId
  ) {
    return verificationFailure('callback_identity_mismatch');
  }

  const validState = validateState(state);
  if (!validState) return verificationFailure('invalid_input');
  const stored = ownEntry(validState.handoffs, expectedHandoffId);
  if (!stored) return verificationFailure('handoff_not_found');
  if (stored.tenantId !== expectedTenantId) {
    return verificationFailure('tenant_access_denied');
  }
  if (now >= Date.parse(stored.expiresAt)) {
    return verificationFailure('handoff_expired');
  }
  if (
    payload.partnerId !== stored.partnerId ||
    payload.offeringId !== stored.offeringId ||
    payload.opaqueSessionId !== stored.opaqueSessionId
  ) {
    return verificationFailure('callback_identity_mismatch');
  }
  if (payload.partnerOrigin !== stored.partnerOrigin) {
    return verificationFailure('origin_mismatch');
  }
  if (payload.stateTokenHash !== stored.stateTokenHash) {
    return verificationFailure('state_mismatch');
  }
  if (
    envelope.signerKeyId !== stored.callbackKeyId ||
    expectedKey.keyId !== stored.callbackKeyId ||
    expectedKey.partnerId !== stored.partnerId
  ) {
    return verificationFailure('callback_key_mismatch');
  }
  if (
    expectedKey.partnerOrigin !== stored.partnerOrigin ||
    expectedKey.partnerOrigin !== payload.partnerOrigin
  ) {
    return verificationFailure('origin_mismatch');
  }

  if (
    payload.issuedAt !== envelope.issuedAt ||
    payload.expiresAt !== envelope.expiresAt ||
    Date.parse(payload.issuedAt) < Date.parse(stored.issuedAt) ||
    Date.parse(payload.expiresAt) > Date.parse(stored.expiresAt) ||
    Date.parse(payload.issuedAt) > now ||
    now >= Date.parse(payload.expiresAt)
  ) {
    return verificationFailure('callback_window_invalid');
  }

  const hash = hashPartnerCallbackPayload(payload);
  if (!hash.ok || hash.payloadHash !== envelope.payloadHash) {
    return verificationFailure('callback_payload_hash_mismatch');
  }

  const keyValidFrom = Date.parse(expectedKey.validFrom);
  const keyValidUntil = Date.parse(expectedKey.validUntil);
  const signatureTime = Date.parse(envelope.issuedAt);
  const revokedAt = expectedKey.revokedAt
    ? Date.parse(expectedKey.revokedAt)
    : undefined;
  if (
    keyValidFrom >= keyValidUntil ||
    signatureTime < keyValidFrom ||
    signatureTime >= keyValidUntil ||
    now < keyValidFrom ||
    now >= keyValidUntil ||
    (revokedAt !== undefined && revokedAt <= now)
  ) {
    return verificationFailure('callback_key_not_current');
  }

  const message = createPartnerCallbackSignatureMessage({
    algorithm: envelope.algorithm,
    payloadHash: envelope.payloadHash,
    signerKeyId: envelope.signerKeyId,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt
  });
  if (!message.ok) return verificationFailure('callback_signature_invalid');
  try {
    const signature = Buffer.from(envelope.signature, 'base64');
    if (
      signature.length !== 64 ||
      signature.toString('base64') !== envelope.signature
    ) {
      return verificationFailure('callback_signature_invalid');
    }
    const key = createPublicKey(expectedKey.publicKeyPem);
    if (key.asymmetricKeyType !== 'ed25519') {
      return verificationFailure('callback_signature_invalid');
    }
    if (!verify(null, message.message, key, signature)) {
      return verificationFailure('callback_signature_invalid');
    }
  } catch {
    return verificationFailure('callback_signature_invalid');
  }

  const nonceKey = JSON.stringify([
    payload.partnerId,
    envelope.signerKeyId,
    payload.callbackNonce
  ]);
  if (ownEntry(validState.consumedCallbackNonces, nonceKey)) {
    return verificationFailure('callback_replay');
  }
  if (stored.status !== 'redirected') {
    return verificationFailure('invalid_transition');
  }

  return {
    ok: true,
    callback: {
      state: validState,
      payload,
      stored,
      payloadHash: hash.payloadHash,
      signerKeyId: envelope.signerKeyId,
      nonceKey
    }
  };
}

function applyVerifiedPartnerCallback(
  callback: VerifiedPartnerCallback
): PartnerHandoffTransition {
  const { state, payload, stored, payloadHash, signerKeyId, nonceKey } =
    callback;
  const terminalFields = {
    ...stored,
    status: payload.status,
    callbackNonce: payload.callbackNonce,
    callbackIssuedAt: payload.issuedAt,
    callbackExpiresAt: payload.expiresAt,
    payloadHash,
    signerKeyId
  };
  const candidate: PartnerHandoff =
    payload.status === 'completed'
      ? {
          ...terminalFields,
          status: 'completed',
          opaquePartnerReference: payload.opaquePartnerReference
        }
      : payload.status === 'declined'
        ? { ...terminalFields, status: 'declined' }
        : { ...terminalFields, status: 'cancelled' };
  const artifact = immutableCopy(candidate) as PartnerHandoff;
  const handoffs = Object.assign(
    Object.create(null) as Record<string, PartnerHandoff>,
    state.handoffs
  );
  handoffs[artifact.handoffId] = artifact;
  const consumedCallbackNonces = Object.assign(
    Object.create(null) as Record<string, true>,
    state.consumedCallbackNonces
  );
  consumedCallbackNonces[nonceKey] = true;
  const nextState = trustedState(
    Object.freeze({
      handoffs: Object.freeze(handoffs),
      consumedCallbackNonces: Object.freeze(consumedCallbackNonces)
    })
  );
  return accept(nextState, artifact);
}

export function createPartnerHandoffState(): PartnerHandoffState {
  return trustedState(
    Object.freeze({
      handoffs: Object.freeze(
        Object.create(null) as Record<string, PartnerHandoff>
      ),
      consumedCallbackNonces: Object.freeze(
        Object.create(null) as Record<string, true>
      )
    })
  );
}

function transitionPartnerHandoffWithinBoundary(
  state: PartnerHandoffState,
  input: unknown
): PartnerHandoffTransition {
  if (!isJsonValue(input)) return fail(state, 'invalid_input');
  const parsed = partnerHandoffCommandSchema.safeParse(input);
  if (!parsed.success) return fail(state, 'invalid_input');
  const command: PartnerHandoffCommand = parsed.data;
  const validState = validateState(state);
  if (!validState) return fail(state, 'invalid_input');

  if (command.kind === 'prepare_handoff') {
    const windowFailure = activeWindowFailure(
      state,
      command.handoff.issuedAt,
      command.handoff.expiresAt,
      command.now
    );
    if (windowFailure) return windowFailure;

    const stored = ownEntry(validState.handoffs, command.handoff.handoffId);
    if (stored) {
      if (stored.status !== 'prepared') {
        return fail(state, 'invalid_transition');
      }
      if (!preparedHandoffsEqual(stored, command.handoff)) {
        return fail(state, 'handoff_identity_conflict');
      }
      return accept(validState, stored);
    }

    const artifact = immutableCopy(command.handoff) as PartnerHandoff;
    return accept(replaceHandoff(validState, artifact), artifact);
  }

  const stored = ownEntry(validState.handoffs, command.handoffId);
  if (!stored) return fail(state, 'handoff_not_found');
  if (stored.tenantId !== command.tenantId) {
    return fail(state, 'tenant_access_denied');
  }

  if (command.kind === 'record_redirect') {
    if (stored.status !== 'prepared') {
      return fail(state, 'invalid_transition');
    }
    if (stored.partnerOrigin !== command.partnerOrigin) {
      return fail(state, 'origin_mismatch');
    }
    if (stored.stateTokenHash !== command.stateTokenHash) {
      return fail(state, 'state_mismatch');
    }
    const windowFailure = activeWindowFailure(
      state,
      stored.issuedAt,
      stored.expiresAt,
      command.redirectedAt
    );
    if (windowFailure) return windowFailure;
    return acceptChanged(validState, {
      ...stored,
      status: 'redirected',
      redirectedAt: command.redirectedAt
    });
  }

  if (command.kind === 'mark_unavailable') {
    if (stored.status !== 'prepared' && stored.status !== 'redirected') {
      return fail(state, 'invalid_transition');
    }
    const windowFailure = activeWindowFailure(
      state,
      stored.issuedAt,
      stored.expiresAt,
      command.unavailableAt
    );
    if (windowFailure) return windowFailure;
    return acceptChanged(validState, {
      ...stored,
      status: 'unavailable',
      unavailableAt: command.unavailableAt
    });
  }

  if (stored.status !== 'prepared' && stored.status !== 'redirected') {
    return fail(state, 'invalid_transition');
  }
  if (Date.parse(command.now) < Date.parse(stored.expiresAt)) {
    return fail(state, 'invalid_transition');
  }
  return acceptChanged(validState, {
    ...stored,
    status: 'expired',
    expiredAt: command.now
  });
}

export function transitionPartnerHandoff(
  state: PartnerHandoffState,
  input: unknown
): PartnerHandoffTransition {
  try {
    return transitionPartnerHandoffWithinBoundary(state, input);
  } catch {
    return fail(state, 'invalid_input');
  }
}

export function verifyAndApplyPartnerCallback(
  state: PartnerHandoffState,
  input: unknown
): PartnerHandoffTransition {
  try {
    const verified = verifyPartnerCallback(state, input);
    if (!verified.ok) return fail(state, verified.family);
    return applyVerifiedPartnerCallback(verified.callback);
  } catch {
    return fail(state, 'invalid_input');
  }
}
