/* eslint-disable @typescript-eslint/no-redundant-type-constituents */
import { isProxy } from 'node:util/types';
import {
  partnerInvitationLookupRecordSchema,
  partnerOriginSchema,
  partnerTimestampSchema,
  preparedPartnerHandoffSchema,
  publicIdentifierSchema
} from '@project-dino/contracts';
import { z } from 'zod';
import {
  trustedPartnerInvitationKeySchema,
  verifyPartnerInvitation,
  type VerifiedPartnerInvitation
} from './partner-invitation-verifier.js';

export const trustedPartnerDirectoryEntrySchema = z
  .object({
    tenantId: publicIdentifierSchema,
    partnerId: publicIdentifierSchema,
    offeringId: publicIdentifierSchema,
    partnerOrigin: partnerOriginSchema,
    invitationKey: trustedPartnerInvitationKeySchema,
    validFrom: partnerTimestampSchema,
    validUntil: partnerTimestampSchema,
    revokedAt: partnerTimestampSchema.optional(),
    mode: z.literal('local_synthetic'),
    productionEnabled: z.literal(false)
  })
  .strict()
  .superRefine((entry, context) => {
    if (Date.parse(entry.validFrom) >= Date.parse(entry.validUntil)) {
      context.addIssue({
        code: 'custom',
        path: ['validUntil'],
        message: 'Configuration validity interval must be positive.'
      });
    }
    if (
      entry.revokedAt !== undefined &&
      Date.parse(entry.revokedAt) < Date.parse(entry.validFrom)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['revokedAt'],
        message: 'Revocation cannot precede configuration validity.'
      });
    }
  });

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type TrustedPartnerDirectoryEntry = DeepReadonly<
  z.infer<typeof trustedPartnerDirectoryEntrySchema>
>;

export interface PartnerInvitationLookupPort {
  load(lookupId: string): Promise<unknown | null>;
}

export interface PreparedPartnerHandoffLookupPort {
  load(handoffId: string): Promise<unknown | null>;
}

export interface TrustedPartnerDirectoryScope {
  tenantId: string;
  partnerId: string;
  offeringId: string;
}

export interface TrustedPartnerDirectoryPort {
  find(scope: TrustedPartnerDirectoryScope): Promise<unknown | null>;
}

export interface ResolvePartnerInvitationInput {
  lookupId: unknown;
  now: Date;
  invitationLookup: PartnerInvitationLookupPort;
  handoffLookup: PreparedPartnerHandoffLookupPort;
  partnerDirectory: TrustedPartnerDirectoryPort;
}

export type PartnerInvitationResolutionErrorFamily =
  | 'invalid_input'
  | 'invitation_not_found'
  | 'invitation_expired'
  | 'invitation_unavailable';

export type ResolvedPartnerInvitationResult =
  | Readonly<{
      ok: true;
      lookupId: string;
      invitation: VerifiedPartnerInvitation;
    }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family: PartnerInvitationResolutionErrorFamily;
      }>;
    }>;

