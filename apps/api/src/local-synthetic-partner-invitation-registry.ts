import {
  partnerInvitationLookupRecordSchema,
  preparedPartnerHandoffSchema,
  type PartnerInvitationLookupRecord,
  type PreparedPartnerHandoff
} from '@project-dino/contracts';
import {
  trustedPartnerDirectoryEntrySchema,
  type PartnerInvitationLookupPort,
  type PreparedPartnerHandoffLookupPort,
  type TrustedPartnerDirectoryEntry,
  type TrustedPartnerDirectoryScope,
  type TrustedPartnerDirectoryPort
} from './partner-invitation-resolver.js';

export interface CreateLocalSyntheticPartnerInvitationRegistryInput {
  lookupRecords: readonly unknown[];
  handoffs: readonly unknown[];
  directoryEntries: readonly unknown[];
}

export interface LocalSyntheticPartnerInvitationRegistry {
  invitationLookup: PartnerInvitationLookupPort;
  handoffLookup: PreparedPartnerHandoffLookupPort;
  partnerDirectory: TrustedPartnerDirectoryPort;
}

function cloneAndFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    const items = value as readonly unknown[];
    return Object.freeze(items.map((item) => cloneAndFreeze(item))) as T;
  }
  if (typeof value === 'object' && value !== null) {
    const prototype = Reflect.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Unsupported registry value.');
    }
    const clone = Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        cloneAndFreeze(nested)
      ])
    );
    return Object.freeze(clone) as T;
  }
  return value;
}

const directoryScopeKey = (scope: {
  tenantId: string;
  partnerId: string;
  offeringId: string;
}) => JSON.stringify([scope.tenantId, scope.partnerId, scope.offeringId]);

function intersects(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  for (const value of left) {
    if (right.has(value)) return true;
  }
  return false;
}

