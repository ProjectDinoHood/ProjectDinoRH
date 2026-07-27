import { createHash, timingSafeEqual } from 'node:crypto';
import { isProxy } from 'node:util/types';
import {
  preparedPartnerHandoffSchema,
  publicIdentifierSchema,
  type PreparedPartnerHandoff
} from '@project-dino/contracts';
import type {
  PartnerHandoffCommit,
  PartnerHandoffRepositoryPort
} from '@project-dino/database';
import { z } from 'zod';
import { applyDurablePartnerHandoffCommand } from './durable-partner-handoff.js';
import type {
  PartnerRedirectGrant,
  PartnerRedirectGrantClaimPort
} from './local-synthetic-partner-redirect-grant-registry.js';
import {
  resolvePartnerInvitation,
  type PartnerInvitationLookupPort,
  type PreparedPartnerHandoffLookupPort,
  type TrustedPartnerDirectoryPort
} from './partner-invitation-resolver.js';
import type { VerifiedPartnerInvitation } from './partner-invitation-verifier.js';

export interface AuthorizePartnerRedirectInput {
  lookupId: unknown;
  now: Date;
  invitationLookup: PartnerInvitationLookupPort;
  handoffLookup: PreparedPartnerHandoffLookupPort;
  partnerDirectory: TrustedPartnerDirectoryPort;
  grantClaims: PartnerRedirectGrantClaimPort;
  repository: PartnerHandoffRepositoryPort;
}

export type PartnerRedirectAuthorizationResult =
  | Readonly<{ ok: true; redirectTo: string }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family:
          | 'invalid_redirect'
          | 'redirect_unavailable'
          | 'redirect_temporarily_unavailable';
      }>;
    }>;

const invalidRedirect = Object.freeze({
  ok: false as const,
  error: Object.freeze({ family: 'invalid_redirect' as const })
});
const unavailable = Object.freeze({
  ok: false as const,
  error: Object.freeze({ family: 'redirect_unavailable' as const })
});
const temporarilyUnavailable = Object.freeze({
  ok: false as const,
  error: Object.freeze({ family: 'redirect_temporarily_unavailable' as const })
});

const transportLookupId = /^lookup_[A-Za-z0-9_-]{43}$/;
const preparedArtifactKeys = [
  'handoffId',
  'tenantId',
  'partnerId',
  'offeringId',
  'opaqueSessionId',
  'partnerOrigin',
  'stateTokenHash',
  'callbackKeyId',
  'issuedAt',
  'expiresAt',
  'mode',
  'productionEnabled',
  'status'
] as const;
const redirectedArtifactKeys = [
  ...preparedArtifactKeys.slice(0, -1),
  'status',
  'redirectedAt'
] as const;

const preparedSnapshotSchema = z
  .object({
    artifact: preparedPartnerHandoffSchema,
    consumedNonce: z.null()
  })
  .strict();

function readExactDataRecord(
  value: unknown,
  expectedKeys: readonly string[]
): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || isProxy(value)) return;
  const prototype = Reflect.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return;
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== expectedKeys.length ||
    !keys.every((key) => typeof key === 'string' && expectedKeys.includes(key))
  ) {
    return;
  }
  const copy = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== 'string') return;
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return;
    copy[key] = descriptor.value;
  }
  return copy;
}

function parsePreparedSnapshot(value: unknown) {
  const outer = readExactDataRecord(value, ['artifact', 'consumedNonce']);
  if (!outer || outer.consumedNonce !== null) return;
  const artifact = readExactDataRecord(outer.artifact, preparedArtifactKeys);
  if (!artifact) return;
  const parsed = preparedSnapshotSchema.safeParse({
    artifact,
    consumedNonce: null
  });
  return parsed.success ? parsed.data : undefined;
}

function parseClaimedGrant(value: unknown): PartnerRedirectGrant | undefined {
  const grant = readExactDataRecord(value, [
    'lookupId',
    'handoffId',
    'rawStateToken'
  ]);
  if (!grant) return;
  const parsedHandoffId = publicIdentifierSchema.safeParse(grant.handoffId);
  if (
    typeof grant.lookupId !== 'string' ||
    !transportLookupId.test(grant.lookupId) ||
    !parsedHandoffId.success ||
    typeof grant.rawStateToken !== 'string' ||
    Buffer.byteLength(grant.rawStateToken, 'utf8') === 0 ||
    Buffer.byteLength(grant.rawStateToken, 'utf8') > 4096
  ) {
    return;
  }
  return Object.freeze({
    lookupId: grant.lookupId,
    handoffId: parsedHandoffId.data,
    rawStateToken: grant.rawStateToken
  });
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

function matchesInvitation(
  artifact: PreparedPartnerHandoff,
  invitation: VerifiedPartnerInvitation
): boolean {
  return (
    artifact.handoffId === invitation.handoffId &&
    artifact.tenantId === invitation.tenantId &&
    artifact.partnerId === invitation.partnerId &&
    artifact.offeringId === invitation.offeringId &&
    artifact.partnerOrigin === invitation.partnerOrigin &&
    artifact.issuedAt === invitation.issuedAt &&
    artifact.expiresAt === invitation.expiresAt &&
    artifact.mode === invitation.mode &&
    artifact.productionEnabled === invitation.productionEnabled
  );
}

function preparedArtifactsEqual(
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
    left.mode === right.mode &&
    left.productionEnabled === right.productionEnabled &&
    left.status === right.status
  );
}