function safeFailure(
  family: PartnerInvitationResolutionErrorFamily
): ResolvedPartnerInvitationResult {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

const MAX_JSON_DEPTH = 32;
const MAX_JSON_OBJECT_NODES = 256;

type JsonTraversalState = {
  readonly activePath: Set<object>;
  readonly completed: WeakSet<object>;
  objectNodes: number;
};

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
  state: JsonTraversalState,
  depth: number
): boolean {
  if (isProxy(value) || Reflect.getPrototypeOf(value) !== Array.prototype) {
    return false;
  }
  const keys = Reflect.ownKeys(value);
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
    if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) return false;
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (
      Number(key) >= length.value ||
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

export function isSafePartnerInvitationResolverValue(value: unknown): boolean {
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

function isFiniteNativeDate(value: unknown): value is Date {
  try {
    return (
      typeof value === 'object' &&
      value !== null &&
      !isProxy(value) &&
      Reflect.getPrototypeOf(value) === Date.prototype &&
      Reflect.ownKeys(value).length === 0 &&
      Number.isFinite(Date.prototype.getTime.call(value))
    );
  } catch {
    return false;
  }
}

function readResolverInput(
  input: unknown
): ResolvePartnerInvitationInput | undefined {
  try {
    if (typeof input !== 'object' || input === null || isProxy(input)) {
      return undefined;
    }
    const entries = ownEnumerableDataEntries(input);
    const expectedKeys = [
      'lookupId',
      'now',
      'invitationLookup',
      'handoffLookup',
      'partnerDirectory'
    ] as const;
    if (
      entries === undefined ||
      entries.length !== expectedKeys.length ||
      !entries.every(([key]) =>
        expectedKeys.includes(key as (typeof expectedKeys)[number])
      )
    ) {
      return undefined;
    }
    const values = Object.fromEntries(entries) as Record<string, unknown>;
    const candidate = values as unknown as ResolvePartnerInvitationInput;
    if (
      typeof candidate.invitationLookup?.load !== 'function' ||
      typeof candidate.handoffLookup?.load !== 'function' ||
      typeof candidate.partnerDirectory?.find !== 'function'
    ) {
      return undefined;
    }
    return candidate;
  } catch {
    return undefined;
  }
}

export async function resolvePartnerInvitation(
  input: unknown
): Promise<ResolvedPartnerInvitationResult> {
  const parsedInput = readResolverInput(input);
  if (!parsedInput) return safeFailure('invalid_input');
  const parsedLookupId = publicIdentifierSchema.safeParse(parsedInput.lookupId);
  if (!parsedLookupId.success || !isFiniteNativeDate(parsedInput.now)) {
    return safeFailure('invalid_input');
  }
  const verificationTime = Date.prototype.getTime.call(parsedInput.now);

  let rawLookup: unknown | null;
  try {
    rawLookup = await parsedInput.invitationLookup.load(parsedLookupId.data);
  } catch {
    return safeFailure('invitation_unavailable');
  }
  if (rawLookup === null) return safeFailure('invitation_not_found');
  if (!isSafePartnerInvitationResolverValue(rawLookup)) {
    return safeFailure('invitation_unavailable');
  }
  const lookup = partnerInvitationLookupRecordSchema.safeParse(rawLookup);
  if (!lookup.success || lookup.data.lookupId !== parsedLookupId.data) {
    return safeFailure('invitation_unavailable');
  }

  let rawHandoff: unknown | null;
  try {
    rawHandoff = await parsedInput.handoffLookup.load(lookup.data.handoffId);
  } catch {
    return safeFailure('invitation_unavailable');
  }
  if (
    rawHandoff === null ||
    !isSafePartnerInvitationResolverValue(rawHandoff)
  ) {
    return safeFailure('invitation_unavailable');
  }
  const handoff = preparedPartnerHandoffSchema.safeParse(rawHandoff);
  if (!handoff.success || handoff.data.handoffId !== lookup.data.handoffId) {
    return safeFailure('invitation_unavailable');
  }

  const scope = Object.freeze({
    tenantId: handoff.data.tenantId,
    partnerId: handoff.data.partnerId,
    offeringId: handoff.data.offeringId
  });
  let rawDirectory: unknown | null;
  try {
    rawDirectory = await parsedInput.partnerDirectory.find(scope);
  } catch {
    return safeFailure('invitation_unavailable');
  }
  if (
    rawDirectory === null ||
    !isSafePartnerInvitationResolverValue(rawDirectory)
  ) {
    return safeFailure('invitation_unavailable');
  }
  const directory = trustedPartnerDirectoryEntrySchema.safeParse(rawDirectory);
  if (!directory.success) return safeFailure('invitation_unavailable');

  const invitationStart = Date.parse(lookup.data.invitation.issuedAt);
  const invitationEnd = Date.parse(lookup.data.invitation.expiresAt);
  const revokedAt = directory.data.revokedAt
    ? Date.parse(directory.data.revokedAt)
    : undefined;
  if (
    directory.data.tenantId !== handoff.data.tenantId ||
    directory.data.partnerId !== handoff.data.partnerId ||
    directory.data.offeringId !== handoff.data.offeringId ||
    directory.data.partnerOrigin !== handoff.data.partnerOrigin ||
    Date.parse(directory.data.validFrom) > invitationStart ||
    Date.parse(directory.data.validUntil) < invitationEnd ||
    (revokedAt !== undefined && revokedAt < invitationEnd)
  ) {
    return safeFailure('invitation_unavailable');
  }

  const verified = verifyPartnerInvitation({
    invitation: lookup.data.invitation,
    envelope: lookup.data.envelope,
    expectedHandoff: handoff.data,
    expectedKey: directory.data.invitationKey,
    now: new Date(verificationTime)
  });
  if (!verified.ok) {
    return safeFailure(
      verified.error.family === 'invitation_expired'
        ? 'invitation_expired'
        : 'invitation_unavailable'
    );
  }
  return Object.freeze({
    ok: true,
    lookupId: parsedLookupId.data,
    invitation: verified.invitation
  });
}