function createRegistryUnchecked(
  input: CreateLocalSyntheticPartnerInvitationRegistryInput
): LocalSyntheticPartnerInvitationRegistry {
  if (
    !Array.isArray(input.lookupRecords) ||
    !Array.isArray(input.handoffs) ||
    !Array.isArray(input.directoryEntries)
  ) {
    throw new Error('Invalid registry collections.');
  }

  const parsedLookupRecords: PartnerInvitationLookupRecord[] = [];
  const parsedHandoffs: PreparedPartnerHandoff[] = [];
  const parsedDirectoryEntries: TrustedPartnerDirectoryEntry[] = [];
  for (const record of input.lookupRecords) {
    parsedLookupRecords.push(
      cloneAndFreeze(partnerInvitationLookupRecordSchema.parse(record))
    );
  }
  for (const handoff of input.handoffs) {
    parsedHandoffs.push(
      cloneAndFreeze(preparedPartnerHandoffSchema.parse(handoff))
    );
  }
  for (const entry of input.directoryEntries) {
    parsedDirectoryEntries.push(
      cloneAndFreeze(trustedPartnerDirectoryEntrySchema.parse(entry))
    );
  }

  const lookupIds = new Set<string>();
  const invitationIds = new Set<string>();
  const mappedHandoffIds = new Set<string>();
  for (const record of parsedLookupRecords) {
    if (lookupIds.has(record.lookupId)) throw new Error('Duplicate lookup.');
    if (invitationIds.has(record.invitation.invitationId)) {
      throw new Error('Duplicate invitation.');
    }
    lookupIds.add(record.lookupId);
    invitationIds.add(record.invitation.invitationId);
    mappedHandoffIds.add(record.handoffId);
  }

  const handoffIds = new Set<string>();
  for (const handoff of parsedHandoffs) {
    if (handoffIds.has(handoff.handoffId)) {
      throw new Error('Duplicate handoff.');
    }
    handoffIds.add(handoff.handoffId);
  }
  const allHandoffIds = new Set([...mappedHandoffIds, ...handoffIds]);
  if (
    intersects(lookupIds, invitationIds) ||
    intersects(lookupIds, allHandoffIds) ||
    intersects(invitationIds, allHandoffIds)
  ) {
    throw new Error('Registry identifier collision.');
  }

  const directoryScopes = new Set<string>();
  for (const entry of parsedDirectoryEntries) {
    if (
      entry.invitationKey.tenantId !== entry.tenantId ||
      entry.invitationKey.offeringId !== entry.offeringId
    ) {
      throw new Error('Invalid invitation key scope.');
    }
    const keyValidFrom = Date.parse(entry.invitationKey.validFrom);
    const keyValidUntil = Date.parse(entry.invitationKey.validUntil);
    const keyRevokedAt = entry.invitationKey.revokedAt
      ? Date.parse(entry.invitationKey.revokedAt)
      : undefined;
    if (
      keyValidFrom >= keyValidUntil ||
      (keyRevokedAt !== undefined && keyRevokedAt < keyValidFrom)
    ) {
      throw new Error('Invalid invitation key window.');
    }
    const key = directoryScopeKey(entry);
    if (directoryScopes.has(key)) {
      throw new Error('Duplicate directory scope.');
    }
    directoryScopes.add(key);
  }

  const lookupMap = new Map(
    parsedLookupRecords.map((record) => [record.lookupId, record])
  );
  const handoffMap = new Map(
    parsedHandoffs.map((handoff) => [handoff.handoffId, handoff])
  );
  const directoryMap = new Map(
    parsedDirectoryEntries.map((entry) => [directoryScopeKey(entry), entry])
  );

  for (const record of parsedLookupRecords) {
    const invitation = record.invitation;
    const handoff = handoffMap.get(record.handoffId);
    if (!handoff) throw new Error('Missing mapped handoff.');
    const directory = directoryMap.get(directoryScopeKey(handoff));
    if (!directory) throw new Error('Missing scoped directory entry.');
    const key = directory.invitationKey;
    const invitationIssuedAt = Date.parse(invitation.issuedAt);
    const invitationExpiresAt = Date.parse(invitation.expiresAt);
    const directoryRevokedAt = directory.revokedAt
      ? Date.parse(directory.revokedAt)
      : undefined;
    const keyRevokedAt = key.revokedAt ? Date.parse(key.revokedAt) : undefined;

    if (
      record.handoffId !== invitation.handoffId ||
      invitation.handoffId !== handoff.handoffId ||
      invitation.tenantId !== handoff.tenantId ||
      invitation.partnerId !== handoff.partnerId ||
      invitation.offeringId !== handoff.offeringId ||
      invitation.partnerOrigin !== handoff.partnerOrigin ||
      invitation.issuedAt !== handoff.issuedAt ||
      invitation.expiresAt !== handoff.expiresAt ||
      directory.tenantId !== invitation.tenantId ||
      directory.partnerId !== invitation.partnerId ||
      directory.offeringId !== invitation.offeringId ||
      directory.partnerOrigin !== invitation.partnerOrigin ||
      record.envelope.signerKeyId !== key.keyId ||
      key.tenantId !== invitation.tenantId ||
      key.offeringId !== invitation.offeringId ||
      Date.parse(directory.validFrom) > invitationIssuedAt ||
      Date.parse(directory.validUntil) < invitationExpiresAt ||
      (directoryRevokedAt !== undefined &&
        directoryRevokedAt < invitationExpiresAt) ||
      Date.parse(key.validFrom) > invitationIssuedAt ||
      Date.parse(key.validUntil) < invitationExpiresAt ||
      (keyRevokedAt !== undefined && keyRevokedAt < invitationExpiresAt)
    ) {
      throw new Error('Invalid registry relationship.');
    }
  }

  const invitationLookup: PartnerInvitationLookupPort = Object.freeze({
    load(lookupId: string) {
      const record = lookupMap.get(lookupId);
      return Promise.resolve(record ? cloneAndFreeze(record) : null);
    }
  });
  const handoffLookup: PreparedPartnerHandoffLookupPort = Object.freeze({
    load(handoffId: string) {
      const handoff = handoffMap.get(handoffId);
      return Promise.resolve(handoff ? cloneAndFreeze(handoff) : null);
    }
  });
  const partnerDirectory: TrustedPartnerDirectoryPort = Object.freeze({
    find(scope: TrustedPartnerDirectoryScope) {
      const entry = directoryMap.get(directoryScopeKey(scope));
      return Promise.resolve(entry ? cloneAndFreeze(entry) : null);
    }
  });

  return Object.freeze({
    invitationLookup,
    handoffLookup,
    partnerDirectory
  });
}

export function createLocalSyntheticPartnerInvitationRegistry(
  input: CreateLocalSyntheticPartnerInvitationRegistryInput
): LocalSyntheticPartnerInvitationRegistry {
  try {
    return createRegistryUnchecked(input);
  } catch {
    throw new Error('Invalid local synthetic registry.');
  }
}