function isExactRedirectedArtifact(
  value: unknown,
  prepared: PreparedPartnerHandoff,
  redirectedAt: string
): boolean {
  const artifact = readExactDataRecord(value, redirectedArtifactKeys);
  return (
    artifact !== undefined &&
    artifact.handoffId === prepared.handoffId &&
    artifact.tenantId === prepared.tenantId &&
    artifact.partnerId === prepared.partnerId &&
    artifact.offeringId === prepared.offeringId &&
    artifact.opaqueSessionId === prepared.opaqueSessionId &&
    artifact.partnerOrigin === prepared.partnerOrigin &&
    artifact.stateTokenHash === prepared.stateTokenHash &&
    artifact.callbackKeyId === prepared.callbackKeyId &&
    artifact.issuedAt === prepared.issuedAt &&
    artifact.expiresAt === prepared.expiresAt &&
    artifact.mode === prepared.mode &&
    artifact.productionEnabled === prepared.productionEnabled &&
    artifact.status === 'redirected' &&
    artifact.redirectedAt === redirectedAt
  );
}

function isExactRedirectedSnapshot(
  value: unknown,
  prepared: PreparedPartnerHandoff,
  redirectedAt: string
): boolean {
  const outer = readExactDataRecord(value, ['artifact', 'consumedNonce']);
  return (
    outer !== undefined &&
    outer.consumedNonce === null &&
    isExactRedirectedArtifact(outer.artifact, prepared, redirectedAt)
  );
}

export async function authorizePartnerRedirect(
  input: AuthorizePartnerRedirectInput
): Promise<PartnerRedirectAuthorizationResult> {
  if (
    typeof input.lookupId !== 'string' ||
    !transportLookupId.test(input.lookupId)
  ) {
    return invalidRedirect;
  }
  if (!isFiniteNativeDate(input.now)) return temporarilyUnavailable;
  const lookupId = input.lookupId;
  const nowMs = Date.prototype.getTime.call(input.now);

  let resolution: Awaited<ReturnType<typeof resolvePartnerInvitation>>;
  try {
    resolution = await resolvePartnerInvitation({
      lookupId,
      now: new Date(nowMs),
      invitationLookup: input.invitationLookup,
      handoffLookup: input.handoffLookup,
      partnerDirectory: input.partnerDirectory
    });
  } catch {
    return unavailable;
  }
  if (!resolution.ok) return unavailable;

  let rawSnapshot: unknown;
  try {
    rawSnapshot = await input.repository.load(resolution.invitation.handoffId);
  } catch {
    return temporarilyUnavailable;
  }
  let snapshot: ReturnType<typeof parsePreparedSnapshot>;
  try {
    snapshot = parsePreparedSnapshot(rawSnapshot);
  } catch {
    return unavailable;
  }
  if (
    !snapshot ||
    !matchesInvitation(snapshot.artifact, resolution.invitation)
  ) {
    return unavailable;
  }

  let rawGrant: unknown;
  try {
    rawGrant = await input.grantClaims.claim(lookupId);
  } catch {
    return unavailable;
  }

  try {
    const grant = parseClaimedGrant(rawGrant);
    if (
      !grant ||
      grant.lookupId !== lookupId ||
      grant.handoffId !== snapshot.artifact.handoffId
    ) {
      return unavailable;
    }

    const actualDigest = createHash('sha256')
      .update(grant.rawStateToken, 'utf8')
      .digest();
    const expectedDigest = Buffer.from(snapshot.artifact.stateTokenHash, 'hex');
    if (
      actualDigest.length !== 32 ||
      expectedDigest.length !== 32 ||
      !timingSafeEqual(actualDigest, expectedDigest)
    ) {
      return unavailable;
    }

    const redirectedAt = new Date(nowMs).toISOString();
    const guardedRepository: PartnerHandoffRepositoryPort = Object.freeze({
      async load(handoffId: string) {
        const current = parsePreparedSnapshot(
          await input.repository.load(handoffId)
        );
        if (
          !current ||
          !preparedArtifactsEqual(current.artifact, snapshot.artifact)
        ) {
          return null;
        }
        return current;
      },
      commit(commit: PartnerHandoffCommit) {
        return input.repository.commit(commit);
      }
    });
    const applied = await applyDurablePartnerHandoffCommand({
      expectedHandoffId: snapshot.artifact.handoffId,
      command: {
        kind: 'record_redirect',
        handoffId: snapshot.artifact.handoffId,
        tenantId: snapshot.artifact.tenantId,
        partnerOrigin: snapshot.artifact.partnerOrigin,
        stateTokenHash: snapshot.artifact.stateTokenHash,
        redirectedAt
      },
      repository: guardedRepository
    });
    if (
      !applied.ok ||
      !isExactRedirectedArtifact(
        applied.artifact,
        snapshot.artifact,
        redirectedAt
      )
    ) {
      return unavailable;
    }
    if (applied.persistence === 'unchanged') {
      const persisted = await input.repository.load(
        snapshot.artifact.handoffId
      );
      if (
        !isExactRedirectedSnapshot(persisted, snapshot.artifact, redirectedAt)
      ) {
        return unavailable;
      }
    }
    return Object.freeze({
      ok: true,
      redirectTo: snapshot.artifact.partnerOrigin
    });
  } catch {
    return unavailable;
  }
}
